const examples = {
  'seated-flexion': {
    steps: ['坐稳，让大腿有支撑。', '保持大腿稳定，将小腿向椅子下方移动。', '缓慢返回到起始位置。'],
    source: 'https://www.fhft.nhs.uk/patients-and-visitors/patient-information-library/knee-injury-advice-sheet',
    sourceName: 'Frimley Health NHS · 膝部活动资料',
    joint: [157, 141], length: 58, start: 64, end: 117
  },
  'straight-leg-raise': {
    layout: 'raise',
    steps: ['仰卧，一侧膝盖可弯曲支撑。', '保持训练腿伸直，抬起整条腿。', '慢慢放下，回到起始位置。'],
    source: 'https://www.wsh.nhs.uk/CMS-Documents/Patient-leaflets/Physiotherapy/6704-1-Heel-weight-bearing.pdf#page=4',
    sourceName: 'West Suffolk NHS · 直腿抬高资料',
    joint: [112, 166], length: 104, start: 0, end: -37
  },
  'wall-hold': {
    layout: 'wall',
    steps: ['背靠稳固墙面，双脚踩稳。', '顺墙下滑到专业人员建议的范围，保持姿势。', '沿墙缓慢起身。'],
    hold: true
  },
  'ankle-pump': {
    layout: 'ankle',
    steps: ['坐稳并让下肢有支撑。', '脚踝带动脚尖向小腿方向移动。', '再让脚尖缓慢远离小腿。'],
    source: 'https://www.wsh.nhs.uk/CMS-Documents/Patient-leaflets/Physiotherapy/6704-1-Heel-weight-bearing.pdf#page=4',
    sourceName: 'West Suffolk NHS · 踝泵练习资料',
    joint: [157, 183], length: 33, start: 37, end: -66
  },
  elbow: {
    steps: ['坐稳，上臂自然靠近身体。', '弯曲肘部，让前臂向上移动。', '缓慢伸肘，回到起始姿势。'],
    source: 'https://www.leedsth.nhs.uk/wp-content/uploads/2023/05/elbow-Phase-1-exercises.pdf#page=1',
    sourceName: 'Leeds Teaching Hospitals · 肘关节练习',
    joint: [119, 123],
    length: 47,
    start: 80,
    end: -65
  },
  knee: {
    steps: ['坐在稳固的椅子上，大腿有支撑。', '保持大腿稳定，缓慢抬起小腿。', '控制小腿下落，回到坐位起始姿势。'],
    source: 'https://www.royaldevon.nhs.uk/media/v0xigkbj/strengthening-exercises-1001-v1.pdf#page=4',
    sourceName: 'Royal Devon NHS · 坐位膝伸展',
    joint: [157, 141],
    length: 58,
    start: 86,
    end: 8
  }
};

function draw(ctx, example, position) {
  const { joint, length, start, end } = example;
  ctx.clearRect(0, 0, 260, 215);

  function line(points, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.stroke();
  }

  function disc(point, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(...point, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  if (example.layout === 'wall') {
    const hip = [73, 122 + 31*position];
    const ankle = [120, 195];
    const dx = ankle[0]-hip[0], dy = ankle[1]-hip[1];
    const span = Math.hypot(dx, dy);
    const bend = Math.sqrt(Math.max(0, 45**2 - (span/2)**2));
    const knee = [(hip[0]+ankle[0])/2+dy/span*bend, (hip[1]+ankle[1])/2-dx/span*bend];
    line([[60,25],[60,202],[223,202]], '#9db6b8', 5);
    disc([74, hip[1]-86], 15, '#254c5e');
    line([[70,hip[1]-65],hip], '#254c5e', 13);
    line([hip,knee,ankle,[139,197]], '#007d69', 11);
    disc(knee, 5, '#fff');
    return;
  }
  const rotation = (start + (end - start) * position) * Math.PI / 180;
  const tip = [joint[0] + length * Math.cos(rotation), joint[1] + length * Math.sin(rotation)];
  if (example.layout === 'raise') {
    line([[23,177],[235,177]], '#9db6b8', 5);
    disc([45,155], 14, '#254c5e');
    line([[62,162],joint,[166,128],[190,168],[204,168]], '#254c5e', 10);
    line([joint,tip], '#007d69', 11);
    disc(joint, 5, '#fff');
    return;
  }
  if (example.layout === 'ankle') {
    line([[55,153],[142,153],[142,201]], '#9db6b8', 5);
    disc([85,48], 16, '#254c5e');
    line([[85,69],[84,136],[136,143],joint], '#254c5e', 11);
    line([joint,tip], '#007d69', 11);
    disc(joint, 5, '#fff');
    return;
  }
  line([[66,97],[66,151],[152,151],[152,205]], '#9db6b8', 5);
  line([[73,151],[73,205]], '#9db6b8', 5);
  disc([96,44], 18, '#254c5e');
  line([[99,67],[101,89],[98,137],[156,139]], '#254c5e', 13);
  if (example === examples.elbow) {
    line([[156,139],[158,198],[174,201]], '#254c5e', 11);
    line([[106,83],joint], '#254c5e', 11);
  } else {
    line([[105,84],[120,115],[141,128]], '#254c5e', 10);
  }
  line([joint,tip], '#007d69', 11);
  if (example === examples.knee || example === examples['seated-flexion']) {
    line([tip,[tip[0]+12,tip[1]+2]], '#007d69', 9);
  }
  disc(joint, 5, '#fff');
}

export function createGuidance(id) {
  const example = examples[id];
  const panel = document.createElement('details');
  panel.className = 'movement-guide';
  const title = document.createElement('summary');
  title.textContent = '查看动作示范';
  const canvas = document.createElement('canvas');
  canvas.width = 520;
  canvas.height = 430;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  ctx?.scale(2, 2);
  const progress = document.createElement('input');
  progress.type = 'range';
  progress.min = '0';
  progress.max = '100';
  progress.value = '0';
  progress.setAttribute('aria-label', '动作示范进度');
  const phase = document.createElement('p');
  phase.className = 'tool-note';
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'secondary';
  const controls = document.createElement('div');
  controls.className = 'movement-controls';
  controls.append(play, progress);

  let request = null;
  function update(value) {
    progress.value = Math.round(value);
    const position = example.hold ? Math.min(1, value/35, (100-value)/30) :
      (1 - Math.cos(value / 100 * Math.PI * 2)) / 2;
    if (ctx) draw(ctx, example, position);
    phase.textContent = value === 0 ? '起始姿势' : value >= 100 ? '返回起始姿势' :
      example.hold && value >= 35 && value <= 70 ? '保持阶段' :
      value <= 50 ? '活动阶段' : '返回阶段';
  }
  function pause() {
    if (request !== null) cancelAnimationFrame(request);
    request = null;
    play.textContent = '播放示范';
  }
  progress.oninput = () => {
    pause();
    update(+progress.value);
  };
  play.onclick = () => {
    if (request !== null) {
      pause();
      return;
    }
    const started = performance.now() - (progress.value === '100' ? 0 : +progress.value * 45);
    play.textContent = '暂停示范';
    function frame(now) {
      if (!panel.isConnected || !panel.open || !panel.closest('.view.active')) {
        pause();
        return;
      }
      const value = Math.min(100, Math.max(0, (now - started) / 45));
      update(value);
      if (value < 100) request = requestAnimationFrame(frame);
      else pause();
    }
    request = requestAnimationFrame(frame);
  };
  panel.ontoggle = () => { if (!panel.open) pause(); };

  const steps = document.createElement('ol');
  for (const step of example.steps) {
    const item = document.createElement('li');
    item.textContent = step;
    steps.append(item);
  }
  const note = document.createElement('p');
  note.className = 'tool-note';
  note.textContent = 'AI 辅助制作的原创示意。幅度和播放速度只用于展示动作方向，实际训练按专业人员指导。如有疼痛或不适，请停止。';
  const source = document.createElement('a');
  source.href = example.source;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  source.textContent = example.sourceName;
  panel.append(title, canvas, controls, phase, steps, note);
  if (example.source) panel.append(source);
  if (!ctx) controls.hidden = true;
  pause();
  update(0);
  return panel;
}
