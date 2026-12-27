import hashlib,os,secrets,time
from pathlib import Path
from collections import defaultdict,deque
from threading import Lock
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter,Request,Response,HTTPException
from pydantic import BaseModel,Field,SecretStr
from sqlalchemy import create_engine,text
from sqlalchemy.exc import IntegrityError

router=APIRouter(prefix='/account')
hasher=PasswordHasher(memory_cost=19456,time_cost=2,parallelism=1)
dummy=hasher.hash(secrets.token_hex())
lock=Lock()
attempts=defaultdict(deque)
ttl=604800

def setup(app):
    url=os.environ.get('DATABASE_URL')
    if not url:
        if os.getenv('RENDER'): raise RuntimeError('Set DATABASE_URL')
        runtime=Path(__file__).resolve().parent/'.runtime'
        runtime.mkdir(mode=0o700,exist_ok=True)
        os.environ['XDG_RUNTIME_DIR']=str(runtime)
        import pgserver
        app.state.pg=pgserver.get_server(runtime/'db')
        url=app.state.pg.get_uri()
    engine=create_engine('postgresql+psycopg://'+url.split('://',1)[1],pool_pre_ping=True)
    with engine.begin() as db:
        db.execute(text('CREATE TABLE IF NOT EXISTS aqua_users (username text PRIMARY KEY, pw text NOT NULL, ponds jsonb NOT NULL, revision bigint NOT NULL DEFAULT 0)'))
        db.execute(text('CREATE TABLE IF NOT EXISTS aqua_sessions (digest text PRIMARY KEY, username text REFERENCES aqua_users, expires bigint NOT NULL)'))
    app.state.engine=engine

class Credentials(BaseModel):
    username:str=Field(pattern=r'^[a-zA-Z0-9_-]{3,32}$')
    password:SecretStr=Field(min_length=10,max_length=128)

def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()

def check(req):
    if req.headers.get('x-aqua')!='1' or req.headers.get('sec-fetch-site','same-origin')=='cross-site':
        raise HTTPException(403,'Invalid origin')

def identity(req,db):
    check(req)
    return db.execute(text('SELECT username FROM aqua_sessions WHERE digest=:d AND expires>:now'),dict(d=digest(req.cookies.get('aqua','')),now=int(time.time()))).scalar()

@router.post('/register')
@router.post('/login')
def auth(c:Credentials,request:Request,response:Response):
    check(request)
    name=c.username.lower()
    now=int(time.time())
    with lock:
        hits=attempts[(request.client.host,name)]
        while hits and hits[0]<now-60:hits.popleft()
        if len(hits)>=8:raise HTTPException(429,'Wait one minute before retrying.')
        hits.append(now)
    token=secrets.token_urlsafe(32)
    password=c.password.get_secret_value()
    with request.app.state.engine.begin() as db:
        if request.url.path.endswith('/register'):
            try:
                db.execute(text('INSERT INTO aqua_users(username,pw,ponds) VALUES(:n,:p,CAST(:data AS jsonb))'),dict(n=name,p=hasher.hash(password),data='[{"name":"Pond 1","rows":[]}]'))
            except IntegrityError:raise HTTPException(409,'Choose another username.')
        else:
            pw=db.execute(text('SELECT pw FROM aqua_users WHERE username=:n'),dict(n=name)).scalar()
            try:hasher.verify(pw or dummy,password)
            except VerifyMismatchError:raise HTTPException(401,'Incorrect username or password.')
            if not pw:raise HTTPException(401)
        db.execute(text('DELETE FROM aqua_sessions WHERE expires<=:now OR digest=:old'),dict(now=now,old=digest(request.cookies.get('aqua',''))))
        db.execute(text('INSERT INTO aqua_sessions VALUES(:d,:n,:e)'),dict(d=digest(token),n=name,e=now+ttl))
    response.set_cookie('aqua',token,max_age=ttl,httponly=True,samesite='lax',secure=request.url.hostname not in ('localhost','127.0.0.1','testserver'))
    return {'username':name}

@router.post('/logout')
def logout(request:Request,response:Response):
    check(request)
    with request.app.state.engine.begin() as db:
        db.execute(text('DELETE FROM aqua_sessions WHERE digest=:d'),dict(d=digest(request.cookies.get('aqua',''))))
    response.delete_cookie('aqua')
    return {'ok':True}

@router.get('/state')
def state(request:Request,response:Response):
    response.headers['Cache-Control']='no-store'
    with request.app.state.engine.begin() as db:
        who=identity(request,db)
        if not who:return {'username':None}
        return dict(db.execute(text('SELECT username,ponds,revision FROM aqua_users WHERE username=:n'),dict(n=who)).mappings().one())

def append(request,change):
    with request.app.state.engine.begin() as db:
        who=identity(request,db)
        if not who:raise HTTPException(401,'Please sign in again.')
        row=db.execute(text('SELECT ponds,revision FROM aqua_users WHERE username=:n FOR UPDATE'),dict(n=who)).one()
        if change.username!=who or change.revision!=row.revision:raise HTTPException(409,'Account changed. Refresh before saving.')
        ponds=row.ponds
        if change.reading is None:
            if len(ponds)>=40 or change.pond.lower() in ['demo pond',*[p['name'].lower() for p in ponds]]:raise HTTPException(409,'Pond already exists or limit reached.')
            ponds.append(dict(name=change.pond,rows=[]))
            entry=None
        else:
            found=next((p for p in ponds if p['name']==change.pond),None)
            if not found:raise HTTPException(404,'Unknown pond')
            if len(found['rows'])>=5000:raise HTTPException(409,'Reading limit reached.')
            entry=dict(time=int(time.time()*1000),r=change.reading.model_dump())
            found['rows'].append(entry)
        import json
        db.execute(text('UPDATE aqua_users SET ponds=CAST(:data AS jsonb),revision=revision+1 WHERE username=:n'),dict(data=json.dumps(ponds),n=who))
        return dict(revision=row.revision+1,entry=entry)
