import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angle, createCounter, createMeasurement, rules } from '../js/measurement.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { assess, symptoms } = require('../js/rules.js');
const vertex = { x: 0, y: 0 };

test('angle accounts for non-square video and rejects zero-length limbs', () => {
  assert.equal(angle({ x: 0, y: 1 }, vertex, { x: 1, y: 0 }), 90);
  assert.equal(angle(vertex, vertex, { x: 1, y: 0 }), null);
  assert.ok(angle({ x: 1, y: 1 }, vertex, { x: 1, y: 0 }, 2) < 45);
});

for (const [name, rule, rest, target] of [
  ['elbow', rules.elbow, 160, 55], ['knee', rules.knee, 95, 165]
]) {
  test(name + ' requires a full cycle, tolerates jitter and resets after tracking loss', () => {
    const counter = createCounter(rule);
    assert.equal(counter.step(target, 0, false), null);
    assert.equal(counter.step(rest, 100, false), null);
    assert.equal(counter.step(target, 200, false), null);
    assert.equal(counter.step(target, 500, false), null);
    assert.deepEqual(counter.step(rest, 1200, false), { flags: [] });
    assert.equal(counter.step(rest, 1250, false), null);
    counter.step(target, 1300, false);
    counter.reset();
    assert.equal(counter.step(rest, 1500, false), null);
  });

  test(name + ' records short amplitude, speed and probable compensation separately', () => {
    const counter = createCounter(rule);
    counter.step(rest, 0, false);
    counter.step(rule.rest + rule.direction*rule.minimum, 100, true);
    assert.deepEqual(counter.step(rest, 450, false), { flags: ['amplitude', 'speed', 'compensation'] });
  });
}

test('quality gate checks both sides, frame continuity, image boundaries and visibility', () => {
  for (const side of ['left', 'right']) {
    const track = createMeasurement(rules.knee, side);
    const points = [{ x: .4, y: .12, visibility: .95 }];
    const [hip, knee, ankle, shoulder] = rules.knee.joints[side];
    for (const [i,x,y] of [[hip,.4,.5], [knee,.55,.5], [ankle,.55,.8], [shoulder,.4,.2]]) {
      points[i] = { x,y,visibility:.95 };
    }
    for (const time of [0, 80, 160]) assert.equal(track.sample(points, 1, time).value, undefined);
    assert.equal(track.sample(points, 1, 240).value, 90);
    points[ankle].visibility = .3;
    assert.equal(track.sample(points, 1, 320).value, undefined);
    points[ankle].visibility = .95;
    for (const time of [400, 480, 560]) assert.equal(track.sample(points, 1, time).value, undefined);
    assert.equal(track.sample(points, 1, 640).value, 90);
    assert.equal(track.sample(points, 1, 1200).value, undefined);
    points[shoulder].y = -.02;
    assert.match(track.sample(points, 1, 1280).message, /未完整入镜/);
    points[0].y = -.04;
    assert.match(track.sample(points, 1, 1360).message, /头部或训练侧脚踝/);
    assert.equal(track.stats.usable, 2);
    assert.equal(track.stats.reps, 0);
  }
});

test('pre-training safety rules preserve all branches and block danger symptoms', () => {
  assert.equal(assess(1,2,'none').band, 'low');
  assert.equal(assess(4,2,'none').band, 'mid');
  assert.equal(assess(1,6,'none').band, 'mid');
  assert.equal(assess(7,2,'none').band, 'high');
  for (const symptom of symptoms.filter(item => item !== 'none')) {
    assert.equal(assess(0,0,symptom).band, 'high');
  }
  assert.match(assess(0,0,'urgent').rule, /急救/);
});
