"""Build the KyoWorks desktop release for this machine: KyoWorks-<version>-<platform>.zip in build_out/kyoworks_release/.

    python scripts/kyoworks_build.py --version 0.1.0 [--plat windows-x64|macos-arm64|macos-x64]

Steps (each one must pass):
 1. release check of the inputs (kyoworks/, data/families): no models, saves, keys or tokens;
 2. PyInstaller with packaging/kyoworks.spec (needs PyInstaller in this Python);
 3. the built app's own self-test (KyoWorks --check: page, three.js, export read back through vehicleshare, Tk);
 4. release check of the built app;
 5. a staging folder KyoWorks/ = the app + LICENSE.txt, NOTICE.txt, CREDITS.md, README.txt (first-run notes, source);
 6. the zip (ditto on macOS, so the .app keeps its symlinks and signature), then a release check of the zip itself;
 7. the installer: Windows KyoWorks-<version>-Setup.exe (Inno Setup, packaging/kyoworks.iss: per user, Start Menu and
    optional desktop shortcut, uninstaller, upgrades in place), macOS KyoWorks-<version>-<arm64|x64>.dmg (hdiutil: the
    app, an Applications shortcut and the README). --no-installer skips it; on Windows it needs Inno Setup's iscc
    (on PATH, ISCC=<path>, or the usual install folders).
The GitHub workflow (.github/workflows/kyoworks-release.yml) runs this on each platform for a v* tag.
"""
import argparse
import hashlib
import json
import os
import re
import platform
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get('KYOWORKS_BUILD_OUT') or os.path.join(ROOT, 'build_out')   # another folder: a test build beside a running one
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import kyoworks_release_check as rc  # noqa: E402

README = """KyoWorks {version}
GTA VI car customization studio: live 3D preview, real-world fitment, build codes.
Built on the Save Garage engine (GPL-3.0).

START
  Installed with KyoWorks-{version}-Setup.exe: Start Menu > KyoWorks. From the dmg: drag KyoWorks to Applications, open it there.
  This zip (portable): Windows: double-click KyoWorks.exe.  macOS: open KyoWorks.app.
  KyoWorks starts a small server on this computer only (127.0.0.1) and opens in its own window.
  QUIT in the top bar or closing the window stops it (on macOS, Quit KyoWorks / Cmd-Q too). OPEN IN
  BROWSER shows the same page in your default browser. Starting it again while it runs brings its window
  forward. If the window's web view has no WebGL 2, KyoWorks opens in your browser instead.

FIRST RUN (the app is not signed)
  Windows: SmartScreen may say "Windows protected your PC": click More info, then Run anyway.
  macOS: right-click KyoWorks.app and choose Open, then Open again. On macOS 15 or later, if that is not
  offered: try to open it once, then System Settings > Privacy & Security > Open Anyway.

CAR MODELS
  KyoWorks uses the same 3D models as Save Garage's HQ Studio. Install them there, then in KyoWorks click
  Import and pick that models folder. KyoWorks ships no models and downloads none; it remembers only the
  folder's path, in {appdata}.

YOUR FILES
  Settings, saved builds and kyoworks.log: {appdata}. Photo mode PNGs: Pictures/KyoWorks.
  Uninstalling (Settings > Apps on Windows) leaves both; delete them by hand if you want them gone.

LICENCE
  GNU General Public License v3.0 with the additional terms in NOTICE.txt (see LICENSE.txt and CREDITS.md).
  Source: https://github.com/kyoshinusr/KyoWorks (tag v{version}). Based on Save Garage by NotHGM:
  https://github.com/NotHGM/save-garage
  Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive.
"""


def run(cmd, **kw):
    print('+', ' '.join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def default_plat():
    m = platform.machine().lower()
    if sys.platform == 'darwin':
        return 'macos-arm64' if m in ('arm64', 'aarch64') else 'macos-x64'
    if os.name == 'nt':
        return 'windows-arm64' if 'arm' in m else 'windows-x64'
    return 'linux-' + ('arm64' if m in ('arm64', 'aarch64') else 'x64')


def must_pass(target):
    count, problems = rc.check(target)
    print('release check %s: %d files, %d problem(s)' % (target, count, len(problems)), flush=True)
    for rel, why in problems:
        print('   %-28s %s' % (why, rel))
    if problems or not count:
        raise SystemExit('release check failed: %s' % target)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--plat', default=default_plat())
    ap.add_argument('--no-installer', action='store_true', help='the zip only (no Setup.exe / dmg)')
    args = ap.parse_args()
    version = args.version.lstrip('v')
    src = open(os.path.join(ROOT, 'scripts', 'kyoworks_serve.py'), encoding='utf-8').read()
    app_ver = re.search(r"^VERSION = '([^']+)'", src, re.M).group(1)
    if re.match(r'^\d+\.\d+\.\d+$', version) and version != app_ver:      # a release: the About screen must say the same
        raise SystemExit('version %s but scripts/kyoworks_serve.py VERSION is %s' % (version, app_ver))
    mac = sys.platform == 'darwin'

    for d in ('kyoworks', os.path.join('data', 'families')):                       # 1
        must_pass(os.path.join(ROOT, d))

    dist, work = os.path.join(OUT, 'kyoworks_dist'), os.path.join(OUT, 'kyoworks_work')
    for d in (dist, work):
        shutil.rmtree(d, ignore_errors=True)
    run([sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean', '--distpath', dist, '--workpath', work,
         os.path.join(ROOT, 'packaging', 'kyoworks.spec')], env=dict(os.environ, KYOWORKS_VERSION=version))   # 2

    app = os.path.join(dist, 'KyoWorks.app' if mac else 'KyoWorks')
    exe = os.path.join(app, 'Contents', 'MacOS', 'KyoWorks') if mac else os.path.join(app, 'KyoWorks.exe')
    report_path = os.path.join(OUT, 'kyoworks_check.json')
    if os.path.exists(report_path):
        os.remove(report_path)
    r = subprocess.run([exe, '--check', '--out', report_path], timeout=300)                                  # 3
    report = json.load(open(report_path, encoding='utf-8')) if os.path.exists(report_path) else {'ok': False}
    print('self-test:', json.dumps(report, indent=1), flush=True)
    if r.returncode != 0 or not report.get('ok') or not report.get('frozen'):
        raise SystemExit('the built app failed its self-test')

    must_pass(app)                                                                                             # 4

    stage = os.path.join(OUT, 'kyoworks_stage')
    shutil.rmtree(stage, ignore_errors=True)
    top = os.path.join(stage, 'KyoWorks')
    os.makedirs(top)
    if mac:
        run(['ditto', app, os.path.join(top, 'KyoWorks.app')])                                                 # 5
    else:
        shutil.copytree(app, top, dirs_exist_ok=True)
    shutil.copy(os.path.join(ROOT, 'LICENSE'), os.path.join(top, 'LICENSE.txt'))
    shutil.copy(os.path.join(ROOT, 'NOTICE'), os.path.join(top, 'NOTICE.txt'))
    shutil.copy(os.path.join(ROOT, 'CREDITS.md'), os.path.join(top, 'CREDITS.md'))
    appdata = '~/Library/Application Support/KyoWorks' if mac else r'%LOCALAPPDATA%\KyoWorks'
    with open(os.path.join(top, 'README.txt'), 'w', encoding='utf-8', newline='\r\n' if not mac else '\n') as f:
        f.write(README.format(version=version, appdata=appdata))

    rel = os.path.join(OUT, 'kyoworks_release')
    os.makedirs(rel, exist_ok=True)
    zpath = os.path.join(rel, 'KyoWorks-%s-%s.zip' % (version, args.plat))
    if os.path.exists(zpath):
        os.remove(zpath)
    if mac:
        run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', top, zpath])                           # 6
    else:
        with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for d, _, files in os.walk(top):
                for f in files:
                    full = os.path.join(d, f)
                    z.write(full, os.path.relpath(full, stage))
    must_pass(zpath)
    h = hashlib.sha256(open(zpath, 'rb').read()).hexdigest()
    print('built %s (%.1f MB) sha256 %s' % (zpath, os.path.getsize(zpath) / 1e6, h), flush=True)
    if not args.no_installer:                                                                                 # 7
        out = build_dmg(top, rel, version, args.plat) if mac else build_setup(top, rel, version) if os.name == 'nt' else None
        if out:
            h = hashlib.sha256(open(out, 'rb').read()).hexdigest()
            print('built %s (%.1f MB) sha256 %s' % (out, os.path.getsize(out) / 1e6, h), flush=True)
    return 0


def find_iscc():
    for c in (os.environ.get('ISCC'), shutil.which('iscc'), shutil.which('ISCC.exe'),
              os.path.join(os.environ.get('ProgramFiles(x86)', r'C:\Program Files (x86)'), 'Inno Setup 6', 'ISCC.exe'),
              os.path.join(os.environ.get('ProgramFiles', r'C:\Program Files'), 'Inno Setup 6', 'ISCC.exe'),
              os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Programs', 'Inno Setup 6', 'ISCC.exe')):
        if c and os.path.isfile(c):
            return c
    return None


def build_setup(top, rel, version):
    """KyoWorks-<version>-Setup.exe from the staging folder (Inno Setup)."""
    iscc = find_iscc()
    if not iscc:
        raise SystemExit('Inno Setup (iscc) not found: install Inno Setup 6, set ISCC=<path>, or pass --no-installer')
    num = re.match(r'\d+(\.\d+){0,3}', version)                # the version resource takes numbers only (0.2.0-rc2 -> 0.2.0)
    run([iscc, '/Q', '/DAppVer=' + version, '/DNumVer=' + (num.group(0) if num else '0.0.0'), '/DStage=' + top, '/DOutDir=' + rel,
         os.path.join(ROOT, 'packaging', 'kyoworks.iss')])
    out = os.path.join(rel, 'KyoWorks-%s-Setup.exe' % version)
    if not os.path.isfile(out):
        raise SystemExit('no installer: ' + out)
    return out


def build_dmg(top, rel, version, plat):
    """KyoWorks-<version>-<arm64|x64>.dmg: the app, an Applications shortcut (drag to install) and the README."""
    root = os.path.join(OUT, 'kyoworks_dmg')
    shutil.rmtree(root, ignore_errors=True)
    os.makedirs(root)
    run(['ditto', os.path.join(top, 'KyoWorks.app'), os.path.join(root, 'KyoWorks.app')])
    os.symlink('/Applications', os.path.join(root, 'Applications'))
    for f in ('README.txt', 'LICENSE.txt'):
        shutil.copy(os.path.join(top, f), os.path.join(root, f))
    arch = plat.split('-', 1)[1] if '-' in plat else platform.machine()
    out = os.path.join(rel, 'KyoWorks-%s-%s.dmg' % (version, arch))
    if os.path.exists(out):
        os.remove(out)
    for attempt in range(3):                            # hdiutil on CI runners sometimes says "Resource busy": try again
        try:
            run(['hdiutil', 'create', '-volname', 'KyoWorks %s' % version, '-srcfolder', root, '-fs', 'HFS+', '-format', 'UDZO', '-ov', out])
            break
        except subprocess.CalledProcessError:
            if attempt == 2:
                raise
            import time
            time.sleep(10)
    run(['hdiutil', 'verify', out])
    return out


if __name__ == '__main__':
    sys.exit(main())
