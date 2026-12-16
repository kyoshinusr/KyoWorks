"""KyoWorks build -> Save Garage SGV2 vehicle share code (engine/vehicleshare.py, encode2). No save is read or written.

A KyoWorks build is a car model (the model export's game name, e.g. "futo") and one pick per slot: {slot id: part word},
the slot ids of kyoworks/kw_data.js ("<family>/<kind>", or "names/<kind>" for the light tints). The car starts from the
words Save Garage itself knows for the model (vehicleshare.bases: its garagestock build, else its donor record, without
tracker words or the non-spawnable marker), and each pick works as a family pick does (engine/families.py): the picked
word goes on, every other word of the same slot comes off. Name and preset stay the game's defaults (no app name, no
configuration preset) and the car has no child rows. The plate is the text the player wrote in the CAR panel, laid out by
Save Garage's rules (garage.plate_bytes; it replaces any plate_text word), or else the game's "no plate" placeholder: the
stock records hold no plate text, and the game gives the car its own registered plate when it comes out. The code is what vehicleshare.encode
writes; vehicleshare.catalogue_check says whether Save Garage's Import would take it (reported, never hidden).

    python -I scripts/kyoworks_export.py futo [slot=word ...]     prints the code and the import check

decode_code reads a code back (vehicleshare.decode, SGV2 or SGV1): the model hash and every word, for KyoWorks' Import code.

UNTESTED in the game: no code from here has been imported into a save and loaded.
"""
import json
import os
import re
import struct
import sys
import threading

ROOT = getattr(sys, '_MEIPASS', None) or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo, or the release build
ENGINE = os.path.join(ROOT, 'engine')
DATA_JS = os.path.join(ROOT, 'kyoworks', 'kw_data.js')
FAMILIES = os.path.join(ROOT, 'data', 'families')
MODEL_NAME = re.compile(r'^[a-z0-9_]{1,40}$')
SLOT_ID = re.compile(r'^[a-z_]{1,40}/[A-Za-z0-9_]{1,40}$')
WORD = re.compile(r'^[0-9a-f]{8}$')
PACK_SLOT = re.compile(r'^pack/[0-9]{1,10}$')
MAX_PICKS = 400
PLATE_NONE = 'BOB  RU\x00'                 # the game's "no plate" placeholder (vehicleshare.PLACEHOLDERS)

_lock = threading.Lock()
_slots = {'sig': None, 'map': None}


class ExportError(Exception):
    def __init__(self, code, detail=None):
        super().__init__(code)
        self.code, self.detail = code, detail


def _engine():
    if ENGINE not in sys.path:
        sys.path.insert(0, ENGINE)
    import featurelib as fl
    import garage as g
    import vehicleshare as vs
    return fl, g, vs


def _read_data_js():
    with open(DATA_JS, encoding='utf-8') as f:
        text = f.read()
    a, b = text.index('{'), text.rindex('}')
    return json.loads(text[a:b + 1])


def slot_words():
    """{slot id: frozenset of part words (int)}: every option of a kw_data.js slot, plus a family kind's 'also' words."""
    paths = [DATA_JS] + sorted(os.path.join(FAMILIES, f) for f in os.listdir(FAMILIES) if f.endswith('.json'))
    sig = tuple((p, os.path.getmtime(p)) for p in paths)
    with _lock:
        if _slots['sig'] == sig:
            return _slots['map']
        out = {}
        for part in _read_data_js()['parts'].values():
            for s in part['slots']:
                out.setdefault(s['id'], set()).update(int(o['w'], 16) for o in s['options'] if WORD.match(o['w']))
        for p in paths[1:]:
            try:
                with open(p, encoding='utf-8') as f:
                    fam = json.load(f)
            except (OSError, ValueError):
                continue
            for k in fam.get('kinds', []) if isinstance(fam, dict) else []:
                sid = '%s/%s' % (fam.get('id'), k.get('kind'))
                if sid in out:
                    out[sid].update(int(w, 16) for w in k.get('also') or [] if isinstance(w, str) and WORD.match(w))
        m = {k: frozenset(v) for k, v in out.items()}
        _slots.update(sig=sig, map=m)
        return m


def model_hash(name):
    _, g, _ = _engine()
    return g.J(name) & 0xffffffff


def stock_words(mh):
    """The garagestock build's words as the save holds them (parts_hex is the record's bytes: little-endian words)."""
    _engine()
    import garagestock as gs
    d = gs.STOCK.get(mh)
    if d is None or '|' in d['parts_hex']:
        return ()
    b = bytes.fromhex(d['parts_hex'])
    return struct.unpack('<%dI' % (len(b) // 4), b)


def start_words(mh):
    """The model's own words as Save Garage knows them: its stock build, else its donor record (vehicleshare.bases)."""
    _, g, vs = _engine()
    got = {kind: ws for kind, _key, ws in vs.bases(mh) if kind in (vs.BASE_STOCK, vs.BASE_DONOR)}
    if got.get(vs.BASE_STOCK):   # vehicleshare.bases reads the stock parts_hex big-endian; the record's words are little-endian
        got[vs.BASE_STOCK] = stock_words(mh)            # (garage._build_words), as the game and the model export write them
    ws = got.get(vs.BASE_STOCK) or got.get(vs.BASE_DONOR)
    if not ws:
        raise ExportError('no_base', 'Save Garage has no stock build or donor record for this model')
    return [w for w in dict.fromkeys(ws) if w not in g.TRACKER_WORDS and w != vs.MARKER]


def build_car(model, picks, extra=None, plate=None, borrow=None):
    """model: the export's game name; picks: {slot id: 8-hex word} (or [[slot id, word], ...] in order) -> a car dict
    as vehicleshare reads it (check_car normalised). borrow: {'pack/<id>': other cars' words} that a pack slot also takes
    (parts from other cars, experimental): such a pick goes on like any other, and the slot's own words come off."""
    fl, g, vs = _engine()
    if not isinstance(model, str) or not MODEL_NAME.match(model):
        raise ExportError('bad_model')
    mh = model_hash(model)
    if mh not in g.MODELS:
        raise ExportError('unknown_model', model)
    items = list(picks.items()) if isinstance(picks, dict) else list(picks or [])
    if len(items) > MAX_PICKS:
        raise ExportError('too_many_picks')
    slots = slot_words()
    if extra:                                    # the car's own categories from the model export ('pack/<category id>')
        slots = dict(slots, **{k: v for k, v in extra.items() if PACK_SLOT.match(k)})
    words = start_words(mh)
    for item in items:
        if not (isinstance(item, (list, tuple)) and len(item) == 2):
            raise ExportError('bad_pick')
        sid, w = item
        if not isinstance(sid, str) or not (SLOT_ID.match(sid) or PACK_SLOT.match(sid)) or sid not in slots:
            raise ExportError('unknown_slot', str(sid)[:60])
        if not isinstance(w, str) or not WORD.match(w.lower()):
            raise ExportError('bad_word', str(w)[:20])
        word, kind = int(w, 16), slots[sid]
        if word not in kind and not (borrow and PACK_SLOT.match(sid) and word in borrow.get(sid, ())):
            raise ExportError('not_in_slot', '%s %s' % (sid, w))
        at = next((i for i, x in enumerate(words) if x in kind), None)
        words = [x for x in words if x not in kind or x == word]
        if word not in words:
            words.insert(len(words) if at is None else min(at, len(words)), word)
    plate8 = PLATE_NONE
    if plate:                                     # a plate the player wrote: Save Garage's rules and layout (garage.plate_bytes)
        try:
            plate8 = g.plate_bytes(str(plate).upper()).decode('ascii')
        except fl.FeatureError as e:
            raise ExportError(str(e.args[0]) if e.args else 'bad_plate', str(plate)[:12])
        import garageplates as gpl
        words = [x for x in words if x not in gpl.PLATE_TEXT_WORDS]   # a written plate replaces the plate_text word (garage.py)
    car = {'model': '%08x' % mh, 'preset': '00000000', 'name': ['00000000', '00000000'], 'plate': plate8,
           'words': ['%08x' % x for x in words], 'rows': []}
    try:
        return vs.check_car(car)
    except fl.FeatureError as e:
        raise ExportError(str(e.args[0]) if e.args else 'share_bad_code', getattr(e, 'detail', None))


def export(model, picks, extra=None, plate=None, borrow=None):
    """-> {code, model, label, words, picks, plate, importCheck: 'ok' or {code, detail}}. extra: {'pack/<id>': words} of
    the car. plate: the text the player wrote (Save Garage's plate rules), or None for the game's own plate. borrow: other
    cars' words a pack slot also takes (build_car)."""
    fl, g, vs = _engine()
    car = build_car(model, picks, extra, plate, borrow)
    try:
        code = vs.encode(car)
    except fl.FeatureError as e:
        raise ExportError(str(e.args[0]) if e.args else 'share_bad_code', getattr(e, 'detail', None))
    try:
        vs.catalogue_check(car)
        check = 'ok'
    except fl.FeatureError as e:
        check = {'code': str(e.args[0]) if e.args else 'refused', 'detail': getattr(e, 'detail', None)}
    mh = int(car['model'], 16)
    return {'code': code, 'model': model, 'label': g.model_label(mh), 'words': len(car['words']),
            'picks': len(picks), 'importCheck': check, 'tested': False,
            'plate': None if car['plate'] == PLATE_NONE else car['plate'].rstrip()}


MAX_CODE_TEXT = 20000
_names = {'sig': None, 'map': None}


def word_names():
    """{8-hex word: 'Family label: option label'} from data/families (Save Garage's own names), read once."""
    paths = sorted(os.path.join(FAMILIES, f) for f in os.listdir(FAMILIES) if f.endswith('.json'))
    sig = tuple((p, os.path.getmtime(p)) for p in paths)
    with _lock:
        if _names['sig'] == sig:
            return _names['map']
        out = {}
        for p in paths:
            try:
                with open(p, encoding='utf-8') as f:
                    fam = json.load(f)
            except (OSError, ValueError):
                continue
            for k in fam.get('kinds', []) if isinstance(fam, dict) else []:
                kl = str(k.get('label') or k.get('kind') or '')
                for o in k.get('options') or []:
                    if isinstance(o, dict) and isinstance(o.get('w'), str) and WORD.match(o['w']):
                        out.setdefault(o['w'], ('%s: %s' % (kl, o.get('label') or '')).strip(': ')[:120])
                for w in k.get('also') or []:
                    if isinstance(w, str) and WORD.match(w):
                        out.setdefault(w, kl[:120])
        _names.update(sig=sig, map=out)
        return out


def decode_code(text):
    """A pasted share code -> {model: model hash (int), label, words: [8-hex], plate, rows}. Raises ExportError."""
    fl, g, vs = _engine()
    if not isinstance(text, str) or not text.strip():
        raise ExportError('share_empty')
    if len(text) > MAX_CODE_TEXT:
        raise ExportError('share_too_long')
    try:
        car = vs.decode(text)
    except fl.FeatureError as e:
        raise ExportError(str(e.args[0]) if e.args else 'share_bad_code', getattr(e, 'detail', None))
    except Exception as e:                       # a malformed body the decoder did not name
        raise ExportError('share_bad_code', type(e).__name__)
    mh = int(car['model'], 16)
    names = dict(word_names())
    try:                                          # the plate's text item (garageplates: every plate_text item of the game)
        import garageplates as gpl
        names.update({w: 'Plate text item' for w in car['words'] if w not in names and int(w, 16) in gpl.PLATE_TEXT_WORDS})
    except (ImportError, ValueError):
        pass
    return {'model': mh, 'label': g.model_label(mh) if mh in g.MODELS else None, 'words': list(car['words']),
            'names': {w: names[w] for w in car['words'] if w in names},
            'plate': car.get('plate'), 'rows': len(car.get('rows') or [])}


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    picks = [a.split('=', 1) for a in argv[1:]]
    try:
        out = export(argv[0], picks)
    except ExportError as e:
        print('refused: %s%s' % (e.code, ' (%s)' % e.detail if e.detail else ''))
        return 1
    print(json.dumps(out, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
