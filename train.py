import os
os.environ.setdefault('OMP_NUM_THREADS','1')
from pathlib import Path
import json, re, hashlib, argparse
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier, StackingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold, train_test_split
from sklearn.metrics import accuracy_score, f1_score, confusion_matrix
from catboost import CatBoostClassifier
from xgboost import XGBClassifier
from lightgbm import LGBMClassifier
import joblib

FIELDS='temperature turbidity do bod co2 ph alkalinity hardness calcium ammonia nitrite phosphorus h2s plankton'.split()
LABELS=['Excellent','Good','Poor']
def demo():
    rng=np.random.default_rng(42)
    x=rng.uniform([19,10,1,0,1,5,20,20,5,0,0,0,0,100],
                  [35,80,10,12,25,10,250,300,80,2,1,1,.02,10000],(1200,14))
    x[:,12]=rng.choice([0,.005,.01],len(x),p=[.8,.1,.1])
    a=pd.DataFrame(x,columns=FIELDS)
    risk=(8-a.do)*.6+a.bod*.3+a.ammonia+a.nitrite*2+abs(a.ph-7.5)+a.h2s*300+rng.normal(0,.3,len(a))
    return a,np.digitize(risk,[4,7])

def read(path):
    df=pd.read_excel(path) if path.suffix.lower()=='.xlsx' else pd.read_csv(path)
    def name(s):
        n=re.sub('[^a-z0-9]','',str(s).lower().split('(')[0])
        return {'temp':'temperature','dissolvedoxygen':'do','waterquality':'target'}.get(n,n)
    df.columns=list(map(name,df.columns))
    if set(df)!=set(FIELDS+['target']) or len(df.columns)!=15:
        raise ValueError('Check column names against sample.csv')
    X=df[FIELDS].astype(float)
    y=df.target.replace(dict(zip(LABELS,range(3))))
    valid=X.ph.between(0,14) & X.temperature.between(0,60)
    if not valid.all():
        print('Excluded rows outside API limits:',int((~valid).sum()))
        X,y=X.loc[valid],y.loc[valid]
    if not np.isfinite(X).all().all() or (X.drop(columns='temperature')<0).any().any() or not X.ph.between(0,14).all():
        raise ValueError('Invalid readings')
    if set(y)!={0,1,2} or y.value_counts().min()<10:
        raise ValueError('Need all three classes and >=10 examples per class')
    if X.duplicated().any():
        raise ValueError('Review duplicate feature vectors before splitting')
    return X,y.astype(int)

def train(path=None):
    X,y=read(path) if path else demo()
    if not path:
        X.head(6).assign(target=y[:6]).to_csv('sample.csv',index=False)
    a,b,c,d=train_test_split(X.to_numpy(),np.array(y),test_size=.2,stratify=y,random_state=42)
    params=dict(n_estimators=80,random_state=42,n_jobs=1)
    model=StackingClassifier(estimators=[
        ('forest',RandomForestClassifier(**params)),
        ('cat',CatBoostClassifier(iterations=80,random_seed=42,thread_count=1,verbose=False,allow_writing_files=False)),
        ('light',LGBMClassifier(**params,verbosity=-1)),
        ('xgb',XGBClassifier(**params,max_depth=4))],
        cv=StratifiedKFold(5,shuffle=True,random_state=42),stack_method='predict_proba',
        final_estimator=LogisticRegression(max_iter=1000))
    model.fit(a,c)
    pred=model.predict(b)
    meta=dict(source='uploaded' if path else 'synthetic-demo',rows=len(X),test_rows=len(b),train_rows=len(a),excluded_rows=(len(pd.read_excel(path) if path.suffix.lower()=='.xlsx' else pd.read_csv(path))-len(X)) if path else 0,
              sha256=hashlib.sha256(path.read_bytes()).hexdigest() if path else None,
              accuracy=accuracy_score(d,pred),macro_f1=f1_score(d,pred,average='macro'),
              confusion_matrix=confusion_matrix(d,pred).tolist(),labels=LABELS,features=FIELDS)
    print(meta)
    model.aqua_background_ = a[np.random.default_rng(42).choice(len(a),min(32,len(a)),replace=False)]
    joblib.dump((model,meta,a.min(0),a.max(0)),'model.joblib',compress=3)
    Path('metrics.json').write_text(json.dumps(meta,indent=2))

if __name__=='__main__':
    p=argparse.ArgumentParser()
    g=p.add_mutually_exclusive_group(required=True)
    g.add_argument('--data',type=Path)
    g.add_argument('--demo',action='store_true')
    train(p.parse_args().data)
