"""SaveFlow's own part names: hash -> {name, note}, checked before the engine's catalogue (garagemods.NAME, hashnames)
wherever SaveFlow shows a part: the Garage mod editor, its Extra parts and PROBE.

Two files, in this format ({"<8 hex digits>": {"name": "...", "note": "...", "tested": true}}; "tested" is optional
(tested in game); a plain string is a name with no note; keys starting with "_" are comments):
  - data/saveflow_names.json in the repo (bundled into the engine as data/saveflow_names.json): the list that ships;
  - saveflow_names.json in the data folder (the desktop app's %LOCALAPPDATA%\\SaveFlow; for a run from the checkout,
    that data folder is the repo's data/, so it is the same file): your own entries, which win over the shipped ones.
To add one: the Extra parts "name a code" box (POST /api/part-names, writes your file), scripts/add_part_name.py
(writes the repo file, for a commit), or edit either file by hand. Each file is read again when it changes, so a new
name shows on the page's next read, with no restart or rebuild. A bad entry is left out (and logged once), never fatal."""
import json
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path

FILE = 'saveflow_names.json'
SHIPPED = Path(getattr(sys, '_MEIPASS', None) or Path(__file__).resolve().parent.parent) / 'data' / FILE
MAX_NAME, MAX_NOTE = 80, 500
HEX = re.compile(r'[0-9a-f]{8}')

_lock = threading.Lock()
_cache = {}                                   # path -> ((mtime_ns, size), entries)
_warned = set()
user_file = None                              # set by app: a callable giving DATA / FILE; None: the shipped list only
log = lambda text: None                       # noqa: E731  (app.log once app sets it)


def key(h):
    """A part hash as the file writes it (8 lowercase hex digits), from an int or text like "0x174FF8A9"; None if it
    isn't one (or is 00000000)."""
    if isinstance(h, bool):
        return None
    if isinstance(h, int):
        return '%08x' % (h & 0xffffffff) if h & 0xffffffff else None
    if isinstance(h, str):
        t = h.strip().lower()
        t = t[2:] if t.startswith('0x') else t
        return t if HEX.fullmatch(t) and t != '00000000' else None
    return None


def clean(name, note=''):
    """(name, note) tidied, or ValueError: a name of 1 to 80 characters on one line, a note of at most 500."""
    if not isinstance(name, str) or not isinstance(note if note is not None else '', str):
        raise ValueError('name and note must be text')
    name, note = ' '.join(name.split()), ' '.join((note or '').split())
    if not name or len(name) > MAX_NAME:
        raise ValueError('a name of 1 to %d characters' % MAX_NAME)
    if len(note) > MAX_NOTE:
        raise ValueError('a note of at most %d characters' % MAX_NOTE)
    return name, note


def parse(raw, where=''):
    """The entries of one file's JSON: {hex: {name, note}}; bad entries left out (logged once each)."""
    out = {}
    if not isinstance(raw, dict):
        _warn(where, 'not a JSON object')
        return out
    for k, v in raw.items():
        if isinstance(k, str) and k.startswith('_'):
            continue
        h = key(k)
        try:
            if h is None:
                raise ValueError('not 8 hex digits')
            if isinstance(v, str):
                v = {'name': v}
            if not isinstance(v, dict):
                raise ValueError('not a name or {name, note}')
            name, note = clean(v.get('name'), v.get('note') or '')
            if not isinstance(v.get('tested', False), bool):
                raise ValueError('"tested" is true or false')
        except ValueError as e:
            _warn(where, '%r left out: %s' % (k, e))
            continue
        out[h] = {'name': name, 'note': note}
        if v.get('tested'):
            out[h]['tested'] = True
    return out


def _warn(where, text):
    if (where, text) not in _warned:
        _warned.add((where, text))
        log('Part names (%s): %s' % (where or FILE, text))


def _read(path):
    """One file's entries, read again only when its time or size changed; {} when it is missing or unreadable."""
    if path is None:
        return {}
    path = Path(path)
    try:
        st = path.stat()
    except OSError:
        _cache.pop(path, None)
        return {}
    sig = (st.st_mtime_ns, st.st_size)
    hit = _cache.get(path)
    if hit and hit[0] == sig:
        return hit[1]
    try:
        entries = parse(json.loads(path.read_text('utf-8-sig')), str(path.name))
    except (OSError, ValueError) as e:
        _warn(str(path.name), 'not read (%s)' % (e.__class__.__name__,))
        entries = {}
    _cache[path] = (sig, entries)
    return entries


def _user():
    p = user_file() if callable(user_file) else user_file
    return Path(p) if p else None


RECHECK = 1.0                                 # seconds between looks at the files (PROBE names thousands of values)
_merged = [None, None, {}]                    # [when looked, (shipped path, your path), entries]


def _entries():
    """The merged entries (shared: don't change them), the files looked at again at most every RECHECK seconds."""
    mine = _user()
    paths = (SHIPPED, mine if mine and mine != SHIPPED else None)
    now = time.monotonic()
    with _lock:
        if _merged[1] == paths and _merged[0] is not None and now - _merged[0] < RECHECK:
            return _merged[2]
        shipped, yours = _read(paths[0]), _read(paths[1])
        out = {h: dict(e, source='shipped') for h, e in shipped.items()}
        out.update({h: dict(e, source='yours') for h, e in yours.items()})
        _merged[:] = [now, paths, out]
        return out


def entries():
    """Every SaveFlow name: {hex: {name, note, source: 'shipped' | 'yours'}}, your file over the shipped one."""
    return {h: dict(e) for h, e in _entries().items()}


def name(h):
    """SaveFlow's name of a part hash (int or hex text), or None."""
    k = key(h)
    e = _entries().get(k) if k else None
    return e['name'] if e else None


_WORD = re.compile(r'[a-z][a-z0-9_]{2,79}')


def internal(h, note):
    """The game's internal name of a part, when its note names one whose joaat is the part's own code (as the shipped
    notes do: "joaat(comet7_bumf_canards_histr_18) = this code", "Internal name light_tint_rear_black_50"), else None.
    Only a name that hashes to the code counts, so a note naming some other part is never taken for this one."""
    k = key(h)
    if not k or not note:
        return None
    want = int(k, 16)
    for w in _WORD.findall(note):
        if '_' in w and _joaat(w) == want:
            return w
    return None


def _joaat(s):
    h = 0
    for c in s.encode():
        h = (h + c) & 0xffffffff
        h = (h + (h << 10)) & 0xffffffff
        h ^= h >> 6
    h = (h + (h << 3)) & 0xffffffff
    h ^= h >> 11
    return (h + (h << 15)) & 0xffffffff


def kind(name, models=None):
    """(kind, model name or None) of a part by its internal name, for the Extra parts panel:
      garment     a look or clothing kit (garment_...): not a car part;
      tint_rear   a taillight tint (light_tint_rear_...): the panel's one taillight dropdown;
      tint_front  a headlight tint (light_tint_front_...): a shop slot (light_tint_front), left to the mod editor;
      model       a part of one model (<model>_..., the model's game name being a key of `models`): that model only;
      part        anything else, or no internal name known."""
    if not name:
        return 'part', None
    if name.startswith('garment_'):
        return 'garment', None
    if name.startswith('light_tint_rear_'):
        return 'tint_rear', None
    if name.startswith('light_tint_front_'):
        return 'tint_front', None
    bits = name.split('_')
    for n in range(1, len(bits)):
        m = '_'.join(bits[:n])
        if models and m in models:
            return 'model', m
    return 'part', None


def public(models=None):
    """What the page reads (GET /api/part-names): the entries, and where your own file is. Each entry also says what
    the Extra parts panel does with it: internal (the game's name, from a note, joaat-checked; your entry without one
    keeps the shipped entry's), kind and, for a part of one model, model (its game name) and modelHash (8 hex, as the
    page names models). `models`: {model game name: model hash} (garage.MODELS); without it no part is model-only."""
    shipped = _read(SHIPPED)
    out = entries()
    for h, e in out.items():
        base = shipped.get(h) or {}
        e['internal'] = internal(h, e.get('note')) or internal(h, base.get('note'))
        if base.get('tested') and 'tested' not in e:
            e['tested'] = True
        e['kind'], m = kind(e['internal'], models)
        if m:
            e['model'], e['modelHash'] = m, '%08x' % (models[m] & 0xffffffff)
    return {'names': out, 'file': str(_user() or SHIPPED), 'shipped': str(SHIPPED)}


def put(h, new_name, note='', path=None):
    """Add or replace an entry in `path` (default: your file); an empty name takes your entry out (a shipped entry
    stays: it can be renamed, not removed, from here). Written whole and atomically, sorted, so the file stays easy to
    read and diff. Returns the entry written, or None when one was taken out. ValueError for a bad hash or text."""
    path = Path(path or _user() or SHIPPED)
    k = key(h)
    if k is None:
        raise ValueError('a part code is 8 hex digits, e.g. 174ff8a9')
    drop = isinstance(new_name, str) and not new_name.strip()
    entry = None if drop else dict(zip(('name', 'note'), clean(new_name, note)))
    with _lock:
        try:
            raw = json.loads(path.read_text('utf-8-sig')) if path.is_file() else {}
        except ValueError:
            raise ValueError('%s is not valid JSON: fix it by hand first' % path.name) from None
        if not isinstance(raw, dict):
            raise ValueError('%s is not a JSON object: fix it by hand first' % path.name)
        comments = {k_: v for k_, v in raw.items() if isinstance(k_, str) and k_.startswith('_')}
        body = {key(k_) or k_: v for k_, v in raw.items() if k_ not in comments}
        if entry is None:
            body.pop(k, None)
        else:
            body[k] = {'name': entry['name'], 'note': entry['note']} if entry['note'] else {'name': entry['name']}
        text = json.dumps(dict(comments, **dict(sorted(body.items()))), indent=2, ensure_ascii=False) + '\n'
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix='.' + path.name + '.', suffix='.tmp', dir=path.parent)
        try:
            with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        _cache.pop(path, None)
        _merged[0] = None                     # shown at once, not after RECHECK
    return entry
