# KyoWorks UI: plan

KyoWorks is a 3D garage front end for SaveFlow. You click parts of a car and pick options. Stage 0 is a prototype: a single page and **no save editing**. Choices go into a build list of slot, word and label, which you can copy.

Art direction: see "Art direction" below. Since the `kyoworks-simple` branch: a black-and-white pro-terminal layout (dense panels, 1 px dividers, tabs), the car on a plain dark stage as the centre of the screen, monospace for numbers and hex words, and colour only for meaning (green changed from stock, red reverted). The floating-text garage UI is in commit 025d751. The section also requires a screenshot check before any UI change.

## Stage 0: prototype (v0, restyled)

v0 is commit 470e1d2 (the old panel/radial look). The restyle replaced the look, not the hover/click/drag logic.

**Files**
- `kyoworks/index.html`: the page: top bar, left panel (tabs, slots), viewport, right panel (options, search), bottom strip (build log). System fonts only; nothing loads from the internet.
- `kyoworks/kw.js`: the scene and UI, as an ES module.
- `kyoworks/kw.css`: styles.
- `kyoworks/kw_data.js`: generated data.
- `kyoworks/vendor/three/`: three.js r170 (MIT), the same copy the app's UI already ships.

**Data**
- `scripts/kyoworks_data.py` reads `data/families/*.json` and `data/saveflow_names.json`, and writes `kyoworks/kw_data.js`.
- A slot entry may be a pattern (`materials/eng_*`); each kind it matches becomes its own slot, with id `family/kind`.
- The light tints come from saveflow_names. `light_tint_front/rear` are shop slots, so no family holds them.
- Run the script again after the families change. It currently gives 14 parts and 3369 options.

**Run**

```powershell
.venv\Scripts\python.exe scripts\kyoworks_serve.py
```

Then open <http://127.0.0.1:8765/>. It is localhost only and serves `kyoworks/` plus its small JSON API.

**Desktop app.** `kyoworks_serve.py --app` (and the release build, which starts that way): a free localhost port, the
default browser opens, one running copy per user (`instance.json` + `GET /api/ping`; a second start opens the first
one's page), a log in `kyoworks.log`. **QUIT** (top bar and import screen, `POST /api/quit`) stops the server and shows
a stopped screen; on macOS so does Cmd-Q. The HTTP server runs on a worker thread and the native picker on the main
thread (`App`), because macOS Tk only opens windows there. `--check` is the self-test the release build runs on itself.
Release: `scripts/kyoworks_build.py` (PyInstaller `packaging/kyoworks.spec`, self-test, `scripts/kyoworks_release_check.py`,
zip) and `.github/workflows/kyoworks-release.yml` on `v*` tags (Windows x64, macOS arm64 on macos-15, macOS x64 on
macos-15-intel; macos-13 and macos-14 are retired).

**Car models: imported, local only.** KyoWorks has no car of its own (the code-built coupe is gone). On first launch, or when the remembered path is gone, the page shows only the **Import your models** screen (`kyoworks/kw_import.js`, started by `kw_boot.js`):

- CHOOSE ZIP / CHOOSE FOLDER open a native picker on this PC (`POST /api/pick`, tkinter in `kyoworks_serve.py`); a path can also be typed or pasted.
- `POST /api/models {path}` checks it: a zip or folder with `game.json` (a JSON object) and at least one `<name>.glb` + `<name>.opts.json` pair. It refuses with the reasons, or remembers the path in `kyoworks.json` in KyoWorks' app-data folder (`%LOCALAPPDATA%\KyoWorks`, `~/Library/Application Support/KyoWorks` on macOS, `~/.config/KyoWorks` elsewhere; read once from the old `%LOCALAPPDATA%\SaveFlow\kyoworks.json`; `KYOWORKS_DATA=<folder>` overrides the folder) and the page reloads into the car. `GET /api/models` says `none`, `ok`, `missing` (the remembered path is gone) or `invalid`.
- CHANGE MODELS in the top bar opens the same screen, with CANCEL.
- The files are read in place on every request: nothing is copied, bundled or downloaded, and the page links to no model source. **Game models must never be committed or shipped.** (The user's export is a GTA VI vehicle export, 183 cars.)
- POSTs are taken only from this page: Host and Origin must be the server, Content-Type JSON.

**EXPORT CODE (X):** the current build as a Save Garage SGV2 vehicle share code for the car on screen, copied to the clipboard and shown under SHARE CODE in the CAR panel. `POST /api/export {car, picks}` runs `scripts/kyoworks_export.py`: the model's own words as Save Garage knows them (`vehicleshare.bases`: its stock build, else its donor record, without tracker words or the non-spawnable marker), then each pick works like a family pick (its word on, every other word of the slot off); no app name, the "no plate" placeholder, no preset, no rows; `vehicleshare.encode`. `vehicleshare.catalogue_check` is reported as SAVE GARAGE IMPORT. No save is read or written. Untested in the game. `tests/test_kyoworks_export.py` decodes every code with `vehicleshare.decode`.
- `?car=<name>` picks one (default `futo`, then `akane`, then the first car).
- On load: the model turns +z-forward to +x, sits on the floor, and its skinned meshes are baked to static ones (the bones never move here). Meshes are assigned to parts by bone name (`bonnet`, `engine*`, `bumper_f`, `headlight*`, `taillight*`/`brakelight*`, `mirror_[lr]`, `spoiler*`, `seat*`/`steering*`/`window*` for the interior, `wheel_xx`), then the fixed ones are merged per part and material (385 draws down to 143).
- The model keeps its own materials. Only paint, glass and the light lenses (`light_tail`, `light_head`, `light_indicator`) are the build's, so paint, window tint and light tints show; a rim colour pick tints the model's own rim material. Each wheel moves onto its own pivot (camber, spacing, size); the tyre size comes from the skinned tyre's posed box, and the rim's bone root (`wheel_<c>_stock_rim`) goes into its own group so rim size and rim offset move the rim only. The `bonnet` bone opens the hood; the interior shot sits behind the steering wheel. A model with no separate engine meshes gets a camera-only ENGINE part under the bonnet.
- **Palette tint:** the export leaves most trim, cabin and bay parts flat grey (the game colours them per vertex from a tint palette, vertex colour alpha `_COLOR_24.a`, plus textures the export does not carry). Untextured `other`/`interior` meshes get a shader that picks a band by that alpha. Cabin: the four interior swatches (alpha < 0.2, < 0.45, < 0.65, rest; the INT SWATCH picks recolour them). Everything else: black plastic, cast metal, body colour, aluminium, rubber (< 0.075, < 0.25, < 0.47, < 0.72, rest). The band-to-surface mapping is a guess from looking at the result, not from the game's palette.
- Not shown on models yet: finishes for bumper/mirror/spoiler/engine parts.

- `?fps=1` shows the frame meter (F toggles it).
- `?shot=<state>` sets up a fixed scene for screenshots: `overview`, `hover`, `picker`, `tint`, `engine`, `interior`, `wheel` (or `wheels`), `ride`, `split`, `export` (the seeded build exported; headless Edge refuses the clipboard, so its panel says not copied). `overview`, `hover`, `picker` and `wheel` start from a small seeded build (with one revert) so the log has rows. `sh scripts/kyoworks_shots.sh` writes them all to `build_out/kyoworks_shots/` with headless Edge (the server needs models imported; with none every shot is the import screen).
- `?selftest=1` drives the real pointer and key handlers and reports in the title:
  - wheel pick and swoop (tab follows), wheel drag (logged), Esc;
  - hood click (the hood opens), E to the engine, ↓ preview, Enter apply, → slot, option-row hover preview and click apply;
  - E to the interior, body click, slot-row click, search + ↓ + Enter, Esc clears the search, ride drag, B split, tab click, R reset (logged red);
  - fitment and ride numbers, the motion checks, then EXPORT CODE (an SGV2 code, shown in the panel, stale after a change).
- `?selftest=import&fixture=<path>` runs the import screen end to end (a bad path, the fixture, the reload, CHANGE MODELS and CANCEL).
- `?bench=1` runs a 12 s orbit: 6 s normal, then 6 s split.
- `?bench=1` orbits at eye height (radius 3.7 m) inside the room since the garage pass; earlier rows orbited at 7.2 m in the old void room.
- Bench knobs (query): `shadow=0` no shadow map, `series=1` adds the per-frame GPU times. (`msaa` and `post` went with the post pass on `kyoworks-simple`; the canvas uses the default framebuffer's MSAA.)
- `python -I scripts/kyoworks_selftest.py [selftest|import|app|bench] [W,H] [query]` runs them in headless Edge and prints the JSON. `selftest` (= `import` + `app`) starts its own server on a free port with a throwaway app data folder and a tiny synthetic model (`scripts/kyoworks_fixture.py`: boxes and cylinders with the bone and material names KyoWorks reads, named `futo` only so the export has a model Save Garage knows; synthetic fit records). `bench` measures your own imported models.

**Measured (RX 6800 XT, ANGLE D3D11, headless Edge, `bench 2560,1440` = 2530×1345, 3 runs):**

| Build | Mode | GPU avg | GPU p99 | CPU avg | Draws | Frame pacing |
|---|---|---|---|---|---|---|
| v0 | Normal | 2.9 ms | 5.9 ms | 1.5 ms | – | display rate |
| v0 | Split | 3.7 ms | 5.5 ms | 3.2 ms | | display rate |
| restyle | Normal | 2.2 ms | 4.5 to 5.1 ms | 1.6 to 1.8 ms | 167 | display rate |
| restyle | Split | 3.2 to 4.3 ms | 6.0 to 7.1 ms | 2.2 to 3.0 ms | | display rate |
| model `akane` (133k tris) | Normal | 2.5 to 3.8 ms | 6.1 to 8.4 ms | 1.8 to 2.2 ms | 143 | display rate |
| model `akane` | Split | 3.3 to 4.4 ms | 5.5 to 8.3 ms | 2.8 to 3.4 ms | | display rate |
| garage + `futo` | Normal | 3.8 ms | 5.1 to 7.4 ms | 1.3 to 2.2 ms | 161 | display rate |
| garage + `futo` | Split | 4.7 ms | 7.8 to 9.2 ms | 2.0 to 3.1 ms | | display rate |
| UI pass (+ lens shift) | Normal | 3.8 ms | 5.2 to 7.8 ms | 1.3 ms | 161 | display rate |
| UI pass | Split | 4.7 ms | 6.6 to 9.5 ms | 2.1 ms | | display rate |
| terminal UI (`kyoworks-simple`, canvas 1944×1104, no post) | Normal | 1.2 ms | 1.6 ms | 1.0 ms | 138 | display rate |
| terminal UI | Split | 1.6 ms | 3.2 to 3.3 ms | | | display rate |
| life pass (motion, lens glow cards) | Normal | 1.5 ms | 1.7 to 1.8 ms | | 156 | display rate |
| life pass | Split | 1.8 to 2.7 ms | 3.9 to 4.0 ms | | | display rate |
| life pass, `motion=1` (turntable + sweep every frame, shadow redrawn each frame) | Normal | 1.4 to 1.5 ms | 1.8 ms | | 156 | display rate |
| life pass, `motion=1` | Split | 1.9 ms | 2.3 to 3.8 ms | | | display rate |


The rule is under 6 ms p99. The terminal UI meets it in both modes: the canvas is only the centre of the screen (about 60% of the pixels), there is no post pass, no room and no point lamps, and split draws two scissored halves straight into the canvas. Before that: coupe: normal mode passes, split does not yet. Model: the average is fine but p99 is over in both modes. The per-frame series (`series=1`) shows isolated 5 to 8 ms frames scattered through the orbit, not tied to a view, and halving fill rate barely moves p99. It looks like GPU clock/power noise at low load rather than one heavy pass. The garage pass removed the floor reflection (the second scene draw), which brought normal p99 down; split is still over. Next steps to try: a lower-poly copy of the car for the shadow pass, and a bench that keeps the GPU clocks up (or reports frame-time p99 next to GPU p99).

### Scene

- **STUDIO (default, top-bar toggle STUDIO / DARK, remembered):** a seamless off-white cyclorama all round the car (a lathe: the floor curves up into a wall 13 m out), shaded in its own shader as the overhead spot's soft pool that fades to darkness beyond (no extra light, dithered against banding), two light stands at the pool's edge (one merged frame mesh and one lit face each), a few hundred still dust specks in the beam, the spot's shadow and the soft contact blob on the floor. GPU cost on the bench: within noise of DARK (normal p99 about 1 ms).
- **DARK:** a plain dark stage (`#0a0a0b`, the panels' colour): no room, props or fog. An invisible floor (`ShadowMaterial`) shows only the car's shadow, over a faint 1 m ground grid (anti-aliased 1 px lines at about 5% white, fading out 2.5 to 10 m from the car). The concrete garage of the previous pass is in commit 025d751; its ambientCG textures were removed from this branch.
- Light: the Poly Haven "garage" HDRI (1k, decoded by a small RGBE reader in `kw.js`, desaturated 80% as it loads so the light is neutral white, prefiltered with PMREM) for image-based light and reflections, an overhead spot with a 2048 PCF-soft shadow map and a faint hemisphere fill. The HDRI is not shown as a background.
- The shadow map is redrawn only when something moves the car (a state change, the hood, split halves whose shapes differ), not every frame.
- Camera: 50° vertical FOV, overview at 1.55 m, 0.9 car lengths out, aimed at two-thirds of the car's height and slightly forward (three-quarter view; the car fills most of the viewport and sits low). Wheel shots show the whole front (or rear) of the car, the picked wheel nearest, from 1.75 car widths. Other part shots fit the part's radius to 27% of the viewport height (min 1.2 m). Only the floor limits the camera. Idle for 5 s in the overview, the turntable turns slowly (about 29 s a turn, shadow redrawn while it turns); any pointer, wheel or key input stops it.
- **Light lenses (models):** the model's tail, head and indicator lens meshes get a translucent tint layer (tint colour, low glow, opacity 0.42 for colours, 0.45 to 0.9 for smoked) instead of a solid emissive colour, and the glass in the headlight and taillight parts keeps the model's own glass material and texture, so the lens pattern and the bulb show through. Window glass still uses the build's tintable glass.
- **No post pass:** the scene renders straight into the canvas with MSAA and Neutral tone mapping (ACES shifts red toward orange). The VHS-style pass (aberration, edge blur, grain, vignette) is in commit 025d751.
- No built-in car: the car is always the user's imported model (the code-built KW-01 coupe and its fallback were removed). Previews that only the coupe could draw (trim and engine-part finishes, rim lights) now show no 3D change.
- Hidden parts are not drawn: separate engine meshes only while the hood is open.

### Parts and slots

| Part | Slots (family / kind) | Camera shot | Drag |
|---|---|---|---|
| hood | cut_content/bonnet, shared_parts/bonnet | front 3/4, hood opens | – |
| engine | materials + materials_more `eng_*` (cage, cover, belt, braided hose, cables, fan) | high over the open bay | – |
| interior | interior_colours `int_swatch*`, materials + materials_more `int_*`, shared_parts `respray_int_*`, seat_lf, seat_rf | from above, roof and glass hidden | – |
| bumper_f | materials ext_bumper_f_detail, ext_splitter_f; materials_more ext_bumper_canards; stickers_bumper_front | front low | – |
| bumper_r | materials ext_bumper_r_detail, ext_diffuser; materials_more ext_splitter_r; cut_content diffuser; shared_parts bumper_r_dangle; stickers_bumper_rear | rear low | – |
| wheel_lf / rf / lr / rr | fitment camber, spacing, width, size, rim size, rim offset (front or rear variants), wheel_paint rim1_colour/type, materials_more wheel_center_cap, shared_parts lights_rims | that corner | horizontal = spacing, vertical = camber |
| headlights | light_tint_front (shop, saveflow names), tints_more indicator_tint_front | front | – |
| taillights | light_tint_rear (shop, saveflow names), tints_more indicator_tint_rear | rear | – |
| mirrors | materials ext_mirror_detail | side, high | – |
| spoiler (WING) | cut_content spoiler, materials ext_spoiler_tips, parts_hidden boot_lip_spoiler | rear, high | – |
| body | paint_layers paint1_colour, materials_more ext_bodyshell, tints_more window_tints, stickers_body_main, wear wear_bodywork, handling susp, suspFront, suspRear | side | vertical = ride height (both axles) |

#### Organization (left panel, kw.js `orgOf`)

A slot is listed under its part's tab and section unless one of these rules places it by what it changes. The rules come
from an audit of the '95 Cheetah and the futo (every pack category's group against where the part lists put it, 2026-12-15):

| Slots (pack group or kind) | Was listed | Now |
|---|---|---|
| `performance.*` except exhaust (transmission, engine, suspension kits, intakes, forced induction) | EXTERIOR / BODY, ENGINE | ENGINE / PERFORMANCE |
| `body.engine` resprays (suspension coil/spring, dampers, chassis frame, engine block…) | EXTERIOR / BODY, ENGINE | ENGINE / RESPRAYS |
| ride height (`susp`, `suspFront`, `suspRear`) | EXTERIOR / BODY | WHEELS / RIDE HEIGHT |
| `body.roof` and roof lights | EXTERIOR / BODY | EXTERIOR / ROOF |
| `body.sides` (doors, fenders, side skirts) | EXTERIOR / BODY | EXTERIOR / SIDES |
| body-wide resprays (`body.respray` on the body, wipers: primary trim, accents, underbody, wings, boot, all doors) | EXTERIOR / BODY | EXTERIOR / RESPRAYS |
| badge resprays (`livery.badges`) | EXTERIOR / BODY | LIVERY / BADGES |
| plate style and frame (`plate.*`) | EXTERIOR / BODY and LIVERY / PLATE | LIVERY / PLATE only |
| towing (`body.rear` on the spoiler) | EXTERIOR / SPOILER | EXTERIOR / REAR BUMPER |
| interior (one section of 54) | INTERIOR / INTERIOR | COLORS, MATERIALS, SEATS AND PROPS, TRIM, RESPRAYS |
| engine parts (`eng_*`) | ENGINE / ENGINE | ENGINE / ENGINE PARTS |
| cut content (in no option list of the game) | listed | hidden; dev mode (D) lists it |
| unnamed pack categories ("Unnamed parts 07be9004") | the raw label | the group's name (EMBLEMS, WORDMARKS) |

Empty sections are not shown, and CHANGED ONLY (top of the left panel, remembered) lists the tab's changed slots alone.
The selftest checks that no performance or plate slot is listed under EXTERIOR.

- Drags snap to option words that exist in the family:
  - camber: `wheel_camber(_front/_rear)`;
  - spacing: `wheel_spacing(_front/_rear)`;
  - ride height: handling `susp` (a body drag puts the per-axle `suspFront`/`suspRear` back to stock).

### Fitment, 1:1 with the game's numbers

- Source: the model export's `game.json` fit table, served by `kyoworks_serve.py` from the imported export at `/models/fit.json?car=<name>` (with the car's factory rim-to-tyre ratio, `rimFactory`, from its own rim size list). Numbers only, read at run time, never committed. Without it (`?nofit=1`, or no export) the page uses per-step constants that equal the table for all 110 statmod options in `data/families/fitment.json`.
- Units as upstream Save Garage's viewer reads the same records (`viewer3d.js` mmFitWheels): metres and radians, except spacing2, which upstream does not draw and KyoWorks adds to spacing (below).

| Kind | Per step | Drawn as |
|---|---|---|
| camber (all, front, rear) | 0.03 rad (1.72°) | the wheel turns about its contact patch; + = the top in, − = the top out (camber −3 = 5.16° top out) |
| spacing (all, front, rear) | the record's `spacing`, about half the step: +1/+2/+3 = 1 cm, +4 = 2, +5/+6 = 3, +7/+8 = 4, +9/+10 = 5, +12 = 6 cm; −1 = 0, −2/−3 = −1, −4/−5 = −2, −6 = −3, −8 = −4 cm | the wheel moves out along the axle |
| spacing2 | the rest of the step ("secondary offset") | **added to spacing**: the wheel moves out by spacing + spacing2 per side (see "Wheel spacing" below) |
| width (all, front, rear) | +0.03 m of tyre width | the wheel scales across its axle over the tyre width measured at load |
| size (all, front, rear) | +0.0125 m of tyre radius | the wheel scales over the radius measured at load; the tyre stays on the ground |
| rim size (front, rear) | absolute rim-to-tyre ratio 0.70 + 0.01 n (−14 = 0.52, −12 = 0.56) | the rim scales by ratio / the car's factory ratio (futo 0.70), kept inside the tyre |
| rim offset | +0.04 m (the only word, +2), absolute | the rim alone moves out |
| ride height (`susp`, `suspFront`, `suspRear`) | the label's value = the option's `fSuspensionRaise`, metres | the body moves against the wheels 1:1; front and rear apart pitch the body (front Lower 0.22 = 5.3° nose down on the futo) |

#### Wheel spacing: spacing + spacing2 per side (checked against the game, 2026-12-15)

Every spacing word's fit record has two rows, `spacing` and `spacing2`, each about half of the option's number. The
'95 Cheetah test build (132 words) has front +14 = spacing 0.07 + spacing2 0.07 and rear +19 = 0.10 + 0.09: the option's
number is their sum in centimetres. Readings tested against the in-game screenshot of that build (front, straight on):

| Reading | Front wheel out, per side | Tyre outer half-width / body half-width at the front axle |
|---|---|---|
| upstream (`spacing` only, metres per side) | 7 cm | 1.064 |
| the sum is the whole track (half per side) | 7 cm | 1.064 |
| **spacing + spacing2 per side (chosen)** | 14 cm | **1.139** |
| in-game screenshot (tyre outer edges against the front fender edges, same depth) | | about 1.18 |

The ratio needs no camera (both edges sit at the axle). Measured by `?fitprobe=1` (the page reports the two half-widths
from the drawn geometry; `&fith=up|half` redraws the other readings). The sum is the closest and the only reading that
also explains the option numbers; the rest of the gap (about 3%) may be tyre bulge or the screenshot's reading.
Confidence: medium. Camber (+3 front = 0.09 rad, top in) and ride height (Lower 0.07 = −7 cm) are drawn 1:1 and look
like the screenshot; neither has a second reading to choose from. The selftest checks the mapping on the fixture.

- At Lower 0.3 the futo's sills reach the floor and the wheels show through the arches: the game must stop the body somewhere (bump stops or the suspension limits), which is not modelled.
- The picker shows the word and label it snapped to.
- Each option keeps its source and "tested" note. Untested and cut options say so after the word.

### Interaction

Layout (CSS grid, `kw.css`): a 32 px top bar; a 272 px left panel; the viewport; a 320 px right panel; a 184 px build-log strip under the viewport. 1 px dividers, no rounded corners, no shadows or gradients.

- **Top bar:** the K▸ mark and KYOWORKS, the car's name and model id, then CAR, STUDIO / DARK, BEFORE / AFTER (B), SET BEFORE (V), UNDO, REDO, RESET ALL (R), COPY (C), IMPORT CODE (I), EXPORT CODE (X), CHANGE MODELS, METRIC / IMPERIAL, ? and QUIT (and OPEN IN BROWSER in the app window), and the frame meter (F). Below 1880 px the key hints go and the buttons tighten; below 1640 px SET BEFORE and COPY leave the bar (their keys still work), below 1440 px CHANGE MODELS, the units and OPEN IN BROWSER (all in the ? screen's SETTINGS), below 1240 px PHOTO (key P), so the bar fits the window's 1100 px minimum.
- **Saved builds (CAR panel):** an optional name and SAVE BUILD keep the exact picks, the plate text, the share code (when the export takes it) and a 320 x 180 JPEG of the view in the app data (builds.json, at most 100). This car's builds are listed first; a click loads one (another car's: the page switches car, the build waits in session storage); × twice forgets it.
- **Photo mode (P, PHOTO):** the panels go and the view fills the window (orbit and zoom as usual, no hover outline). The spec card (name, model, paint, rims and size, tyres, camber, spacing, ride, windows, plate, changes, the K▸ mark and the date) shows bottom left as it will in the photo; S hides it. Enter renders the view at 1920 x 1080, draws the card and saves the PNG to Pictures/KyoWorks (POST /api/photo; PHOTOS FOLDER in SETTINGS opens it). Esc or P leaves.
- **Day / night (N; LIGHTING in SETTINGS; DAY / NIGHT in the photo bar):** the same lights at other settings, so nothing recompiles: night turns the HDRI's light down to 0.22, the key spot cool and to half, the hemisphere light blue, the studio dim and blue-grey, and switches the headlights on and the tail lights to a glow. Remembered (kwNight).
- **Undo / redo:** Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y (text fields keep their own), or the top bar. Every change to the picks is one step: an apply, a reset, a drag, an import (the setPick calls of one action are batched in a microtask). 200 steps; switching car starts a new build and a new history. Plate text is not in it.
- **Reset:** RESET ALL (R) puts every slot back to stock; one slot: right-click it in the slot list, or its × (shown on hover on changed slots). A front rim with SAME FRONT AND REAR takes the rear rim with it.
- **Units:** METRIC (cm, m) or IMPERIAL (in) for tyre width, spacing, offset and ride height (camber stays in degrees; rim size is inches either way).
- **Remembered:** the tab, the bottom panel, the filters, favourites and recents, the units, the stage, each car's plate text and the last car. The page keeps them in localStorage (`kw*` keys), but the app's port and so the storage's origin change each run, so `kw_boot.js` seeds them from kyoworks.json (`ui`) and sends every change back (POST /api/prefs). The window's size and place are saved when it closes (`window`).
- **? screen:** SHORTCUTS (every key) and ABOUT: version, what KyoWorks is, source, the releases page for updates (no automatic check), credits (Save Garage by NotHGM, GPL-3.0, three.js MIT, the CC0 HDRI and materials), SETTINGS (units, background, change models, open in browser), the log, Report a problem, COPY DIAGNOSTIC INFO (GET /api/diag: version, platform, app data, models state and the log's last 40 lines, the home folder as ~). Links open in the default browser through POST /api/link, which knows only fixed addresses.
- **Errors:** page errors and unhandled rejections go to kyoworks.log in the app data (POST /api/log, at most 50 a run). If the app fails to start, a KYOWORKS COULD NOT START screen offers RELOAD, CHANGE MODELS and COPY DIAGNOSTIC INFO in place of a blank window.
- **Left panel:** tabs EXTERIOR / WHEELS / INTERIOR / ENGINE (1-4), each with a count of changed slots. Under them the tab's slots in sections (one per part; WHEELS: ALL WHEELS, FRONT, REAR), each with its value or STOCK. A green square marks a slot changed from stock. Clicking a slot goes to its part's camera shot and opens it on the right.
- **Viewport:** the car on the plain stage. A 28 px legend line on top: part / slot, then PREVIEW or SET (drag readout), and on the right HOVER with the part under the pointer.
- **Hover:** a thin white outline (an inverted hull on smoothed normals), the part in the legend, and a soft blip. Click selects; Q/E steps through the parts. The camera swoops to that part's shot (eased over 0.9 s; orbit is locked while it moves).
- **Right panel, nothing selected:** CAR, with the name and model id, then BUILD: each pick's part, option and hex word (a click opens that slot).
- **Right panel:** the slot name and a mono `n / total` counter, a search box (/ focuses it; it matches name, hex word, internal name and label), and the option list: index, name, hex word in mono columns. STOCK is row 000. Hovering a row previews it on the car, a click applies it. ↑/↓ move the highlighted row (through the filtered rows) and preview, Enter applies, ←/→ change the slot, Esc clears the search or goes back to the overview. The applied row is white with a green square if it is not stock; the highlighted row has a white edge.
- **Build log (bottom strip):** BUILD LOG lists every apply and revert, newest first: time, `+`/`−`, part, slot, option, hex word. Green is set (changed from stock), red is reverted to stock (with the hex word that was removed). The BUILD tab shows the current picks. C copies the build (part, slot, option, word, kind).
- **Names:** display names come from `kyoworks/kw_labels.js` (parts, and slot kinds such as `int_swatch1_colour` → SEAT COLOR, `paint1_colour` → PAINT; all four wheels are WHEELS). Unlisted slots fall back to the data label, cleaned. Slots whose kind repeats inside one part are named by slot id (`ids` in `kw_labels.js`: CUT HOOD, CUT DIFFUSER, TRIM EXTRA FINISHES); an unknown repeat gets ALT. Option names drop hex words and notes, since the hex word has its own column (a bare "Finish 74825f9d" shows as FINISH n).
- **Dev mode:** D (or `?dev=1`) adds slot kinds to the slot list, internal names and test badges to the option rows, the words to the drag readout, and shows raw option names.
- **Before/after:** B toggles a vertical wipe over the viewport (a 1 px white line, BEFORE / AFTER labels in the top corners). The left side renders the "before" snapshot (stock at load, or V to set it), the right side the current build.
- **Drag:** on a wheel, drag to set camber (up/down) and spacing (out/in); on the body, drag for ride height. The value snaps to real options and is logged on release.
- **Key hints:** one line in the build-log tab bar, at most five, changing with the view.
- **Motion (all under 700 ms except the idle turntable; `kw.js` "motion" section):**
  - Ride height eases on a spring with a small bounce (about 15% overshoot, settled in about 350 ms). Camber, spacing, tyre width/size and rim size ease to the new value on a critically damped spring (no overshoot, no snap). Split view, shots and the bench use the target shape at once.
  - The hood opens and closes over 600 ms, eased in and out.
  - With a headlight slot open the headlights are on; with a taillight slot open the brake lights are on (150 ms up, 200 ms down; off on leaving). On a model this raises the lens emissive, makes the tinted lens layer more opaque and shows a soft additive glow card in front of each lamp.
  - On load the exposure fades up from black over 600 ms, then the headlights flick on once (on, dip, on, fade: 630 ms).
  - On apply (Enter or click) one soft point light sweeps rear to front along the camera side of the car over 600 ms. The light is in the scene from the start at intensity 0, so it never recompiles shaders.
  - New build-log rows slide in (280 ms, 40 ms stagger); the changed slot's green square blinks once (500 ms).
  - `prefers-reduced-motion: reduce` turns all of it off: shapes and hood snap, no fade, flick, sweep or turntable, no CSS animations. The preview lights still switch, instantly.
  - `?demo=1` plays a scripted 20 s tour for recordings; `scripts/kyoworks_record.py` records it to WebM with headless Edge (DevTools screencast, replayed into MediaRecorder; no ffmpeg).
- **Sounds:** synthesised with WebAudio (no files). Hover blip, click, swoop whoosh, tick on change, and a chime on apply. M mutes.

### Performance budget (RX 6800 XT, 60 fps = 16.7 ms)

- Under 6 ms GPU p99 at 1440p on `?bench=1` (art direction rule).
- About 150 draw calls in normal mode. One shadow map (redrawn only on change), no post pass, pixel ratio capped at 2.
- The rendering loop allocates nothing per frame (except while a preview is rebuilt). Raycasts run only on pointer move.
- `?bench=1` measures this with `EXT_disjoint_timer_query_webgl2` when the browser exposes it, and otherwise with frame times.

## Stage 1: read real cars (no writes)

- Load a car from the newest download or backup through the engine, read only, as Garage does.
- Map its words onto the parts: the current tint, fitment and paint.
- Per-model options come from the sfq index (`opt` rows: fork-shop, fork-loose, upstream), so the menu shows what that model actually offers. Family-only words are badged as "not offered".

## Stage 2: edit through the existing write path

- The build list becomes an edit list handed to the engine's existing staging and edit code. It gets the same checks, backups and refusals as the current UI; KyoWorks adds no new write path.
- Undo and redo come from the build list. A "staged" badge shows what differs from the save.

## Stage 3: polish

- A body shape per class (coupe, SUV, truck, bike) chosen by model class. Livery and sticker previews as decals. The rim catalogue.
- Option to load KyoWorks as a MYUI page in the app (the `myui/` switch).

## 0.2.1 (done)

- Liveries: a decals effect can hold a tiling pattern (`repeat`, ".lower") and an atlas (".upper"). Next to an atlas only
  the atlas is drawn (the game shows its shapes: the Cheetah's "Vice Vice Baby" is twin red hood stripes); a pattern on its
  own tiles by its repeat (`kwDRep`; pack textures repeat-wrap). A needed layer that is a stand-in: NO 3D PREVIEW.
- Badge plates: pieces of <= 64 vertices painted only in badge zones 120/121/251/252 are the carriers the game prints
  emblems on; without the emblem's art they showed as a bare chrome square. They stay unmerged and show only under a drawn
  badge print.
- Words: generic "clean" wear states count as drawn; words Save Garage names (data/families) or the car's hidden
  categories hold are NO 3D PREVIEW, not UNKNOWN; plate_text items are named (garageplates). Cheetah code: 74 drawn,
  46 no 3D, 12 unknown (police/variant look words with no name anywhere).
- Single instance: /api/ping sends the version; a second start hands off only to the same version and asks any other
  (older copies send none) to quit through /api/quit, then starts fresh (QUIT_WAIT 10 s; if it stays, it is shown).
- Hover: opening a list prefetches its first 8 rows; ?timing=1 measures the heaviest part swap (Futo 12 files: 111 ms
  cold, 19 ms after the panel opened).
- Tested on Xbox: data/kyoworks_tested.json (bundled) + the user's copy in the data folder (wins), GET /api/tested;
  TESTED tag and XBOX filter; ? > SETTINGS > EDIT TESTED LIST.
- scripts/kyoworks_installer_test.ps1: silent install, --check, window, hand-off, QUIT, silent uninstall.
- ABOUT > CHANGES: one line per release.
- Not done (time): style presets, clipboard import prompt, turntable video, first-run tour, README screenshots.

## 0.2.6 (done)

- Parts from other cars (experimental). FROM OTHER CARS, a toggle over any part slot with pieces (pack_part), lists the
  same slot's options from every other car: GET /models/borrow.json?car=&cat= (Models.borrow_index, read once from every
  car's opts and parts files, ~7 s on the full export, warmed in the background 8 s after a car loads). The same slot is
  the same group and label (slot_key: 'body.rear|spoiler'); a word is listed once, under the first car by name, and the
  car's own words are left out. The list follows the car's own options, grouped by car, with a CLASS filter and the car's
  name in the search; a picked one stays listed when the toggle is off.
- Preview: the other car's pieces mount on this car's bones of the same name with their own matrix; a piece whose bone
  this car lacks is left out (NO MOUNT HERE when none is left). It hides what every own swap of the slot hides, plus the
  stock meshes its own entry names that this car has. Every row is tagged MAY NOT FIT (dashed border, no colour) and the
  legend says "FROM <car> · MAY NOT FIT / MAY NOT SHOW IN GAME" while one is previewed or applied.
- Export: a pick goes into the build like any other (kyoworks_export build_car borrow: other cars' words a pack slot also
  takes; the slot's own words come off). The index is only built when a pick is not the car's own. Import reads such a
  word back into its slot (/api/import borrow: word -> slot id); saved builds restore them. TESTED keys work as for any
  option (word, or slot:word).
- Checks: tests/test_kyoworks_borrow.py; the fixture has a second car (kwdonor) with a "Spoiler" slot; the self-test's
  borrow block (list, groups, tags, search, mount bone, legend, TESTED, toggle off, export, read back, saved build); the
  sweep borrows one part per car (spoiler, else a bumper, hood, exhaust or skirt), checks it shows and exports.
- Long lists: has3d answers part slots without copying the whole state (the longest list, 1,375 rows: 0.19 s to list).

## 0.2.5 (done)

- Rims face out: most exports give the right-hand rims as copies of the left ones, so their spokes faced the car (the
  Bison 3800's left rear too). hubFace measures which way a rim faces (its spokes and hub sit on the outer side of the
  barrel); a stock or stand-in rim that faces the car is turned 180 deg about the vertical axis through its centre
  (never mirrored), and swapped rims take their face from the same measure. Spacing, camber and rim offset are applied
  outside the turn. rimFaces() / KW.rimFaces report each shown rim's face; the sweep checks the factory build and a rim
  picked live from the front and the rear list (183 cars: every rim out, none mirrored); the self-test checks the
  fixture's turned rims and the fit directions.
- Own repository: kyoshinusr/KyoWorks now holds only KyoWorks (fresh history); the SaveFlow repository it came from is
  kyoshinusr/SaveFlow. Same updater repo, Inno Setup AppId and asset names, so installed copies keep updating
  (tests/test_kyoworks_update.py InstalledCopiesKeepUpdating).

## 0.2.4 (done)

- All-cars sweep: scripts/kyoworks_sweep.py walks every car of an export in one headless Edge (?sweep=1; the page posts a
  report per car to /api/sweep when KYOWORKS_SWEEP names a file): load times, page errors, meshes / triangles, floating
  pieces (a box that touches nothing and sits outside the body), pieces below the floor, white untextured squares,
  missing materials / textures, wheel hub and tyre-to-floor offsets, unknown words, livery counts, rim lists, calipers.
- Stand-in wheels (8 vehicles: one wheel_*_stock_combined mesh): split by radius into a tyre and a rim group, and the
  factory rim from the pack drawn on it. Calipers found per wheel (were 0 on most cars) and recoloured on each pick.
  Tyre materials split into tread / sidewall / rubber looks. Rim lights only on the 19 trucks that list them.
  Option names end in "..." so the EXPERIMENTAL / FROM OTHER CARS tags stay visible.
- Spec: wheelSpec() turns the fit data into a tyre size (width to 5 mm, aspect to 5, bead-seat rim diameter), rim
  size (diameter x width J), offset, camber, spacing, ride; WHEELS block in the CAR panel, rows in the photo card.
- Words: /models/wordnames.json names words from every car's opts files (built once in the background, ~9 s; nothing
  stored). Cheetah code: 9 of the 13 unknown words named (paint finish layers, glass levels, plate frame, sunstrip,
  Diablo pattern, neon brake disc); 4 appear in no car's data.
- Liveries: first drawable livery of each of the 62 cars captured and checked; prints placed in several spots in a
  one-texture livery layer (Journey, Lom bike) are NO 3D PREVIEW.
- Robustness: a damaged car file opens the next car with a note; damaged-zip message; codes over 20 000 characters
  refused in the page and the server reads an oversized body before its 413; at <= 1240 px UNDO / REDO leave the top
  bar instead of PHOTO; imported rear rims turn SAME FRONT AND REAR off.

## 0.2.3 (done)

- Updates: scripts/kyoworks_update.py + /api/update/{check,status,settings,skip,install}. The GitHub releases API without
  a token (404 while the repository is private: the check reports "unreachable" and the start-up check stays quiet).
  Newest plain x.y.z above VERSION, prereleases when on, drafts never; cached 15 min; kyoworks.json "update" keeps
  auto / pre / skip. Install: the platform asset + SHA256SUMS, SHA-256 checked, then a waiter runs after KyoWorks quits:
  Windows Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /RELAUNCH=1 ([Run] entry gated on /RELAUNCH starts the new
  version), macOS mounts the dmg and swaps the .app with ditto (old one restored on failure), then opens it. Portable or
  source copies, missing assets, bad checksums and errors open the release page. No install while an export, photo or
  clip is in flight (server busy counter; the page waits for REC/PHOTO/export).
- Tested with a fake release pair (0.2.3 installed in a test folder, a local stand-in for GitHub offering 0.2.4): the
  app downloaded, checked, quit, the installer upgraded the folder and started 0.2.4. macOS: CI swaps a stand-in .app
  with the built dmg through the same script.

## 0.2.2 (done)

- Rim groups: the only OTHER group was in the rims list (75 rims on the shared list, 63 on the Elegy's rear list). A name
  with no style word takes the group of its neighbours in the game's list (runs of one type); scooter -> BIKE, hot rod
  -> MUSCLE / CLASSIC; universal alloys and steels get STEEL / BASIC and readable names; rims of another vehicle (Cheetah R
  rims, police issue, train wheels) go to FROM OTHER CARS as "<rim> · from <vehicle>", tagged EXPERIMENTAL; "Rim Misc N"
  is dev mode only. Left in OTHER: 1 per list (hidden).
- STYLE PRESETS in the CAR panel (from stock, one undo step): DRIFT (options named drift, half the lowest ride, camber
  -2), STANCE (lowest ride, widest non-extreme spacing and width), CLEAN (stock + the middle window tint).
- Clipboard: GET /api/clipboard sends an SGV2 code and nothing else; the page offers it on focus, once per code.
- First-run tour (kwTour), four steps in a strip over the right panel; shot modes tour, photo, presets.
- README screenshots (docs/img, from the shot modes). Turntable clip: photo mode V, 1080p WebM, POST /api/clip.

## Open questions

- Should KyoWorks replace the Garage page in MYUI, or open as a separate window?
- Fitment units (metres, radians) follow upstream's reading of the game records; not verified in-game. What `spacing2` does is unknown. How the game limits a very low ride height is not modelled.
- Fonts are system fonts (Segoe UI / Consolas on Windows). Vendoring an OFL sans and mono (for example Inter and JetBrains Mono) under `kyoworks/vendor/` would make the look the same on every machine.

## Art direction

A black-and-white pro-terminal look (dense panels like a trading terminal), quiet and expensive, not flashy. The floating-text garage UI it replaced is in commit 025d751. Follow these rules for all KyoWorks UI work.

- **Layout:** top bar; left panel with tabs EXTERIOR / WHEELS / INTERIOR / ENGINE and the slot list; right panel with the option list and a search box; the 3D car in the centre (it is the main focus, like the chart); a build-log strip under the car. Thin 1 px dividers and tabs; no overlays on the car except the hover outline and the before/after wipe.
- **Colour:** near-black background, white and grey text, almost no colour. Green means changed from stock, red means removed or reverted to stock. Nowhere else: the hover outline is white.
- **No generic AI look:** no gradients, no rounded cards, no glow, no drop shadows, no emoji.
- **Type:** small uppercase sans labels; monospace for numbers, counters, times and hex words, so columns line up. The build log has a time on every row.
- **Names:** display names come from `kyoworks/kw_labels.js` (slot kinds and parts). Hex words have their own column in the option list and the build log; internal names, test badges and slot kinds show only in dev mode (D key or `?dev=1`).
- **Scene:** the car on a plain dark background, lit by the HDRI (desaturated to neutral). No room, props, post FX or big titles. Camera framing is still the navigation: each part has its own shot (hood open for the engine, behind the seats for the interior).
- **Performance:** under 6 ms GPU p99 on the bench (`python scripts/kyoworks_selftest.py bench 2560,1440`).
- **Before any UI change:** screenshot the current state (the browser pane, or `sh scripts/kyoworks_shots.sh`) and check it against each rule above. Then make the change, screenshot it again, and give the pass/fail list with the screenshots.
