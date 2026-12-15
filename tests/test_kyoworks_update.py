"""KyoWorks updates (scripts/kyoworks_update.py and the /api/update/* side of kyoworks_serve.py): which release counts as
newer, the installer's file name per platform, SHA256SUMS, the download and its check, the install hand-off (nothing is run:
the spawn is recorded) and the release page on every failure. GitHub is a local stand-in (KYOWORKS_UPDATE_API)."""
import hashlib
import http.server
import json
import os
import pathlib
import shutil
import sys
import tempfile
import threading
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import kyoworks_update as ku  # noqa: E402
import kyoworks_serve as ks  # noqa: E402


def rel(tag, pre=False, draft=False, assets=()):
    return {'tag_name': tag, 'prerelease': pre, 'draft': draft, 'html_url': 'https://example.invalid/r/' + tag,
            'assets': [{'name': n, 'browser_download_url': u} for n, u in assets]}


class FakeGitHub:
    """A local HTTP server: path -> bytes."""

    def __init__(self, files):
        self.files, self.hits = files, []
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                outer.hits.append(self.path)
                b = outer.files.get(self.path)
                if b is None:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header('Content-Length', str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def log_message(self, *a):
                pass

        self.srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.url = 'http://127.0.0.1:%d' % self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


class Versions(unittest.TestCase):
    def test_parse_and_compare(self):
        self.assertEqual(ku.parse_version('v0.2.10'), (0, 2, 10))
        self.assertEqual(ku.parse_version('0.2.3'), (0, 2, 3))
        for bad in ('0.2', '0.2.3-rc1', 'v1.2.3.4', '', None, 'latest'):
            self.assertIsNone(ku.parse_version(bad), bad)
        self.assertTrue(ku.is_newer('0.2.10', '0.2.9'))
        self.assertFalse(ku.is_newer('0.2.3', '0.2.3'))
        self.assertFalse(ku.is_newer('0.2.2', '0.2.3'))
        self.assertFalse(ku.is_newer('0.3.0-rc1', '0.2.3'))

    def test_latest_picks_the_newest_allowed(self):
        rs = [rel('v0.2.2'), rel('v0.2.5', draft=True), rel('v0.2.4', pre=True), rel('v0.2.3'), rel('v0.3.0-rc1', pre=True), rel('junk')]
        self.assertEqual(ku.latest('0.2.2', True, rs)['version'], '0.2.4')
        self.assertTrue(ku.latest('0.2.2', True, rs)['prerelease'])
        self.assertEqual(ku.latest('0.2.2', False, rs)['version'], '0.2.3')       # prereleases off
        self.assertIsNone(ku.latest('0.2.4', True, rs))                           # up to date (drafts never count)
        self.assertIsNone(ku.latest('0.2.2', True, []))
        with self.assertRaises(ValueError):
            ku.latest('0.2.2', True, {'message': 'Not Found'})                    # what a private repository answers

    def test_asset_names_and_sums(self):
        self.assertEqual(ku.asset_name('0.2.4', 'win32'), 'KyoWorks-0.2.4-Setup.exe')
        self.assertEqual(ku.asset_name('0.2.4', 'darwin', 'arm64'), 'KyoWorks-0.2.4-arm64.dmg')
        self.assertEqual(ku.asset_name('0.2.4', 'darwin', 'x86_64'), 'KyoWorks-0.2.4-x64.dmg')
        self.assertIsNone(ku.asset_name('0.2.4', 'linux'))
        sums = ku.parse_sums('%s  KyoWorks-0.2.4-Setup.exe\n%s *KyoWorks-0.2.4-x64.dmg\nnot a line\n' % ('A' * 64, 'b' * 64))
        self.assertEqual(sums, {'KyoWorks-0.2.4-Setup.exe': 'a' * 64, 'KyoWorks-0.2.4-x64.dmg': 'b' * 64})

    def test_hand_off_commands_quote_paths(self):
        cmd = ku.windows_waiter(4242, r"C:\Temp\it's here\KyoWorks-0.2.4-Setup.exe")
        ps = cmd[-1]
        self.assertIn('Wait-Process -Id 4242', ps)
        self.assertIn("'C:\\Temp\\it''s here\\KyoWorks-0.2.4-Setup.exe'", ps)
        for a in ('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/RELAUNCH=1'):
            self.assertIn("'%s'" % a, ps)
        sh = ku.mac_script(77, "/tmp/a b/K.dmg", "/Applications/My Apps/KyoWorks.app", 'https://x.invalid/r')
        self.assertIn("DMG='/tmp/a b/K.dmg'", sh)
        self.assertIn("APP='/Applications/My Apps/KyoWorks.app'", sh)
        for part in ('hdiutil attach', 'ditto "$MNT/KyoWorks.app" "$APP"', 'mv "$APP.updating" "$APP"', 'hdiutil detach', '$OPEN "$APP"'):
            self.assertIn(part, sh)

    def test_installed_app(self):
        tmp = tempfile.mkdtemp()
        try:
            exe = os.path.join(tmp, 'KyoWorks.exe')
            open(exe, 'w').close()
            self.assertIsNone(ku.installed_app('win32', exe))                     # a portable zip: no uninstaller
            open(os.path.join(tmp, 'unins000.exe'), 'w').close()
            self.assertEqual(ku.installed_app('win32', exe), exe)
            app = os.path.join(tmp, 'KyoWorks.app')
            self.assertEqual(ku.installed_app('darwin', app + '/Contents/MacOS/KyoWorks'), app)
            self.assertIsNone(ku.installed_app('darwin', os.path.join(tmp, 'kyoworks')))
            self.assertIsNone(ku.installed_app())                                 # from source
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class Install(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='kw_upd_')
        self.exe = os.path.join(self.tmp, 'inst', 'KyoWorks.exe')
        os.makedirs(os.path.dirname(self.exe))
        for n in ('KyoWorks.exe', 'unins000.exe'):
            open(os.path.join(self.tmp, 'inst', n), 'w').close()
        self.setup = b'MZ fake installer ' * 5000
        self.gh = FakeGitHub({'/Setup.exe': self.setup})
        self.spawned, self.quit, self.opened = [], [], []

    def tearDown(self):
        self.gh.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def release(self, sha=None, files=('setup', 'sums')):
        name = 'KyoWorks-0.2.4-Setup.exe'
        self.gh.files['/SHA256SUMS'] = ('%s  %s\n' % (sha or hashlib.sha256(self.setup).hexdigest(), name)).encode()
        assets = {}
        if 'setup' in files:
            assets[name] = self.gh.url + '/Setup.exe'
        if 'sums' in files:
            assets['SHA256SUMS'] = self.gh.url + '/SHA256SUMS'
        return {'version': '0.2.4', 'tag': 'v0.2.4', 'page': 'https://example.invalid/r/v0.2.4', 'prerelease': True, 'assets': assets}

    def run_update(self, r, exe=None):
        u = ku.Updater(quit_fn=lambda: self.quit.append(1), opener=self.opened.append, plat='win32', exe=exe or self.exe)
        self.assertTrue(u.start(r, pid=4242, spawn=lambda *a, **k: self.spawned.append(a[0])))
        u.thread.join(30)
        return u.status()

    def test_checked_installer_is_handed_off_and_the_app_quits(self):
        st = self.run_update(self.release())
        self.assertEqual(st['state'], 'installing', st)
        self.assertEqual(st['got'], len(self.setup))
        self.assertEqual(len(self.spawned), 1)
        ps = self.spawned[0][-1]
        self.assertIn('Wait-Process -Id 4242', ps)
        setup = ps.split("-FilePath '")[1].split("'")[0]
        self.assertTrue(setup.endswith('KyoWorks-0.2.4-Setup.exe'))
        with open(setup, 'rb') as f:
            self.assertEqual(f.read(), self.setup)
        shutil.rmtree(os.path.dirname(setup), ignore_errors=True)
        self.assertEqual(self.quit, [1])
        self.assertEqual(self.opened, [])

    def test_every_failure_opens_the_release_page(self):
        portable = os.path.join(self.tmp, 'portable', 'KyoWorks.exe')
        os.makedirs(os.path.dirname(portable))
        open(portable, 'w').close()
        cases = [('checksum', dict(sha='0' * 64), None), ('no_asset', dict(files=('sums',)), None),
                 ('no_asset', dict(files=('setup',)), None), ('not_installed', {}, portable)]
        for code, kw, exe in cases:
            r = self.release(**kw)
            with self.subTest(code=code):
                self.spawned.clear(), self.quit.clear(), self.opened.clear()
                st = self.run_update(r, exe)
                self.assertEqual((st['state'], st['error']), ('error', code))
                self.assertEqual(self.opened, ['https://example.invalid/r/v0.2.4'])
                self.assertEqual((self.spawned, self.quit), ([], []))
        self.gh.files.pop('/Setup.exe')                                           # a download that fails
        self.opened.clear()
        st = self.run_update(self.release())
        self.assertTrue(st['error'].startswith('failed'), st)
        self.assertEqual(self.opened, ['https://example.invalid/r/v0.2.4'])


class ServerSide(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='kw_upd_srv_')
        self.env = {k: os.environ.get(k) for k in ('KYOWORKS_DATA', 'KYOWORKS_UPDATE_API', 'KYOWORKS_NO_BROWSER')}
        self.gh = FakeGitHub({})
        self.list([rel('v0.2.2'), rel('v99.0.1', pre=True), rel('v99.0.0')])
        os.environ.update(KYOWORKS_DATA=self.tmp, KYOWORKS_UPDATE_API=self.gh.url + '/releases', KYOWORKS_NO_BROWSER='1')
        ks.UPDATE.update(checked=0.0, key=None, result=None, busy=0, updater=None)

    def tearDown(self):
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        ks.UPDATE.update(checked=0.0, key=None, result=None, busy=0, updater=None)
        self.gh.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def list(self, rs):
        self.gh.files['/releases'] = json.dumps(rs).encode()

    def test_check_settings_skip_and_cache(self):
        r = ks.check_update(auto=True)
        self.assertEqual((r['current'], r['latest']['version'], r['auto'], r['pre'], r['skipped']), (ks.VERSION, '99.0.1', True, True, False))
        self.assertEqual(ks.set_update_settings(pre=False)['pre'], False)
        self.assertEqual(ks.check_update(auto=True)['latest']['version'], '99.0.0')
        ks.set_update_settings(skip='99.0.0')
        self.assertTrue(ks.check_update(auto=True)['skipped'])
        with open(os.path.join(self.tmp, 'kyoworks.json'), encoding='utf-8') as f:
            self.assertEqual(json.load(f)['update'], {'pre': False, 'skip': '99.0.0'})
        n = len(self.gh.hits)
        ks.check_update()
        self.assertEqual(len(self.gh.hits), n)                                    # cached for 15 minutes
        ks.check_update(force=True)
        self.assertEqual(len(self.gh.hits), n + 1)
        ks.set_update_settings(auto=False)
        self.assertEqual(ks.check_update(auto=True).get('error'), 'auto_off')
        self.assertEqual(len(self.gh.hits), n + 1)                                # auto-check off: no request
        self.assertIsNotNone(ks.check_update(force=True)['latest'])               # CHECK FOR UPDATES still works

    def test_unreachable_and_off(self):
        self.gh.files.pop('/releases')                                            # 404, as for a private repository
        r = ks.check_update(force=True)
        self.assertEqual((r['error'], r['latest']), ('unreachable', None))
        self.assertIn('/releases', r['page'])
        os.environ['KYOWORKS_UPDATE_API'] = 'off'
        self.assertEqual(ks.check_update(force=True)['error'], 'off')

    def test_install_waits_for_exports(self):
        self.assertEqual(ks.install_update('99.0.1'), {'error': 'stale'})         # nothing checked yet
        ks.check_update(force=True)
        self.assertEqual(ks.install_update('99.0.0'), {'error': 'stale'})         # not what the check found
        with ks.busy():
            self.assertEqual(ks.install_update('99.0.1'), {'error': 'busy'})
        self.assertEqual(ks.UPDATE['busy'], 0)
        r = ks.install_update('99.0.1')                                           # from source: the release page
        self.assertEqual(r, {'started': True})
        ks.UPDATE['updater'].thread.join(10)
        self.assertEqual(ks.update_status()['error'], 'not_installed')


class InstalledCopiesKeepUpdating(unittest.TestCase):
    """Copies already installed (0.2.3 and later) look for releases at kyoshinusr/KyoWorks, install over the same Inno
    Setup AppId and pick their download by file name: none of these may change, or those copies stop updating."""

    def test_repo(self):
        self.assertEqual(ku.REPO, 'kyoshinusr/KyoWorks')
        old = os.environ.pop('KYOWORKS_UPDATE_API', None)
        try:
            self.assertEqual(ku.api_url(), 'https://api.github.com/repos/kyoshinusr/KyoWorks/releases?per_page=30')
        finally:
            if old is not None:
                os.environ['KYOWORKS_UPDATE_API'] = old

    def test_installer_appid_and_file_name(self):
        iss = (ROOT / 'packaging' / 'kyoworks.iss').read_text(encoding='utf-8')
        self.assertIn('\nAppId={{6F2B8C1E-4A7D-4E39-9C52-8D1F0B7A3E64}\n', iss.replace('\r\n', '\n'))
        self.assertIn('OutputBaseFilename=KyoWorks-{#AppVer}-Setup', iss)
        self.assertIn('AppUpdatesURL=https://github.com/kyoshinusr/KyoWorks/releases', iss)

    def test_asset_names(self):
        self.assertEqual(ku.asset_name('0.2.5', 'win32'), 'KyoWorks-0.2.5-Setup.exe')
        self.assertEqual(ku.asset_name('0.2.5', 'darwin', 'arm64'), 'KyoWorks-0.2.5-arm64.dmg')
        self.assertEqual(ku.asset_name('0.2.5', 'darwin', 'x86_64'), 'KyoWorks-0.2.5-x64.dmg')
        wf = (ROOT / '.github' / 'workflows' / 'kyoworks-release.yml').read_text(encoding='utf-8')
        self.assertIn('sha256sum KyoWorks-*-Setup.exe KyoWorks-*.dmg KyoWorks-*.zip > SHA256SUMS', wf)
        self.assertIn('dist/KyoWorks-*-Setup.exe dist/KyoWorks-*.dmg dist/KyoWorks-*.zip dist/SHA256SUMS', wf)
        self.assertIn('--prerelease', wf)


if __name__ == '__main__':
    unittest.main()
