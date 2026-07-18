'use strict';
/* ============================================================
 * 굿 고스트 & 배드 고스트 — 게임 규칙 (가이스터) 순수 로직
 * UI / 네트워크와 완전히 분리된 모듈. Node 테스트 가능.
 * 좌표계: 절대 좌표. row 0 = 위(플레이어 1 진영), row 5 = 아래(플레이어 0 진영)
 * ============================================================ */
const Game = (() => {
  const SIZE = 6;
  const GOOD = 'G';
  const BAD = 'B';

  // 각 플레이어의 초기 배치 칸 8개 (절대 좌표)
  const SETUP_CELLS = [
    [[4, 1], [4, 2], [4, 3], [4, 4], [5, 1], [5, 2], [5, 3], [5, 4]], // 플레이어 0 (아래)
    [[1, 1], [1, 2], [1, 3], [1, 4], [0, 1], [0, 2], [0, 3], [0, 4]], // 플레이어 1 (위)
  ];

  // 탈출구: 상대 진영 뒤쪽 모서리 두 칸 (착한 유령만 탈출 가능)
  const EXITS = [
    [[0, 0], [0, 5]], // 플레이어 0의 탈출구 (위쪽 모서리)
    [[5, 0], [5, 5]], // 플레이어 1의 탈출구 (아래쪽 모서리)
  ];

  function newState() {
    return {
      phase: 'setup',        // 'setup' | 'play' | 'over'
      pieces: [],            // {id, owner, color, r, c, alive, escaped?}
      turn: -1,              // 0 | 1
      ready: [false, false],
      winner: -1,
      reason: '',            // 'escape' | 'goodCaptured' | 'badCaptured' | 'forfeit'
    };
  }

  function randomColors() {
    const arr = [GOOD, GOOD, GOOD, GOOD, BAD, BAD, BAD, BAD];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function validColors(colors) {
    return Array.isArray(colors) && colors.length === 8 &&
      colors.filter(c => c === GOOD).length === 4 &&
      colors.filter(c => c === BAD).length === 4;
  }

  // owner의 유령 8개를 배치. colors[i]는 SETUP_CELLS[owner][i] 칸의 색
  function placePieces(state, owner, colors) {
    state.pieces = state.pieces.filter(p => p.owner !== owner);
    SETUP_CELLS[owner].forEach(([r, c], i) => {
      state.pieces.push({ id: owner * 8 + i, owner, color: colors[i], r, c, alive: true });
    });
    state.ready[owner] = true;
  }

  function start(state, first) {
    state.phase = 'play';
    state.turn = first;
  }

  function byId(state, id) { return state.pieces.find(p => p.id === id); }
  function pieceAt(state, r, c) { return state.pieces.find(p => p.alive && p.r === r && p.c === c); }
  function isExit(owner, r, c) { return EXITS[owner].some(([er, ec]) => er === r && ec === c); }

  function legalMoves(state, piece) {
    if (!piece || !piece.alive) return [];
    const out = [];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const r = piece.r + dr, c = piece.c + dc;
      if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) continue;
      const t = pieceAt(state, r, c);
      if (t && t.owner === piece.owner) continue;
      out.push({ r, c, capture: !!t });
    }
    // 착한 유령이 자신의 탈출구 위에 있으면 보드 밖으로 탈출 가능
    if (piece.color === GOOD && isExit(piece.owner, piece.r, piece.c)) out.push({ exit: true });
    return out;
  }

  // 이동 적용. 성공 시 {ok:true, from, captured?, escaped?} 반환. 승패는 state에 기록.
  function applyMove(state, pieceId, mv) {
    if (state.phase !== 'play') return { ok: false };
    const p = byId(state, pieceId);
    if (!p || !p.alive || p.owner !== state.turn) return { ok: false };
    const legal = legalMoves(state, p);
    const chosen = mv && mv.exit
      ? legal.find(m => m.exit)
      : legal.find(m => !m.exit && m.r === mv.r && m.c === mv.c);
    if (!chosen) return { ok: false };

    const result = { ok: true, from: { r: p.r, c: p.c } };

    if (chosen.exit) {
      p.alive = false;
      p.escaped = true;
      state.phase = 'over';
      state.winner = p.owner;
      state.reason = 'escape';
      result.escaped = true;
      return result;
    }

    const target = pieceAt(state, chosen.r, chosen.c);
    if (target) {
      target.alive = false;
      result.captured = { id: target.id, color: target.color, owner: target.owner };
    }
    p.r = chosen.r;
    p.c = chosen.c;

    if (target) {
      const opp = target.owner;
      const deadGood = state.pieces.filter(q => q.owner === opp && !q.alive && !q.escaped && q.color === GOOD).length;
      const deadBad = state.pieces.filter(q => q.owner === opp && !q.alive && !q.escaped && q.color === BAD).length;
      if (deadGood === 4) {          // 상대의 착한 유령 4개를 모두 잡음 → 잡은 사람 승리
        state.phase = 'over'; state.winner = 1 - opp; state.reason = 'goodCaptured';
      } else if (deadBad === 4) {    // 나쁜 유령 4개를 모두 잡게 만듦 → 잡힌 사람 승리
        state.phase = 'over'; state.winner = opp; state.reason = 'badCaptured';
      }
    }

    if (state.phase === 'play') state.turn = 1 - state.turn;
    return result;
  }

  // owner가 잃은(잡힌) 유령 목록 — 탈출한 유령은 제외
  function capturedOf(state, owner) {
    return state.pieces.filter(p => p.owner === owner && !p.alive && !p.escaped);
  }

  return {
    SIZE, GOOD, BAD, SETUP_CELLS, EXITS,
    newState, randomColors, validColors, placePieces, start,
    byId, pieceAt, isExit, legalMoves, applyMove, capturedOf,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Game;
