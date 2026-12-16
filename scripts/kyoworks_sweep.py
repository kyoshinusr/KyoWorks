"""Load every car of an imported model export in headless Edge and report what looks wrong with each (dev tool).

    python -I scripts/kyoworks_sweep.py MODELS [--cars a,b,c] [--from car] [--out sweep.json] [--size 1600,900]

MODELS is the user's model export (folder or zip); it is read in place, never copied. The server runs with a throwaway
app data folder. The page's ?sweep=1 mode (kyoworks/kw.js sweepCar) loads a car with its factory build, waits for its
parts to mount, measures it, posts the report to /api/sweep and loads the next car, so one Edge walks the whole list.
A car that hangs for --timeout seconds is noted as such and Edge restarts at the next car.

Per car: ms {glb, screen} load times; errs (page errors and warnings); fatal (the car did not load); meshes, tris;
wheels (pivots found); hiddenStock / mounted (stock meshes hidden by factory parts, part pieces shown); float (visible
meshes whose centre is more than 25 cm outside the painted body's box); under (meshes below the floor); white (flat,
untextured, near-white opaque meshes: the "white squares"); nomat (meshes on glTF's default material); notex (a map
without an image); hub [[wheel, rim-to-tyre centre offset mm, tyre bottom mm, rim-to-tyre side offset mm]]; words /
unknown (the factory build's words, and those KyoWorks cannot name); liv {slots, drawn} (livery options, ones drawn);
livery {n, art, drawn, stand, list} (LIVERY 1 / 2 options: all, with art, drawable on this car, needing a stand-in layer);
rims {front, rear, both} (rim list sizes); faces [[wheel, face %, mirrored meshes]] (+ = the rim's spokes face
away from the car's centre); swapFaces (the same for a rim picked live from the front list and from a separate rear
list: rows 'front:<word>:<wheel>'); cal (caliper meshes); standin (the wheels are low-detail stand-ins); borrow (FROM
OTHER CARS, live, in one slot with part pieces: {slot, offered options, cars, ms to list, mountable (a piece's bone is on
this car), w / from (the part picked), pieces / all (mounted here / in its list), shown (visible after the pick), farCm
(the pieces' centre outside the body's box), tag / legend (MAY NOT FIT said), export ('ok' or the refusal)}, null when
the car has no such slot).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kyoworks_selftest import EDGE, free_port  # noqa: E402


CAR_REFUSALS = ('no_base', 'unknown_model', 'bad_model')   # the export refuses the car whatever is picked (kyoworks_export)


def problems(r, slow_ms=6000):
    """The list of things wrong with one car's report (empty = OK)."""
    if r.get('fatal'):
        return ['did not load: ' + r['fatal'][:80]]
    p = []
    errs = [e for e in r.get('errs', []) if not e.startswith('warn')]
    if errs:
        p.append('%d page errors (%s)' % (len(errs), errs[0][:60]))
    if r.get('wheels', 4) < 4:
        p.append('%d wheels found' % r.get('wheels', 0))
    for w in r.get('hub', []):
        if isinstance(w[1], str):
            p.append('%s: %s' % (w[0], w[1]))
        elif w[1] > 15 or (w[3] or 0) > 120 or (abs(w[2]) > 40 and not r.get('standin')):   # a stand-in's low-detail tyre sits inside the rim's own
            p.append('%s off its hub (%s mm, bottom %s mm, side %s mm)' % tuple(w))
    for f in r.get('faces', []) + r.get('swapFaces', []):
        if f[1] is not None and f[1] < -3:                     # within 3% either way: a symmetric rim, no face to tell
            p.append('%s rim faces in (%s)' % (f[0], f[1]))
        if f[2]:
            p.append('%s rim mirrored (negative scale)' % f[0])
    for k, t in (('float', 'floating'), ('under', 'below floor'), ('white', 'white squares'), ('nomat', 'no material'), ('notex', 'missing texture')):
        if r.get(k):
            p.append('%s: %s' % (t, ', '.join(r[k][:4])))
    if r.get('unknown'):
        p.append('%d unknown words' % len(r['unknown']))
    b = r.get('borrow')
    if isinstance(b, str):
        p.append('from other cars: ' + b[:80])
    elif isinstance(b, dict) and b.get('w'):
        if not b.get('shown'):
            p.append('part from %s not shown (%s)' % (b.get('from'), b.get('w')))
        if b.get('export') not in ('ok',) + CAR_REFUSALS:   # a refusal of the car itself is not the borrowed part's
            p.append('part from %s not exported: %s' % (b.get('from'), b.get('export')))
        if not (b.get('tag') and b.get('legend')):
            p.append('part from another car without its MAY NOT FIT tag')
    ms = (r.get('ms') or {}).get('glb') or 0
    if ms > slow_ms:
        p.append('slow load %.1f s' % (ms / 1000))
    return p


def run(models, cars=None, start=None, out=None, size='1600,900', timeout=60, wait=1500):
    tmp = tempfile.mkdtemp(prefix='kyoworks_sweep_')
    data, lines = os.path.join(tmp, 'appdata'), os.path.join(tmp, 'sweep.jsonl')
    os.makedirs(data)
    with open(os.path.join(data, 'kyoworks.json'), 'w', encoding='utf-8') as f:
        json.dump({'models': os.path.abspath(models), 'ui': {'kwTour': '1'}}, f)
    port = free_port()
    env = dict(os.environ, KYOWORKS_DATA=data, KYOWORKS_SWEEP=lines, KYOWORKS_UPDATE_API='off', KYOWORKS_NO_BROWSER='1')
    srv = subprocess.Popen([sys.executable, '-I', os.path.join(HERE, 'kyoworks_serve.py'), str(port)], env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    edge = prof = None
    try:
        for _ in range(100):
            try:
                allc = [c['model'] for c in json.load(urllib.request.urlopen('http://127.0.0.1:%d/models/index.json' % port, timeout=5))]
                break
            except Exception:
                time.sleep(0.2)
        else:
            raise SystemExit('the KyoWorks server did not start or has no cars')
        todo = [c for c in allc if not cars or c in cars]
        if start:
            todo = todo[todo.index(start):]
        got = {}

        def launch(car):
            nonlocal edge, prof
            stop()
            prof = tempfile.mkdtemp(prefix='kyoworks_edge_')
            one = '&one=1' if cars else ''
            edge = subprocess.Popen([EDGE, '--headless=new', '--user-data-dir=' + prof, '--no-first-run', '--use-angle=d3d11',
                                     '--ignore-gpu-blocklist', '--window-size=' + size, '--remote-debugging-port=%d' % free_port(),
                                     'http://127.0.0.1:%d/?car=%s&sweep=1&probe=1&wait=%d%s' % (port, car, wait, one)],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def stop():
            nonlocal edge, prof
            if edge:
                subprocess.run(['taskkill', '/PID', str(edge.pid), '/T', '/F'], capture_output=True)
                time.sleep(0.5)
                shutil.rmtree(prof, ignore_errors=True)
                edge = None

        def read():
            if os.path.exists(lines):
                with open(lines, encoding='utf-8') as f:
                    for ln in f:
                        try:
                            r = json.loads(ln)
                        except ValueError:
                            continue
                        if r.get('car') in todo and r['car'] not in got:
                            got[r['car']] = r
                            print('%3d/%d %-14s %s' % (len(got), len(todo), r['car'], '; '.join(problems(r)) or 'ok'), flush=True)

        i = 0
        while i < len(todo):
            if cars:                                   # a short list: one Edge per car (the page loads only that car)
                launch(todo[i])
            else:
                launch(todo[i])
            last, n0 = time.time(), len(got)
            while True:
                time.sleep(0.5)
                read()
                if len(got) != n0:
                    last, n0 = time.time(), len(got)
                    if cars:
                        break
                rest = [c for c in todo[i:] if c not in got]
                if not rest:
                    i = len(todo)
                    break
                if time.time() - last > timeout:       # the next car hangs: note it and restart Edge after it
                    stuck = rest[0]
                    got[stuck] = {'car': stuck, 'fatal': 'no report within %d s' % timeout}
                    print('%3d/%d %-14s TIMEOUT' % (len(got), len(todo), stuck), flush=True)
                    i = todo.index(stuck) + 1
                    break
            if cars:
                i += 1
            elif i < len(todo) and not [c for c in todo[i:] if c not in got]:
                break
        stop()
        res = [got[c] for c in todo if c in got]
        if out:
            with open(out, 'w', encoding='utf-8') as f:
                json.dump(res, f, indent=0)
        return res
    finally:
        if edge:
            subprocess.run(['taskkill', '/PID', str(edge.pid), '/T', '/F'], capture_output=True)
        srv.kill()
        time.sleep(0.3)
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('models')
    ap.add_argument('--cars', help='comma list (default: every car)')
    ap.add_argument('--from', dest='start', help='start the full list at this car')
    ap.add_argument('--out', help='write the reports as JSON')
    ap.add_argument('--size', default='1600,900')
    ap.add_argument('--timeout', type=int, default=60)
    ap.add_argument('--wait', type=int, default=1500, help='ms after the first frames before measuring')
    a = ap.parse_args()
    res = run(a.models, a.cars.split(',') if a.cars else None, a.start, a.out, a.size, a.timeout, a.wait)
    bad = [r for r in res if problems(r)]
    print('\n%d cars, %d OK, %d with problems' % (len(res), len(res) - len(bad), len(bad)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
