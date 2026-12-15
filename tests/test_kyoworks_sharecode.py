"""The SGV2 vehicle share code KyoWorks' EXPORT CODE writes (engine/vehicleshare.py encode / decode, from Save Garage
1.60.1, GPL-3): every stock build round-trips through SGV2 and SGV1, a code survives what a chat does to it, a car on
its police spec keeps it, and broken codes are refused with their own error. Adapted from SaveFlow's
tests/test_vehicleshare_sgv2.py (itself from upstream's tests/test_sharecode2.py and test_sharelivery_158.py), keeping
only the parts that need no save."""
import pathlib
import statistics
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'engine'))

import featurelib as fl  # noqa: E402
import garage as g  # noqa: E402
import garagelooks as gl  # noqa: E402
import standoutdata as sd  # noqa: E402
import vehicleshare as vs  # noqa: E402

M32 = 0xffffffff
BISON = g.J('bison1800') & M32
DOC_V2 = 'SGV2-2ZAbMvKe0grHj068jSPNDSQ4YBNuPns'          # Save Garage's docs/vehicle-share.md: its Chavos XS as SGV2


def err(fn, *a, **k):
    try:
        fn(*a, **k)
    except fl.FeatureError as e:
        return str(e)
    return None


def car_corpus():
    """Every stock build the engine knows (stock builds, donors, standout recipes, game looks, with their rows), each as
    it is and with a name, a plate and a few parts changed (upstream test_sharecode2.car_corpus)."""
    out = []
    for mh in sorted(g.MODELS):
        for kind, key, base in vs.bases(mh):
            ws = list(dict.fromkeys(base))
            if not ws:
                continue
            rows = []
            if kind == vs.BASE_BUILD:
                r = (sd.RECIPES.get((mh, key)) or gl.LOOKS.get((mh, key)))
                seen = set()
                for it, sl, eq in r['children']:
                    if sl not in seen and sl not in vs.NEVER_SLOTS:
                        seen.add(sl)
                        rows.append(['%08x' % it, '%08x' % sl, eq, 1])
            car = {'model': '%08x' % mh, 'preset': '%08x' % (key if kind == vs.BASE_BUILD else 0),
                   'name': ['00000000', '00000000'], 'plate': 'BOB  RU\x00', 'words': ['%08x' % w for w in ws], 'rows': rows}
            try:
                vs.check_car(car)
            except fl.FeatureError:
                continue
            out.append(car)
            if len(ws) > 10:
                w2 = ws[:3] + ws[5:]
                w2.insert(len(w2) // 2, 0x0f0f0f0f)
                out.append(dict(car, name=['18da80ad', 'f476ce8c'], plate='GT3  RSS', words=['%08x' % w for w in w2]))
    return out


def police_bison():
    """A Bison 1800 at its stock build on its police spec, as Save Garage's export writes it."""
    words = ['%08x' % w for w in dict.fromkeys(vs.bases(BISON)[0][2])]
    return vs.check_car({'model': '%08x' % BISON, 'preset': '00000000', 'name': ['00000000', '00000000'], 'plate': 'BOB  RU\x00',
                         'words': words, 'rows': [], 'spec': 'police'})


def plain_car():
    """A stock car with no police spec (the first in the corpus that has none)."""
    return next(c for c in car_corpus() if int(c['model'], 16) not in g.POLICE_SPEC)


class Corpus(unittest.TestCase):
    def test_cars(self):
        old, new = [], []
        for car in car_corpus():
            c = vs.encode(car)
            self.assertTrue(c.startswith('SGV2-'))
            self.assertEqual(vs.decode(c), vs.check_car(car))
            c1 = vs.encode_v1(car)
            self.assertEqual(vs.decode(c1), vs.check_car(car))
            old.append(len(c1))
            new.append(len(c))
        self.assertGreater(len(new), 500)
        self.assertLess(statistics.mean(new), statistics.mean(old))
        self.assertLessEqual(max(n - o for o, n in zip(old, new)), 2)       # never more than a character or two longer


class Paste(unittest.TestCase):
    def test_what_a_chat_does_to_a_code(self):
        car = vs.decode(DOC_V2)
        for t in ('`' + DOC_V2 + '`', '“' + DOC_V2 + '”', DOC_V2[:4] + '–' + DOC_V2[5:],
                  DOC_V2[:10] + '​' + DOC_V2[10:], ' \n' + DOC_V2[:12] + '\n' + DOC_V2[12:] + ' '):
            with self.subTest(t=t):
                self.assertEqual(vs.decode(t), car)
        self.assertEqual(vs.decode('sgv2' + DOC_V2[4:]), car)                 # prefix in any case

    def test_outfit_codes_and_other_versions(self):
        self.assertEqual(err(vs.decode, 'SG2-L-ABCDEF'), 'share_outfit_code')
        self.assertEqual(err(vs.decode, 'SGV3-' + DOC_V2[5:]), 'share_version')
        self.assertEqual(err(vs.decode, DOC_V2[:-1] + ('a' if DOC_V2[-1] != 'a' else 'b')), 'share_checksum')


class PoliceSpec(unittest.TestCase):
    def test_code_and_file_carry_it(self):
        car = police_bison()
        self.assertEqual(vs.decode(vs.encode(car)), car)
        cars = vs.parse_file(vs.build_file([dict(car, label='Bison 1800')]))
        self.assertEqual(cars[0]['spec'], 'police')

    def test_base_spec_codes_read_as_before(self):
        car = police_bison()
        base = {k: v for k, v in car.items() if k != 'spec'}
        c_base, c_pol = vs.encode(base), vs.encode(car)
        self.assertNotIn('spec', vs.decode(c_base))
        v0, n0 = vs.sc2.from_base62('SGV2', c_base.split('-', 1)[1])
        v1, n1 = vs.sc2.from_base62('SGV2', c_pol.split('-', 1)[1])
        self.assertEqual((n1, v1 >> 1, v1 & 1), (n0 + 1, v0, 1))   # the same code with one 1 bit after the rows
        self.assertNotIn('spec', vs.decode(DOC_V2))

    def test_refused(self):
        car = police_bison()
        base = {k: v for k, v in car.items() if k != 'spec'}
        v0, n0 = vs.sc2.from_base62('SGV2', vs.encode(base).split('-', 1)[1])
        for v, n in ((v0 << 1, n0 + 1), ((v0 << 2) | 3, n0 + 2)):  # a 0 bit after the rows, or two bits
            self.assertEqual(err(vs.decode, 'SGV2-' + vs.sc2.to_base62('SGV2', v, n)), 'share_bad_code')
        other = plain_car()                                       # no police spec
        v, n = vs.sc2.from_base62('SGV2', vs.encode(other).split('-', 1)[1])
        self.assertEqual(err(vs.decode, 'SGV2-' + vs.sc2.to_base62('SGV2', (v << 1) | 1, n + 1)), 'share_bad_code')
        self.assertEqual(err(vs.check_car, dict(other, spec='police')), 'share_bad_code')
        self.assertEqual(err(vs.check_car, dict(car, spec='base')), 'share_bad_code')
        self.assertEqual(err(vs.encode_v1, car), 'share_unsupported')    # SGV1 has no place for it
        self.assertEqual(err(vs.parse_file, vs.build_file([car]).replace('"police"', '"swat"')), 'share_bad_file')


if __name__ == '__main__':
    unittest.main()
