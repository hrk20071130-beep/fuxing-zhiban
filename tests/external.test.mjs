import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAMC, opticalSample, opticalPeaks } from '../research/ulred.mjs';

test('UL-RED resolves both AMC naming conventions and scales millimetres', () => {
  const depth = parseAMC(':DEGREES\n1\nLeftHip 0 1000 0\nRightKnee 100 500 0',.001);
  const marker = parseAMC('1\nLHip 0 1 0\nRKnee .1 .5 0',1);
  assert.deepEqual(depth,marker);
  assert.deepEqual(depth[0][26],[.1,.5,0]);
  assert.throws(()=>parseAMC('1\n3\n',1),/sequence/);
});

test('optical events exclude standing transitions, missing samples and incomplete returns', () => {
  assert.equal(opticalSample([0,2,0],[0,1,0],[0,0,0]).shank,null);
  assert.deepEqual(opticalSample([0,1,0],[1,1,0],[1,0,0]),{truth:90,shank:0});
  const signal = [0,51,null,0,45,65,20,10,70].map(shank=>({shank}));
  assert.deepEqual(opticalPeaks(signal),[20]);
});

const report = name => JSON.parse(readFileSync(new URL('../research/results-'+name+'.json',import.meta.url)));
test('external tests reconcile frames, hits and participants without counting limbs as people', () => {
  const ul = report('ulred');
  for (const group of [ul.development,ul.test]) {
    assert.equal(group.people,5);
    assert.equal(group.sideTrials,20);
    for (const mode of ['A','B','C']) {
      const {usable,rejected,events,common} = group[mode];
      assert.equal(usable+Object.values(rejected).reduce((a,b)=>a+b,0),group.frames);
      assert.equal(events.tp+events.fn,group.expected);
      assert.equal(events.tp+events.fp,events.predicted);
      assert.equal(common.n,group.A.common.n);
    }
  }
  const standing = report('standing');
  const pad = report('kneepad');
  let people = 0, trials = 0;
  for (const key of ['train','development','test']) {
    people += pad[key].people;
    trials += pad[key].trials + pad[key].nonfinite;
    for (const model of ['constant','centroid']) {
      assert.equal(pad[key][model].matrix.flat().reduce((a,b)=>a+b),pad[key].trials);
    }
    for (const joint of ['knee','elbow']) {
      const {valid,all} = standing[joint][key];
      assert.equal(valid.raw.n,valid.calibrated.n);
      assert.ok(valid.raw.n<=all.raw.n);
      assert.equal(all.people,key==='train' ? 18 : 6);
    }
  }
  assert.equal(people,29);
  assert.equal(trials,914);
});
