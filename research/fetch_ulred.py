"""Select only the clean SeatedLegStretch AMC pairs from Reji et al., CC BY 4.0."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import zipfile
import zlib


def fetch(url, span):
    for attempt in range(4):
        try:
            return subprocess.check_output([
                'curl', '-fsSL', '--max-time', '60', '--max-filesize', '3000000',
                '--range', span, url,
            ])
        except subprocess.CalledProcessError:
            if attempt == 3:
                raise


def blocks(url, start, end):
    step = 1500000
    return b''.join(fetch(url, f'{pos}-{min(pos + step, end) - 1}')
                    for pos in range(start, end, step))


def download(root, number):
    subject = f'S{number:02}'
    url = f'https://datacat.liverpool.ac.uk/2729/{number}/{subject}.zip'
    # Read the archive trailer before requesting the full index.
    tail = fetch(url, '-65536')
    if tail[-22:-18] != b'PK\x05\x06':
        raise ValueError('Expected a ZIP without an archive comment')
    size, offset = struct.unpack_from('<II', tail, len(tail) - 10)
    total = size + offset + 22
    wanted = {f'{subject}/{kind}/clean/SeatedLegStretchR{rep}{subject}.amc'
              for kind in ('marker', 'marker-less') for rep in (1, 3)}
    directory = blocks(url, offset, total)
    if len(directory) != size + 22:
        raise ValueError('Unexpected ZIP directory length')
    with zipfile.ZipFile(io.BytesIO(directory)) as archive:
        entries = [item for item in archive.infolist() if item.filename in wanted]
    if len(entries) != 4 or {i.filename for i in entries} != wanted:
        raise ValueError(f'Incomplete index for {subject} ({total} bytes)')
    hashes = {}
    for entry in entries:
        path = root / (entry.filename.split('/')[1] + '-' + Path(entry.filename).name)
        data = path.read_bytes() if path.exists() else b''
        if len(data) != entry.file_size or zlib.crc32(data) != entry.CRC:
            start = offset + entry.header_offset
            block = blocks(url, start, start + entry.compress_size + 1024)
            name, extra = struct.unpack_from('<HH', block, 26)
            if block[:4] != b'PK\x03\x04' or block[30:30+name] != entry.filename.encode():
                raise ValueError('Unexpected archive member')
            pos = 30 + name + extra
            data = block[pos:pos+entry.compress_size]
            if entry.compress_type == zipfile.ZIP_DEFLATED:
                data = zlib.decompress(data, -15)
            if len(data) != entry.file_size or zlib.crc32(data) != entry.CRC:
                raise ValueError('Failed CRC check')
            path.write_bytes(data)
        hashes[path.name] = hashlib.sha256(data).hexdigest()
    return hashes


if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve()
    if Path(__file__).resolve().parents[1] in (root, *root.parents):
        raise ValueError('Use a private directory outside the repository')
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        records = pool.map(lambda i: download(root, i), range(1, 11))
        manifest = {name: digest for record in records for name, digest in record.items()}
    (root / 'ulred-sha256.json').write_text(json.dumps(manifest, sort_keys=True, indent=2))
