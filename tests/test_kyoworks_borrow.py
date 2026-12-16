"""PARTS FROM OTHER CARS (experimental): the same slot's options on other cars (scripts/kyoworks_serve.py Models.borrow_*),
their export like any other pick (scripts/kyoworks_export.py borrow), reading them back from a pasted code, and the
TESTED list taking them. Uses the synthetic fixture (scripts/kyoworks_fixture.py): futo and kwdonor share a "Spoiler" slot."""
import functools
import http.server
import json
import os
import pathlib
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import kyoworks_fixture as fx  # noqa: E402
import kyoworks_serve as ks  # noqa: E402

HX = lambda w: '%08x' % w  # noqa: E731
SLOT = 'pack/%d' % fx.SPOILER[fx.MODEL]


class PartsFromOtherCars(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='kw_borrow_')
        self.old = os.environ.get('KYOWORKS_DATA')
        os.environ['KYOWORKS_DATA'] = os.path.join(self.tmp, 'appdata')
        self.models, problems = ks.validate(fx.write(os.path.join(self.tmp, 'models')))
        self.assertEqual(problems, [])

    def tearDown(self):
        if self.old is None:
            os.environ.pop('KYOWORKS_DATA', None)
        else:
            os.environ['KYOWORKS_DATA'] = self.old
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_slot_key_matches_the_same_slot_on_every_car(self):
        self.assertEqual(ks.slot_key('body.rear', 'Spoiler'), ks.slot_key('Body.Rear', ' spoiler! '))
        self.assertNotEqual(ks.slot_key('body.rear', 'Spoiler'), ks.slot_key('body.rear', 'Rear Bumpers'))
        self.assertNotEqual(ks.slot_key('body.rear', 'Spoiler'), ks.slot_key('body.front', 'Spoiler'))

    def test_list_groups_other_cars_and_leaves_out_own_words(self):
        got = json.loads(self.models.borrow_list(fx.MODEL, fx.SPOILER[fx.MODEL]))
        self.assertEqual((got['model'], got['key']), ('futo', 'body.rear|spoiler'))
        self.assertEqual([c['model'] for c in got['cars']], ['kwdonor'])
        donor = got['cars'][0]
        self.assertEqual(donor['name'], 'Synthetic Donor Car')
        self.assertEqual([o[0] for o in donor['opts']], [HX(fx.W_WING), HX(fx.W_ODD)])   # the lip is futo's own word too
        wing = donor['opts'][0]
        self.assertEqual(wing[1], 'Spoiler · Tall wing')
        self.assertEqual([(p['asset'], p['mount']) for p in wing[2]['pieces']], [('part_kwfx_wing', 'chassis')])
        self.assertEqual(len(wing[2]['pieces'][0]['matrix']), 16)
        back = json.loads(self.models.borrow_list(fx.DONOR, fx.SPOILER[fx.DONOR]))       # and the other way round
        self.assertEqual([o[0] for c in back['cars'] for o in c['opts']], [])           # futo's lip is the donor's own word
        self.assertIsNone(self.models.borrow_list(fx.MODEL, 12345))                     # not a slot of this car

    def test_export_takes_another_cars_part_like_any_pick(self):
        self.assertIsNone(self.models.borrow)
        plain = ks.export_code(fx.MODEL, [[SLOT, HX(fx.W_LIP)]], self.models)          # the car's own part: no index needed
        self.assertIsNone(self.models.borrow)
        self.assertTrue(plain['code'].startswith('SGV2-'))
        got = ks.export_code(fx.MODEL, [[SLOT, HX(fx.W_WING)]], self.models)
        self.assertTrue(got['code'].startswith('SGV2-'))
        back = ks.import_code(got['code'], self.models)
        self.assertIn(HX(fx.W_WING), back['words'])
        self.assertNotIn(HX(fx.W_LIP), back['words'])                                  # the slot's own words come off
        self.assertNotIn(HX(fx.W_STOCK), back['words'])
        self.assertEqual(back['borrow'], {HX(fx.W_WING): SLOT})                        # read back into its slot here
        for word in ('12345678', HX(fx.W_STOCK + 0x100)):                               # a word no car has in this slot
            with self.subTest(word=word):
                with self.assertRaises(Exception) as e:
                    ks.export_code(fx.MODEL, [[SLOT, word]], self.models)
                self.assertEqual(getattr(e.exception, 'code', None), 'not_in_slot')
        self.assertEqual(ks.import_code(plain['code'], self.models)['borrow'], {})

    def test_http_route(self):
        lib = ks.Library()
        lib.set(os.path.join(self.tmp, 'models'))
        handler = type('H', (ks.Handler,), {'library': lib})
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(handler, directory=str(ROOT / 'kyoworks')))
        threading.Thread(target=srv.serve_forever, daemon=True).start()

        def get(path):
            try:
                with urllib.request.urlopen('http://127.0.0.1:%d%s' % (srv.server_address[1], path), timeout=20) as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                return e.code, e.read()
        try:
            code, body = get('/models/borrow.json?car=futo&cat=%d' % fx.SPOILER[fx.MODEL])
            self.assertEqual(code, 200)
            self.assertEqual(json.loads(body)['cars'][0]['model'], 'kwdonor')
            for bad in ('car=futo&cat=12345', 'car=nope&cat=7001', 'car=futo&cat=x', 'car=../futo&cat=7001', 'car=futo'):
                self.assertEqual(get('/models/borrow.json?' + bad)[0], 404, bad)
            self.assertEqual(get('/models/f/part_kwfx_wing.glb')[0], 200)               # the other car's piece loads like any
        finally:
            srv.shutdown()
            srv.server_close()

    def test_tested_list_takes_them(self):
        self.assertRegex('%s:%s' % (SLOT, HX(fx.W_WING)), ks.TESTED_KEY)               # slot + word, as for any option
        self.assertRegex(HX(fx.W_WING), ks.TESTED_KEY)


if __name__ == '__main__':
    unittest.main()
