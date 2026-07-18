'use strict';
/* ============================================================
 * PeerJS 기반 1:1 P2P 연결 래퍼
 * 호스트: 방 코드로 Peer ID를 만들어 대기
 * 게스트: 코드로 접속 (QR 스캔 시 URL 해시로 자동 입력)
 * ============================================================ */
const Net = (() => {
  const PREFIX = 'ggbg-v1-';
  // 헷갈리는 글자(O/0, I/1/L)를 뺀 알파벳
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  let peer = null;
  let conn = null;
  let handlers = {};
  let intentionalClose = false;

  function makeCode(len = 6) {
    const a = new Uint32Array(len);
    crypto.getRandomValues(a);
    let s = '';
    for (let i = 0; i < len; i++) s += ALPHABET[a[i] % ALPHABET.length];
    return s;
  }

  function normalizeCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      .replace(/O/g, '0').replace(/[IL]/g, '1');
  }

  function idFor(code) { return PREFIX + code.toLowerCase(); }

  function on(map) { handlers = Object.assign({}, handlers, map); }
  function emit(name, ...args) { if (handlers[name]) { try { handlers[name](...args); } catch (e) { console.error(e); } } }

  function destroy() {
    intentionalClose = true;
    try { if (conn) conn.close(); } catch (e) { /* noop */ }
    try { if (peer) peer.destroy(); } catch (e) { /* noop */ }
    peer = null; conn = null;
  }

  function bindConn(c) {
    conn = c;
    c.on('open', () => emit('joined'));
    c.on('data', d => {
      let msg = d;
      if (typeof d === 'string') { try { msg = JSON.parse(d); } catch (e) { return; } }
      if (msg && typeof msg === 'object') emit('data', msg);
    });
    c.on('close', () => { if (!intentionalClose) emit('closed'); });
    c.on('error', e => emit('connError', e));
  }

  function newPeer(id) {
    intentionalClose = false;
    peer = id ? new Peer(id, { debug: 1 }) : new Peer({ debug: 1 });
    peer.on('error', e => emit('error', e));
    peer.on('disconnected', () => {
      // 신호 서버와 끊겨도 자동 재접속 (기존 데이터 연결은 유지됨)
      if (!intentionalClose && peer && !peer.destroyed) {
        try { peer.reconnect(); } catch (e) { /* noop */ }
      }
    });
    return peer;
  }

  function host(code) {
    newPeer(idFor(code));
    peer.on('open', () => emit('open', code));
    peer.on('connection', c => {
      // 이미 연결된 상대가 있는데 새 연결이 오면 재접속으로 간주하고 교체
      if (conn && conn.open && conn !== c) { try { conn.close(); } catch (e) { /* noop */ } }
      bindConn(c);
    });
  }

  function join(code) {
    newPeer(null);
    peer.on('open', () => dial(code));
  }

  function dial(code) {
    if (!peer || peer.destroyed) return false;
    const c = peer.connect(idFor(code), { reliable: true, serialization: 'json' });
    if (!c) return false;
    bindConn(c);
    return true;
  }

  function send(obj) {
    if (conn && conn.open) { conn.send(obj); return true; }
    return false;
  }

  function isOpen() { return !!(conn && conn.open); }

  return { makeCode, normalizeCode, host, join, dial, send, on, destroy, isOpen };
})();
