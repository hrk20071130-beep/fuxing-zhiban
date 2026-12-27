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
    assert.deepEqual(counter.step(rest, 1200, false).flags, []);
    assert.equal(counter.step(rest, 1250, false), null);
    counter.step(target, 1300, false);
    counter.reset();
    assert.equal(counter.step(rest, 1500, false), null);
  });

  test(name + ' records short amplitude, speed and probable compensation separately', () => {
    const counter = createCounter(rule);
    counter.step(rest, 0, false);
    counter.step(rule.rest + rule.direction*rule.minimum, 100, true);
    assert.deepEqual(counter.step(rest, 450, false).flags, ['amplitude', 'speed', 'compensation']);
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
    for (const time of [0, 80, 160, 240, 320, 400]) assert.equal(track.sample(points, 1, time).value, undefined);
    assert.equal(track.sample(points, 1, 480).value, 90);
    points[ankle].visibility = .3;
    assert.equal(track.sample(points, 1, 560).code, 'occluded');
    points[ankle].visibility = .95;
    for (const time of [640, 720, 800, 880, 960, 1040]) assert.equal(track.sample(points, 1, time).value, undefined);
    assert.equal(track.sample(points, 1, 1120).value, 90);
    assert.equal(track.sample(points, 1, 1600).value, undefined);
    points[shoulder].y = -.02;
    assert.match(track.sample(points, 1, 1680).message, /未完整入镜/);
    points[0].y = -.04;
    assert.match(track.sample(points, 1, 1760).message, /头部或训练侧脚踝/);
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


test('seated knee flags sustained torso tilt separately and counts a valid return', () => {
  const track = createMeasurement(rules.knee, 'left');
  const points = [];
  for (const [i,x,y] of [[0,.4,.15], [11,.4,.29], [23,.4,.5], [25,.58,.5], [27,.58,.68]]) {
    points[i] = { x,y,visibility:.95 };
  }
  let time = 0;
  const sample = () => track.sample(points, 1, time += 80);
  for (let i = 0; i < 7; i++) sample();
  assert.equal(track.stats.min, 90);
  const move = value => {
    const radians = (180-value) * Math.PI/180;
    points[27].x = .58+.18*Math.cos(radians);
    points[27].y = .5+.18*Math.sin(radians);
    return sample();
  };
  points[11].x = .467;
  assert.equal(move(108).torsoCompensation, false);
  move(126);
  move(144);
  move(162);
  assert.equal(move(165).torsoCompensation, true);
  for (let i = 0; i < 9; i++) move(165);
  points[11].x = .4;
  let rep;
  for (const value of [146,130,112,94,90,90,90,90,90]) rep = move(value).rep || rep;
  assert.ok(rep.flags.includes('torso'));
  assert.equal(track.stats.flags.compensation, 0);
  assert.equal(track.stats.flags.torso, 1);

  points[12] = { x:.67, y:.29, visibility:.95 };
  assert.equal(sample().code, 'frontal');
  assert.equal(track.stats.rejected.frontal, 1);
  delete points[12];
  assert.equal(track.sample(null, 1, time + 80, true).code, 'video_stalled');
  assert.equal(sample().value, undefined);
});

test('each added repetition mode uses its own landmarks and return thresholds', () => {
  const configurations = [
    {
      id: 'seated-flexion', values: [125, 110, 95, 75, 68], joints: value => {
        const rad = (180-value)*Math.PI/180;
        return [[.4,.5],[.58,.5],[.58+.18*Math.cos(rad),.5+.18*Math.sin(rad)],[.4,.25]];
      }
    },
    {
      id: 'straight-leg-raise', values: [176, 156, 142, 126, 120], joints: value => {
        const rad = (180-value)*Math.PI/180;
        return [[.24,.7],[.42,.7],[.42+.18*Math.cos(rad),.7-.18*Math.sin(rad)],
          [.42+.36*Math.cos(rad),.7-.36*Math.sin(rad)]];
      }
    },
    {
      id: 'ankle-pump', values: [112, 100, 87, 75, 67], joints: value => {
        const rad = value*Math.PI/180;
        return [[.5,.46],[.5,.66],[.5+.07*Math.sin(rad),.66-.07*Math.cos(rad)],[.34,.46]];
      }
    }
  ];
  for (const {id, values, joints} of configurations) {
    for (const side of ['left', 'right']) {
      const rule = rules[id];
      const track = createMeasurement(rule, side);
      let time = 0;
      const sequence = [values[0], ...values.slice(1), ...values.slice().reverse()];
      for (const value of sequence) {
        const points = [{ x: .2, y: .3, visibility: .95 }];
        joints(value).forEach(([x,y], i) => { points[rule.joints[side][i]] = { x,y,visibility:.95 }; });
        for (let repeat = 0; repeat < 8; repeat++) track.sample(points, 1, time += 85);
      }
      assert.equal(track.stats.reps, 1, id + ' ' + side);
      assert.equal(track.stats.flags.amplitude, 0, id);
    }
  }
});

test('wall hold counts only valid consecutive frames and preserves longest separate interval', () => {
  const track = createMeasurement(rules['wall-hold'], 'left');
  const points = [];
  for (const [i,x,y] of [[0,.4,.15],[11,.4,.27],[23,.4,.5],[25,.56,.5],[27,.59,.72]]) {
    points[i] = { x,y,visibility:.95 };
  }
  for (let t = 0; t <= 900; t += 100) track.sample(points, 1, t);
  assert.equal(track.stats.holdMs, 600);
  assert.equal(track.stats.bestHoldMs, 600);
  assert.equal(track.sample(null, 1, 1000).code, 'no_pose');
  for (let t = 1100; t <= 1600; t += 100) track.sample(points, 1, t);
  assert.equal(track.stats.holdMs, 800);
  assert.equal(track.stats.bestHoldMs, 600);
  assert.equal(track.stats.reps, 0);
});

function adaptiveTrial(mode = 'C') {
  const track = createMeasurement(rules.knee, 'right', { mode });
  const points = [];
  for (const [i,x,y] of [[0,.4,.12],[12,.4,.24],[24,.4,.5],[26,.58,.5]]) {
    points[i] = { x,y,visibility:.95 };
  }
  let time = -100;
  const sample = (value, visibility = .95) => {
    const rad = (180-value)*Math.PI/180;
    points[28] = { x:.58+.18*Math.cos(rad), y:.5+.18*Math.sin(rad), visibility };
    return track.sample(points,1,time+=100);
  };
  const repeat = (value, count) => {
    let result;
    for (let i = 0; i < count; i++) result = sample(value);
    return result;
  };
  return { track,sample,repeat };
}

test('C calibrates at a stable 118° seated rest and requires a full return', () => {
  const { track, sample, repeat } = adaptiveTrial();
  const historical = adaptiveTrial('B');
  assert.equal(historical.repeat(118,12).code,'setup');
  assert.equal(repeat(165,8).code,'calibration_posture');
  sample(144);
  sample(130);
  assert.equal(repeat(118,8).value,118);
  assert.equal(track.stats.calibrations.length,1);
  for (const angle of [131,145,157,168]) sample(angle);
  repeat(168,5);
  assert.equal(track.stats.reps,0);
  for (const angle of [153,140,128,118]) sample(angle);
  repeat(118,8);
  assert.equal(track.stats.reps,1);
});

test('C discards interrupted movement and requires renewed calibration', () => {
  const { track, sample, repeat } = adaptiveTrial();
  repeat(118,8);
  for (const angle of [131,145,157,168]) sample(angle);
  assert.equal(sample(168,.2).code,'occluded');
  assert.equal(repeat(168,8).code,'calibration_posture');
  for (const angle of [153,140,128,118]) sample(angle);
  repeat(118,8);
  assert.equal(track.stats.calibrations.length,2);
  assert.equal(track.stats.reps,0);
});
