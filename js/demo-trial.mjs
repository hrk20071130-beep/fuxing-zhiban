import { createKneeFeedback } from './knee-feedback.mjs';
import { createCycleTrial } from './knee-cycle-d.mjs';
import { createMeasurement, rules } from './measurement.mjs?v=2.1.0';

export const scenarios = {
  complete:'完整伸膝', torso:'躯干后仰', thigh:'大腿抬起', short:'幅度不足',
  fast:'快速回位', occluded:'踝点遮挡', bilateral:'双侧同动'
};

function syntheticPose(type, time) {
  const duration = type === 'fast' ? 800 : 2400;
  const progress = Math.max(0,Math.min(1,(time-1200)/duration));
  const wave = Math.sin(Math.PI*progress)**2;
  const radians = Math.PI/180;
  const bend = (type === 'torso' ? 22 : 0)*wave*radians;
  const tilt = (type === 'thigh' ? -30 : 0)*wave*radians;
  const inner = (95+(type === 'short' ? 18 : 68)*wave)*radians;
  const points = [];
  function point(id,x,y) { points[id] = {x,y,visibility:.98}; }
  for (const side of [0,1]) {
    const hipX = .32+side*.025;
    point(23+side,hipX,.54);
    point(11+side,hipX-.28*Math.sin(bend),.54-.28*Math.cos(bend));
    const active = side===1 || type==='bilateral';
    const thigh = active ? tilt : 0;
    const kneeX = hipX+.23*Math.cos(thigh);
    const kneeY = .54+.23*Math.sin(thigh);
    point(25+side,kneeX,kneeY);
    const angle = thigh+Math.PI-(active ? inner : 95*radians);
    point(27+side,kneeX+.23*Math.cos(angle),kneeY+.23*Math.sin(angle));
  }
  point(0,points[12].x-.11*Math.sin(bend),points[12].y-.11*Math.cos(bend));
  if (type==='occluded' && time>=2000 && time<=2700) points[28].visibility = .1;
  return points;
}

export function simulate(type) {
  if (!Object.hasOwn(scenarios,type)) throw Error('Unknown scenario');
  const tracks = ['A','B','C'].map(mode=>createMeasurement(rules.knee,'right',{mode}));
  tracks.push(createCycleTrial('right'));
  const observer = createKneeFeedback();
  return Array.from({length:45},(_,index)=>{
    const time = index*100;
    const points = syntheticPose(type,time);
    const results = tracks.map(track=>track.sample(points,1,time));
    const trial = tracks[3].stats;
    return {time,points,results,training:observer.sample(results[1]),counts:tracks.map(track=>track.stats.reps),
      flags:trial.cycles.at(-1)?.flags ?? [],short:!!trial.dropped.amplitude};
  });
}
