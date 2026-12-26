import test from 'node:test';
import assert from 'node:assert/strict';
import { angle, createMeasurement, rules } from '../js/measurement.mjs';

function rig({ side = 'left', mirror = false, dt = 100, aspect = 1.6, ...options } = {}) {
  const measurement = createMeasurement(rules.knee, side, { mode: 'B', ...options });
  let time = -dt;
  function frame(deg = 90, { trunk = 0, thigh = 0, edit, at = time + dt, width = aspect } = {}) {
    const points = [];
    const [hip,knee,ankle,shoulder] = rules.knee.joints[side];
    const put = (index,x,y) => {
      points[index] = { x: .5 + (mirror ? -x : x) / aspect, y, visibility: .95 };
    };
    put(0,0,.1);
    const rad = Math.PI / 180;
    const x = .18 * Math.cos(thigh * rad), y = .5 + .18 * Math.sin(thigh * rad);
    for (const i of [11,12]) put(i,.26 * Math.sin(trunk * rad),.5 - .26 * Math.cos(trunk * rad));
    for (const i of [23,24]) put(i,0,.5);
    put(knee,x,y);
    put(ankle,x + .18 * Math.cos((180 - deg + thigh)*rad),y + .18 * Math.sin((180 - deg + thigh)*rad));
    edit?.(points, { hip,knee,ankle,shoulder });
    time = at;
    return measurement.sample(points, width, at);
  }
  function run(ms, deg, pose) {
    let result;
    for (let t = 0; t < ms; t += dt) result = frame(deg, pose);
    return result;
  }
  function cycle(pose) {
    for (const deg of [110,130,150,165]) frame(deg,pose);
    run(600,165,pose);
    for (const deg of [145,125,105]) frame(deg);
    run(700,90);
  }
  return { ...measurement, frame, run, cycle };
}

test('geometry endpoints, finite coordinates and aspect', () => {
  const center = {x:0,y:0}, a = {x:1,y:0};
  assert.equal(angle(a,center,a),0);
  assert.equal(angle(a,center,{x:0,y:1}),90);
  assert.equal(angle(a,center,{x:-1,y:0}),180);
  for (const aspect of [0,-1,NaN,Infinity]) assert.equal(angle(a,center,a,aspect),null);
  for (const point of [undefined,center,{x:NaN,y:1}]) assert.equal(angle(point,center,a),null);
});

test('B calibrates by elapsed time, median and MAD, and retains unrounded angles', () => {
  const m = rig();
  m.frame(94);
  assert.equal(m.run(700,90).value,undefined);
  assert.equal(m.frame().value,90);
  assert.equal(m.stats.calibrations[0].value,90);
  assert.equal(m.stats.calibrations[0].mad.value,0);
  const step = m.frame(110);
  assert.ok(Math.abs(step.rawAngleDeg - 110) < 1e-8);
  assert.ok(Math.abs(step.filteredAngleDeg - (110-20/Math.E)) < .01);
  assert.equal(step.filteredAngleDeg + step.flexionDeg,180);
  assert.equal(m.stats.setupMs,800);
  assert.equal(m.stats.activeMs,100);
  assert.equal(m.stats.activeFrames,2);
});

test('B rejects invalid time, geometry, view, framing, occlusion, scale, jumps and gaps', () => {
  for (const [code, options, deg] of [
    ['timestamp',{at:800}], ['timestamp',{at:NaN}], ['timestamp',{at:600}],
    ['geometry',{width:NaN}], ['framing',{width:1}], ['gap',{at:1200}], ['jump',{},155],
    ['occluded',{edit:p=>p[25].visibility=Infinity}], ['cropped',{edit:p=>p[27].y=NaN}],
    ['frontal',{edit:p=>p[12].x=.8}], ['projection',{edit:p=>p[27].y=.82}],
    ['projection',{edit:p=>p[11].y=.15}]
  ]) {
    const m = rig();
    m.run(900,90);
    const result = m.frame(deg,options);
    assert.equal(result.code,code);
    assert.equal(result.qualityStatus,'unavailable');
    assert.equal(result.rawAngleDeg,undefined);
    assert.equal(result.value,undefined);
    assert.equal(m.stats.reps,0);
  }
});

for (const side of ['left','right']) {
  for (const dt of [50,100,200]) test('B full cycle, jitter and mirror at ' + 1000/dt + ' fps ' + side, () => {
    for (const mirror of [true,false]) {
      const m = rig({side,mirror,dt});
      m.run(1100,90);
      for (const deg of [93,89,99,100,93,92,90]) m.frame(deg);
      m.cycle();
      assert.equal(m.stats.reps,1);
      assert.equal(m.stats.clean,1);
      const [cycle] = m.stats.cycles;
      assert.ok(cycle.peakMs > cycle.startMs && cycle.peakMs < cycle.endMs);
      assert.ok(cycle.returnDeg <= 94 && cycle.excursionDeg > 70);
    }
  });
}

test('sustained events overlap without double counting and are separate from short excursions', () => {
  for (const [pose,flags] of [[{trunk:17},['torso']],[{thigh:28},['compensation']],
    [{trunk:18,thigh:30},['torso','compensation']]]) {
    const m = rig();
    m.run(1000,90);
    m.cycle(pose);
    assert.equal(m.stats.reps,1);
    assert.equal(m.stats.clean,0);
    const [cycle] = m.stats.cycles;
    assert.deepEqual(cycle.flags,flags);
    assert.ok(cycle.compensationDurationMs > 0 && cycle.compensationDurationMs <= cycle.durationMs);
    assert.equal(cycle.compensationDurationMs,Math.max(cycle.trunkDurationMs,cycle.thighDurationMs));
  }
  const m = rig();
  m.run(1000,90);
  m.frame(110,{trunk:16,thigh:27});
  m.cycle();
  assert.equal(m.stats.clean,1);
});

test('unknown view and explicit targets gate passing independently', () => {
  const m = rig({target:{source:'personal',deg:80}});
  m.run(1000,90);
  m.cycle({edit:p=>delete p[12]});
  assert.deepEqual(m.stats.cycles[0].flags,['amplitude','measurement']);
  assert.ok(m.stats.cycles[0].qualityCoverage < 1);
  const unknown = rig();
  assert.equal(unknown.run(1000,90,{edit:p=>delete p[24]}).qualityStatus,'uncertain');
  unknown.cycle();
  assert.equal(unknown.stats.clean,0);
});

test('fast cycle flagged and half cycles never bridge a loss, pause or recalibration', () => {
  const m = rig({dt:50});
  m.run(1000,90);
  for (const deg of [115,140,160,150,130,110,90]) m.frame(deg);
  m.run(600,90);
  assert.deepEqual(m.stats.cycles[0].flags,['speed']);
  for (const pause of [true,false]) {
    const track = rig();
    track.run(1000,90);
    for (const deg of [110,130,150,165]) track.frame(deg);
    if (pause) track.interrupt();
    else track.frame(165,{edit:p=>p[25].visibility=.1});
    assert.equal(track.frame(110).value,undefined);
    track.run(1500,90);
    assert.equal(track.stats.calibrations.length,2);
    assert.equal(track.stats.reps,0);
    assert.ok(track.stats.activeFrames > track.stats.activeUsableFrames);
    track.cycle();
    assert.equal(track.stats.reps,1);
  }
});

test('same 10 Hz step exposes A and B filter delay without changing the reference', t => {
  for (const mode of ['A','B']) {
    const m = rig({ mode });
    m.run(1200,90);
    const samples = Array.from({length:8},() => m.frame(110));
    const delayMs = samples.findIndex(r => r.filteredAngleDeg >= 108) * 100;
    assert.equal(delayMs,mode === 'A' ? 500 : 200);
    t.diagnostic(mode + ' step 90 to 110 deg, time from first changed sample to 108 deg: ' + delayMs + ' ms');
  }
});

test('soft projection uncertainty is distinct from hard failure and does not change history', () => {
  const m = rig();
  m.run(1000,90);
  const soft = m.frame(90,{edit:points=>points[27].y=.716});
  assert.equal(soft.qualityStatus,'uncertain');
  assert.equal(soft.value,90);
  assert.ok(soft.limbRatioChange > .15 && soft.limbRatioChange < .3);
  assert.equal(m.frame().qualityStatus,'good');
  assert.equal(m.stats.calibrations.length,1);
});

test('B filter follows elapsed time across irregular sampling and exposes sensitivity to tau', () => {
  for (const tauMs of [70,100,160]) {
    const m = rig({config:{tauMs}});
    m.run(900,90);
    for (const at of [870,1010,1050,1220]) {
      const frame = m.frame(110,{at});
      const expected = 110 - 20*Math.exp(-(at-800)/tauMs);
      assert.ok(Math.abs(frame.filteredAngleDeg - expected)<1e-8);
    }
  }
  assert.throws(()=>rig({config:{tauMs:0}}));
});
