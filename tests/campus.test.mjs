import test from 'node:test';
import { diagnoseTrial } from '../research/diagnose-knee.mjs';
import { createKneeFeedback, describeAttempts } from '../js/knee-feedback.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { simulate } from '../js/demo-trial.mjs';
import { createCycleTrial } from '../js/knee-cycle-d.mjs';

test('D only completes a cycle after return and distinguishes short and interrupted motion',()=>{
  const frames = simulate('complete');
  assert.equal(frames[24].counts[3],0);
  assert.deepEqual(frames.at(-1).counts,[1,1,1,1]);
  assert.deepEqual(frames.at(-1).flags,[]);
  assert.ok(simulate('short').at(-1).short);
  assert.equal(simulate('short').at(-1).counts[3],0);
  const missing = simulate('occluded');
  assert.equal(missing[24].results[3].code,'occluded');
  assert.equal(missing.at(-1).counts[3],0);
  const trial = createCycleTrial('right');
  for (const frame of frames) {
    if (frame.time===2500) trial.interrupt();
    trial.sample(frame.points,1,frame.time);
  }
  assert.equal(trial.stats.reps,0);
});

test('D flags sustained movements and speed separately from complete counts',()=>{
  for (const [scene,flag] of Object.entries({torso:'torso',thigh:'compensation',fast:'speed',bilateral:'bilateral'})) {
    const result = simulate(scene).at(-1);
    assert.equal(result.counts[3],1);
    assert.deepEqual(result.flags,[flag]);
  }
});

const read = name=>JSON.parse(readFileSync(new URL('../research/results-'+name+'.json',import.meta.url)));
test('four-way comparison preserves historical readings and event denominators',()=>{
  const campus = read('campus');
  const rehab = read('adaptive-rehab24');
  const groups = [[campus.rehab24.video,rehab.video]];
  for (const split of ['development','test']) {
    const key = split+'-knee';
    groups.push([campus.ulred[split],read('ulred')[split]],
      [campus.clemente[key],read('adaptive-clemente')[key]],
      [campus.rehab24.skeleton[key],rehab.skeleton[key]]);
  }
  for (const [current,prior] of groups) {
    assert.equal(current.frames,prior.frames);
    assert.equal(current.expected,prior.expected);
    for (const mode of ['A','B','C']) assert.deepEqual(current[mode],prior[mode]);
    assert.equal(current.D.usable,current.C.usable);
    assert.deepEqual(current.D.common,current.C.common);
    assert.deepEqual(current.D.rejected,current.C.rejected);
  }
});

test('live B observer identifies discarded attempts once and never promotes a peak to a count',()=>{
  for (const scene of ['complete','short','occluded','torso']) {
    const observer = createKneeFeedback();
    const views = simulate(scene).map(f=>observer.sample(f.results[1]));
    assert.equal(views[0].step,0);
    assert.equal(observer.tally.short,Number(scene==='short'));
    assert.equal(observer.tally.signal,Number(scene==='occluded'));
    if (scene==='complete') {
      assert.equal(views[24].step,2);
      assert.ok(views.some(v=>v.step===3));
      assert.match(views.at(-1).text,/记录一次/);
    }
    if (scene==='occluded') assert.match(describeAttempts(observer.tally),/追踪中断 1 次/);
  }
  const observer = createKneeFeedback();
  for (const f of simulate('complete').slice(0,25)) observer.sample(f.results[1]);
  observer.interrupt();
  observer.interrupt();
  assert.equal(observer.tally.interrupted,1);
});
test('development miss audit partitions all unmatched peaks without changing counts',()=>{
  const {diagnostic:diag,ulred:prior}=read('campus');
  assert.equal(diag.manifestSHA256,prior.manifestSHA256);
  assert.equal(diag.split,'development');
  assert.equal(diag.hits,prior.development.D.events.tp);
  assert.equal(diag.extra,prior.development.D.events.fp);
  assert.equal(Object.values(diag.misses).reduce((a,b)=>a+b,0),prior.development.D.events.fn);
  const frames=type=>simulate(type).map(f=>f.points);
  assert.deepEqual(diagnoseTrial(frames('complete'),[2400],'right'),{hits:1,extra:0,misses:[],calibrationMisses:[]});
  assert.deepEqual(diagnoseTrial(frames('occluded'),[2400],'right').misses,['occluded']);
  assert.deepEqual(diagnoseTrial(frames('short'),[2400],'right').misses,['belowAmplitude']);
});

test('the lab shows B feedback from actual samples, including loss and subthreshold return',()=>{
  assert.match(simulate('occluded').at(-1).training.text,/追踪中断/);
  assert.match(simulate('short').at(-1).training.text,/不计次/);
  assert.match(simulate('complete').at(-1).training.text,/记录一次/);
  const observer = createKneeFeedback();
  for (const f of simulate('complete').slice(0,25)) observer.sample(f.results[1]);
  observer.interrupt('unfinished');
  observer.interrupt();
  assert.deepEqual(observer.tally,{short:0,signal:0,interrupted:0,unfinished:1});
});

test('calibration miss subgroups add up to all development calibration misses',()=>{
  const d = read('campus').diagnostic;
  const total = Object.entries(d.misses).filter(([key])=>key.startsWith('calibration_'))
    .reduce((n,[,v])=>n+v,0);
  assert.equal(Object.values(d.calibrationMisses).reduce((a,b)=>a+b,0),total);
});

test('video and its matched skeleton keep all four algorithms on exactly the same windows',()=>{
  const {video,matchedSkeleton}=read('campus').rehab24;
  for (const key of ['windows','frames','people','recordings']) assert.equal(video[key],matchedSkeleton[key]);
  for (const group of [video,matchedSkeleton]) {
    for (const mode of ['A','B','C','D']) {
      const entry = group[mode];
      assert.equal(entry.usable+Object.values(entry.rejected).reduce((a,b)=>a+b,0),group.frames);
    }
  }
});
