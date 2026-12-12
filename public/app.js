'use strict';

const $ = (id) => document.getElementById(id);

const S = {
  ws: null,
  connected: false,
  code: null,
  token: null,
  phase: null,
  you: {},
  partner: {},
  questions: [],
  answers: {},
  hidden: [],
  partnerQuestions: [],
  guesses: {},
  result: null,
  rematch: { you: false, partner: false },
  idx: 0,
  mode: 'simple',
  boards: [],
  retry: null
};

const BOARD_META = {
  内核三观: '世界观 · 人生观 · 价值观',
  生活切片: '作息 · 饮食 · 旅行 · 怪癖',
  亲密关系: '爱情 · 沟通 · 边界',
  成长来处: '童年 · 朋友 · 挫折',
  未来蓝图: '婚姻 · 生育 · 养老',
  趣味脑洞: '假设 · 快问快答'
};

/* ---------------- 网络 ---------------- */

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws');
  S.ws = ws;

  ws.onopen = () => {
    S.connected = true;
    setConn('在线', 'online');
    const saved = loadSaved();
    if (saved) ws.send(JSON.stringify({ type: 'rejoin', code: saved.code, token: saved.token }));
  };

  ws.onclose = () => {
    S.connected = false;
    setConn('重连中…', 'offline');
    clearTimeout(S.retry);
    S.retry = setTimeout(connect, 1500);
  };

  ws.onerror = () => {};

  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    handle(msg);
  };
}

function send(payload) {
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(payload));
}

function setConn(text, cls) {
  const el = $('conn');
  el.textContent = text;
  el.className = 'conn ' + (cls || '');
}

function loadSaved() {
  try {
    const raw = localStorage.getItem('cq_session');
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function saveSession() {
  if (!S.code || !S.token) return;
  localStorage.setItem('cq_session', JSON.stringify({ code: S.code, token: S.token }));
}

function clearSession() { localStorage.removeItem('cq_session'); }

/* ---------------- 消息处理 ---------------- */

function handle(msg) {
  if (msg.type === 'joined') {
    S.code = msg.code;
    S.token = msg.token;
    saveSession();
    return;
  }
  if (msg.type === 'state') return applyState(msg);
  if (msg.type === 'error') {
    toast(msg.message || '出错了');
    if (/房间不存在|重连凭证无效|房间已满/.test(msg.message || '')) {
      clearSession();
      if (S.phase !== null) location.href = '/';
    }
    return;
  }
  if (msg.type === 'ended') {
    toast(msg.message || '房间已结束');
    clearSession();
    setTimeout(() => { location.href = '/'; }, 900);
    return;
  }
  if (msg.type === 'left') {
    clearSession();
    location.href = '/';
  }
}

function applyState(s) {
  const prev = S.phase;
  S.phase = s.phase;
  S.code = s.code;
  S.you = s.you || {};
  S.partner = s.partner || {};
  S.questions = s.questions || [];
  S.answers = s.answers || {};
  S.hidden = s.hidden || [];
  S.partnerQuestions = s.partnerQuestions || [];
  S.guesses = s.guesses || {};
  S.result = s.result || null;
  S.rematch = s.rematch || { you: false, partner: false };

  if (prev !== s.phase) {
    S.idx = 0;
    renderScreen();
  } else {
    patchScreen();
  }
}

/* ---------------- 渲染 ---------------- */

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.remove('active'));
  const el = $(id);
  if (el) el.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderScreen() {
  switch (S.phase) {
    case 'setup': showScreen('screen-setup'); renderSetup(); break;
    case 'phase1': showScreen('screen-play'); S.idx = 0; renderPlay('answer'); break;
    case 'reveal': showScreen('screen-reveal'); renderReveal(); break;
    case 'phase2': showScreen('screen-play'); S.idx = 0; renderPlay('guess'); break;
    case 'results': showScreen('screen-result'); renderResult(); break;
    default: showScreen('screen-home');
  }
}

function patchScreen() {
  if (S.phase === 'setup') { renderSetupState(); renderPartnerLine(); }
  else if (S.phase === 'phase1' || S.phase === 'phase2') updatePartnerProgress();
  else if (S.phase === 'reveal') renderPartnerLine();
  else if (S.phase === 'results') updateRematchUI();
}

/* ---------- 首页 ---------- */

function initHome() {
  const savedName = localStorage.getItem('cq_name') || '';
  if (savedName) $('name').value = savedName;

  const m = location.pathname.match(/^\/room\/([A-Za-z0-9]{3,8})$/);
  if (m) {
    $('code').value = m[1];
    $('code').scrollIntoView({ block: 'center' });
  }

  $('btn-create').addEventListener('click', () => {
    const name = ($('name').value || '').trim();
    if (!name) return toast('先填个昵称');
    localStorage.setItem('cq_name', name);
    send({ type: 'create', name });
  });

  const join = () => {
    const name = ($('name').value || '').trim();
    const code = ($('code').value || '').trim();
    if (!name) return toast('先填个昵称');
    if (!/^\d{4,6}$/.test(code)) return toast('房间码是 4 位数字');
    localStorage.setItem('cq_name', name);
    send({ type: 'join', code, name });
  };
  $('btn-join').addEventListener('click', join);
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
}

/* ---------- 选板块 ---------- */

function buildBoards() {
  const wrap = $('boards');
  wrap.innerHTML = '';
  Object.keys(BOARD_META).forEach((name) => {
    const b = document.createElement('button');
    b.className = 'board';
    b.dataset.board = name;
    b.innerHTML = '<b>' + name + '</b><span>' + BOARD_META[name] + '</span>';
    b.addEventListener('click', () => toggleBoard(name));
    wrap.appendChild(b);
  });
}

function toggleBoard(name) {
  if (S.you.submitted) return;
  const i = S.boards.indexOf(name);
  if (i >= 0) S.boards.splice(i, 1);
  else {
    if (S.boards.length >= 6) return toast('最多选 6 个');
    S.boards.push(name);
  }
  renderSetupState();
}

function renderSetupState() {
  const locked = !!S.you.submitted;
  document.querySelectorAll('.board').forEach((el) => {
    el.classList.toggle('on', S.boards.includes(el.dataset.board));
    el.disabled = locked;
  });
  document.querySelectorAll('.mode').forEach((el) => {
    el.classList.toggle('active', el.dataset.mode === S.mode);
    el.disabled = locked;
  });

  const k = S.boards.length;
  const n = S.mode === 'simple' ? 30 : 20 + 10 * k;
  $('pick-count').textContent = '已选 ' + k + ' / 6';
  $('count-preview').textContent = k === 0 ? '先选至少 1 个板块' : '预计 ' + n + ' 题';
  $('btn-confirm').disabled = locked || k === 0;
  $('btn-confirm').textContent = locked ? '已提交，等待对方' : '确认，开始答题';
  $('setup-note').textContent = locked ? '对方也确认后自动开始' : '';
}

function renderPartnerLine() {
  const p = S.partner || {};
  let text = '等待加入…';
  if (p.joined) {
    if (!p.connected) text = p.name + ' 掉线了';
    else if (S.phase === 'setup') text = p.submitted ? p.name + ' 已选好' : p.name + ' 正在选…';
    else if (S.phase === 'reveal') text = p.visibilityDone ? p.name + ' 已确认' : p.name + ' 正在设置';
    else text = p.name;
  }
  const el = $('partner-state');
  if (el) el.textContent = text;
}

function renderSetup() {
  $('room-code').textContent = S.code || '----';
  S.boards = Array.isArray(S.you.boards) ? S.you.boards.slice() : [];
  S.mode = S.you.mode || 'simple';
  renderSetupState();
  renderPartnerLine();
}

function initSetup() {
  buildBoards();
  document.querySelectorAll('.mode').forEach((el) => {
    el.addEventListener('click', () => {
      if (S.you.submitted) return;
      S.mode = el.dataset.mode;
      renderSetupState();
    });
  });
  $('btn-confirm').addEventListener('click', () => {
    if (S.you.submitted) return;
    if (!S.boards.length) return toast('至少选 1 个板块');
    send({ type: 'select', mode: S.mode, boards: S.boards });
  });
  $('btn-copy').addEventListener('click', async () => {
    const url = location.origin + '/room/' + S.code;
    try {
      await navigator.clipboard.writeText(url);
      toast('邀请链接已复制');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('邀请链接已复制'); }
      catch (err) { toast(url); }
      document.body.removeChild(ta);
    }
  });
}

/* ---------- 答题 / 猜题 ---------- */

function isGuess() { return S.phase === 'phase2'; }
function curQuestions() { return isGuess() ? S.partnerQuestions : S.questions; }
function curAnswers() { return isGuess() ? S.guesses : S.answers; }

function isDone(q, a) {
  if (!a) return false;
  if (q.type === 'rank') return Array.isArray(a.order) && a.order.length === q.items.length;
  return !!a.choice;
}

function doneCount() {
  const qs = curQuestions();
  const ans = curAnswers();
  let n = 0;
  qs.forEach((q, i) => { if (isDone(q, ans[i])) n += 1; });
  return n;
}

function renderPlay(mode) {
  $('play-kicker').textContent = mode === 'guess' ? '第 2 阶段 · 猜猜 TA 选了什么' : '第 1 阶段 · 我的答案';
  $('btn-submit').textContent = mode === 'guess' ? '提交猜测' : '提交本阶段';
  renderQuestion();
  updatePartnerProgress();
}

function renderQuestion() {
  const qs = curQuestions();
  if (!qs.length) return;
  S.idx = Math.max(0, Math.min(S.idx, qs.length - 1));
  const q = qs[S.idx];
  const ans = curAnswers();

  $('q-board').textContent = q.board;
  $('q-sub').textContent = q.sub;
  $('q-text').textContent = q.text;
  $('play-counter').textContent = (S.idx + 1) + ' / ' + qs.length;

  const done = doneCount();
  $('play-bar').style.width = Math.round((done / qs.length) * 100) + '%';

  if (q.type === 'rank') renderRank(q, ans[S.idx]);
  else renderChoice(q, ans[S.idx]);

  $('btn-prev').disabled = S.idx === 0;
  $('btn-next').disabled = S.idx === qs.length - 1;
  $('btn-submit').disabled = done < qs.length;
}

function renderChoice(q, picked) {
  const wrap = $('options');
  wrap.innerHTML = '';
  $('e-wrap').hidden = !(picked && picked.choice === 'E');

  if (isGuess()) {
    ['A', 'B', 'C', 'D'].forEach((L, i) => {
      const btn = document.createElement('button');
      btn.className = 'opt' + (picked && picked.choice === L ? ' on' : '');
      btn.innerHTML = '<span class="letter">' + L + '</span><span>' + escapeHtml(q.options[i]) + '</span>';
      btn.addEventListener('click', () => choose(L));
      wrap.appendChild(btn);
    });
    const eBtn = document.createElement('button');
    eBtn.className = 'opt' + (picked && picked.choice === 'E' ? ' on' : '');
    eBtn.innerHTML = '<span class="letter">E</span><span>其他（TA 自己填的）</span>';
    eBtn.addEventListener('click', () => choose('E'));
    wrap.appendChild(eBtn);
  } else {
    ['A', 'B', 'C', 'D'].forEach((L, i) => {
      const btn = document.createElement('button');
      btn.className = 'opt' + (picked && picked.choice === L ? ' on' : '');
      btn.innerHTML = '<span class="letter">' + L + '</span><span>' + escapeHtml(q.options[i]) + '</span>';
      btn.addEventListener('click', () => choose(L));
      wrap.appendChild(btn);
    });
    const eBtn = document.createElement('button');
    eBtn.className = 'opt' + (picked && picked.choice === 'E' ? ' on' : '');
    eBtn.innerHTML = '<span class="letter">E</span><span>其他（自己填，最多 20 字）</span>';
    eBtn.addEventListener('click', () => choose('E'));
    wrap.appendChild(eBtn);
  }

  const input = $('e-input');
  if (picked && picked.choice === 'E') {
    input.value = picked.text || '';
    input.placeholder = isGuess() ? '猜 TA 会补充什么（可不填）' : '补充你的答案（最多 20 字）';
    $('e-count').textContent = input.value.length + ' / 20';
  }
}

function renderRank(q, picked) {
  const wrap = $('options');
  wrap.innerHTML = '';
  $('e-wrap').hidden = true;

  const order = picked && Array.isArray(picked.order) ? picked.order.slice() : [];
  const pick = picked && Number.isInteger(picked.pick) ? picked.pick : -1;

  const tip = document.createElement('div');
  tip.className = 'hint';
  tip.style.margin = '0 0 10px';
  tip.textContent = isGuess()
    ? '猜猜 TA 把哪一项排在第一：'
    : '按你的优先级依次点击，排出第 1、2、3…；再点一次可取消。';
  wrap.appendChild(tip);

  q.items.forEach((item, i) => {
    const btn = document.createElement('button');
    let mark = '';
    let on = false;
    if (isGuess()) {
      on = pick === i;
      mark = on ? '1' : String(i + 1);
    } else {
      const pos = order.indexOf(i);
      on = pos >= 0;
      mark = pos >= 0 ? String(pos + 1) : '·';
    }
    btn.className = 'opt' + (on ? ' on' : '');
    btn.innerHTML = '<span class="letter">' + mark + '</span><span>' + escapeHtml(item) + '</span>';
    btn.addEventListener('click', () => {
      if (isGuess()) {
        const ans = curAnswers();
        ans[S.idx] = { pick: i };
        renderRank(q, ans[S.idx]);
        syncProgress();
        sendCur(S.idx);
      } else {
        const ans = curAnswers();
        const cur = ans[S.idx] && Array.isArray(ans[S.idx].order) ? ans[S.idx].order.slice() : [];
        const at = cur.indexOf(i);
        if (at >= 0) cur.splice(at, 1);
        else cur.push(i);
        if (cur.length === q.items.length) {
          ans[S.idx] = { order: cur };
          sendCur(S.idx);
        } else {
          ans[S.idx] = { order: cur };
        }
        renderRank(q, ans[S.idx]);
        syncProgress();
      }
    });
    wrap.appendChild(btn);
  });
}

function choose(letter) {
  const qs = curQuestions();
  if (!qs.length) return;
  const ans = curAnswers();
  const prev = ans[S.idx] || {};
  ans[S.idx] = { choice: letter, text: prev.text || '' };
  renderChoice(qs[S.idx], ans[S.idx]);
  syncProgress();
  sendCur(S.idx);
}

function sendCur(index) {
  const q = curQuestions()[index];
  const a = curAnswers()[index];
  if (!q || !a) return;
  if (isGuess()) {
    if (q.type === 'rank') send({ type: 'guess', index, pick: a.pick });
    else send({ type: 'guess', index, choice: a.choice, text: a.text || '' });
  } else {
    if (q.type === 'rank') send({ type: 'answer', index, order: a.order });
    else send({ type: 'answer', index, choice: a.choice, text: a.text || '' });
  }
}

function syncProgress() {
  const qs = curQuestions();
  const done = doneCount();
  $('play-bar').style.width = Math.round((done / qs.length) * 100) + '%';
  $('btn-submit').disabled = done < qs.length;
}

function initPlay() {
  $('btn-prev').addEventListener('click', () => {
    if (S.idx > 0) { S.idx -= 1; renderQuestion(); }
  });
  $('btn-next').addEventListener('click', () => {
    const qs = curQuestions();
    if (S.idx < qs.length - 1) { S.idx += 1; renderQuestion(); }
  });
  $('btn-submit').addEventListener('click', () => {
    const qs = curQuestions();
    const ans = curAnswers();
    if (doneCount() < qs.length) {
      const i = qs.findIndex((q, k) => !isDone(q, ans[k]));
      if (i >= 0) { S.idx = i; renderQuestion(); }
      return toast('还有题目没答');
    }
    toast('已提交，等待对方');
    $('btn-submit').disabled = true;
  });
  $('e-input').addEventListener('input', (e) => {
    $('e-count').textContent = e.target.value.length + ' / 20';
  });
  $('e-input').addEventListener('blur', (e) => {
    const q = curQuestions()[S.idx];
    if (!q || q.type === 'rank') return;
    const ans = curAnswers();
    const cur = ans[S.idx];
    if (cur && cur.choice === 'E') {
      cur.text = e.target.value.slice(0, 20);
      sendCur(S.idx);
    }
  });
}

function updatePartnerProgress() {
  const p = S.partner || {};
  const total = p.total || 0;
  const done = isGuess() ? p.guessed : p.answered;
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  $('partner-bar').style.width = pct + '%';
  $('partner-count').textContent = total ? done + ' / ' + total : '0 / 0';
}

/* ---------- 可见性 ---------- */

let hiddenSel = new Set();

function renderReveal() {
  hiddenSel = new Set(Array.isArray(S.hidden) ? S.hidden : []);
  const list = $('reveal-list');
  list.innerHTML = '';
  S.questions.forEach((q, i) => {
    const a = S.answers[i];
    if (!a) return;
    const row = document.createElement('label');
    row.className = 'reveal-item';
    row.innerHTML =
      '<input type="checkbox" data-i="' + i + '"' + (hiddenSel.has(i) ? ' checked' : '') + ' />' +
      '<span class="q">' + escapeHtml(q.text) +
      '<br /><span class="a">我的答案：' + describe(q, a) + '</span></span>';
    row.querySelector('input').addEventListener('change', (e) => {
      const i2 = Number(e.target.dataset.i);
      if (e.target.checked) hiddenSel.add(i2); else hiddenSel.delete(i2);
    });
    list.appendChild(row);
  });
  $('btn-reveal-done').disabled = !!S.you.visibilityDone;
  $('btn-reveal-done').textContent = S.you.visibilityDone ? '已确认，等待对方' : '确认，进入互猜';
  renderPartnerLine();
}

function initReveal() {
  $('btn-hide-all').addEventListener('click', () => {
    hiddenSel = new Set(S.questions.map((_, i) => i));
    syncRevealChecks();
  });
  $('btn-show-all').addEventListener('click', () => {
    hiddenSel = new Set();
    syncRevealChecks();
  });
  $('btn-reveal-done').addEventListener('click', () => {
    if (S.you.visibilityDone) return;
    send({ type: 'visibility', hidden: [...hiddenSel] });
  });
}

function syncRevealChecks() {
  document.querySelectorAll('#reveal-list input').forEach((el) => {
    el.checked = hiddenSel.has(Number(el.dataset.i));
  });
}

/* ---------- 结果 ---------- */

function describe(q, a) {
  if (!a) return '—';
  if (q.type === 'rank') {
    if (!Array.isArray(a.order)) return '—';
    return a.order.map((idx, k) => (k + 1) + '.' + q.items[idx]).join(' · ');
  }
  if (a.choice === 'E') return 'E · ' + (a.text ? escapeHtml(a.text) : '其他');
  const i = 'ABCD'.indexOf(a.choice);
  return a.choice + ' · ' + escapeHtml(q.options[i] || '');
}

function describeGuess(q, e) {
  if (q.type === 'rank') {
    if (!Number.isInteger(e.guess)) return '—';
    return '第 1 名选「' + q.items[e.guess] + '」';
  }
  if (e.guess === 'E') return 'E · ' + (e.guessText ? escapeHtml(e.guessText) : '其他');
  const i = 'ABCD'.indexOf(e.guess);
  return e.guess + ' · ' + escapeHtml(q.options[i] || '');
}

function renderResult() {
  const r = S.result;
  if (!r) return;
  const rate = Math.round((r.overall.rate || 0) * 100);
  $('ring').style.setProperty('--p', rate);
  $('ring-num').textContent = rate + '%';
  $('ring-sub').textContent =
    '共 ' + r.overall.total + ' 题计分，猜对 ' + r.overall.correct + ' 题' +
    (r.overall.excluded ? '；' + r.overall.excluded + ' 题因选了 E 不计分' : '');

  const bs = $('board-stats');
  bs.innerHTML = '';
  r.boards.forEach((b) => {
    const pct = Math.round((b.rate || 0) * 100);
    const row = document.createElement('div');
    row.className = 'stat-row';
    row.innerHTML =
      '<div class="top"><b>' + b.board + '</b><span>' + b.correct + '/' + b.total + ' · ' + pct + '%</span></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>';
    bs.appendChild(row);
  });

  const det = $('details');
  det.innerHTML = '';
  const all = [...(r.mine || []), ...(r.theirs || [])];
  all.forEach((e) => {
    const q = { type: e.type, options: e.options, items: e.items };
    const div = document.createElement('div');
    div.className = 'detail';

    let status;
    if (e.excluded) status = '<span class="skip">不计分（含 E）</span>';
    else if (e.ok) status = '<span class="ok">猜对了</span>';
    else status = '<span class="bad">没猜中</span>';

    let answerLine;
    if (e.owner === 'me') {
      answerLine = '我的答案：' + describe(q, { choice: e.answer, text: e.answerText, order: e.answer });
    } else if (e.hidden) {
      answerLine = 'TA 的答案：<span class="hidden-answer">对方选择隐藏</span>';
    } else {
      answerLine = 'TA 的答案：' + describe(q, { choice: e.answer, text: e.answerText, order: e.answer });
    }

    div.innerHTML =
      '<div class="dt">' + escapeHtml(e.text) + '</div>' +
      '<div class="meta">' + e.board + ' · ' + e.sub + '</div>' +
      '<div class="meta">' + answerLine + '</div>' +
      '<div class="meta">猜的：' + describeGuess(q, e) + ' · ' + status + '</div>';
    det.appendChild(div);
  });

  updateRematchUI();
}

function updateRematchUI() {
  const rm = S.rematch || {};
  const rb = $('btn-rematch');
  if (!rb) return;
  if (rm.you) {
    rb.textContent = '等待对方同意…';
    rb.disabled = true;
  } else if (rm.partner) {
    rb.textContent = '同意，再来一局';
    rb.disabled = false;
  } else {
    rb.textContent = '再来一局';
    rb.disabled = false;
  }
  const note = $('rematch-note');
  if (note) note.textContent = rm.partner && !rm.you ? '对方想再来一局' : '';
}

function initResult() {
  $('btn-rematch').addEventListener('click', () => {
    if (S.rematch && S.rematch.you) return;
    send({ type: 'rematch' });
  });
  $('btn-home').addEventListener('click', () => {
    clearSession();
    location.href = '/';
  });
}

/* ---------------- 工具 ---------------- */

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

/* ---------------- 启动 ---------------- */

initHome();
initSetup();
initPlay();
initReveal();
initResult();
showScreen('screen-home');
connect();
