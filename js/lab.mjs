import { flagLabels } from './measurement.mjs?v=2.1.0';
import { scenarios, simulate } from './demo-trial.mjs';

const el = id=>document.getElementById(id);
const modes = ['A','B','C','D'];
const scene = el('labScenario');
const seek = el('labSeek');
const play = el('labPlay');
const pose = el('labPose').getContext('2d');
const curve = el('labCurve').getContext('2d');
const reasons = {torso:'躯干偏移持续超过阈值',compensation:'大腿相对初始位置抬起',
  speed:'周期短于 0.9 秒',bilateral:'对侧膝也出现持续伸展',measurement:'部分帧质量不足'};
const phases = {EXTENDING:'伸展', RETURNING:'回位', REST:'参考坐姿', RESET:'坐姿中断'};
let frames, timer, report;

function line(ctx, coordinates, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const [x,y] of coordinates) ctx.lineTo(x,y);
  ctx.stroke();
}

function dot(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x,y,r,0,2*Math.PI);
  ctx.fill();
}

function drawPose({points,results}) {
  pose.clearRect(0,0,720,590);
  const positions = points.map(p=>[p.x*720,p.y*720-30]);
  const d = results[3];
  const visible = points[28].visibility >= .65;
  const color = visible ? '#8bf1d2' : '#ffcf86';
  for (let x=0; x<720; x+=48) line(pose,[[x,0],[x,590]],'#ffffff0c',1);
  for (let y=0; y<590; y+=48) line(pose,[[0,y],[720,y]],'#ffffff0c',1);
  line(pose,[[55,554],[665,554]],'#578798',2);
  line(pose,[[165,254],[165,392],[367,392]],'#598797',16);
  for (const x of [180,350]) line(pose,[[x,395],[x,552]],'#598797',10);
  line(pose,[positions[23],positions[25],positions[27]],'#46758a',35);
  line(pose,[positions[0],positions[12],positions[24]],'#5996a6',45);
  dot(pose,...positions[0],39,'#97c6ce');
  const [sx,sy] = positions[12];
  line(pose,[[sx,sy],[sx+17,sy+96],[333,348]],'#8dc0ca',24);
  const leg = [positions[24],positions[26]];
  if (visible) leg.push(positions[28]);
  line(pose,leg,'#337985',43);
  line(pose,leg,color,7);
  if (visible) {
    const [kx,ky] = positions[26];
    const [ax,ay] = positions[28];
    const [hx,hy] = positions[24];
    const a = Math.atan2(ay-ky,ax-kx);
    line(pose,[[ax,ay],[ax+42*Math.sin(a),ay-42*Math.cos(a)]],color,15);
    pose.beginPath();
    pose.arc(kx,ky,62,a,Math.atan2(hy-ky,hx-kx));
    pose.lineWidth=4;
    pose.strokeStyle='#ffd187';
    pose.stroke();
  } else {
    pose.fillStyle='#ffcf86';
    pose.font='bold 25px system-ui';
    pose.fillText('踝点不可用',448,480);
  }
  line(pose,[positions[12],positions[24]],d.torsoCompensation ? '#ffd187' : '#d6fbfb',5);
  for (const id of [12,24,26,28]) {
    if (id===28 && !visible) continue;
    dot(pose,...positions[id],13,'#092e44');
    dot(pose,...positions[id],8,id===26 ? '#ffd187' : color);
  }
  el('labAngle').textContent = d.value == null ? '—' : d.value+'°';
  el('labPhase').textContent = phases[d.phase] ?? (d.code==='occluded' ? '遮挡中断' : '校准中');
}

function drawCurve(index) {
  curve.clearRect(0,0,840,330);
  const x = i=>84+i*16.5;
  const y = value=>32+(180-value)*2.05;
  curve.font='24px system-ui';
  curve.fillStyle='#597381';
  for (const n of [60,90,120,150,180]) {
    line(curve,[[80,y(n)],[810,y(n)]],'#deebed',2);
    curve.fillText(n+'°',8,y(n)+8);
  }
  for (const i of [0,10,20,30,40]) curve.fillText(i/10+'s',x(i)-12,316);
  for (const [key,color] of [['rawAngleDeg','#889dae'],['filteredAngleDeg','#007c77']]) {
    curve.setLineDash(key==='rawAngleDeg' ? [9,8] : []);
    let last;
    frames.forEach(({results},i)=>{
      const value = results[3][key];
      const here = Number.isFinite(value) ? [x(i),y(value)] : null;
      if (last && here) line(curve,[last,here],color,5);
      last = here;
    });
  }
  line(curve,[[x(index),25],[x(index),276]],'#ba6710',3);
  const value = frames[index].results[3].filteredAngleDeg;
  if (Number.isFinite(value)) dot(curve,x(index),y(value),9,'#ba6710');
}

function explanation(frame) {
  const result = frame.results[3];
  if (result.code==='occluded') return '踝点被遮挡，读数撤回，未完成周期作废。';
  if (result.code) return '正在寻找连续稳定的坐姿参考。校准期间曲线留空。';
  if (scene.value==='occluded' && frame.time>2700) return '已重新校准，遮挡前后的动作分开处理，本次不计数。';
  if (frame.flags.length) return '已回位，记录一次。提示：'+frame.flags.map(f=>reasons[f]).join('、')+'。';
  if (frame.short) return '伸展幅度小于 25°，本次未计入完整周期。';
  if (frame.counts[3]) return '完成伸展和回位，计入一次完整周期。';
  if (result.torsoCompensation) return '躯干偏移已持续至少 250 毫秒，记录疑似代偿。';
  if (result.compensation) return '大腿相对参考姿势出现持续偏移，记录疑似代偿。';
  if (result.phase==='RETURNING') return '已检测到峰值，正在等待回到起始角度附近。';
  if (result.phase==='EXTENDING') return '检测到膝内角上升，回位后才会计次。';
  return '坐姿参考已建立，等待下一次伸展。';
}

function show(index) {
  seek.value = index;
  const frame = frames[index];
  drawPose(frame);
  drawCurve(index);
  el('labTime').textContent = (frame.time/1000).toFixed(1)+' / 4.4 s';
  el('labReason').textContent = '实验算法 D · '+explanation(frame);
  const b = frame.results[1];
  const last = frames.slice(0,index+1).findLast(item=>item.results[1].rep)?.results[1].rep;
  const hint = last?.flags?.length ? '最近一次提示：'+last.flags.map(key=>flagLabels[key]).join('、')+'。' :
    b.torsoCompensation ? '疑似躯干倾斜代偿。' : b.compensation ? flagLabels.compensation+'。' : '';
  el('labTraining').textContent = '训练版 B · '+frame.training.text+hint;
  frame.counts.forEach((count,i)=>{el('labCounts').children[i].lastChild.textContent = count+' 次';});
}

function stop() {
  clearInterval(timer);
  timer = null;
  play.textContent = +seek.value===44 ? '重播' : '播放';
}

function start() {
  if (timer) return stop();
  if (+seek.value===44) show(0);
  play.textContent = '暂停';
  timer = setInterval(()=>{
    show(+seek.value+1);
    if (+seek.value===44) stop();
  },100);
}

const reasonNames = {
  setup:'等待参考', unstable:'等待稳定', no_pose:'未跟踪', cropped:'裁切', jump:'角度突变',
  frontal:'疑似非侧位', too_small:'距离过远', projection:'投影异常', occluded:'遮挡',
  calibration_posture:'不符合校准姿势', calibration_window:'等待稳定窗口',
  calibration_velocity:'校准时角速度过大', calibration_drift:'校准时漂移',
  lostSignal:'周期内追踪中断', postureOrTimeout:'姿势变化或超时', noOpenCycle:'峰时未进入周期',
  unfinished:'结束时周期未闭合', belowAmplitude:'回位后幅度不足', completedElsewhere:'周期已完成但未匹配此峰',
  outside:'超出输入时长'
};
const percent = n=>Number.isFinite(n) ? (100*n).toFixed(1)+'%' : '—';
const degrees = n=>Number.isFinite(n) ? n.toFixed(2)+'°' : '—';
const breakdown = counts=>Object.entries(counts).sort((a,b)=>b[1]-a[1])
  .map(([key,n])=>(reasonNames[key] ?? key)+' '+n).join('，');

function audit(group,data,split) {
  const rows = modes.map(mode=>{
    const entry = group[mode];
    const events = entry.events;
    const line = document.createElement('p');
    const title = document.createElement('strong');
    title.textContent = '算法 '+mode+'　';
    const measures = entry.angles ?? entry.projection;
    line.append(title, '各自有效帧 '+entry.usable+' / '+group.frames+
      '，RMSE '+degrees(measures.rmse)+'，偏差 '+degrees(measures.bias)+
      '，共同帧 MAE '+degrees(entry.common.mae));
    const first = entry.firstReading ?? entry.calibration;
    if (first) {
      const info = document.createElement('small');
      const ms = first.meanMs ?? first.meanFirstMs;
      info.textContent = '活动覆盖 '+percent(entry.activeCoverage)+'，首次读数成功 '+
        first.successful+' / '+(first.total ?? group.sideTrials)+'，成功时平均等待 '+
        (Number.isFinite(ms) ? (ms/1000).toFixed(2)+' 秒' : '—')+'，误检 '+events.fp+
        ' 次，精确率 '+percent(events.precision)+'，召回率 '+percent(events.recall);
      line.append(info);
    }
    const rejected = document.createElement('small');
    rejected.textContent = '未出读数的帧数：'+(breakdown(entry.rejected) || '0');
    line.append(rejected);
    return line;
  });
  el('labDetail').replaceChildren(...rows);
  const note = el('labMisses');
  const d = report.diagnostic;
  note.hidden = !(data==='ulred' && split==='development' && d?.split===split);
  note.textContent = note.hidden ? '' : 'D 开发组漏检 '+(d.expected-d.hits)+' 次。'+breakdown(d.misses)+
    '。其中，首次校准前 '+(d.calibrationMisses.initial ?? 0)+' 次，已校准后再次等待的最近中断为'+
    breakdown(Object.fromEntries(Object.entries(d.calibrationMisses).filter(([key])=>key!=='initial')))+
    '。按最接近光学峰值的采样帧及所在周期的结局归类。两套设备可能不同步，不能据此确定漏检原因。';
}

function comparison() {
  if (!report) return;
  const split = el('labSplit').value;
  const data = el('labData').value;
  const negative = data==='rehab24';
  const group = data==='ulred' ? report.ulred[split] :
    (negative ? report.rehab24.skeleton : report.clemente)[split+'-knee'];
  el('labSample').textContent = group.people+' 人 · '+group.frames+' 个采样时点 · '+
    (negative ? group.windows+' 个非目标窗口' : group.expected+' 个光学规则周期');
  const rows = modes.map(mode=>{
    const entry = group[mode];
    const events = entry.events;
    const row = document.createElement('div');
    row.className='lab-row';
    const name = document.createElement('strong');
    name.textContent = mode;
    row.append(name);
    function cell(label,value) {
      const box = document.createElement('div');
      const text = document.createElement('small');
      text.textContent = label;
      box.append(text,value);
      row.append(box);
      return box;
    }
    const coverage = cell('全程覆盖',(100*entry.coverage).toFixed(1)+'%');
    const meter = document.createElement('meter');
    meter.value = entry.coverage;
    meter.setAttribute('aria-label',mode+' 全程覆盖率');
    coverage.append(meter);
    if (negative) {
      cell('误触发',events.falseWindows+' 窗');
      cell('无读数',events.noOutputWindows+' 窗');
      cell('误计',events.predicted+' 次');
    } else {
      cell('检中 / 漏检',events.tp+' / '+events.fn);
      cell('事件 F1',events.f1?.toFixed(3) ?? '—');
      const mae = (entry.angles ?? entry.projection).mae;
      cell('角度 MAE',mae == null ? '—' : mae.toFixed(2)+'°');
    }
    return row;
  });
  el('labComparison').replaceChildren(...rows);
  audit(group,data,split);
  const note = {ulred:'独立光学三点内角作参照，设备同步误差会影响结果。',
    clemente:'角度与同源三维骨架对照，光学记录缺少髋点。',
    rehab24:'深蹲用于检查非目标误触发。无读数窗口内也无法计次。'};
  el('labLimit').textContent = note[data]+(negative ? '' :
    '四者共同角度帧 '+group.D.common.n+' 个。各自 MAE 受有效帧范围影响。'+(group.D.common.n ? '' : '无共同帧，无法比较同帧误差。'));
}

for (const [value,label] of Object.entries(scenarios)) scene.add(new Option(label,value));
for (const mode of modes) {
  const box = document.createElement('div');
  box.append('算法 '+mode,document.createElement('strong'));
  el('labCounts').append(box);
}
frames = simulate(scene.value);
show(24);
scene.onchange = ()=>{
  stop();
  frames = simulate(scene.value);
  show(0);
  start();
};
play.onclick = start;
seek.oninput = ()=>{stop();show(+seek.value);};
el('labReset').onclick = ()=>{show(0);stop();};
el('labFocus').onclick = ()=>{show(scene.value==='fast' ? 16 : 24);stop();};
el('labEnd').onclick = ()=>{show(frames.length-1);stop();};
el('labData').onchange = el('labSplit').onchange = comparison;
document.addEventListener('visibilitychange',()=>{if (document.hidden) stop();});
document.addEventListener('rehab:navigate',async event=>{
  stop();
  if (event.detail!=='lab' || report) return;
  try {
    const embedded = el('labEmbedded');
    if (embedded) {
      report = JSON.parse(embedded.textContent);
      comparison();
      return;
    }
    const response = await fetch('./research/results-campus.json?v=2.3.0');
    if (!response.ok) throw Error('Missing report');
    report = await response.json();
    comparison();
  } catch {
    report = null;
    el('labSample').textContent = '未能载入实验汇总。请从本地演示启动器打开，或联网后重新进入此页。';
  }
});
el('labNav').hidden=false;
if (el('labEmbedded')) {
  el('labNav').hidden=true;
  document.dispatchEvent(new CustomEvent('rehab:navigate',{detail:'lab'}));
} else if (location.hash==='#demo') el('labNav').click();
