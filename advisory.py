import os, json, re, logging

def groq_key():
    value = os.getenv('GROQ_API_KEY', '').strip().strip('"\x27').strip()
    value = re.sub(r'^(?:GROQ_API_KEY\s*=\s*|Bearer\s+)', '', value, flags=re.I)
    return value.strip().strip('"\x27').strip()

def groq_failure(exc):
    # Never log provider payloads, headers, exception messages or user readings.
    status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
    logging.getLogger(__name__).warning("Groq fallback %s status=%s", type(exc).__name__, status)

import chromadb
from chromadb.config import Settings
from rank_bm25 import BM25Okapi
from sklearn.feature_extraction.text import TfidfVectorizer
import httpx
from pydantic import BaseModel, ConfigDict, Field

MODEL='openai/gpt-oss-120b'
# Short editorial summaries for demonstration, not validated treatment protocols.
NOTES={
 'oxygen':'Low dissolved oxygen hypoxia. Check aerators immediately and follow the pond emergency aeration protocol. Recheck oxygen with a calibrated meter.',
 'ammonia':'Ammonia TAN toxicity depends on temperature and pH. Confirm all three measurements and inspect filtration and feeding records.',
 'nitrite':'Elevated nitrite. Confirm reporting units and recheck nitrite. Inspect the biofilter and consult the farm specialist.',
 'sulfide':'Hydrogen sulfide H2S detection. Avoid disturbing sediment. Keep personnel away from suspected gas exposure and seek professional assistance immediately.',
 'organic':'High biochemical oxygen demand BOD and carbon dioxide CO2 can accompany organic loading. Review waste accumulation and monitor dissolved oxygen.',
 'balance':'Temperature and pH changes can stress fish. Check the species requirements, alkalinity and sensor calibration before any correction.',
 'clarity':'Turbidity plankton and phosphorus trends can indicate bloom changes. Record water clarity and compare dawn and afternoon oxygen.',
 'routine':'Routine monitoring. Record a second sample, check instrument calibration and compare readings against a species-specific baseline.'
}
def tokens(t):
    return re.findall('[a-z0-9]+',t.lower())

class Index:
    def __init__(self):
        self.ids=list(NOTES)
        docs=list(NOTES.values())
        self.bm=BM25Okapi([tokens(t) for t in docs])
        self.enc=TfidfVectorizer(analyzer='char_wb',ngram_range=(3,5))
        self.collection=chromadb.EphemeralClient(settings=Settings(anonymized_telemetry=False)).get_or_create_collection(
            name='aqua_notes',embedding_function=None,metadata={'hnsw:space':'cosine'})
        self.collection.upsert(ids=self.ids,documents=docs,embeddings=self.enc.fit_transform(docs).toarray().tolist())

    def retrieve(self,tag):
        q={'organic':'BOD organic CO2','balance':'temperature pH','clarity':'plankton turbidity','routine':'routine monitoring'}.get(tag,tag)
        vector=self.enc.transform([q]).toarray().tolist()
        dense=self.collection.query(query_embeddings=vector,n_results=len(self.ids))['ids'][0]
        lexical=[self.ids[i] for i in self.bm.get_scores(tokens(q)).argsort()[::-1]]
        ranked=sorted(self.ids,key=lambda i:sum(1/(20+r.index(i)) for r in [dense,lexical]),reverse=True)
        return tag if tag in ranked[:3] else None

def flags(r):
    return [k for k,v in [('sulfide',r.h2s>0),('oxygen',r.do<5),('ammonia',r.ammonia>=1),
        ('nitrite',r.nitrite>=.5),('balance',not 6.5<=r.ph<=8.5 or not 20<=r.temperature<=32),
        ('organic',r.bod>6 or r.co2>15),('clarity',r.turbidity<20)] if v]

class Phase(BaseModel):
    model_config=ConfigDict(extra='forbid')
    action:str=Field(min_length=5,max_length=380)
    source:str

async def advise(index,r,result):
    tags=result['alerts']+['routine']
    evidence={i:NOTES[i] for tag in tags if (i:=index.retrieve(tag))}
    phases=['immediate','short_term','root_cause','monitoring']
    response={'evidence':evidence,'mode':'offline','reference':'AquaNexus AI report, oxygen dynamics and advisory phases. Editorial demo notes.'}
    key=groq_key()
    if key and set(tags)==set(evidence):
        try:
            prompt='Write a JSON object with exactly these keys: immediate, short_term, root_cause, monitoring. Each value is an object with action (short English recommendation) and source (one exact evidence ID). Use only supplied evidence, no numbers, dosing, chemicals, treatment or guarantees. Prioritize alerts over classification.'
            prompt += ' Allowed source strings are ' + ', '.join(evidence) + '. Use the exact lowercase IDs. Example value format is {"action":"Check readings again.","source":"routine"}.'
            context=dict(readings=r.model_dump(),prediction=result,evidence=evidence)
            async with httpx.AsyncClient(timeout=15) as client:
                res=await client.post('https://api.groq.com/openai/v1/chat/completions',
                    headers={'Authorization':'Bearer '+key},json={'model':MODEL,'temperature':0,'reasoning_effort':'low','max_completion_tokens':1500,
                    'response_format':{'type':'json_object'},'messages':[{'role':'system','content':prompt},
                    {'role':'user','content':json.dumps(context)}]})
                res.raise_for_status()
                obj=json.loads(res.json()['choices'][0]['message']['content'])
                if set(obj)!=set(phases): raise ValueError()
                plan={k:Phase.model_validate(obj[k]) for k in phases}
                if all(p.source in evidence and not re.search(r'\d|dos(e|ing)|chemical|guarantee|pesticide',p.action,re.I) for p in plan.values()):
                    return dict(response,mode=MODEL,plan=plan)
            raise ValueError()
        except (ValueError,TypeError,KeyError,IndexError,httpx.HTTPError) as exc:
            groq_failure(exc)
    first=tags[0]
    response['plan']={k:dict(action=a,source=s) for k,a,s in zip(phases,[
        NOTES[first], 'Confirm abnormal readings and request specialist review.' if result['alerts'] or result['class']=='Poor' else NOTES['routine'],
        'Review recent changes in readings and sensor calibration.',NOTES['routine']],
        [first,'routine','routine','routine'])}
    return response
