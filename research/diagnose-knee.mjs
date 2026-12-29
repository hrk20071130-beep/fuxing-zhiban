// Exploratory only. Replay S01–S05, never request test recordings or change peak matching.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseAMC, project, opticalSample, opticalPeaks } from './ulred.mjs';
import { matchedIndices } from './clemente.mjs';
import { createCycleTrial } from '../js/knee-cycle-d.mjs';
import { rules } from '../js/measurement.mjs';

export function diagnoseTrial(input,peaks,side) {
  const track = createCycleTrial(side);
  const predicted = [], frames = [];
  let open, lastLoss;
  for (const [i,points] of input.entries()) {
    const r = track.sample(points,1,100*i);
    if (r.rep) predicted.push(r.rep.peakAt);
    if (r.cycleId != null) open ??= {outcome:'unfinished'};
    // Track an attempt by object identity. D can reuse a cycleId after a rejected attempt.
    if (r.code && !r.code.startsWith('calibration_')) lastLoss = r.code;
    frames.push({code:r.code,phase:r.phase,attempt:open,
      calibration:track.stats.calibrations.length ? (lastLoss ?? 'other') : 'initial'});
    if (open && (r.code || r.phase==='RESET' || r.phase==='REST')) {
      open.outcome = r.rep ? 'completedElsewhere' : r.code ? 'lostSignal' :
        r.phase==='RESET' ? 'postureOrTimeout' : 'belowAmplitude';
      open = null;
    }
  }
  const matched = matchedIndices(peaks,predicted);
  const misses = [], calibrationMisses = [];
  for (const [i,time] of peaks.entries()) {
    if (matched.has(i)) continue;
    const f = frames[Math.round(time/100)];
    if (f?.code?.startsWith('calibration_')) calibrationMisses.push(f.calibration);
    misses.push(!f ? 'outside' : f.code ?? (f.phase==='RESET' ? 'postureOrTimeout' :
      f.attempt?.outcome ?? 'noOpenCycle'));
  }
  return {hits:matched.size,extra:predicted.length-matched.size,misses,calibrationMisses};
}

export function diagnose(root) {
  const manifest = readFileSync(join(root,'ulred-sha256.json'));
  const sha = data=>createHash('sha256').update(data).digest('hex');
  const hashes = JSON.parse(manifest);
  const result = {split:'development',mode:'D',manifestSHA256:sha(manifest),people:5,
    expected:0,hits:0,extra:0,misses:{},calibrationMisses:{}};
  for (const person of [1,2,3,4,5]) for (const rep of [1,3]) {
    function load(kind,scale) {
      const file = kind+'-SeatedLegStretchR'+rep+'S0'+person+'.amc';
      const bytes = readFileSync(join(root,file));
      if (sha(bytes)!==hashes[file]) throw Error('Invalid AMC digest');
      return parseAMC(bytes.toString(),scale);
    }
    const marker = load('marker',1);
    const input = project(load('marker-less',.001));
    for (const side of ['left','right']) {
      const ids = rules.knee.joints[side].slice(0,3);
      const peaks = opticalPeaks(marker.map(p=>opticalSample(...ids.map(id=>p[id]))));
      const trial = diagnoseTrial(input,peaks,side);
      result.expected += peaks.length;
      result.hits += trial.hits;
      result.extra += trial.extra;
      for (const group of ['misses','calibrationMisses']) {
        for (const key of trial[group]) result[group][key] = (result[group][key] ?? 0)+1;
      }
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(diagnose(process.argv[2]),null,2));
}
