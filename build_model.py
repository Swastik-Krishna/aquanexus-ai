"""Train from the original workbook supplied privately at build time."""
import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import httpx
from train import train

EXPECTED='5f50c56347c6314e1ac9bd3ce27e7edabd9a005eecd02713ad059cb388ece261'
if __name__=='__main__':
    with TemporaryDirectory() as folder:
        path=Path(folder)/'WQD.xlsx'
        url=os.environ.get('WQD_URL','')
        if url:
            if not url.startswith('https://'):
                raise SystemExit('Expected HTTPS workbook URL')
            try:
                res=httpx.get(url,timeout=60)
                res.raise_for_status()
                path.write_bytes(res.content)
            except httpx.HTTPError:
                raise SystemExit('Workbook download failed. Check the private URL.') from None
        else:
            path=Path('WQD.xlsx')
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest()!=EXPECTED:
            raise SystemExit('Provide the original WQD workbook')
        train(path)
