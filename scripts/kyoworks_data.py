"""KyoWorks prototype data: write kyoworks/kw_data.js from data/families/*.json and data/saveflow_names.json.

Read only on the repo's data; writes only kyoworks/kw_data.js. The part -> slot map below is the prototype's
(docs/kyoworks-plan.md). Run again after the families change:  python scripts/kyoworks_data.py
"""
import fnmatch
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAM = os.path.join(ROOT, 'data', 'families')
NAMES = os.path.join(ROOT, 'data', 'saveflow_names.json')
OUT = os.path.join(ROOT, 'kyoworks', 'kw_data.js')

WHEEL = ['fitment/wheel_camber', 'fitment/wheel_camber_{ax}', 'fitment/wheel_spacing', 'fitment/wheel_spacing_{ax}',
         'fitment/wheel_width', 'fitment/wheel_width_{ax}', 'fitment/wheel_size', 'fitment/wheel_size_{ax}',
         'fitment/rim_size_{ax}', 'fitment/rim_offset', 'wheel_paint/rim1_colour', 'wheel_paint/rim1_type',
         'materials_more/wheel_center_cap', 'shared_parts/lights_rims']

PARTS = {
    'hood': ('Hood', ['cut_content/bonnet', 'shared_parts/bonnet']),
    'bumper_f': ('Front bumper', ['materials/ext_bumper_f_detail', 'materials/ext_splitter_f',
                                  'materials_more/ext_bumper_canards', 'stickers/stickers_bumper_front']),
    'bumper_r': ('Rear bumper', ['materials/ext_bumper_r_detail', 'materials/ext_diffuser', 'materials_more/ext_splitter_r',
                                 'cut_content/diffuser', 'shared_parts/bumper_r_dangle', 'stickers/stickers_bumper_rear']),
    'wheel_lf': ('Wheel, front left', [s.format(ax='front') for s in WHEEL]),
    'wheel_rf': ('Wheel, front right', [s.format(ax='front') for s in WHEEL]),
    'wheel_lr': ('Wheel, rear left', [s.format(ax='rear') for s in WHEEL]),
    'wheel_rr': ('Wheel, rear right', [s.format(ax='rear') for s in WHEEL]),
    'headlights': ('Headlights', ['names/light_tint_front', 'tints_more/indicator_tint_front']),
    'taillights': ('Taillights', ['names/light_tint_rear', 'tints_more/indicator_tint_rear']),
    'engine': ('Engine bay', ['materials/eng_*', 'materials_more/eng_*']),
    'interior': ('Interior', ['interior_colours/int_swatch*', 'materials/int_*', 'materials_more/int_*', 'shared_parts/respray_int_*',
                              'shared_parts/seat_lf', 'shared_parts/seat_rf']),
    'mirrors': ('Mirrors', ['materials/ext_mirror_detail']),
    'spoiler': ('Spoiler', ['cut_content/spoiler', 'materials/ext_spoiler_tips', 'parts_hidden/boot_lip_spoiler']),
    'body': ('Body', ['paint_layers/paint1_colour', 'handling/susp', 'handling/suspFront', 'handling/suspRear', 'materials_more/ext_bodyshell', 'tints_more/window_tints',
                      'wear/wear_bodywork', 'stickers/stickers_body_main']),
}

TINT_PREFIX = {'light_tint_front': 'Headlight tint: ', 'light_tint_rear': 'Taillight tint: '}
TINT_ORDER = ['None', 'Black 10%', 'Black 30%', 'Black 50%', 'Black 70%', 'Black 90%',
              'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Purple', 'Pink']


def load_families():
    out = {}
    for fn in sorted(os.listdir(FAM)):
        if fn.endswith('.json'):
            with open(os.path.join(FAM, fn), encoding='utf-8') as f:
                d = json.load(f)
            out[d['id']] = d
    return out


def trim(o):
    t = {'w': o['w'], 'label': o.get('label') or o['w']}
    if o.get('internal'):
        t['internal'] = o['internal']
    m = o.get('models') or []
    if m:
        t['models'] = m[:6]
        if len(m) > 6:
            t['more'] = len(m) - 6
    if o.get('tested'):
        t['tested'] = str(o['tested'])[:160]
    return t


def tint_slot(kind, names):
    pre = TINT_PREFIX[kind]
    opts = []
    for w, v in names.items():
        n = v.get('name') if isinstance(v, dict) else v
        if isinstance(n, str) and n.startswith(pre):
            label = n[len(pre):]
            opts.append({'w': w, 'label': label, 'tint': label.split(' (')[0]})
    opts.sort(key=lambda o: TINT_ORDER.index(o['tint']) if o['tint'] in TINT_ORDER else 99)
    return {'id': 'names/' + kind, 'family': 'saveflow names (shop slot)', 'kind': kind,
            'label': pre.rstrip(': '), 'shop': True, 'options': opts}


def main():
    fams = load_families()
    with open(NAMES, encoding='utf-8') as f:
        names = json.load(f)
    parts, missing = {}, []
    for pid, (label, slots) in PARTS.items():
        out = []
        for sid in slots:
            fam, kind = sid.split('/')
            if fam == 'names':
                out.append(tint_slot(kind, names))
                continue
            d = fams.get(fam)
            ks = [k for k in (d or {}).get('kinds', []) if fnmatch.fnmatchcase(k['kind'], kind)]  # a pattern may match several
            if not ks:
                missing.append(sid)
                continue
            untested = 'untested' in (d.get('note') or '').lower()
            for k in ks:
                out.append({'id': '%s/%s' % (fam, k['kind']), 'family': d['label'], 'kind': k['kind'], 'label': k.get('label') or k['kind'],
                            'untested': untested, 'cut': fam == 'cut_content',
                            'options': [trim(o) for o in k.get('options', [])]})
        parts[pid] = {'label': label, 'slots': out}
    data = {'built': time.strftime('%Y-%m-%d %H:%M'), 'sources': ['data/families', 'data/saveflow_names.json'],
            'parts': parts}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write('// Generated by scripts/kyoworks_data.py from data/families and data/saveflow_names.json. Do not edit.\n')
        f.write('export const KW_DATA = ')
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    n = sum(len(s['options']) for p in parts.values() for s in p['slots'])
    print('wrote %s: %d parts, %d options, %d bytes' % (os.path.relpath(OUT, ROOT), len(parts), n, os.path.getsize(OUT)))
    if missing:
        print('missing kinds:', ', '.join(missing), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
