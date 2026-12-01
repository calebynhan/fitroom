"""Runs a list of try-on jobs on the Space, retrying while the queue is full; stops on a GPU-quota error.
Usage: python3 space_queue.py jobs.txt   (each line: person garment category type out; done jobs are skipped)"""
import os
import subprocess
import sys
import time
import json

HERE = os.path.dirname(os.path.abspath(__file__))
DEADLINE = time.time() + float(os.environ.get('QUEUE_HOURS', '2')) * 3600


def main(jobs_file):
    base = os.path.dirname(os.path.abspath(jobs_file))
    for line in open(jobs_file):
        parts = line.split()
        if len(parts) != 5:
            continue
        out = os.path.join(base, parts[4])
        if os.path.exists(out):
            continue
        while time.time() < DEADLINE:
            r = subprocess.run([sys.executable, os.path.join(HERE, 'space_run.py'), *[os.path.join(base, p) if i < 2 else p for i, p in enumerate(parts[:4])], out], capture_output=True, text=True)
            rec = json.loads(r.stdout.strip().splitlines()[-1]) if r.stdout.strip() else {'ok': False, 'error': r.stderr[-300:]}
            print(time.strftime('%H:%M:%S'), parts[4], rec.get('ok'), rec.get('error', '')[:120], rec.get('seconds'), flush=True)
            if rec.get('ok'):
                break
            err = rec.get('error', '')
            if 'ZeroGPU' in err or 'quota' in err.lower() or 'exceeded' in err.lower():
                print('quota reached; stopping', flush=True)
                return
            time.sleep(90 if 'Queue is full' in err else 30)


if __name__ == '__main__':
    main(sys.argv[1])
