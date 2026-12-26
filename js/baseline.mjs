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

export function buildBaseline(rows, selected, limits = baselineLimits) {
  const candidates = new Map();
  for (const row of rows) {
    if (!comparable(row,selected) || !eligible(row,limits) || !row.sessionId) continue;
    const cycles = row.research.B.cycles.filter(cycle => cycle.flags.length === 0 &&
      cycle.qualityCoverage === 1 && Number.isFinite(cycle.excursionDeg) && cycle.durationMs > 0);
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
  if (!row || !eligible(row,baselineLimits)) return null;
  const baseline = rows.find(item => item.baseline && comparable(item,row))?.baseline;
  if (!baseline || baseline.sessionIds.includes(row.sessionId) ||
      !row.research.B.cycles.length || row.research.B.cycles.some(c => c.flags.includes('measurement'))) return null;
  const excursion = median(row.research.B.cycles.map(c => c.excursionDeg));
  return { baseline, excursion, difference: excursion - baseline.excursionDeg };
}
