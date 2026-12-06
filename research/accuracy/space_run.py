"""One try-on pass on the FASHN VTON v1.5 Space, same settings as the app (30 steps, guidance 1.5, seed 42,
segmentation free; SEG_FREE=0 has the Space mask the clothes first). Usage: python3 space_run.py person.png garment.jpg tops|bottoms flat-lay|model out.png
Appends a line to runs.jsonl next to out.png."""
import json
import os
import sys
import time
import shutil
from gradio_client import Client, handle_file

# FASHN's Space by default; SPACE_URL picks a byte-identical copy when FASHN's queue is full
URL = os.environ.get('SPACE_URL', 'https://fashn-ai-fashn-vton-1-5.hf.space/')
SEG_FREE = os.environ.get('SEG_FREE', '1') != '0'


def main(person, garment, category, photo_type, out):
    t0 = time.time()
    rec = dict(space=URL, person=os.path.basename(person), garment=os.path.basename(garment), category=category, type=photo_type, segmentation_free=SEG_FREE, out=os.path.basename(out))
    try:
        c = Client(URL, verbose=False)
        res = c.predict(handle_file(person), handle_file(garment), category, photo_type, 30, 1.5, 42, SEG_FREE, api_name='/try_on')
        path = res if isinstance(res, str) else (res.get('path') if isinstance(res, dict) else res[0])
        shutil.copy(path, out)
        rec['ok'] = True
    except Exception as e:  # noqa: BLE001
        rec['ok'] = False
        rec['error'] = str(e)[:400]
    rec['seconds'] = round(time.time() - t0, 1)
    with open(os.path.join(os.path.dirname(os.path.abspath(out)), 'runs.jsonl'), 'a') as f:
        f.write(json.dumps(rec) + '\n')
    print(json.dumps(rec))


if __name__ == '__main__':
    main(*sys.argv[1:6])
