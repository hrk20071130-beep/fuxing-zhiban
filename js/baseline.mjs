import { median, mad, kneeConfig } from './knee-assessment.mjs?v=2.1.0';

export const baselineLimits = Object.freeze({ sessions: 2, cycles: 3, coverage: .85 });
const comparableKeys = ['exercise','side','angleConvention','sampleProtocolId','recordingDeviceCategory',
  'deviceCode','captureCondition','facing','anonymousParticipantId','algorithmVersion','mode'];

export function comparable(a,b) {
  return a?.schemaVersion === 3 && b?.schemaVersion === 3 &&
    a.dataSource === 'real' && b.dataSource === 'real' && a.mode === 'B' &&
    a.algorithmVersion === kneeConfig.version && a.exercise === 'knee' &&
    comparableKeys.every(key => !!a[key] && a[key] === b[key]);
}

function eligible(row, limits) {
  return row.reason === 'finished' && row.research && !row.research.truncated &&
    row.frames > 0 && row.goodFrames / row.frames >= limits.coverage && row.activeFrames > 0 &&
    row.activeUsableFrames / row.activeFrames >= limits.coverage;
}

function throughSelection(rows, selected) {
  // Local records are append-only. Use both save order and UTC when available.
  const index = selected?.time == null ? -1 : rows.findIndex(row=>row.sessionId && row.sessionId===selected?.sessionId);
  const cutoff = Date.parse(selected?.time);
  return (index < 0 ? rows : rows.slice(0,index+1)).filter(row=>
    selected?.time == null || Date.parse(row.time) <= cutoff);
}

function qualifiedCycles(row) {
  return (row.research.B?.cycles ?? []).filter(c=>c.flags?.length===0 &&
    c.qualityCoverage===1 && Number.isFinite(c.excursionDeg) && Number.isFinite(c.durationMs) && c.durationMs>0);
}

export function buildBaseline(rows, selected, limits = baselineLimits) {
  const candidates = new Map();
  for (const row of throughSelection(rows,selected)) {
    if (!comparable(row,selected) || !eligible(row,limits) || !row.sessionId) continue;
    const cycles = qualifiedCycles(row);
    if (cycles.length >= limits.cycles) candidates.set(row.sessionId,{row,cycles});
  }
  if (candidates.size < limits.sessions) return null;
  const sessions = [...candidates.values()];
  const cycles = sessions.flatMap(item => item.cycles);
  const excursions = cycles.map(c => c.excursionDeg);
  return { createdAt: new Date().toISOString(), source: 'confirmed-local-sessions',
    sessionIds: [...candidates.keys()], dates: sessions.map(s => s.row.day),
    algorithmVersion: selected.algorithmVersion, protocol: selected.sampleProtocolId,
    excursionDeg: median(excursions), madDeg: mad(excursions),
    durationMs: median(cycles.map(c => c.durationMs)), cycles: cycles.length,
    coverage: median(sessions.map(s => s.row.goodFrames / s.row.frames)) };
}

export function baselineComparison(rows, row) {
  if (!row?.sessionId || !eligible(row,baselineLimits)) return null;
  const baseline = rows.find(item => item.baseline && comparable(item,row))?.baseline;
  if (!baseline || !Array.isArray(baseline.sessionIds) || baseline.sessionIds.includes(row.sessionId)) return null;
  const prior = throughSelection(rows,row);
  if (!baseline.sessionIds.every(id=>prior.some(item=>item.sessionId===id && comparable(item,row) &&
      item.research && (row.time == null || Date.parse(item.time)<Date.parse(row.time))))) return null;
  const cycles = qualifiedCycles(row);
  if (cycles.length < baselineLimits.cycles || row.research.B.cycles.some(c=>c.flags?.includes('measurement'))) return null;
  const excursion = median(cycles.map(c=>c.excursionDeg));
  return { baseline, excursion, difference: excursion - baseline.excursionDeg };
}

// Only comparable sessions and complete, unflagged cycles contribute to personal trends.
export function personalTrend(rows, selected) {
  const sessions = new Map();
  for (const row of rows) {
    if (!comparable(row,selected) || !eligible(row,baselineLimits) || !row.sessionId) continue;
    const cycles = qualifiedCycles(row);
    if (cycles.length < baselineLimits.cycles) continue;
    const amplitudes = cycles.map(c=>c.excursionDeg);
    sessions.set(row.sessionId,{time:row.time, count:cycles.length, amplitude:median(amplitudes),
      dispersion:mad(amplitudes), duration:median(cycles.map(c=>c.durationMs)),
      speed:median(cycles.map(c=>2*c.excursionDeg*1000/c.durationMs))});
  }
  return [...sessions.values()].sort((a,b)=>new Date(b.time)-new Date(a.time)).slice(0,6);
}
