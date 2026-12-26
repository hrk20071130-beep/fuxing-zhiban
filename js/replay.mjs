import { limits } from './measurement.mjs?v=2.1.0';
import { csvLine } from './research.mjs?v=2.1.0';

export const replayVersion = 'knee-2d-v1';
export const replayLimit = 4000;
export const retainedReplays = 5;

export function createReplay(limit = replayLimit) {
  const data = { version: replayVersion, frames: [], peaks: [], truncated: false };
  let origin;
  function add(time, frame) {
    if (data.frames.length >= limit) {
      data.truncated = true;
      return;
    }
    origin ??= time;
    data.frames.push({ ms: Math.max(data.frames.at(-1)?.ms ?? 0, Math.round(time - origin)), ...frame });
  }
  return {
    data,
    sample(result, time) {
      add(time, { angle: result.value ?? null, quality: result.code || '', visibility: result.visibility,
        torso: !!result.torsoCompensation, thigh: !!result.compensation });
      if (!data.truncated && result.rep) {
        data.peaks.push({ ms: Math.round(result.rep.peakAt - origin), angle: result.rep.peak,
          flags: result.rep.flags });
      }
    },
    interrupt(time, reason) {
      if (origin !== undefined && data.frames.at(-1)?.quality !== reason) {
        add(time, { angle: null, quality: reason, visibility: null, torso: false });
      }
    }
  };
}

export function replaySegments(frames) {
  const segments = [];
  let previous = null;
  for (const frame of frames) {
    if (frame.angle === null) {
      previous = null;
      continue;
    }
    if (!previous || frame.ms - previous.ms > limits.frameGapMs) segments.push([]);
    segments.at(-1).push(frame);
    previous = frame;
  }
  return segments;
}

export function replayCsv({ version, frames, peaks, truncated }, side) {
  const rows = frames.map(frame => [
    'sample', frame.ms, frame.angle ?? '', frame.visibility?.toFixed(3) ?? '',
    frame.quality, frame.torso ? 1 : 0, '', frame.thigh == null ? '' : Number(frame.thigh)
  ]);
  rows.push(...peaks.map(peak => ['peak', peak.ms, peak.angle, '', '', '', peak.flags.join('|'),'']));
  rows.sort((a,b) => a[1] - b[1]);
  return ['版本,侧别,是否截断,类型,毫秒,膝关节内角度,最小关键点可见性,拒绝或中断原因,疑似躯干倾斜,周期标记,疑似大腿摆动',
    ...rows.map(row => csvLine([version,side,truncated ? 1 : 0,...row]))].join('\r\n');
}

export function drawReplay(canvas, data) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const left = 58, right = width - 20, top = 25, bottom = height - 43;
  const duration = Math.max(1, data.frames.at(-1)?.ms ?? 0);
  const x = ms => left + (right-left)*ms/duration;
  const y = angle => bottom - (bottom-top)*angle/180;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#e8edef';
  for (const [i, frame] of data.frames.entries()) {
    if (frame.angle !== null) continue;
    const next = data.frames[i+1]?.ms ?? frame.ms;
    ctx.fillRect(x(frame.ms), top, Math.max(2,x(next)-x(frame.ms)), bottom-top);
  }
  ctx.font = '22px system-ui';
  for (const angle of [0, 60, 120, 180]) {
    ctx.strokeStyle = '#d2e1e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y(angle));
    ctx.lineTo(right, y(angle));
    ctx.stroke();
    ctx.fillStyle = '#345966';
    ctx.fillText(angle + '°', 0, y(angle) + 7);
  }
  ctx.fillText('0 秒', left, height - 8);
  ctx.textAlign = 'right';
  ctx.fillText((duration/1000).toFixed(1) + ' 秒', right, height - 8);
  ctx.textAlign = 'left';
  ctx.strokeStyle = '#006f65';
  ctx.lineWidth = 3;
  for (const segment of replaySegments(data.frames)) {
    ctx.beginPath();
    for (const [index, point] of segment.entries()) {
      if (!index) ctx.moveTo(x(point.ms), y(point.angle));
      else ctx.lineTo(x(point.ms), y(point.angle));
    }
    ctx.stroke();
    if (segment.length === 1) {
      ctx.fillStyle = '#006f65';
      ctx.fillRect(x(segment[0].ms)-2, y(segment[0].angle)-2, 4, 4);
    }
  }
  for (const point of data.frames.filter(frame => (frame.torso || frame.thigh) && frame.angle !== null)) {
    ctx.fillStyle = '#a85b12';
    ctx.fillRect(x(point.ms)-2, y(point.angle)-2, 4, 4);
  }
  for (const point of data.peaks) {
    ctx.fillStyle = '#304bc0';
    ctx.beginPath();
    ctx.arc(x(point.ms), y(point.angle), 5, 0, 2*Math.PI);
    ctx.fill();
  }
}
