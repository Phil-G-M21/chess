// The match between two phones. PeerJS connects them directly, this file keeps
// the game in step when either side refreshes, locks the phone or loses signal.
import { Chess } from '../vendor/chess.js';

const PREFIX = 'pgm-chess-';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const slot = (code) => `chess:game:${code}`;

const randomText = (n) =>
  [...crypto.getRandomValues(new Uint8Array(n))].map((b) => LETTERS[b % LETTERS.length]).join('');

export function readSaved(code) {
  try { return JSON.parse(localStorage.getItem(slot(code))); } catch { return null; }
}

export function parseCode(text) {
  const link = text.match(/join=([A-Za-z0-9]+)/);
  return (link ? link[1] : text).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function replay(moves) {
  const chess = new Chess();
  for (const m of moves) {
    chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || undefined });
  }
  return chess;
}

export class Match {
  static create(color) {
    const hostColor = color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
    return new Match({
      role: 'host', code: randomText(6), token: randomText(16), seat: null,
      game: 1, hostColor, moves: [], result: null,
    });
  }

  static open(code) {
    const saved = readSaved(code);
    return new Match(saved || {
      role: 'guest', code, token: randomText(16), seat: null,
      game: 0, hostColor: 'w', moves: [], result: null,
    });
  }

  constructor(data) {
    this.data = data;
    try { this.chess = replay(data.moves); } catch { data.moves = []; this.chess = new Chess(); }
    this.online = false;
    this.full = false;
    this.asked = { draw: false, rematch: false };
    this.offered = { draw: false, rematch: false };
    this.lastSeen = 0;
    this.connectingSince = 0;
    this.retryAt = 0;
    this.onchange = () => {};
  }

  get code() { return this.data.code; }
  get isHost() { return this.data.role === 'host'; }
  get started() { return this.isHost ? Boolean(this.data.seat) : this.data.game > 0; }
  get myColor() {
    const h = this.data.hostColor;
    return this.isHost ? h : h === 'w' ? 'b' : 'w';
  }
  get myTurn() { return this.started && !this.data.result && this.chess.turn() === this.myColor; }

  start() {
    this.save();
    this.timer = setInterval(() => this.tick(), 2000);
    this.wake = () => {
      if (document.visibilityState !== 'visible') return;
      this.retryAt = 0;
      // A phone that slept can hold a dead socket without noticing, so begin again.
      if (!this.online || Date.now() - this.lastSeen > 12000) this.dropPeer();
      this.tick();
    };
    document.addEventListener('visibilitychange', this.wake);
    window.addEventListener('online', this.wake);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.wake);
    window.removeEventListener('online', this.wake);
    this.dropPeer();
  }

  save() {
    try {
      localStorage.setItem(slot(this.code), JSON.stringify(this.data));
      localStorage.setItem('chess:last', this.code);
    } catch { /* private browsing: the game still works, it just cannot be resumed */ }
  }

  changed(what) { this.save(); this.onchange(what); }

  // ---- connection -------------------------------------------------------

  dropPeer() {
    const { peer, conn } = this;
    this.peer = this.conn = null;
    this.connectingSince = 0;
    try { conn?.close(); } catch { /* already gone */ }
    try { peer?.destroy(); } catch { /* already gone */ }
    this.setOnline(false);
  }

  setOnline(value) {
    if (this.online === value) return;
    this.online = value;
    this.onchange('online');
  }

  tick() {
    if (this.full) return;
    const now = Date.now();
    if (this.conn && this.online && now - this.lastSeen > 15000) {
      try { this.conn.close(); } catch { /* already gone */ }
      this.conn = null;
      this.setOnline(false);
    }
    if (this.conn?.open) this.send({ t: 'ping' });
    if (now < this.retryAt) return;
    if (!this.peer || this.peer.destroyed) return this.openPeer();
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch { this.dropPeer(); } return; }
    if (!this.isHost && this.peer.open && !this.online) {
      if (this.connectingSince && now - this.connectingSince < 12000) return;
      this.dial();
    }
  }

  openPeer() {
    const id = this.isHost ? PREFIX + this.code : undefined;
    // The same token lets the host take its own address back after a refresh.
    const options = { ...(window.CHESS_PEER_OPTIONS || {}), ...(this.isHost ? { token: this.data.token } : {}) };
    const peer = id ? new window.Peer(id, options) : new window.Peer(options);
    this.peer = peer;
    peer.on('open', () => { if (peer === this.peer) { this.onchange('online'); this.tick(); } });
    peer.on('connection', (conn) => { if (peer === this.peer) this.wire(conn); });
    peer.on('error', (err) => {
      if (peer !== this.peer) return;
      if (err.type === 'peer-unavailable') {   // the host is not on the page right now
        this.connectingSince = 0;
        this.retryAt = Date.now() + 2500;
        return;
      }
      if (!this.online) { this.dropPeer(); this.retryAt = Date.now() + 3000; }
    });
  }

  dial() {
    this.connectingSince = Date.now();
    this.wire(this.peer.connect(PREFIX + this.code, { reliable: true }));
  }

  wire(conn) {
    if (!this.isHost) this.conn = conn;
    conn.on('open', () => {
      if (!this.isHost) conn.send({ t: 'hi', token: this.data.token, state: this.snapshot() });
    });
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (this.isHost && msg.t === 'hi') return this.seatGuest(conn, msg);
      if (conn !== this.conn) return;
      this.lastSeen = Date.now();
      this.receive(msg);
    });
    const lost = () => {
      if (conn !== this.conn) return;
      this.conn = null;
      this.connectingSince = 0;
      this.setOnline(false);
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  seatGuest(conn, msg) {
    const { data } = this;
    if (data.seat && data.seat !== msg.token) {
      conn.send({ t: 'full' });
      setTimeout(() => conn.close(), 1000);
      return;
    }
    const old = this.conn;
    this.conn = conn;
    if (old && old !== conn) try { old.close(); } catch { /* already gone */ }
    data.seat = msg.token;
    this.lastSeen = Date.now();
    this.merge(msg.state);
    this.online = true;
    this.send({ t: 'welcome', state: this.snapshot() });
    this.changed('sync');
  }

  send(msg) { if (this.conn?.open) this.conn.send(msg); }

  snapshot() {
    const { game, hostColor, moves, result } = this.data;
    return { game, hostColor, moves: [...moves], result };
  }

  // Moves made while the other side was away arrive here as a longer list.
  merge(theirs) {
    const mine = this.data;
    if (!theirs || !Array.isArray(theirs.moves)) return;
    if (!this.isHost && theirs.game !== mine.game) {
      Object.assign(mine, { game: theirs.game, hostColor: theirs.hostColor, moves: [], result: null });
      this.asked = { draw: false, rematch: false };
      this.offered = { draw: false, rematch: false };
    }
    if (theirs.game !== mine.game) return;
    if (theirs.moves.length > mine.moves.length && mine.moves.every((m, i) => m === theirs.moves[i])) {
      try { this.chess = replay(theirs.moves); mine.moves = [...theirs.moves]; } catch { /* keep ours */ }
    } else {
      this.chess = replay(mine.moves);
    }
    mine.result = mine.result || theirs.result || null;
    this.checkEnd();
  }

  receive(msg) {
    const { data } = this;
    const other = this.myColor === 'w' ? 'b' : 'w';
    switch (msg.t) {
      case 'welcome':
        this.merge(msg.state);
        this.online = true;
        this.changed('sync');
        break;
      case 'full':
        this.full = true;
        this.dropPeer();
        try { localStorage.removeItem(slot(this.code)); localStorage.removeItem('chess:last'); } catch { /* fine */ }
        this.onchange('full');
        break;
      case 'move':
        if (msg.game !== data.game || msg.ply !== data.moves.length || data.result || this.chess.turn() !== other) {
          if (msg.game === data.game && msg.ply < data.moves.length) return;
          this.send({ t: 'resync', state: this.snapshot() });
          return;
        }
        try { this.push(msg.uci); } catch { return; }
        this.changed('move');
        break;
      case 'resync':
        this.merge(msg.state);
        this.send({ t: 'state', state: this.snapshot() });
        this.changed('sync');
        break;
      case 'state':
        this.merge(msg.state);
        this.changed('sync');
        break;
      case 'resign':
        if (msg.game !== data.game || data.result) return;
        data.result = { type: 'resign', loser: other };
        this.changed('end');
        break;
      case 'draw':
        if (msg.game !== data.game || data.result) return;
        if (this.asked.draw) this.endAsDraw();
        else { this.offered.draw = true; this.onchange('offer'); }
        break;
      case 'nodraw':
        this.asked.draw = false;
        this.onchange('declined');
        break;
      case 'drawn':
        if (msg.game !== data.game || data.result || !this.asked.draw) return;
        data.result = { type: 'agreed' };
        this.changed('end');
        break;
      case 'rematch':
        if (msg.game !== data.game || !data.result) return;
        this.offered.rematch = true;
        if (this.isHost && this.asked.rematch) this.newGame();
        else this.onchange('offer');
        break;
      default:
    }
  }

  // ---- playing ----------------------------------------------------------

  push(uci) {
    this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    this.data.moves.push(uci);
    this.asked.draw = this.offered.draw = false;
    this.checkEnd();
  }

  checkEnd() {
    const { chess, data } = this;
    if (data.result) return;
    if (chess.isCheckmate()) data.result = { type: 'mate', loser: chess.turn() };
    else if (chess.isStalemate()) data.result = { type: 'stalemate' };
    else if (chess.isThreefoldRepetition()) data.result = { type: 'repetition' };
    else if (chess.isInsufficientMaterial()) data.result = { type: 'material' };
    else if (chess.isDraw()) data.result = { type: 'fifty' };
  }

  play(uci) {
    if (!this.myTurn) return false;
    const ply = this.data.moves.length;
    try { this.push(uci); } catch { return false; }
    this.send({ t: 'move', game: this.data.game, ply, uci });
    this.changed('move');
    return true;
  }

  resign() {
    if (this.data.result || !this.started) return;
    this.data.result = { type: 'resign', loser: this.myColor };
    this.send({ t: 'resign', game: this.data.game });
    this.changed('end');
  }

  offerDraw() {
    if (this.data.result) return;
    if (this.offered.draw) return this.endAsDraw();
    this.asked.draw = true;
    this.send({ t: 'draw', game: this.data.game });
    this.onchange('offer');
  }

  endAsDraw() {
    this.data.result = { type: 'agreed' };
    this.send({ t: 'drawn', game: this.data.game });
    this.changed('end');
  }

  declineDraw() {
    this.offered.draw = false;
    this.send({ t: 'nodraw' });
    this.onchange('offer');
  }

  rematch() {
    if (!this.data.result) return;
    this.asked.rematch = true;
    this.send({ t: 'rematch', game: this.data.game });
    if (this.isHost && this.offered.rematch) this.newGame();
    else this.onchange('offer');
  }

  newGame() {   // host only, colours swap each time
    const { data } = this;
    Object.assign(data, { game: data.game + 1, hostColor: data.hostColor === 'w' ? 'b' : 'w', moves: [], result: null });
    this.chess = new Chess();
    this.asked = { draw: false, rematch: false };
    this.offered = { draw: false, rematch: false };
    this.send({ t: 'state', state: this.snapshot() });
    this.changed('sync');
  }
}
