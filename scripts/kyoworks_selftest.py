"""Run the KyoWorks prototype's selftests (real pointer/key handlers) or its bench in headless Edge and print the results.

    python -I scripts/kyoworks_selftest.py [selftest|import|app|bench] [W,H] [extra query, e.g. rs=0.5&msaa=2]

selftest (default) = import, then app. Both start their own scripts/kyoworks_serve.py on a free port with a throwaway app
data folder (KYOWORKS_DATA) and a tiny synthetic model export (scripts/kyoworks_fixture.py), so no real model is needed:
  import  GET /api/models before any import (state none), a POST from another origin (refused), then the server
          remembers a path that is gone: the page must show only the import screen; a bad path is refused; the
          fixture folder is loaded and remembered; the page reloads into the car; CHANGE MODELS opens the screen with
          CANCEL, and Escape closes it; QUIT shows the stopped screen and the server process ends.
  app     the fixture as a zip, then the 3D app's own ?selftest=1 on the fixture car, plus a share code export.
bench measures the user's own imported models (the server reads the path remembered in app data, as a normal start does).
Edge gets its own throwaway profile under %TEMP% and a local debugging port; the script stops the Edge and the server it started.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kyoworks_fixture  # noqa: E402


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def start_server(port, data_dir=None):
    env = dict(os.environ)
    if data_dir:
        env['KYOWORKS_DATA'] = data_dir
        env.setdefault('KYOWORKS_PHOTOS', os.path.join(data_dir, 'photos'))   # photo mode PNGs stay in the test's folder
    p = subprocess.Popen([sys.executable, '-I', os.path.join(HERE, 'kyoworks_serve.py'), str(port)], env=env,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/api/models' % port, timeout=1)
            return p
        except Exception:
            time.sleep(0.1)
    p.kill()
    raise SystemExit('the KyoWorks server did not start')


def http(port, path, body=None, headers=None):
    req = urllib.request.Request('http://127.0.0.1:%d%s' % (port, path), method='GET' if body is None else 'POST',
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers=dict({'Content-Type': 'application/json'}, **(headers or {})))
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')


def edge(port, query, size, tag='SELFTEST ', timeout=90):
    dbg = free_port()
    prof = tempfile.mkdtemp(prefix='kyoworks_edge_')
    p = subprocess.Popen([EDGE, '--headless=new', '--remote-debugging-port=%d' % dbg, '--user-data-dir=' + prof, '--no-first-run',
                          '--use-angle=d3d11', '--ignore-gpu-blocklist', '--window-size=' + size,
                          'http://127.0.0.1:%d/?%s' % (port, query)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(timeout):
            time.sleep(1)
            try:
                pages = json.load(urllib.request.urlopen('http://127.0.0.1:%d/json' % dbg, timeout=2))
            except Exception:
                continue
            for pg in pages:
                t = pg.get('title', '')
                if pg.get('type') == 'page' and '127.0.0.1:%d' % port in pg.get('url', '') and t.startswith(tag):
                    raw = t[len(tag):].replace('&quot;', '"').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
                    return json.loads(raw)
        return {'error': 'no result'}
    finally:
        subprocess.run(['taskkill', '/PID', str(p.pid), '/T', '/F'], capture_output=True)
        time.sleep(0.5)
        shutil.rmtree(prof, ignore_errors=True)


def run_import(size, extra):
    tmp = tempfile.mkdtemp(prefix='kyoworks_selftest_')
    data, fixture = os.path.join(tmp, 'appdata'), kyoworks_fixture.write(os.path.join(tmp, 'models'))
    port = free_port()
    out = {}
    srv = start_server(port, data)
    try:
        out['httpFirstLaunch'] = http(port, '/api/models')[1]
        out['httpForeignOriginStatus'] = http(port, '/api/models', {'path': fixture}, {'Origin': 'http://example.com'})[0]
        out['httpBadPath'] = http(port, '/api/models', {'path': os.path.join(tmp, 'no-such-folder')})[1]
    finally:
        srv.kill()
    # a remembered path that is gone: the next start must ask for the models again
    os.makedirs(data, exist_ok=True)
    with open(os.path.join(data, 'kyoworks.json'), 'w', encoding='utf-8') as f:
        json.dump({'models': os.path.join(tmp, 'moved-away', 'models.zip')}, f)
    srv = start_server(port, data)
    try:
        out['httpSavedPathGone'] = http(port, '/api/models')[1]
        out['page'] = edge(port, 'selftest=import&fixture=%s%s' % (urllib.parse.quote(fixture), extra), size)
        for _ in range(50):                            # the page ends with QUIT: the server must stop on its own
            if srv.poll() is not None:
                break
            time.sleep(0.1)
        out['serverStoppedByQuit'] = srv.poll() is not None
        with open(os.path.join(data, 'kyoworks.json'), encoding='utf-8') as f:
            out['remembered'] = json.load(f).get('models') == os.path.abspath(fixture)
    finally:
        srv.kill()
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def run_app(size, extra):
    tmp = tempfile.mkdtemp(prefix='kyoworks_selftest_')
    data, fixture = os.path.join(tmp, 'appdata'), kyoworks_fixture.write(os.path.join(tmp, 'models'), make_zip=True)
    port = free_port()
    srv = start_server(port, data)
    try:
        st = http(port, '/api/models', {'path': os.path.join(fixture, 'kyoworks_fixture.zip')})[1]
        out = {'import': {k: st.get(k) for k in ('state', 'cars')}}
        out.update(edge(port, 'selftest=1' + extra, size))
        return out
    finally:
        srv.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def run_bench(size, extra):
    port = free_port()
    srv = start_server(port)
    try:
        st = http(port, '/api/models')[1]
        if st.get('state') != 'ok':
            return {'error': 'bench needs your imported models (state %s): start KyoWorks and import them first' % st.get('state')}
        return edge(port, 'bench=1' + extra, size, tag='BENCH ', timeout=120)
    finally:
        srv.kill()


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'selftest'
    size = sys.argv[2] if len(sys.argv) > 2 else '1600,900'
    extra = ('&' + sys.argv[3]) if len(sys.argv) > 3 else ''
    if mode == 'bench':
        out = run_bench(size, extra)
    elif mode == 'import':
        out = run_import(size, extra)
    elif mode == 'app':
        out = run_app(size, extra)
    else:
        out = {'import': run_import(size, extra), 'app': run_app(size, extra)}
    print(json.dumps(out, indent=1))
    return 0 if '"error"' not in json.dumps(out) else 1


if __name__ == '__main__':
    sys.exit(main())
