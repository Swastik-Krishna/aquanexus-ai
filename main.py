import accounts
from train import FIELDS,LABELS
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI,Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel,ConfigDict,Field
import joblib
from advisory import Index,flags,advise,NOTES

class Reading(BaseModel):
    """Freshwater pond sample. Temperature in °C, turbidity as Secchi depth in cm,
    plankton in counts/L, pH unitless, other values in mg/L. Ammonia as TAN."""
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False,strict=True,json_schema_extra={'example':
        dict(zip(FIELDS,[28,35,3.2,7,9,7.5,100,120,45,.3,.1,.05,0,2000]))})
    temperature:float=Field(ge=0,le=60)
    turbidity:float=Field(ge=0)
    do:float=Field(ge=0)
    bod:float=Field(ge=0)
    co2:float=Field(ge=0)
    ph:float=Field(ge=0,le=14)
    alkalinity:float=Field(ge=0)
    hardness:float=Field(ge=0)
    calcium:float=Field(ge=0)
    ammonia:float=Field(ge=0)
    nitrite:float=Field(ge=0)
    phosphorus:float=Field(ge=0)
    h2s:float=Field(ge=0)
    plankton:float=Field(ge=0)

@asynccontextmanager
async def lifespan(app):
    accounts.setup(app)
    app.state.bundle=joblib.load(Path(__file__).with_name('model.joblib'))
    app.state.index=Index()
    yield
    app.state.engine.dispose()

app=FastAPI(title='AquaNexus AI',description='Intelligent Aquaculture Monitoring and Advisory System • Research prototype',lifespan=lifespan)

@app.get('/health')
def health(request:Request):
    from sqlalchemy import text
    with request.app.state.engine.connect() as db:
        db.execute(text('SELECT 1'))
    return dict(status='ok',source=request.app.state.bundle[1]['source'])

@app.get('/model')
def metadata(request:Request):
    return request.app.state.bundle[1]

@app.post('/predict')
def predict(r:Reading,request:Request):
    model,meta,low,high=request.app.state.bundle
    x=[getattr(r,f) for f in FIELDS]
    scores=model.predict_proba([x])[0]
    return summarize(r,x,scores,meta,low,high)

def summarize(r,x,scores,meta,low,high):
    alerts=flags(r)
    return {'class':LABELS[scores.argmax()],'scores':{label:round(float(score),12) for label,score in zip(LABELS,scores)},
        'source':meta['source'],'outside_training_range':[f for f,v,l,h in zip(FIELDS,x,low,high) if not l<=v<=h],
        'alerts':alerts,'priority_checks':[NOTES[i] for i in alerts],
        'notice':'Research only. Alerts override model results. Verify with a qualified aquaculture professional.'}

@app.post('/advisory')
async def advisory(r:Reading,request:Request):
    result=await run_in_threadpool(predict,r,request)
    return dict(prediction=result,advisory=await advise(request.app.state.index,r,result))

@app.post('/batch')
def batch(items:list[Reading],request:Request):
    from fastapi import HTTPException
    if not 1<=len(items)<=100: raise HTTPException(422,'Provide 1 to 100 readings')
    model,meta,low,high=request.app.state.bundle
    matrix=[[getattr(r,k) for k in FIELDS] for r in items]
    scores=model.predict_proba(matrix)
    return [summarize(r,x,s,meta,low,high) for r,x,s in zip(items,matrix,scores)]

from fastapi.staticfiles import StaticFiles
app.include_router(accounts.router)

class Change(BaseModel):
    username:str
    revision:int
    pond:str=Field(pattern=r'^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$')
    reading:Reading|None=None

@app.post('/account/append')
def save_change(change:Change,request:Request):
    return accounts.append(request,change)

from datetime import datetime, timezone
from typing import Literal
from fastapi import Response
from insights import explain,chat,pdf

class Question(BaseModel):
    reading:Reading
    question:str=Field(min_length=1,max_length=400,pattern=r'\S')

class Report(BaseModel):
    reading:Reading
    pond:str=Field(max_length=32,pattern=r'^[A-Za-z0-9][A-Za-z0-9 _-]*$')
    source:Literal['Manual','Simulation','Demo']
    timestamp:datetime

@app.post('/explain')
def explanation(r:Reading,request:Request):
    return explain(request.app.state.bundle[0],r,predict(r,request)['class'])

@app.post('/chat')
async def ask(q:Question,request:Request):
    p=await run_in_threadpool(predict,q.reading,request)
    return await chat(q.question,q.reading,p,request.app.state.index,request.app.state.bundle[0])

@app.post('/report')
def report(s:Report,request:Request):
    s.timestamp=s.timestamp.astimezone(timezone.utc)
    p=predict(s.reading,request)
    ex=explain(request.app.state.bundle[0],s.reading,p['class'])
    return Response(pdf(s,p,ex),media_type='application/pdf',headers={'Content-Disposition':'attachment; filename="AquaNexus.pdf"','Cache-Control':'no-store'})

app.mount('/', StaticFiles(directory=Path(__file__).with_name('ui'), html=True),name='dashboard')
