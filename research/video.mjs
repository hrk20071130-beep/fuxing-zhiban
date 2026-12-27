// Optional offline inference. Install Playwright separately from the static application.
import { createRequire } from 'node:module';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(process.argv[2]);
const repo = realpathSync(fileURLToPath(new URL('..',import.meta.url)));
if (root === repo || root.startsWith(repo + sep)) throw Error('Use a private directory outside the repository');
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.REHAB_CHROME });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', error => console.error(error.message));
  // Use the app's pinned loader. The private file becomes accessible only after going offline.
  const source = readFileSync(new URL('../js/camera.mjs',import.meta.url),'utf8');
  const loader = source.slice(0,source.indexOf('export function createCamera'));
  await page.setContent('<input type="file"><video muted playsinline></video>');
  await page.addScriptTag({content: loader});
  await page.evaluate(async () => { window.pose = (await loadModel()).model; });
  await context.setOffline(true);
  await page.route('https://**',route => route.abort());
  await page.route('http://**',route => route.abort());
  await page.setInputFiles('input',join(root,'PM_126-Camera18-30fps-transposed.mp4'));
  const info = await page.evaluate(async () => {
    const video = document.querySelector('video');
    video.src = URL.createObjectURL(document.querySelector('input').files[0]);
    await new Promise((resolve,reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(Error(video.error.message));
    });
    return { width: video.videoWidth, height: video.videoHeight, frames: Math.round(video.duration*30) };
  });
  console.log(browser.version(), info);
  if (info.width !== 1080 || info.height !== 1920 || info.frames !== 3402) throw Error('Unexpected video');
  const samples = [];
  for (let start = 0; start < info.frames; start += 150) {
    const batch = await page.evaluate(async ({start,end}) => {
      const video = document.querySelector('video');
      const result = [];
      for (let frame=start; frame<end; frame+=3) {
        await new Promise((resolve,reject) => {
          video.onseeked = resolve;
          video.onerror = () => reject(Error('seek failed'));
          video.currentTime = (frame+.5)/30;
        });
        const points = window.pose.detectForVideo(video,frame*1000/30).landmarks[0];
        const selected = {};
        for (const i of [0,11,12,23,24,25,27]) {
          if (!points?.[i]) continue;
          const {x,y,visibility} = points[i];
          selected[i] = {x,y,visibility};
        }
        result.push([frame,points ? selected : null]);
      }
      return result;
    },{ start, end:Math.min(start+150,info.frames) });
    samples.push(...batch);
  }
  await page.evaluate(() => window.pose.close());
  writeFileSync(join(root,'video-local.json'),JSON.stringify({ ...info, samples }),{mode:0o600});
  console.log('Sampled frames',samples.length);
} finally {
  await browser.close();
}
