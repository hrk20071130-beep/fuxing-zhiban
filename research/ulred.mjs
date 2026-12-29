// Reji et al., UL-RED (CC BY 4.0). Only aggregate results leave the private folder.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { algorithm, errors } from './compare.mjs';
import { matchCount } from './clemente.mjs';
import { innerAngle } from './rehab24.mjs';

const legacyModes = ['A', 'B', 'C'];
const ratio = (a,b) => b ? a/b : null;
const names = { Head:0, LShoulder:11, RShoulder:12, LHip:23, RHip:24,
  LKnee:25, RKnee:26, LAnkle:27, RAnkle:28 };

export function parseAMC(text, scale) {
  const frames = [];
  let points;
  for (const line of text.trim().split(/\r?\n/)) {
    if (line.startsWith(':') || !line.trim()) continue;
    const [label,...values] = line.trim().split(/\s+/);
    if (!values.length) {
      if (Number(label) !== frames.length + 1) throw Error('Unexpected AMC frame sequence');
      points = [];
      frames.push(points);
      continue;
    }
    const id = names[label.replace(/^Left/,'L').replace(/^Right/,'R')];
    if (id == null) continue;
    if (!points || points[id] || values.length !== 3) throw Error('Invalid joint layout');
    const xyz = values.map(x=>Number(x)*scale);
    if (xyz.every(Number.isFinite)) points[id] = xyz;
  }
  if (!frames.length) throw Error('No AMC frames');
  return frames;
}

export function project(frames) {
  let dx = 0, dz = 0;
  for (const p of frames.slice(0,30)) {
    if (!p[23] || !p[24]) continue;
    dx += p[23][0]-p[24][0];
    dz += p[23][2]-p[24][2];
  }
  const length = Math.hypot(dx,dz);
  if (!length) throw Error('No hip axis');
  return frames.filter((_,i)=>i%3===0).map(p=>{
    if (!p[23] || !p[24]) return [];
    const [cx,cy,cz] = p[23].map((v,i)=>(v+p[24][i])/2);
    return p.map(([x,y,z])=>({
      x:.5+((x-cx)*dz-(z-cz)*dx)/length/2.4, y:.5-(y-cy)/2.4, visibility:1
    }));
  });
}

export function opticalSample(hip,knee,ankle) {
  const truth = innerAngle([hip,knee,ankle]);
  if (truth == null) return {truth,shank:null};
  const tilt = Math.atan2(Math.abs(knee[1]-hip[1]), Math.hypot(knee[0]-hip[0],knee[2]-hip[2]));
  const shank = tilt <= 35*Math.PI/180
    ? innerAngle([ankle,knee,[knee[0],knee[1]-1,knee[2]]]) : null;
  return {truth,shank};
}

export function opticalPeaks(samples) {
  const peaks = [];
  let ready = false, peak = null;
  for (const [i,{shank}] of samples.entries()) {
    if (!Number.isFinite(shank)) {
      ready = false;
      peak = null;
    } else if (shank <= 20) {
      if (peak != null) peaks.push(peak*4);
      ready = true;
      peak = null;
    } else if (ready && shank >= 45 && (peak == null || shank > samples[peak].shank)) {
      peak = i;
    }
  }
  return peaks;
}

function trial(input,marker,side,apis,planned,diagnose,modes) {
  const ids = apis[0].rules.knee.joints[side].slice(0,3);
  const reference = marker.map(p=>opticalSample(...ids.map(id=>p[id])));
  const peaks = opticalPeaks(reference);
  const tracks = apis.map((api,i)=>api.createMeasurement(api.rules.knee,side,{mode:modes[i]}));
  const predictions = modes.map(()=>[]);
  const frames = input.map((points,index)=>{
    const {truth=null,shank=null} = reference[index*25] ?? {};
    const raw = innerAngle(ids.map(id=>points[id] && [points[id].x,points[id].y]));
    const results = tracks.map((track,i)=>{
      const result = track.sample(points,1,index*100);
      if (result.rep) predictions[i].push(result.rep.peakAt);
      return {value:result.value,code:result.code};
    });
    return {truth,raw,results,active:shank > 20};
  });
  // Post-hoc development diagnostics only. Never shift inputs or rematch scored events.
  const peakStates = [];
  if (diagnose) {
    for (const time of peaks) {
      const frame = frames[Math.round(time/100)];
      peakStates.push(frame ? (frame.results[2].code ?? 'available') : 'outside');
    }
  }
  return {planned,frames,peakStates,expected:peaks.length,events:predictions.map(list=>({
    count:list.length, hits:matchCount(peaks,list), absolute:Math.abs(list.length-peaks.length)
  }))};
}

function summarize(trials,modes) {
  const frames = trials.flatMap(t=>t.frames);
  const active = frames.filter(f=>f.active);
  const common = frames.filter(f=>f.results.every(r=>Number.isFinite(r.value)));
  const sum = read => trials.reduce((s,t)=>s+read(t),0);
  const expected = sum(t=>t.expected);
  const output = {sideTrials:trials.length,planned:sum(t=>t.planned),expected,
    frames:frames.length,missingReference:frames.filter(f=>f.truth==null).length,
    activeFrames:active.length,raw:errors(frames,f=>f.raw)};
  for (const [i,mode] of modes.entries()) {
    const read = f=>f.results[i].value;
    const usable = f=>Number.isFinite(read(f));
    const rejected = {};
    for (const f of frames) {
      if (usable(f)) continue;
      const reason = f.results[i].code;
      rejected[reason] = (rejected[reason] ?? 0)+1;
    }
    const first = trials.map(t=>t.frames.findIndex(usable)).filter(index=>index>=0);
    const predicted = sum(t=>t.events[i].count);
    const tp = sum(t=>t.events[i].hits);
    const absolute = sum(t=>t.events[i].absolute);
    const count = frames.filter(usable).length;
    const activeUsable = active.filter(usable).length;
    output[mode] = {usable:count,coverage:ratio(count,frames.length),activeUsable,
      activeCoverage:ratio(activeUsable,active.length),angles:errors(frames,read),
      common:errors(common,read),rejected,
      firstReading:{successful:first.length,rate:ratio(first.length,trials.length),
        meanMs:ratio(first.reduce((s,index)=>s+index*100,0),first.length)},
      events:{predicted,absolute,absoluteRate:ratio(absolute,expected),tp,fp:predicted-tp,
        fn:expected-tp,precision:ratio(tp,predicted),recall:ratio(tp,expected),f1:ratio(2*tp,predicted+expected)}};
  }
  return output;
}

export async function run(root,cycle = false) {
  const modes = cycle ? [...legacyModes,'D'] : legacyModes;
  for (const file of ['js/measurement.mjs','js/knee-assessment.mjs']) {
    if (!readFileSync(new URL('../'+file, import.meta.url)).equals(
      execFileSync('git',['show','1659125:'+file]))) throw Error('Changed C baseline');
  }
  const manifest = readFileSync(join(root,'ulred-sha256.json'));
  const hashes = JSON.parse(manifest);
  const output = {protocol:cycle ? 'ulred-cycle-v1' : 'ulred-v1',manifestSHA256:createHash('sha256').update(manifest).digest('hex')};
  const apis = await Promise.all(modes.map(m=>algorithm(m)));
  for (const [split,people] of [['development',[1,2,3,4,5]],['test',[6,7,8,9,10]]]) {
    const trials = [];
    const durationGaps = [];
    for (const number of people) {
      for (const rep of [1,3]) {
        const load = (kind,scale)=>{
          const name = kind+'-SeatedLegStretchR'+rep+'S'+String(number).padStart(2,'0')+'.amc';
          const data = readFileSync(join(root,name));
          if (createHash('sha256').update(data).digest('hex')!==hashes[name]) throw Error('Invalid AMC digest');
          return parseAMC(data.toString(),scale);
        };
        const marker = load('marker',1);
        const depth = load('marker-less',.001);
        durationGaps.push(Math.abs(marker.length/250-depth.length/30));
        const input = project(depth);
        for (const side of ['left','right']) trials.push(trial(input,marker,side,apis,rep,split==='development',modes));
      }
    }
    output[split] = {people:people.length,recordings:durationGaps.length,
      maxDurationGapSeconds:Math.max(...durationGaps),...summarize(trials,modes)};
    if (split === 'development') {
      const peakStates = {};
      for (const state of trials.flatMap(t=>t.peakStates)) peakStates[state] = (peakStates[state] ?? 0)+1;
      const timing = [-300,0,300].map(offsetMs=>{
        const pairs = trials.flatMap(t=>t.frames.map((f,i)=>({
          truth:t.frames[i+offsetMs/100]?.truth, raw:f.raw
        })));
        return {offsetMs,...errors(pairs,f=>f.raw)};
      });
      output.development.postHoc = {peakStatesC:peakStates,rawTiming:timing};
    }
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await run(process.argv[2]),null,2));
}
