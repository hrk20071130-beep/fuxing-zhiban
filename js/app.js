  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const showText = (id, value) => { document.getElementById(id).textContent = value; };
  const { exercises, outcomes, assess, symptoms } = RehabRules;
  function dateKey(date = new Date()) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  const storageKey = 'fuxing-training-v2';
  let state = { assessment: null, sessions: [], favorites: [], goal: null };
  let initialFeedback = { pain: 3, fatigue: 2 };
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) state = { ...state, ...JSON.parse(saved) };
    const previous = JSON.parse(localStorage.getItem('fuxing-state') || 'null');
    if (previous) initialFeedback = { pain: previous.pain, fatigue: previous.fatigue };
  } catch {
    // The demo can run in memory when browser storage is unavailable.
  }

  function currentAssessment() {
    return state.assessment?.day === dateKey() ? state.assessment : null;
  }
  function recordAssessment(pain, fatigue, symptom, source = 'self') {
    const result = assess(pain, fatigue, symptom);
    state.assessment = { day: dateKey(), pain, fatigue, symptom, source, ...result };
    save();
    if (result.band === 'high' && session && !session.status) {
      finish('partial');
      showText('finishTitle', '训练已暂停，请查看状态评估中的安全提示');
    }
    return result;
  }
  function save() {
    let persisted = true;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      persisted = false;
    }
    render();
    document.dispatchEvent(new Event('rehab:state'));
    return persisted;
  }
  function assessmentPlan(evaluation) {
    if (evaluation?.source === 'webmcp' && evaluation.band !== 'high') return outcomes.pending;
    return outcomes[evaluation?.band || 'pending'];
  }
  function renderPlan() {
    const evaluation = currentAssessment();
    const outcome = assessmentPlan(evaluation);
    const ready = outcome.items.length > 0;
    const paused = outcome === outcomes.high;
    showText('planStatus', outcome.label);
    showText('planTitle', paused ? '今日训练已暂停' : ready ? '今日训练演示' : '先评估今日状态');
    $('.today').classList.toggle('paused',paused);
    $('#planHeading').hidden = !ready;
    $('#startTraining').hidden = !ready;
    $('#assessNow').className = ready ? 'secondary' : 'primary';
    showText('assessNow', paused ? '查看评估结果' : ready ? '重新评估' : '开始训练前评估');
    showText('planSummary', paused ? '请查看本次安全提示。' : ready ? outcome.detail : '自评后生成演示计划。');
    showText('planCount', outcome.items.length ? outcome.items.length + ' 个演示动作' : '');
    showText('riskTitle', outcome.label);
    showText('riskText', outcome.detail);
    showText('ruleAdvice', evaluation?.rule || '尚无今日评估记录');
    $('#startTraining').disabled = outcome.items.length === 0;
    $('#exercisePlan').innerHTML = outcome.items.map((exercise, index) =>
      '<article class="card exercise"><div class="icon">' + (index + 1) + '</div><div><h3>' +
      exercise.name + '</h3><p>' + exercise.target + (exercise.mode === 'count' ? ' 次' : ' 秒') +
      '</p></div></article>'
    ).join('');
  }
  function daysBack(offset) {
    const day = new Date();
    day.setDate(day.getDate() - offset);
    return dateKey(day);
  }
  function renderReport() {
    const days = Array.from({ length: 7 }, (_, index) => daysBack(6 - index));
    const recent = state.sessions.filter(session => days.includes(session.day));
    const counts = days.map(day => recent.filter(session => session.day === day && session.status === 'completed').length);
    const max = Math.max(1, ...counts);
    const done = counts.reduce((sum, count) => sum + count, 0);
    const last = recent[recent.length - 1];
    $('#bars').innerHTML = days.map((day, index) => {
      const count = counts[index];
      return '<div class="bar' + (count ? '' : ' empty') + '" style="height:' + Math.max(3, count / max * 100) +
        '%" title="' + day + ' 完成 ' + count + ' 次"><b>' + count + '</b><span>' + day.slice(5).replace('-', '/') + '</span></div>';
    }).join('');
    showText('trendText', days.map((day, index) => day.slice(5) + '：' + counts[index] + ' 次').join(' · '));
    showText('doneMetric', done);
    showText('reportDone', done + ' 次');
    showText('reportPartial', (recent.length - done) + ' 次');
    showText('latestFeedback', last ? '最近反馈：疼痛 ' + (last.after?.pain ?? '未填写') + '/10，疲劳 ' + (last.after?.fatigue ?? '未填写') + '/10' : '暂无训练反馈');
    showText('reportPain', last ? last.before.pain + ' → ' + (last.after?.pain ?? '未填写') + ' / 10' : '暂无');
    showText('reportFatigue', last ? last.before.fatigue + ' → ' + (last.after?.fatigue ?? '未填写') + ' / 10' : '暂无');
    showText('reportDate', last ? '最近一条记录：' + last.day : '');
    const goal = state.goal;
    const progress = $('#goalProgress');
    const fraction = goal > 0 ? Math.min(done / goal, 1) : 0;
    $('.ring').style.setProperty('--completion', (100 * fraction) + '%');
    progress.hidden = goal === null;
    progress.max = goal || 1;
    progress.value = Math.min(done, goal || 1);
    showText('goalText', goal === null ? '已完成 ' + done + ' 次，尚未设置目标。' :
      '已完成 ' + done + ' / ' + goal + ' 次' + (done >= goal ? '，目标已达成。' : '。'));
  }

  let visionLibrary = [];
  function renderLibrary() {
    const filter = $('#libraryFilter').value;
    const catalog = exercises.map(exercise => ({
      ...visionLibrary.find(item => item.id === exercise.id), ...exercise
    })).concat(visionLibrary.filter(item => !exercises.some(exercise => exercise.id === item.id)));
    const items = catalog.filter(exercise => filter === 'all' || filter === exercise.mode ||
      (filter === 'vision' && exercise.visual) || (filter === 'favorite' && state.favorites.includes(exercise.id)));
    const container = $('#libraryItems');
    const focused = document.activeElement?.dataset.favorite;
    container.innerHTML = items.map(exercise => {
      const favorite = state.favorites.includes(exercise.id);
      const demo = exercise.mode === 'count' ? '演示计次 · ' + exercise.target + ' 次' :
        '演示计时 · ' + exercise.target + ' 秒';
      const mode = exercise.visual ? exercise.visual + (exercise.mode === 'vision' ? '' : ' · ' + demo) : demo;
      const open = exercise.visual ?
        '<button type="button" class="secondary" data-vision-exercise="' + exercise.id + '">打开视觉训练</button>' : '';
      return '<article class="library-item"><h3>' + exercise.name + '</h3><p>' + mode +
        '</p><p>' + exercise.description + '</p>' +
        (exercise.benefit ? '<p>好处：' + exercise.benefit + '</p>' : '') + open +
        '<button type="button" class="secondary" data-favorite="' + exercise.id + '" aria-label="收藏 ' +
        exercise.name + '" aria-pressed="' + favorite + '">' + (favorite ? '已收藏' : '收藏') + '</button></article>';
    }).join('');
    for (const [index, exercise] of items.entries()) {
      if (exercise.guidance) container.children[index].append(exercise.guidance());
    }
    $('#libraryEmpty').hidden = items.length > 0;
    if (!items.length) showText('libraryEmptyText', filter === 'favorite' ? '还没有收藏。可以先浏览全部动作。' : '此分类暂无动作。');
    if (focused) (container.querySelector('[data-favorite="' + focused + '"]') || $('#libraryFilter')).focus();
  }

  function filteredJournal() {
    const range = $('#journalRange').value;
    const status = $('#journalStatus').value;
    const earliest = range === 'all' ? '' : daysBack(range === 'week' ? 6 : 29);
    return state.sessions.filter(entry =>
      entry.day >= earliest && entry.day <= dateKey() && (status === 'all' || entry.status === status)
    ).reverse();
  }
  function statusLabel(entry) {
    return entry.status === 'completed' ? '已完成' : '提前结束';
  }
  function renderJournal() {
    const entries = filteredJournal();
    const cards = entries.map(entry => {
      const card = document.createElement('article');
      card.className = 'record-item';
      const heading = document.createElement('h3');
      heading.textContent = entry.day + ' · ' + statusLabel(entry);
      const summary = document.createElement('p');
      summary.textContent = '动作 ' + entry.completed + '/' + entry.planned + ' · 疼痛 ' +
        entry.before.pain + ' → ' + (entry.after?.pain ?? '未填写') + ' · 疲劳 ' + entry.before.fatigue + ' → ' + (entry.after?.fatigue ?? '未填写');
      card.append(heading, summary);
      if (entry.progress) {
        const detail = document.createElement('p');
        detail.textContent = entry.progress.map(item => {
          const exercise = exercises.find(candidate => candidate.id === item.id);
          const amount = exercise?.mode === 'time' ? item.seconds + ' 秒' : item.reps + ' 次';
          return (exercise?.name || item.id) + ' ' + amount;
        }).join(' · ');
        card.append(detail);
      }
      return card;
    });
    showText('journalCount', entries.length ? '共 ' + entries.length + ' 条记录' : '当前筛选下没有训练记录。');
    $('#journalItems').replaceChildren(...cards);
    $('#downloadJournal').disabled = !entries.length;
  }
  function downloadJournal() {
    const entries = filteredJournal();
    if (!entries.length) return;
    const header = ['日期', '状态', '完成动作', '计划动作', '训练前疼痛', '训练后疼痛', '训练前疲劳', '训练后疲劳', '记录来源', '动作计次及计时'];
    const lines = entries.map(entry => [
      entry.day, statusLabel(entry), entry.completed, entry.planned,
      entry.before.pain, (entry.after?.pain ?? ''), entry.before.fatigue, (entry.after?.fatigue ?? ''), '演示',
      (entry.progress || []).map(item => item.id + ':' + item.reps + '次/' + item.seconds + '秒').join(' | ')
    ].join(','));
    const blob = new Blob(['\uFEFF' + [header.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '复行智伴-训练档案-' + dateKey() + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('#goalTarget').value = state.goal ?? 3;
  $('#goalForm').onsubmit = event => {
    event.preventDefault();
    const target = $('#goalTarget').valueAsNumber;
    if (!Number.isInteger(target) || target < 1 || target > 30) return;
    state.goal = target;
    if (!save()) showText('goalText', $('#goalText').textContent + ' 当前浏览器无法持久保存。');
  };
  $('#libraryFilter').onchange = renderLibrary;
  $('#libraryReset').onclick = () => {
    $('#libraryFilter').value = 'all';
    renderLibrary();
    $('#libraryFilter').focus();
  };
  $('#libraryItems').onclick = event => {
    const visualButton = event.target.closest('button[data-vision-exercise]');
    if (visualButton) {
      const selector = $('#visionExercise');
      if (!selector.disabled) selector.value = visualButton.dataset.visionExercise;
      go('vision');
      return;
    }
    const button = event.target.closest('button[data-favorite]');
    if (!button) return;
    const id = button.dataset.favorite;
    state.favorites = state.favorites.includes(id) ? state.favorites.filter(item => item !== id) : [...state.favorites, id];
    save();
  };
  $('#journalRange').onchange = renderJournal;
  $('#journalStatus').onchange = renderJournal;
  $('#downloadJournal').onclick = downloadJournal;
  function render() {
    renderPlan();
    renderReport();
    renderLibrary();
    renderJournal();
  }
  function go(id) {
    document.dispatchEvent(new CustomEvent('rehab:navigate', { detail: id }));
    $$('.view').forEach(view => view.classList.toggle('active', view.id === id));
    $$('.nav button').forEach(button => {
      const current = button.dataset.view === id;
      button.classList.toggle('active', current);
      if (current) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    });
    showText('pageTitle', { home: '今日康复训练', lab: '运动分析实验室', vision: 'AI 视觉训练', assessment: '训练前状态评估', library: '动作库', report: '康复训练报告', journal: '训练档案' }[id]);
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  const input = currentAssessment() || state.assessment || initialFeedback;
  ['pain', 'fatigue'].forEach(id => {
    $('#' + id).value = input[id];
    showText(id + 'Val', input[id]);
  });
  $$('.option').forEach(button => {
    button.classList.toggle('selected', button.dataset.symptom === (currentAssessment()?.symptom || 'none'));
    button.onclick = () => {
      $$('.option').forEach(option => option.classList.toggle('selected', option === button));
    };
  });
  $$('.nav button').forEach(button => { button.onclick = () => go(button.dataset.view); });
  // Reveal the matching shortcut only when its module has finished initializing.
  for (const shortcut of $$('.shortcut[hidden]')) {
    const nav = document.getElementById(shortcut.dataset.go+'Nav');
    const sync = () => { shortcut.hidden = nav.hidden; };
    new MutationObserver(sync).observe(nav,{attributes:true,attributeFilter:['hidden']});
    sync();
  }
  $$('[data-go]').forEach(button => { button.onclick = () => go(button.dataset.go); });
  showText('dateText', new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' }).format(new Date()));
  ['pain', 'fatigue', 'postPain', 'postFatigue'].forEach(id => {
    $('#' + id).oninput = event => showText(id + 'Val', event.target.value);
  });
  function revealAssessment() {
    const result = $('#assessment .result');
    result.focus({preventScroll:true});
    result.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  $('#analyse').onclick = () => {
    recordAssessment(+$('#pain').value, +$('#fatigue').value, $('.option.selected').dataset.symptom);
    revealAssessment();
  };
  $('#assessNow').addEventListener('click', () => {
    if (assessmentPlan(currentAssessment()) === outcomes.high) revealAssessment();
  });

  let session = null;
  let timer;
  let toastTimer;

  function closeTraining() {
    clearInterval(timer);
    session = null;
    $('#training').classList.remove('open');
    $('#startTraining').focus();
  }
  function finish(status) {
    clearInterval(timer);
    session.status = status;
    $('#trainStep').classList.add('hidden');
    $('#finishStep').classList.remove('hidden');
    showText('finishTitle', status === 'completed' ? '演示结束，记录反馈' : '提前结束，记录反馈');
    $('#postPain').focus();
  }
  function advance() {
    clearInterval(timer);
    session.completed++;
    if (session.completed === session.items.length) finish('completed');
    else showExercise();
  }
  function showExercise() {
    const exercise = session.items[session.completed];
    const progress = session.progress[session.completed];
    let seconds = exercise.target;
    const timed = exercise.mode === 'time';
    showText('exerciseProgress', '动作 ' + (session.completed + 1) + ' / ' + session.items.length);
    showText('exerciseName', exercise.name);
    showText('repCount', timed ? seconds : progress.reps);
    showText('counterLabel', timed ? '剩余秒数' : '已完成次数');
    showText('timer', timed ? '计时演示' : '目标 ' + exercise.target + ' 次');
    showText('exercisePrompt', timed ? '倒计时结束后进入下一步。' : '点击「完成一次」体验计次流程。');
    $('#countRep').disabled = timed;
    $('#countRep').textContent = timed ? '计时中' : '完成一次';
    if (timed) {
      const deadline = Date.now() + seconds * 1000;
      timer = setInterval(() => {
        seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        progress.seconds = exercise.target - seconds;
        showText('repCount', seconds);
        if (seconds === 0) advance();
      }, 200);
    }
  }
  $('#startTraining').onclick = () => {
    const before = currentAssessment();
    const items = assessmentPlan(before).items;
    if (!items.length || session) return;
    session = { before, items, completed: 0, status: null,
      progress: items.map(({ id }) => ({ id, reps: 0, seconds: 0 })) };
    $('#trainStep').classList.remove('hidden');
    $('#finishStep').classList.add('hidden');
    for (const [id, value] of [['postPain', before.pain], ['postFatigue', before.fatigue]]) {
      $('#' + id).value = value;
      showText(id + 'Val', value);
    }
    $('#training').classList.add('open');
    showExercise();
    $('#closeTraining').focus();
  };
  $('#countRep').onclick = () => {
    if (!session || session.status || session.items[session.completed].mode !== 'count') return;
    showText('repCount', ++session.progress[session.completed].reps);
    if (session.progress[session.completed].reps === session.items[session.completed].target) advance();
  };
  $('#finishEarly').onclick = () => { if (session && !session.status) finish('partial'); };
  function saveAndClose() {
    if (!session) return;
    if (session.status || session.progress.some(item => item.reps || item.seconds)) {
      storeSession(false);
    } else closeTraining();
  }
  $('#closeTraining').onclick = saveAndClose;
  $('#training').addEventListener('keydown', event => {
    if (event.key === 'Escape') saveAndClose();
  });
  function storeSession(withFeedback) {
    if (!session) return;
    state.sessions.push({
      day: dateKey(),
      status: session.status || 'partial',
      source: 'demo',
      progress: session.progress,
      completed: session.completed,
      planned: session.items.length,
      before: { pain: session.before.pain, fatigue: session.before.fatigue },
      after: withFeedback ? { pain: +$('#postPain').value, fatigue: +$('#postFatigue').value } : null
    });
    closeTraining();
    const persisted = save();
    if (withFeedback) go('report');
    showText('toast', persisted ? '记录已保存在当前浏览器' : '浏览器无法保存，记录仅在本次页面打开期间可用');
    $('#toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3200);
  }
  $('#saveTraining').onclick = () => storeSession(true);

  function registerWebMCP() {
    const context = document.modelContext;
    if (!context?.registerTool) return;
    function register(definition) {
      try {
        Promise.resolve(context.registerTool(definition)).catch(() => {});
      } catch {
        // WebMCP is optional for the browser demo.
      }
    }
    register({
      name: 'read_rehab_status',
      title: '读取康复状态',
      description: '读取今日的演示评估和本地完成次数。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: () => ({ assessment: currentAssessment(), completed: state.sessions.filter(entry => entry.status === 'completed').length }),
      annotations: { readOnlyHint: true }
    });
    register({
      name: 'record_pretraining_assessment',
      title: '记录训练前评估',
      description: '记录演示疼痛、疲劳和症状，返回规则分级。',
      inputSchema: {
        type: 'object',
        properties: {
          pain: { type: 'integer', minimum: 0, maximum: 10 },
          fatigue: { type: 'integer', minimum: 0, maximum: 10 },
          symptom: { type: 'string', enum: symptoms }
        },
        required: ['pain', 'fatigue', 'symptom'],
        additionalProperties: false
      },
      execute: ({ pain, fatigue, symptom }) => {
        if (![pain, fatigue].every(value => Number.isInteger(value) && value >= 0 && value <= 10) ||
            !symptoms.includes(symptom)) throw new Error('请输入有效的评估数据');
        const decision = assess(pain, fatigue, symptom);
        const current = currentAssessment();
        const levels = ['low', 'mid', 'high'];
        if (current && levels.indexOf(decision.band) < levels.indexOf(current.band)) {
          return { band: current.band, rule: '原安全分级已保留，请由用户在页面重新自评。' };
        }
        return recordAssessment(pain, fatigue, symptom, 'webmcp');
      },
      annotations: { readOnlyHint: false }
    });
  }
  if (new URLSearchParams(location.search).get('view') === 'library') go('library');
  else render();
  registerWebMCP();
