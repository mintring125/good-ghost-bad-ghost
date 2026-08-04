'use strict';
/* ============================================================
 * 굿 고스트 & 배드 고스트 — 앱 (화면 / 상호작용 / 네트워크 연결)
 * ============================================================ */
(() => {
  const VERSION = '1.1.0';
  const ALLOWED_EMOTES = new Set(['👍', '👏', '😲', '😭', '👻', '🔥']);
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  /* ---------------- 상태 ---------------- */
  const S = {
    screen: 'home',          // home | host | join | play
    me: -1,                  // 0 = 호스트(아래), 1 = 게스트(위)
    code: '',
    myName: '',
    oppName: '상대',
    state: Game.newState(),
    myColors: Game.randomColors(),
    sel: null,               // 선택된 내 유령 id (게임 중) / 배치 칸 index (배치 중)
    lastMove: null,          // {from:{r,c}, to:{r,c}|null}
    myRematch: false,
    oppRematch: false,
    revealAll: false,
    connected: false,
    reconnecting: false,
    retries: 0,
    hostRegen: 0,
  };

  /* ---------------- 사운드 ---------------- */
  const Snd = (() => {
    let ctx = null;
    let on = localStorage.getItem('ggbg-sound') !== 'off';
    function ac() {
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* noop */ } }
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function tone(freq, dur, delay = 0, type = 'sine', vol = 0.18) {
      const c = ac();
      if (!c || !on) return;
      const t = c.currentTime + delay;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(c.destination);
      o.start(t); o.stop(t + dur + 0.05);
    }
    return {
      unlock() { ac(); },
      get on() { return on; },
      toggle() { on = !on; localStorage.setItem('ggbg-sound', on ? 'on' : 'off'); return on; },
      move() { tone(520, 0.09, 0, 'triangle', 0.12); },
      select() { tone(760, 0.05, 0, 'sine', 0.07); },
      capture() { tone(380, 0.12, 0, 'square', 0.1); tone(230, 0.2, 0.08, 'square', 0.12); },
      connect() { tone(660, 0.1); tone(880, 0.15, 0.1); },
      start() { tone(523, 0.12); tone(659, 0.12, 0.12); tone(784, 0.2, 0.24); },
      win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, i * 0.13, 'triangle', 0.16)); },
      lose() { [440, 370, 311, 262].forEach((f, i) => tone(f, 0.25, i * 0.16, 'sine', 0.14)); },
      emote() { tone(900, 0.07, 0, 'sine', 0.08); tone(1200, 0.09, 0.06, 'sine', 0.08); },
      alert() { tone(300, 0.25, 0, 'sawtooth', 0.08); },
    };
  })();

  /* ---------------- 유령 SVG ---------------- */
  function ghostSVG(kind) {
    const body = 'M32 7C19 7 11 18 11 31v20.5c0 3 3.4 4.3 5.5 2.2l4-4 4.2 5c1.7 2 4.8 2 6.5 0l1.8-2.2 1.8 2.2c1.7 2 4.8 2 6.5 0l4.2-5 4 4c2.1 2.1 5.5.8 5.5-2.2V31C53 18 45 7 32 7Z';
    let face = '';
    if (kind === 'good') {
      face = '<circle cx="24" cy="30" r="5.2" fill="#fff"/><circle cx="40" cy="30" r="5.2" fill="#fff"/>' +
        '<circle cx="25.3" cy="31" r="2.5" fill="#1d2340"/><circle cx="41.3" cy="31" r="2.5" fill="#1d2340"/>' +
        '<path d="M26 42q6 5 12 0" stroke="#1d2340" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
    } else if (kind === 'bad') {
      face = '<path d="M18 24l10 4M46 24l-10 4" stroke="#3d0f22" stroke-width="3" stroke-linecap="round"/>' +
        '<circle cx="24" cy="32" r="4.6" fill="#fff"/><circle cx="40" cy="32" r="4.6" fill="#fff"/>' +
        '<circle cx="24.8" cy="32.8" r="2.3" fill="#3d0f22"/><circle cx="39.2" cy="32.8" r="2.3" fill="#3d0f22"/>' +
        '<path d="M25 44l4.6-3 4.4 3 4.4-3 4.6 3" stroke="#3d0f22" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    } else {
      face = '<circle cx="24" cy="31" r="3" fill="#2a2f4a"/><circle cx="40" cy="31" r="3" fill="#2a2f4a"/>' +
        '<text x="32" y="50" text-anchor="middle" font-size="16" font-weight="bold" fill="#2a2f4a" opacity=".65">?</text>';
    }
    return '<svg viewBox="0 0 64 64" aria-hidden="true"><path class="g-body" d="' + body + '"/>' + face + '</svg>';
  }

  /* ---------------- 화면 전환 ---------------- */
  function showScreen(name) {
    S.screen = name;
    $$('.screen').forEach(el => el.classList.toggle('active', el.id === 'scr-' + name));
    if (name === 'play') requestWakeLock(); else releaseWakeLock();
  }

  /* ---------------- 토스트 ---------------- */
  let toastTimer = null;
  function toast(msg, ms = 2200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /* ---------------- Wake Lock ---------------- */
  let wakeLock = null;
  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* noop */ }
  }
  function releaseWakeLock() {
    try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) { /* noop */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.screen === 'play') requestWakeLock();
  });

  /* ---------------- 보드 구성 ---------------- */
  // 내 시점 변환: 내 진영이 항상 아래
  function toView(r, c) { return S.me === 1 ? { vr: 5 - r, vc: 5 - c } : { vr: r, vc: c }; }
  function fromView(vr, vc) { return S.me === 1 ? { r: 5 - vr, c: 5 - vc } : { r: vr, c: vc }; }

  function buildBoard() {
    const cells = $('#cells');
    cells.innerHTML = '';
    for (let vr = 0; vr < 6; vr++) {
      for (let vc = 0; vc < 6; vc++) {
        const { r, c } = fromView(vr, vc);
        const cell = document.createElement('div');
        cell.className = 'cell' + ((vr + vc) % 2 ? ' alt' : '');
        cell.dataset.r = r; cell.dataset.c = c;
        // 탈출구 표시
        if (Game.isExit(S.me, r, c)) {
          cell.classList.add('exit-mine');
          cell.innerHTML = '<span class="exit-tag">탈출</span>';
        } else if (Game.isExit(1 - S.me, r, c)) {
          cell.classList.add('exit-opp');
          cell.innerHTML = '<span class="exit-tag">상대<br>탈출</span>';
        }
        cell.addEventListener('click', () => onCellTap(r, c));
        cells.appendChild(cell);
      }
    }
    $('#pieces').innerHTML = '';
  }

  function pieceEl(id) {
    let el = document.getElementById('pc-' + id);
    if (!el) {
      el = document.createElement('div');
      el.id = 'pc-' + id;
      el.className = 'piece';
      el.addEventListener('click', ev => { ev.stopPropagation(); onPieceTap(id); });
      $('#pieces').appendChild(el);
    }
    return el;
  }

  // 렌더링용 유령 목록: 배치 전에는 미리보기, 배치 후에는 실제 상태
  function renderModel() {
    const list = [];
    for (const owner of [0, 1]) {
      if (S.state.ready[owner]) {
        S.state.pieces.filter(p => p.owner === owner).forEach(p => list.push(p));
      } else {
        Game.SETUP_CELLS[owner].forEach(([r, c], i) => {
          list.push({ id: owner * 8 + i, owner, color: owner === S.me ? S.myColors[i] : null, r, c, alive: true, preview: true });
        });
      }
    }
    return list;
  }

  function kindOf(p) {
    const mine = p.owner === S.me;
    if (mine || S.revealAll || (!p.alive && !p.escaped)) {
      return p.color === Game.GOOD ? 'good' : 'bad';
    }
    return 'unknown';
  }

  function renderPieces() {
    const model = renderModel();
    const seen = new Set();
    for (const p of model) {
      seen.add('pc-' + p.id);
      const el = pieceEl(p.id);
      const { vr, vc } = toView(p.r, p.c);
      el.style.left = (vc * 100 / 6) + '%';
      el.style.top = (vr * 100 / 6) + '%';
      const kind = kindOf(p);
      const mine = p.owner === S.me;
      const prevKind = el.dataset.kind;
      if (prevKind !== kind) {
        el.innerHTML = ghostSVG(kind);
        el.dataset.kind = kind;
      }
      el.classList.toggle('mine', mine);
      el.classList.toggle('enemy', !mine);
      el.classList.toggle('k-good', kind === 'good');
      el.classList.toggle('k-bad', kind === 'bad');
      el.classList.toggle('k-unknown', kind === 'unknown');
      el.classList.toggle('sel', isSelected(p));
      if (!p.alive && p.escaped) {
        el.classList.add(mine ? 'escaped-up' : 'escaped-down');
      } else if (!p.alive) {
        el.classList.add('captured');
      } else {
        el.classList.remove('captured', 'escaped-up', 'escaped-down');
      }
      // 조작 가능 표시
      const canAct =
        (S.state.phase === 'setup' && mine && !S.state.ready[S.me]) ||
        (S.state.phase === 'play' && mine && S.state.turn === S.me && S.connected && p.alive);
      el.classList.toggle('can-act', !!canAct);
    }
    // 사라진 조각 제거 (리매치 등)
    $$('#pieces .piece').forEach(el => { if (!seen.has(el.id)) el.remove(); });
  }

  function isSelected(p) {
    if (S.sel === null) return false;
    if (S.state.phase === 'setup') return p.owner === S.me && p.id === S.me * 8 + S.sel;
    return p.id === S.sel;
  }

  function renderCellMarks() {
    const targets = new Map();
    let exitAvail = false;
    if (S.state.phase === 'play' && S.sel !== null && S.state.turn === S.me) {
      const p = Game.byId(S.state, S.sel);
      if (p && p.owner === S.me) {
        for (const m of Game.legalMoves(S.state, p)) {
          if (m.exit) { exitAvail = true; continue; }
          targets.set(m.r + ',' + m.c, m.capture);
        }
      }
    }
    $$('#cells .cell').forEach(cell => {
      const key = cell.dataset.r + ',' + cell.dataset.c;
      const isT = targets.has(key);
      cell.classList.toggle('target', isT && !targets.get(key));
      cell.classList.toggle('target-cap', isT && !!targets.get(key));
      const lm = S.lastMove && ((S.lastMove.from.r + ',' + S.lastMove.from.c === key) ||
        (S.lastMove.to && S.lastMove.to.r + ',' + S.lastMove.to.c === key));
      cell.classList.toggle('lm', !!lm);
    });
    // 탈출 마커
    const marker = $('#exit-marker');
    if (exitAvail) {
      const p = Game.byId(S.state, S.sel);
      const { vc } = toView(p.r, p.c);
      marker.style.left = (vc * 100 / 6) + '%';
      marker.classList.add('show');
    } else {
      marker.classList.remove('show');
    }
  }

  function trayHTML(pieces) {
    if (!pieces.length) return '<span class="tray-empty">없음</span>';
    return pieces.map(p => '<span class="tray-ghost ' + (p.color === Game.GOOD ? 'tg-good' : 'tg-bad') + '">' +
      ghostSVG(p.color === Game.GOOD ? 'good' : 'bad') + '</span>').join('');
  }

  function renderPanels() {
    const st = S.state;
    // 상단: 상대 정보
    $('#opp-name').textContent = S.oppName;
    $('#conn-dot').className = 'dot ' + (S.connected ? 'ok' : 'bad');
    $('#my-name-tag').textContent = S.myName || '나';

    // 잡힌 유령 트레이 (규칙상 색은 공개)
    $('#tray-opp').innerHTML = trayHTML(Game.capturedOf(st, 1 - S.me)); // 내가 잡은 상대 유령
    $('#tray-me').innerHTML = trayHTML(Game.capturedOf(st, S.me));      // 상대가 잡은 내 유령

    // 하단 패널 전환
    $('#setup-panel').classList.toggle('hidden', st.phase !== 'setup');
    $('#game-panel').classList.toggle('hidden', st.phase === 'setup');

    if (st.phase === 'setup') {
      const meReady = st.ready[S.me], oppReady = st.ready[1 - S.me];
      $('#btn-shuffle').disabled = meReady;
      $('#btn-ready').disabled = meReady;
      $('#btn-ready').textContent = meReady ? '준비 완료!' : '✅ 준비 완료';
      $('#setup-msg').textContent = meReady
        ? (oppReady ? '곧 시작합니다…' : '상대가 배치하기를 기다리는 중…')
        : '유령 두 개를 차례로 눌러 자리를 바꿔 보세요';
      $('#opp-state').textContent = oppReady ? '준비 완료!' : '유령 배치 중…';
    } else {
      $('#opp-state').textContent = '';
    }

    // 턴 표시
    const tb = $('#turnbar');
    if (st.phase === 'play') {
      const my = st.turn === S.me;
      tb.textContent = my ? '내 차례예요! 유령을 움직이세요' : S.oppName + ' 차례…';
      tb.className = 'turnbar ' + (my ? 'my-turn' : 'opp-turn');
      $('#board-wrap').classList.toggle('glow', my);
    } else {
      tb.textContent = st.phase === 'setup' ? '유령 배치 중' : '게임 종료';
      tb.className = 'turnbar neutral';
      $('#board-wrap').classList.remove('glow');
    }
  }

  function renderAll() {
    if (S.screen !== 'play') return;
    renderPieces();
    renderCellMarks();
    renderPanels();
  }

  /* ---------------- 상호작용 ---------------- */
  function setupIndexAt(r, c) {
    return Game.SETUP_CELLS[S.me].findIndex(([sr, sc]) => sr === r && sc === c);
  }

  function onPieceTap(id) {
    const owner = id < 8 ? 0 : 1;
    const st = S.state;
    if (st.phase === 'setup') {
      if (owner !== S.me || st.ready[S.me]) return;
      const i = id - S.me * 8;
      if (S.sel === null) { S.sel = i; Snd.select(); }
      else if (S.sel === i) { S.sel = null; }
      else {
        const t = S.myColors[S.sel];
        S.myColors[S.sel] = S.myColors[i];
        S.myColors[i] = t;
        S.sel = null;
        Snd.move();
      }
      renderAll();
      return;
    }
    if (st.phase !== 'play' || st.turn !== S.me || !S.connected) return;
    const p = Game.byId(st, id);
    if (!p || !p.alive) return;
    if (p.owner === S.me) {
      S.sel = (S.sel === id) ? null : id;
      if (S.sel !== null) Snd.select();
      renderAll();
    } else if (S.sel !== null) {
      // 상대 유령을 눌렀을 때: 잡는 이동이면 실행
      tryMoveTo(p.r, p.c);
    }
  }

  function onCellTap(r, c) {
    const st = S.state;
    if (st.phase === 'setup') {
      const i = setupIndexAt(r, c);
      if (i >= 0) onPieceTap(S.me * 8 + i);
      return;
    }
    if (st.phase !== 'play' || st.turn !== S.me || !S.connected) return;
    const p = Game.pieceAt(st, r, c);
    if (p) { onPieceTap(p.id); return; }
    if (S.sel !== null) tryMoveTo(r, c);
  }

  function tryMoveTo(r, c) {
    const p = Game.byId(S.state, S.sel);
    if (!p) return;
    const legal = Game.legalMoves(S.state, p).some(m => !m.exit && m.r === r && m.c === c);
    if (!legal) return;
    doMove(S.sel, { r, c });
  }

  function doMove(id, mv) {
    const res = Game.applyMove(S.state, id, mv);
    if (!res.ok) return;
    S.lastMove = { from: res.from, to: mv.exit ? null : { r: mv.r, c: mv.c } };
    S.sel = null;
    Net.send({ t: 'move', id, mv });
    if (res.escaped) { /* 승리 사운드는 finishGame에서 */ }
    else if (res.captured) Snd.capture();
    else Snd.move();
    renderAll();
    if (S.state.phase === 'over') finishGame();
  }

  function applyRemoteMove(msg) {
    const res = Game.applyMove(S.state, msg.id, msg.mv);
    if (!res.ok) {
      // 상태 불일치 → 호스트에게 동기화 요청 (호스트면 자신의 상태를 전송)
      if (S.me === 1) Net.send({ t: 'syncreq' });
      else sendSync();
      return;
    }
    S.lastMove = { from: res.from, to: msg.mv.exit ? null : { r: msg.mv.r, c: msg.mv.c } };
    S.sel = null;
    if (res.captured) Snd.capture();
    else if (!res.escaped) Snd.move();
    renderAll();
    if (S.state.phase === 'over') finishGame();
  }

  /* ---------------- 게임 종료 / 리매치 ---------------- */
  const REASONS = {
    escape: { win: '착한 유령이 무사히 탈출했어요! 🎉', lose: '상대의 착한 유령이 탈출했어요…' },
    goodCaptured: { win: '상대의 착한 유령 4개를 모두 잡았어요! 🎉', lose: '내 착한 유령 4개를 모두 잡혔어요…' },
    badCaptured: { win: '내 나쁜 유령 4개를 상대가 모두 잡았어요! 함정 성공 🎉', lose: '상대의 나쁜 유령 4개를 모두 잡아버렸어요… 함정에 빠졌네요!' },
    forfeit: { win: '상대가 게임을 나갔어요', lose: '' },
  };

  function finishGame() {
    S.revealAll = true;
    const won = S.state.winner === S.me;
    renderAll();
    setTimeout(() => {
      const ov = $('#result-overlay');
      $('#result-emoji').textContent = won ? '🏆' : '💜';
      $('#result-title').textContent = won ? '승리!' : '아쉬워요…';
      $('#result-title').className = won ? 'win' : 'lose';
      const r = REASONS[S.state.reason] || { win: '', lose: '' };
      $('#result-reason').textContent = won ? r.win : r.lose;
      const gone = S.state.reason === 'forfeit' || !S.connected;
      $('#btn-rematch').disabled = gone;
      $('#btn-rematch').textContent = gone ? '상대가 나갔어요' : '🔄 한 판 더';
      $('#rematch-msg').textContent = S.oppRematch ? S.oppName + '님이 한 판 더 하고 싶어해요!' : '';
      ov.classList.add('show');
      if (won) Snd.win(); else Snd.lose();
    }, 900);
  }

  function checkRematch() {
    if (S.myRematch && S.oppRematch) resetMatch();
  }

  function resetMatch() {
    S.state = Game.newState();
    S.myColors = Game.randomColors();
    S.sel = null;
    S.lastMove = null;
    S.myRematch = false;
    S.oppRematch = false;
    S.revealAll = false;
    $('#result-overlay').classList.remove('show');
    $('#pieces').innerHTML = '';
    toast('새 게임! 유령을 배치하세요 👻');
    Snd.start();
    renderAll();
  }

  /* ---------------- 네트워크 ---------------- */
  function serializeState() {
    return JSON.parse(JSON.stringify(S.state));
  }

  function sendHello() {
    Net.send({ t: 'hello', name: S.myName, v: VERSION });
  }

  function sendSync() {
    Net.send({ t: 'sync', state: serializeState(), name: S.myName });
  }

  function enterMatch() {
    S.state = Game.newState();
    S.myColors = Game.randomColors();
    S.sel = null; S.lastMove = null; S.revealAll = false;
    S.myRematch = false; S.oppRematch = false;
    buildBoard();
    showScreen('play');
    renderAll();
    toast('연결 성공! 유령을 배치하세요 👻');
    Snd.connect();
  }

  function onData(msg) {
    lastSeen = Date.now();
    switch (msg.t) {
      case 'hello':
        if (msg.name) S.oppName = String(msg.name).slice(0, 10);
        if (msg.v && msg.v !== VERSION) toast('앱 버전이 서로 달라요. 둘 다 새로고침 해 주세요.');
        renderAll();
        break;
      case 'ready':
        if (Game.validColors(msg.colors) && !S.state.ready[1 - S.me]) {
          Game.placePieces(S.state, 1 - S.me, msg.colors);
          maybeStart();
          renderAll();
        }
        break;
      case 'start':
        if (S.state.phase === 'setup' && S.state.ready[0] && S.state.ready[1] && (msg.first === 0 || msg.first === 1)) {
          Game.start(S.state, msg.first);
          announceStart();
        }
        break;
      case 'move':
        applyRemoteMove(msg);
        break;
      case 'rematch':
        S.oppRematch = true;
        if ($('#result-overlay').classList.contains('show')) {
          $('#rematch-msg').textContent = S.oppName + '님이 한 판 더 하고 싶어해요!';
        }
        checkRematch();
        break;
      case 'emote':
        if (ALLOWED_EMOTES.has(msg.e)) {
          showEmote(msg.e, false);
          Snd.emote();
        }
        break;
      case 'leave':
        onOpponentLeft();
        break;
      case 'syncreq':
        if (S.me === 0) sendSync();
        break;
      case 'sync':
        if (S.me === 1 && msg.state) {
          S.state = msg.state;
          if (msg.name) S.oppName = String(msg.name).slice(0, 10);
          S.sel = null;
          S.revealAll = S.state.phase === 'over';
          if (S.screen !== 'play') { buildBoard(); showScreen('play'); }
          renderAll();
          toast('게임 상태를 다시 맞췄어요');
        }
        break;
      case 'ping':
        break;
    }
  }

  // 배치 완료 → 양쪽 준비되면 호스트가 선공을 정해 시작
  function maybeStart() {
    if (S.me === 0 && S.state.phase === 'setup' && S.state.ready[0] && S.state.ready[1]) {
      const first = Math.random() < 0.5 ? 0 : 1;
      Game.start(S.state, first);
      Net.send({ t: 'start', first });
      announceStart();
    }
  }

  function announceStart() {
    const firstName = S.state.turn === S.me ? (S.myName || '나') : S.oppName;
    toast('🎮 게임 시작! ' + firstName + ' 먼저 움직여요', 2600);
    Snd.start();
    renderAll();
  }

  function onOpponentLeft() {
    if (S.screen !== 'play') return;
    if (S.state.phase === 'play' || S.state.phase === 'setup') {
      S.state.phase = 'over';
      S.state.winner = S.me;
      S.state.reason = 'forfeit';
      finishGame();
      $('#btn-rematch').disabled = true;
      $('#btn-rematch').textContent = '상대가 나갔어요';
    } else {
      toast(S.oppName + '님이 나갔어요');
    }
    S.connected = false;
    renderAll();
  }

  let retryTimer = null;
  function startReconnect() {
    if (S.screen !== 'play' || S.state.phase === 'over') { renderAll(); return; }
    S.reconnecting = true;
    S.retries = 0;
    $('#dc-overlay').classList.add('show');
    $('#dc-msg').textContent = '연결이 끊어졌어요. 다시 연결하는 중…';
    $('#dc-actions').classList.add('hidden');
    Snd.alert();
    if (S.me === 1) scheduleRedial();
    // 호스트는 Peer가 계속 대기 중이므로 게스트의 재접속을 기다림
  }

  function scheduleRedial() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (!S.reconnecting) return;
      S.retries++;
      if (S.retries > 10) {
        $('#dc-msg').textContent = '다시 연결하지 못했어요.';
        $('#dc-actions').classList.remove('hidden');
        return;
      }
      Net.dial(S.code);
      scheduleRedial();
    }, 3000);
  }

  function onJoined() {
    const rejoining = S.screen === 'play';
    S.connected = true;
    lastSeen = Date.now();
    S.reconnecting = false;
    clearTimeout(retryTimer);
    $('#dc-overlay').classList.remove('show');
    sendHello();
    if (rejoining) {
      if (S.me === 0) sendSync();
      else Net.send({ t: 'syncreq' });
      toast('다시 연결됐어요!');
      Snd.connect();
      renderAll();
    } else {
      enterMatch();
    }
  }

  function setupNetHandlers() {
    Net.on({
      open: code => {
        // 호스트: 방 생성 완료 → QR 표시
        S.code = code;
        renderQR(code);
        $('#host-status').textContent = '상대를 기다리는 중…';
        $('#host-status').classList.add('waiting');
      },
      joined: onJoined,
      data: onData,
      closed: () => {
        S.connected = false;
        if (S.screen === 'play') startReconnect();
        renderAll();
      },
      error: err => {
        const type = err && err.type;
        if (type === 'unavailable-id' && S.screen === 'host') {
          // 코드 충돌(드묾) → 새 코드로 재시도
          if (S.hostRegen < 3) { S.hostRegen++; Net.destroy(); startHost(); }
          else $('#host-status').textContent = '방을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
          return;
        }
        if (type === 'peer-unavailable') {
          if (S.reconnecting) return; // 재접속 중에는 조용히 재시도
          $('#join-status').textContent = '방을 찾을 수 없어요. 코드를 확인해 주세요.';
          $('#btn-join').disabled = false;
          return;
        }
        if (type === 'network' || type === 'server-error' || type === 'socket-error') {
          const msg = '인터넷 연결을 확인해 주세요.';
          if (S.screen === 'host') $('#host-status').textContent = msg;
          else if (S.screen === 'join') { $('#join-status').textContent = msg; $('#btn-join').disabled = false; }
          else toast(msg);
        }
      },
      connError: () => { /* conn 오류는 closed로 이어짐 */ },
    });
  }

  // 연결 유지 핑 + 하트비트 타임아웃 감지 (close 이벤트가 누락되는 경우 대비)
  let lastSeen = 0;
  setInterval(() => {
    if (!S.connected) return;
    Net.send({ t: 'ping' });
    if (lastSeen && Date.now() - lastSeen > 30000) {
      S.connected = false;
      lastSeen = 0;
      if (S.screen === 'play') startReconnect();
      renderAll();
    }
  }, 4000);

  /* ---------------- QR ---------------- */
  function joinURL(code) {
    return location.origin + location.pathname + '#j=' + code;
  }

  function renderQR(code) {
    $('#room-code').textContent = code.split('').join(' ');
    const box = $('#qr-box');
    try {
      const qr = qrcode(0, 'M');
      qr.addData(joinURL(code));
      qr.make();
      box.innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
    } catch (e) {
      box.innerHTML = '<p class="qr-fail">QR을 만들 수 없어요.<br>아래 코드를 입력해 주세요.</p>';
    }
    $('#btn-share-kakao').disabled = false;
    $('#btn-copy-invite').disabled = false;
  }

  async function copyInviteLink() {
    if (!S.code) return;
    const url = joinURL(S.code);
    try {
      await navigator.clipboard.writeText(url);
      toast('초대 링크를 복사했어요');
    } catch (err) {
      const input = document.createElement('textarea');
      input.value = url;
      input.setAttribute('readonly', '');
      input.style.position = 'fixed'; input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      const copied = document.execCommand('copy');
      input.remove();
      toast(copied ? '초대 링크를 복사했어요' : '링크를 복사하지 못했어요');
    }
  }

  async function shareKakaoInvite() {
    if (!S.code) return;
    const shareData = {
      title: '굿 고스트 & 배드 고스트',
      text: '같이 유령 보드게임 한 판 해요! 초대 코드는 ' + S.code + '예요.',
      url: joinURL(S.code),
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        toast('초대 링크를 보냈어요');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    await copyInviteLink();
    toast('카카오톡 채팅방에 붙여넣어 주세요');
  }

  /* ---------------- 이모지 ---------------- */
  function showEmote(e, mine) {
    const el = $(mine ? '#emote-me' : '#emote-opp');
    el.textContent = e;
    el.classList.remove('pop');
    void el.offsetWidth; // 애니메이션 재시작
    el.classList.add('pop');
  }

  /* ---------------- 흐름: 홈 / 호스트 / 참여 ---------------- */
  function saveName() {
    localStorage.setItem('ggbg-name', S.myName);
  }

  function selectName(name, save) {
    S.myName = name;
    $$('#name-chips button').forEach(b => b.classList.toggle('on', b.dataset.name === name));
    if (save) saveName();
  }

  function startHost() {
    S.me = 0;
    const code = Net.makeCode();
    setupNetHandlers();
    Net.host(code);
    $('#room-code').textContent = '· · · · · ·';
    $('#qr-box').innerHTML = '<div class="qr-loading">방 만드는 중…</div>';
    $('#host-status').textContent = '서버에 연결하는 중…';
    $('#host-status').classList.remove('waiting');
    showScreen('host');
  }

  function startJoin(code) {
    code = Net.normalizeCode(code);
    if (code.length < 4) { $('#join-status').textContent = '코드를 정확히 입력해 주세요.'; return; }
    S.me = 1;
    S.code = code;
    $('#btn-join').disabled = true;
    $('#join-status').textContent = '연결하는 중…';
    setupNetHandlers();
    Net.join(code);
  }

  function goHome() {
    clearTimeout(retryTimer);
    S.reconnecting = false;
    Net.destroy();
    S.connected = false;
    S.me = -1;
    S.hostRegen = 0;
    S.state = Game.newState();
    $('#result-overlay').classList.remove('show');
    $('#dc-overlay').classList.remove('show');
    $('#confirm-overlay').classList.remove('show');
    $('#btn-join').disabled = false;
    $('#join-status').textContent = '';
    showScreen('home');
  }

  /* ---------------- 이벤트 바인딩 ---------------- */
  function bind() {
    document.addEventListener('pointerdown', () => Snd.unlock(), { once: true });

    const savedName = localStorage.getItem('ggbg-name') || '';
    if (savedName) selectName(savedName, false);
    $$('#name-chips button').forEach(b => b.addEventListener('click', () => {
      selectName(b.dataset.name, true);
      Snd.select();
    }));

    $('#btn-host').addEventListener('click', () => { saveName(); startHost(); });
    $('#btn-goto-join').addEventListener('click', () => { saveName(); showScreen('join'); $('#join-input').focus(); });
    $('#btn-rules').addEventListener('click', () => $('#rules-overlay').classList.add('show'));
    $('#btn-rules-close').addEventListener('click', () => $('#rules-overlay').classList.remove('show'));
    $('#btn-rules-game').addEventListener('click', () => $('#rules-overlay').classList.add('show'));

    $('#btn-host-cancel').addEventListener('click', goHome);
    $('#btn-share-kakao').addEventListener('click', shareKakaoInvite);
    $('#btn-copy-invite').addEventListener('click', copyInviteLink);
    $('#btn-join-cancel').addEventListener('click', goHome);
    $('#btn-join').addEventListener('click', () => { saveName(); startJoin($('#join-input').value); });
    $('#join-input').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });
    $('#join-input').addEventListener('input', e => {
      e.target.value = Net.normalizeCode(e.target.value).slice(0, 6);
    });

    $('#btn-shuffle').addEventListener('click', () => {
      if (S.state.ready[S.me]) return;
      S.myColors = Game.randomColors();
      S.sel = null;
      Snd.move();
      renderAll();
    });
    $('#btn-ready').addEventListener('click', () => {
      if (S.state.ready[S.me]) return;
      if (!S.connected) { toast('연결이 끊어져 있어요. 잠시만 기다려 주세요.'); return; }
      Game.placePieces(S.state, S.me, S.myColors);
      S.sel = null;
      Net.send({ t: 'ready', colors: S.myColors });
      Snd.select();
      maybeStart();
      renderAll();
    });

    $('#btn-sound').addEventListener('click', () => {
      $('#btn-sound').textContent = Snd.toggle() ? '🔊' : '🔇';
    });
    $('#btn-sound').textContent = Snd.on ? '🔊' : '🔇';

    $('#btn-leave').addEventListener('click', () => $('#confirm-overlay').classList.add('show'));
    $('#btn-confirm-no').addEventListener('click', () => $('#confirm-overlay').classList.remove('show'));
    $('#btn-confirm-yes').addEventListener('click', () => { Net.send({ t: 'leave' }); goHome(); });

    $('#btn-rematch').addEventListener('click', () => {
      if (S.myRematch) return;
      S.myRematch = true;
      Net.send({ t: 'rematch' });
      $('#btn-rematch').textContent = '상대 수락 대기 중…';
      checkRematch();
    });
    $('#btn-result-home').addEventListener('click', () => { Net.send({ t: 'leave' }); goHome(); });
    $('#btn-dc-home').addEventListener('click', goHome);
    $('#btn-dc-retry').addEventListener('click', () => {
      $('#dc-actions').classList.add('hidden');
      $('#dc-msg').textContent = '다시 연결하는 중…';
      S.reconnecting = true;
      S.retries = 0;
      if (S.me === 1) scheduleRedial();
    });

    $('#emote-btn').addEventListener('click', ev => {
      ev.stopPropagation();
      const open = $('#emote-pop').classList.toggle('show');
      $('#emote-btn').setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', () => {
      $('#emote-pop').classList.remove('show');
      $('#emote-btn').setAttribute('aria-expanded', 'false');
    });
    $$('#emote-pop button').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      const e = b.dataset.emote;
      if (!S.connected || !ALLOWED_EMOTES.has(e)) return;
      Net.send({ t: 'emote', e });
      showEmote(e, true);
      Snd.emote();
      $('#emote-pop').classList.remove('show');
      $('#emote-btn').setAttribute('aria-expanded', 'false');
    }));

    $('#exit-marker').addEventListener('click', () => {
      if (S.sel === null) return;
      const p = Game.byId(S.state, S.sel);
      if (!p) return;
      if (Game.legalMoves(S.state, p).some(m => m.exit)) doMove(S.sel, { exit: true });
    });

    // 새로고침/탭 닫기는 leave를 보내지 않음 — 우발적 끊김은 재접속 흐름으로 처리

    // 앱이 이미 열린 상태에서 초대 링크(QR)가 다시 들어오면 새로 참여
    window.addEventListener('hashchange', () => {
      const m2 = location.hash.match(/#j=([A-Za-z0-9]+)/);
      if (m2) location.reload();
    });
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    bind();
    // QR 스캔으로 들어온 경우: #j=CODE
    const m = location.hash.match(/#j=([A-Za-z0-9]+)/);
    if (m) {
      const code = Net.normalizeCode(m[1]);
      $('#join-input').value = code;
      showScreen('join');
      startJoin(code);
    } else {
      showScreen('home');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
