import { createGuidance } from './guidance.mjs?v=2.0.6';
import { createCamera } from './camera.mjs?v=2.0.4';
import { createMeasurement, flagLabels, rules } from './measurement.mjs?v=2.0.6';

import { createReplay, drawReplay, replayCsv, retainedReplays } from './replay.mjs';

const byId = id => document.getElementById(id);
const exercise = byId('visionExercise');
const side = byId('visionSide');
const facing = byId('visionFacing');
const saveReplay = byId('saveKneeReplay');
let replayRows = [];
const calibrate = byId('visionCalibrate');
const qualityText = byId('visionQuality');
const stage = byId('cameraStage');
const status = byId('cameraStatus');
const feedback = byId('visionFeedback');
const metrics = byId('visionMetrics');
const speech = byId('visionSpeech');
const start = byId('visionStart');
const pause = byId('visionPause');
const save = byId('visionSave');
const stop = byId('visionStop');
const storageKey = 'fuxing-vision-v2';
let records = [];
try {
  const stored = JSON.parse(localStorage.getItem(storageKey));
  if (Array.isArray(stored)) records = stored;
} catch { /* Storage may be unavailable. */ }

let session;
let active = false;
let visible = false;
let stoppedForSymptoms = false;
let lastCycleFeedback = '';
function permitted() {
  const assessment = currentAssessment();
  return assessment?.band === 'low' && assessment.source !== 'webmcp' && !stoppedForSymptoms;
}
const camera = createCamera(stage.querySelector('video'), stage.querySelector('canvas'), onFrame, onState);

function updateControls() {
  start.disabled = !permitted() || active;
  pause.disabled = !active;
  stop.disabled = !active && !session;
  save.disabled = !session?.measurement.stats.frames;
  exercise.disabled = side.disabled = !!session;
  facing.disabled = active;
  byId('replayConsent').hidden = exercise.value !== 'knee';
  saveReplay.disabled = !!session;
  byId('kneeSetup').hidden = calibrate.hidden = exercise.value !== 'knee';
  calibrate.disabled = !active || !session?.measurement.stats.frames;
  const captureTip = byId('captureTip');
  captureTip.textContent = movement[exercise.value].tip;
  captureTip.hidden = !captureTip.textContent;
  byId('visionGate').textContent = permitted() ? '今日自评已记录。请遵循专业人员给出的活动范围。' :
    stoppedForSymptoms ? '本页已因身体不适锁定视觉训练。请先寻求专业帮助。' :
    '视觉训练需要今日低风险演示分级。简化分级可使用原有演示，暂停分级会锁定训练。';
}

function onState(message, running) {
  active = running;
  status.textContent = message;
  stage.hidden = !running;
  if (!running) {
    clearMeasurement();
    if (session && !session.measurement.stats.frames) session = null;
  }
  updateControls();
}

function clearMeasurement() {
  session?.measurement.interrupt();
  metrics.textContent = '角度 — · 关键点可见性 —';
  lastCycleFeedback = '';
  feedback.textContent = '';
  qualityText.textContent = '';
  if (speech.checked) window.speechSynthesis?.cancel();
}

function pauseCamera(message) {
  session?.replay?.interrupt(performance.now(), 'camera_pause');
  camera.stop();
  onState(message, false);
}

function onFrame(points, aspect, time, frameState) {
  if (!visible || !permitted()) {
    pauseCamera('自评状态变化，摄像头已关闭。');
    return;
  }
  const { measurement } = session;
  const result = measurement.sample(points, aspect, time, frameState?.stalled);
  session.replay?.sample(result, time);
  if (status.textContent !== result.message) status.textContent = result.message;
  const stats = measurement.stats;
  const rule = rules[session.exercise];
  metrics.textContent = (rule.angleName || (session.exercise === 'elbow' ? '肘关节内角' : '膝关节内角')) + ' ' + (result.value === undefined ? '—' : result.value + '°') +
    ' · 关键点可见性 ' + (result.visibility === null ? '—' : Math.round(result.visibility*100) + '%') +
    (rule.hold ? ' · 累计保持 ' + seconds(stats.holdMs) + ' 秒 · 最长连续 ' + seconds(stats.bestHoldMs) + ' 秒' : ' · 计次 ' + stats.reps) + (result.value === undefined ? '' : ' · 范围 ' + stats.min + '–' + stats.max + '°');
  qualityText.textContent = '本次可用检测帧 ' + quality(stats) + '%' +
    (result.trunkChange == null ? '' : ' · 躯干相对参考姿势偏移约 ' + result.trunkChange + '°');
  if (result.value === undefined) {
    lastCycleFeedback = '';
    feedback.textContent = '测量暂不可用。';
    if (speech.checked) window.speechSynthesis?.cancel();
  } else if (rule.hold) {
    feedback.textContent = result.holding ? '膝角在原型识别区间，正在计时。' : '暂停计时，当前膝角超出原型识别区间。';
  } else if (result.rep) {
    lastCycleFeedback = result.rep.flags.map(key => flagLabels[key]).join('、') || '本次动作周期通过原型规则。';
    feedback.textContent = lastCycleFeedback;
    if (speech.checked && !window.speechSynthesis.speaking) {
      const cue = new SpeechSynthesisUtterance(feedback.textContent);
      cue.lang = 'zh-CN';
      cue.voice = window.speechSynthesis.getVoices().find(voice => voice.localService && voice.lang.startsWith('zh'));
      if (cue.voice) window.speechSynthesis.speak(cue);
    }
  } else if (result.torsoCompensation) {
    feedback.textContent = '疑似躯干倾斜代偿。请对照坐姿参考。';
  } else if (result.compensation) {
    feedback.textContent = flagLabels.compensation;
  } else {
    feedback.textContent = lastCycleFeedback;
  }
  if (save.disabled) updateControls();
  if (result.value !== undefined) {
    return { joints: rule.joints[session.side].slice(0, 3), warning: result.torsoCompensation };
  }
}

start.onclick = () => {
  if (!visible || !permitted() || active) return;
  session ??= { exercise: exercise.value, side: side.value, before: currentAssessment(),
    measurement: createMeasurement(rules[exercise.value], side.value),
    replay: exercise.value === 'knee' && saveReplay.checked ? createReplay() : null };
  camera.start({ facingMode: facing.value });
};
exercise.onchange = updateControls;
calibrate.onclick = () => {
  session?.replay?.interrupt(performance.now(), 'recalibration');
  clearMeasurement();
  status.textContent = '请返回起始坐姿并保持稳定，重新建立参考。';
};
pause.onclick = () => pauseCamera('已暂停，摄像头已关闭。');

function saveSession(reason) {
  const stats = session?.measurement.stats;
  camera.stop();
  onState('摄像头已关闭。', false);
  if (!stats?.frames) { session = null; updateControls(); return; }
  records.push({ source: 'camera', day: dateKey(), time: new Date().toISOString(),
    exercise: session.exercise, side: session.side, before: session.before, reason, ...stats,
    replay: session.replay?.data });
  const withReplay = records.filter(row => row.replay);
  for (const row of withReplay.slice(0, Math.max(0, withReplay.length - retainedReplays))) delete row.replay;
  let persisted = true;
  try { localStorage.setItem(storageKey, JSON.stringify(records)); } catch { persisted = false; }
  session = null;
  status.textContent = persisted ? '视觉训练摘要已保存。' : '浏览器存储不可用，摘要可在本页报告中导出。';
  updateControls();
  renderReport();
}

save.onclick = () => saveSession('finished');
stop.onclick = () => {
  stoppedForSymptoms = true;
  saveSession('symptoms');
  status.textContent = '已停止训练。请联系医生或康复专业人员。若出现突发持续胸痛，或胸痛伴呼吸困难或濒晕，请联系当地急救服务。';
};

document.addEventListener('rehab:navigate', event => {
  visible = event.detail === 'vision';
  if (!visible && session) saveSession('left');
  if (event.detail === 'report') renderReport();
  updateControls();
});
document.addEventListener('rehab:state', () => {
  if (!permitted() && session) saveSession('safety');
  updateControls();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && active) pauseCamera('页面已离开前台，摄像头已关闭。');
});
window.addEventListener('pagehide', () => {
  if (session) saveSession('left');
});

const selected = () => records.filter(item => item.exercise === byId('reportExercise').value &&
  item.side === byId('reportSide').value);
const quality = row => Math.round(100*row.usable/row.frames);
const seconds = ms => ((ms ?? 0)/1000).toFixed(1);
const activity = row => rules[row.exercise].hold ? '累计保持 ' + seconds(row.holdMs) + ' 秒' : '计次 ' + row.reps;
const range = row => row.usable ? row.max-row.min : null;
const formatFlags = flags => Object.entries(flagLabels).filter(([key]) => key in flags)
  .map(([key, label]) => label + ' ' + flags[key] + ' 次').join(' · ');
const rejectedLabels = { no_pose: '未跟踪', video_stalled: '画面停滞', cropped: '裁切', occluded: '可见性不足', too_small: '距离过远',
  projection: '投影异常', frontal: '疑似非侧位', geometry: '几何异常', lying_setup: '平躺取景不清楚', knee_bent: '抬腿时膝部弯曲', unstable: '画面不稳', setup: '等待坐姿参考' };
const formatRejected = counts => Object.entries(counts ?? {}).map(([key, count]) =>
  rejectedLabels[key] + ' ' + count + ' 帧').join(' · ');

function renderReport() {
  const rows = selected();
  const last = rows.at(-1);
  renderReplayOptions(rows);
  const totals = rows.reduce((sum, row) => ({ reps: sum.reps+row.reps, clean: sum.clean+row.clean }), { reps: 0, clean: 0 });
  const held = byId('reportExercise').value === 'wall-hold';
  byId('visionTotals').textContent = rows.length ?
    '该动作与侧别累计 ' + rows.length + ' 条记录 · ' + (held ?
      '保持 ' + seconds(rows.reduce((sum, row) => sum + (row.holdMs ?? 0), 0)) + ' 秒' :
      totals.reps + ' 次 · 原型规则通过 ' + (totals.reps ? Math.round(100*totals.clean/totals.reps) + '%' : '—')) : '';
  byId('visionExport').disabled = !last;
  byId('visionSummary').textContent = last ?
    '康复师摘要 · ' + last.day + ' · ' + rules[last.exercise].label + ' · ' + (last.side === 'left' ? '左侧' : '右侧') +
    ' · ' + activity(last) + (held ? ' · 最长连续 ' + seconds(last.bestHoldMs) + ' 秒' :
      ' · 通过原型规则 ' + (last.reps ? last.clean + '/' + last.reps : '暂无完整周期')) +
    ' · 可用帧 ' + quality(last) + '% · ' + formatFlags(last.flags) : '该动作和侧别暂无摄像头记录。';
  byId('visionRejections').textContent = formatRejected(last?.rejected);
  const history = rows.slice(0,-1).filter(row => row.usable && quality(row) >= 70).slice(-5);
  if (last && last.usable && quality(last) >= 70 && history.length) {
    const average = history.reduce((sum, row) => sum + range(row), 0)/history.length;
    const difference = Math.round(range(last)-average);
    byId('visionBaseline').textContent = '本次角度跨度 ' + range(last) + '°。同动作、同侧最近 ' + history.length +
      ' 次可用帧占比至少 70% 的记录，平均跨度 ' + Math.round(average) + '°。差值 ' + difference +
      '°，取景和光线变化可影响比较。';
  } else byId('visionBaseline').textContent = '个人基线需要本次及至少一条同动作同侧、可用帧占比至少 70% 的历史记录。';

  byId('visionTrend').replaceChildren(...rows.slice(-10).map(row => {
    const item = document.createElement('div');
    item.className = 'record-item';
    const label = document.createElement('div');
    label.textContent = row.day + ' · ' + (row.usable ? '最小 ' + row.min + '° / 最大 ' + row.max + '°' : '无可用角度') +
      ' · ' + activity(row) + ' · 可用帧 ' + quality(row) + '%';
    item.append(label);
    if (row.usable) {
      const scale = document.createElement('div');
      scale.className = 'angle-scale';
      scale.setAttribute('aria-hidden', 'true');
      const interval = document.createElement('span');
      interval.style.left = row.min/180*100 + '%';
      interval.style.width = range(row)/180*100 + '%';
      scale.append(interval);
      item.append(scale);
    }
    return item;
  }));
}

function renderReplayOptions(rows) {
  const panel = byId('kneeReplay');
  panel.hidden = byId('reportExercise').value !== 'knee';
  if (panel.hidden) return;
  replayRows = rows.filter(row => row.replay?.frames.length).reverse();
  const selector = byId('kneeReplayRecord');
  selector.replaceChildren(...replayRows.map((row, index) => {
    const time = new Date(row.time).toLocaleString('zh-CN');
    return new Option(time + ' · ' + row.reps + ' 次', index);
  }));
  byId('kneeReplayTools').hidden = !replayRows.length;
  displayReplay();
}

function displayReplay() {
  const row = replayRows[+byId('kneeReplayRecord').value];
  const chart = byId('kneeReplayChart');
  chart.hidden = !row;
  byId('kneeReplayStatus').textContent = row ?
    '绿线为二维膝内角，空白为无有效读数，蓝点为完整周期峰值，橙点为疑似躯干倾斜。' +
    (row.replay.truncated ? ' 本场曲线达到记录上限，后续只保留训练摘要。' : '') :
    '暂无该侧曲线。下次启动摄像头前，勾选「保存本次坐位伸膝角度曲线」。';
  byId('kneeReplayPeaks').textContent = row ? (row.replay.peaks.length ?
    '完整周期峰值：' + row.replay.peaks.map(peak =>
      (peak.ms/1000).toFixed(1) + ' 秒 ' + peak.angle + '°').join(' · ') : '暂无完整周期峰值。') : '';
  if (row) drawReplay(chart, row.replay);
}

function downloadCsv(contents, name) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + contents], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
byId('kneeReplayRecord').onchange = displayReplay;
byId('kneeReplayExport').onclick = () => {
  const row = replayRows[+byId('kneeReplayRecord').value];
  if (row) downloadCsv(replayCsv(row.replay, row.side), '复行智伴-坐位伸膝明细.csv');
};

byId('reportExercise').onchange = byId('reportSide').onchange = renderReport;
byId('visionExport').onclick = () => {
  const heading = '日期,时间UTC,来源,动作,侧别,结束原因,计次,通过原型规则,最小角度,最大角度,可用帧,总检测帧,幅度,速度,可能肢段摆动,训练前疼痛,训练前疲劳,疑似躯干代偿,未通过测量原因,累计保持秒,最长连续保持秒';
  const lines = selected().map(row => [row.day,row.time,row.source,row.exercise,row.side,row.reason,
    row.reps,row.clean,row.min,row.max,row.usable,row.frames,row.flags.amplitude,row.flags.speed,
    row.flags.compensation,row.before.pain,row.before.fatigue,row.flags.torso ?? '',formatRejected(row.rejected),rules[row.exercise].hold ? seconds(row.holdMs) : '',
    rules[row.exercise].hold ? seconds(row.bestHoldMs) : ''].join(','));
  downloadCsv([heading,...lines].join('\r\n'), '复行智伴-视觉训练.csv');
};

byId('speechLabel').hidden = !window.speechSynthesis;
byId('visionNav').hidden = false;
const movement = {
  elbow: { description: '记录肘部弯曲和伸直。', benefit: '帮助练习肘关节的弯曲和伸直活动。', tip: '' },
  knee: { description: '记录坐位时小腿抬起和放下。', benefit: '练习主动伸膝和大腿前侧肌肉发力。', tip: '' },
  'seated-flexion': { benefit: '练习膝盖弯曲的活动范围。', tip: '保持侧面取景和大腿稳定，从小腿稍向前伸的位置开始，弯膝后返回。' },
  'straight-leg-raise': { benefit: '练习抬腿时维持膝盖伸直，帮助大腿前侧肌肉发力。', tip: '摄像头从平躺者侧面拍摄，训练侧靠近镜头。让肩、髋、膝和脚踝入镜。' },
  'wall-hold': { benefit: '练习大腿前侧和臀部肌肉的静态耐力。', tip: '摄像头侧拍并保留全身。系统按可见膝角计时，墙面接触和承重需要自行确认。' },
  'ankle-pump': { benefit: '练习脚踝上下活动，带动小腿肌肉收缩和放松。', tip: '侧拍并确保脚尖清晰入镜。小腿保持稳定，从脚尖向前伸的位置开始，上勾后返回。' }
};
visionLibrary = Object.entries(rules).map(([id, rule]) => ({
  id, name: rule.label, mode: 'vision', visual: rule.hold ? 'AI 姿势计时' : 'AI 摄像头计次',
  ...movement[id], guidance: () => createGuidance(id)
}));
for (const select of [exercise, byId('reportExercise')]) {
  for (const [id, rule] of Object.entries(rules)) {
    if (!Array.from(select.options).some(option => option.value === id)) {
      select.add(new Option(rule.label, id));
    }
  }
}
byId('visionFilter').hidden = false;
renderLibrary();
byId('visionReport').hidden = false;
updateControls();
renderReport();
