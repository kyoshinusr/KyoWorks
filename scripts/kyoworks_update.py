"""KyoWorks updates: is there a newer release on GitHub, and installing it in place.

check: the repo's releases (the GitHub REST API, no token) -> the newest plain x.y.z version above this one (prereleases
too when the settings say so; drafts never). install: download the platform's installer and SHA256SUMS from that
release, check the installer's SHA-256, then
  Windows: KyoWorks-<v>-Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /RELAUNCH=1, started by a waiter once this
           process has ended; the installer upgrades in place and starts KyoWorks again (packaging/kyoworks.iss).
  macOS:   KyoWorks-<v>-<arm64|x64>.dmg; a shell script waits for this process to end, mounts the dmg, puts the new
           KyoWorks.app where this one is (the old one comes back if the copy fails) and opens it.
Anything that goes wrong on the way opens the release page instead. Only an installed build updates itself (a frozen app
with its uninstaller on Windows, an .app bundle on macOS); running from source or a portable zip gets the release page.

KYOWORKS_UPDATE_API overrides the releases URL (tests: a local stand-in for GitHub); 'off' turns checking off.
"""
import hashlib
import json
import os
import platform
import re
import shlex
import subprocess
import sys
import tempfile
import threading
import urllib.request
import webbrowser

REPO = 'kyoshinusr/KyoWorks'
PAGE = 'https://github.com/%s/releases' % REPO
UA = 'KyoWorks-updater'
MAX_LIST = 4 * 1024 * 1024             # the releases list
MAX_SUMS = 64 * 1024                   # SHA256SUMS
MAX_ASSET = 400 * 1024 * 1024          # an installer
PLAIN = re.compile(r'^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$')


def api_url():
    return os.environ.get('KYOWORKS_UPDATE_API') or 'https://api.github.com/repos/%s/releases?per_page=30' % REPO


def parse_version(v):
    m = PLAIN.match(v.strip()) if isinstance(v, str) else None
    return tuple(int(x) for x in m.groups()) if m else None


def is_newer(v, than):
    a, b = parse_version(v), parse_version(than)
    return bool(a and b and a > b)


def _get(url, limit, timeout=10):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read(limit + 1)
    if len(b) > limit:
        raise ValueError('too_big')
    return b


def latest(current, include_pre=True, releases=None):
    """The newest release above current -> {version, tag, page, prerelease, assets: {name: url}}, or None."""
    if releases is None:
        releases = json.loads(_get(api_url(), MAX_LIST).decode('utf-8'))
    if not isinstance(releases, list):
        raise ValueError('bad_list')
    best = None
    for r in releases:
        if not isinstance(r, dict) or r.get('draft') or (r.get('prerelease') and not include_pre):
            continue
        v = parse_version(r.get('tag_name') or '')
        if not v or not is_newer('%d.%d.%d' % v, current) or (best and v <= best[0]):
            continue
        assets = {a.get('name'): a.get('browser_download_url') for a in r.get('assets') or []
                  if isinstance(a, dict) and isinstance(a.get('name'), str) and isinstance(a.get('browser_download_url'), str)}
        best = (v, {'version': '%d.%d.%d' % v, 'tag': r.get('tag_name'), 'prerelease': bool(r.get('prerelease')),
                    'page': r.get('html_url') if isinstance(r.get('html_url'), str) else PAGE, 'assets': assets})
    return best[1] if best else None


def asset_name(version, plat=None, machine=None):
    plat = plat or sys.platform
    if plat == 'win32':
        return 'KyoWorks-%s-Setup.exe' % version
    if plat == 'darwin':
        m = (machine or platform.machine()).lower()
        return 'KyoWorks-%s-%s.dmg' % (version, 'arm64' if m in ('arm64', 'aarch64') else 'x64')
    return None


def parse_sums(text):
    out = {}
    for line in text.splitlines():
        m = re.match(r'^([0-9a-fA-F]{64})\s+\*?(\S.*)$', line.strip())
        if m:
            out[m.group(2).strip()] = m.group(1).lower()
    return out


def download(url, path, state=None, limit=MAX_ASSET):
    """url -> path; the SHA-256 of what was written. state['got'] / ['total'] follow the download."""
    h = hashlib.sha256()
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=30) as r, open(path, 'wb') as f:
        total = int(r.headers.get('Content-Length') or 0)
        if state is not None:
            state['total'], state['got'] = total, 0
        n = 0
        while True:
            b = r.read(1 << 16)
            if not b:
                break
            n += len(b)
            if n > limit:
                raise ValueError('too_big')
            h.update(b)
            f.write(b)
            if state is not None:
                state['got'] = n
    return h.hexdigest()


def installed_app(plat=None, exe=None):
    """Where this installed KyoWorks lives: the exe (Windows, next to its uninstaller) or the .app bundle (macOS); None
    when it cannot update itself (from source, a portable zip)."""
    plat, exe = plat or sys.platform, exe or sys.executable
    if not getattr(sys, 'frozen', False) and exe == sys.executable:
        return None
    if plat == 'win32':
        d = os.path.dirname(exe)
        return exe if os.path.exists(os.path.join(d, 'unins000.exe')) else None
    if plat == 'darwin':
        m = re.match(r'^(.*?\.app)/Contents/MacOS/[^/]+$', exe)
        return m.group(1) if m and os.access(os.path.dirname(m.group(1)), os.W_OK) else None
    return None


def windows_waiter(pid, setup):
    """The command that waits for pid to end, then runs the installer silently (it starts KyoWorks again: /RELAUNCH=1)."""
    q = lambda s: "'" + s.replace("'", "''") + "'"       # PowerShell single-quoted string
    ps = ('Wait-Process -Id %d -Timeout 60 -ErrorAction SilentlyContinue; '
          'Start-Process -FilePath %s -ArgumentList %s' % (pid, q(setup), ','.join(q(a) for a in
                                                                                   ('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/RELAUNCH=1'))))
    return ['powershell.exe', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps]


def mac_script(pid, dmg, app, page):
    """A shell script that waits for pid to end, mounts dmg, replaces app with the dmg's KyoWorks.app and opens it."""
    Q = shlex.quote
    return '\n'.join([
        '#!/bin/sh',
        '# KyoWorks update: wait for the old app to quit, put the new one in its place, start it',
        'PID=%d; DMG=%s; APP=%s; PAGE=%s' % (pid, Q(dmg), Q(app), Q(page)),
        'MNT=$(mktemp -d /tmp/kyoworks_update.XXXXXX) || exit 1',
        'i=0; while kill -0 "$PID" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done',
        'FAIL=',
        'if hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG" >/dev/null; then',
        '  rm -rf "$APP.updating"',
        '  if [ -d "$MNT/KyoWorks.app" ] && mv "$APP" "$APP.updating"; then',
        '    if ditto "$MNT/KyoWorks.app" "$APP"; then rm -rf "$APP.updating"; else rm -rf "$APP"; mv "$APP.updating" "$APP"; FAIL=1; fi',
        '  else FAIL=1; fi',
        '  hdiutil detach "$MNT" -quiet || hdiutil detach "$MNT" -force -quiet',
        'else FAIL=1; fi',
        'rmdir "$MNT" 2>/dev/null',
        'OPEN=${KYOWORKS_OPEN:-open}',
        'if [ -n "$FAIL" ]; then $OPEN "$PAGE"; fi',
        '$OPEN "$APP"',
        'if [ -n "$FAIL" ]; then exit 1; fi',
        ''])


class Updater:
    """One install at a time, in a thread. state: idle, downloading, verifying, installing (the app quits), error."""

    def __init__(self, quit_fn, opener=None, plat=None, exe=None, log=None):
        self.quit_fn, self.open, self.log = quit_fn, opener or webbrowser.open, log or (lambda m: None)
        self.plat, self.exe = plat or sys.platform, exe
        self.lock = threading.Lock()
        self.state = {'state': 'idle'}
        self.thread = None

    def status(self):
        return dict(self.state)

    def fail(self, code, page):
        self.state = {'state': 'error', 'error': code, 'page': page}
        self.log('update failed: %s (the release page instead)' % code)
        try:
            self.open(page)
        except Exception:
            pass

    def start(self, rel, pid=None, spawn=None):
        with self.lock:
            if self.state.get('state') in ('downloading', 'verifying', 'installing'):
                return False
            self.state = {'state': 'downloading', 'version': rel['version'], 'got': 0, 'total': 0}
        self.thread = threading.Thread(target=self.run, args=(rel, pid or os.getpid(), spawn or subprocess.Popen), daemon=True)
        self.thread.start()
        return True

    def run(self, rel, pid, spawn):
        page = rel.get('page') or PAGE
        try:
            app = installed_app(self.plat, self.exe)
            name = asset_name(rel['version'], self.plat)
            assets = rel.get('assets') or {}
            if not app:
                return self.fail('not_installed', page)
            if not name or name not in assets or 'SHA256SUMS' not in assets:
                return self.fail('no_asset', page)
            tmp = tempfile.mkdtemp(prefix='kyoworks_update_')
            want = parse_sums(_get(assets['SHA256SUMS'], MAX_SUMS, timeout=20).decode('utf-8', 'replace')).get(name)
            if not want:
                return self.fail('no_checksum', page)
            path = os.path.join(tmp, name)
            got = download(assets[name], path, self.state)
            self.state['state'] = 'verifying'
            if got != want:
                os.remove(path)
                return self.fail('checksum', page)
            self.state['state'] = 'installing'
            self.log('update %s: checked (sha256 %s), installing; KyoWorks quits' % (rel['version'], got[:12]))
            if self.plat == 'win32':
                spawn(windows_waiter(pid, path), close_fds=True,
                      creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0))
            else:
                sh = os.path.join(tmp, 'update.sh')
                with open(sh, 'w', encoding='utf-8') as f:
                    f.write(mac_script(pid, path, app, page))
                spawn(['/bin/sh', sh], close_fds=True, start_new_session=True)
            self.quit_fn()
        except Exception as e:                  # network, disk, a bad list: the release page instead
            self.fail('failed: %s' % str(e)[:120], page)


def test_mac_swap(dmg):
    """CI on macOS: replace a stand-in KyoWorks.app with the dmg's through mac_script (nothing is opened) -> problems."""
    import shutil
    tmp = tempfile.mkdtemp(prefix='kyoworks_swap_')
    app = os.path.join(tmp, 'Apps', 'KyoWorks.app')
    os.makedirs(os.path.join(app, 'Contents'))
    open(os.path.join(app, 'Contents', 'OLD'), 'w').close()
    gone = subprocess.Popen([sys.executable, '-c', 'pass'])
    gone.wait()
    sh = os.path.join(tmp, 'update.sh')
    with open(sh, 'w', encoding='utf-8') as f:
        f.write(mac_script(gone.pid, dmg, app, PAGE))
    r = subprocess.run(['/bin/sh', sh], env=dict(os.environ, KYOWORKS_OPEN='true'), timeout=180)
    problems = []
    if r.returncode:
        problems.append('script exit %d' % r.returncode)
    if not os.path.isfile(os.path.join(app, 'Contents', 'Info.plist')):
        problems.append('no new Info.plist')
    if os.path.exists(os.path.join(app, 'Contents', 'OLD')):
        problems.append('old app still there')
    if os.path.exists(app + '.updating'):
        problems.append('backup left behind')
    shutil.rmtree(tmp, ignore_errors=True)
    return problems


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--test-dmg':
        bad = test_mac_swap(sys.argv[2])
        print('mac update swap: ' + ('; '.join(bad) if bad else 'ok'))
        sys.exit(1 if bad else 0)
    sys.exit('usage: kyoworks_update.py --test-dmg <KyoWorks-x.y.z-arch.dmg>')
