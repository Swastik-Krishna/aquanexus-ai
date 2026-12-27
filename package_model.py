"""Prepare a private deployment bundle with aggregate SHAP references."""
from pathlib import Path
import hashlib
import json
import joblib
import numpy as np
from sklearn.model_selection import train_test_split
from train import read,FIELDS

def package():
    path=Path('WQD.xlsx')
    bundle=joblib.load('model.joblib')
    model,meta,_,_=bundle
    if meta.get('sha256')!=hashlib.sha256(path.read_bytes()).hexdigest():
        raise ValueError('Train on this workbook first')
    X,y=read(path)
    a,_,c,_=train_test_split(X.to_numpy(),np.asarray(y),test_size=.2,stratify=y,random_state=42)
    old=model.predict_proba(a)
    rng=np.random.default_rng(42)
    groups=[]
    for label in range(3):
        rows=rng.permutation(a[c==label])
        for group in np.array_split(rows,10):
            if len(group)<20: raise ValueError('Group too small')
            groups.append(group.mean(axis=0))
    model.aqua_background_=np.asarray(groups)
    if set(map(tuple,groups)) & set(map(tuple,X.to_numpy())):raise ValueError('Raw reference found')
    meta['reference']='30 class-stratified training group means'
    out=Path('deploy')
    out.mkdir(exist_ok=True)
    artifact=out/'ensemble.bin'
    joblib.dump(bundle,artifact,compress=3)
    recovered=joblib.load(artifact)[0]
    np.testing.assert_allclose(old,recovered.predict_proba(a),atol=1e-12)
    (out/'sha256.txt').write_text(hashlib.sha256(artifact.read_bytes()).hexdigest()+'\n')
    print('Verified',len(a),'predictions and',len(groups),'reference groups')

if __name__=='__main__':
    package()
