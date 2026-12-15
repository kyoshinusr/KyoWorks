"""KyoWorks EXPORT CODE (scripts/kyoworks_export.py): a build becomes a Save Garage SGV2 vehicle share code that reads back
through engine/vehicleshare.py's own decoder as exactly the car that was encoded. No save is involved."""
import json
import os
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "engine"))
import vehicleshare as vs  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import kyoworks_export as kx  # noqa: E402


def kw_slots():
    text = (ROOT / 'kyoworks' / 'kw_data.js').read_text(encoding='utf-8')
    data = json.loads(text[text.index('{'):text.rindex('}') + 1])
    out = {}
    for part in data['parts'].values():
        for s in part['slots']:
            out.setdefault(s['id'], s)
    return out


def roundtrip(test, model, picks):
    car = kx.build_car(model, picks)
    out = kx.export(model, picks)
    test.assertTrue(out['code'].startswith('SGV2-'), out['code'])
    test.assertEqual(vs.decode(out['code']), car)
    test.assertEqual(vs.decode(out['code']), vs.check_car(car))
    return car, out


class KyoWorksExport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.slots = kw_slots()

    def opt(self, sid, i=0):
        return self.slots[sid]['options'][i]['w']

    def test_stock_car_roundtrips(self):
        car, out = roundtrip(self, 'futo', {})
        self.assertEqual(car['words'], ['%08x' % w for w in kx.start_words(int(car['model'], 16))])
        self.assertEqual((car['preset'], car['name'], car['plate'], car['rows']), ('00000000', ['00000000', '00000000'], kx.PLATE_NONE, []))
        self.assertEqual(out['importCheck'], 'ok')
        self.assertIs(out['tested'], False)

    def test_picks_replace_their_slot_and_roundtrip(self):
        picks = {'paint_layers/paint1_colour': self.opt('paint_layers/paint1_colour', 5),
                 'names/light_tint_rear': self.opt('names/light_tint_rear', 4),
                 'fitment/wheel_camber_front': self.opt('fitment/wheel_camber_front', 2),
                 'interior_colours/int_swatch1_colour': self.opt('interior_colours/int_swatch1_colour', 1)}
        car, _ = roundtrip(self, 'futo', picks)
        words = set(car['words'])
        slots = kx.slot_words()
        for sid, w in picks.items():
            self.assertIn(w, words)
            others = {'%08x' % x for x in slots[sid]} - {w}
            self.assertFalse(words & others, sid)          # one word per slot, as a family pick works

    def test_a_second_pick_in_a_slot_replaces_the_first(self):
        sid = 'paint_layers/paint1_colour'
        a, b = self.opt(sid, 1), self.opt(sid, 2)
        car, _ = roundtrip(self, 'futo', [[sid, a], [sid, b]])
        self.assertIn(b, car['words'])
        self.assertNotIn(a, car['words'])

    def test_every_slot_roundtrips_on_its_own(self):
        for sid, s in self.slots.items():
            if not s['options']:
                continue
            with self.subTest(slot=sid):
                roundtrip(self, 'futo', {sid: s['options'][-1]['w']})

    def test_a_model_with_only_a_donor_record(self):
        car, _ = roundtrip(self, 'comet7', {'names/light_tint_front': self.opt('names/light_tint_front', 3)})
        self.assertTrue(car['words'])

    def test_refusals(self):
        with self.assertRaises(kx.ExportError) as e:
            kx.export('nosuchcar1', {})
        self.assertEqual(e.exception.code, 'unknown_model')
        for picks, code in (({'nope/kind': '12345678'}, 'unknown_slot'),
                            ({'paint_layers/paint1_colour': 'zz'}, 'bad_word'),
                            ({'paint_layers/paint1_colour': self.opt('names/light_tint_rear', 1)}, 'not_in_slot')):
            with self.subTest(code=code), self.assertRaises(kx.ExportError) as e:
                kx.export('futo', picks)
            self.assertEqual(e.exception.code, code)
        with self.assertRaises(kx.ExportError) as e:
            kx.export('../futo', {})
        self.assertEqual(e.exception.code, 'bad_model')


if __name__ == '__main__':
    unittest.main()


class StockWordOrder(unittest.TestCase):
    """garagestock's parts_hex is the record's bytes: little-endian words, as garage.py reads them (vehicleshare.bases
    reads them big-endian); the export starts from the little-endian words, the ones the game and the model export use."""

    def test_stock_words_are_little_endian(self):
        sys.path.insert(0, os.path.join(ROOT, 'engine'))
        import garagestock as gs
        mh = next(m for m, d in gs.STOCK.items() if '|' not in d['parts_hex'])
        raw = bytes.fromhex(gs.STOCK[mh]['parts_hex'])
        self.assertEqual(kx.stock_words(mh)[0], int.from_bytes(raw[:4], 'little'))
        self.assertEqual(kx.start_words(mh)[0] if kx.start_words(mh) else None, next((w for w in kx.stock_words(mh) if w not in kx._engine()[1].TRACKER_WORDS), None))

    def test_decode_code_round_trip(self):
        out = kx.export('futo', [])
        got = kx.decode_code(out['code'])
        self.assertEqual(got['model'], kx.model_hash('futo'))
        self.assertEqual(len(got['words']), out['words'])
        with self.assertRaises(kx.ExportError) as e:
            kx.decode_code('SGV2-AAAA')
        self.assertEqual(e.exception.code, 'share_checksum')



class PlateText(unittest.TestCase):
    """The CAR panel's plate goes into the code laid out by Save Garage's rules; empty keeps the game's own plate."""

    def test_plate_layout_and_refusals(self):
        self.assertIsNone(kx.export('futo', [])['plate'])
        self.assertEqual(kx.decode_code(kx.export('futo', [])['code'])['plate'], kx.PLATE_NONE)
        for text, laid in (('NZT EST', 'NZT  EST'), ('nztest', 'NZT  EST'), ('PARTYGRL', 'PARTYGRL'), ('AB CD', 'AB    CD')):
            out = kx.export('futo', [], plate=text)
            self.assertEqual((out['plate'], kx.decode_code(out['code'])['plate']), (laid, laid), text)
        for text, err in (('BOB RU', 'bad_plate'), ('A$B', 'plate_characters'), ('ABCDEFGHI', 'plate_too_long'), ('ABCD EF', 'plate_too_long')):
            with self.assertRaises(kx.ExportError) as e:
                kx.export('futo', [], plate=text)
            self.assertEqual(e.exception.code, err, text)
