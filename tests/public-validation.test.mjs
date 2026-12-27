import test from 'node:test';
import assert from 'node:assert/strict';
import { innerAngle, adaptFrame, readNpy } from '../research/rehab24.mjs';
import { optical, synchronize, matchCount, referencePeaks, sagittal } from '../research/clemente.mjs';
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

test('optical header order, mismatched row counts and clock alignment', () => {
  const header = ['NO_OF_FRAMES\t3','','FREQUENCY\t100','','',
    'DATA_TYPES\t2_pos_X\t2_pos_Y\t2_pos_Z\t1_pos_X\t1_pos_Y\t1_pos_Z','',''];
  assert.deepEqual(optical([...header,'0 0 0 0 0 1','1 0 0 0 0 0']),[0,90]);
  const a = [10,30,40,60,20,10,20,25,30,20];
  const alignment = synchronize(a,[70,20,...a,3]);
  assert.equal(alignment.lag,2);
  assert.equal(alignment.r,1);
  assert.equal(synchronize([0,0,0],[1,1,1]),null);
});

test('reference crossings require return, missing values interrupt and peaks match once', () => {
  assert.deepEqual(referencePeaks([0,44,30,46,60,55,20,50,null,0,60]),[40]);
  assert.equal(matchCount([900,2000],[800,850,2701]),1);
});

test('sagittal projection preserves missing sample slots and has no invented head landmark', () => {
  const data = Array(36).fill(0);
  data[18] = .15;
  data[21] = -.15;
  data[29] = .4;
  data[34] = .4;
  data[35] = .4;
  const frames = sagittal([100,106].map(i=>[i,...data].join(' ')),[24,26,28]);
  assert.deepEqual(frames.map(f=>f.time),[0,100,200]);
  assert.equal(frames[1].truth,null);
  assert.equal(frames[0].points[0],undefined);
  assert.equal(frames[1].points.length,0);
});
