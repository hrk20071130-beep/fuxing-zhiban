import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

// REHAB joint_names -> MediaPipe. Arm/ForeArm and UpLeg/Leg denote segment origins.
const mapping = new Map([[0,4],[11,7],[12,12],[13,8],[14,13],[15,9],[16,14],
  [23,16],[24,21],[25,17],[26,22],[27,18],[28,23],[31,19],[32,24]]);

export function readNpy(bytes, dimensions) {
  if (bytes.subarray(0,8).toString('hex') !== '934e554d50590100') throw Error('Expected NPY v1');
  const offset = 10 + bytes.readUInt16LE(8);
  const header = bytes.toString('ascii',10,offset);
  const shape = header.match(/'shape': \((\d+), 26, (\d+)\)/);
  if (!header.includes("'descr': '<f8'") || !header.includes("'fortran_order': False") ||
      !shape || Number(shape[2]) !== dimensions) throw Error('Unexpected NPY schema');
  const frames = Number(shape[1]);
  if (offset + frames*26*dimensions*8 !== bytes.length) throw Error('Truncated NPY');
  return {
    frames,
    joint(frame,index) {
      if (!Number.isInteger(frame) || frame < 0 || frame >= frames || index < 0 || index >= 26) return null;
      const start = offset + (frame*26 + index)*dimensions*8;
      const values = Array.from({length:dimensions},(_,i)=>bytes.readDoubleLE(start+8*i));
      if (!values.every(Number.isFinite)) return null;
      if (dimensions === 2) return values;
      const [x,y,z,w] = values;
      return w ? [x/w,y/w,z/w] : null;
    }
  };
}

export function innerAngle(points) {
  if (points.length !== 3 || points.some(p => !p || !p.every(Number.isFinite))) return null;
  const [a,b,c] = points;
  const u = a.map((x,i)=>x-b[i]);
  const v = c.map((x,i)=>x-b[i]);
  const product = Math.hypot(...u)*Math.hypot(...v);
  if (!Number.isFinite(product) || product < 1e-10) return null;
  const dot = u.reduce((sum,x,i)=>sum+x*v[i],0);
  return Math.acos(Math.min(1,Math.max(-1,dot/product)))*180/Math.PI;
}

export function adaptFrame(array,frame,width,height) {
  const points = [];
  for (const [media,joint] of mapping) {
    const pair = array.joint(frame,joint);
    if (pair) points[media] = { x:pair[0]/width, y:pair[1]/height, visibility:1 };
  }
  return { points:points.length ? points : null, aspect:width/height, time:frame*1000/30 };
}

export function recordings(root) {
  const lines = readFileSync(join(root,'Segmentation.csv'),'utf8').trim().split(/\r?\n/);
  const names = lines.shift().split(';');
  const groups = new Map();
  for (const line of lines) {
    const values = line.split(';');
    if (values.length !== names.length) throw Error('Invalid segmentation');
    const row = Object.fromEntries(names.map((name,i)=>[name,values[i]]));
    const {video_id:id, exercise_id:exercise} = row;
    if (!['3','6'].includes(exercise)) continue;
    const person = Number(row.person_id);
    if (!(person >= 1 && person <= 10) || !/^PM_\d{3}$/.test(id)) throw Error('Unexpected subject or video');
    const knee = exercise === '6';
    if (!groups.has(id)) groups.set(id,{id, person, split:person <= 6 ? 'development' : 'test',
      task:knee ? 'knee' : 'elbow', camera:knee ? 18 : 17, width:knee ? 1080 : 1920, height:knee ? 1920 : 1080,
      reference:knee ? [16,17,18] : [7,8,9], segments:[]});
    const record = groups.get(id);
    if (record.person !== person) throw Error('Mixed recording');
    record.segments.push({ first:Number(row.first_frame), last:Number(row.last_frame),
      view:knee && row.cam17_orientation !== 'front' ? 'oblique' : 'profile',
      referenceOK:row.mocap_erroneous === '0' });
  }
  return [...groups.values()];
}

export function loadArrays(root,record) {
  const hashes = JSON.parse(readFileSync(join(root,'sha256.json')));
  function read(name,dimensions) {
    const bytes = readFileSync(join(root,name));
    if (createHash('sha256').update(bytes).digest('hex') !== hashes[name]) throw Error('Checksum mismatch');
    return readNpy(bytes,dimensions);
  }
  return { xy:read(record.id+'-c'+record.camera+'-30fps.npy',2), xyz:read(record.id+'-30fps.npy',4) };
}
