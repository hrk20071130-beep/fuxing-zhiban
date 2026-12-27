"""Download only the selected REHAB24-6 archive members to a private directory."""
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import zipfile
import zlib

BASE = 'https://zenodo.org/records/13305826/files/'
ARCHIVES = {'2d_joints.zip': 693401748, '3d_joints.zip': 551298977, 'videos.zip': 2651613914}
SMALL = {'Segmentation.csv': '90b8fbd7445dd050bf27b17126c78fbe',
         'Segmentation.txt': '5f2a5b886c6f794f03e1a8f642738c86',
         'joints_names.txt': '3f04a37cce43086b1ea1fa49f1e4514f'}


def fetch(name, span=None):
    command = ['curl', '-fsSL', '--max-time', '240', '--retry', '3']
    if span:
        command += ['--range', span]
    return subprocess.check_output(command + [BASE + name])


def selected(name):
    if name.startswith('Ex6/'):
        if name.endswith('.mp4'):
            return name == 'Ex6/PM_126-Camera18-30fps-transposed.mp4'
        return (
            name.endswith('-30fps.npy') and '-c17-' not in name)
    return name.startswith('Ex3/') and name.endswith('-30fps.npy') and '-c18-' not in name


def download(root, video):
    if Path(__file__).resolve().parents[1] in (root, *root.parents):
        raise ValueError('Choose a private directory outside the repository')
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name, digest in SMALL.items():
        data = fetch(name)
        if hashlib.md5(data).hexdigest() != digest:
            raise ValueError(name)
        (root / name).write_bytes(data)

    jobs = []
    for name, size in ARCHIVES.items():
        if name == 'videos.zip' and not video:
            continue
        tail = fetch(name, '-65536')
        if len(tail) != 65536:
            raise ValueError('Expected a partial response')
        with zipfile.ZipFile(io.BytesIO(tail)) as archive:
            for item in archive.infolist():
                if selected(item.filename):
                    jobs.append((name, size - len(tail) + item.header_offset, item))

    def extract(job):
        name, offset, item = job
        path = root / Path(item.filename).name
        if not path.exists() or zlib.crc32(path.read_bytes()) != item.CRC:
            data = fetch(name, f'{offset}-{min(ARCHIVES[name]-1, offset+item.compress_size+1024)}')
            if data[:4] != b'PK\x03\x04':
                raise ValueError('Missing ZIP member header')
            start = 30 + int.from_bytes(data[26:28],'little') + int.from_bytes(data[28:30],'little')
            payload = data[start:start+item.compress_size]
            if item.compress_type == zipfile.ZIP_DEFLATED:
                payload = zlib.decompress(payload, -15)
            if len(payload) != item.file_size or zlib.crc32(payload) != item.CRC:
                raise ValueError('CRC mismatch ' + path.name)
            path.write_bytes(payload)
        print(path.name, flush=True)
        return path.name, hashlib.sha256(path.read_bytes()).hexdigest()

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        hashes = dict(executor.map(extract, jobs))
    if len(hashes) != 38 + int(video):
        raise ValueError('Incomplete selection')
    (root / 'sha256.json').write_text(json.dumps(hashes, indent=2, sort_keys=True))


if __name__ == '__main__':
    download(Path(sys.argv[1]).resolve(), '--video' in sys.argv[2:])
