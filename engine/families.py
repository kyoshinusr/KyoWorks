# SaveFlow fork addition (GPL-3.0, as Save Garage).
"""Data-driven Garage part families, read again when their files change (no restart, no rebuild).

A family is one JSON file: a section of the Garage car panel (Handling, Wear, Fitment, Plates, Materials, ...). The page
draws every family the same way, so a new family or a new option is a data edit only:

  data/families/<id>.json           the shipped files (bundled into the engine as data/families)
  <DATA>/families/<id>.json         your own files (the desktop app's %LOCALAPPDATA%\\SaveFlow\\families): a file
                                    with a shipped family's id is merged over it, any other id is a new family

FORMAT "saveflow-family/1":
  {format, id, label, order (number, smaller first; default 100), note (text under the section),
   show ("always" | "has": a kind is shown only when the car has or has queued one of its words; default "always"),
   kinds: [{kind, label, show?, only?, options: [{w, label, models?: [game names], internal?, tested?: text|true,
            note?}], also?: [words]}],
   presets: [{id, label, words, replace?: true, tested?: text}],
   remove?: [words]  (your file only: options to leave out)}
w is a car part word (8 hex digits). A pick in a kind puts its word on and every other word of that kind out (the
engine's Extra parts part swap, garage.mmSwaps: forced, no shop row). A preset puts its words on; with replace, every
other word of their kinds out, else nothing else is touched (as the Drift kit was tested).
only "models" (a kind of one model's own parts, e.g. hidden liveries): the page lists only the options whose models
include the open car's model (each option's models are sent as their joaat hashes too, "mh"), and leaves the kind out
when none does and the car has none of its words. Without it, models only labels an option.

Merging your file over a shipped one: label, order, note and show when given; kinds by kind (options by w: yours win,
new ones added; also: both); presets by id; remove last. A word may belong to one kind of one family only: a later
family (by order, then id) that lists a word again loses it (logged once). A bad file or entry is left out and logged,
never fatal: the page shows the rest."""
import json
import re
import sys
import threading
import time
from pathlib import Path

FORMAT = 'saveflow-family/1'
M32 = 0xffffffff
DIR = 'families'
SHIPPED = Path(getattr(sys, '_MEIPASS', None) or Path(__file__).resolve().parent.parent) / 'data' / DIR
RECHECK = 1.0                                   # seconds between looks at the folders
HEX = re.compile(r'[0-9a-f]{8}')
ID = re.compile(r'[a-z][a-z0-9_]{0,39}')
KIND = re.compile(r'[A-Za-z][A-Za-z0-9_]{0,39}')      # kinds may be camelCase (handling: suspFront)

user_dir = None                                 # set by app: a callable giving DATA / DIR; None: shipped files only
log = lambda text: None                         # noqa: E731  (app.log once app sets it)

_lock = threading.Lock()
_state = {'when': None, 'sig': None, 'out': None}
_warned = set()


def _warn(where, text):
    if (where, text) not in _warned:
        _warned.add((where, text))
        log('Families (%s): %s' % (where, text))


def _joaat(s):
    """RAGE's joaat of a model name (lower case): the model hash the page knows a car by."""
    h = 0
    for c in s.lower().encode('utf-8'):
        h = (h + c) & M32
        h = (h + (h << 10)) & M32
        h ^= h >> 6
    h = (h + (h << 3)) & M32
    h ^= h >> 11
    return (h + (h << 15)) & M32


def _word(x):
    if not isinstance(x, str) or not HEX.fullmatch(x.lower()) or x == '00000000':
        raise ValueError('%r is not a part word (8 hex digits)' % (x,))
    return x.lower()


def _text(x, what, n=600, empty=False):
    if x is None and empty:
        return ''
    if not isinstance(x, str) or (not x.strip() and not empty) or len(x) > n:
        raise ValueError('%s: text of 1 to %d characters' % (what, n))
    return ' '.join(x.split())


def _option(o, where):
    if not isinstance(o, dict):
        raise ValueError('an option is {w, label}')
    out = {'w': _word(o.get('w')), 'label': _text(o.get('label'), 'label', 120)}
    if o.get('models') is not None:
        if not isinstance(o['models'], list) or not all(isinstance(m, str) for m in o['models']):
            raise ValueError('models: a list of model names')
        out['models'] = o['models'][:400]
        out['mh'] = ['%08x' % _joaat(m) for m in out['models']]
    for k in ('internal', 'note'):
        if o.get(k):
            out[k] = _text(o[k], k)
    if o.get('tested'):
        out['tested'] = o['tested'] if isinstance(o['tested'], str) else True
    return out


def _kind(k, where):
    if not isinstance(k, dict) or not isinstance(k.get('kind'), str) or not KIND.fullmatch(k['kind']):
        raise ValueError('a kind needs "kind" (letters, 0-9, _)')
    out = {'kind': k['kind'], 'label': _text(k.get('label'), 'label', 80), 'options': [], 'also': []}
    if k.get('show') in ('always', 'has'):
        out['show'] = k['show']
    if k.get('only') == 'models':
        out['only'] = 'models'
    for o in k.get('options') or []:
        try:
            out['options'].append(_option(o, where))
        except ValueError as e:
            _warn(where, '%s: option left out: %s' % (k['kind'], e))
    for w in k.get('also') or []:
        try:
            out['also'].append(_word(w))
        except ValueError as e:
            _warn(where, '%s: also word left out: %s' % (k['kind'], e))
    return out


def _preset(p, where):
    if not isinstance(p, dict) or not isinstance(p.get('id'), str) or not ID.fullmatch(p['id']):
        raise ValueError('a preset needs "id" (a-z, 0-9, _)')
    words = [_word(w) for w in p.get('words') or []]
    if not words:
        raise ValueError('a preset needs words')
    out = {'id': p['id'], 'label': _text(p.get('label'), 'label', 80), 'words': words}
    if p.get('replace'):
        out['replace'] = True
    if p.get('tested'):
        out['tested'] = _text(p['tested'], 'tested') if isinstance(p['tested'], str) else 'tested'
    return out


def parse(raw, where='', partial=False):
    """One file's family, checked; ValueError when the file itself is unusable (bad entries are only left out).
    partial: your file, which may give only what it changes."""
    if not isinstance(raw, dict) or raw.get('format') != FORMAT:
        raise ValueError('not a %s file' % FORMAT)
    if not isinstance(raw.get('id'), str) or not ID.fullmatch(raw['id']):
        raise ValueError('"id" missing or not a-z, 0-9, _')
    out = {'format': FORMAT, 'id': raw['id']}
    for k, n in (('label', 80), ('note', 1200)):
        if raw.get(k) is not None:
            out[k] = _text(raw[k], k, n, empty=(k == 'note'))
    if not partial and 'label' not in out:
        raise ValueError('"label" missing')
    if raw.get('order') is not None:
        if not isinstance(raw['order'], (int, float)) or isinstance(raw['order'], bool):
            raise ValueError('"order" is a number')
        out['order'] = raw['order']
    if raw.get('show') in ('always', 'has'):
        out['show'] = raw['show']
    for key, fn in (('kinds', _kind), ('presets', _preset)):
        out[key] = []
        for x in raw.get(key) or []:
            try:
                out[key].append(fn(x, where))
            except ValueError as e:
                _warn(where, '%s entry left out: %s' % (key, e))
    out['remove'] = []
    for w in raw.get('remove') or []:
        try:
            out['remove'].append(_word(w))
        except ValueError as e:
            _warn(where, 'remove: %s' % e)
    return out


def merge(base, mine):
    """Your family (parse(partial=True)) over a shipped one."""
    out = dict(base, kinds=[dict(k, options=list(k['options']), also=list(k['also'])) for k in base['kinds']],
               presets=list(base['presets']))
    for k in ('label', 'order', 'note', 'show'):
        if k in mine:
            out[k] = mine[k]
    kinds = {k['kind']: k for k in out['kinds']}
    for k in mine['kinds']:
        have = kinds.get(k['kind'])
        if have is None:
            out['kinds'].append(k)
            kinds[k['kind']] = k
            continue
        by = {o['w']: i for i, o in enumerate(have['options'])}
        for o in k['options']:
            if o['w'] in by:
                have['options'][by[o['w']]] = o
            else:
                have['options'].append(o)
        have['also'] += [w for w in k['also'] if w not in have['also']]
        for key in ('show', 'only'):
            if key in k:
                have[key] = k[key]
    pre = {p['id']: i for i, p in enumerate(out['presets'])}
    for p in mine['presets']:
        if p['id'] in pre:
            out['presets'][pre[p['id']]] = p
        else:
            out['presets'].append(p)
    gone = set(mine.get('remove') or ())
    for k in out['kinds']:
        k['options'] = [o for o in k['options'] if o['w'] not in gone]
        k['also'] = [w for w in k['also'] if w not in gone]
    return out


def _files(d):
    if d is None:
        return []
    try:
        return sorted(p for p in Path(d).glob('*.json') if p.is_file())
    except OSError:
        return []


def _sig(paths):
    out = []
    for p in paths:
        try:
            st = p.stat()
            out.append((str(p), st.st_mtime_ns, st.st_size))
        except OSError:
            pass
    return tuple(out)


def _user():
    d = user_dir() if callable(user_dir) else user_dir
    d = Path(d) if d else None
    return d if d and d.resolve() != SHIPPED.resolve() else None


def _read(p, partial):
    try:
        return parse(json.loads(p.read_text('utf-8-sig')), p.name, partial)
    except (OSError, ValueError) as e:
        _warn(p.name, 'file left out: %s' % (e,))
        return None


def _build(shipped, mine):
    fams = {}
    for p in shipped:
        f = _read(p, False)
        if f:
            fams[f['id']] = f
    for p in mine:
        f = _read(p, True)
        if not f:
            continue
        if f['id'] in fams:
            fams[f['id']] = merge(fams[f['id']], f)
        elif 'label' in f:
            fams[f['id']] = f
        else:
            _warn(p.name, 'a new family needs "label"')
    out, seen = [], {}
    for f in sorted(fams.values(), key=lambda f: (f.get('order', 100), f['id'])):
        f.pop('remove', None)
        f.setdefault('order', 100)
        f.setdefault('note', '')
        f.setdefault('show', 'always')
        for k in f['kinds']:
            keep = []
            for o in k['options']:
                if o['w'] in seen and seen[o['w']] != (f['id'], k['kind']):
                    _warn(f['id'], '%s is already in %s/%s: left out of %s' % ((o['w'],) + seen[o['w']] + (k['kind'],)))
                    continue
                seen[o['w']] = (f['id'], k['kind'])
                keep.append(o)
            k['options'] = keep
            k['also'] = [w for w in k['also'] if seen.setdefault(w, (f['id'], k['kind'])) == (f['id'], k['kind'])]
        out.append(f)
    return out


def families():
    """Every family, merged and ordered (shared: don't change it); the folders looked at again at most every RECHECK
    seconds and the files read again only when one changed, was added or was taken away."""
    now = time.monotonic()
    with _lock:
        if _state['when'] is not None and now - _state['when'] < RECHECK:
            return _state['out']
        mine = _user()
        shipped, yours = _files(SHIPPED), _files(mine)
        sig = (_sig(shipped), _sig(yours))
        if sig != _state['sig']:
            _state['out'] = _build(shipped, yours)
            _state['sig'] = sig
        _state['when'] = now
        return _state['out']


def get(fid):
    """One family by id, or None."""
    return next((f for f in families() if f['id'] == fid), None)


def reload():
    """Look at the files again on the next read (after a write from here, or in tests)."""
    with _lock:
        _state['when'] = None


def public():
    """What the page reads (GET /api/garage/families)."""
    mine = _user()
    return {'format': FORMAT, 'families': families(), 'shipped': str(SHIPPED), 'yours': str(mine) if mine else None}
