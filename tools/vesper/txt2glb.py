#!/usr/bin/env python3
"""Reassemble the Base64 text volumes written by glb2txt.ps1 into GLB files.

    python3 tools/vesper/txt2glb.py <files or folders...> [-o out_dir]

Volumes are grouped by file name and SHA-256. The script checks that every
volume is present, the offsets join up, the total size matches and the
SHA-256 matches, and that the result starts with 'glTF'.
"""
import argparse, base64, hashlib, pathlib, re, sys

HDR = re.compile(r'^#GLB2TXT v1 part=(\d+)/(\d+) offset=(\d+) length=(\d+) total=(\d+) sha256=([0-9a-f]{64}) name=(.+)$')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inputs', nargs='+')
    ap.add_argument('-o', '--out', default=None, help='output folder (default: next to the volumes)')
    a = ap.parse_args()

    files = []
    for p in map(pathlib.Path, a.inputs):
        files += sorted(p.glob('*.txt')) if p.is_dir() else [p]

    groups = {}
    for f in files:
        text = f.read_bytes().decode('utf-8-sig')
        first, _, body = text.partition('\n')
        m = HDR.match(first.strip())
        if not m:
            print(f'skip {f.name}: no GLB2TXT header', file=sys.stderr)
            continue
        part, n, off, length, total = map(int, m.groups()[:5])
        sha, name = m.group(6), m.group(7).strip()
        data = base64.b64decode(re.sub(r'\s+', '', body), validate=True)
        if len(data) != length:
            sys.exit(f'{f.name}: decoded {len(data)} bytes, header says {length}')
        g = groups.setdefault((name, sha), {'n': n, 'total': total, 'parts': {}, 'dir': f.parent})
        g['parts'][part] = (off, data)

    ok = True
    for (name, sha), g in groups.items():
        missing = [i for i in range(1, g['n'] + 1) if i not in g['parts']]
        if missing:
            print(f'{name}: missing volume(s) {missing} of {g["n"]}', file=sys.stderr)
            ok = False
            continue
        buf, pos = bytearray(), 0
        for i in range(1, g['n'] + 1):
            off, data = g['parts'][i]
            if off != pos:
                sys.exit(f'{name}: volume {i} starts at {off}, expected {pos}')
            buf += data
            pos += len(data)
        if len(buf) != g['total'] or hashlib.sha256(buf).hexdigest() != sha:
            print(f'{name}: size or SHA-256 mismatch', file=sys.stderr)
            ok = False
            continue
        out_dir = pathlib.Path(a.out) if a.out else g['dir']
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / name).write_bytes(buf)
        tag = 'GLB' if buf[:4] == b'glTF' else 'not a GLB header!'
        print(f'{name}: {len(buf) / 1e6:.2f} MB, {g["n"]} volume(s), SHA-256 OK, {tag} -> {out_dir / name}')
    sys.exit(0 if ok and groups else 1)


if __name__ == '__main__':
    main()
