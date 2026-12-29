import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { algorithm, errors } from './compare.mjs';
import { innerAngle } from './rehab24.mjs';

const ids = [11,12,13,14,15,16,23,24,25,26,27,28];
const ratio = (a,b) => b ? a/b : null;
const modes = ['A','B'];
const adaptiveModes = [...modes,'C'];

function inputLines(archive, sensor, key) {
  const member = '3D-HPE-dataset/data_pos_'+sensor+'/'+key+'.txt';
  return execFileSync('unzip',['-p',archive,member],{encoding:'utf8',maxBuffer:8*1024*1024})
    .trim().split(/\r?\n/);
}

function segmentAngle(a,b,vertical) {
  if (!a || !b) return null;
  return innerAngle([b,a,a.map((x,i)=>x+vertical[i])]);
}

export function optical(lines) {
  const header = lines[5].split('\t').slice(1);
  const cols = ['1','2'].map(id=>['X','Y','Z'].map(axis=>header.indexOf(id+'_pos_'+axis)));
  if (cols.flat().some(n=>n<0) || Number(lines[2].split('\t')[1]) !== 100 ||
      Number(lines[0].split('\t')[1]) < lines.length-8) throw Error('Invalid Qualisys data');
  return lines.slice(8).map(line=>{
    const coordinates = line.trim().split(/\s+/).map(Number);
    const [near,far] = cols.map(group=>group.map(i=>coordinates[i]));
    return segmentAngle(near,far,[0,0,-1]);
  });
}

export function sagittal(lines, joints, yawDeg = 0) {
  const source = new Map();
  let origin;
  for (const line of lines) {
    const [frame,...values] = line.trim().split(/\s+/).map(Number);
    if (values.length !== 36 || !Number.isInteger(frame)) throw Error('Invalid MediaPipe row');
    origin ??= frame;
    const points = [];
    for (const [i,id] of ids.entries()) {
      const xyz = values.slice(i*3,i*3+3);
      if (xyz.every(Number.isFinite)) points[id] = xyz;
    }
    if (source.has(frame-origin)) throw Error('Duplicate frame');
    source.set(frame-origin,points);
  }
  let dx = 0, dz = 0;
  for (let i=0; i<30; i++) {
    const p = source.get(i);
    if (!p?.[23] || !p[24]) continue;
    dx += p[23][0]-p[24][0];
    dz += p[23][2]-p[24][2];
  }
  const length = Math.hypot(dx,dz);
  if (!length) throw Error('Cannot determine fixed sagittal plane');
  const yaw = yawDeg * Math.PI / 180;
  const horizontalX = (dz * Math.cos(yaw) + dx * Math.sin(yaw)) / length;
  const horizontalZ = (-dx * Math.cos(yaw) + dz * Math.sin(yaw)) / length;
  const frames = [];
  const last = Math.max(...source.keys());
  for (let frame=0; frame<=last; frame+=3) {
    const p = source.get(frame) ?? [];
    const points = p.map(([x,y,z])=>({
      x:.5 + (yawDeg ? x*horizontalX + z*horizontalZ : (x*dz-z*dx)/length)/2.4, y:.5+y/2.4, visibility:1
    }));
    frames.push({ time:frame*1000/30, points, truth:innerAngle(joints.map(i=>p[i])),
      segment:segmentAngle(p[joints[1]],p[joints[2]],[0,1,0]) });
  }
  return frames;
}

// One rigid shift on unfiltered input, shared by A and B. The two clocks have no common epoch.
export function synchronize(values,reference) {
  const required = Math.ceil(.8*Math.min(values.length,reference.length));
  let best = null;
  for (let lag=required-values.length; lag<=reference.length-required; lag++) {
    let n=0, sx=0, sy=0, xx=0, yy=0, xy=0;
    for (const [i,x] of values.entries()) {
      const y = reference[i+lag];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      n++;
      sx+=x;
      sy+=y;
      xx+=x*x;
      yy+=y*y;
      xy+=x*y;
    }
    if (n<required) continue;
    const r = (n*xy-sx*sy)/Math.sqrt((n*xx-sx*sx)*(n*yy-sy*sy));
    if (Number.isFinite(r) && (!best || r>best.r)) best = {lag,r,n};
  }
  return best;
}

export function referencePeaks(values, rest = 20, extension = 45) {
  const peaks = [];
  let ready = false;
  let peak = null;
  for (const [i,value] of values.entries()) {
    if (!Number.isFinite(value)) {
      ready = false;
      peak = null;
    } else if (value <= rest) {
      if (peak != null) peaks.push(peak*10);
      ready = true;
      peak = null;
    } else if (ready && value >= extension && (peak == null || value > values[peak])) peak = i;
  }
  return peaks;
}

export function matchedIndices(reference, predicted) {
  const choices = [];
  for (const [i,a] of reference.entries()) {
    for (const [j,b] of predicted.entries()) {
      const gap = Math.abs(a-b);
      if (gap <= 700) choices.push({gap,i,j});
    }
  }
  const matched = new Set(), used = new Set();
  for (const {i,j} of choices.sort((a,b)=>a.gap-b.gap)) {
    if (matched.has(i) || used.has(j)) continue;
    matched.add(i);
    used.add(j);
  }
  return matched;
}

export function matchCount(reference, predicted) {
  return matchedIndices(reference,predicted).size;
}

function trial(archive,person,task,apis,runModes) {
  const key = person + (task === 'knee' ? '8' : '3');
  const lines = inputLines(archive,'qualisys',key);
  const reference = optical(lines);
  const shortfall = Number(lines[0].split('\t')[1]) - reference.length;
  const joints = task === 'knee' ? [24,26,28] : [12,14,16];
  const poseLines = inputLines(archive,'mediapipe',key);
  const frames = sagittal(poseLines,joints);
  const alignment = synchronize(frames.map(f=>f.segment),reference.filter((_,i)=>i%10===0));
  const peaks = task === 'knee' ? referencePeaks(reference) : [];
  // Post-run diagnostic: count a necessary raw geometry condition without changing either gate.
  let eligible = 0, consecutive = 0, longest = 0;
  const predicted = runModes.map(()=>[]);
  const tracks = apis.map((api,i)=>api.createMeasurement(api.rules[task],'right',{mode:runModes[i]}));
  for (const [index,frame] of frames.entries()) {
    if (task === 'knee') {
      const hip = frame.points[24], knee = frame.points[26];
      const angle = apis[0].angle(hip,knee,frame.points[28]);
      const supported = angle !== null && angle <= 110 &&
        Math.abs(hip.y-knee.y) <= Math.tan(35*Math.PI/180)*Math.abs(hip.x-knee.x);
      if (supported) eligible++;
      consecutive = supported ? consecutive+1 : 0;
      longest = Math.max(longest,consecutive);
    }
    frame.optical = alignment ? reference[(index+alignment.lag)*10] : null;
    frame.active = Number.isFinite(frame.optical) && frame.optical > 20;
    frame.results = tracks.map((track,i)=>{
      const result = track.sample(frame.points,1,frame.time);
      if (result.rep) predicted[i].push(result.rep.peakAt);
      return {value:result.value,code:result.code};
    });
  }
  const sensitivity = runModes.includes('C') ? [
    ['window400ms', frames, 110, 400],
    ['rest135deg', frames, 135, 800],
    ['both', frames, 135, 400],
    ...[-15,15].map(yaw=>['yaw'+yaw,sagittal(poseLines,joints,yaw),110,800])
  ].map(([label,input,rest,calibrationMs])=>{
    const api = apis[1];
    const track = api.createMeasurement({...api.rules.knee,rest},'right',{
      mode:'B',config:{calibrationMs}
    });
    for (const frame of input) track.sample(frame.points,1,frame.time);
    return {label,usable:track.stats.usable,calibrated:Number(track.stats.calibrations.length > 0),
      rejected:track.stats.rejected};
  }) : [];
  return {frames, alignment, shortfall, eligible, longest, sensitivity,
    opticalSensitivity: runModes.includes('C') ? [
      referencePeaks(reference,15,50).length,
      referencePeaks(reference,25,40).length
    ] : [],
    calibratedAt:tracks.map((track,i)=>track.stats.calibrations?.[0]?.elapsedMs ??
      frames.find(f=>Number.isFinite(f.results[i].value))?.time ?? null), expected:task==='knee' ? peaks.length : 14,
    counts:predicted.map(list=>list.length),
    hits:predicted.map(list=>alignment ? matchCount(peaks,list.map(t=>t+alignment.lag*100)) : null)};
}

function summary(trials,task,runModes) {
  const frames = trials.flatMap(t=>t.frames);
  const common = frames.filter(f=>f.results.every(r=>Number.isFinite(r.value)));
  const alignments = trials.map(t=>t.alignment).filter(Boolean);
  const expected = trials.reduce((sum,t)=>sum+t.expected,0);
  const segment = errors(frames.map(f=>({truth:f.optical,value:f.segment})),f=>f.value);
  const result = { people:trials.length, frames:frames.length, planned:trials.length*14, expected,
    reference:task==='knee' ? 'Qualisys shank cycles' : 'protocol target only',
    opticalRowShortfall:trials.reduce((sum,t)=>sum+t.shortfall,0),
    segment, aligned:alignments.length, minR:alignments.length ? Math.min(...alignments.map(a=>a.r)) : null };
  if (task === 'knee') {
    result.setupDiagnostic = {
      eligible:trials.reduce((sum,t)=>sum+t.eligible,0),
      recordingsWithNineConsecutive:trials.filter(t=>t.longest>=9).length,
      recordingsWithNoEligible:trials.filter(t=>!t.eligible).length
    };
  }
  if (runModes.includes('C')) {
    result.opticalSensitivity = {
      rest15Peak50:trials.reduce((sum,t)=>sum+t.opticalSensitivity[0],0),
      rest25Peak40:trials.reduce((sum,t)=>sum+t.opticalSensitivity[1],0)
    };
    const pairs = runModes.flatMap((_,i)=>runModes.slice(i+1).map((_,j)=>[i,i+j+1]));
    result.paired = Object.fromEntries(pairs.map(indices=>{
      const paired = frames.filter(f=>indices.every(i=>Number.isFinite(f.results[i].value)));
      return [indices.map(i=>runModes[i]).join(''),Object.fromEntries(
        indices.map(i=>[runModes[i],errors(paired,f=>f.results[i].value)]))];
    }));
    result.BSensitivity = trials[0].sensitivity.map(({label},index)=>{
      const rejected = {};
      let usable = 0, calibrated = 0;
      for (const trial of trials) {
        const item = trial.sensitivity[index];
        usable += item.usable;
        calibrated += item.calibrated;
        for (const [reason,count] of Object.entries(item.rejected)) {
          rejected[reason] = (rejected[reason] ?? 0) + count;
        }
      }
      return {label,usable,calibrated,rejected};
    });
  }
  for (const [i,mode] of runModes.entries()) {
    const read = f=>f.results[i].value;
    const usable = frames.filter(f=>Number.isFinite(read(f))).length;
    const rejected = {};
    for (const f of frames) {
      if (!Number.isFinite(read(f))) {
        const code = f.results[i].code;
        rejected[code] = (rejected[code] ?? 0)+1;
      }
    }
    const predicted = trials.reduce((s,t)=>s+t.counts[i],0);
    const absolute = trials.reduce((s,t)=>s+Math.abs(t.counts[i]-t.expected),0);
    const events = {predicted,bias:predicted-expected,absolute,absoluteRate:ratio(absolute,expected)};
    if (task==='knee' && alignments.length === trials.length) {
      const tp = trials.reduce((s,t)=>s+t.hits[i],0);
      Object.assign(events,{tp,fp:predicted-tp,fn:expected-tp,precision:ratio(tp,predicted),
        recall:ratio(tp,expected),f1:ratio(2*tp,predicted+expected)});
    }
    result[mode] = { usable,coverage:ratio(usable,frames.length),rejected,events,
      projection:errors(frames,read),common:errors(common,read) };
    if (runModes.includes('C')) {
      const active = frames.filter(f=>f.active);
      const activeUsable = active.filter(f=>Number.isFinite(read(f))).length;
      const times = trials.map(t=>t.calibratedAt[i]).filter(Number.isFinite);
      Object.assign(result[mode], {
        activeFrames:active.length, activeUsable, activeCoverage:ratio(activeUsable,active.length),
        calibration:{ successful:times.length, total:trials.length, rate:ratio(times.length,trials.length),
          meanFirstMs:ratio(times.reduce((sum,time)=>sum+time,0),times.length) }
      });
    }
  }
  return result;
}

export async function run(archive, adaptive = false, cycle = false) {
  if (cycle) adaptive = true;
  const md5 = createHash('md5').update(readFileSync(archive)).digest('hex');
  if (md5 !== '89a21b4281b0fed32bbb7d9854b2c3aa') throw Error('Unexpected source archive');
  const runModes = adaptive ? [...adaptiveModes] : modes;
  if (cycle) runModes.push('D');
  const apis = await Promise.all(runModes.map(mode=>algorithm(mode,{omitHead:true})));
  const output = {protocol:adaptive ? 'clemente-adaptive-p1' : 'clemente-p1',md5};
  if (cycle) output.protocol = 'clemente-cycle-v1';
  for (const [split,people] of [['development',[1,2,3,4,5]],['test',[6,7,8]]]) {
    for (const task of adaptive ? ['knee'] : ['knee','elbow']) {
      output[split+'-'+task] = summary(people.map(id=>trial(archive,String(id),task,apis,runModes)),task,runModes);
    }
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await run(resolve(process.argv[2]),process.argv.includes('--adaptive')),null,2));
}
