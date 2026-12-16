"""Write a tiny synthetic KyoWorks model export for tests: two box-and-cylinder cars, no game data.

    python -I scripts/kyoworks_fixture.py OUT_DIR [--zip]

OUT_DIR gets game.json, futo.glb, futo.opts.json and futo_parts.opts.json, the second car kwdonor (.glb, .opts.json,
_parts.opts.json) and three part pieces (part_kwfx_*.glb); with --zip, also kyoworks_fixture.zip holding the same files.
Both cars have a "Spoiler" slot (body.rear) for PARTS FROM OTHER CARS: futo's own lip (on its chassis bone), the donor's
wing (on chassis: it mounts on futo) and an odd piece on a bone futo lacks (NO MOUNT HERE); the lip is on both cars (a
word of futo's own, so not offered as a part from another car). The words are made up here (0x7e57....).
The car is made here from boxes and cylinders, named with the bone names KyoWorks reads (bonnet, wheel_lf ...
wheel_<c>_stock_rim, headlight_l, taillight_l, seat_dside_f, steeringwheel, mirror_l, bumper_f, bumper_r) and the material
names it swaps (paint, glass, light_head, light_tail, rim, tyre). It borrows the game name "futo" only so that the
selftest's share code export has a model Save Garage knows; nothing in it comes from a game file. game.json's "fit" holds
records made here by the same per-step rule as kw.js's constants (camber 0.03 rad a step), marked "synthetic": true.
"""
import json
import math
import os
import struct
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = 'futo'
DONOR = 'kwdonor'
SPOILER = {MODEL: 7001, DONOR: 7002}                   # category ids of the "Spoiler" slot
W_STOCK, W_LIP, W_WING, W_ODD = 0x7e570001, 0x7e570002, 0x7e570003, 0x7e570004   # made-up option words
PIECES = {'part_kwfx_lip': ('chassis', (0, 0.84, -2.05, 1.5, 0.03, 0.12)),          # asset: (mount bone, box)
          'part_kwfx_wing': ('chassis', (0, 1.5, -1.85, 1.5, 0.04, 0.32)),
          'part_kwfx_odd': ('mod_spoiler_attach', (0, 1.2, -2.0, 0.5, 0.2, 0.2))}

MATERIALS = {  # name: (rgba, metallic, roughness, alpha mode)
    'paint': ([0.8, 0.8, 0.82, 1], 0.5, 0.35, None),
    'glass': ([0.05, 0.05, 0.06, 0.4], 0.0, 0.05, 'BLEND'),
    'light_head': ([0.9, 0.92, 0.95, 1], 0.1, 0.2, None),
    'light_tail': ([0.4, 0.03, 0.02, 1], 0.1, 0.2, None),
    'rim': ([0.7, 0.72, 0.75, 1], 1.0, 0.25, None),
    'tyre': ([0.06, 0.06, 0.06, 1], 0.0, 0.9, None),
    'trim': ([0.08, 0.08, 0.09, 1], 0.1, 0.6, None),
    'interior': ([0.12, 0.12, 0.13, 1], 0.0, 0.7, None),
}


def box(cx, cy, cz, sx, sy, sz):
    """non-indexed triangles with face normals: (positions, normals)"""
    x0, x1, y0, y1, z0, z1 = cx - sx / 2, cx + sx / 2, cy - sy / 2, cy + sy / 2, cz - sz / 2, cz + sz / 2
    faces = [((1, 0, 0), [(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)]),
             ((-1, 0, 0), [(x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (x0, y0, z0)]),
             ((0, 1, 0), [(x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0)]),
             ((0, -1, 0), [(x0, y0, z1), (x0, y0, z0), (x1, y0, z0), (x1, y0, z1)]),
             ((0, 0, 1), [(x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (x0, y0, z1)]),
             ((0, 0, -1), [(x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (x1, y0, z0)])]
    pos, nrm = [], []
    for n, (a, b, c, d) in faces:
        for v in (a, b, c, a, c, d):
            pos.append(v)
            nrm.append(n)
    return pos, nrm


def cylinder_x(cx, cy, cz, r, w, seg=24):
    """a wheel: a cylinder whose axis is x (glTF x is the car's side)"""
    pos, nrm = [], []
    x0, x1 = cx - w / 2, cx + w / 2
    ring = [(cy + r * math.cos(2 * math.pi * i / seg), cz + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]
    for i in range(seg):
        (ya, za), (yb, zb) = ring[i], ring[(i + 1) % seg]
        am, bm = 2 * math.pi * i / seg, 2 * math.pi * (i + 1) / seg
        na, nb = (0, math.cos(am), math.sin(am)), (0, math.cos(bm), math.sin(bm))
        for v, n in (((x0, ya, za), na), ((x1, ya, za), na), ((x1, yb, zb), nb), ((x0, ya, za), na), ((x1, yb, zb), nb), ((x0, yb, zb), nb)):
            pos.append(v)
            nrm.append(n)
        for x, n, order in ((x1, (1, 0, 0), ((cy, cz), (ya, za), (yb, zb))), (x0, (-1, 0, 0), ((cy, cz), (yb, zb), (ya, za)))):
            for (y, z) in order:
                pos.append((x, y, z))
                nrm.append(n)
    return pos, nrm


def car(root=MODEL):
    """[(node name, parent name or None, [(material, (positions, normals))])]; glTF +z is the car's front, x its side"""
    MODEL = root  # noqa: N806 (the root node is the car's name)
    W, R = 0.82, 0.32
    nodes = [(MODEL, None, []),
             ('chassis', MODEL, [('paint', box(0, 0.55, 0, 1.7, 0.5, 4.2)), ('glass', box(0, 1.08, -0.2, 1.5, 0.52, 2.0)),
                                 ('paint', box(0, 1.36, -0.25, 1.46, 0.05, 1.7))]),
             ('bonnet', MODEL, [('paint', box(0, 0.81, 1.45, 1.6, 0.04, 1.2))]),
             ('bumper_f', MODEL, [('trim', box(0, 0.38, 2.12, 1.72, 0.22, 0.12))]),
             ('bumper_r', MODEL, [('trim', box(0, 0.38, -2.12, 1.72, 0.22, 0.12))]),
             ('headlight_l', MODEL, [('light_head', box(0.62, 0.66, 2.11, 0.32, 0.1, 0.04))]),
             ('headlight_r', MODEL, [('light_head', box(-0.62, 0.66, 2.11, 0.32, 0.1, 0.04))]),
             ('taillight_l', MODEL, [('light_tail', box(0.62, 0.7, -2.11, 0.34, 0.1, 0.04))]),
             ('taillight_r', MODEL, [('light_tail', box(-0.62, 0.7, -2.11, 0.34, 0.1, 0.04))]),
             ('mirror_l', MODEL, [('trim', box(0.92, 0.98, 0.72, 0.16, 0.1, 0.12))]),
             ('mirror_r', MODEL, [('trim', box(-0.92, 0.98, 0.72, 0.16, 0.1, 0.12))]),
             ('seat_dside_f', MODEL, [('interior', box(0.38, 0.95, 0.0, 0.5, 0.5, 0.5))]),
             ('seat_pside_f', MODEL, [('interior', box(-0.38, 0.95, 0.0, 0.5, 0.5, 0.5))]),
             ('steeringwheel', MODEL, []), ('steeringwheel_rim', 'steeringwheel', [('interior', box(0.38, 1.12, 0.45, 0.36, 0.36, 0.05))])]
    for wid, x, z in (('wheel_lf', W, 1.32), ('wheel_rf', -W, 1.32), ('wheel_lr', W, -1.32), ('wheel_rr', -W, -1.32)):
        nodes.append((wid, MODEL, [('tyre', cylinder_x(x, R, z, R, 0.24))]))
        # the rim, its hub on the left wheels' outer side on all four: like the game's exports, the right-hand rims are copies
        # of the left ones that face the car (KyoWorks turns them; the self-test checks every rim faces out)
        rp, rn = cylinder_x(x + (0.005 if x > 0 else -0.005), R, z, R * 0.66, 0.245, 18)
        hp, hn = cylinder_x(x + 0.09, R, z, R * 0.2, 0.05, 12)
        nodes.append(('%s_stock_rim' % wid, wid, [('rim', (rp + hp, rn + hn))]))
    return nodes


def glb(nodes=None, root=MODEL):
    nodes = nodes or car(root)
    mats = list(MATERIALS)
    blob, views, accessors, meshes, gnodes = bytearray(), [], [], [], []

    def add(data, target=34962):
        while len(blob) % 4:
            blob.append(0)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), 'target': target})
        blob.extend(data)
        return len(views) - 1

    for name, _parent, parts in nodes:
        prims = []
        for mat, (pos, nrm) in parts:
            pv = add(b''.join(struct.pack('<3f', *v) for v in pos))
            nv = add(b''.join(struct.pack('<3f', *n) for n in nrm))
            mn = [min(v[i] for v in pos) for i in range(3)]
            mx = [max(v[i] for v in pos) for i in range(3)]
            accessors.append({'bufferView': pv, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3', 'min': mn, 'max': mx})
            accessors.append({'bufferView': nv, 'componentType': 5126, 'count': len(nrm), 'type': 'VEC3'})
            prims.append({'attributes': {'POSITION': len(accessors) - 2, 'NORMAL': len(accessors) - 1}, 'material': mats.index(mat)})
        node = {'name': name}
        if prims:
            meshes.append({'name': name, 'primitives': prims})
            node['mesh'] = len(meshes) - 1
        gnodes.append(node)
    index = {n[0]: i for i, n in enumerate(nodes)}
    for i, (name, parent, _p) in enumerate(nodes):
        if parent is not None:
            gnodes[index[parent]].setdefault('children', []).append(i)
    materials = []
    for m in mats:
        rgba, met, rough, alpha = MATERIALS[m]
        d = {'name': m, 'pbrMetallicRoughness': {'baseColorFactor': rgba, 'metallicFactor': met, 'roughnessFactor': rough}}
        if alpha:
            d['alphaMode'] = alpha
        materials.append(d)
    while len(blob) % 4:
        blob.append(0)
    doc = {'asset': {'version': '2.0', 'generator': 'kyoworks_fixture.py (synthetic)'}, 'scene': 0,
           'scenes': [{'nodes': [index[root]]}], 'nodes': gnodes, 'meshes': meshes, 'materials': materials,
           'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    body = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob)
    return struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body


def game_json():
    """synthetic fit records for the fitment family's camber options (same rule as kw.js's constants)"""
    with open(os.path.join(ROOT, 'data', 'families', 'fitment.json'), encoding='utf-8') as f:
        fam = json.load(f)
    fit = {}
    for k in fam.get('kinds', []):
        kind = k.get('kind', '')
        if not kind.startswith('wheel_camber'):
            continue
        axle = 'front' if kind.endswith('_front') else 'rear' if kind.endswith('_rear') else 'both'
        for o in k.get('options', []):
            try:
                n = float(str(o.get('label', '')).replace('−', '-').split()[0])
            except (ValueError, IndexError):
                continue
            fit[str(int(o['w'], 16))] = [[axle, 'camber', round(0.03 * n, 6), 1]]
    return {'v': 1, 'synthetic': True, 'fit': fit}


def piece(asset):
    """one part piece: a box on its own root node (the pack's part_*.glb), in its mount bone's space"""
    return glb([(asset, None, [('paint', box(*PIECES[asset][1]))])], asset)


def spoiler(car, words, factory=None):
    """(<car>.opts.json, <car>_parts.opts.json) with one "Spoiler" slot of these words (pieces from PIECES)"""
    cid, by = SPOILER[car], {W_LIP: 'part_kwfx_lip', W_WING: 'part_kwfx_wing', W_ODD: 'part_kwfx_odd'}
    labels = {W_STOCK: 'Spoiler \u00b7 Stock', W_LIP: 'Spoiler \u00b7 Ducktail lip', W_WING: 'Spoiler \u00b7 Tall wing', W_ODD: 'Spoiler \u00b7 Odd mount'}
    name = 'Synthetic Test Car' if car == MODEL else 'Synthetic Donor Car'
    opts = {'schema': 'kyoworks-fixture/1', 'model': car, 'name': name, 'factory': {str(cid): factory} if factory else {},
            'categories': [{'id': cid, 'label': 'Spoiler', 'group': 'body.rear', 'options': words}]}
    geo = {str(w): {'pieces': [{'asset': by[w], 'mount': PIECES[by[w]][0], 'matrix': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}]} for w in words if w in by}
    parts = {'labels': {str(w): labels[w] for w in words}, 'categoryNames': {str(cid): 'Spoiler'}, 'partGeometry': {str(cid): geo}}
    return json.dumps(opts).encode(), json.dumps(parts).encode()


def write(out, make_zip=False):
    os.makedirs(out, exist_ok=True)
    fo, fp = spoiler(MODEL, [W_STOCK, W_LIP], W_STOCK)
    do, dp = spoiler(DONOR, [W_LIP, W_WING, W_ODD])
    files = {'game.json': json.dumps(game_json(), indent=0).encode(), '%s.glb' % MODEL: glb(), '%s.opts.json' % MODEL: fo,
             '%s_parts.opts.json' % MODEL: fp, '%s.glb' % DONOR: glb(root=DONOR), '%s.opts.json' % DONOR: do, '%s_parts.opts.json' % DONOR: dp}
    files.update({'%s.glb' % a: piece(a) for a in PIECES})
    for name, data in files.items():
        with open(os.path.join(out, name), 'wb') as f:
            f.write(data)
    if make_zip:
        with zipfile.ZipFile(os.path.join(out, 'kyoworks_fixture.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
            for name, data in files.items():
                z.writestr('fixture/' + name, data)
    return out


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    print(write(sys.argv[1], '--zip' in sys.argv))
