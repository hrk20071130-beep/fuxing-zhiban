import { createMeasurement, rules } from './measurement.mjs?v=2.1.0';
import { median, kneeConfig } from './knee-assessment.mjs?v=2.1.0';

export const sampleLimit = 4000;
const modes = ['A','B'];
const frameKeys = ['rawAngleDeg','filteredAngleDeg','qualityStatus','visibility','viewEvidence','code',
  'cycleId','trunkDeltaDeg','thighDeltaDeg','velocity','phase','calibrationId','angleJumpDeg',
  'limbRatioChange','viewRatio','framingCoverage','intervalMs','torsoCompensation','compensation'];
const cycleKeys = ['cycleId','calibrationId','startMs','peakMs','endMs','peakInnerDeg','excursionDeg',
  'returnDeg','durationMs','trunkDeviationMaxDeg','thighDeviationMaxDeg','trunkDurationMs',
  'thighDurationMs','compensationDurationMs','qualityCoverage','flags'];
const summaryKeys = ['durationMs','setupMs','activeMs','usable','frames','activeUsableFrames',
  'activeFrames','goodFrames','reps','clean','rejected','calibrations'];
const metadata = ['schemaVersion','sessionId','anonymousParticipantId','exercise','side','angleConvention',
  'sampleProtocolId','recordingDeviceCategory','deviceCode','captureCondition','facing','reason','dataSource'];

export function csvLine(fields) {
  return fields.map(value => {
    if (value == null || (typeof value === 'number' && !Number.isFinite(value))) return '';
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@\-＝＋－＠]/u.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text;
  }).join(',');
}

export function createPairedMeasurement(side, mode, limit = sampleLimit) {
  const tracks = Object.fromEntries(modes.map(key => [key,createMeasurement(rules.knee,side,{mode:key})]));
  let origin;
  const research = { limit, samples: [], interruptions: [], truncated: false, A: tracks.A.stats, B: tracks.B.stats };
  return {
    stats: tracks[mode].stats, research,
    sample(...args) {
      if (Number.isFinite(args[2]) && args[2] >= 0) origin ??= args[2];
      const results = modes.map(key => tracks[key].sample(...args));
      if (research.samples.length < limit) {
        const values = results.map(result => frameKeys.map(key => {
          const value = result[key];
          return typeof value === 'number' ? Number(value.toFixed(5)) : value ?? null;
        }));
        research.samples.push([results[0].elapsedMs ?? null,...values]);
      } else research.truncated = true;
      return results[modes.indexOf(mode)];
    },
    mark(reason,time) {
      if (origin != null) research.interruptions.push({reason, elapsedMs: time - origin});
    },
    interrupt() {
      for (const key of modes) tracks[key].interrupt();
    }
  };
}

export function researchCsv(row, kind) {
  const data = row.research;
  const keys = { summary:summaryKeys, cycles:cycleKeys, frames:['elapsedMs',...frameKeys] }[kind];
  const lines = [csvLine([...metadata,'mode','algorithmVersion','truncated','sampleLimit','sampleHz',...keys,...(kind === 'summary' ? ['interruptions'] : [])])];
  for (const [index,mode] of modes.entries()) {
    const stats = data[mode];
    const hz = stats.durationMs > 0 ? (stats.frames-1)*1000/stats.durationMs : null;
    const prefix = [...metadata.map(key => row[key]),mode,stats.algorithmVersion,data.truncated,data.limit,hz];
    if (kind === 'frames') {
      for (const [elapsed,...pair] of data.samples) lines.push(csvLine([...prefix,elapsed,...pair[index]]));
    } else {
      for (const item of kind === 'cycles' ? stats.cycles ?? [] : [stats]) {
        const fields = keys.map(key => item[key]);
        if (kind === 'summary') fields.push(data.interruptions);
        lines.push(csvLine([...prefix,...fields]));
      }
    }
  }
  return lines.join('\r\n');
}

export function sessionSummary(measurement) {
  const { cycles, calibrations, ...summary } = measurement.stats;
  if (summary.algorithmVersion === kneeConfig.version && cycles?.length) {
    summary.medianDurationMs = median(cycles.map(c => c.durationMs));
    summary.medianExcursionDeg = median(cycles.map(c => c.excursionDeg));
    summary.compensationRatio = cycles.reduce((s,c) => s+c.compensationDurationMs,0) /
      cycles.reduce((s,c) => s+c.durationMs,0);
  }
  return summary;
}

export function removeResearch(rows, id) {
  const deleted = new Set(rows.filter(r => r.research && (id === 'all' || id === r.sessionId)).map(r => r.sessionId));
  return rows.map(row => {
    if (!deleted.has(row.sessionId) && !row.baseline?.sessionIds.some(key => deleted.has(key))) return row;
    const next = {...row};
    delete next.baseline;
    if (deleted.has(row.sessionId)) {
      for (const key of ['research','anonymousParticipantId','captureCondition','recordingDeviceCategory','deviceCode']) delete next[key];
    }
    return next;
  });
}

// Retain in-memory rows on quota failure and refuse stale writes across tabs.
export function openRecords(getStorage, key) {
  let snapshot, rows = [];
  let readable = false;
  try {
    snapshot = getStorage().getItem(key);
    const saved = snapshot === null ? [] : JSON.parse(snapshot);
    if (Array.isArray(saved)) {
      rows = saved;
      readable = true;
    }
  } catch { /* The caller shows a persistent warning. */ }
  return {
    rows, readable,
    write(next) {
      try {
        if (!readable || getStorage().getItem(key) !== snapshot) return false;
        const json = JSON.stringify(next);
        getStorage().setItem(key,json);
        snapshot = json;
        return true;
      } catch { return false; }
    }
  };
}
