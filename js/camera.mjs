const version = '0.10.22-rc.20250304';
const remote = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + version;
const remoteModel = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

async function loadModel() {
  const local = document.documentElement.hasAttribute('data-local-model');
  const cdn = local ? new URL('./vendor',document.baseURI).href : remote;
  const modelAssetPath = local ? cdn+'/pose_landmarker_lite.task' : remoteModel;
  const { FilesetResolver, PoseLandmarker } = await import(cdn + '/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(cdn + '/wasm');
  const model = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses: 1
  });
  return { model, connections: PoseLandmarker.POSE_CONNECTIONS };
}

export function createCamera(video, canvas, onFrame, onState, environment = { loadModel }) {
  let generation = 0;
  let stream;
  let model;
  let request;
  const ctx = canvas.getContext('2d');

  function stop() {
    generation++;
    cancelAnimationFrame(request);
    for (const track of stream?.getTracks() || []) track.stop();
    stream = null;
    video.pause();
    video.srcObject = null;
    model?.close();
    model = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  async function start({ facingMode = 'user' } = {}) {
    stop();
    const token = generation;
    if (!navigator.mediaDevices?.getUserMedia) {
      onState('摄像头不可用。请用 HTTPS 或 localhost 打开，并检查浏览器支持。', false);
      return;
    }
    let phase = '模型';
    try {
      onState('正在加载姿态模型…', true);
      const loaded = await environment.loadModel();
      if (token !== generation) { loaded.model.close(); return; }
      model = loaded.model;
      phase = '摄像头';
      onState('正在请求摄像头权限…', true);
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } }
      });
      if (token !== generation) { media.getTracks().forEach(track => track.stop()); return; }
      stream = media;
      video.srcObject = stream;
      await video.play();
      if (token !== generation) return;
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
        if (token === generation) { stop(); onState('摄像头连接已中断。', false); }
      });
      let lastTime = -1;
      let lastDecoded = 0;
      let windowStart = null;
      let samples = 0;
      let inference = 0;
      let performanceInfo;
      let lastFrame = -Infinity;
      function frame(now) {
        if (token !== generation) return;
        try {
          // A still pose can span many decoded frames. Never compare landmark coordinates for liveness.
          const decoded = video.getVideoPlaybackQuality?.().totalVideoFrames;
          const fresh = decoded > 0 ? decoded > lastDecoded : video.currentTime > lastTime;
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight &&
              fresh && now-lastFrame >= 70) {
            lastTime = video.currentTime;
            lastDecoded = decoded ?? 0;
            lastFrame = now;
            const began = performance.now();
            const { landmarks } = model.detectForVideo(video, now);
            if (windowStart == null) windowStart = now;
            else samples++;
            inference += performance.now()-began;
            if (now-windowStart >= 1000) {
              performanceInfo = {fps:samples*1000/(now-windowStart), inferenceMs:inference/(samples+1)};
              windowStart = null;
              samples = inference = 0;
            }
            const points = landmarks?.[0];
            if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
            }
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            if (points) {
              ctx.strokeStyle = '#80ffbf';
              ctx.fillStyle = '#fff';
              ctx.lineWidth = 3;
              for (const {start, end} of loaded.connections) {
                const a = points[start], b = points[end];
                if (a?.visibility < .5 || b?.visibility < .5) continue;
                ctx.beginPath();
                ctx.moveTo(a.x*canvas.width, a.y*canvas.height);
                ctx.lineTo(b.x*canvas.width, b.y*canvas.height);
                ctx.stroke();
              }
              for (const point of points.filter(p => p.visibility >= .5)) {
                ctx.beginPath();
                ctx.arc(point.x*canvas.width, point.y*canvas.height, 3, 0, 2*Math.PI);
                ctx.fill();
              }
            }
            const overlay = onFrame(points, canvas.width/canvas.height, now, performanceInfo);
            if (overlay && points) {
              const selected = overlay.joints.map(index => points[index]);
              if (selected.every(point => point && point.visibility >= .65)) {
                ctx.strokeStyle = overlay.warning ? '#ffc66d' : '#62dfff';
                ctx.lineWidth = 6;
                ctx.beginPath();
                for (const [index, point] of selected.entries()) {
                  const x = point.x * canvas.width, y = point.y * canvas.height;
                  if (index === 0) ctx.moveTo(x, y);
                  else ctx.lineTo(x, y);
                }
                ctx.stroke();
              }
            }
          } else if (now-lastFrame > 600 && Number.isFinite(lastFrame)) {
            lastFrame = now;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            windowStart = performanceInfo = null;
            samples = inference = 0;
            onFrame(null, 1, now, { stalled: true });
          }
          if (token === generation) request = requestAnimationFrame(frame);
        } catch {
          stop();
          onState('姿态推理中断。可重新启动摄像头。', false);
        }
      }
      onState('摄像头已启动，等待检测。', true);
      lastFrame = performance.now();
      request = requestAnimationFrame(frame);
    } catch (error) {
      if (token !== generation) return;
      stop();
      const message = phase === '模型' ? '姿态模型加载失败。请检查网络及浏览器支持。' :
        error.name === 'NotAllowedError' ? '摄像头权限未获授权。请检查浏览器权限。' :
        error.name === 'NotFoundError' ? '没有找到摄像头。请检查设备连接或选择其他镜头。' :
        error.name === 'NotReadableError' ? '摄像头暂时无法读取。请关闭占用摄像头的应用后重试。' :
        '摄像头启动失败。请检查设备或换一个镜头。';
      onState(message, false);
    }
  }
  return { start, stop };
}
