// The link between two players of an online match. One player hosts a room and the other joins
// it with the room code; messages then travel straight between the two browsers over WebRTC
// (the PeerJS library and its free public server introduce the two to each other).
//
//   const net = new Net(); await net.open(code, true);   // host
//   net.on('cmd', (m) => …); net.send({ t: 'cmd', … });
// Messages are plain objects with a type `t`. hello, ping and pong are handled here; everything
// else is handed to whoever listens for that type. While the link is down, messages wait in an
// outbox and are sent when it comes back.
import { PROTOCOL } from '../config.js';

const PEER_SRC = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'hexmarch-v1-';
let loading = null;

function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PEER_SRC; s.async = true;
      s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS did not load')));
      s.onerror = () => { loading = null; reject(new Error('Could not load the connection library. Check your internet connection.')); };
      document.head.append(s);
    });
  }
  return loading;
}

export const makeCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)]; return c; };

export class Net {
  constructor() {
    this.handlers = {}; this.outbox = []; this.status = 'connecting';
    this.host = false; this.code = ''; this.conn = null; this.peer = null; this.closed = false;
    this.lastHeard = 0; this.hello = null;
  }
  on(type, fn) { (this.handlers[type] ||= []).push(fn); return this; }
  off(type) { delete this.handlers[type]; }
  emit(type, data) { for (const fn of this.handlers[type] || []) { try { fn(data); } catch (err) { console.warn('net handler', type, err); } } }
  setStatus(s, error) { if (this.status === s && !error) return; this.status = s; this.error = error || null; this.emit('status', s); }

  /** Options for a test server: ?peer=host:port in the address uses a local PeerJS server. */
  options() {
    const m = /[?&]peer=([^&:]+):(\d+)/.exec(location.search);
    return m ? { host: m[1], port: Number(m[2]), path: '/', secure: false, debug: 1 } : { debug: 1 };
  }

  /**
   * Open a room (host) or join one.
   * @param hello what to tell the other side on every (re)connection, e.g. {name, loadout}
   */
  async open(code, host, hello) {
    this.code = code; this.host = host; this.hello = hello;
    const Peer = await loadPeerJs();
    if (this.closed) return;
    this.peer = host ? new Peer(PREFIX + code, this.options()) : new Peer(this.options());
    this.peer.on('open', () => { if (host) this.setStatus('open'); else { this.lastDial = Date.now(); this.dial(); } });
    this.peer.on('connection', (conn) => { if (this.host) this.adopt(conn); });
    this.peer.on('disconnected', () => { if (!this.closed) setTimeout(() => { try { this.peer?.reconnect(); } catch { /* next timer tries again */ } }, 1500); });
    this.peer.on('error', (err) => {
      const type = err?.type || '';
      if (type === 'unavailable-id') this.setStatus('error', 'That room code is in use. Create a new room.');
      else if (type === 'peer-unavailable') { if (!this.everConnected) this.setStatus('error', 'No room with that code is open right now. Ask your friend to open the room first.'); } else if (type === 'browser-incompatible') this.setStatus('error', 'This browser cannot make direct connections.');
      else if (!this.everConnected && (type === 'network' || type === 'server-error' || type === 'socket-error')) this.setStatus('error', 'Could not reach the matchmaking server. Check your connection and try again.');
    });
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 3000);
    document.addEventListener('visibilitychange', this.wake = () => { if (!document.hidden) this.tick(true); });
  }

  dial() {
    if (this.closed || this.host || !this.peer || this.peer.destroyed) return;
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch { /* ignore */ } return; }
    try { this.adopt(this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' })); } catch (err) { console.warn('dial', err); }
  }

  adopt(conn) {
    const old = this.conn;
    this.conn = conn;
    if (old && old !== conn) { try { old.close(); } catch { /* gone already */ } }
    conn.on('open', () => {
      if (this.conn !== conn) return;
      this.everConnected = true; this.lastHeard = Date.now();
      this.raw({ t: 'hello', v: PROTOCOL, ...(typeof this.hello === 'function' ? this.hello() : this.hello || {}) });
      const queued = this.outbox.splice(0);
      for (const m of queued) this.raw(m);
      this.setStatus('open');
      this.emit('link', true);
    });
    conn.on('data', (m) => {
      if (this.conn !== conn || !m || typeof m !== 'object') return;
      this.lastHeard = Date.now();
      if (this.status === 'lost') this.setStatus('open');
      if (m.t === 'ping') { this.raw({ t: 'pong' }); this.emit('ping', m); return; }
      if (m.t === 'pong') return;
      if (m.t === 'hello' && m.v !== PROTOCOL) { this.setStatus('error', 'You and your friend have different versions of the game. Both of you: close and reopen it.'); return; }
      this.emit(m.t, m);
    });
    const drop = () => { if (this.conn === conn && !this.closed) { this.setStatus(this.everConnected ? 'lost' : this.status); this.emit('link', false); } };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  raw(m) { try { this.conn.send(m); return true; } catch { return false; } }
  /** Send a message, or keep it until the link is back. */
  send(m) {
    if (this.conn && this.conn.open && this.status === 'open') { if (this.raw(m)) return; }
    if (m.t === 'cmd' || m.t === 'sync' || m.t === 'start') { this.outbox.push(m); if (this.outbox.length > 400) this.outbox.shift(); }
  }

  tick(now = false) {
    if (this.closed) return;
    const open = this.conn && this.conn.open;
    if (open) {
      // every ping carries where this side's match stands, so the two can notice a lost message
      this.raw({ t: 'ping', ...(this.pingInfo ? this.pingInfo() : {}) });
      if (Date.now() - this.lastHeard > 11000) { this.setStatus('lost'); this.emit('link', false); if (!this.host) { this.lastDial = Date.now(); this.dial(); } }
    } else if (this.everConnected || !this.host) {
      if (this.everConnected) this.setStatus('lost');
      // one attempt at a time: a connection can take several seconds to open
      if (!this.host && (now && Date.now() - (this.lastDial || 0) > 2500 || Date.now() - (this.lastDial || 0) > 9000)) { this.lastDial = Date.now(); this.dial(); }
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.wake);
    try { this.raw({ t: 'bye' }); } catch { /* ignore */ }
    setTimeout(() => { try { this.conn?.close(); } catch { /* ignore */ } try { this.peer?.destroy(); } catch { /* ignore */ } }, 150);
    this.handlers = {};
  }
}
