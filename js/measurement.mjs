export const rules = {
  elbow: { label: '肘关节屈伸', joints: { left: [11,13,15,23], right: [12,14,16,24] },
    rest: 145, target: 65, direction: -1, minimum: 30 },
  knee: { label: '坐位膝关节伸展', joints: { left: [23,25,27,11], right: [24,26,28,12] },
    rest: 110, target: 155, direction: 1, minimum: 25 }
};
// Engineering thresholds for side-view prototype testing. No clinical validation.
export const limits = { visibility: .65, framingVisibility: .35, margin: .02, segment: .045, stableFrames: 4,
  frameGapMs: 350, maxJump: 35, tooFastMs: 900, compensationDegrees: 25 };
export const flagLabels = { amplitude: '幅度低于原型参考', speed: '周期过短', compensation: '可能出现上臂或大腿摆动' };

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
    step(value, time, compensation) {
      const atRest = rule.direction * (value - rule.rest) <= 0;
      if (!ready) { ready = atRest; return null; }
      const excursion = rule.direction * (value - rule.rest);
      if (!cycle && excursion >= 8) cycle = { started: time, peak: value, compensation: false };
      if (!cycle) return null;
      if (rule.direction * (value - cycle.peak) > 0) cycle.peak = value;
      cycle.compensation ||= compensation;
      if (!atRest) return null;
      const ended = cycle;
      cycle = null;
      if (rule.direction * (ended.peak - rule.rest) < rule.minimum) return null;
      const flags = [];
      if (rule.direction * (ended.peak - rule.target) < 0) flags.push('amplitude');
      if (time - ended.started < limits.tooFastMs) flags.push('speed');
      if (ended.compensation) flags.push('compensation');
      return { flags };
    }
  };
}

export function createMeasurement(rule, side) {
  const counter = createCounter(rule);
  const stats = { frames: 0, usable: 0, min: null, max: null, reps: 0, clean: 0,
    flags: { amplitude: 0, speed: 0, compensation: 0 } };
  let previous = null;
  let stable = 0;
  let smoothed = null;
  let baseline = null;

  function interrupt() {
    previous = null;
    stable = 0;
    smoothed = null;
    baseline = null;
    counter.reset();
  }

  function sample(landmarks, aspect, time) {
    stats.frames++;
    const points = rule.joints[side].map(index => landmarks?.[index]);
    const visibility = points.every(point => Number.isFinite(point?.visibility))
      ? Math.min(...points.map(point => point.visibility)) : null;
    const fail = message => { interrupt(); return { visibility, message }; };
    if (!landmarks?.length) return fail('未检测到人体。请调整距离、位置或光照。');
    if (visibility === null || visibility < limits.visibility) return fail('目标关节可见性不足。请移开遮挡并改善光照。');
    const inFrame = point => point && [point.x,point.y].every(value => value >= limits.margin && value <= 1-limits.margin);
    const framing = [landmarks[0], landmarks[side === 'left' ? 27 : 28]];
    if (framing.some(point => !inFrame(point) || !(point.visibility >= limits.framingVisibility))) {
      return fail('头部或训练侧脚踝未清晰入镜。请调整距离与光照。');
    }
    if (points.some(point => !inFrame(point))) {
      return fail('训练所需关节或躯干未完整入镜。请调整取景。');
    }
    const [proximal, joint, distal, torso] = points;
    const length = (a, b) => Math.hypot((a.x-b.x)*aspect, a.y-b.y);
    if ([length(proximal,joint), length(joint,distal), length(proximal,torso)].some(value => value < limits.segment)) {
      return fail('关键点距离过近。请靠近摄像头或调整到侧面。');
    }
    const value = angle(proximal, joint, distal, aspect);
    if (value === null) return fail('关键点几何关系无效。请调整取景。');
    if (previous && (Math.abs(value-previous.value) > limits.maxJump || time-previous.time > limits.frameGapMs)) interrupt();
    previous = { value, time };
    stable++;
    smoothed = smoothed === null ? value : .35 * value + .65 * smoothed;
    if (stable < limits.stableFrames) return { visibility, message: '等待连续画面稳定。' };
    const orientation = Math.atan2(joint.y-proximal.y,(joint.x-proximal.x)*aspect);
    if (baseline === null && rule.direction * (smoothed-rule.rest) <= 0) baseline = orientation;
    const difference = orientation - baseline;
    const compensation = baseline !== null &&
      Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference))) * 180 / Math.PI > limits.compensationDegrees;
    const rep = counter.step(smoothed, time, compensation);
    const rounded = Math.round(smoothed);
    stats.usable++;
    stats.min = stats.min === null ? rounded : Math.min(stats.min, rounded);
    stats.max = stats.max === null ? rounded : Math.max(stats.max, rounded);
    if (rep) {
      stats.reps++;
      if (!rep.flags.length) stats.clean++;
      for (const flag of rep.flags) stats.flags[flag]++;
    }
    return { value: rounded, visibility, rep, compensation,
      message: '测量可用 · 侧面二维角度估算' };
  }
  return { sample, interrupt, stats };
}
