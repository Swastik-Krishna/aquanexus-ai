import json,httpx,pytest
from fastapi.testclient import TestClient
from main import app,Reading
from train import FIELDS,read
from pathlib import Path

sample=Reading.model_json_schema()['example']
@pytest.fixture(scope='module')
def client():
    with TestClient(app) as c: yield c

@pytest.mark.parametrize('name',FIELDS)
def test_missing(client,name):
    assert client.post('/predict',json={k:v for k,v in sample.items() if k!=name}).status_code==422

@pytest.mark.parametrize('change',[{'ph':15},{'do':-1},{'do':True},{'extra':1}])
def test_invalid(client,change):
    assert client.post('/predict',json=sample|change).status_code==422

def test_predict(client):
    assert client.get('/health').status_code==200
    assert client.get('/docs').status_code==200
    assert client.get('/model').json()['features']==FIELDS
    result=client.post('/predict',json=sample).json()
    assert sum(result['scores'].values())==pytest.approx(1)
    assert result['class'] in ['Excellent','Good','Poor']
    assert 'oxygen' in result['alerts']
    assert client.post('/batch',json=[sample,sample]).json()==[result,result]

def test_offline(client,monkeypatch):
    monkeypatch.delenv('GROQ_API_KEY',raising=False)
    a=client.post('/advisory',json=sample).json()['advisory']
    assert a['mode']=='offline' and 'oxygen' in a['evidence'] and len(a['plan'])==4

@pytest.mark.parametrize('source',['oxygen','unknown'])
def test_gpt_oss(client,monkeypatch,source):
    monkeypatch.setenv('GROQ_API_KEY','test')
    async def mock(self,url,**kwargs):
        assert kwargs['json']['model']=='openai/gpt-oss-120b'
        plan={p:dict(action='Check oxygen.',source=source) for p in ['immediate','short_term','root_cause','monitoring']}
        return httpx.Response(200,request=httpx.Request('POST',url),json={'choices':[{'message':{'content':json.dumps(plan)}}]})
    monkeypatch.setattr(httpx.AsyncClient,'post',mock)
    a=client.post('/advisory',json=sample).json()['advisory']
    assert (a['mode']=='offline')==(source=='unknown')

@pytest.mark.parametrize('suffix',['csv','xlsx'])
def test_dataset(tmp_path,suffix):
    from train import demo
    x,y=demo()
    frame=x.assign(**{'Water Quality':y}).rename(columns={'temperature':'Temp','do':'DO (mg/L)','plankton':'Plankton (No. L-1)'})
    path=tmp_path/('WQD.'+suffix)
    getattr(frame,'to_excel' if suffix=='xlsx' else 'to_csv')(path,index=False)
    a,b=read(path)
    assert a.shape==(1200,14) and list(b)==list(y)

def test_shap(client):
    x=client.post('/explain',json=sample).json()
    assert len(x['contributions'])==14
    assert x['baseline']+sum(x['contributions'].values())==pytest.approx(x['score'])

def test_report(client):
    x=client.post('/report',json=dict(reading=sample,pond='Pond 1',source='Manual',timestamp='2026-07-01T00:00:00Z'))
    assert x.content.startswith(b'%PDF')

def test_chat(client,monkeypatch):
    monkeypatch.delenv('GROQ_API_KEY',raising=False)
    x=client.post('/chat',json=dict(reading=sample,question='check oxygen')).json()
    assert 'oxygen' in x['sources'] and '3.2' in x['answer']

def test_accounts(client):
    import secrets
    h={'X-Aqua':'1'}
    def account():return dict(username=secrets.token_hex(6),password=secrets.token_hex(10))
    a,b=account(),account()
    def send(path,data):
        return client.post('/account/'+path,json=data,headers=h)
    def state():return client.get('/account/state',headers=h).json()
    assert send('register',a).status_code==200
    change=dict(username=a['username'],revision=0,pond='North')
    assert send('append',change).status_code==200
    assert send('append',change).status_code==409
    assert send('append',dict(change,revision=1,reading=sample)).status_code==200
    assert send('logout',{}).status_code==200
    assert send('append',change).status_code==401
    assert send('register',b).status_code==200
    assert len(state()['ponds'])==1
    assert send('login',dict(a,password=b['password'])).status_code==401
    assert send('login',a).status_code==200
    assert state()['ponds'][1]['rows'][0]['r']==sample
    assert send('logout',{}).status_code==200

def test_package_tampering(tmp_path):
    from build_model import install
    d=tmp_path/'deploy'
    d.mkdir()
    (d/'ensemble.bin').write_bytes(b'changed')
    (d/'sha256.txt').write_text('invalid')
    with pytest.raises(ValueError): install(tmp_path)
    assert not (tmp_path/'model.joblib').exists()

def test_full_alert_page(client):
    rows=client.post('/batch',json=[sample]*100).json()
    assert len(rows)==100 and rows[-1]['class']==client.post('/predict',json=sample).json()['class']
    assert client.post('/batch',json=[sample]*101).status_code==422

@pytest.mark.parametrize('status', [200, 429])
def test_groq_chat_and_quota(client, monkeypatch, status):
    monkeypatch.setenv('GROQ_API_KEY', 'test')
    async def mock(self, url, **kwargs):
        assert url == 'https://api.groq.com/openai/v1/chat/completions'
        assert kwargs['json']['model'] == 'openai/gpt-oss-120b'
        return httpx.Response(status, request=httpx.Request('POST', url),
            json={'choices':[{'message':{'content':'{"sources":["oxygen"]}'}}]})
    monkeypatch.setattr(httpx.AsyncClient, 'post', mock)
    result = client.post('/chat', json={'reading':sample,'question':'What should I check for oxygen?'}).json()
    assert result['mode'] == ('openai/gpt-oss-120b' if status == 200 else 'Offline')
