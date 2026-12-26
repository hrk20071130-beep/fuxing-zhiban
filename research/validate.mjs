import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const mean = values => values.length ? values.reduce((a,b) => a+b,0) / values.length : null;
const ratio = (a,b) => b ? a/b : null;
function sd(values) {
  if (values.length < 2) return null;
  const center = mean(values);
  return Math.sqrt(values.reduce((sum,x) => sum + (x-center)**2,0) / (values.length-1));
}

const classes = ['normal','torso','thigh','both'];
function classify(trials, mode) {
  const matrix = Object.fromEntries(classes.map(label =>
    [label, Object.fromEntries([...classes,'unknown'].map(key => [key,0]))]));
  let unknown = 0;
  for (const trial of trials) {
    const predicted = trial[mode]?.label ?? 'unknown';
    matrix[trial.label][predicted]++;
    if (predicted === 'unknown') unknown++;
  }
  const metrics = {};
  for (const key of classes) {
    const tp = matrix[key][key];
    const actual = Object.values(matrix[key]).reduce((a,b) => a+b,0);
    const called = classes.reduce((sum,label) => sum+matrix[label][key],0);
    metrics[key] = { support: actual, precision: ratio(tp,called), recall: ratio(tp,actual),
      f1: ratio(2*tp,actual+called) };
  }
  const scores = Object.values(metrics);
  return { matrix, metrics, macroF1: scores.every(m => m.support) ? mean(scores.map(m => m.f1)) : null,
    unknownRate: ratio(unknown,trials.length), falseCueRate: ratio(matrix.normal.torso + matrix.normal.thigh +
      matrix.normal.both, metrics.normal.support - matrix.normal.unknown) };
}

function angleStats(pairs, mode) {
  const errors = pairs.map(row => row[mode].angle - row.reference);
  const bias = mean(errors);
  const spread = sd(errors);
  const independent = new Set(pairs.map(row => row.participant)).size === pairs.length;
  return { n: errors.length, mae: mean(errors.map(Math.abs)), bias, sd: spread,
    rmse: errors.length ? Math.sqrt(mean(errors.map(x => x*x))) : null,
    descriptiveLimits95: independent && spread != null ? [bias-1.96*spread,bias+1.96*spread] : null };
}

function summarize(rows) {
  const angles = rows.filter(r => r.kind === 'angle');
  const shared = angles.filter(r => r.reference != null && r.A?.angle != null && r.B?.angle != null);
  const events = rows.filter(r => r.kind === 'event' && r.label != null);
  const counts = rows.filter(r => r.kind === 'count' && r.count != null);
  const recovery = rows.filter(r => r.kind === 'recovery');
  const result = { scheduled: rows.length, angleAttempts: angles.length,
    missingReference: angles.filter(r => r.reference == null).length,
    unlabelledEvents: rows.filter(r => r.kind === 'event' && r.label == null).length,
    missingCountReference: rows.filter(r => r.kind === 'count' && r.count == null).length };
  for (const mode of ['A','B']) {
    const pairs = angles.filter(r => r.reference != null && r[mode]?.angle != null);
    const counted = counts.filter(r => r[mode]?.count != null);
    const differences = counted.map(r => r[mode].count-r.count);
    const recovered = recovery.map(r => r[mode]?.recoveryMs).filter(Number.isFinite);
    const rejected = angles.filter(r => r[mode]?.angle == null && r[mode]?.reason).length;
    result[mode] = { angles: angleStats(pairs,mode), commonPairs: angleStats(shared,mode),
      rejected, missingOutput: angles.filter(r => r[mode]?.angle == null).length-rejected,
      coverage: ratio(pairs.length,angles.length), classification: classify(events,mode),
      counts: { n: counted.length, missing: counts.length-counted.length, meanBias: mean(differences),
        absoluteErrorRate: ratio(differences.reduce((s,d) => s+Math.abs(d),0),counted.reduce((s,r) => s+r.count,0)) },
      recovery: { meanMs: mean(recovered), missing: recovery.length-recovered.length } };
  }
  return result;
}

export function analyze(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('需要非空的配对观测数组');
  const ids = new Set();
  for (const row of rows) {
    if (!['real','synthetic'].includes(row.dataSource) || row.dataSource !== rows[0].dataSource ||
        !row.participant || !row.condition || !row.id || ids.has(row.id) ||
        !['angle','event','count','recovery'].includes(row.kind)) throw Error('来源混合、字段缺失或观测编号重复');
    ids.add(row.id);
    for (const record of [{ angle: row.reference, label: row.label, count: row.count },row.A,row.B]) {
      if (record == null) continue;
      const { angle, count, label, recoveryMs } = record;
      if ((angle != null && (!Number.isFinite(angle) || angle < 0 || angle > 180 || record.reason)) ||
          (label != null && !classes.includes(label)) ||
          (count != null && (!Number.isInteger(count) || count < 0)) ||
          (recoveryMs != null && (!Number.isFinite(recoveryMs) || recoveryMs < 0))) throw Error('观测值无效 ' + row.id);
    }
  }
  const groups = Object.groupBy(rows,r => JSON.stringify([r.participant,r.condition,r.pose ?? null]));
  return { dataSource: rows[0].dataSource, participants: new Set(rows.map(r => r.participant)).size,
    overall: summarize(rows),
    conditions: Object.entries(Object.groupBy(rows,r => r.condition)).map(([condition,group]) =>
      ({ condition, ...summarize(group) })),
    strata: Object.values(groups).map(group => {
      const { participant,condition,pose } = group[0];
      const angles = group.filter(r => r.kind === 'angle');
      const repeatSD = key => sd(angles.map(r => key === 'reference' ? r.reference : r[key]?.angle).filter(Number.isFinite));
      return { participant,condition,pose, repeatSD: {reference:repeatSD('reference'), A:repeatSD('A'), B:repeatSD('B')},
        ...summarize(group) };
    }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = JSON.parse(readFileSync(process.argv[2],'utf8'));
  console.log(JSON.stringify(analyze(rows),null,2));
}
