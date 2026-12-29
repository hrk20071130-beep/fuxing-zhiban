import { createCycleTrial } from '../js/knee-cycle-d.mjs';
import { execFileSync } from 'node:child_process';
import { createMeasurement, rules, angle } from '../js/measurement.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { adaptFrame, innerAngle, loadArrays, recordings } from './rehab24.mjs';

const versions = { A:'502288d932aad58fe1fffd6d90eb255dbc48dfb6', B:'506731c64facc0f1bb255ffb19ec5a698b8a981f' };
const modes = Object.keys(versions);
const ratio = (a,b) => b ? a/b : null;

export async function algorithm(mode, { omitHead = false } = {}) {
  if (mode === 'D') return { rules, angle, createMeasurement: (rule, side) => {
    if (rule !== rules.knee) throw Error('D supports only knee extension');
    return createCycleTrial(side, {offlineWithoutHead:omitHead});
  } };
  if (mode === 'C') return { rules, angle, createMeasurement: (rule, side, options) =>
    createMeasurement(rule, side, { ...options, offlineWithoutHead: omitHead }) };
  const source = file => execFileSync('git',['show',versions[mode]+':js/'+file],{encoding:'utf8'});
  const url = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  let code = source('measurement.mjs');
  if (mode === 'B') code = code.replace('./knee-assessment.mjs?v=2.1.0',url(source('knee-assessment.mjs')));
  if (omitHead) {
    const framing = 'const framing = [landmarks[0], ';
    if (!code.includes(framing)) throw Error('Unexpected framing code');
    code = code.replace(framing,'const framing = [');
  }
  return import(url(code));
}

function runRecording(root,record,algorithms,video,runModes = modes) {
  const {xy,xyz} = loadArrays(root,record);
  const {task,segments,width,height,reference} = record;
  const tracks = algorithms.map((api,i) => api.createMeasurement(api.rules[task],'left',{mode:runModes[i]}));
  const rows = segments.map(segment => ({...segment, person:record.person, id:record.id, task,
    split:record.split, frames:[], counts:runModes.map(()=>0)}));
  const frameOwner = frame => rows.find(row=>frame >= row.first && frame <= row.last);
  const end = Math.max(xy.frames,xyz.frames,...segments.map(segment=>segment.last+1));
  for (let i=0; i<end; i+=3) {
    const input = adaptFrame(xy,i,width,height);
    if (video) {
      const points = video.get(i);
      input.points = points ? Object.assign([],points) : null;
    }
    const results = tracks.map(track => track.sample(input.points,input.aspect,input.time));
    for (const [index,result] of results.entries()) {
      if (!result.rep) continue;
      const owner = frameOwner(Math.round(result.rep.peakAt*30/1000));
      if (owner) owner.counts[index]++;
    }
    const owner = frameOwner(i);
    if (!owner) continue;
    const truth = owner.referenceOK ? innerAngle(reference.map(index=>xyz.joint(i,index))) : null;
    const raw = innerAngle(algorithms[0].rules[task].joints.left.slice(0,3).map(index=>{
      const point = input.points?.[index];
      return point ? [point.x*width,point.y*height] : null;
    }));
    owner.frames.push({truth,raw,results});
  }
  return rows;
}

export function errors(frames, measure) {
  const residuals = [];
  for (const f of frames) {
    const value = measure(f);
    if (Number.isFinite(f.truth) && Number.isFinite(value)) residuals.push(value-f.truth);
  }
  const n = residuals.length;
  const mean = fn => ratio(residuals.reduce((sum,d)=>sum+fn(d),0),n);
  return { n, mae:mean(Math.abs), rmse:n ? Math.sqrt(mean(d=>d*d)) : null, bias:mean(d=>d) };
}

export function summarize(rows, runModes = modes) {
  const frames = rows.flatMap(r=>r.frames);
  const positive = rows[0].task === 'elbow';
  const shared = frames.filter(f=>f.results.every(r=>Number.isFinite(r.value)));
  const report = { people:new Set(rows.map(r=>r.person)).size, recordings:new Set(rows.map(r=>r.id)).size,
    windows:rows.length, flagged:rows.filter(r=>!r.referenceOK).length, frames:frames.length,
    missingReference:frames.filter(f=>f.truth == null).length, raw:errors(frames,f=>f.raw) };
  for (const [i,mode] of runModes.entries()) {
    const rejected = {};
    let usable = 0;
    for (const frame of frames) {
      const result = frame.results[i];
      if (Number.isFinite(result.value)) usable++;
      else rejected[result.code] = (rejected[result.code] ?? 0)+1;
    }
    const counts = rows.map(row=>row.counts[i]);
    const predicted = counts.reduce((sum,n)=>sum+n,0);
    const hits = counts.filter(n=>n>0).length;
    const expected = positive ? rows.length : 0;
    const events = { expected,predicted,bias:predicted-expected,
      meanAbsoluteCountError:counts.reduce((sum,n)=>sum+Math.abs(n-Number(positive)),0)/rows.length };
    if (positive) {
      Object.assign(events,{ tp:hits, fp:predicted-hits, fn:expected-hits,
        precision:ratio(hits,predicted), recall:ratio(hits,expected), f1:ratio(2*hits,predicted+expected) });
    } else {
      Object.assign(events,{ falseWindows:hits, falseWindowRate:ratio(hits,rows.length),
        noOutputWindows:rows.filter(row=>!row.frames.some(f=>Number.isFinite(f.results[i].value))).length });
    }
    const read = f => f.results[i].value;
    report[mode] = { usable, coverage:ratio(usable,frames.length), rejected,
      angles:errors(frames,read), common:errors(shared,read), events };
  }
  return report;
}

export async function compare(root, includeVideo, adaptive = false, cycle = false) {
  if (cycle) adaptive = true;
  const runModes = adaptive ? [...modes, 'C'] : modes;
  if (cycle) runModes.push('D');
  const algorithms = await Promise.all(runModes.map(mode => algorithm(mode)));
  const catalog = recordings(root);
  const output = { versions, protocol:adaptive ? 'rehab24-adaptive-p1' : 'rehab24-p1', skeleton:{} };
  if (cycle) output.protocol = 'rehab24-cycle-v1';
  for (const split of ['development','test']) {
    for (const task of cycle ? ['knee'] : ['elbow','knee']) {
      const group = catalog.filter(r=>r.split===split && r.task===task);
      const rows = group.flatMap(record=>runRecording(root,record,algorithms,undefined,runModes));
      output.skeleton[split+'-'+task] = summarize(rows,runModes);
      if (task === 'knee') {
        for (const view of ['profile','oblique']) {
          output.skeleton[split+'-'+task+'-'+view] = summarize(rows.filter(r=>r.view===view),runModes);
        }
      }
    }
  }
  if (includeVideo) {
    const record = catalog.find(r=>r.id==='PM_126');
    const data = JSON.parse(readFileSync(join(root,'video-local.json')));
    if (data.width !== record.width || data.height !== record.height || data.frames !== 3402 ||
        data.samples.length !== 1134 || data.samples.some(([frame],i)=>frame !== i*3)) throw Error('Wrong frame grid');
    output.video = summarize(runRecording(root,record,algorithms,new Map(data.samples),runModes),runModes);
    // Keep the archived adaptive report's A/B-only appendix byte-for-byte reproducible.
    output.matchedSkeleton = summarize(runRecording(root,record,algorithms,undefined,runModes),cycle ? runModes : modes);
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await compare(process.argv[2],process.argv.includes('--video'),process.argv.includes('--adaptive'));
  console.log(JSON.stringify(result,null,2));
}
