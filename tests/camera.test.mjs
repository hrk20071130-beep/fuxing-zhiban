import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCamera } from '../js/camera.mjs';

test('close releases active resources and disposes late model and stream results', async () => {
  let request;
  globalThis.requestAnimationFrame = callback => { request = callback; return 1; };
  globalThis.cancelAnimationFrame = () => { request = null; };
  const video = { readyState: 2, videoWidth: 480, videoHeight: 640, currentTime: 0, pause() {}, async play() {} };
  const canvas = { getContext: () => ({ clearRect() {} }) };
  let closedModels = 0;
  let stoppedTracks = 0;
  let frames = 0;
  const track = { stop() { stoppedTracks++; }, addEventListener() {} };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  let load = async () => loaded;
  const loaded = { model: { close() { closedModels++; }, detectForVideo() { return { landmarks: [] }; } } };
  let constraints;
  Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true,
    value: { getUserMedia: async options => { constraints = options; return stream; } } });
  const camera = createCamera(video, canvas, () => { frames++; }, () => {}, { loadModel: () => load() });
  await camera.start({ facingMode: 'environment' });
  assert.equal(constraints.video.facingMode.ideal, 'environment');
  assert.equal(constraints.audio, false);
  request(performance.now() + 100);
  assert.equal(frames, 1);
  camera.stop();
  assert.equal(video.srcObject, null);
  assert.equal(request, null);
  assert.equal(closedModels, 1);
  assert.equal(stoppedTracks, 1);

  let releaseModel;
  load = () => new Promise(resolve => { releaseModel = resolve; });
  const pendingModel = camera.start();
  camera.stop();
  releaseModel(loaded);
  await pendingModel;
  assert.equal(closedModels, 2);
  assert.equal(stoppedTracks, 1);

  let releaseStream;
  navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { releaseStream = resolve; });
  load = async () => loaded;
  const pendingStream = camera.start();
  await Promise.resolve();
  camera.stop();
  releaseStream(stream);
  await pendingStream;
  assert.equal(closedModels, 3);
  assert.equal(stoppedTracks, 2);
  assert.equal(video.srcObject, null);
});

test('a repeated decoded frame stalls, fresh stationary frames count, denial and offline reset', async () => {
  let tick, decoded = 1;
  globalThis.requestAnimationFrame = callback => { tick = callback; return 1; };
  globalThis.cancelAnimationFrame = () => { tick = null; };
  const video = { readyState: 2, videoWidth: 640, videoHeight: 480, currentTime: 0, pause() {}, async play() {},
    getVideoPlaybackQuality: () => ({totalVideoFrames: decoded}) };
  const stream = { getTracks: () => [], getVideoTracks: () => [] };
  const events = [], states = [];
  const env = { loadModel: async () => ({ model: { close() {}, detectForVideo: () => ({landmarks: []}) } }) };
  navigator.mediaDevices.getUserMedia = async () => stream;
  const camera = createCamera(video,{getContext:()=>({clearRect(){}})},
    (points,aspect,time,event) => events.push(event?.stalled ?? false), message => states.push(message),env);
  await camera.start();
  const now = performance.now();
  tick(now+100);
  video.currentTime++;
  tick(now+200);
  tick(now+750);
  decoded++;
  tick(now+850);
  assert.deepEqual(events,[false,true,false]);
  navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied','NotAllowedError'); };
  await camera.start();
  assert.match(states.at(-1),/未获授权/);
  env.loadModel = async () => { throw Error('offline'); };
  await camera.start();
  assert.match(states.at(-1),/加载失败/);
  assert.equal(video.srcObject,null);
  assert.equal(tick,null);
});
