"""Build a local-only Mac rehearsal copy with pinned MediaPipe assets outside Git."""
import base64
import json
import hashlib
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '项目材料' / '校赛演示版'
SITE = OUT / 'site'
CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/'
MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/'
HASHES = {'pose_landmarker_lite.task': '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
 'vision_bundle.mjs': '3252b10e0fd26c4095e4b6ee545c1c898120b3a3813388ecd4876abe6f1399a9',
 'wasm/vision_wasm_internal.js': '4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb',
 'wasm/vision_wasm_internal.wasm': 'f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7',
 'wasm/vision_wasm_nosimd_internal.js': '927def7b465c51b86e4b3060f93646aca4e27121f4b8fc0483786e407ea9cf1f',
 'wasm/vision_wasm_nosimd_internal.wasm': '3821ea9b1f7fb8c549ef2a064ef5c85750bf375c545a49fd6eea0df44a95f1f4'}


def vendor():
    for name, expected in HASHES.items():
        path = SITE / 'vendor' / name
        path.parent.mkdir(exist_ok=True, parents=True)
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == expected:
            continue
        url = (MODEL if name.endswith('.task') else CDN) + name
        temp = path.with_suffix('.partial')
        subprocess.run(['curl','-fsSL','--retry','2','--max-time','120',url,'-o',temp], check=True)
        if hashlib.sha256(temp.read_bytes()).hexdigest() != expected:
            raise ValueError('Unexpected resource ' + name)
        temp.replace(path)


def standalone(page):
    # Resolve the lab's static module graph in memory for file:// and offline use.
    imports = {}
    for name in ['knee-assessment','measurement','knee-feedback','knee-cycle-d','demo-trial','lab']:
        source = (ROOT / 'js' / (name + '.mjs')).read_text()
        for key in imports:
            source = source.replace("'./" + key + "?v=2.1.0'", "'" + key + "'")
            source = source.replace("'./" + key + "'", "'" + key + "'")
        imports[name+'.mjs'] = 'data:text/javascript;base64,' + base64.b64encode(source.encode()).decode()
    result = (ROOT / 'research/results-campus.json').read_text()
    lab = page[page.index('<section id="lab"'):page.index('<section id="vision"')]
    lab = lab.replace('class="view"', 'class="view active"')
    lab = lab.replace('./research/results-campus.json','data:application/json;base64,' +
                      base64.b64encode(result.encode()).decode()).replace(' download>', ' download="results-campus.json">')
    html = f'''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>复行智伴 · 运动分析实验室</title><style>{(ROOT / 'styles.css').read_text()}</style>
<main class="main"><header class="top"><h1>复行智伴 · 运动分析实验室</h1></header>
<button hidden id="labNav"></button>{lab}</main>
<script id="labEmbedded" type="application/json">{result}</script>
<script type="importmap">{json.dumps(dict(imports=imports))}</script>
<script type="module">import 'lab.mjs';</script></html>'''
    (OUT / '双击演示 · 运动分析实验室.html').write_text(html)


def build():
    vendor()
    for folder in ('js','research'):
        (SITE / folder).mkdir(exist_ok=True)
    for file in (ROOT / 'js').glob('*.mjs'):
        shutil.copy(file, SITE / 'js')
    for file in ['styles.css','js/app.js','js/rules.js','research/results-campus.json']:
        shutil.copy(ROOT / file,SITE / file)
    page = (ROOT / 'index.html').read_text().replace('<html lang="zh-CN">','<html lang="zh-CN" data-local-model>')
    page = page.replace('首次启动需要联网下载模型。','演示版从本机加载 MediaPipe Lite 模型。')
    (SITE / 'index.html').write_text(page)
    standalone(page)
    launcher = OUT / '启动复行智伴.command'
    launcher.write_text('''#!/bin/zsh
cd -- "${0:A:h}" || exit 1
exec python3 - <<'RUN'
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
import webbrowser
import errno
from pathlib import Path
url = 'http://127.0.0.1:8793/#demo'
try:
    server = ThreadingHTTPServer(('127.0.0.1', 8793), partial(SimpleHTTPRequestHandler, directory='site'))
except OSError as exc:
    if exc.errno != errno.EADDRINUSE:
        raise
    # Do not change origin silently. A different port would hide existing local records.
    import http.client
    site = http.client.HTTPConnection('127.0.0.1',8793,timeout=2)
    try:
        site.request('GET','/index.html')
        reply = site.getresponse()
        target = Path('site/index.html').read_bytes()
        if reply.status==200 and reply.read(len(target)+1)==target:
            webbrowser.open(url)
            raise SystemExit(0)
    except (OSError,http.client.HTTPException):
        pass
    finally:
        site.close()
    raise SystemExit('本机 8793 端口已占用。请关闭冲突服务后重试，或双击演示 HTML。')
print('复行智伴 V2.3 · 保持此窗口打开，按 Control+C 结束演示。', url, flush=True)
webbrowser.open(url)
try:
    server.serve_forever()
except KeyboardInterrupt:
    server.server_close()
RUN
''')
    launcher.chmod(0o755)


if __name__ == '__main__':
    build()
