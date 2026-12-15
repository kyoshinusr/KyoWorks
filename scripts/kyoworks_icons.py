"""The KyoWorks icons from the KYO logo (white geometric K > Y < O on black), drawn here as vector shapes.

    python -I scripts/kyoworks_icons.py [out folder]        default: packaging/icons and kyoworks/assets

Writes (the same bytes every run):
  packaging/icons/KyoWorks.ico     Windows: 16, 24, 32, 48, 64, 128, 256 (PNG entries)
  packaging/icons/KyoWorks.icns    macOS: 16 to 1024 (16@2x to 512@2x included)
  packaging/icons/KyoWorks-1024.png  the large icon (README, the dmg)
  kyoworks/assets/kyo.svg          the logo (the page's favicon and the top-bar mark use it)
  kyoworks/assets/kyo-mark.svg     the small mark (K >) for 16 to 64 px
  kyoworks/assets/favicon-32.png   the favicon fallback

No imaging library: the shapes are polygons (straight edges), filled here with exact horizontal coverage on 4 to 16
sub-scanlines a pixel, blended in linear light and written as sRGB PNG.
"""
import os
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ---------------------------------------------------------------- the logo as shapes (lists of contours, even-odd)
def rect(x, y, w, h):
    return [[(x, y), (x + w, y), (x + w, y + h), (x, y + h)]]


def glyph_k(x, y, w, h, t):
    hw, mid = t * 1.25, y + h / 2
    return [rect(x, y, t, h),
            [[(x + w - hw, y), (x + w, y), (x + t * 0.5 + hw, mid), (x + t * 0.5, mid)]],           # upper arm, into the stem
            [[(x + t * 0.5, mid), (x + t * 0.5 + hw, mid), (x + w, y + h), (x + w - hw, y + h)]]]   # lower arm


def glyph_y(x, y, w, h, t):
    hw, cx, ym = t * 1.25, x + w / 2, y + h * 0.52
    return [[[(x, y), (x + hw, y), (cx + hw / 2, ym), (cx - hw / 2, ym)]],
            [[(x + w - hw, y), (x + w, y), (cx + hw / 2, ym), (cx - hw / 2, ym)]],
            rect(cx - hw / 2, ym - t * 0.5, hw, y + h - ym + t * 0.5)]  # the stem as wide as the arms meet: no shoulders


def octagon(x, y, w, h, c):
    return [(x + c, y), (x + w - c, y), (x + w, y + c), (x + w, y + h - c), (x + w - c, y + h), (x + c, y + h), (x, y + h - c), (x, y + c)]


def glyph_o(x, y, w, h, t):
    c = w * 0.3
    ci = max(0.0, c - t * (2 ** 0.5 - 1))
    return [[octagon(x, y, w, h, c), octagon(x + t, y + t, w - 2 * t, h - 2 * t, ci)]]


def tri(x, cy, s, right=True):
    w = s * 0.87
    return [[[(x, cy - s / 2), (x + w, cy), (x, cy + s / 2)]]] if right else [[[(x + w, cy - s / 2), (x, cy), (x + w, cy + s / 2)]]]


def logo(size, full):
    """The shapes for an icon of size px: full = K > Y < O (128 px and up), else the mark K > (small sizes)."""
    if full:
        h = size * 0.225
        t, g = h * 0.2, h * 0.12
        widths = [0.78 * h, 0.36 * h * 0.87, 0.86 * h, 0.36 * h * 0.87, 0.86 * h]
        x = (size - (sum(widths) + 4 * g)) / 2
        y = (size - h) / 2
        out = []
        out += glyph_k(x, y, widths[0], h, t); x += widths[0] + g
        out += tri(x, y + h / 2, 0.36 * h, True); x += widths[1] + g
        out += glyph_y(x, y, widths[2], h, t); x += widths[2] + g
        out += tri(x, y + h / 2, 0.36 * h, False); x += widths[3] + g
        out += glyph_o(x, y, widths[4], h, t)
        return out
    h = size * 0.62
    t, g = h * 0.24, h * 0.1
    wk, wt = 0.72 * h, 0.42 * h * 0.87
    x, y = (size - (wk + g + wt)) / 2, (size - h) / 2
    return glyph_k(x, y, wk, h, t) + tri(x + wk + g, y + h / 2, 0.42 * h, True)


# ---------------------------------------------------------------- rasterizer: exact horizontal coverage per sub-scanline
def raster(size, shapes, sub):
    cov = [[0.0] * size for _ in range(size)]
    for shape in shapes:
        edges = [(c[i], c[(i + 1) % len(c)]) for c in shape for i in range(len(c))]
        ys = [p[1] for c in shape for p in c]
        r0, r1 = max(0, int(min(ys))), min(size - 1, int(max(ys)))
        for row in range(r0, r1 + 1):
            buf = {}
            for k in range(sub):
                yy = row + (k + 0.5) / sub
                xs = sorted(x1 + (yy - y1) * (x2 - x1) / (y2 - y1) for (x1, y1), (x2, y2) in edges if (y1 <= yy < y2) or (y2 <= yy < y1))
                for a, b in zip(xs[0::2], xs[1::2]):
                    a, b = max(0.0, a), min(float(size), b)
                    if b <= a:
                        continue
                    p0, p1 = int(a), min(int(b), size - 1)
                    if p0 == p1:
                        buf[p0] = buf.get(p0, 0.0) + (b - a)
                        continue
                    buf[p0] = buf.get(p0, 0.0) + (p0 + 1 - a)
                    for p in range(p0 + 1, p1):
                        buf[p] = buf.get(p, 0.0) + 1.0
                    if b > p1:
                        buf[p1] = buf.get(p1, 0.0) + (b - p1)
            line = cov[row]
            for p, v in buf.items():
                v /= sub
                if v > line[p]:
                    line[p] = min(1.0, v)
    return cov


def png(size, cov):
    """RGBA PNG: the logo white on opaque black, coverage blended in linear light, written as sRGB."""
    lut = bytes(round(255 * (i / 255) ** (1 / 2.2)) for i in range(256))
    raw = bytearray()
    for line in cov:
        raw.append(0)
        for v in line:
            g = lut[round(v * 255)]
            raw += bytes((g, g, g, 255))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'sRGB', b'\x00') + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b''))


def icon_png(size):
    return png(size, raster(size, logo(size, size >= 128), 16 if size <= 64 else 8 if size <= 256 else 4))


def ico(pngs):
    """An .ico of PNG entries (Windows Vista and later): {size: png bytes}."""
    sizes = sorted(pngs)
    head = struct.pack('<HHH', 0, 1, len(sizes))
    off, dirs, body = 6 + 16 * len(sizes), b'', b''
    for s in sizes:
        data = pngs[s]
        dirs += struct.pack('<BBBBHHII', s % 256, s % 256, 0, 0, 1, 32, len(data), off + len(body))
        body += data
    return head + dirs + body


ICNS_TYPES = [(b'icp4', 16), (b'icp5', 32), (b'icp6', 64), (b'ic07', 128), (b'ic08', 256), (b'ic09', 512), (b'ic10', 1024),
              (b'ic11', 32), (b'ic12', 64), (b'ic13', 256), (b'ic14', 512)]


def icns(pngs):
    body = b''.join(kind + struct.pack('>I', len(pngs[s]) + 8) + pngs[s] for kind, s in ICNS_TYPES)
    return b'icns' + struct.pack('>I', len(body) + 8) + body


def svg(size, full):
    paths = []
    for shape in logo(size, full):
        d = ' '.join('M' + ' L'.join('%.2f %.2f' % p for p in c) + ' Z' for c in shape)
        paths.append('<path fill-rule="evenodd" d="%s"/>' % d)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d"><rect width="%d" height="%d" fill="#000"/>'
            '<g fill="#fff">%s</g></svg>\n' % (size, size, size, size, ''.join(paths)))


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    try:
        shown = os.path.relpath(path, ROOT)
    except ValueError:                                  # another drive (Windows): the full path
        shown = path
    print('%-48s %7d bytes' % (shown, len(data)))


def main(argv):
    icons = argv[1] if len(argv) > 1 else os.path.join(ROOT, 'packaging', 'icons')
    assets = argv[1] if len(argv) > 1 else os.path.join(ROOT, 'kyoworks', 'assets')
    pngs = {s: icon_png(s) for s in (16, 24, 32, 48, 64, 128, 256, 512, 1024)}
    write(os.path.join(icons, 'KyoWorks.ico'), ico({s: pngs[s] for s in (16, 24, 32, 48, 64, 128, 256)}))
    write(os.path.join(icons, 'KyoWorks.icns'), icns(pngs))
    write(os.path.join(icons, 'KyoWorks-1024.png'), pngs[1024])
    write(os.path.join(assets, 'kyo.svg'), svg(1024, True).encode())
    write(os.path.join(assets, 'kyo-mark.svg'), svg(64, False).encode())
    write(os.path.join(assets, 'favicon-32.png'), pngs[32])
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
