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
