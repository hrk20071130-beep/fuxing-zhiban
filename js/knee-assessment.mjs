// Engineering settings for a single projected side view. Version changes invalidate comparisons.
export const kneeConfig = Object.freeze({
  version: 'knee-B-1', calibrationMs: 800, calibrationFrames: 4, driftDeg: 6,
  tauMs: 100, startDeg: 8, returnDeg: 4, minExcursionDeg: 25, reversalDeg: 4,
  returnMs: 120, minDurationMs: 900, torsoEnter: 14, torsoExit: 9,
  thighEnter: 25, thighExit: 18, sustainMs: 250, softRatioChange: .15, scaleChange: .25
});

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b) => a-b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[sorted.length - 1 - middle]) / 2;
}

export function mad(values, center = median(values)) {
  return median(values.map(value => Math.abs(value - center)));
}

function detector(enter, exit, hold) {
  let since = null;
  let active = false;
  return (value, time) => {
    if (value < exit || (!active && value < enter)) {
      since = null;
      active = false;
    } else if (value >= enter) {
      since ??= time;
      active ||= time - since >= hold;
    }
    return active;
  };
}

// Input orientations are degrees relative to vertical and to the facing horizontal.
export function createKneeAssessment(side, options, stats) {
  const adaptive = options.mode === 'C';
  const config = { ...kneeConfig, ...(adaptive && {
    version: 'knee-C-1', calibrationMs: 400, driftDeg: 8
  }), ...options.config };
  if (!(Number.isFinite(config.tauMs) && config.tauMs > 0)) throw new RangeError('tauMs');
  const target = ['personal','professional'].includes(options.target?.source) &&
    Number.isFinite(options.target.deg) && options.target.deg > 0 && options.target.deg <= 180
    ? options.target : null;
  Object.assign(stats, { cycles: [], calibrations: [], target, algorithmVersion: config.version });
  stats.flags.measurement = 0;
  let samples = [];
  let reference;
  let torso, thigh, cycle, last, returnedAt, setupCode, armed;
  let sequence = 0;

  function reset() {
    samples = [];
    armed = false;
    setupCode = null;
    reference = cycle = last = returnedAt = null;
    torso = detector(config.torsoEnter, config.torsoExit, config.sustainMs);
    thigh = detector(config.thighEnter, config.thighExit, config.sustainMs);
  }
  reset();

  function calibrate(frame) {
    const fields = ['value','trunk','orientation','ratio','scale'];
    const first = samples[0];
    if (first && (['value','trunk','orientation'].some(key =>
        Math.abs(frame[key] - first[key]) > config.driftDeg) ||
        Math.abs(frame.scale / first.scale - 1) > config.scaleChange ||
        Math.abs(frame.ratio / first.ratio - 1) > config.softRatioChange)) {
      samples = [];
      if (adaptive) setupCode = 'calibration_drift';
    }
    samples.push(frame);
    if (samples.length < config.calibrationFrames || frame.time - samples[0].time < config.calibrationMs) return;
    reference = { calibrationId: stats.calibrations.length + 1, side, aspect: frame.aspect,
      elapsedMs: frame.elapsedMs, mad: {}, viewEvidence: samples.every(f => f.good) ? 'proxy' : 'unknown' };
    for (const key of fields) {
      const values = samples.map(f => f[key]);
      reference[key] = median(values);
      reference.mad[key] = mad(values, reference[key]);
    }
    stats.calibrations.push(reference);
    samples = [];
  }

  function step(frame) {
    if (!reference) {
      setupCode = adaptive ? 'calibration_window' : null;
      if (adaptive) {
        const previous = samples.at(-1);
        // Require independent seated geometry even when the knee is outside B's fixed rest angle.
        if (Math.abs(frame.orientation) > 35 || Math.abs(frame.trunk) > 35 ||
            frame.shank > 35 || frame.value > 135) {
          setupCode = 'calibration_posture';
          samples = [];
        } else if (previous && Math.abs(frame.value - previous.value) * 1000 /
                   (frame.time - previous.time) > 35) {
          setupCode = 'calibration_velocity';
          samples = [frame];
        } else calibrate(frame);
      } else if (!frame.rest) samples = [];
      else calibrate(frame);
      if (!reference) return null;
    }
    const { time, elapsedMs, filtered, good } = frame;
    const trunkDeltaDeg = Math.abs(frame.trunk - reference.trunk);
    const thighDeltaDeg = Math.abs(frame.orientation - reference.orientation);
    const torsoCompensation = torso(trunkDeltaDeg, time);
    const compensation = thigh(thighDeltaDeg, time);
    const dt = last ? time - last.time : 0;
    const velocity = last ? (filtered - last.filtered) * 1000 / dt : null;
    const offset = filtered - reference.value;
    const result = { trunkDeltaDeg, thighDeltaDeg, torsoCompensation, compensation,
      calibrationId: reference.calibrationId, velocity, phase: 'REST', cycleId: null };
    const returnDeg = adaptive ? Math.min(12, Math.max(config.returnDeg, 3 * reference.mad.value + 4))
      : config.returnDeg;
    const startDeg = adaptive ? Math.max(config.startDeg, returnDeg + 4) : config.startDeg;
    if (adaptive && !cycle && Math.abs(offset) <= returnDeg) armed = true;
    if (!cycle && (!adaptive || armed) && offset >= startDeg) {
      armed = false;
      cycle = { cycleId: ++sequence, calibrationId: reference.calibrationId, startMs: elapsedMs,
        peakMs: elapsedMs, peakInnerDeg: filtered, trunkDeviationMaxDeg: 0, thighDeviationMaxDeg: 0,
        compensationDurationMs: 0, trunkDurationMs: 0, thighDurationMs: 0, frames: 0, goodFrames: 0,
        flags: [], phase: 'EXTENDING' };
    }
    if (cycle) {
      cycle.frames++;
      if (good) cycle.goodFrames++;
      if (cycle.frames > 1) {
        if (last.torsoCompensation) cycle.trunkDurationMs += dt;
        if (last.compensation) cycle.thighDurationMs += dt;
        if (last.torsoCompensation || last.compensation) cycle.compensationDurationMs += dt;
      }
      cycle.trunkDeviationMaxDeg = Math.max(cycle.trunkDeviationMaxDeg, trunkDeltaDeg);
      cycle.thighDeviationMaxDeg = Math.max(cycle.thighDeviationMaxDeg, thighDeltaDeg);
      if (filtered > cycle.peakInnerDeg) {
        cycle.peakInnerDeg = filtered;
        cycle.peakMs = elapsedMs;
        cycle.phase = 'EXTENDING';
      } else if (cycle.peakInnerDeg - filtered >= config.reversalDeg) cycle.phase = 'RETURNING';
      else if (velocity <= 0 && cycle.phase === 'EXTENDING') cycle.phase = 'PEAK';
      result.phase = cycle.phase;
      result.cycleId = cycle.cycleId;
      if (torsoCompensation && !cycle.flags.includes('torso')) cycle.flags.push('torso');
      if (compensation && !cycle.flags.includes('compensation')) cycle.flags.push('compensation');
      if (adaptive ? Math.abs(offset) <= returnDeg : offset <= returnDeg) returnedAt ??= elapsedMs;
      else returnedAt = null;
      if (returnedAt !== null && elapsedMs - returnedAt >= config.returnMs) {
        cycle.excursionDeg = cycle.peakInnerDeg - reference.value;
        if (cycle.excursionDeg >= config.minExcursionDeg) {
          cycle.endMs = elapsedMs;
          cycle.durationMs = elapsedMs - cycle.startMs;
          cycle.returnDeg = filtered;
          cycle.qualityCoverage = cycle.goodFrames / cycle.frames;
          if (cycle.durationMs < config.minDurationMs) cycle.flags.push('speed');
          if (target && cycle.excursionDeg < target.deg) cycle.flags.push('amplitude');
          if (cycle.goodFrames < cycle.frames) cycle.flags.push('measurement');
          delete cycle.phase;
          stats.cycles.push(cycle);
          result.rep = { peak: Math.round(cycle.peakInnerDeg), peakAt: time - elapsedMs + cycle.peakMs, flags: cycle.flags };
        }
        cycle = returnedAt = null;
        result.phase = 'REST';
      }
    }
    last = { time, filtered, torsoCompensation, compensation };
    return result;
  }
  return { reset, step, config, get reference() { return reference; }, get setupCode() { return setupCode; } };
}
