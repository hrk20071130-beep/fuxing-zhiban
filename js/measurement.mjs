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
export const flagLabels = { amplitude: '幅度低于原型参考', speed: '周期过短', compensation: '可能出现上臂或大腿摆动', torso: '疑似躯干倾斜代偿' };

export function angle(a, b, c, aspect = 1) {
  const u = [(a.x - b.x) * aspect, a.y - b.y];
  const v = [(c.x - b.x) * aspect, c.y - b.y];
  const length = Math.hypot(...u) * Math.hypot(...v);
  if (!Number.isFinite(length) || length < 1e-8) return null;
  return Math.acos(Math.min(1, Math.max(-1, (u[0]*v[0] + u[1]*v[1]) / length))) * 180 / Math.PI;
}

export function createCounter(rule) {
  let ready = false;
  let cycle = null;
  return {
    reset() { ready = false; cycle = null; },
    step(value, time, compensation, torsoCompensation = false) {
      const atRest = rule.direction * (value - rule.rest) <= 0;
      if (!ready) { ready = atRest; return null; }
      const excursion = rule.direction * (value - rule.rest);
      if (!cycle && excursion >= 8) cycle = { started: time, peak: value, peakAt: time, compensation: false, torso: false };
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
      return { flags, peak: Math.round(ended.peak), peakAt: ended.peakAt };
    }
  };
}

const degrees = radians => radians * 180 / Math.PI;
function angularDifference(a, b) {
  const difference = a - b;
  return Math.abs(degrees(Math.atan2(Math.sin(difference), Math.cos(difference))));
}

export function createMeasurement(rule, side) {
  const counter = createCounter(rule);
  const stats = { holdMs: 0, bestHoldMs: 0, frames: 0, usable: 0, min: null, max: null, reps: 0, clean: 0,
    flags: { amplitude: 0, speed: 0, compensation: 0, torso: 0 }, rejected: {} };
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
    const points = rule.joints[side].map(index => landmarks?.[index]);
    const visibility = points.every(point => Number.isFinite(point?.visibility))
      ? Math.min(...points.map(point => point.visibility)) : null;
    const unavailable = (code, message) => {
      stats.rejected[code] = (stats.rejected[code] ?? 0) + 1;
      return { visibility, code, message };
    };
    const fail = (code, message) => { interrupt(); return unavailable(code, message); };
    if (stalled) return fail('video_stalled', '视频画面暂未更新，请检查摄像头或重新启动。');
    if (!landmarks?.length) return fail('no_pose', '未检测到人体。请让训练者进入画面，避免逆光。');
    const inFrame = point => point && [point.x,point.y].every(value => value >= limits.margin && value <= 1-limits.margin);
    const framing = [landmarks[0], landmarks[side === 'left' ? 27 : 28]];
    if (framing.some(point => point && !inFrame(point))) {
      return fail('cropped', '头部或训练侧脚踝超出取景范围。请后移摄像头或重新取景。');
    }
    if (points.some(point => point && !inFrame(point))) {
      return fail('cropped', '训练侧关节或躯干未完整入镜。请后移摄像头或重新取景。');
    }
    if (visibility === null || visibility < limits.visibility ||
        framing.some(point => !(point?.visibility >= limits.framingVisibility))) {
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
    if (rule.seated && [[11,12],[23,24]].some(([left, right]) => {
      const a = landmarks[left], b = landmarks[right];
      return a?.visibility >= limits.visibility && b?.visibility >= limits.visibility &&
        inFrame(a) && inFrame(b) && Math.abs(a.x - b.x) * aspect / segments[2] > kneeLimits.sideRatio;
    })) return fail('frontal', '可能拍到了正面或斜面。请让摄像头从训练侧正侧面拍摄。');
    const ratio = segments[1] / segments[0];
    if (rule.seated && baseline && Math.abs(ratio / baseline.ratio - 1) > kneeLimits.limbRatioChange) {
      return fail('projection', '腿部投影比例变化较大。请固定机位，让小腿在侧面画面内移动。');
    }
    const value = angle(proximal, joint, distal, aspect);
    if (value === null) return fail('geometry', '关键点几何关系无效。请调整取景。');
    if (previous && (Math.abs(value-previous.value) > limits.maxJump || time-previous.time > limits.frameGapMs)) interrupt();
    previous = { value, time };
    stable++;
    smoothed = smoothed === null ? value : .35 * value + .65 * smoothed;
    if (stable < limits.stableFrames) return unavailable('unstable', '等待连续画面稳定。');

    const orientation = Math.atan2(joint.y-proximal.y,(joint.x-proximal.x)*aspect);
    const trunk = Math.atan2((torso.x-proximal.x)*aspect, proximal.y-torso.y);
    const atRest = rule.direction * (smoothed-rule.rest) <= 0;
    if (rule.seated && !baseline) {
      const thighTilt = Math.abs(degrees(Math.atan2(joint.y-proximal.y, Math.abs(joint.x-proximal.x)*aspect)));
      if (!atRest || thighTilt > kneeLimits.thighTilt) {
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
    const compensation = !!baseline && angularDifference(orientation, baseline.orientation) > limits.compensationDegrees;
    const trunkChange = rule.seated ? angularDifference(trunk, baseline.trunk) : null;
    if (trunkChange >= kneeLimits.torsoEnter) {
      torsoSince ??= time;
      torsoCompensation ||= time - torsoSince >= kneeLimits.torsoHoldMs;
    } else {
      torsoSince = null;
      if (trunkChange < kneeLimits.torsoExit) torsoCompensation = false;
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
    const rep = rule.hold ? null : counter.step(smoothed, time, !rule.shortDistal && compensation, torsoCompensation);
    const rounded = Math.round(smoothed);
    stats.usable++;
    stats.min = stats.min === null ? rounded : Math.min(stats.min, rounded);
    stats.max = stats.max === null ? rounded : Math.max(stats.max, rounded);
    if (rep) {
      stats.reps++;
      if (!rep.flags.length) stats.clean++;
      for (const flag of rep.flags) stats.flags[flag]++;
    }
    return { value: rounded, visibility, rep, holding, compensation: !rule.hold && !rule.shortDistal && compensation, torsoCompensation,
      trunkChange: trunkChange === null ? null : Math.round(trunkChange),
      message: '测量可用 · 侧面二维角度估算' };
  }
  return { sample, interrupt, stats };
}
