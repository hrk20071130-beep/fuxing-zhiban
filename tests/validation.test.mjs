import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../research/validate.mjs';

const sample = (kind,id,fields) => ({ dataSource:'synthetic', participant:'fixture', condition:'math', kind,id,...fields });

test('paired validation retains failures, restricts shared pairs and avoids repeated-person limits', () => {
  const input = [
    sample('angle',1,{reference:90,A:{angle:91},B:{angle:89}}),
    sample('angle',2,{reference:90,A:{angle:87},B:{reason:'occluded'}}),
    sample('angle',3,{reference:null,A:null,B:null})
  ];
  const {overall, strata} = analyze(input);
  assert.equal(overall.A.angles.mae,2);
  assert.equal(overall.A.angles.rmse,Math.sqrt(5));
  assert.equal(overall.A.angles.bias,-1);
  assert.equal(overall.A.angles.descriptiveLimits95,null);
  assert.equal(overall.A.commonPairs.n,1);
  assert.equal(overall.B.coverage,1/3);
  assert.equal(overall.B.rejected,1);
  assert.equal(overall.B.missingOutput,1);
  assert.equal(strata[0].repeatSD.reference,0);
  assert.throws(()=>analyze([...input,input[0]]));
  assert.throws(()=>analyze([...input,{...input[0],id:4,dataSource:'real'}]));
  assert.throws(()=>analyze([sample('angle',1,{reference:''})]));
});

test('multi-event classes, undefined rates, count error and recovery use distinct units', () => {
  const rows = ['normal','torso','thigh','both'].map(label => sample('event',label,{label,A:{label}}));
  rows.push(sample('count',5,{count:10,A:{count:8}}),sample('recovery',6,{A:{recoveryMs:800}}));
  const {A,B} = analyze(rows).overall;
  assert.equal(A.classification.macroF1,1);
  assert.equal(B.classification.unknownRate,1);
  assert.equal(B.classification.metrics.torso.precision,null);
  assert.equal(A.counts.absoluteErrorRate,.2);
  assert.equal(B.counts.missing,1);
  assert.equal(A.recovery.meanMs,800);
  assert.equal(B.recovery.meanMs,null);
});
