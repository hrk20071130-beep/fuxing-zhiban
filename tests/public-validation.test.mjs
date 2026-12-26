import test from 'node:test';
import assert from 'node:assert/strict';
import { innerAngle, adaptFrame, readNpy } from '../research/rehab24.mjs';
import { summarize } from '../research/compare.mjs';

test('public adapter maps limb origins and pixel aspect and refuses malformed arrays', () => {
  assert.equal(innerAngle([[0,1,1],[0,0,1],[0,0,0]]),90);
  assert.equal(innerAngle([[0,1],[0,1],[0,0]]),null);
  assert.equal(innerAngle([null,[0,1],[0,0]]),null);
  assert.throws(()=>readNpy(Buffer.alloc(20),2));
  const source = {joint: (i,j) => j === 17 ? [200,100] : null};
  const sample = adaptFrame(source,3,400,800);
  assert.deepEqual(sample.points[25],{x:.5,y:.125,visibility:1});
  assert.equal(sample.points[26],undefined);
  assert.equal(sample.aspect,.5);
  assert.equal(sample.time,100);
});

test('negative controls retain abstentions and never assign an angle to a missing measurement', () => {
  const frame = {truth:90,raw:91,results:[{value:92},{code:'setup'}]};
  const row = {task:'knee',person:1,id:'fixture',frames:[frame],referenceOK:true,counts:[2,0]};
  const {A,B} = summarize([row]);
  assert.equal(A.angles.mae,2);
  assert.equal(A.common.mae,null);
  assert.equal(A.events.falseWindows,1);
  assert.equal(A.events.predicted,2);
  assert.equal(B.events.noOutputWindows,1);
  assert.equal(B.coverage,0);
  assert.equal(B.angles.rmse,null);
  assert.equal(B.events.recall,undefined);
});

test('per-window event matching penalizes a duplicate even when total counts coincide', () => {
  const row = {task:'elbow',person:1,id:'fixture',frames:[],referenceOK:true};
  const {A,B} = summarize([{...row,counts:[2,1]},{...row,counts:[0,1]}]);
  assert.equal(A.events.bias,0);
  assert.equal(A.events.meanAbsoluteCountError,1);
  assert.equal(A.events.f1,.5);
  assert.equal(B.events.f1,1);
});
