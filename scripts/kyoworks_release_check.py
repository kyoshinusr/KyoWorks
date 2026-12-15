"""Check that a KyoWorks build (a folder, a .app, or the release zip) holds no models, saves, keys, tokens or app data.

    python -I scripts/kyoworks_release_check.py <build folder | KyoWorks.app | KyoWorks-*.zip> [...]

Fails (exit 1) on: model or pack files (.glb, .gltf, .opts.json, game.json, archives other than PyInstaller's own
base_library.zip), saves (.sav/.save, ASAV containers), key and token files (.pem, .key, .pfx, .p12, .env, *.token,
token.hex, keys.json), app data (kyoworks.json, instance.json, kyoworks.log, backup.json, xbox-cloud/backups folders),
build_out/ or research files, and file contents that look like a token or a private key (text files only; compiled
code is packed). Prints what it found by path and rule name, never the matched text.
"""
import os
import re
import sys
import zipfile

BAD_EXT = re.compile(r'\.(glb|gltf|sav|save|pem|key|pfx|p12|token|7z|rar|rpf|ytd|yft|ydr)$', re.I)
BAD_NAME = re.compile(r'(^|/)(game\.json|keys\.json|token\.hex|relay\.token|kyoworks\.json|instance\.json|kyoworks\.log|'
                      r'backup\.json|\.env(\..*)?|[^/]+\.opts\.json)$', re.I)
BAD_DIR = re.compile(r'(^|/)(build_out|research[^/]*|dev_scratch|backups|xbox-cloud|xbox|CarModels|saves)/', re.I)
OK_ZIPS = re.compile(r'(^|/)base_library\.zip$')          # PyInstaller's own packed standard library
MAGIC = {b'glTF': 'glTF model', b'ASAV': 'save container', b'7z\xbc\xaf': '7z archive', b'Rar!': 'rar archive'}
TEXT_EXT = re.compile(r'\.(js|json|html|css|txt|md|py|cfg|ini|plist|toml|yml|yaml|xml)$', re.I)
CONTENT = {
    'github token': re.compile(rb'\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}'),
    'JWT/JWE': re.compile(rb'eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}'),
    'XBL3.0 header': re.compile(rb'XBL3\.0 x=[0-9]+;'),
    'MS refresh token': re.compile(rb'\bM\.[RC][0-9]_[A-Z]{3}\.[A-Za-z0-9!*$-]{20,}'),
    'token value': re.compile(rb'"(refresh_token|access_token|RefreshToken|AccessToken|Token)"\s*:\s*"[A-Za-z0-9._!*$-]{40,}"'),
    'private key': re.compile(rb'-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40,}'),
    'api key': re.compile(rb'\bsk-(ant-)?[A-Za-z0-9_-]{30,}|\bAKIA[0-9A-Z]{16}\b'),
}


def entries(target):
    """(relative path, reader) for every file in a folder/.app or a zip."""
    if zipfile.is_zipfile(target) and not os.path.isdir(target):
        z = zipfile.ZipFile(target)
        for info in z.infolist():
            if not info.is_dir():
                yield info.filename.replace('\\', '/'), (lambda n=info.filename: z.read(n))
        return
    for d, _, files in os.walk(target):
        for f in files:
            full = os.path.join(d, f)
            if os.path.islink(full):
                continue
            rel = os.path.relpath(full, target).replace('\\', '/')
            yield rel, (lambda p=full: open(p, 'rb').read())


def check(target):
    problems, count = [], 0
    for rel, read in entries(target):
        count += 1
        if BAD_EXT.search(rel) or BAD_NAME.search(rel) or BAD_DIR.search(rel):
            problems.append((rel, 'forbidden file'))
            continue
        if rel.lower().endswith('.zip') and not OK_ZIPS.search(rel):
            problems.append((rel, 'archive inside the build'))
            continue
        data = read()
        for m, label in MAGIC.items():
            if data[:len(m)] == m:
                problems.append((rel, label))
        if data[:4] == b'PK\x03\x04' and not OK_ZIPS.search(rel) and not rel.endswith(('.whl', '.egg')):
            problems.append((rel, 'zip data'))
        if TEXT_EXT.search(rel) and len(data) < 8 * 1024 * 1024:
            for name, rx in CONTENT.items():
                if rx.search(data):
                    problems.append((rel, name))
    return count, problems


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    bad = False
    for target in argv:
        count, problems = check(target)
        print('%s: %d files, %d problem(s)' % (target, count, len(problems)))
        for rel, why in problems:
            print('   %-28s %s' % (why, rel))
        bad = bad or bool(problems) or count == 0
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
