# PyInstaller spec for the KyoWorks desktop app: KyoWorks.exe (Windows, a folder) and KyoWorks.app (macOS).
# Build it with scripts/kyoworks_build.py, which also runs the self-test and the release check and makes the zip.
#
# The app is scripts/kyoworks_serve.py in --app mode (frozen builds start that way; its own window through pywebview,
# whose PyInstaller hook brings the web view's native parts): the page (kyoworks/), the families
# data the share code export reads (data/families), and the engine modules the export imports (engine/, found through
# pathex). No models, saves, keys or app data: KyoWorks reads the user's own models in place at run time.
# KYOWORKS_VERSION (e.g. 0.1.0) goes into the macOS bundle's version fields.
import os
import sys

ROOT = os.path.abspath(os.path.join(SPECPATH, '..'))
VERSION = os.environ.get('KYOWORKS_VERSION', '0.0.0')
ICONS = os.path.join(ROOT, 'packaging', 'icons')      # from the KYO logo: scripts/kyoworks_icons.py

a = Analysis(
    [os.path.join(ROOT, 'scripts', 'kyoworks_serve.py')],
    pathex=[os.path.join(ROOT, 'scripts'), os.path.join(ROOT, 'engine')],
    datas=[(os.path.join(ROOT, 'kyoworks'), 'kyoworks'),
           (os.path.join(ROOT, 'data', 'families'), os.path.join('data', 'families')),
           (os.path.join(ROOT, 'data', 'kyoworks_tested.json'), 'data')],
    hiddenimports=['kyoworks_export', 'kyoworks_update', 'vehicleshare', 'families', 'garage', 'tkinter', 'tkinter.filedialog', 'webview'],  # webview: the app window
    excludes=['cryptography', 'saveflow_core', 'psutil', 'pytest', 'numpy', 'PIL'],
    noarchive=False,
)
a.datas = [d for d in a.datas if not d[0].endswith('.jar')]  # pywebview's Android part: not for the desktop app
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name='KyoWorks',
    console=False,                     # no console window: QUIT in the page (or Cmd-Q on macOS) stops it
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,                  # the runner's own architecture (arm64 or x86_64 on macOS)
    codesign_identity=None,            # unsigned (PyInstaller signs ad hoc on macOS so Apple Silicon will run it)
    entitlements_file=None,
    icon=os.path.join(ICONS, 'KyoWorks.ico'),   # the exe, its window and taskbar button (Windows)
)
coll = COLLECT(exe, a.binaries, a.datas, name='KyoWorks')

if sys.platform == 'darwin':
    app = BUNDLE(
        coll,
        name='KyoWorks.app',
        bundle_identifier='io.github.kyoshinusr.kyoworks',
        icon=os.path.join(ICONS, 'KyoWorks.icns'),
        version=VERSION,
        info_plist={
            'CFBundleName': 'KyoWorks',
            'CFBundleDisplayName': 'KyoWorks',
            'CFBundleShortVersionString': VERSION,
            'CFBundleVersion': VERSION,
            'NSHighResolutionCapable': True,
            'LSMinimumSystemVersion': '11.0',
        },
    )
