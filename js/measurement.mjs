import { createKneeAssessment } from './knee-assessment.mjs?v=2.1.0';

export const rules = {
  elbow: { label: '肘关节屈伸', joints: { left: [11,13,15,23], right: [12,14,16,24] },
    rest: 145, target: 65, direction: -1, minimum: 30 },
  knee: { seated: true, label: '坐位膝关节伸展', joints: { left: [23,25,27,11], right: [24,26,28,12] },
    rest: 110, target: 155, direction: 1, minimum: 25 },
  'seated-flexion': { label: '坐姿屈膝', joints: { left: [23,25,27,11], right: [24,26,28,12] },
    rest: 108, target: 80, direction: -1, minimum: 16 },
  'straight-leg-raise': { label: '直腿抬高', angleName: '髋关节内角',
    joints: { left: [11,23,25,27], right: [12,24,26,28] },
    rest: 160, target: 135, direction: -1, minimum: 15, straightLeg: true },
  'wall-hold': { label: '靠墙静蹲', joints: { left: [23,25,27,11], right: [24,26,28,12] },
    hold: [90, 125] },
  'ankle-pump': { label: '踝泵放松', angleName: '小腿与足部夹角',
    joints: { left: [25,27,31,23], right: [26,28,32,24] },
    rest: 99, target: 80, direction: -1, minimum: 12, shortDistal: true }
};
// Engineering thresholds for side-view prototype testing. No clinical validation.
export const limits = { visibility: .65, framingVisibility: .35, margin: .02, segment: .045, stableFrames: 4,
  frameGapMs: 350, maxJump: 35, tooFastMs: 900, compensationDegrees: 25 };
export const kneeLimits = { sideRatio: .62, thighTilt: 35, torsoEnter: 14, torsoExit: 9,
  torsoHoldMs: 250, referenceFrames: 4, referenceDrift: 6, limbRatioChange: .30 };
export const flagLabels = { measurement: '侧位或投影证据不足', amplitude: '幅度低于原型参考', speed: '周期过短', compensation: '可能出现上臂或大腿摆动', torso: '疑似躯干倾斜代偿' };

export function angle(a, b, c, aspect = 1) {
  if (!Number.isFinite(aspect) || aspect <= 0 ||
      ![a,b,c].every(point => Number.isFinite(point?.x) && Number.isFinite(point?.y))) return null;
  const u = [(a.x - b.x) * aspect, a.y - b.y];
  const v = [(c.x - b.x) * aspect, c.y - b.y];
  const length = Math.hypot(...u) * Math.hypot(...v);
  if (!Number.isFinite(length) || length < 1e-8) return null;
  return Math.acos(Math.min(1, Math.max(-1, (u[0]*v[0] + u[1]*v[1]) / length))) * 180 / Math.PI;
}

export function createCounter(rule) {
  let ready = false;
  let sequence = 0;
  let cycle = null;
  return {
    get cycleId() { return cycle?.cycleId ?? null; },
    reset() { ready = false; cycle = null; },
    step(value, time, compensation, torsoCompensation = false) {
      const atRest = rule.direction * (value - rule.rest) <= 0;
      if (!ready) { ready = atRest; return null; }
      const excursion = rule.direction * (value - rule.rest);
      if (!cycle && excursion >= 8) cycle = { cycleId: ++sequence, started: time, peak: value, peakAt: time, compensation: false, torso: false };
      if (!cycle) return null;
      if (rule.direction * (value - cycle.peak) > 0) {
        cycle.peak = value;
        cycle.peakAt = time;
      }
      cycle.compensation ||= compensation;
      cycle.torso ||= torsoCompensation;
      if (!atRest) return null;
      const ended = cycle;
      cycle = null;
      if (rule.direction * (ended.peak - rule.rest) < rule.minimum) return null;
      const flags = [];
      if (rule.direction * (ended.peak - rule.target) < 0) flags.push('amplitude');
      if (time - ended.started < limits.tooFastMs) flags.push('speed');
      if (ended.compensation) flags.push('compensation');
      if (ended.torso) flags.push('torso');
      return { flags, peak: Math.round(ended.peak), peakAt: ended.peakAt,
        cycleId: ended.cycleId, started: ended.started, peakInnerDeg: ended.peak };
    }
  };
}

const degrees = radians => radians * 180 / Math.PI;
function angularDifference(a, b) {
  const difference = a - b;
  return Math.abs(degrees(Math.atan2(Math.sin(difference), Math.cos(difference))));
}

export function createMeasurement(rule, side, options = {}) {
  const counter = createCounter(rule);
  const stats = { holdMs: 0, bestHoldMs: 0, frames: 0, usable: 0, min: null, max: null, reps: 0, clean: 0,
    flags: { amplitude: 0, speed: 0, compensation: 0, torso: 0 }, rejected: {} };
  const advanced = rule.seated && ['B', 'C'].includes(options.mode) ? createKneeAssessment(side, options, stats) : null;
  if (rule.seated && !advanced) stats.cycles = [];
  Object.assign(stats, { activeFrames: 0, activeUsableFrames: 0, goodFrames: 0, activeMs: 0,
    durationMs: 0, setupMs: 0, algorithmVersion: stats.algorithmVersion ?? 'legacy-A-2.0' });
  let origin, clock, previousTime, previousUsable = false;
  let previous = null;
  let stable = 0;
  let smoothed = null;
  let baseline = null;
  let reference = [];
  let torsoSince = null;
  let torsoCompensation = false;
  let holdStart = null;
  let holdLast = null;

  function interrupt() {
    previous = null;
    advanced?.reset();
    previousUsable = false;
    stable = 0;
    smoothed = null;
    baseline = null;
    reference = [];
    torsoSince = null;
    torsoCompensation = false;
    holdStart = holdLast = null;
    counter.reset();
  }

  function sample(landmarks, aspect, time, stalled = false) {
    stats.frames++;
    const features = { qualityStatus: 'unavailable', viewEvidence: 'unknown', viewRatio: null,
      angleJumpDeg: null, limbRatioChange: null, framingCoverage: null, intervalMs: null,
      calibrationId: advanced?.reference?.calibrationId ?? null };
    const wasActive = stats.usable > 0;
    if (wasActive) stats.activeFrames++;
    const points = rule.joints[side].map(index => landmarks?.[index]);
    const visibility = points.every(point => Number.isFinite(point?.visibility))
      ? Math.min(...points.map(point => point.visibility)) : null;
    const unavailable = (code, message) => {
      stats.rejected[code] = (stats.rejected[code] ?? 0) + 1;
      return { ...features, visibility, code, message };
    };
    const fail = (code, message) => { interrupt(); return unavailable(code, message); };
    if (!Number.isFinite(time) || time < 0 || (clock != null && time <= clock)) {
      return fail('timestamp', '采样时间异常，等待稳定画面。');
    }
    origin ??= time;
    clock = time;
    stats.durationMs = time - origin;
    features.elapsedMs = stats.durationMs;
    features.intervalMs = previousTime == null ? null : time - previousTime;
    if (features.intervalMs != null && features.intervalMs <= limits.frameGapMs) {
      if (previousUsable) stats.activeMs += features.intervalMs;
      else stats.setupMs += features.intervalMs;
    }
    previousTime = time;
    previousUsable = false;
    if (!Number.isFinite(aspect) || aspect <= 0) return fail('geometry', '视频尺寸异常。');
    if (stalled) return fail('video_stalled', '视频画面暂未更新，请检查摄像头或重新启动。');
    if (advanced && previous && previous.aspect !== aspect) return fail('framing', '画幅改变，请重新建立参考。');
    if (!landmarks?.length) return fail('no_pose', '未检测到人体。请让训练者进入画面，避免逆光。');
    const inFrame = point => point && [point.x,point.y].every(value => Number.isFinite(value) && value >= limits.margin && value <= 1-limits.margin);
    const framing = [landmarks[side === 'left' ? 27 : 28]];
    if (!(options.mode === 'C' && options.offlineWithoutHead === true)) framing.unshift(landmarks[0]);
    const required = [...new Set([...rule.joints[side], 0, side === 'left' ? 27 : 28])];
    features.framingCoverage = required.filter(i => inFrame(landmarks[i])).length / required.length;
    if (framing.some(point => point && !inFrame(point))) {
      return fail('cropped', '头部或训练侧脚踝超出取景范围。请后移摄像头或重新取景。');
    }
    if (points.some(point => point && !inFrame(point))) {
      return fail('cropped', '训练侧关节或躯干未完整入镜。请后移摄像头或重新取景。');
    }
    if (visibility === null || visibility < limits.visibility ||
        framing.some(point => !Number.isFinite(point?.visibility) || point.visibility < limits.framingVisibility)) {
      return fail('occluded', '训练侧关键点不清楚。请检查左右侧选择、移开椅背或衣物遮挡，并改善照明。');
    }
    const [proximal, joint, distal, torso] = points;
    const length = (a, b) => Math.hypot((a.x-b.x)*aspect, a.y-b.y);
    const segments = [length(proximal,joint), length(joint,distal), length(proximal,torso)];
    if (segments[2] < limits.segment * 2) {
      return fail('too_small', '人体在画面中太小。请适当靠近摄像头，并保留头部和脚踝。');
    }
    if (segments.some((value, index) => value < (rule.shortDistal && index === 1 ? .022 : limits.segment))) {
      return fail('projection', '关节在画面中重叠。请将摄像头移到训练侧的正侧面。');
    }
    if (rule.straightLeg) {
      if (Math.abs(proximal.y - joint.y) > Math.abs((proximal.x - joint.x) * aspect) * .65) {
        return fail('lying_setup', '请从侧面拍摄平躺姿势，并让肩、髋、膝与脚踝入镜。');
      }
      if (angle(joint, distal, torso, aspect) < 155) {
        return fail('knee_bent', '测到膝部弯曲，暂不计次。请核对动作示范或专业人员的指导。');
      }
    }
    if (rule.seated) {
      const ratios = [];
      for (const [left,right] of [[11,12],[23,24]]) {
        const pair = [landmarks[left], landmarks[right]];
        if (pair.every(p => inFrame(p) && Number.isFinite(p.visibility) && p.visibility >= limits.visibility)) {
          ratios.push(Math.abs(pair[0].x - pair[1].x) * aspect / segments[2]);
        }
      }
      features.viewRatio = ratios.length ? Math.max(...ratios) : null;
      if (features.viewRatio > kneeLimits.sideRatio) {
        features.viewEvidence = 'frontal';
        return fail('frontal', '可能拍到了正面或斜面。请从训练侧正侧面拍摄。');
      }
      if (ratios.length === 2) features.viewEvidence = 'proxy';
    }
    const ratio = segments[1] / segments[0];
    const referencePose = advanced?.reference ?? baseline;
    if (rule.seated && referencePose) {
      features.limbRatioChange = Math.abs(ratio / referencePose.ratio - 1);
      if (features.limbRatioChange > kneeLimits.limbRatioChange ||
          (advanced && Math.abs(segments[2] / referencePose.scale - 1) > advanced.config.scaleChange)) {
        return fail('projection', '投影比例或取景变化较大，请固定机位重新建立参考。');
      }
    }
    const value = angle(proximal, joint, distal, aspect);
    if (value === null) return fail('geometry', '关键点几何关系无效。请调整取景。');
    if (previous) {
      features.angleJumpDeg = Math.abs(value - previous.value);
      if (time - previous.time > limits.frameGapMs || features.angleJumpDeg > limits.maxJump) {
        const code = time - previous.time > limits.frameGapMs ? 'gap' : 'jump';
        interrupt();
        if (advanced) return unavailable(code, '画面间断或角度突变，请重新建立参考。');
      }
    }
    const alpha = advanced && previous ? -Math.expm1(-(time - previous.time) / advanced.config.tauMs) : .35;
    previous = { value, time, aspect };
    stable++;
    smoothed = smoothed === null ? value : alpha * value + (1 - alpha) * smoothed;
    const orientation = Math.atan2(joint.y-proximal.y,(joint.x-proximal.x)*aspect);
    const trunk = Math.atan2((torso.x-proximal.x)*aspect, proximal.y-torso.y);
    const atRest = rule.direction * (smoothed-rule.rest) <= 0;
    const thighTilt = degrees(Math.atan2(joint.y-proximal.y, Math.abs(joint.x-proximal.x)*aspect));
    let event;
    let compensation, trunkChange;
    if (advanced) {
      const good = features.viewEvidence === 'proxy' &&
        (features.limbRatioChange == null || features.limbRatioChange <= advanced.config.softRatioChange) &&
        advanced.reference?.viewEvidence !== 'unknown';
      event = advanced.step({ value, filtered: smoothed, time, elapsedMs: stats.durationMs, aspect,
        rest: atRest && value <= rule.rest && Math.abs(thighTilt) <= kneeLimits.thighTilt,
        shank: degrees(Math.atan2(Math.abs((distal.x-joint.x)*aspect), distal.y-joint.y)),
        orientation: thighTilt, trunk: degrees(trunk), scale: segments[2], ratio, good });
      if (!event) return unavailable(advanced.setupCode ?? 'setup', '请坐稳并让小腿自然下垂，等待本次参考建立。');
      features.qualityStatus = good && advanced.reference.viewEvidence === 'proxy' ? 'good' : 'uncertain';
      compensation = event.compensation;
      torsoCompensation = event.torsoCompensation;
      trunkChange = event.trunkDeltaDeg;
    } else {
      if (stable < limits.stableFrames) return unavailable('unstable', '等待连续画面稳定。');
      if (rule.seated && !baseline) {
        if (!atRest || Math.abs(thighTilt) > kneeLimits.thighTilt) {
          reference = [];
          return unavailable('setup', '请坐稳，让大腿有支撑、小腿自然下垂，短暂停留以建立本次参考姿势。');
        }
        const first = reference[0];
        if (first && (angularDifference(trunk, first.trunk) > kneeLimits.referenceDrift ||
            angularDifference(orientation, first.orientation) > kneeLimits.referenceDrift ||
            Math.abs(value - first.value) > kneeLimits.referenceDrift)) reference = [];
        reference.push({ trunk, orientation, ratio, value });
        if (reference.length < kneeLimits.referenceFrames) return unavailable('setup', '正在记录本次坐姿参考，请保持不动。');
        baseline = reference[0];
      } else if (!baseline && atRest) {
        baseline = { orientation };
      }
      compensation = !!baseline && angularDifference(orientation, baseline.orientation) > limits.compensationDegrees;
      trunkChange = rule.seated ? angularDifference(trunk, baseline.trunk) : null;
      if (trunkChange >= kneeLimits.torsoEnter) {
        torsoSince ??= time;
        torsoCompensation ||= time - torsoSince >= kneeLimits.torsoHoldMs;
      } else {
        torsoSince = null;
        if (trunkChange < kneeLimits.torsoExit) torsoCompensation = false;
      }
      features.qualityStatus = rule.seated && features.viewEvidence === 'unknown' ? 'uncertain' : 'good';
      if (rule.seated) features.thighDeltaDeg = angularDifference(orientation, baseline.orientation);
    }
    let holding = false;
    if (rule.hold) {
      const [lower, upper] = rule.hold;
      const slack = holdStart === null ? 0 : 4;
      holding = smoothed >= lower - slack && smoothed <= upper + slack;
      if (holding) {
        holdStart ??= time;
        if (holdLast !== null) stats.holdMs += time - holdLast;
        holdLast = time;
        stats.bestHoldMs = Math.max(stats.bestHoldMs, time - holdStart);
      } else {
        holdStart = holdLast = null;
      }
    }
    const rep = advanced ? event.rep : rule.hold ? null : counter.step(smoothed, time, !rule.shortDistal && compensation, torsoCompensation);
    const rounded = Math.round(smoothed);
    if (rule.seated && !advanced) {
      features.cycleId = rep?.cycleId ?? counter.cycleId;
      if (rep) {
        stats.cycles.push({ cycleId: rep.cycleId, startMs: rep.started - origin, peakMs: rep.peakAt - origin,
          endMs: time - origin, durationMs: time - rep.started, peakInnerDeg: rep.peakInnerDeg,
          excursionDeg: rep.peakInnerDeg - rule.rest, returnDeg: smoothed, flags: rep.flags });
      }
    }
    if (!wasActive) stats.activeFrames++;
    stats.activeUsableFrames++;
    previousUsable = true;
    if (features.qualityStatus === 'good') stats.goodFrames++;
    stats.usable++;
    stats.min = stats.min === null ? rounded : Math.min(stats.min, rounded);
    stats.max = stats.max === null ? rounded : Math.max(stats.max, rounded);
    if (rep) {
      stats.reps++;
      if (!rep.flags.length) stats.clean++;
      for (const flag of rep.flags) stats.flags[flag]++;
    }
    return { ...features, ...event, rawAngleDeg: value, filteredAngleDeg: smoothed, trunkDeltaDeg: trunkChange,
      flexionDeg: rule.seated ? 180 - smoothed : null, value: rounded, visibility, rep, holding, compensation: !rule.hold && !rule.shortDistal && compensation, torsoCompensation,
      trunkChange: trunkChange === null ? null : Math.round(trunkChange),
      message: features.qualityStatus === 'uncertain' ? '侧位证据不足或投影波动，限制比较。' : '测量可用 · 侧面二维角度估算' };
  }
  return {
    sample, stats,
    interrupt() {
      interrupt();
      previousTime = null;
    }
  };
}
