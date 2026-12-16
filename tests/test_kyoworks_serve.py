"""KyoWorks import (scripts/kyoworks_serve.py): a model export is checked (game.json + <name>.glb/.opts.json pairs), its path is
remembered in app data (KYOWORKS_DATA here), a remembered path that is gone reads as "missing", and the HTTP API refuses
POSTs from other origins. Uses the synthetic fixture (scripts/kyoworks_fixture.py); no real model, no browser."""
import functools
import http.server
import json
import struct
import os
import pathlib
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import kyoworks_fixture as fx  # noqa: E402
import kyoworks_serve as ks  # noqa: E402


class KyoWorksImport(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='kw_test_')
        self.old = os.environ.get('KYOWORKS_DATA')
        os.environ['KYOWORKS_DATA'] = os.path.join(self.tmp, 'appdata')
        self.fixture = fx.write(os.path.join(self.tmp, 'models'), make_zip=True)

    def tearDown(self):
        if self.old is None:
            os.environ.pop('KYOWORKS_DATA', None)
        else:
            os.environ['KYOWORKS_DATA'] = self.old
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_folder_and_zip_are_valid(self):
        for p in (self.fixture, os.path.join(self.fixture, 'kyoworks_fixture.zip')):
            with self.subTest(path=p):
                m, problems = ks.validate(p)
                self.assertIsNotNone(m, problems)
                self.assertEqual(problems, [])
                self.assertEqual([e['model'] for e in m.index], ['futo', 'kwdonor'])
                self.assertTrue(m.fit_table())

    def test_invalid_exports(self):
        empty = os.path.join(self.tmp, 'empty')
        os.makedirs(empty)
        no_game = os.path.join(self.tmp, 'nogame')
        shutil.copytree(self.fixture, no_game)
        os.remove(os.path.join(no_game, 'game.json'))
        no_opts = os.path.join(self.tmp, 'noopts')
        shutil.copytree(self.fixture, no_opts)
        os.remove(os.path.join(no_opts, 'futo.opts.json'))
        os.remove(os.path.join(no_opts, 'kwdonor.opts.json'))
        notzip = os.path.join(self.tmp, 'x.txt')
        pathlib.Path(notzip).write_text('hello')
        cases = {os.path.join(self.tmp, 'gone'): 'Not found', notzip: 'Not a zip', no_game: 'No game.json',
                 no_opts: 'No car models', empty: 'No game.json', '': 'No path'}
        for p, want in cases.items():
            with self.subTest(path=p):
                m, problems = ks.validate(p)
                self.assertIsNone(m)
                self.assertTrue(any(want in x for x in problems), problems)

    def test_word_names_from_other_cars(self):
        folder = os.path.join(self.tmp, 'models')
        with open(os.path.join(folder, 'futo_tuning.opts.json'), 'w', encoding='utf-8') as f:   # made up here: a preset's word
            json.dump({'extraCategories': {'1000': 'Layer A'}, 'extraLabels': {'4000000000': 'Shiny'},
                       'kits': {'1': [[1000, 4000000000], [5, 'x']]}}, f)
        m, _ = ks.validate(folder)
        self.assertIsNone(m.word_names())                    # built in the background; None until then
        names = m.word_names(wait=True)
        self.assertEqual(names[4000000000], 'Layer A \u00b7 Shiny')

    def test_damaged_zip_is_named(self):
        z = os.path.join(self.tmp, 'models', 'kyoworks_fixture.zip')
        with open(z, 'rb') as f:
            b = f.read()
        cut = os.path.join(self.tmp, 'cut.zip')
        with open(cut, 'wb') as f:
            f.write(b[:len(b) // 2])
        m, problems = ks.validate(cut)
        self.assertIsNone(m)
        self.assertIn('damaged or incomplete', problems[0])

    def test_remembered_and_missing(self):
        lib = ks.Library()
        lib.load_saved()
        self.assertEqual(lib.status()['state'], 'none')
        self.assertEqual(lib.set(os.path.join(self.tmp, 'gone'))['state'], 'invalid')
        self.assertFalse(os.path.exists(ks.config_path()))            # nothing remembered for a bad path
        st = lib.set(self.fixture)
        self.assertEqual((st['state'], st['cars']), ('ok', 2))
        self.assertEqual(json.loads(pathlib.Path(ks.config_path()).read_text())['models'], os.path.abspath(self.fixture))
        lib2 = ks.Library()
        lib2.load_saved()
        self.assertEqual(lib2.status()['state'], 'ok')
        moved = self.fixture + '-moved'
        os.rename(self.fixture, moved)
        self.assertEqual(lib2.status()['state'], 'missing')
        self.assertIsNone(lib2.current())
        lib3 = ks.Library()
        lib3.load_saved()
        self.assertEqual(lib3.status()['state'], 'missing')

    def test_http(self):
        lib = ks.Library()
        handler = type('H', (ks.Handler,), {'library': lib})
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(handler, directory=str(ROOT / 'kyoworks')))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        port = srv.server_address[1]

        def call(path, body=None, headers=None):
            req = urllib.request.Request('http://127.0.0.1:%d%s' % (port, path), method='GET' if body is None else 'POST',
                                         data=None if body is None else json.dumps(body).encode(),
                                         headers=dict({'Content-Type': 'application/json'}, **(headers or {})))
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                return e.code, e.read()
        try:
            self.assertEqual(json.loads(call('/api/models')[1])['state'], 'none')
            self.assertEqual(call('/models/index.json')[0], 404)
            self.assertEqual(call('/api/models', {'path': self.fixture}, {'Origin': 'http://example.com'})[0], 403)
            self.assertEqual(call('/api/models', {'path': self.fixture}, {'Content-Type': 'text/plain'})[0], 403)
            self.assertEqual(lib.status()['state'], 'none')
            code, body = call('/api/models', {'path': self.fixture})
            self.assertEqual((code, json.loads(body)['state']), (200, 'ok'))
            first = json.loads(call('/models/index.json')[1])[0]
            self.assertEqual((first['model'], set(first)), ('futo', {'model', 'name', 'cls', 'make'}))
            self.assertEqual((ks.car_make("'85 Karin Futo"), ks.car_make('Declasse Akane'), ks.car_make('Futo')), ('Karin', 'Declasse', ''))
            code, body = call('/models/futo.glb')
            self.assertEqual((code, body[:4]), (200, b'glTF'))
            req = urllib.request.Request('http://127.0.0.1:%d/models/futo.glb' % port)
            with urllib.request.urlopen(req, timeout=10) as r:
                etag = r.headers['ETag']
            self.assertTrue(etag)
            self.assertEqual(call('/models/futo.glb', headers={'If-None-Match': etag})[0], 304)   # cached copy is current
            self.assertIsNone(json.loads(call('/api/models')[1])['car'])
            self.assertEqual(call('/api/prefs', {'car': 'nosuchcar'})[0], 400)
            self.assertEqual(call('/api/prefs', {'car': 'futo'}, {'Origin': 'http://example.com'})[0], 403)
            self.assertEqual(call('/api/prefs', {'car': 'futo'})[0], 200)
            self.assertEqual(json.loads(call('/api/models')[1])['car'], 'futo')                     # the last car is remembered
            code, body = call('/models/car.json?car=futo')                                          # the car's own data
            self.assertEqual(code, 200)
            self.assertEqual(set(json.loads(body)), {'model', 'cats', 'geo', 'prints', 'rims', 'have', 'regions'})
            self.assertEqual(call('/models/car.json?car=nosuch')[0], 404)
            code, body = call('/api/import', {'code': 'SGV2-' + 'A' * 100000})                    # too big: refused, read, not reset
            self.assertEqual((code, json.loads(body)['error']), (413, 'too_big'))
            old = os.environ.pop('KYOWORKS_SWEEP', None)                                             # the sweep's report: dev only
            try:
                self.assertEqual(call('/api/sweep', {'car': 'futo'})[0], 404)
                os.environ['KYOWORKS_SWEEP'] = out = os.path.join(self.tmp, 'sweep.jsonl')
                self.assertEqual(call('/api/sweep', {'car': 'futo', 'ms': {'glb': 1}})[0], 200)
                with open(out, encoding='utf-8') as f:
                    self.assertEqual(json.loads(f.readline())['car'], 'futo')
            finally:
                os.environ.pop('KYOWORKS_SWEEP', None)
                if old:
                    os.environ['KYOWORKS_SWEEP'] = old
            for bad in ('/models/f/game.json', '/models/f/..%2Fgame.json', '/models/f/part_00.glb', '/models/f/futo.opts.json'):
                self.assertEqual(call(bad)[0], 404, bad)                                            # only pack part/image files
            self.assertEqual(call('/models/rimzones.json?mesh=../x')[0], 404)
            code, body = call('/api/export', {'car': 'futo', 'picks': [['pack/123', '12345678']]})
            self.assertEqual((code, json.loads(body)['error']), (400, 'unknown_slot'))                # not a category of this car
            code, body = call('/api/export', {'car': 'futo', 'picks': []})
            self.assertEqual(code, 200)
            self.assertTrue(json.loads(body)['code'].startswith('SGV2-'))
            code, body = call('/api/export', {'car': 'futo', 'picks': [['nope/kind', '12345678']]})
            self.assertEqual((code, json.loads(body)['error']), (400, 'unknown_slot'))
            sg = json.loads(call('/api/export', {'car': 'futo', 'picks': []})[1])['code']             # import reads it back
            code, body = call('/api/import', {'code': sg})
            got = json.loads(body)
            self.assertEqual((code, got['car'], got['model']), (200, 'futo', '%08x' % ks._exporter().model_hash('futo')))
            self.assertTrue(got['words'] and all(len(w) == 8 for w in got['words']))
            for bad, err in (('', 'share_empty'), ('hello', 'share_not_code'), (sg[:-3] + 'AAA', 'share_checksum')):
                code, body = call('/api/import', {'code': bad})
                self.assertEqual((code, json.loads(body)['error']), (400, err), bad)
            self.assertEqual(call('/api/pick', {'kind': 'other'})[0], 400)
            # remembered UI state (the page's kw* keys), the version, page errors to the log, diagnostics, fixed links
            st = json.loads(call('/api/models')[1])
            self.assertEqual((st['version'], st['ui']), (ks.VERSION, {}))
            ui = {'kwUnits': '"imperial"', 'kwPlate:futo': 'AB CDE', 'kwFilters': '{"changed":true}'}
            self.assertEqual(call('/api/prefs', {'ui': ui})[0], 200)
            st = json.loads(call('/api/models')[1])
            self.assertEqual((st['ui'], st['car']), (ui, 'futo'))                                 # the car is kept too
            for bad in ({'ui': {'other': 'x'}}, {'ui': {'kwUnits': 3}}, {'ui': {'kwX': 'y' * 9000}}, {'ui': []}, {}):
                self.assertEqual(call('/api/prefs', bad)[0], 400, bad)
            self.assertEqual(call('/api/log', {'msg': 'TypeError: x is undefined\n at kw.js:1'})[0], 200)
            d = json.loads(call('/api/diag')[1])
            self.assertEqual((d['app'], d['version'], d['models']['state'], d['models']['cars']), ('KyoWorks', ks.VERSION, 'ok', 2))
            self.assertTrue(any('page: TypeError: x is undefined at kw.js:1' in x for x in d['log']))
            self.assertNotIn(os.path.expanduser('~'), json.dumps(d))                               # the home folder shows as ~
            # saved builds: checked, kept in app data, newest first, forgotten by id
            self.assertEqual(json.loads(call('/api/builds')[1]), {'builds': []})
            good = {'name': ' My  build ', 'car': 'futo', 'picks': [['pack/12', '0a1b2c3d']], 'plate': 'AB CDE', 'code': 'SGV2-x', 'thumb': 'data:image/jpeg;base64,AAAA'}
            code, body = call('/api/builds', good)
            self.assertEqual(code, 200)
            bid = json.loads(body)['id']
            got = json.loads(call('/api/builds')[1])['builds']
            self.assertEqual([(b['id'], b['name'], b['car'], b['carName'], b['picks'], b['plate']) for b in got],
                             [(bid, 'My build', 'futo', 'Synthetic Test Car', [['pack/12', '0a1b2c3d']], 'AB CDE')])
            for k, v in (('car', 'nosuch'), ('name', ''), ('name', 'x' * 41), ('picks', [['pack/12', 'XYZ']]), ('picks', 'no'),
                         ('thumb', 'data:image/png;base64,AA'), ('thumb', 'data:image/jpeg;base64,' + 'A' * 50000), ('code', 'nope')):
                self.assertEqual(call('/api/builds', dict(good, **{k: v}))[0], 400, k)
            self.assertEqual(call('/api/builds/delete', {'id': '../x'})[0], 400)
            self.assertEqual(call('/api/builds/delete', {'id': bid})[0], 200)
            self.assertEqual(json.loads(call('/api/builds')[1]), {'builds': []})
            # photo mode PNGs: a real PNG, saved to KYOWORKS_PHOTOS under a name from the car and the time
            import base64
            import zlib
            raw = b''.join(b'\x00' + b'\x00\x00\x00' * 16 for _ in range(16))
            chunk = lambda k, d: struct.pack('>I', len(d)) + k + d + struct.pack('>I', zlib.crc32(k + d) & 0xffffffff)
            png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 16, 16, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
            os.environ['KYOWORKS_PHOTOS'] = os.path.join(self.tmp, 'photos')
            try:
                code, body = call('/api/photo', {'car': 'futo', 'png': 'data:image/png;base64,' + base64.b64encode(png).decode()})
                got = json.loads(body)
                self.assertEqual(code, 200)
                self.assertRegex(got['name'], r'^KyoWorks-futo-\d{8}-\d{6}\.png$')
                with open(os.path.join(self.tmp, 'photos', got['name']), 'rb') as f:
                    self.assertEqual(f.read(), png)
                for bad in ({'car': 'futo', 'png': 'data:image/jpeg;base64,AAAA'}, {'car': '../x', 'png': 'data:image/png;base64,' + base64.b64encode(png).decode()},
                            {'car': 'futo', 'png': 'data:image/png;base64,' + base64.b64encode(b'not a png at all').decode()}):
                    self.assertEqual(call('/api/photo', bad)[0], 400)
                self.assertEqual(call('/api/reveal', {'what': 'elsewhere'})[0], 400)
            finally:
                os.environ.pop('KYOWORKS_PHOTOS', None)
            os.environ['KYOWORKS_NO_BROWSER'] = '1'
            try:
                self.assertEqual(call('/api/link', {'to': 'releases'})[0], 200)
                self.assertEqual(call('/api/link', {'to': 'https://example.com'})[0], 400)        # only the fixed pages
            finally:
                os.environ.pop('KYOWORKS_NO_BROWSER', None)
        finally:
            srv.shutdown()
            srv.server_close()


    def test_window_geometry(self):
        """The window opens at its last size and place (kyoworks.json 'window'), else 1600 x 960; nonsense is ignored."""
        self.assertEqual(ks.window_geometry(), {'width': 1600, 'height': 960})
        ks.write_config({'window': {'width': 1300, 'height': 800, 'x': 40, 'y': -8}})
        self.assertEqual(ks.window_geometry(), {'width': 1300, 'height': 800, 'x': 40, 'y': -8})
        ks.write_config({'window': {'width': 20, 'height': 'big', 'x': 99999, 'y': 0}})
        self.assertEqual(ks.window_geometry(), {'width': 1600, 'height': 960})


class KyoWorksApp(unittest.TestCase):
    """The app side: pickers run on the loop's thread (the main thread in the app, for macOS Tk), QUIT stops it,
    /api/ping answers, and the app-data folder follows the platform (old SaveFlow config still read)."""

    def test_picks_run_on_the_loop_thread_and_quit_stops_it(self):
        seen = []

        def picker(kind, root):
            seen.append((kind, threading.current_thread().name))
            if kind == 'zip':
                raise RuntimeError('no display')
            return '/models/here'
        app = ks.App(picker=picker, use_tk=False)
        t = threading.Thread(target=app.loop, name='main-loop', daemon=True)
        t.start()
        self.assertEqual(app.pick('folder', timeout=5), '/models/here')
        with self.assertRaises(RuntimeError):
            app.pick('zip', timeout=5)
        self.assertEqual(seen, [('folder', 'main-loop'), ('zip', 'main-loop')])
        app.quit()
        t.join(5)
        self.assertFalse(t.is_alive())

    def test_quit_and_ping_over_http(self):
        app = ks.App(picker=lambda kind, root: None, use_tk=False)
        old = ks.APP
        ks.APP = app
        srv = ks.make_server(0)
        app.server = srv
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        port = srv.server_address[1]
        loop = threading.Thread(target=app.loop, daemon=True)
        loop.start()
        try:
            with urllib.request.urlopen('http://127.0.0.1:%d/api/ping' % port, timeout=5) as r:
                self.assertEqual(json.load(r)['app'], 'kyoworks')
            req = urllib.request.Request('http://127.0.0.1:%d/api/pick' % port, data=b'{"kind": "folder"}', method='POST',
                                         headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=5) as r:
                self.assertEqual(json.load(r), {'cancelled': True})
            req = urllib.request.Request('http://127.0.0.1:%d/api/quit' % port, data=b'{}', method='POST',
                                         headers={'Content-Type': 'application/json', 'Origin': 'http://example.com'})
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual(e.exception.code, 403)                # another site can't stop it
            self.assertTrue(loop.is_alive())
            req = urllib.request.Request('http://127.0.0.1:%d/api/quit' % port, data=b'{}', method='POST',
                                         headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=5) as r:
                self.assertEqual(json.load(r), {'quitting': True})
            loop.join(5)
            self.assertFalse(loop.is_alive())                     # the loop ended and shut the server down
        finally:
            ks.APP = old
            app.quit()

    def test_app_window(self):
        """--app in its own window (a fake pywebview): pickers are the window's dialogs, closing it stops the app, a web view
        without WebGL 2 hands over to the browser and the server keeps running until QUIT."""
        from unittest import mock

        class Win:
            def __init__(self):
                self.closed, self.dialogs, self.shown = threading.Event(), [], 0
            def create_file_dialog(self, kind, file_types=()):
                self.dialogs.append(kind)
                return ('C:/models/export.zip',) if kind == 10 else None
            def destroy(self):
                self.closed.set()
            def restore(self):
                pass
            def show(self):
                self.shown += 1

        class FakeWebview:
            class FileDialog:
                OPEN, FOLDER = 10, 20
            def __init__(self):
                self.win, self.created = Win(), []
            def create_window(self, title, url, **kw):
                self.created.append(url)
                return self.win
            def start(self, **kw):
                self.win.closed.wait(10)

        def post(port, path, body=b'{}'):
            req = urllib.request.Request('http://127.0.0.1:%d%s' % (port, path), data=body, method='POST', headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=5) as r:
                return json.load(r)

        old = ks.APP
        try:
            for case in ('close', 'fallback'):
                wv, app = FakeWebview(), ks.App(picker=lambda kind, root: 'tk-picker', use_tk=False)
                ks.APP = app
                srv = ks.make_server(0)
                app.server = srv
                threading.Thread(target=srv.serve_forever, daemon=True).start()
                port = srv.server_address[1]
                app.use_window('http://127.0.0.1:%d/' % port, wv)
                loop = threading.Thread(target=app.loop, daemon=True)
                with mock.patch.object(ks.webbrowser, 'open') as opened:
                    loop.start()
                    for _ in range(50):
                        if app.window is not None:
                            break
                        time.sleep(0.05)
                    self.assertEqual(wv.created, ['http://127.0.0.1:%d/?app=window' % port])
                    self.assertEqual(post(port, '/api/pick', b'{"kind": "zip"}'), {'path': 'C:/models/export.zip'})     # the window's dialog
                    self.assertEqual(post(port, '/api/pick', b'{"kind": "folder"}'), {'cancelled': True})
                    self.assertEqual(wv.win.dialogs, [10, 20])
                    self.assertEqual(post(port, '/api/show'), {'window': True})
                    self.assertEqual(post(port, '/api/open', b'{"car": "futo"}'), {'opened': True})
                    opened.assert_called_with('http://127.0.0.1:%d/?car=futo' % port)
                    if case == 'close':
                        wv.win.destroy()                             # the user closes the window
                        loop.join(5)
                        self.assertFalse(loop.is_alive())            # ... and KyoWorks stopped
                    else:
                        self.assertEqual(post(port, '/api/fallback'), {'browser': True})
                        opened.assert_called_with('http://127.0.0.1:%d/?note=webgl2' % port)
                        time.sleep(0.3)
                        self.assertTrue(loop.is_alive())             # the window closed, the server serves the browser
                        self.assertEqual(post(port, '/api/show'), {'window': False})
                        self.assertEqual(post(port, '/api/pick', b'{"kind": "zip"}'), {'path': 'tk-picker'})
                        self.assertEqual(post(port, '/api/quit'), {'quitting': True})
                        loop.join(5)
                        self.assertFalse(loop.is_alive())
                app.quit()
        finally:
            ks.APP = old

    def test_second_start_and_versions(self):
        """A second --app start hands off to a running copy of the same version only; an older copy (no version in its
        ping) or another version is asked to quit (POST /api/quit) so the new one starts fresh."""
        class Fake(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                body = json.dumps(dict({'app': 'kyoworks', 'pid': 1}, **({'version': self.server.ver} if self.server.ver else {}))).encode()
                self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)

            def do_POST(self):
                self.server.quits += 1
                self.send_response(200); self.end_headers(); self.wfile.write(b'{"quitting": true}')
                if self.server.obey:
                    threading.Thread(target=self.server.shutdown, daemon=True).start()

        def fake(ver, obey=True):
            srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fake)
            srv.ver, srv.obey, srv.quits = ver, obey, 0
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            with open(ks.instance_path(), 'w', encoding='utf-8') as f:
                json.dump({'port': srv.server_address[1], 'pid': 1}, f)
            return srv

        tmp = tempfile.mkdtemp()
        old = os.environ.get('KYOWORKS_DATA')
        os.environ['KYOWORKS_DATA'] = tmp
        try:
            self.assertIsNone(ks.running_copy())                       # no instance.json
            same = fake(ks.VERSION)
            self.assertEqual(ks.running_copy()['version'], ks.VERSION)
            self.assertEqual(ks.serve(0, app_mode=True, browser=False), 0)   # handed off: no second server
            self.assertEqual(same.quits, 0)
            same.shutdown(); same.server_close()
            older = fake('')                                           # 0.2.0 and before: no version
            run = ks.running_copy()
            self.assertEqual(run['version'], '')
            self.assertTrue(ks.quit_running(run, wait=5))
            self.assertEqual(older.quits, 1)
            self.assertIsNone(ks.running_copy())
            older.server_close()
            stuck = fake("0.0.1", obey=False)                          # won't stop: shown instead, nothing else starts
            wait0, ks.QUIT_WAIT = ks.QUIT_WAIT, 0.6
            self.assertFalse(ks.quit_running(ks.running_copy(), wait=0.6))
            self.assertEqual(ks.serve(0, app_mode=True, browser=False), 0)
            self.assertEqual(stuck.quits, 2)
            ks.QUIT_WAIT = wait0
            stuck.shutdown(); stuck.server_close()
        finally:
            if old is None:
                os.environ.pop('KYOWORKS_DATA', None)
            else:
                os.environ['KYOWORKS_DATA'] = old
            shutil.rmtree(tmp, ignore_errors=True)

    def test_save_clip(self):
        """A turntable clip is saved only when it is a WebM, next to the photos."""
        import base64
        tmp = tempfile.mkdtemp(prefix='kw_clip_')
        old = os.environ.get('KYOWORKS_PHOTOS')
        os.environ['KYOWORKS_PHOTOS'] = tmp
        try:
            webm = b'\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm' + b'\0' * 64
            url = 'data:video/webm;base64,' + base64.b64encode(webm).decode()
            path = ks.save_clip('elegy', url)
            self.assertTrue(path.endswith('.webm') and os.path.dirname(path) == tmp)
            with open(path, 'rb') as f:
                self.assertEqual(f.read(), webm)
            for car, data in [('elegy', 'data:video/webm;base64,' + base64.b64encode(b'\x89PNG' + b'\0' * 80).decode()),
                              ('../x', url), ('elegy', 'data:image/png;base64,AAAA'), ('elegy', 'data:video/webm;base64,!!')]:
                with self.assertRaises(ValueError):
                    ks.save_clip(car, data)
        finally:
            if old is None:
                os.environ.pop('KYOWORKS_PHOTOS', None)
            else:
                os.environ['KYOWORKS_PHOTOS'] = old
            shutil.rmtree(tmp, ignore_errors=True)

    def test_clipboard_only_codes(self):
        """/api/clipboard sends an SGV2 code and nothing else that is on the clipboard."""
        real = ks.clipboard_text
        try:
            for text, want in [('  SGV2-' + 'a1B2' * 10 + '\n', 'SGV2-' + 'a1B2' * 10), ('my password', None), ('SGV2-short', None),
                               ('SGV2-' + 'a' * 40 + ' and more', None), (None, None), ('', None)]:
                ks.clipboard_text = lambda t=text: t
                self.assertEqual(ks.clipboard_code(), want, text)
        finally:
            ks.clipboard_text = real

    def test_tested_list(self):
        """data/kyoworks_tested.json is merged with the user's copy (it wins); bad keys are dropped; /api/reveal tested
        makes the user's copy from the bundled list."""
        tmp = tempfile.mkdtemp()
        old = {k: os.environ.get(k) for k in ('KYOWORKS_DATA', 'KYOWORKS_NO_BROWSER')}
        os.environ['KYOWORKS_DATA'] = tmp
        os.environ['KYOWORKS_NO_BROWSER'] = '1'
        try:
            bundled = ks.tested_map()
            self.assertIn('174ff8a9', bundled)                         # the repo's own list
            self.assertFalse(os.path.exists(ks.user_tested_path()))
            path = ks.user_tested_path(create=True)
            with open(path, encoding='utf-8') as f:
                self.assertIn('174ff8a9', json.load(f)['tested'])
            with open(path, 'w', encoding='utf-8') as f:
                json.dump({'tested': {'174FF8A9': {'date': '2027-01-01', 'note': 'again'}, 'pack/12:6b7a4ffa': {'note': 'x' * 500},
                                      'nope': {}, 'pack/1:zz': {}, '1234567': {}}}, f)
            got = ks.tested_map()
            self.assertEqual(got['174ff8a9'], {'date': '2027-01-01', 'note': 'again'})
            self.assertEqual(len(got['pack/12:6b7a4ffa']['note']), 200)
            self.assertEqual(sorted(got), ['174ff8a9', 'pack/12:6b7a4ffa'])
            with open(path, 'w', encoding='utf-8') as f:
                f.write('{broken')
            self.assertEqual(ks.tested_map(), bundled)                 # a broken copy: the bundled list still shows
        finally:
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
            shutil.rmtree(tmp, ignore_errors=True)

    def test_app_data_folder(self):
        old = {k: os.environ.get(k) for k in ('KYOWORKS_DATA', 'LOCALAPPDATA')}
        tmp = tempfile.mkdtemp(prefix='kw_appdata_')
        try:
            os.environ.pop('KYOWORKS_DATA', None)
            os.environ['LOCALAPPDATA'] = tmp
            d = ks.data_dir()
            self.assertEqual(os.path.basename(d), 'KyoWorks')
            if sys.platform == 'darwin':
                self.assertIn(os.path.join('Library', 'Application Support'), d)
            elif os.name == 'nt':
                self.assertEqual(os.path.dirname(d), tmp)
            legacy = os.path.join(tmp, 'SaveFlow')                # where it lived before: still read once
            os.makedirs(legacy)
            with open(os.path.join(legacy, 'kyoworks.json'), 'w', encoding='utf-8') as f:
                json.dump({'models': 'C:/old/path'}, f)
            if not os.path.exists(ks.config_path()):
                self.assertEqual(ks.read_config(), {'models': 'C:/old/path'})
            os.environ['KYOWORKS_DATA'] = os.path.join(tmp, 'override')
            self.assertEqual(ks.data_dir(), os.path.join(tmp, 'override'))
            self.assertEqual(ks.read_config(), {})                # an override never reads the old place
        finally:
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
