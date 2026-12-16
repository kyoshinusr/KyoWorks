"""Serve KyoWorks (kyoworks/) on localhost, as the dev server or as the desktop app. Localhost only.

    python -I scripts/kyoworks_serve.py [port]            dev server on 127.0.0.1:<port> (default 8765)
    python -I scripts/kyoworks_serve.py --app [--port N] [--browser | --no-browser]
                                                          the app: a free port (or N) in its own window (pywebview:
                                                          WebView2 on Windows, WKWebView on macOS; --browser or no
                                                          pywebview: the default browser), one running copy (a second
                                                          start brings the first one's window forward)
    python -I scripts/kyoworks_serve.py --check [--out FILE]   self-test of this copy (the release build runs it)

The release build (packaging/kyoworks.spec: KyoWorks.exe, KyoWorks.app) starts in --app mode. QUIT in the page (POST
/api/quit) or closing the window stops the server and the app; on macOS so does Quit KyoWorks (Cmd-Q). In the window
the page's file pickers are the window's own dialogs; a web view without WebGL 2 hands the page to the default browser
(POST /api/fallback) and the server keeps running for it until QUIT. The native picker runs on the main
thread (macOS Tk needs it there): the HTTP server runs on a worker thread and hands picks to the main loop (App).

KyoWorks has no car of its own. The user imports their own model export: a zip, or the folder it was extracted to,
holding game.json and <name>.glb + <name>.opts.json pairs. The page's import screen asks for it (a native picker run here,
or a typed path), this server checks it (validate) and remembers the path in app data (CONFIG); nothing is copied, bundled
or downloaded: the files are read in place on every request, and game models must never be committed or shipped.
A remembered path that is gone sends the page back to the import screen.

App data (data_dir): %LOCALAPPDATA%\\KyoWorks on Windows, ~/Library/Application Support/KyoWorks on macOS,
$XDG_CONFIG_HOME/KyoWorks (~/.config/KyoWorks) elsewhere; KYOWORKS_DATA=<folder> puts it elsewhere (tests use a temporary
folder). kyoworks.json ({"models": path}) is read from %LOCALAPPDATA%\\SaveFlow\\kyoworks.json once when the new one is
missing (where it lived before). The app also keeps instance.json ({port, pid}, while it runs) and kyoworks.log there.

Routes (GET unless noted; POSTs take JSON from this page only: Host and Origin must be this server, Content-Type JSON):
    /api/models              {state: ok | none | missing | invalid, path, cars, problems}
    POST /api/models         {path} -> validated, remembered and loaded, or 400 {state, problems}
    POST /api/pick           {kind: zip | folder} -> {path} or {cancelled: true}: a native file or folder picker on this PC
    POST /api/export         {car, picks: [[slot id, word], ...], plate} -> a Save Garage SGV2 share code (scripts/kyoworks_export.py)
    POST /api/import         {code} -> {car, label, words, plate}: a pasted SGV2/SGV1 code read back, its model matched to a car
                             of the imported models (car null and error car_not_in_models when they have none)
    POST /api/quit           {} -> {quitting: true}; then the server and the app stop
    POST /api/prefs          {car} and/or {ui: {key: text}} -> {ok: true}: the last car and the page's remembered state
                             (filters, favourites, units, tab, plate text...), kept in kyoworks.json: the app's port changes
                             each run, so the page's own storage would not last (GET /api/models gives them as "car", "ui")
    POST /api/log            {msg} -> {ok: true}: a page error, appended to kyoworks.log in the app data
    POST /api/link           {to: repo|releases|issues|savegarage|license} -> {ok: true}: that page in the default browser
                             (the app window opens no links itself; only these fixed addresses)
    GET  /api/builds         -> {builds: [...]}: the saved builds (app data builds.json), newest first
    POST /api/builds         {name, car, picks: [[slot id, word]], plate, code, thumb} -> {ok, id}: save a build (at most
                             100; thumb a small JPEG data URL from the page)
    POST /api/builds/delete  {id} -> {ok}: forget one
    POST /api/photo          {car, png: data URL} -> {ok, path}: a photo mode PNG saved to Pictures/KyoWorks
                             (KYOWORKS_PHOTOS overrides the folder); the one route that takes a big body (24 MB)
    POST /api/reveal         {what: 'photos'} -> {ok}: that folder in Explorer / Finder
    GET  /api/diag           -> version, platform, Python, app data, models state and the log's last lines (home as ~)
    POST /api/open           {car?} -> {opened: true}: this page in the default browser (OPEN IN BROWSER in the window)
    POST /api/fallback       {} -> {browser: true}: the window has no WebGL 2: close it, open the page in the browser
    POST /api/show           {} -> {window: bool}: bring the app window forward (a second start asks the first)
    /api/ping                {app: "kyoworks", pid, version}: how a second start finds the running copy (same version:
                             hand off to it; another version: ask it to quit, then start fresh)
    /models/index.json       [{"model": "akane", "name": "Declasse Akane"}, ...]
    /models/<name>.glb
    /models/car.json?car=<name>   the car's own option data, composed from the export at run time (never copied into the
        repo): {model, name, cats: [{id, label, group, factory, opts: [[word, label], ...]}], geo: {word: partGeometry
        entry (pieces on mount bones, stock meshes to hide, effects)}, prints: {word: [[uv, sx, sy, ox, oy, rot, zones,
        file], ...]}, rims: {word: file}}; words are 8-hex like kw_data.js
    /models/f/<file>         one part, rim, tyre or plate .glb, or one livery/sticker/surface .webp/.png of the export
    /models/rimzones.json?mesh=<rim mesh>   the rim's paint zones (index.json rimZones -> wheel_*_parts.opts.json)
    /models/borrow.json?car=<name>&cat=<category id>   PARTS FROM OTHER CARS (experimental): the same slot's options on every
        other car (same group and label, e.g. body.rear "Spoiler"), one entry per word (the first car by name), grouped
        by car: {model, key, cars: [{model, name, cls, opts: [[word, label, {pieces, hide}], ...]}]}; the car's own words
        are left out. 404 when the slot has no part pieces. Built once from every car's opts files (Models.borrow_index).
    /models/wordnames.json?w=<hex>,...   {ready, names: {hex: 'Category · option'}}: names other cars' data give these
                             words (built once in the background from every car's opts files; ready false until then)
    POST /api/sweep          dev (KYOWORKS_SWEEP=<file>): scripts/kyoworks_sweep.py's per-car report, appended there
    /models/fit.json?car=<name>   {"fit": {...}, "rimFactory": {"front": r, "rear": r}}: the game's wheel fitment records
        (game.json "fit": option word as uint32 -> [[axle, property, value, relative], ...]) and the car's factory
        rim-to-tyre ratio per axle (its own rim size list: the factory option's rimRatio). Numbers only, served from
        the export at run time; never copied into the repo. 404 when the export has no fit table.
Run with python -I: the models are third-party data.
"""
import collections
import functools
import http.server
import json
import os
import queue
import re
import socket
import struct
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
import zipfile

SCRIPTS = os.path.dirname(os.path.abspath(__file__))
BASE = getattr(sys, '_MEIPASS', None) or os.path.dirname(SCRIPTS)      # the repo, or the release build's own files
ROOT = os.path.join(BASE, 'kyoworks')
FROZEN = bool(getattr(sys, 'frozen', False))
VERSION = '0.2.6'                                      # the release (scripts/kyoworks_build.py checks a tag build against it)
LINKS = {'repo': 'https://github.com/kyoshinusr/KyoWorks', 'releases': 'https://github.com/kyoshinusr/KyoWorks/releases',
         'issues': 'https://github.com/kyoshinusr/KyoWorks/issues', 'savegarage': 'https://github.com/NotHGM/save-garage',
         'license': 'https://www.gnu.org/licenses/gpl-3.0.html'}   # POST /api/link: the only pages the app opens in the browser
UI_KEYS = re.compile(r'^kw[A-Za-z]{1,20}(:[a-z0-9]{1,40})?$')    # the page's remembered state (localStorage keys) kept in kyoworks.json
NAME = re.compile(r'^[a-z0-9]{1,40}$')
BORROW_GROUP = re.compile(r'^(body|interior|performance\.(exhaust|intakes|turbo)|lights\.extra|plate)')   # slots with part pieces


def slot_key(group, label):
    """The same slot on every car: its group and its label without case or punctuation ('body.rear|spoiler')."""
    return '%s|%s' % (str(group).lower(), re.sub(r'[^a-z0-9]+', ' ', str(label).lower()).strip())

PACK_FILE = re.compile(r'^(?:(?:part|rim|tyre|plate)_[0-9a-z_]{1,60}\.glb|(?:surface|decal|print|airprint)_[0-9a-z_]{1,60}\.(?:webp|png)|wheel_[0-9a-f]{1,32}_parts\.opts\.json)$')
PACK_TYPES = {'glb': 'model/gltf-binary', 'webp': 'image/webp', 'png': 'image/png', 'json': 'application/json'}
MAX_BODY = 64 * 1024
MAX_PHOTO = 24 * 1024 * 1024


def webp_size(b):
    """(width, height) from the first bytes of a WebP or PNG, (0, 0) when unknown."""
    if b[:8] == b'\x89PNG\r\n\x1a\n' and len(b) >= 24:
        return struct.unpack('>II', b[16:24])
    if len(b) < 30 or b[:4] != b'RIFF' or b[8:12] != b'WEBP':
        return 0, 0
    kind = b[12:16]
    if kind == b'VP8 ':
        return struct.unpack('<H', b[26:28])[0] & 0x3fff, struct.unpack('<H', b[28:30])[0] & 0x3fff
    if kind == b'VP8L':
        v = int.from_bytes(b[21:25], 'little')
        return (v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1
    if kind == b'VP8X':
        return int.from_bytes(b[24:27], 'little') + 1, int.from_bytes(b[27:30], 'little') + 1
    return 0, 0


class Models:
    """Read-only access to <name>.glb files in a zip or folder; only names that also have <name>.opts.json."""

    def __init__(self, path):
        self.path, self.lock, self.cache = path, threading.Lock(), collections.OrderedDict()
        self.zip = zipfile.ZipFile(path) if zipfile.is_zipfile(path) else None
        st = os.stat(path)
        self.rev = '%x%x' % (int(st.st_mtime), st.st_size)          # ETags: a new or changed export is a new revision
        files = self.zip.namelist() if self.zip else [os.path.relpath(os.path.join(d, f), path) for d, _, fs in os.walk(path) for f in fs]
        glb, opts = {}, {}
        for f in files:
            base = f.replace('\\', '/').rsplit('/', 1)[-1]
            m = re.match(r'^([a-z0-9]+)\.(glb|opts\.json)$', base)
            if m and NAME.match(m.group(1)):
                (glb if m.group(2) == 'glb' else opts)[m.group(1)] = f
        self.glb = {k: v for k, v in glb.items() if k in opts}
        self.opts = opts
        self.files = {}                                      # pack files the page may load: basename -> member
        for f in files:
            base = f.replace('\\', '/').rsplit('/', 1)[-1]
            if PACK_FILE.match(base):
                self.files[base] = f
        self.cars, self.rimzones = {}, None
        self.prints = {m.group(1): f for f in files for m in [re.match(r'^([a-z0-9]+)_prints\.opts\.json$', f.replace('\\', '/').rsplit('/', 1)[-1])] if m}
        self.packindex = next((f for f in files if f.replace('\\', '/').rsplit('/', 1)[-1] == 'index.json'), None)
        self.parts = {m.group(1): f for f in files for m in [re.match(r'^([a-z0-9]+)_parts\.opts\.json$', f.replace('\\', '/').rsplit('/', 1)[-1])] if m}
        self.game = next((f for f in files if f.replace('\\', '/').rsplit('/', 1)[-1] == 'game.json'), None)
        self.tuning = {m.group(1): f for f in files for m in [re.match(r'^([a-z0-9]+)_tuning\.opts\.json$', f.replace('\\', '/').rsplit('/', 1)[-1])] if m}
        self.words, self.words_busy = None, False                    # word -> name from every car's data (word_names)
        self.fit, self.rimfac, self.fitlock = None, {}, threading.Lock()
        self.imgsize = {}
        self.borrow, self.borrowlock, self.borrowcache = None, threading.Lock(), collections.OrderedDict()   # parts from other cars
        self.index, self.bad_opts, self._meta = [], [], None
        for k in sorted(self.glb):
            try:
                o = json.loads(self.read(opts[k], cache=False))
                name = o.get('name') if isinstance(o, dict) else None
                if not isinstance(o, dict):
                    raise ValueError
            except (ValueError, OSError, KeyError, UnicodeDecodeError):
                self.bad_opts.append(k)
                continue
            self.index.append({'model': k, 'name': name if isinstance(name, str) else k})

    def word_names(self, wait=False):
        """{word (uint32): 'Category · option'} from every car's own data: option labels and category names in
        <car>_parts.opts.json and <car>.opts.json, and the tuning presets' extra categories and labels (paint finishes,
        glass levels). A word one car names but another car's build holds (a police variant's look) gets a name this way.
        Built once in the background (~6 s on a full export); None until then (wait=True builds it here)."""
        if self.words is not None or (self.words_busy and not wait):
            return self.words
        self.words_busy = True
        if not wait:
            threading.Thread(target=self.word_names, kwargs={'wait': True}, daemon=True).start()
            return None
        label, cat, catname = {}, {}, {}
        for name in sorted(set(self.opts) | set(self.parts) | set(self.tuning)):
            for member, kind in ((self.parts.get(name), 'parts'), (self.opts.get(name), 'opts'), (self.tuning.get(name), 'tuning')):
                if not member:
                    continue
                try:
                    j = json.loads(self.read(member, cache=False))
                except (ValueError, OSError, KeyError, UnicodeDecodeError):
                    continue
                if not isinstance(j, dict):
                    continue
                for src in (j.get('categoryNames'), j.get('extraCategories')):
                    for k, v in (src.items() if isinstance(src, dict) else ()):
                        if k.isdigit() and isinstance(v, str):
                            catname.setdefault(int(k), v)
                for src in (j.get('labels'), j.get('extraLabels')):
                    for k, v in (src.items() if isinstance(src, dict) else ()):
                        if k.isdigit() and isinstance(v, str) and v:
                            label.setdefault(int(k), v)
                for c in (j.get('categories') or []) if kind == 'opts' else ():
                    if isinstance(c, dict) and isinstance(c.get('id'), int):
                        if isinstance(c.get('label'), str):
                            catname.setdefault(c['id'], c['label'])
                        for w in c.get('options') or []:
                            if isinstance(w, int):
                                cat.setdefault(w & 0xffffffff, c['id'])
                for pairs in (j.get('kits') or {}).values() if kind == 'tuning' and isinstance(j.get('kits'), dict) else ():
                    for pr in pairs if isinstance(pairs, list) else ():
                        if isinstance(pr, list) and len(pr) == 2 and all(isinstance(x, int) for x in pr):
                            cat.setdefault(pr[1] & 0xffffffff, pr[0])
        out = {}
        for w in set(label) | set(cat):
            lab, cn = label.get(w, ''), catname.get(cat.get(w), '')
            out[w & 0xffffffff] = ('%s \u00b7 %s' % (cn, lab) if cn and lab and cn.lower() not in lab.lower() else lab or cn)
        self.words = out
        return out

    def fit_table(self):
        """game.json's fit records (parsed once), or None when the export has none."""
        with self.fitlock:
            return self._fit_table()

    def _fit_table(self):
        if self.fit is None and self.game:
            try:
                fit = json.loads(self.read(self.game, cache=False)).get('fit')
                self.fit = fit if isinstance(fit, dict) else {}
            except (ValueError, OSError, AttributeError, UnicodeDecodeError):
                self.fit = {}
        return self.fit or None

    def gone(self):
        return not os.path.exists(self.path)

    def _json(self, member):
        try:
            v = json.loads(self.read(member, cache=False)) if member else {}
            return v if isinstance(v, dict) else {}
        except (ValueError, OSError, KeyError, UnicodeDecodeError):
            return {}

    def car_data(self, name):
        """The car's categories, part geometry, prints and rims (see /models/car.json), parsed once per car."""
        if name in self.cars:
            return self.cars[name]
        hx = lambda w: '%08x' % (int(w) & 0xffffffff)
        o, p, pr = self._json(self.opts.get(name)), self._json(self.parts.get(name)), self._json(self.prints.get(name))
        labels, names, fac = p.get('labels', {}), p.get('categoryNames', {}), o.get('factory', {})
        cats, words, rims = [], set(), {}
        for c in o.get('categories', []):
            if not isinstance(c, dict) or not isinstance(c.get('id'), int):
                continue
            ws = [w for w in c.get('options', []) if isinstance(w, int)]
            words.update(ws)
            f = fac.get(str(c['id']))
            cats.append({'id': c['id'], 'label': c.get('label') or names.get(str(c['id'])) or str(c['id']), 'group': c.get('group') or '',
                         'factory': hx(f) if isinstance(f, int) else None,
                         'opts': [[hx(w), labels.get(str(w)) or ''] for w in ws]})
            if str(c.get('group', '')).startswith('wheels.rims'):
                rims.update({hx(w): 'rim_%d.glb' % w for w in ws if 'rim_%d.glb' % w in self.files})
        geo = {}
        for d in p.get('partGeometry', {}).values():
            for w, e in (d.items() if isinstance(d, dict) else []):
                if w.isdigit() and int(w) in words and isinstance(e, dict):
                    geo[hx(w)] = {k: e[k] for k in ('pieces', 'hide', 'effects', 'stock') if k in e}
        art = {k: [f for f in v if self.real_image(f)] for k, v in (p.get('artwork') or {}).items() if isinstance(v, list)}
        art = {k: v for k, v in art.items() if v}            # the parts file's own artwork per word: the fallback for 1x1 stand-ins
        prints, cmds, lays, imgs, pools = {}, pr.get('commands', {}), pr.get('layouts', {}), pr.get('images', {}), pr.get('pools', {})
        for rows in pr.get('rows', {}).values():
            for w, ids in (rows.items() if isinstance(rows, dict) else []):
                out = []
                for i in ids if isinstance(ids, list) else []:
                    c = cmds.get(str(i))
                    if not (isinstance(c, list) and len(c) >= 3):
                        continue
                    pic = c[2] or next(iter(pools.get(str(c[3]) if len(c) > 3 else '', [])), 0)   # 0: the first of its pool
                    f = imgs.get(str(pic))
                    for lid in (c[1] if isinstance(c[1], list) else [])[:8]:
                        lay = lays.get(str(c[0]), {}).get(str(lid))
                        if isinstance(lay, list) and len(lay) >= 6:
                            alt = art.get(w) or []
                            out.append(lay[:7] + [f if self.real_image(f) else alt[len(out) % len(alt)] if alt else None])
                if out and w.isdigit():
                    prints[hx(w)] = out
        for w, e in geo.items():                             # a livery whose texture is a stand-in: the word's artwork, if real
            alt = art.get(str(int(w, 16))) or []
            for i, d in enumerate((e.get('effects') or {}).get('decals') or []):
                if alt and isinstance(d, dict) and not self.real_image(d.get('asset')):
                    d['asset'] = alt[i % len(alt)]
        if getattr(self, 'label_regions', None) is None:    # read once: index.json is large
            self.label_regions = (self._json(self.packindex).get('labelRegions') if self.packindex else None) or {}
        lr = self.label_regions
        regions = {c['label']: lr[c['label']] for c in cats if isinstance(lr.get(c['label']), list)}   # respray category -> paint regions
        have = sorted({d['asset'] for e in geo.values() for d in (e.get('effects') or {}).get('decals') or []
                       if isinstance(d, dict) and self.real_image(d.get('asset'))})  # livery textures the pack has (not 1x1 stand-ins)
        data = json.dumps({'model': name, 'cats': cats, 'geo': geo, 'prints': prints, 'rims': rims, 'have': have, 'regions': regions}, separators=(',', ':')).encode()
        self.cars = {name: data}                             # the last car only: it is a few hundred KB
        return data

    def car_slots(self, name):
        """{'pack/<category id>': frozenset of option words}: the slots of the car's own categories, for the export."""
        o = self._json(self.opts.get(name))
        return {'pack/%d' % c['id']: frozenset(w & 0xffffffff for w in c.get('options', []) if isinstance(w, int))
                for c in o.get('categories', []) if isinstance(c, dict) and isinstance(c.get('id'), int)}

    def borrow_index(self):
        """Every car's part-piece options by slot (BORROW_GROUP categories, keyed by group and label: slot_key), read
        once (~seconds on a full export): {'keys': {key: OrderedDict(word: (car, label, geo))}, 'cats': {car: {category id:
        key}}, 'words': {car: set of the car's own words}}. A word is kept once per key, for the first car by display name."""
        with self.borrowlock:
            if self.borrow is None:
                self.borrow = self._borrow_index()
            return self.borrow

    def _borrow_index(self):
        keys, cats, own = {}, {}, {}
        names = {e['model']: e['name'] for e in self.index}
        for car in sorted(names, key=lambda m: (names[m].lower(), m)):
            o, p = self._json(self.opts.get(car)), self._json(self.parts.get(car))
            labels, cnames, pg = p.get('labels') or {}, p.get('categoryNames') or {}, p.get('partGeometry') or {}
            cats[car], mine = {}, set()
            for c in o.get('categories') or []:
                if not isinstance(c, dict) or not isinstance(c.get('id'), int):
                    continue
                ws = [w & 0xffffffff for w in c.get('options') or [] if isinstance(w, int)]
                mine.update(ws)
                g = str(c.get('group') or '')
                if not BORROW_GROUP.match(g):
                    continue
                key = slot_key(g, c.get('label') or cnames.get(str(c['id'])) or '')
                d = pg.get(str(c['id'])) if isinstance(pg.get(str(c['id'])), dict) else {}
                got = keys.setdefault(key, collections.OrderedDict())
                n = 0
                for w in ws:
                    e = d.get(str(w))
                    pieces = [{k: pc[k] for k in ('asset', 'mount', 'matrix') if k in pc} for pc in (e.get('pieces') or [])
                              if isinstance(pc, dict) and isinstance(pc.get('asset'), str) and pc['asset'] + '.glb' in self.files] if isinstance(e, dict) else []
                    if not pieces:
                        continue
                    n += 1
                    if w not in got:
                        hide = [x for x in e.get('hide') or [] if isinstance(x, str)][:64]
                        got[w] = (car, str(labels.get(str(w)) or ''), {'pieces': pieces, 'hide': hide})
                if n:
                    cats[car][c['id']] = key
            own[car] = mine
        return {'keys': keys, 'cats': cats, 'words': own}

    def warm_borrow(self, delay=8.0):
        """Build borrow_index in the background a little after a car loads (FROM OTHER CARS is then instant)."""
        if self.borrow is None and not getattr(self, '_warming', False):
            self._warming = True
            t = threading.Timer(delay, self.borrow_index)
            t.daemon = True
            t.start()

    def borrow_list(self, car, cat):
        """/models/borrow.json: the options other cars have in this car's slot (borrow_index), grouped by car."""
        ck = (car, cat)
        if ck in self.borrowcache:
            self.borrowcache.move_to_end(ck)
            return self.borrowcache[ck]
        ix = self.borrow_index()
        key = ix['cats'].get(car, {}).get(cat)
        if key is None:
            return None
        meta = {e['model']: e for e in self.index_meta()}
        mine, out = ix['words'].get(car, set()), collections.OrderedDict()
        for w, (src, label, geo) in ix['keys'].get(key, {}).items():
            if src == car or w in mine:
                continue
            m = meta.get(src, {})
            grp = out.setdefault(src, {'model': src, 'name': m.get('name', src), 'cls': m.get('cls', ''), 'opts': []})
            grp['opts'].append(['%08x' % w, label, geo])
        data = json.dumps({'model': car, 'key': key, 'cars': list(out.values())}, separators=(',', ':')).encode()
        self.borrowcache[ck] = data
        while len(self.borrowcache) > 8:
            self.borrowcache.popitem(last=False)
        return data

    def borrow_words(self, car):
        """{'pack/<category id>': frozenset of other cars' words for that slot}: what the export takes in a slot besides the
        car's own words (parts from other cars)."""
        ix = self.borrow_index()
        mine = ix['words'].get(car, set())
        return {'pack/%d' % cid: frozenset(w for w in ix['keys'].get(key, {}) if w not in mine) for cid, key in ix['cats'].get(car, {}).items()}

    def borrow_slots(self, car, words):
        """{8-hex word: 'pack/<category id>'} for words of a pasted code that are not the car's own but another car's in
        one of its slots (import reads parts from other cars back into their slot)."""
        ix = self.borrow_index()
        mine, out = ix['words'].get(car, set()), {}
        slots = [(cid, ix['keys'].get(key, {})) for cid, key in ix['cats'].get(car, {}).items()]
        for hw in words:
            w = int(hw, 16)
            if w in mine:
                continue
            hit = next((cid for cid, ws in slots if w in ws), None)
            if hit is not None:
                out[hw] = 'pack/%d' % hit
        return out

    def rim_zones(self, mesh):
        if self.rimzones is None:
            self.rimzones = self._json(self.packindex).get('rimZones', {}) if self.packindex else {}
        f = self.rimzones.get(mesh) if isinstance(self.rimzones, dict) else None
        return self.read(self.files[f], cache=False) if isinstance(f, str) and f in self.files else None

    def index_meta(self):
        """The car list with each car's class (Save Garage's model table, garage.MODELS) and make (the name's first word
        after a year: "'95 Grotti Cheetah" -> Grotti), for the car picker's filters. Built once per export."""
        if self._meta is None:
            classes = {}
            try:
                ex = _exporter()
                g = ex._engine()[1]
                classes = {e['model']: (g.MODELS.get(ex.model_hash(e['model'])) or {}).get('class') or '' for e in self.index}
            except Exception:                     # the engine missing or broken: the list without classes
                classes = {}
            self._meta = [dict(e, cls=classes.get(e['model'], ''), make=car_make(e['name'])) for e in self.index]
        return self._meta

    def rim_factory(self, name):
        """The car's factory rim-to-tyre ratio per axle, from its rim size lists (the factory option's rimRatio effect)."""
        if name in self.rimfac:
            return self.rimfac[name]
        out = {}
        try:
            o = json.loads(self.read(self.opts[name], cache=False))
            geo = json.loads(self.read(self.parts[name], cache=False)).get('partGeometry', {})
            fac = o.get('factory', {})
            for c in o.get('categories', []):
                m = re.match(r'^wheels\.fitment\.rim_size(?:_([fr]))?$', str(c.get('group', '')))
                f = m and fac.get(str(c.get('id')))
                for e in (geo.get(str(c.get('id')), {}).get(str(f), {}).get('effects', {}).get('wheels', []) if f else []):
                    if e.get('property') == 'rimRatio' and isinstance(e.get('value'), (int, float)):
                        for ax in (('front', 'rear') if e.get('axle') == 'both' else (e.get('axle'),)):
                            out.setdefault(ax, e['value'])
        except (ValueError, OSError, KeyError):
            pass
        self.rimfac[name] = out
        return out

    def real_image(self, name):
        """True when the pack has this image and it is real artwork: some exports carry 1x1 flat-colour stand-ins."""
        if name not in self.files:
            return False
        if name not in self.imgsize:
            self.imgsize[name] = webp_size(self.head(self.files[name], 32))
        w, h = self.imgsize[name]
        return w >= 8 and h >= 8

    def head(self, member, n):
        with self.lock:
            if self.zip:
                with self.zip.open(member) as f:
                    return f.read(n)
            with open(os.path.join(self.path, member), 'rb') as f:
                return f.read(n)

    def read(self, member, cache=True):
        with self.lock:
            if member in self.cache:
                self.cache.move_to_end(member)
                return self.cache[member]
            if self.zip:
                data = self.zip.read(member)
            else:
                with open(os.path.join(self.path, member), 'rb') as f:
                    data = f.read()
            if cache:
                self.cache[member] = data
                while len(self.cache) > 3:
                    self.cache.popitem(last=False)
            return data


# ---------------------------------------------------------------- the imported model export: check, remember, load
def data_dir():
    """The platform app-data folder for KyoWorks (KYOWORKS_DATA overrides it)."""
    d = os.environ.get('KYOWORKS_DATA')
    if d:
        return d
    if os.name == 'nt':
        return os.path.join(os.environ.get('LOCALAPPDATA') or os.path.expanduser(r'~\AppData\Local'), 'KyoWorks')
    if sys.platform == 'darwin':
        return os.path.join(os.path.expanduser('~'), 'Library', 'Application Support', 'KyoWorks')
    return os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.join(os.path.expanduser('~'), '.config'), 'KyoWorks')


def legacy_config_path():
    """Where kyoworks.json lived before KyoWorks had its own folder (%LOCALAPPDATA%\\SaveFlow); None with KYOWORKS_DATA."""
    if os.environ.get('KYOWORKS_DATA') or not os.environ.get('LOCALAPPDATA'):
        return None
    return os.path.join(os.environ['LOCALAPPDATA'], 'SaveFlow', 'kyoworks.json')


def config_path():
    return os.path.join(data_dir(), 'kyoworks.json')


def read_config():
    for p in (config_path(), legacy_config_path()):
        if not p or not os.path.exists(p):
            continue
        try:
            with open(p, encoding='utf-8') as f:
                c = json.load(f)
            return c if isinstance(c, dict) else {}
        except (OSError, ValueError):
            return {}
    return {}


def write_config(c):
    os.makedirs(data_dir(), exist_ok=True)
    tmp = config_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(c, f, indent=1)
    os.replace(tmp, config_path())


def validate(path):
    """A model export at path -> (Models or None, problems). It must be a zip or a folder with game.json (a JSON object)
    and at least one <name>.glb with a readable <name>.opts.json."""
    if not isinstance(path, str) or not path.strip():
        return None, ['No path given.']
    path = os.path.abspath(os.path.expandvars(path.strip().strip('"')))
    if not os.path.exists(path):
        return None, ['Not found: %s' % path]
    if not os.path.isdir(path) and not zipfile.is_zipfile(path):
        if path.lower().endswith('.zip'):
            return None, ['This zip is damaged or incomplete (a download that did not finish?). Download or copy it again.']
        return None, ['Not a zip file or a folder.']
    try:
        m = Models(path)
    except (OSError, zipfile.BadZipFile, ValueError) as e:
        return None, ['Could not read it: %s' % e]
    problems = []                                       # each one means the export can't be used
    if not m.game:
        problems.append('No game.json in it.')
    else:
        try:
            g = json.loads(m.read(m.game, cache=False))
            if not isinstance(g, dict):
                raise ValueError
            fit = g.get('fit')
            m.fit = fit if isinstance(fit, dict) else {}
        except (ValueError, OSError, UnicodeDecodeError):
            problems.append('game.json is not readable JSON.')
    if not m.index:
        problems.append('No car models in it: each car needs <name>.glb and <name>.opts.json next to each other.')
    if problems:
        return None, problems
    notes = []                                          # usable, but said
    if m.bad_opts:
        notes.append('%d opts file(s) are not readable JSON and were left out (%s).' % (
            len(m.bad_opts), ', '.join(m.bad_opts[:5]) + (' ...' if len(m.bad_opts) > 5 else '')))
    return m, notes


class Library:
    """The current model export: loaded from the remembered path at start and replaced by an import."""

    def __init__(self):
        self.lock = threading.Lock()
        self.models, self.problems, self.path = None, [], None

    def load_saved(self):
        p = read_config().get('models')
        with self.lock:
            self.path = p if isinstance(p, str) else None
            self.models, self.problems = (validate(self.path) if self.path else (None, []))
        self.warm()

    def warm(self):
        """Parse game.json's fit table in the background: the page asks for it right after the car (a big file)."""
        m = self.models
        if m is not None:
            threading.Thread(target=m.fit_table, daemon=True).start()

    def status(self):
        with self.lock:
            m, path, problems = self.models, self.path, list(self.problems)
        if not path:
            return {'state': 'none', 'path': None, 'cars': 0, 'problems': []}
        if not os.path.exists(path) or (m and m.gone()):
            return {'state': 'missing', 'path': path, 'cars': 0, 'problems': ['The saved model path is gone: %s' % path]}
        if not m:
            return {'state': 'invalid', 'path': path, 'cars': 0, 'problems': problems}
        car = read_config().get('car')
        car = car if isinstance(car, str) and any(e['model'] == car for e in m.index) else None
        return {'state': 'ok', 'path': m.path, 'cars': len(m.index), 'problems': problems, 'car': car}

    def current(self):
        with self.lock:
            m = self.models
        return None if (m is None or m.gone()) else m

    def set(self, path):
        m, problems = validate(path)
        if not m:
            return {'state': 'invalid', 'path': path, 'cars': 0, 'problems': problems}
        write_config(dict(read_config(), models=m.path))
        with self.lock:
            self.models, self.problems, self.path = m, problems, m.path
        self.warm()
        return self.status()


LIBRARY = Library()
_pick_lock = threading.Lock()


def native_pick(kind, root=None):
    """A native picker on this PC (tkinter): kind 'zip' asks for a zip file, 'folder' for a folder. -> path or None.
    Call it on the main thread (App does): macOS Tk refuses windows from other threads. root: the app's hidden Tk root."""
    import tkinter
    from tkinter import filedialog
    own = root is None
    root = tkinter.Tk() if own else root
    top = tkinter.Toplevel(root)
    try:
        if own:
            root.withdraw()
        top.withdraw()
        top.attributes('-topmost', True)
        root.update_idletasks()
        try:
            root.focus_force()                          # on macOS this brings the app (and its dialog) to the front
        except tkinter.TclError:
            pass
        start = os.path.join(os.path.expanduser('~'), 'Documents')
        if not os.path.isdir(start):
            start = os.path.expanduser('~')
        if kind == 'folder':
            p = filedialog.askdirectory(parent=top, title='KyoWorks: your models folder', initialdir=start, mustexist=True)
        else:
            p = filedialog.askopenfilename(parent=top, title='KyoWorks: your model zip', initialdir=start,
                                           filetypes=[('Zip files', '*.zip'), ('All files', '*')])
        return os.path.normpath(p) if p else None
    finally:
        top.destroy()
        if own:
            root.destroy()


class App:
    """The main-thread side: runs the pickers the HTTP threads ask for (pick) and stops everything on quit.
    The HTTP server runs on a worker thread. picker(kind, root) is native_pick unless a test swaps it."""

    def __init__(self, picker=native_pick, use_tk=True):
        self.picker, self.jobs, self.stopping, self.use_tk = picker, queue.Queue(), threading.Event(), use_tk
        self.root, self.server, self.on_reopen = None, None, None
        self.url, self.webview, self.window, self.fallback = None, None, None, False

    def use_window(self, url, webview):
        """Show the page in its own window (a pywebview module) when the loop starts, instead of a browser."""
        self.url, self.webview = url, webview

    def in_window(self):
        return self.window is not None and not self.fallback

    def show(self):
        """Bring the window forward (a second start of the app). False when there is no window (browser mode)."""
        if not self.in_window():
            return False
        try:
            self.window.restore()
            self.window.show()
        except Exception:
            pass
        return True

    def to_browser(self, query=''):
        """The page in the default browser and the window closed; the server keeps running for the browser."""
        self.fallback = True
        webbrowser.open((self.url or '') + query)
        if self.window is not None:
            try:
                self.window.destroy()
            except Exception:
                pass

    def _run_window(self):
        """The window's event loop on this (main) thread until the window closes. -> True when it closed for the browser."""
        wv = self.webview
        self.window = wv.create_window('KyoWorks', self.url + '?app=window', min_size=(1100, 700), background_color='#0A0A0B',
                                       **window_geometry())

        def remember():                                 # closing: the size and place for next time
            try:
                g = {k: int(getattr(self.window, k)) for k in ('width', 'height', 'x', 'y')}
                if g['width'] >= 1100 and g['height'] >= 700:
                    write_config(dict(read_config(), window=g))
            except Exception:
                pass
        try:
            self.window.events.closing += remember
        except Exception:
            pass

        def watch():                                    # QUIT in the page (or Ctrl-C): close the window too
            self.stopping.wait()
            if not self.fallback:
                try:
                    self.window.destroy()
                except Exception:
                    pass
        threading.Thread(target=watch, name='kyoworks-window', daemon=True).start()
        wv.start(private_mode=False, storage_path=os.path.join(data_dir(), 'webview'))
        return self.fallback

    def pick(self, kind, timeout=1800):
        """From an HTTP thread: run the picker on the main thread and wait for its answer (in the window: its own dialog,
        which pywebview runs on the window's thread)."""
        if self.in_window():
            return window_pick(self.webview, self.window, kind)
        box = {'done': threading.Event()}
        self.jobs.put((kind, box))
        if not box['done'].wait(timeout):
            raise TimeoutError('the picker did not answer')
        if 'error' in box:
            raise box['error']
        return box.get('path')

    def quit(self):
        self.stopping.set()

    def _run_jobs(self):
        while True:
            try:
                kind, box = self.jobs.get_nowait()
            except queue.Empty:
                return
            try:
                box['path'] = self.picker(kind, self.root)
            except Exception as e:                      # no display, no tkinter: the page offers the typed path
                box['error'] = e
            box['done'].set()

    def loop(self):
        """Run until quit: with a hidden Tk root when tkinter works (a Cocoa event loop on macOS: Cmd-Q, Dock), else a
        plain wait. Stops the HTTP server on the way out."""
        if threading.current_thread() is threading.main_thread():
            import signal
            signal.signal(signal.SIGINT, lambda *_: self.quit())     # Ctrl-C: Tk would swallow a KeyboardInterrupt
        if self.webview is not None and not self.stopping.is_set():
            try:
                if not self._run_window():
                    self.stopping.set()                 # the window was closed: KyoWorks stops
            except Exception as e:                      # no web view on this PC: the default browser instead
                app_log('window failed, using the browser: %s' % e)
                self.window, self.fallback = None, True
                webbrowser.open(self.url)
        try:
            if not self.use_tk:
                raise RuntimeError('no Tk')
            import tkinter
            self.root = tkinter.Tk()
            self.root.withdraw()
            if sys.platform == 'darwin':
                self.root.createcommand('tk::mac::Quit', self.quit)
                if self.on_reopen:
                    self.root.createcommand('tk::mac::ReopenApplication', self.on_reopen)
        except Exception:
            self.root = None
        try:
            if self.root is not None:
                def tick():
                    self._run_jobs()
                    if self.stopping.is_set():
                        self.root.quit()
                    else:
                        self.root.after(100, tick)
                self.root.after(100, tick)
                self.root.mainloop()
            else:
                while not self.stopping.wait(0.1):
                    self._run_jobs()
        except KeyboardInterrupt:
            pass
        finally:
            self.stopping.set()
            if self.server is not None:
                self.server.shutdown()
                self.server.server_close()
            if self.root is not None:
                try:
                    self.root.destroy()
                except Exception:
                    pass


APP = None                                              # the running App (main); None in tests that use Handler alone


def window_pick(webview, window, kind):
    """The window's own file or folder dialog. -> a path or None."""
    if kind == 'folder':
        r = window.create_file_dialog(webview.FileDialog.FOLDER)
    else:
        r = window.create_file_dialog(webview.FileDialog.OPEN, file_types=('Model export (*.zip)', 'All files (*.*)'))
    if isinstance(r, (list, tuple)):
        r = r[0] if r else None
    return r or None


def load_webview():
    """pywebview, or None (not installed, or no GUI backend here): then the app uses the default browser."""
    try:
        import webview
        return webview
    except Exception as e:
        app_log('no pywebview: %s' % e)
        return None


_export = None


def car_make(name):
    """The make in a car's display name: the first word after a model year ("'95 Grotti Cheetah" -> "Grotti")."""
    w = re.sub(r"^\s*'\d\d\s+", '', name or '').split()
    return w[0] if len(w) > 1 else ''


def export_code(car, picks, models=None, plate=None):
    _exporter()
    extra = models.car_slots(car) if models and isinstance(car, str) and car in models.opts else None
    borrow = None                                         # a pick of another car's part (only then: the index takes seconds)
    if extra and isinstance(picks, (list, tuple)) and any(isinstance(x, (list, tuple)) and len(x) == 2 and x[0] in extra and isinstance(x[1], str)
                                                         and re.match(r'^[0-9a-f]{8}$', x[1]) and int(x[1], 16) not in extra[x[0]] for x in picks):
        borrow = models.borrow_words(car)
    return _export.export(car, picks, extra, plate if isinstance(plate, str) and plate.strip() else None, borrow)


def _exporter():
    global _export
    if _export is None:
        sys.path.insert(0, SCRIPTS)
        import kyoworks_export
        _export = kyoworks_export
    return _export


def import_code(text, models=None):
    """A pasted share code -> {car: the models' car name or None, model, label, words, plate, rows}."""
    ex = _exporter()
    got = ex.decode_code(text)
    names = {ex.model_hash(n): n for n in (models.glb if models else ())}
    car = names.get(got['model'])
    out = dict(got, model='%08x' % got['model'], car=car)
    if car is None:
        raise ex.ExportError('car_not_in_models', got['label'] or out['model'])
    own = set().union(*models.car_slots(car).values()) if car in models.opts else set()
    rest = [w for w in got.get('words') or [] if isinstance(w, str) and re.match(r'^[0-9a-f]{8}$', w) and int(w, 16) not in own]
    out['borrow'] = models.borrow_slots(car, rest) if rest else {}   # parts from other cars: their slot on this car
    return out


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}
    library = LIBRARY

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass

    def send_bytes(self, data, ctype, code=200, etag=None):
        if etag and self.headers.get('If-None-Match') == etag:    # the browser's copy is current: model files are big
            self.send_response(304)
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            return
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        if etag:
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        self.wfile.write(data)

    def send_member(self, models, member, ctype):
        etag = '"%s-%s"' % (models.rev, re.sub(r'[^A-Za-z0-9_.-]', '_', member))
        if self.headers.get('If-None-Match') == etag:
            return self.send_bytes(b'', ctype, etag=etag)
        return self.send_bytes(models.read(member), ctype, etag=etag)

    def send_json(self, obj, code=200):
        self.send_bytes(json.dumps(obj, separators=(',', ':')).encode(), 'application/json', code)

    def do_GET(self):
        p = self.path.split('?', 1)[0]
        if p == '/api/models':
            ui = read_config().get('ui')
            return self.send_json(dict(self.library.status(), ui=ui if isinstance(ui, dict) else {}, version=VERSION))
        if p == '/api/builds':
            return self.send_json({'builds': sorted(read_builds(), key=lambda b: -int(b.get('t') or 0))})
        if p == '/api/diag':
            return self.send_json(diagnostics(self.library.status()))
        if p == '/api/tested':
            return self.send_json({'tested': tested_map()})
        if p == '/api/clipboard':                        # only an SGV2 code, never other clipboard text
            return self.send_json({'code': clipboard_code()})
        if p == '/api/ping':
            return self.send_json({'app': 'kyoworks', 'pid': os.getpid(), 'version': VERSION})
        if p == '/api/update/check':
            q = self.path.partition('?')[2]
            return self.send_json(check_update(auto='auto=1' in q, force='force=1' in q))
        if p == '/api/update/status':
            return self.send_json(update_status())
        if p.startswith('/models/'):
            models = self.library.current()
            if not models:
                return self.send_error(404, 'no models imported')
            leaf = p[len('/models/'):]
            if leaf == 'index.json':
                return self.send_bytes(json.dumps(models.index_meta()).encode(), 'application/json')
            if leaf == 'fit.json':
                fit = models.fit_table()
                if not fit:
                    return self.send_error(404, 'no fit table in game.json')
                q = dict(x.split('=', 1) for x in (self.path.split('?', 1) + [''])[1].split('&') if '=' in x)
                car = q.get('car', '')
                fac = models.rim_factory(car) if NAME.match(car) and car in models.opts else {}
                return self.send_bytes(json.dumps({'fit': fit, 'rimFactory': fac}, separators=(',', ':')).encode(), 'application/json')
            q = dict(x.split('=', 1) for x in (self.path.split('?', 1) + [''])[1].split('&') if '=' in x)
            if leaf == 'car.json':
                car = q.get('car', '')
                if not (NAME.match(car) and car in models.glb):
                    return self.send_error(404)
                models.warm_borrow()
                return self.send_bytes(models.car_data(car), 'application/json', etag='"%s-car-%s"' % (models.rev, car))
            if leaf == 'borrow.json':                      # ?car=&cat=: parts from other cars for one slot (experimental)
                car, cat = q.get('car', ''), q.get('cat', '')
                if not (NAME.match(car) and car in models.glb and re.match(r'^[0-9]{1,10}$', cat)):
                    return self.send_error(404)
                data = models.borrow_list(car, int(cat))
                return self.send_bytes(data, 'application/json', etag='"%s-b-%s-%s"' % (models.rev, car, cat)) if data else self.send_error(404)
            if leaf == 'wordnames.json':                   # ?w=hex,hex: names other cars give these words (word_names)
                ws = [x for x in urllib.parse.unquote(q.get('w', '')).split(',') if re.match(r'^[0-9a-f]{8}$', x)][:500]
                names = models.word_names()
                return self.send_json({'ready': names is not None, 'names': {w: names[int(w, 16)] for w in ws if names and names.get(int(w, 16))}})
            if leaf == 'rimzones.json':
                mesh = urllib.parse.unquote(q.get('mesh', ''))
                data = models.rim_zones(mesh) if re.match(r'^[a-z0-9_]{1,80}$', mesh) else None
                return self.send_bytes(data, 'application/json', etag='"%s-rz-%s"' % (models.rev, mesh)) if data else self.send_error(404)
            if leaf.startswith('f/'):
                base = leaf[2:]
                if PACK_FILE.match(base) and base in models.files:
                    return self.send_member(models, models.files[base], PACK_TYPES[base.rsplit('.', 1)[-1]])
                return self.send_error(404)
            m = re.match(r'^([a-z0-9]+)\.glb$', leaf)
            if m and m.group(1) in models.glb and m.group(1) not in models.bad_opts:
                return self.send_member(models, models.glb[m.group(1)], 'model/gltf-binary')
            return self.send_error(404)
        if p.startswith('/api/'):
            return self.send_error(404)
        return super().do_GET()

    def _same_origin(self):
        port = self.server.server_address[1]
        hosts = {'127.0.0.1:%d' % port, 'localhost:%d' % port}
        if self.headers.get('Host', '') not in hosts:
            return False
        origin = self.headers.get('Origin')
        if origin is not None and origin not in {'http://' + h for h in hosts}:
            return False
        return (self.headers.get('Content-Type') or '').split(';')[0].strip() == 'application/json'

    def do_POST(self):
        p = self.path.split('?', 1)[0]
        if not self._same_origin():
            return self.send_json({'error': 'forbidden'}, 403)
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n > (MAX_PHOTO if p in ('/api/photo', '/api/clip') else MAX_BODY):
                if n <= MAX_PHOTO:                               # read it first: a refused body left unread resets the
                    self.rfile.read(n)                           # connection and the page only sees "failed to fetch"
                else:
                    self.close_connection = True
                return self.send_json({'error': 'too_big'}, 413)
            body = json.loads(self.rfile.read(n) or b'{}')
            if not isinstance(body, dict):
                raise ValueError
        except ValueError:
            return self.send_json({'error': 'bad_json'}, 400)
        if p == '/api/models':
            st = self.library.set(body.get('path'))
            return self.send_json(st, 200 if st['state'] == 'ok' else 400)
        if p == '/api/pick':
            kind = body.get('kind')
            if kind not in ('zip', 'folder'):
                return self.send_json({'error': 'bad_kind'}, 400)
            if not _pick_lock.acquire(blocking=False):
                return self.send_json({'error': 'busy'}, 409)
            try:
                path = APP.pick(kind) if APP is not None else native_pick(kind)
            except Exception as e:                      # no display, no tkinter: the page offers the typed path
                return self.send_json({'error': 'no_picker', 'detail': str(e)[:200]}, 500)
            finally:
                _pick_lock.release()
            return self.send_json({'path': path} if path else {'cancelled': True})
        if p == '/api/export':
            try:
                with busy():
                    got = export_code(body.get('car'), body.get('picks') or [], self.library.current(), body.get('plate'))
                return self.send_json(got)
            except Exception as e:
                code = getattr(e, 'code', None)
                if code is None:
                    return self.send_json({'error': 'export_failed', 'detail': str(e)[:200]}, 500)
                return self.send_json({'error': code, 'detail': getattr(e, 'detail', None)}, 400)
        if p == '/api/import':
            try:
                return self.send_json(import_code(body.get('code'), self.library.current()))
            except Exception as e:
                code = getattr(e, 'code', None)
                if code is None:
                    return self.send_json({'error': 'import_failed', 'detail': str(e)[:200]}, 500)
                return self.send_json({'error': code, 'detail': getattr(e, 'detail', None)}, 400)
        if p == '/api/prefs':
            car, ui, models = body.get('car'), body.get('ui'), self.library.current()
            c = read_config()
            if car is not None:
                if not (isinstance(car, str) and NAME.match(car) and models and car in models.glb):
                    return self.send_json({'error': 'bad_car'}, 400)
                c['car'] = car
            if ui is not None:
                if not (isinstance(ui, dict) and all(isinstance(k, str) and UI_KEYS.match(k) and isinstance(v, str) and len(v) <= 8000 for k, v in ui.items())):
                    return self.send_json({'error': 'bad_ui'}, 400)
                c['ui'] = ui
            if car is None and ui is None:
                return self.send_json({'error': 'bad_prefs'}, 400)
            write_config(c)
            return self.send_json({'ok': True})
        if p == '/api/builds':
            b, err = clean_build(body, self.library.current())
            if err:
                return self.send_json({'error': err}, 400)
            with BUILDS_LOCK:
                allb = read_builds()
                if len(allb) >= MAX_BUILDS:
                    return self.send_json({'error': 'too_many_builds'}, 400)
                write_builds([b] + allb)
            return self.send_json({'ok': True, 'id': b['id']})
        if p == '/api/builds/delete':
            bid = body.get('id')
            if not (isinstance(bid, str) and BUILD_ID.match(bid)):
                return self.send_json({'error': 'bad_id'}, 400)
            with BUILDS_LOCK:
                allb = read_builds()
                write_builds([x for x in allb if x['id'] != bid])
            return self.send_json({'ok': True})
        if p == '/api/photo':
            try:
                with busy():
                    path = save_photo(body.get('car'), body.get('png'))
            except (ValueError, OSError) as e:
                app_log('photo refused: %s' % e)
                return self.send_json({'error': 'bad_photo' if isinstance(e, ValueError) else 'photo_write'}, 400)
            app_log('photo saved: %s' % os.path.basename(path))
            return self.send_json({'ok': True, 'path': path.replace(os.path.expanduser('~'), '~'), 'name': os.path.basename(path)})
        if p == '/api/clip':
            try:
                with busy():
                    path = save_clip(body.get('car'), body.get('webm'))
            except (ValueError, OSError) as e:
                app_log('clip refused: %s' % e)
                return self.send_json({'error': 'bad_clip' if isinstance(e, ValueError) else 'clip_write'}, 400)
            app_log('clip saved: %s' % os.path.basename(path))
            return self.send_json({'ok': True, 'path': path.replace(os.path.expanduser('~'), '~'), 'name': os.path.basename(path)})
        if p == '/api/reveal':
            if body.get('what') == 'tested':                 # the user's own list (made from the bundled one), to edit
                try:
                    reveal(user_tested_path(create=True))     # the default editor for .json
                except OSError:
                    reveal(data_dir())                        # none: its folder
                return self.send_json({'ok': True, 'path': user_tested_path()})
            if body.get('what') != 'photos':
                return self.send_json({'error': 'bad_reveal'}, 400)
            os.makedirs(photos_dir(), exist_ok=True)
            reveal(photos_dir())
            return self.send_json({'ok': True})
        if p == '/api/link':
            url = LINKS.get(body.get('to'))
            if not url:
                return self.send_json({'error': 'bad_link'}, 400)
            if not os.environ.get('KYOWORKS_NO_BROWSER'):
                webbrowser.open(url)
            return self.send_json({'ok': True})
        if p == '/api/log':
            msg = body.get('msg')
            n = getattr(self.server, 'page_logs', 0)
            if isinstance(msg, str) and n < 50:                          # a page in a loop does not fill the disk
                self.server.page_logs = n + 1
                app_log('page: ' + ' '.join(msg.split())[:600])
            return self.send_json({'ok': True})
        if p == '/api/sweep':                                            # dev: scripts/kyoworks_sweep.py's per-car report
            out = os.environ.get('KYOWORKS_SWEEP')
            if not out:
                return self.send_json({'error': 'off'}, 404)
            with open(out, 'a', encoding='utf-8') as f:
                f.write(json.dumps(body)[:20000] + '\n')
            return self.send_json({'ok': True})
        if p == '/api/open':
            car, q = body.get('car'), ''
            if isinstance(car, str) and NAME.match(car):
                q = '?car=' + car
            webbrowser.open('http://127.0.0.1:%d/%s' % (self.server.server_address[1], q))
            return self.send_json({'opened': True})
        if p == '/api/fallback':
            app_log('the window has no WebGL 2: the page goes to the default browser')
            if APP is not None and APP.in_window():
                APP.to_browser('?note=webgl2')
            else:
                webbrowser.open('http://127.0.0.1:%d/?note=webgl2' % self.server.server_address[1])
            return self.send_json({'browser': True})
        if p == '/api/update/settings':
            kw = {k: bool(body[k]) for k in ('auto', 'pre') if isinstance(body.get(k), bool)}
            return self.send_json(set_update_settings(**kw))
        if p == '/api/update/skip':
            v = body.get('version')
            if not (isinstance(v, str) and _updates().parse_version(v)):
                return self.send_json({'error': 'bad_version'}, 400)
            return self.send_json(set_update_settings(skip=v))
        if p == '/api/update/install':
            if body.get('busy'):                        # the page is still recording or saving
                return self.send_json({'error': 'busy'})
            return self.send_json(install_update(body.get('version')))
        if p == '/api/show':
            return self.send_json({'window': bool(APP is not None and APP.show())})
        if p == '/api/quit':
            self.send_json({'quitting': True})
            if APP is not None:
                APP.quit()
            return None
        return self.send_json({'error': 'not_found'}, 404)


def make_server(port):
    return http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=ROOT))


def window_geometry():
    """The window's last size and place (kyoworks.json 'window'), if it is sane: {'width', 'height'[, 'x', 'y']}."""
    w = read_config().get('window')
    if not isinstance(w, dict):
        return {'width': 1600, 'height': 960}
    out = {'width': 1600, 'height': 960}
    if all(isinstance(w.get(k), int) for k in ('width', 'height')) and 1100 <= w['width'] <= 10000 and 700 <= w['height'] <= 10000:
        out.update(width=w['width'], height=w['height'])
    if all(isinstance(w.get(k), int) and -4000 < w[k] < 20000 for k in ('x', 'y')):
        out.update(x=w['x'], y=w['y'])
    return out


def instance_path():
    return os.path.join(data_dir(), 'instance.json')


def running_copy():
    """{url, port, version} of a KyoWorks already running for this user (instance.json + /api/ping), or None. A copy
    from before 0.2.1 sends no version: '' here."""
    try:
        with open(instance_path(), encoding='utf-8') as f:
            port = int(json.load(f)['port'])
        with urllib.request.urlopen('http://127.0.0.1:%d/api/ping' % port, timeout=1.5) as r:
            info = json.load(r)
        if info.get('app') == 'kyoworks':
            return {'url': 'http://127.0.0.1:%d/' % port, 'port': port, 'version': str(info.get('version') or '')}
    except Exception:
        pass
    return None


QUIT_WAIT = 10.0                                        # seconds an older copy gets to stop


def quit_running(run, wait=None):
    """Ask a running copy to stop (POST /api/quit, as its QUIT button does) and wait until it no longer answers.
    True when it is gone."""
    try:
        req = urllib.request.Request(run['url'] + 'api/quit', data=b'{}', method='POST', headers={'Content-Type': 'application/json'})
        urllib.request.urlopen(req, timeout=3).close()
    except Exception:
        pass                                            # it may close the connection as it goes: check below
    end = time.monotonic() + (QUIT_WAIT if wait is None else wait)
    while time.monotonic() < end:
        try:
            urllib.request.urlopen(run['url'] + 'api/ping', timeout=0.5).close()
        except Exception:
            return True
        time.sleep(0.2)
    return False


BUILD_ID = re.compile(r'^[0-9a-f]{12}$')
SLOT_ID = re.compile(r'^[A-Za-z0-9_/.:-]{1,80}$')
WORD = re.compile(r'^[0-9a-f]{8}$')
MAX_BUILDS = 100
BUILDS_LOCK = threading.Lock()


def builds_path():
    return os.path.join(data_dir(), 'builds.json')


def read_builds():
    try:
        with open(builds_path(), encoding='utf-8') as f:
            b = json.load(f)
        return [x for x in b if isinstance(x, dict) and BUILD_ID.match(str(x.get('id', '')))] if isinstance(b, list) else []
    except (OSError, ValueError):
        return []


def write_builds(b):
    os.makedirs(data_dir(), exist_ok=True)
    tmp = builds_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(b, f)
    os.replace(tmp, builds_path())


def clean_build(body, models):
    """A build to save from the page's body, checked; -> (build, None) or (None, error)."""
    name, car, picks = body.get('name'), body.get('car'), body.get('picks')
    plate, code, thumb = body.get('plate'), body.get('code'), body.get('thumb')
    if not (isinstance(car, str) and NAME.match(car) and models and car in models.glb):
        return None, 'bad_car'
    if not (isinstance(name, str) and 0 < len(name.strip()) <= 40):
        return None, 'bad_name'
    if not (isinstance(picks, list) and len(picks) <= 800 and all(isinstance(x, list) and len(x) == 2 and isinstance(x[0], str) and SLOT_ID.match(x[0])
                                                                 and isinstance(x[1], str) and WORD.match(x[1]) for x in picks)):
        return None, 'bad_picks'
    if plate is not None and not (isinstance(plate, str) and len(plate) <= 8):
        return None, 'bad_plate'
    if code is not None and not (isinstance(code, str) and code.startswith('SGV2-') and len(code) <= 6000):
        return None, 'bad_code'
    if thumb is not None and not (isinstance(thumb, str) and thumb.startswith('data:image/jpeg;base64,') and len(thumb) <= 48000):
        return None, 'bad_thumb'
    title = next((e.get('name') for e in models.index if e['model'] == car), car)
    return {'id': os.urandom(6).hex(), 'name': ' '.join(name.split()), 'car': car, 'carName': title, 't': int(time.time()),
            'picks': picks, 'plate': plate or None, 'code': code, 'thumb': thumb}, None


def photos_dir():
    return os.environ.get('KYOWORKS_PHOTOS') or os.path.join(os.path.expanduser('~'), 'Pictures', 'KyoWorks')


def save_photo(car, png):
    """A photo mode PNG (data URL) -> its path in photos_dir(); ValueError when it is not a sane PNG."""
    import base64
    head = 'data:image/png;base64,'
    if not (isinstance(car, str) and NAME.match(car) and isinstance(png, str) and png.startswith(head)):
        raise ValueError('bad_photo')
    b = base64.b64decode(png[len(head):], validate=True)
    if b[:8] != b'\x89PNG\r\n\x1a\n' or b[12:16] != b'IHDR':
        raise ValueError('bad_photo')
    w, h = struct.unpack('>II', b[16:24])
    if not (16 <= w <= 8192 and 16 <= h <= 8192):
        raise ValueError('bad_photo')
    d = photos_dir()
    os.makedirs(d, exist_ok=True)
    stem = 'KyoWorks-%s-%s' % (car, time.strftime('%Y%m%d-%H%M%S'))
    path, i = os.path.join(d, stem + '.png'), 2
    while os.path.exists(path):
        path, i = os.path.join(d, '%s-%d.png' % (stem, i)), i + 1
    with open(path, 'wb') as f:
        f.write(b)
    return path


def save_clip(car, webm):
    """A photo mode turntable clip (WebM data URL) -> its path in photos_dir(); ValueError when it is not a WebM."""
    import base64
    head = 'data:video/webm;base64,'
    if not (isinstance(car, str) and NAME.match(car) and isinstance(webm, str) and webm.startswith(head)):
        raise ValueError('bad_clip')
    b = base64.b64decode(webm[len(head):], validate=True)
    if len(b) < 64 or b[:4] != b'\x1a\x45\xdf\xa3' or b'webm' not in b[:64]:   # EBML, doctype webm
        raise ValueError('bad_clip')
    d = photos_dir()
    os.makedirs(d, exist_ok=True)
    stem = 'KyoWorks-%s-%s' % (car, time.strftime('%Y%m%d-%H%M%S'))
    path, i = os.path.join(d, stem + '.webm'), 2
    while os.path.exists(path):
        path, i = os.path.join(d, '%s-%d.webm' % (stem, i)), i + 1
    with open(path, 'wb') as f:
        f.write(b)
    return path


TESTED_KEY = re.compile(r'^(?:[A-Za-z0-9_/.-]{1,80}:)?[0-9a-f]{8}$')


def user_tested_path(create=False):
    """The user's tested list (data folder); create: start it from the bundled list if it is not there yet."""
    path = os.path.join(data_dir(), 'kyoworks_tested.json')
    if create and not os.path.exists(path):
        os.makedirs(data_dir(), exist_ok=True)
        try:
            with open(os.path.join(BASE, 'data', 'kyoworks_tested.json'), encoding='utf-8') as f:
                text = f.read()
        except OSError:
            text = json.dumps({'format': 1, 'tested': {}}, indent=1) + '\n'
        with open(path, 'w', encoding='utf-8') as f:
            f.write(text)
    return path


def tested_map():
    """{key: {date, note}}: the options tried on an Xbox. A key is an option word ('174ff8a9', any slot) or slot id + word
    ('pack/1176932334:6b7a4ffa'). The bundled data/kyoworks_tested.json, then the user's copy in the data folder (it wins)."""
    out = {}
    for path in (os.path.join(BASE, 'data', 'kyoworks_tested.json'), user_tested_path()):
        try:
            with open(path, encoding='utf-8') as f:
                got = json.load(f).get('tested')
        except (OSError, ValueError, AttributeError):
            continue
        for k, v in (got.items() if isinstance(got, dict) else []):
            k = str(k).strip().lower()
            if not TESTED_KEY.match(k):
                continue
            v = v if isinstance(v, dict) else {}
            out[k] = {'date': str(v.get('date') or '')[:20], 'note': str(v.get('note') or '')[:200]}
    return out


SGV2_CODE = re.compile(r'^SGV2-[A-Za-z0-9_-]{16,4000}$')


def clipboard_text():
    """The clipboard's text on this PC (Windows: the Win32 clipboard; macOS: pbpaste), or None."""
    try:
        if sys.platform == 'win32':
            import ctypes
            from ctypes import wintypes
            u32, k32 = ctypes.windll.user32, ctypes.windll.kernel32
            u32.GetClipboardData.restype = wintypes.HANDLE
            k32.GlobalLock.argtypes, k32.GlobalLock.restype = [wintypes.HGLOBAL], wintypes.LPVOID
            k32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
            if not u32.IsClipboardFormatAvailable(13) or not u32.OpenClipboard(None):   # 13: CF_UNICODETEXT
                return None
            try:
                hnd = u32.GetClipboardData(13)
                ptr = k32.GlobalLock(hnd) if hnd else None
                if not ptr:
                    return None
                try:
                    return ctypes.wstring_at(ptr)[:8000]
                finally:
                    k32.GlobalUnlock(hnd)
            finally:
                u32.CloseClipboard()
        if sys.platform == 'darwin':
            import subprocess
            r = subprocess.run(['pbpaste'], capture_output=True, timeout=2)
            return r.stdout[:8000].decode('utf-8', 'replace')
    except Exception:
        return None
    return None


def clipboard_code():
    """An SGV2 share code on the clipboard, or None. Nothing else on the clipboard ever leaves this function."""
    t = clipboard_text()
    t = t.strip() if isinstance(t, str) else ''
    return t if SGV2_CODE.match(t) else None


def reveal(path):
    if os.environ.get('KYOWORKS_NO_BROWSER'):
        return
    import subprocess
    if sys.platform == 'win32':
        os.startfile(path)                              # noqa: S606 (a folder: Explorer opens it)
    elif sys.platform == 'darwin':
        subprocess.Popen(['open', path])
    else:
        subprocess.Popen(['xdg-open', path])


# UPDATES (scripts/kyoworks_update.py): GET /api/update/check (on start when auto-check is on; ? > SETTINGS CHECK FOR
# UPDATES), POST /api/update/settings | skip | install, GET /api/update/status. The settings live in kyoworks.json
# "update": auto (check on start), pre (prereleases count), skip (a version the user does not want offered). Nothing is
# installed while an export, photo or clip is being written (busy); the page also waits for its own recording and saving.
UPDATE = {'checked': 0.0, 'key': None, 'result': None, 'busy': 0, 'updater': None}
UPDATE_LOCK = threading.Lock()
_update = None


def _updates():
    global _update
    if _update is None:
        sys.path.insert(0, SCRIPTS)
        import kyoworks_update
        _update = kyoworks_update
    return _update


def update_settings():
    u = read_config().get('update')
    u = u if isinstance(u, dict) else {}
    skip = u.get('skip')
    return {'auto': u.get('auto') is not False, 'pre': u.get('pre') is not False,
            'skip': skip if isinstance(skip, str) and _updates().parse_version(skip) else None}


def set_update_settings(**kw):
    c = read_config()
    u = c.get('update') if isinstance(c.get('update'), dict) else {}
    u.update(kw)
    c['update'] = u
    write_config(c)
    with UPDATE_LOCK:
        UPDATE['checked'] = 0.0                        # prereleases on/off: ask again
    return update_settings()


def check_update(auto=False, force=False):
    """-> {current, auto, pre, skip, latest: {version, page, prerelease} | None, skipped, error?}."""
    st = update_settings()
    out = dict(st, current=VERSION, latest=None, skipped=False)
    if os.environ.get('KYOWORKS_UPDATE_API') == 'off':
        return dict(out, error='off')
    if auto and not st['auto']:
        return dict(out, error='auto_off')
    up = _updates()
    with UPDATE_LOCK:
        fresh = UPDATE['key'] == st['pre'] and time.time() - UPDATE['checked'] < 900 and not force
        rel = UPDATE['result'] if fresh else None
    if not fresh:
        try:
            rel = up.latest(VERSION, st['pre'])
        except Exception as e:                          # offline, rate limited, the repository not public
            app_log('update check failed: %s' % str(e)[:200])
            return dict(out, error='unreachable', page=LINKS['releases'])
        with UPDATE_LOCK:
            UPDATE.update(result=rel, checked=time.time(), key=st['pre'])
    if rel:
        out['latest'] = {k: rel[k] for k in ('version', 'page', 'prerelease')}
        out['skipped'] = rel['version'] == st['skip']
    return out


class busy:
    """with busy(): an export, photo or clip is being made; no update starts meanwhile."""

    def __enter__(self):
        with UPDATE_LOCK:
            UPDATE['busy'] += 1

    def __exit__(self, *a):
        with UPDATE_LOCK:
            UPDATE['busy'] -= 1


def open_page(url):
    if not os.environ.get('KYOWORKS_NO_BROWSER'):
        webbrowser.open(url)


def install_update(version):
    """Start installing the release the last check found -> {started} | {error}."""
    with UPDATE_LOCK:
        rel, n = UPDATE['result'], UPDATE['busy']
        if not rel or rel.get('version') != version:
            return {'error': 'stale'}
        if n:
            return {'error': 'busy'}
        if UPDATE['updater'] is None:
            UPDATE['updater'] = _updates().Updater(quit_fn=lambda: APP.quit() if APP is not None else None, opener=open_page, log=app_log)
        u = UPDATE['updater']
    app_log('update to %s: starting' % version)
    return {'started': u.start(rel)}


def update_status():
    u = UPDATE['updater']
    return u.status() if u else {'state': 'idle'}


def diagnostics(status):
    """What a bug report needs: versions, where the app data is, the models state, the log's last lines (the home folder as ~)."""
    home = os.path.expanduser('~')
    tidy = (lambda t: t.replace(home, '~') if isinstance(t, str) else t)
    tail = []
    try:
        with open(os.path.join(data_dir(), 'kyoworks.log'), encoding='utf-8', errors='replace') as f:
            tail = [tidy(x.rstrip('\n')) for x in collections.deque(f, 40)]
    except OSError:
        pass
    import platform
    return {'app': 'KyoWorks', 'version': VERSION, 'frozen': FROZEN, 'platform': platform.platform(), 'machine': platform.machine(),
            'python': sys.version.split()[0], 'appData': tidy(data_dir()), 'models': {'state': status.get('state'), 'cars': status.get('cars'),
            'path': tidy(status.get('path')), 'problems': [tidy(x) for x in status.get('problems') or []][:5]}, 'log': tail}


def app_log(msg):
    try:
        os.makedirs(data_dir(), exist_ok=True)
        with open(os.path.join(data_dir(), 'kyoworks.log'), 'a', encoding='utf-8') as f:
            f.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg))
    except OSError:
        pass


def show_running(url):
    """Ask the running copy to bring its window forward. -> True when it has a window."""
    try:
        req = urllib.request.Request(url + 'api/show', data=b'{}', method='POST',
                                     headers={'Content-Type': 'application/json', 'Origin': url.rstrip('/')})
        with urllib.request.urlopen(req, timeout=3) as r:
            return bool(json.load(r).get('window'))
    except Exception:
        return False


def serve(port, app_mode=False, browser=True, window=False):
    """Run the server on a worker thread and the App loop on this (main) thread until QUIT, the window closes, Cmd-Q or
    Ctrl-C. window: the page in its own window (pywebview) when it can, else the default browser."""
    global APP
    if app_mode:
        run = running_copy()
        if run and run['version'] != VERSION:           # another version (an update): stop it, then start this one
            app_log('KyoWorks %s is running at %s: asking it to quit' % (run['version'] or 'before 0.2.1', run['url']))
            if quit_running(run):
                run = None
            else:
                app_log('it did not stop: showing it instead')
        if run:                                         # one copy per user: show the running one
            url = run['url']
            app_log('already running at %s' % url)
            if browser and not (window and show_running(url)):
                webbrowser.open(url)
            print('KyoWorks: already running at %s' % url, flush=True)
            return 0
    LIBRARY.load_saved()
    st = LIBRARY.status()
    srv = make_server(port)
    port = srv.server_address[1]
    url = 'http://127.0.0.1:%d/' % port
    APP = App()
    APP.server = srv
    APP.on_reopen = lambda: webbrowser.open(url)
    threading.Thread(target=srv.serve_forever, name='kyoworks-http', daemon=True).start()
    print('KyoWorks: models %s%s' % (st['state'], (' (%d cars, %s)' % (st['cars'], st['path'])) if st['state'] == 'ok' else ''), flush=True)
    print('KyoWorks: %s' % url, flush=True)
    if app_mode:
        os.makedirs(data_dir(), exist_ok=True)
        with open(instance_path(), 'w', encoding='utf-8') as f:
            json.dump({'port': port, 'pid': os.getpid()}, f)
        wv = load_webview() if (browser and window) else None
        app_log('started at %s (models %s, %s)' % (url, st['state'], 'window' if wv else 'browser'))
        if wv is not None:
            APP.use_window(url, wv)
            APP.on_reopen = APP.show
        elif browser:
            webbrowser.open(url)
    try:
        APP.loop()
    finally:
        if app_mode:
            try:
                with open(instance_path(), encoding='utf-8') as f:
                    mine = json.load(f).get('pid') == os.getpid()
                if mine:
                    os.remove(instance_path())
            except (OSError, ValueError):
                pass
            app_log('stopped')
        APP = None
    return 0


def check():
    """Self-test of this copy (scripts or the release build) with a throwaway app-data folder: the page, the vendored
    three.js, /api/models, a share code export that reads back through vehicleshare, and tkinter (a Tk root, which
    needs the bundled Tcl/Tk). -> (ok, report)."""
    report, ok = {'frozen': FROZEN, 'platform': sys.platform, 'python': sys.version.split()[0], 'base': BASE}, True
    tmp = tempfile.mkdtemp(prefix='kyoworks_check_')
    os.environ['KYOWORKS_DATA'] = tmp
    srv = make_server(0)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def get(path):
        with urllib.request.urlopen('http://127.0.0.1:%d%s' % (port, path), timeout=10) as r:
            return r.status, r.read()

    def step(name, fn):
        nonlocal ok
        try:
            report[name] = fn()
        except Exception as e:
            ok = False
            report[name] = 'FAIL: %s: %s' % (type(e).__name__, e)

    step('page', lambda: (lambda c, b: c == 200 and b'kw_boot.js' in b)(*get('/')) or 1 / 0)
    step('three', lambda: (lambda c, b: c == 200 and len(b) > 100000)(*get('/vendor/three/build/three.module.min.js')) or 1 / 0)
    step('data', lambda: (lambda c, b: c == 200 and len(b) > 10000)(*get('/kw_data.js')) or 1 / 0)
    step('models', lambda: json.loads(get('/api/models')[1])['state'] == 'none' or 1 / 0)

    def export():
        req = urllib.request.Request('http://127.0.0.1:%d/api/export' % port, data=json.dumps({'car': 'futo', 'picks': []}).encode(),
                                     headers={'Content-Type': 'application/json', 'Origin': 'http://127.0.0.1:%d' % port}, method='POST')
        with urllib.request.urlopen(req, timeout=60) as r:
            out = json.load(r)
        import vehicleshare
        car = vehicleshare.decode(out['code'])
        assert out['code'].startswith('SGV2-') and len(car['words']) == out['words'] and out['importCheck'] == 'ok', out
        return {'code': out['code'], 'words': len(car['words'])}
    step('export', export)

    def tk():
        import tkinter
        root = tkinter.Tk()
        root.withdraw()
        v = root.tk.call('info', 'patchlevel')
        root.destroy()
        return 'Tk %s' % v
    step('tkinter', tk)

    def window():                                       # the app window's library is in this copy (it needs a desktop to open)
        import webview
        try:
            from importlib.metadata import version
            return 'pywebview %s' % version('pywebview')
        except Exception:                               # a frozen copy may not carry the package metadata
            return 'pywebview %s' % getattr(webview, '__version__', 'ok')
    step('webview', window)
    srv.shutdown()
    srv.server_close()
    report['ok'] = ok
    return ok, report


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    if '--check' in args:
        ok, report = check()
        text = json.dumps(report, indent=1)
        if '--out' in args:
            with open(args[args.index('--out') + 1], 'w', encoding='utf-8') as f:
                f.write(text)
        print(text, flush=True)
        return 0 if ok else 1
    app_mode = FROZEN or '--app' in args
    port = int(args[args.index('--port') + 1]) if '--port' in args else (0 if app_mode else 8765)
    plain = [a for a in args if not a.startswith('--')]
    if plain and '--port' not in args and plain[0].isdigit():
        port = int(plain[0])
    if app_mode and FROZEN and sys.stdout is None:  # a windowed build has no console: log there instead
        sys.stdout = sys.stderr = open(os.path.join(tempfile.gettempdir(), 'kyoworks-stdout.log'), 'a', encoding='utf-8')
    try:
        return serve(port, app_mode=app_mode, browser='--no-browser' not in args, window='--browser' not in args)
    except Exception as e:
        if app_mode:
            import traceback
            app_log('crashed: %s' % ''.join(traceback.format_exception(e)))
        raise


if __name__ == '__main__':
    sys.exit(main())
