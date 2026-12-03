# I4: the hem of each locked photo (twopass_lock.cjs), read independently (hue_hem.py: where a dark top turns into warm
# trousers), against the target row for its size. The app's own re-measurement can't be the judge: it compares with
# the shopper's photo, and rows where that photo's own shadow matches the top read as "not changed".
# Usage: python3 twopass_check.py <dir> <tag> [<as-drawn image>]
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hue_hem import hem_row

S, tag = sys.argv[1:3]
res = json.load(open(f'{S}/twopass_{tag}.json'))
cm = res['cmPerPx']
W = res['measuredAt'][0]  # the grid the lock worked on (640 wide, or the image's own width when smaller)
print(tag, 'top-only hem', res['hemTopOnly'], 'finished reading', res['hemFinished'], 'sameHem', res.get('sameHem'))
if len(sys.argv) > 3:
    drawn = hem_row(sys.argv[3], W)
    print('  as drawn: independent hem row', drawn[0] if drawn else 'not readable (trousers not warm)')
for size, target in res['targets'].items():
    r = res['sizes'].get(size)
    if isinstance(r, str):
        print(f'  {size}: skipped ({r})')
        continue
    got = hem_row(f'{S}/twopass_{tag}_{size}.jpg', W)
    if not got:
        print(f'  {size}: target row {target}, not readable independently; moved {r["movedCm"]} cm')
        continue
    print(f'  {size}: target row {target}, independent {got[0]} (IQR {got[1]}-{got[2]}), error {(got[0] - target) * cm:+.1f} cm, '
          f'moved {r["movedCm"]} cm, sleeves {r["sleeves"]}, hands max diff {r["handMaxDiff"]}')
