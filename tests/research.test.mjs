import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineComparison, buildBaseline, comparable, personalTrend } from '../js/baseline.mjs';
import { createPairedMeasurement, csvLine, openRecords, removeResearch, researchCsv, sessionSummary } from '../js/research.mjs';

// Schema-only fixtures for the real-source admission gate. Never populate browser reports.
function fixture(sessionId, fields = {}) {
  const cycles = [35,40,45].map(excursionDeg => ({ flags:[], durationMs:1200, qualityCoverage:1, excursionDeg }));
  return { schemaVersion:3, sessionId, exercise:'knee', side:'left', angleConvention:'inner',
    anonymousParticipantId:'test', dataSource:'real', recordingDeviceCategory:'tablet', deviceCode:'local',
    captureCondition:'standard', facing:'user', algorithmVersion:'knee-B-1', sampleProtocolId:'p1',
    mode:'B', frames:100, goodFrames:92, activeFrames:90, activeUsableFrames:88, reason:'finished',
    research:{ B:{cycles} },...fields };
}

test('only distinct, finished, quality-gated, compatible sessions can form a baseline', () => {
  const a = fixture('a'), b = fixture('b');
  assert.equal(buildBaseline([a,a],a),null);
  for (const fields of [{side:'right'},{algorithmVersion:'other'},{sampleProtocolId:'other'},{deviceCode:'two'},
    {anonymousParticipantId:''},{recordingDeviceCategory:'phone'},{dataSource:'synthetic'},{mode:'A'},
    {captureCondition:'oblique'},{angleConvention:'other'},{schemaVersion:2},{facing:'environment'}]) {
    assert.equal(comparable(a,fixture('b',fields)),false);
    assert.equal(buildBaseline([a,fixture('b',fields)],a),null);
  }
  for (const fields of [{reason:'symptoms'},{reason:'left'},{goodFrames:84},{activeUsableFrames:40},
    {research:{truncated:true}},{research:{B:{cycles:[]}}}]) {
    assert.equal(buildBaseline([a,fixture('b',fields)],a),null);
  }
  assert.equal(buildBaseline([a,b],a).madDeg,5);
  b.research.B.cycles[0].flags.push('speed');
  assert.equal(buildBaseline([a,b],a),null);
});

test('baseline snapshot is explicit, excludes own sources and does not drift with a subsequent session', () => {
  const a = fixture('a'), b = fixture('b'), c = fixture('c');
  const rows = [a,b,c];
  assert.equal(baselineComparison(rows,c),null);
  b.baseline = buildBaseline([a,b],b);
  assert.equal(baselineComparison(rows,b),null);
  for (const cycle of c.research.B.cycles) cycle.excursionDeg -= 10;
  assert.equal(baselineComparison(rows,c).difference,-10);
  assert.equal(b.baseline.excursionDeg,40);
  assert.equal(baselineComparison(rows,fixture('d',{goodFrames:50})),null);
});

test('deletion removes selected research and dependent baseline only', () => {
  const legacy = {day:'old',replay:{frames:[]}};
  const a = fixture('a'), b = fixture('b'), c = fixture('c',{side:'right'});
  b.baseline = buildBaseline([a,b],b);
  const rows = removeResearch([legacy,a,b,c],'a');
  assert.equal(rows[0],legacy);
  assert.equal(rows[1].anonymousParticipantId,undefined);
  assert.equal(rows[1].research,undefined);
  assert.equal(rows[2].baseline,undefined);
  assert.ok(rows[2].research);
  assert.equal(rows[3],c);
  assert.ok(removeResearch(rows,'all').every(row=>!row.research));
});

test('storage preserves V2 records, rejects stale writes and reports unavailable quota or bad JSON', () => {
  let saved = '[{"day":"legacy"}]';
  const storage = { getItem:()=>saved, setItem:(key,value)=>{ saved=value; } };
  const open = () => openRecords(()=>storage,'test');
  const first = open(), second = open();
  assert.equal(first.write([...first.rows,{schemaVersion:3}]),true);
  assert.equal(second.write([]),false);
  assert.deepEqual(open().rows,[{day:'legacy'},{schemaVersion:3}]);
  storage.setItem = () => { throw Error('quota'); };
  assert.equal(open().write([]),false);
  saved = 'bad JSON';
  assert.equal(open().readable,false);
  assert.equal(open().write([]),false);
  assert.equal(saved,'bad JSON');
});

test('CSV handles quotation, Unicode, line breaks, numeric negatives and spreadsheet formulas', () => {
  assert.equal(csvLine(['中文,值','a"b',null,NaN,-5,'a\nb']),'"中文,值","a""b",,,-5,"a\nb"');
  for (const field of ['=1',' +2','-3','@ref','\t=1','＝1']) assert.ok(csvLine([field]).startsWith("'"));
});

test('paired export keeps missing angles blank, captures no images or points and flags overflow', () => {
  const pair = createPairedMeasurement('left','B',2);
  for (const time of [0,100,200]) pair.sample(null,1,time);
  pair.mark('camera_pause',300);
  pair.interrupt();
  const row = {dataSource:'synthetic',research:pair.research};
  assert.match(researchCsv(row,'summary'),/camera_pause/);
  assert.equal(pair.research.A.frames,3);
  assert.equal(pair.research.B.frames,3);
  assert.equal(pair.research.truncated,true);
  const csv = researchCsv(row,'frames');
  assert.equal(csv.split('\r\n').length,5);
  assert.match(csv,/,0,,,unavailable,,unknown,no_pose/);
  assert.doesNotMatch(csv,/landmarks|videoWidth|data:image/);
  assert.equal(researchCsv(row,'summary').split('\r\n').length,3);
  assert.equal(researchCsv(row,'cycles').split('\r\n').length,1);
  for (const key of ['samples','cycles','calibrations','research']) assert.ok(!(key in sessionSummary(pair)));
});

test('trend uses matching, distinct high quality sessions with robust amplitude and timing',()=>{
  const a = fixture('a',{time:'2026-12-25'});
  const b = fixture('b',{time:'2026-12-26'});
  const rows = [a,a,b,fixture('c',{deviceCode:'other'}),fixture('d',{reason:'left'}),
    fixture('e',{dataSource:'synthetic'}),fixture('f',{goodFrames:84})];
  const trend = personalTrend(rows,a);
  assert.equal(trend.length,2);
  assert.equal(trend[0].time,b.time);
  assert.equal(trend[0].amplitude,40);
  assert.equal(trend[0].dispersion,5);
  assert.equal(trend[0].duration,1200);
  assert.ok(Math.abs(trend[0].speed-66.6667)<.001);
});

test('personal reference uses only prior sources and the same qualified cycle definition',()=>{
  const rows = [1,2,3,4].map(n=>fixture('s'+n,{time:'2026-12-0'+n+'T00:00:00Z'}));
  const [a,b,c,d]=rows;
  assert.equal(buildBaseline(rows,a),null);
  b.baseline=buildBaseline(rows,b);
  assert.deepEqual(b.baseline.sessionIds,['s1','s2']);
  const cycles=c.research.B.cycles;
  cycles.push({...cycles[0],excursionDeg:99,flags:['speed']});
  assert.equal(baselineComparison(rows,c).difference,0);
  cycles[0].flags=['torso'];
  assert.equal(baselineComparison(rows,c),null);
  cycles[0].flags=[];
  cycles[3].flags=['measurement'];
  assert.equal(baselineComparison(rows,c),null);
  cycles[3].flags=['speed'];
  d.baseline=buildBaseline([a,b,d],d);
  delete b.baseline;
  assert.equal(baselineComparison(rows,c),null);
  assert.equal(baselineComparison([a,d,c],c),null);
});
