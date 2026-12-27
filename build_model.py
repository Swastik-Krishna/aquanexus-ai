"""Install the approved model from a trusted private checkout."""
from pathlib import Path
from hashlib import sha256
import os

def install(root):
    source=root/'deploy'
    raw=(source/'ensemble.bin').read_bytes()
    if sha256(raw).hexdigest()!=(source/'sha256.txt').read_text().strip():
        raise ValueError('Model checksum mismatch')
    tmp=root/'model.joblib.tmp'
    tmp.write_bytes(raw)
    os.replace(tmp,root/'model.joblib')

if __name__=='__main__':
    install(Path(__file__).resolve().parent)
