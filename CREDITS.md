# Credits

KyoWorks is made by kyoshin (see [AI.md](AI.md) for how). It is a modified version of
**[Save Garage](https://github.com/NotHGM/save-garage) by NotHGM**, by way of SaveFlow, kyoshin's fork of Save Garage,
and builds on the projects below.

## Built on

| Project | By | Licence | What KyoWorks uses |
|---|---|---|---|
| **[Save Garage](https://github.com/NotHGM/save-garage)** | [NotHGM](https://github.com/NotHGM) | GPL-3.0 (additional terms in [NOTICE](NOTICE)) | The engine modules in `engine/`: the SGV2 / SGV1 vehicle share code (`engine/vehicleshare.py`, `engine/sharecode2.py` and its tables), the garage and mod slot data the export reads (`engine/garage*.py`, `engine/garagemods.py`), and the part families in `data/families` (from Save Garage's Car Editor Studio data). |
| **[gta6-save-editor](https://github.com/CoreyLyu76/gta6-save-editor)** | [CoreyLyu76](https://github.com/CoreyLyu76) | GPL-3.0 | Save Garage started from it; `engine/money.py` (imported by the engine's feature library) comes from it. |
| **[GTA-VI-61-CheatCodes-Unlocker](https://github.com/Eizovoid/GTA-VI-61-CheatCodes-Unlocker)** | [EizoVoid](https://github.com/Eizovoid) | GPL-3.0 | `engine/cheatdata.py`, imported by the engine (KyoWorks does not use it). |
| **[SaveRift native vehicle catalog](https://github.com/Joshhooger/HTOS-web/tree/main/static/gta6-cars/native)** | SaveRift contributors | Apache-2.0 | Stock vehicle part lists and configuration hashes in `engine/garagestock.py`, which the build code export starts from. |
| **[Neon Tide](https://github.com/NeonTideVI/neon-tide)** | [NeonTideVI](https://github.com/NeonTideVI) | GPL-3.0-or-later | Vehicle part list findings in `engine/garagestock.py` and the police look in `engine/garagepolice.py`. |
| **[save-garage: My Mods edition](https://github.com/expcodes/save-garage)** | [expcodes](https://github.com/expcodes) | GPL-3.0 | The part-swap code in `engine/garage.py` (from its Merge Cars feature). |

## Libraries and assets

| Name | Licence | Where |
|---|---|---|
| **[three.js](https://threejs.org)** 0.170.0 by the three.js authors | MIT (`kyoworks/vendor/three/LICENSE`) | Unmodified: its core, `OrbitControls`, `GLTFLoader` and `BufferGeometryUtils` in `kyoworks/vendor/three`. |
| **[Poly Haven](https://polyhaven.com) "Garage" HDRI**, photographed by Greg Zaal | [CC0 1.0](https://polyhaven.com/license) | `kyoworks/assets/garage_1k.hdr` (the 1k file from <https://polyhaven.com/a/garage>), unmodified on disk; `kw.js` desaturates it as it loads. |
| **[pywebview](https://pywebview.flowrl.com)** | BSD-3-Clause | The app window (installed from PyPI, bundled by PyInstaller in the release builds). |

No car models, textures or other game files are included. KyoWorks reads the user's own model export at run time.

## Licence

KyoWorks is licensed under the GNU General Public License v3.0 (see [LICENSE](LICENSE)), with Save Garage's additional
terms in [NOTICE](NOTICE). The projects above keep their own licences.

### Changes from Save Garage

KyoWorks is a modified version of Save Garage, not the official one. Changes, December 2026:

- New: the KyoWorks 3D studio page (`kyoworks/`), its local server, updater, build and release scripts
  (`scripts/kyoworks_*.py`), packaging (`packaging/`), and its tests.
- Kept from Save Garage (through SaveFlow) only the engine modules the build code export imports. Save Garage's app,
  web interface, artwork, console and Xbox cloud transfer, sign-in and upload code are not included. A few engine
  modules that read and edit saves remain because the share code engine imports them; KyoWorks never opens a save.
