"""KyoWorks icons (scripts/kyoworks_icons.py): valid .ico / .icns / PNG / SVG, and the committed files are current."""
import os
import pathlib
import struct
import sys
import tempfile
import unittest
import zlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import kyoworks_icons as ki  # noqa: E402

OUT = {'KyoWorks.ico': 'packaging/icons', 'KyoWorks.icns': 'packaging/icons', 'KyoWorks-1024.png': 'packaging/icons',
       'kyo.svg': 'kyoworks/assets', 'kyo-mark.svg': 'kyoworks/assets', 'favicon-32.png': 'kyoworks/assets'}


class Icons(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        ki.main(['x', cls.tmp.name])
        cls.files = {n: open(os.path.join(cls.tmp.name, n), 'rb').read() for n in OUT}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_ico(self):
        b = self.files['KyoWorks.ico']
        self.assertEqual(struct.unpack_from('<HHH', b), (0, 1, 7))
        sizes = []
        for i in range(7):
            w, h, _, _, planes, bpp, n, off = struct.unpack_from('<BBBBHHII', b, 6 + 16 * i)
            self.assertEqual((planes, bpp), (1, 32))
            self.assertEqual(b[off:off + 8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(struct.unpack_from('>II', b, off + 16), (w or 256, h or 256))
            sizes.append(w or 256)
        self.assertEqual(sizes, [16, 24, 32, 48, 64, 128, 256])

    def test_icns(self):
        b = self.files['KyoWorks.icns']
        self.assertEqual((b[:4], struct.unpack_from('>I', b, 4)[0]), (b'icns', len(b)))
        p, kinds = 8, {}
        while p < len(b):
            kind, n = b[p:p + 4], struct.unpack_from('>I', b, p + 4)[0]
            self.assertEqual(b[p + 8:p + 16], b'\x89PNG\r\n\x1a\n')
            kinds[kind] = struct.unpack_from('>I', b, p + 8 + 16)[0]
            p += n
        self.assertEqual(p, len(b))
        self.assertEqual(kinds, {k.encode() if isinstance(k, str) else k: s for k, s in ki.ICNS_TYPES})

    def test_png_and_svg(self):
        b = self.files['KyoWorks-1024.png']
        self.assertEqual((b[:8], struct.unpack_from('>II', b, 16)), (b'\x89PNG\r\n\x1a\n', (1024, 1024)))
        for n in ('kyo.svg', 'kyo-mark.svg'):
            s = self.files[n].decode()
            self.assertTrue(s.startswith('<svg xmlns="http://www.w3.org/2000/svg"') and s.count('<path') >= 4, n)

    def test_committed_files_are_current(self):
        for n, d in OUT.items():
            disk = (ROOT / d / n).read_bytes()
            if n.endswith('.svg'):                     # text: a Windows checkout may have CRLF
                disk = disk.replace(b'\r\n', b'\n')
            self.assertEqual(pixels(disk), pixels(self.files[n]), '%s/%s: run python -I scripts/kyoworks_icons.py' % (d, n))


def pixels(b):
    """The image data of every PNG in a file (a PNG, .ico or .icns), decompressed: zlib builds may pack it differently."""
    out, p = [], b.find(b'\x89PNG')
    if p < 0:
        return b
    while p >= 0:
        q, idat = p + 8, b''
        while True:
            n, kind = struct.unpack_from('>I', b, q)[0], b[q + 4:q + 8]
            if kind == b'IDAT':
                idat += b[q + 8:q + 8 + n]
            q += 12 + n
            if kind == b'IEND':
                break
        out.append(zlib.decompress(idat))
        p = b.find(b'\x89PNG', q)
    return out


if __name__ == '__main__':
    unittest.main()
