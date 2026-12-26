import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReplay, replaySegments, replayCsv } from '../js/replay.mjs';

test('knee replay records the completed cycle peak at peak time and breaks at loss and pauses', () => {
  const replay = createReplay();
  replay.sample({ value: 92, visibility: .8 }, 100);
  replay.sample({ value: 160, visibility: .9, torsoCompensation: true }, 200);
  replay.sample({ value: 95, visibility: .8,
    rep: { peak: 160, peakAt: 200, flags: ['torso'] } }, 300);
  replay.sample({ code: 'occluded', visibility: .2 }, 400);
  replay.sample({ value: 92, visibility: .8 }, 500);
  replay.interrupt(600, 'camera_pause');
  replay.interrupt(620, 'camera_pause');
  replay.sample({ value: 94, visibility: .8 }, 800);
  replay.sample({ value: 95, visibility: .8 }, 1300);

  assert.deepEqual(replay.data.peaks, [{ ms: 100, angle: 160, flags: ['torso'] }]);
  assert.deepEqual(replaySegments(replay.data.frames).map(segment => segment.map(point => point.angle)),
    [[92,160,95], [92], [94], [95]]);
  assert.match(replayCsv(replay.data, 'left'), /sample,300,,0.200,occluded,0/);
  assert.match(replayCsv(replay.data, 'left'), /peak,100,160,,,,torso/);
});

test('bounded trace keeps summary-independent length and marks truncation', () => {
  const replay = createReplay(2);
  for (const time of [0, 70, 140]) replay.sample({ value: 95 }, time);
  assert.equal(replay.data.frames.length, 2);
  assert.equal(replay.data.truncated, true);
});
