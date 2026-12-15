# AI disclosure

KyoWorks is designed and directed by **kyoshin** and built with heavy help from AI coding tools, mainly
[Claude Code](https://claude.com/claude-code) (Anthropic).

## Who does what

- **kyoshin** decides what KyoWorks should do and how it should look, chooses what goes in and what stays out, tests
  the builds, and decides when a version ships.
- **AI tools wrote most of the code**: the 3D studio page (`kyoworks/`), the local server and updater (`scripts/`),
  the tests, the release workflow and much of the documentation. kyoshin reviews the changes and asks for fixes.
- The engine code KyoWorks reuses (`engine/`) comes from [Save Garage](https://github.com/NotHGM/save-garage) and the
  projects credited in [CREDITS.md](CREDITS.md); some of it was adapted with AI help in the SaveFlow fork KyoWorks came
  from.

## How the work is checked

- **Tests:** the Python tests in `tests/` (the server, the share code export and decode, the updater, the icons) run on
  every release build.
- **Self-test:** `scripts/kyoworks_selftest.py` drives the real page in a headless browser against a small synthetic
  car and checks the studio, export, photo mode, rims and more.
- **All-cars sweep:** `scripts/kyoworks_sweep.py` loads every car in the user's model export and reports load errors,
  missing or floating parts, wheels off their hubs, rims facing the wrong way and unnamed parts.
- **In the game:** build codes are checked by hand in the game on an Xbox. Where something hasn't been checked in the
  game yet, the README and the app say so.

## What AI is not used for

- No AI-generated art of real people.
- No car models or game files are generated or included: KyoWorks reads the user's own model export at run time.

## Based on Save Garage

KyoWorks is a modified version of Save Garage by NotHGM, licensed under the GNU General Public License v3.0 with the
additional terms in [NOTICE](NOTICE). It is not the official Save Garage and is not made or supported by NotHGM.
