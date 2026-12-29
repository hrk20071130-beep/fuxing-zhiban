import { angle as innerAngle, createMeasurement, rules } from './measurement.mjs?v=2.1.0';
import { kneeConfig } from './knee-assessment.mjs?v=2.1.0';

// Research-only event detector. Angle availability and quality come exclusively from C.
export function createCycleTrial(side, { offlineWithoutHead = false } = {}) {
  const source = createMeasurement(rules.knee, side, { mode:'C', offlineWithoutHead });
  const stats = { calibrations:source.stats.calibrations, cycles:[], rejected:source.stats.rejected,
    dropped:{}, reps:0, clean:0, algorithmVersion:'knee-D-1' };
  let valley, cycle, returnedAt, oppositeRest, bilateralSince;

  function clear(reason) {
    if (cycle && reason) stats.dropped[reason] = (stats.dropped[reason] ?? 0) + 1;
    valley = cycle = returnedAt = bilateralSince = null;
    oppositeRest = null;
  }

  function sample(points, aspect, time, stalled) {
    const frame = source.sample(points,aspect,time,stalled);
    if (!Number.isFinite(frame.value)) {
      clear(frame.code);
      return frame;
    }
    const reference = stats.calibrations.at(-1);
    const angle = frame.filteredAngleDeg;
    const result = { ...frame, phase:'REST', rep:null, cycleId:null };
    const [hip,knee] = rules.knee.joints[side].map(id=>points[id]);
    const tilt = Math.atan2(Math.abs(hip.y-knee.y),Math.abs(hip.x-knee.x)*aspect)*180/Math.PI;
    if (tilt > 45 || (cycle && time-cycle.start > 10000)) {
      clear(tilt > 45 ? 'posture' : 'timeout');
      return { ...result, phase:'RESET' };
    }
    const noise = Math.min(12, 4 + 3*reference.mad.value);
    const opposite = rules.knee.joints[side === 'left' ? 'right' : 'left'].slice(0,3).map(id=>points[id]);
    const oppositeAngle = opposite.every(p=>p?.visibility >= .65)
      ? innerAngle(...opposite,aspect) : null;
    if (!cycle) {
      if (angle <= reference.value + noise && (!valley || angle < valley.angle || time-valley.time > 800)) {
        valley = {angle,time};
        oppositeRest = oppositeAngle;
      }
      if (!valley || angle-valley.angle < Math.max(10,noise+4)) return result;
      cycle = { start:time, low:valley.angle, peak:angle, peakAt:time, flags:new Set() };
    }
    if (angle > cycle.peak) {
      cycle.peak = angle;
      cycle.peakAt = time;
    }
    if (oppositeAngle != null && oppositeRest != null && oppositeAngle-oppositeRest >= 25) {
      bilateralSince ??= time;
      if (time-bilateralSince >= kneeConfig.sustainMs) cycle.flags.add('bilateral');
    } else bilateralSince = null;
    if (frame.torsoCompensation) cycle.flags.add('torso');
    if (frame.compensation) cycle.flags.add('compensation');
    if (frame.qualityStatus !== 'good') cycle.flags.add('measurement');
    const amplitude = cycle.peak-cycle.low;
    const drop = cycle.peak-angle;
    result.phase = drop >= kneeConfig.reversalDeg ? 'RETURNING' : 'EXTENDING';
    result.cycleId = stats.reps+1;
    // Require both a large relative descent and proximity to the calibrated seated pose.
    const nearRest = angle <= reference.value + Math.max(noise,10);
    if (nearRest && drop >= .72*amplitude) returnedAt ??= time;
    else returnedAt = null;
    if (returnedAt == null || time-returnedAt < 100) return result;
    if (amplitude >= kneeConfig.minExcursionDeg) {
      if (time-cycle.start < kneeConfig.minDurationMs) cycle.flags.add('speed');
      const flags = [...cycle.flags];
      result.rep = {peak:Math.round(cycle.peak),peakAt:cycle.peakAt,flags};
      stats.cycles.push({...result.rep,excursionDeg:amplitude,durationMs:time-cycle.start});
      stats.reps++;
      if (!flags.length) stats.clean++;
      clear();
    } else clear('amplitude');
    valley = {angle,time};
    oppositeRest = oppositeAngle;
    result.phase = 'REST';
    return result;
  }
  return {stats,sample,interrupt() { clear('interrupt'); source.interrupt(); }};
}
