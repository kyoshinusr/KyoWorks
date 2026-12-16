# KyoWorks

GTA VI car customization studio: live 3D preview, real-world fitment, build codes. Built on the Save Garage engine (GPL-3.0).

Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)

KyoWorks is a modified version of Save Garage, not the official one; NotHGM does not make, check or support it. It is
designed and directed by kyoshin and built with heavy help from AI coding tools: see [AI.md](AI.md).

## Download

KyoWorks 0.2.6 (prerelease, unsigned). Pick the installer for your computer:

### [⬇ Windows 10/11: KyoWorks-0.2.6-Setup.exe](https://github.com/kyoshinusr/KyoWorks/releases/download/v0.2.6/KyoWorks-0.2.6-Setup.exe)

### [⬇ Mac with Apple Silicon (M1 and later): KyoWorks-0.2.6-arm64.dmg](https://github.com/kyoshinusr/KyoWorks/releases/download/v0.2.6/KyoWorks-0.2.6-arm64.dmg)

### [⬇ Mac with Intel: KyoWorks-0.2.6-x64.dmg](https://github.com/kyoshinusr/KyoWorks/releases/download/v0.2.6/KyoWorks-0.2.6-x64.dmg)

Portable zips (no install) and [SHA256SUMS](https://github.com/kyoshinusr/KyoWorks/releases/download/v0.2.6/SHA256SUMS) are on the
[v0.2.6 release page](https://github.com/kyoshinusr/KyoWorks/releases/tag/v0.2.6); all versions are under [Releases](https://github.com/kyoshinusr/KyoWorks/releases).

- **Windows:** run the Setup. It installs for your user only (no administrator rights) into
  `%LOCALAPPDATA%\Programs\KyoWorks`, adds a Start Menu shortcut (a desktop shortcut if you tick it) and can start
  KyoWorks at the end. Uninstall from **Settings → Apps**. A newer Setup upgrades in place and keeps your settings.
- **Mac:** open the dmg and drag **KyoWorks** onto **Applications**.
- **Updates (0.2.3 and later):** on start KyoWorks asks GitHub for a newer release and offers it (INSTALL / LATER /
  SKIP THIS VERSION). INSTALL downloads the Setup or dmg, checks it against SHA256SUMS, installs it in place and starts
  the new version; if anything fails it opens the release page instead. Turn it off, or leave prereleases out, under
  **? → About → Settings**. The check needs the repository to be public: while it is private, GitHub answers
  "not found" and KyoWorks stays quiet.

**First run.** The builds are not signed, so the system asks once:

- **Windows SmartScreen** says "Windows protected your PC": click **More info**, then **Run anyway**.
- **macOS Gatekeeper:** right-click KyoWorks in Applications and choose **Open**, then **Open** again. On macOS 15 or
  later, if Open isn't offered: try to open it once, then **System Settings → Privacy & Security → Open Anyway**.

KyoWorks runs a small server on this computer only and opens in its own window (WebView2 on Windows, WebKit on macOS;
your default browser if that has no WebGL 2). **QUIT** in the top bar, or closing the window, stops it; **OPEN IN BROWSER**
shows the same page in your browser.

No car models come with it: see [Car models](#car-models).

KyoWorks is a local web app (a small Python server on `127.0.0.1` plus a three.js page). You pick parts and colours
from the game's own option lists, see them on the car in 3D as you go, and share the result as a build code.

- **Live 3D preview.** Paint, window tint, light tints, rims and interior colours show on the car as you hover and pick.
  Every part has its own camera shot: the hood opens for the engine, the camera sits behind the seats for the interior.
  A before/after wipe compares the build with stock.
- **Real-world fitment.** Camber, wheel spacing, rim and tyre size and ride height move the wheels and body by the
  game's own numbers, read from the model export's `game.json`.
- **Build codes.** EXPORT CODE (key X) turns the current build into a Save Garage SGV2 vehicle share code for the car
  on screen and copies it to the clipboard, to paste into Save Garage's Add car / Import. KyoWorks never reads or writes a
  save. The codes are not tested in the game yet.
- **Build log.** Every change gets a timestamped row: green for a change, red for a part removed or reverted to stock.
- **Parts from other cars (experimental).** In a part slot, FROM OTHER CARS lists the same slot's parts from every other
  car (grouped by car, searchable, with a class filter) and mounts the one you hover on this car's matching mount points.
  They are exported like any pick, but the game may not fit them or show them: each one is tagged MAY NOT FIT.

Status: prototype. This repo holds only KyoWorks: the page (`kyoworks/`), its server and tools
(`scripts/kyoworks_*.py`), the Save Garage engine modules the build code export uses (`engine/`) and their data
(`data/`), the packaging and the release workflow.

## Screenshots

Taken from KyoWorks itself with the models from Save Garage's HQ Studio (not included).

**The studio.** Slots on the left, the car in the middle, the build and style presets on the right, the build log below.

![The KyoWorks studio: the '85 Karin Futo with a blue respray](docs/img/kyoworks-studio.jpg)

**Rims.** The rims panel closes in on the wheel; the list is grouped by style, with brand, spoke and favourite filters and
the front and rear fitment on top.

![The rims panel: a close-up of the front wheel and the grouped rim list](docs/img/kyoworks-rims.jpg)

**Livery.** The LIVERY tab with its layer order; the '95 Grotti Cheetah in "Vice Vice Baby".

![The LIVERY tab: the '95 Grotti Cheetah with red hood stripes](docs/img/kyoworks-livery.jpg)

**Photo mode.** The panels go away; drag to orbit, S for the spec card, Enter saves a PNG.

![Photo mode: the '90 Annis Elegy with the spec card](docs/img/kyoworks-photo.jpg)

## Car models

KyoWorks uses the same 3D models as Save Garage's HQ Studio. Install them there, then in KyoWorks click Import and
pick that models folder.

KyoWorks ships no car models and downloads none. On first launch it shows only the import screen; CHANGE MODELS in
the top bar picks another folder later. It reads the models in place and remembers only the path, in
`kyoworks.json` in KyoWorks' app-data folder (`%LOCALAPPDATA%\KyoWorks` on Windows,
`~/Library/Application Support/KyoWorks` on macOS). If that folder is gone, the import screen comes back.

The models are game assets: never commit or share them. `.gitignore` keeps `*.glb`, `*.gltf`, `*.opts.json` and
archives out of the repo.

## Run from source

Windows or macOS, Python 3.12 (with tkinter, for the native picker), and a browser with WebGL 2. The app window needs
pywebview (in `requirements-dev.txt`).

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe scripts\kyoworks_serve.py
```

Then open <http://127.0.0.1:8765/>. The server listens on localhost only and accepts changes only from its own page.
`--app` runs it the way the release does (a free port, its own window, one running copy); `--app --browser` uses the
default browser instead of the window.

## Build a release

`python scripts/kyoworks_build.py --version 0.2.6` (with PyInstaller installed) builds this machine's release into
`build_out/kyoworks_release/`: PyInstaller (`packaging/kyoworks.spec`), the built app's own self-test, a check that
no models, saves, keys or tokens are inside, the portable zip, then the installer: `KyoWorks-<v>-Setup.exe` on Windows
(Inno Setup 6, `packaging/kyoworks.iss`) or `KyoWorks-<v>-<arch>.dmg` on macOS (`--no-installer` skips it). Pushing a
`v*` tag runs the same build on Windows, macOS Apple Silicon and macOS Intel (`.github/workflows/kyoworks-release.yml`)
and attaches the installers, the zips and `SHA256SUMS` to a prerelease; run by hand, the workflow only builds.
The icons come from the KYO logo drawn as shapes in `scripts/kyoworks_icons.py` (rerun it after changing the logo).

## Tests

```powershell
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
cd tests
..\.venv\Scripts\python.exe -m pytest -x -q
cd ..
.venv\Scripts\python.exe -I scripts\kyoworks_selftest.py
```

The selftest runs headless Edge against its own server and a tiny synthetic car made of boxes and cylinders
(`scripts/kyoworks_fixture.py`), so no game model is needed. With your own model export,
`scripts/kyoworks_sweep.py <models>` loads every car and reports what looks wrong with each (load errors, missing or
floating parts, wheels off their hubs, rims facing the car, unnamed parts, a part from another car that does not
mount or export).

Design notes: [docs/kyoworks-plan.md](docs/kyoworks-plan.md).

## Credits and licence

KyoWorks is built on **[Save Garage](https://github.com/NotHGM/save-garage) by NotHGM**: its engine, the vehicle share
code format and its car data. KyoWorks started inside SaveFlow, kyoshin's fork of Save Garage, and moved to this repo
with a fresh history in December 2026.

How KyoWorks is made, and what AI tools did: [AI.md](AI.md).

The projects KyoWorks builds on and the third-party parts (three.js, MIT; the Poly Haven "Garage" HDRI and ambientCG materials, CC0) are
listed in [CREDITS.md](CREDITS.md).

Licensed under the **GNU General Public License v3.0**, with the additional terms in [NOTICE](NOTICE). See
[LICENSE](LICENSE).

KyoWorks is a fan project. It is not affiliated with or endorsed by Rockstar Games or Take-Two Interactive.
Grand Theft Auto and GTA are their trademarks.
