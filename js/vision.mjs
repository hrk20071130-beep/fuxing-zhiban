import { createKneeFeedback, describeAttempts } from './knee-feedback.mjs?v=2.3.0';
import { createGuidance } from './guidance.mjs?v=2.1.0';
import { createCamera } from './camera.mjs?v=2.3.0';
import { createMeasurement, flagLabels, rules } from './measurement.mjs?v=2.1.0';

import { createReplay, drawReplay, replayCsv, retainedReplays } from './replay.mjs?v=2.1.0';
import { createPairedMeasurement, csvLine, openRecords, removeResearch, researchCsv, sessionSummary } from './research.mjs?v=2.1.0';
import { baselineComparison, buildBaseline, comparable, personalTrend } from './baseline.mjs?v=2.3.0';

const byId = id => document.getElementById(id);
const exercise = byId('visionExercise');
const side = byId('visionSide');
const facing = byId('visionFacing');
const saveReplay = byId('saveKneeReplay');
let replayRows = [];
const progress = byId('kneeProgress');
const openLast = byId('openLastVision');
saveReplay.checked = false;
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
const store = openRecords(() => localStorage, storageKey);
let records = store.rows;
const storageStatus = byId('storageStatus');
if (!store.readable) storageStatus.textContent = '无法读取原有存储，本页新增记录请及时导出。';
const consent = byId('researchConsent');
consent.checked = false;
const modeSelect = byId('kneeMode');
let lastSpoken = -Infinity;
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
  facing.disabled = active || !!session?.measurement.research;
  byId('kneeOptions').hidden = exercise.value !== 'knee';
  byId('researchOptions').hidden = !consent.checked;
  for (const input of byId('kneeOptions').querySelectorAll('input,select')) input.disabled = !!session;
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
  status.textContent = !running && /失败|未获授权|不可用|未找到|没有找到|中断|无法读取/.test(message)
    ? message + ' 可重试或返回「今日训练」使用手工演示。' : message;
  stage.hidden = !running;
  if (!running) {
    if (/中断/.test(message)) {
      session?.measurement.mark?.('camera_error',performance.now());
      session?.replay?.interrupt(performance.now(),'camera_error');
    }
    clearMeasurement();
    if (session && !session.measurement.stats.frames) session = null;
  }
  updateControls();
}

function clearMeasurement() {
  session?.observer?.interrupt();
  progress.hidden = true;
  session?.measurement.interrupt();
  metrics.textContent = '角度 — · 关键点可见性 —';
  lastCycleFeedback = '';
  feedback.textContent = '';
  qualityText.textContent = '';
  byId('visionPerformance').textContent = '';
  window.speechSynthesis?.cancel();
}

function pauseCamera(message) {
  session?.measurement.mark?.('camera_pause',performance.now());
  session?.replay?.interrupt(performance.now(), 'camera_pause');
  camera.stop();
  onState(message, false);
}

function onFrame(points, aspect, time, frameState) {
  if (!visible || !permitted()) {
    pauseCamera('自评状态变化，摄像头已关闭。');
    return;
  }
  byId('visionPerformance').textContent = frameState?.fps ?
    '实际采样 '+frameState.fps.toFixed(1)+' 帧/秒 · 平均模型推理 '+frameState.inferenceMs.toFixed(1)+' 毫秒' : '';
  const { measurement } = session;
  const result = measurement.sample(points, aspect, time, frameState?.stalled);
  session.replay?.sample(result, time);
  if (session.observer) {
    const view = session.observer.sample(result);
    progress.hidden = false;
    const next = progress.querySelectorAll('li')[view.step];
    if (!next.hasAttribute('aria-current')) {
      progress.querySelector('[aria-current]')?.removeAttribute('aria-current');
      next.setAttribute('aria-current','step');
    }
    byId('kneePhaseText').textContent = view.text;
    byId('kneeAttemptText').textContent = describeAttempts(session.observer.tally);
    if (result.cycleId != null) lastCycleFeedback = '';
  }
  if (status.textContent !== result.message) status.textContent = result.message;
  const stats = measurement.stats;
  const rule = rules[session.exercise];
  metrics.textContent = (rule.angleName || (session.exercise === 'elbow' ? '肘关节内角' : '膝关节内角')) + ' ' + (result.value === undefined ? '—' : result.value + '°') +
    ' · 关键点可见性 ' + (result.visibility === null ? '—' : Math.round(result.visibility*100) + '%') +
    (rule.hold ? ' · 累计保持 ' + seconds(stats.holdMs) + ' 秒 · 最长连续 ' + seconds(stats.bestHoldMs) + ' 秒' : ' · 计次 ' + stats.reps) + (result.value === undefined ? '' : ' · 范围 ' + stats.min + '–' + stats.max + '°');
  if (rule.seated && result.value !== undefined) {
    metrics.textContent += ' · 示意屈曲角 ' + Math.round(result.flexionDeg) + '°';
  }
  qualityText.textContent = '本次可用检测帧 ' + quality(stats) + '%' +
    (result.trunkChange == null ? '' : ' · 躯干相对参考姿势偏移约 ' + result.trunkChange + '°');
  if (result.value === undefined) {
    lastCycleFeedback = '';
    feedback.textContent = '测量暂不可用。';
    window.speechSynthesis?.cancel();
  } else if (rule.hold) {
    feedback.textContent = result.holding ? '膝角在原型识别区间，正在计时。' : '暂停计时，当前膝角超出原型识别区间。';
  } else if (result.rep) {
    lastCycleFeedback = result.rep.flags.map(key => flagLabels[key]).join('、') || '本次动作周期通过原型规则。';
    feedback.textContent = lastCycleFeedback;
    if (speech.checked && result.qualityStatus === 'good' && time - lastSpoken >= 3500 && !window.speechSynthesis.speaking) {
      const cue = new SpeechSynthesisUtterance(feedback.textContent);
      cue.lang = 'zh-CN';
      cue.voice = window.speechSynthesis.getVoices().find(voice => voice.localService && voice.lang.startsWith('zh'));
      if (cue.voice) {
        lastSpoken = time;
        window.speechSynthesis.speak(cue);
      }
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
  if (!session) {
    const knee = exercise.value === 'knee';
    const mode = knee ? modeSelect.value : 'A';
    const paired = knee && consent.checked;
    if (paired && !byId('device').reportValidity()) return;
    session = { exercise: exercise.value, side: side.value, before: currentAssessment(), mode,
      observer: knee && mode === 'B' ? createKneeFeedback() : null,
      measurement: paired ? createPairedMeasurement(side.value,mode) :
        createMeasurement(rules[exercise.value],side.value,{mode}),
      replay: knee && saveReplay.checked ? createReplay() : null,
      metadata: paired ? { anonymousParticipantId: byId('participant').value.trim(),
        recordingDeviceCategory: byId('device').value, deviceCode: byId('deviceCode').value.trim(),
        captureCondition: byId('condition').value, facing: facing.value } : {} };
  }
  openLast.hidden = true;
  camera.start({ facingMode: facing.value });
};
consent.onchange = updateControls;
exercise.onchange = () => {
  consent.checked = saveReplay.checked = false;
  updateControls();
};
calibrate.onclick = () => {
  session?.measurement.mark?.('recalibration',performance.now());
  session?.replay?.interrupt(performance.now(), 'recalibration');
  clearMeasurement();
  status.textContent = '请返回起始坐姿并保持稳定，重新建立参考。';
};
pause.onclick = () => pauseCamera('已暂停，摄像头已关闭。');

function saveSession(reason) {
  const stats = session?.measurement.stats;
  session?.observer?.interrupt('unfinished');
  camera.stop();
  onState('摄像头已关闭。', false);
  if (!stats?.frames) { session = null; updateControls(); return; }
  const row = { schemaVersion: 3, source: 'camera', dataSource: 'real', day: dateKey(),
    time: new Date().toISOString(), sessionId: crypto.randomUUID(), exercise: session.exercise,
    side: session.side, before: session.before, reason, mode: session.mode, ...session.metadata,
    ...sessionSummary(session.measurement), research: session.measurement.research, replay: session.replay?.data };
  if (row.exercise === 'knee') {
    row.angleConvention = 'hip-knee-ankle-inner-2d-deg';
    row.sampleProtocolId = 'knee-p1';
  }
  if (session.observer) row.attempts = {...session.observer.tally};
  researchSelector.value = '';
  records = [...records,row];
  const withReplay = records.filter(item => item.replay && item.dataSource !== 'synthetic');
  for (const item of withReplay.slice(0, Math.max(0, withReplay.length - retainedReplays))) delete item.replay;
  const persisted = store.write(records);
  storageStatus.textContent = persisted ? '' : '存储空间不足、存储受限或其他标签页已修改数据。离开前请导出本页记录。';
  consent.checked = saveReplay.checked = false;
  byId('reportExercise').value = row.exercise;
  byId('reportSide').value = row.side;
  openLast.hidden = reason !== 'finished';
  byId('participant').value = '';
  byId('deviceCode').value = '';
  session = null;
  status.textContent = persisted ? '视觉训练摘要已保存。' : '浏览器存储不可用，摘要可在本页报告中导出。';
  updateControls();
  renderReport();
}

save.onclick = () => saveSession('finished');
stop.onclick = () => {
  stoppedForSymptoms = true;
  saveSession('symptoms');
  status.textContent = (storageStatus.textContent || '') + '已停止训练。请联系医生或康复专业人员。若出现突发持续胸痛，或胸痛伴呼吸困难或濒晕，请联系当地急救服务。';
};

document.addEventListener('rehab:navigate', event => {
  visible = event.detail === 'vision';
  if (!visible && session) saveSession('left');
  if (!visible) {
    consent.checked = saveReplay.checked = false;
    openLast.hidden = true;
  }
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

const selected = () => records.filter(item => item.dataSource !== 'synthetic' && item.exercise === byId('reportExercise').value &&
  item.side === byId('reportSide').value);
const quality = row => Math.round(100*row.usable/row.frames);
const seconds = ms => ((ms ?? 0)/1000).toFixed(1);
const activity = row => rules[row.exercise].hold ? '累计保持 ' + seconds(row.holdMs) + ' 秒' : '计次 ' + row.reps;
const range = row => row.usable ? row.max-row.min : null;
const formatFlags = (flags, row) => Object.entries(flagLabels).filter(([key]) =>
  key in flags && !(key === 'amplitude' && row.mode === 'B' && !row.target))
  .map(([key, label]) => label + ' ' + flags[key] + ' 次').join(' · ');
const rejectedLabels = { jump: '角度突变', gap: '间隔过长', timestamp: '时间异常', framing: '画幅改变', no_pose: '未跟踪', video_stalled: '画面停滞', cropped: '裁切', occluded: '可见性不足', too_small: '距离过远',
  projection: '投影异常', frontal: '疑似非侧位', geometry: '几何异常', lying_setup: '平躺取景不清楚', knee_bent: '抬腿时膝部弯曲', unstable: '画面不稳', setup: '等待坐姿参考' };
const formatRejected = counts => Object.entries(counts ?? {}).map(([key, count]) =>
  (rejectedLabels[key] ?? key) + ' ' + count + ' 帧').join(' · ');

function renderReport() {
  const rows = selected();
  const last = rows.at(-1);
  renderReplayOptions(rows);
  renderResearch(rows);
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
    ' · 可用帧 ' + quality(last) + '% · ' + formatFlags(last.flags,last) : '该动作和侧别暂无摄像头记录。';
  const attempts = describeAttempts(last?.attempts);
  byId('visionAttempts').hidden = !attempts;
  byId('visionAttempts').textContent = attempts;
  byId('visionRejections').textContent = formatRejected(last?.rejected);
  const history = rows.slice(0,-1).filter(row => row.usable && quality(row) >= 70 &&
    (row.exercise !== 'knee' || (row.mode === last.mode && row.algorithmVersion === last.algorithmVersion &&
      (last.mode !== 'B' || comparable(row,last))))).slice(-5);
  if (last?.exercise === 'knee') {
    const coverage = last.activeFrames ? Math.round(100*last.activeUsableFrames/last.activeFrames) + '%' : '—';
    const summary = last.medianDurationMs ? ' · 周期幅度中位数 ' + last.medianExcursionDeg.toFixed(1) +
      '° · 时长中位数 ' + seconds(last.medianDurationMs) + ' 秒 · 疑似代偿时间占比 ' +
      Math.round(last.compensationRatio*100) + '%' : '';
    byId('visionBaseline').textContent = (last.mode ? '算法 ' + last.mode : '旧版记录') +
      ' · 全程角度跨度 ' + (last.usable ? range(last) + '°' : '—') + ' · 活动阶段可用帧 ' + coverage + summary +
      '。旧版、不同算法、侧别、设备或机位不可直接比较。个人基线需经同意的 B 模式科研记录。';
  } else {
    byId('visionBaseline').textContent = '';
  }
  if (last?.usable && quality(last) >= 70 && history.length) {
    const average = history.reduce((sum, row) => sum + range(row), 0)/history.length;
    const difference = Math.round(range(last)-average);
    byId('visionBaseline').textContent += ' 本次角度跨度 ' + range(last) + '°。同版本、动作、侧别最近 ' +
      history.length + ' 次可用帧占比至少 70% 的记录，平均跨度 ' + Math.round(average) + '°。差值 ' +
      difference + '°，取景和光线变化可影响比较。';
  } else if (last?.exercise !== 'knee') {
    byId('visionBaseline').textContent = '历史跨度比较需要本次及至少一条同动作同侧、可用帧占比至少 70% 的记录。';
  }

  byId('visionTrend').replaceChildren(...rows.slice(-10).map(row => {
    const item = document.createElement('div');
    item.className = 'record-item';
    const label = document.createElement('div');
    label.textContent = row.day + ' · ' + (row.mode ?? '旧版') + ' · ' + (row.usable ? '最小 ' + row.min + '° / 最大 ' + row.max + '°' : '无可用角度') +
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

const researchSelector = byId('researchRecord');
let researchRows = [];
const currentResearch = () => researchRows.find(row => row.sessionId === researchSelector.value);

function renderResearch(rows) {
  const prior = researchSelector.value;
  researchRows = rows.filter(row => row.research).reverse();
  byId('researchReport').hidden = !researchRows.length;
  researchSelector.replaceChildren(...researchRows.map(row => new Option(
    new Date(row.time).toLocaleString('zh-CN') + ' · ' + row.mode + ' · ' +
    (row.anonymousParticipantId || '未填代号') + ' · ' + row.recordingDeviceCategory + ' ' + row.deviceCode, row.sessionId)));
  if (researchRows.some(r=>r.sessionId===prior)) researchSelector.value = prior;
  showResearch();
}

function renderCycles() {
  const panel = byId('cycleTable');
  panel.replaceChildren();
  const cycles = currentResearch()?.research.B?.cycles ?? [];
  const indexed = cycles.map((cycle,i)=>({cycle,n:i+1})).filter(({cycle})=>
    !byId('flaggedOnly').checked || cycle.flags?.length);
  if (!indexed.length) {
    panel.textContent = cycles.length ? '本次没有带提示的完整周期。' : '本次没有完整周期。';
    return;
  }
  const table = document.createElement('table');
  table.createCaption().textContent = '显示 '+indexed.length+' / '+cycles.length+' 个完整周期';
  const header = table.createTHead().insertRow();
  for (const name of ['序号','峰值内角','幅度','时长','躯干偏移','大腿偏移','原型判定']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = name;
    header.append(th);
  }
  const deg = value=>Number.isFinite(value) ? value.toFixed(1)+'°' : '—';
  const body = table.createTBody();
  for (const {cycle:c,n} of indexed) {
    const tr = body.insertRow();
    const flags = c.flags?.map(key=>flagLabels[key] ?? key).join('、');
    for (const value of [n,deg(c.peakInnerDeg),deg(c.excursionDeg),
      Number.isFinite(c.durationMs) ? seconds(c.durationMs)+' 秒' : '—',
      deg(c.trunkDeviationMaxDeg),deg(c.thighDeviationMaxDeg),flags || (c.flags ? '通过' : '—')]) {
      tr.insertCell().textContent = value;
    }
  }
  panel.append(table);
}
byId('flaggedOnly').onchange = renderCycles;

function renderPersonalTrend(row) {
  const panel = byId('personalTrend');
  const sessions = personalTrend(records,row);
  panel.replaceChildren();
  panel.hidden = sessions.length < 2;
  if (panel.hidden) return;
  const table = document.createElement('table');
  table.createCaption().textContent = '同条件 B 模式 · 最近合格会话';
  const header = table.createTHead().insertRow();
  for (const name of ['日期','通过周期','幅度中位数','幅度波动 MAD','时长中位数','往返估算速度']) {
    const cell = document.createElement('th');
    cell.textContent = name;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const s of sessions) {
    const tr = body.insertRow();
    for (const value of [new Date(s.time).toLocaleString('zh-CN'), s.count, s.amplitude.toFixed(1)+'°',
      s.dispersion.toFixed(1)+'°',seconds(s.duration)+' 秒',s.speed.toFixed(1)+'°/秒']) tr.insertCell().textContent = value;
  }
  const note = document.createElement('p');
  note.className = 'tool-note';
  note.textContent = '波动为幅度中位绝对偏差。往返速度取各周期两倍幅度除以时长的中位数。';
  panel.append(table,note);
}

function showResearch() {
  const row = currentResearch();
  byId('flaggedOnly').checked = false;
  renderCycles();
  if (!row) {
    for (const id of ['researchSummary','baselineStatus','personalTrend']) byId(id).replaceChildren();
    return;
  }
  renderPersonalTrend(row);
  const { A, B, truncated } = row.research;
  byId('researchSummary').textContent = [A,B].map((stats,i) =>
    (i ? 'B' : 'A') + ' 完整 ' + stats.reps + ' 次，通过 ' + stats.clean + ' 次，全程可用 ' + quality(stats) + '%'
  ).join(' · ') + (truncated ? '。派生帧已达上限，后续仅保留统计和周期。' : '');
  const saved = records.find(item => item.baseline && comparable(item,row))?.baseline;
  const comparison = baselineComparison(records,row);
  const candidate = buildBaseline(records,row);
  byId('buildBaseline').disabled = !candidate;
  byId('baselineStatus').textContent = (saved ?
    '基线建于 ' + saved.createdAt.slice(0,10) + '，取自 ' + saved.sessionIds.length + ' 次会话的 ' +
    saved.cycles + ' 个合格周期。幅度中位数 ' + saved.excursionDeg.toFixed(1) + '°，中位绝对偏差 ' +
    saved.madDeg.toFixed(1) + '°，时长中位数 ' + seconds(saved.durationMs) + ' 秒。' : '') +
    (comparison ? '本次合格周期幅度中位数相差 ' + comparison.difference.toFixed(1) + '°。' :
      '暂不比较。基线需要至少两次同条件 B 会话，参与者和设备代号必填。每次须正常结束、未截断，至少 3 个合格周期，全程良好帧和活动可用帧均不低于 85%。仅比较基线来源之后、符合条件且无测量警告的会话。');
}

function saveChanges(next) {
  if (!store.write(next)) {
    storageStatus.textContent = '写入失败，变更未保存。请先导出数据，核对可用空间和其他标签页。';
    return;
  }
  records = next;
  storageStatus.textContent = '已更新本机科研记录。';
  renderReport();
}
researchSelector.onchange = showResearch;
byId('buildBaseline').onclick = () => {
  const row = currentResearch();
  const baseline = buildBaseline(records,row);
  if (!baseline || !confirm('确认使用截至所选记录的同条件 ' + baseline.sessionIds.length +
    ' 次会话建立个人基线？这将替换该条件的已有基线。')) return;
  const next = records.map(item => {
    if (!comparable(item,row)) return item;
    const copy = {...item};
    delete copy.baseline;
    if (item.sessionId === baseline.sessionIds.at(-1)) copy.baseline = baseline;
    return copy;
  });
  saveChanges(next);
};
for (const button of document.querySelectorAll('[data-csv]')) {
  button.onclick = () => {
    const row = currentResearch();
    if (row) downloadCsv(researchCsv(row,button.dataset.csv),'复行智伴-' + button.dataset.csv + '.csv');
  };
}
function confirmRemoval(all) {
  const row = currentResearch();
  if (!row || !confirm('确认永久删除' + (all ? '双侧所有' : '所选会话的') +
    '科研数据及关联基线？普通训练摘要和单独勾选的复盘曲线会保留。')) return;
  saveChanges(removeResearch(records,all ? 'all' : row.sessionId));
}
byId('removeOne').onclick = () => confirmRemoval(false);
byId('removeAll').onclick = () => confirmRemoval(true);


function renderReplayOptions(rows) {
  const panel = byId('kneeReplay');
  panel.hidden = byId('reportExercise').value !== 'knee';
  if (panel.hidden) return;
  replayRows = rows.filter(row => row.replay?.frames.length).reverse();
  const selector = byId('kneeReplayRecord');
  selector.replaceChildren(...replayRows.map((row, index) => {
    const time = new Date(row.time).toLocaleString('zh-CN');
    return new Option(time + ' · ' + (row.mode ?? '旧版') + ' · ' + row.reps + ' 次', index);
  }));
  byId('kneeReplayTools').hidden = !replayRows.length;
  displayReplay();
}

function displayReplay() {
  const row = replayRows[+byId('kneeReplayRecord').value];
  const chart = byId('kneeReplayChart');
  chart.hidden = !row;
  byId('kneeReplayStatus').textContent = row ?
    (row.mode ?? '旧版') + ' · 绿线为二维膝内角，灰带或断线为缺测，蓝点为周期峰值，橙点为疑似躯干倾斜或大腿摆动。' +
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
  const heading = '日期,时间UTC,来源,动作,侧别,结束原因,计次,通过原型规则,最小角度,最大角度,可用帧,总检测帧,幅度,速度,可能肢段摆动,训练前疼痛,训练前疲劳,疑似躯干代偿,未通过测量原因,累计保持秒,最长连续保持秒,算法,算法版本,活动可用帧,活动检测帧,侧位或投影证据不足,B幅度不足未计次,B追踪中断未计次,B暂停或重建未计次,B结束未回位';
  const lines = selected().map(row => csvLine([row.day,row.time,row.source,row.exercise,row.side,row.reason,
    row.reps,row.clean,row.min,row.max,row.usable,row.frames,row.mode === 'B' && !row.target ? null : row.flags.amplitude,row.flags.speed,
    row.flags.compensation,row.before.pain,row.before.fatigue,row.flags.torso ?? '',formatRejected(row.rejected),rules[row.exercise].hold ? seconds(row.holdMs) : '',
    rules[row.exercise].hold ? seconds(row.bestHoldMs) : '',row.mode ?? '旧版',row.algorithmVersion,row.activeUsableFrames,row.activeFrames,row.flags.measurement,
    row.attempts?.short,row.attempts?.signal,row.attempts?.interrupted,row.attempts?.unfinished]));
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
