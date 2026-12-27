// Loaded only on the owner's device. Runs Stockfish in the background and turns
// its answer into plain words.
import { Chess } from '../vendor/chess.js';

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export class Engine {
  constructor() {
    this.worker = new Worker(new URL('../vendor/stockfish.wasm.js', import.meta.url));
    this.worker.onmessage = (e) => this.read(String(e.data));
    this.worker.postMessage('uci');
    this.worker.postMessage('setoption name MultiPV value 3');
    this.busy = false;
    this.next = null;
  }

  // Ask for the three best moves. A newer question replaces an older one.
  think(fen, done) {
    this.next = { fen, done };
    if (this.busy) this.worker.postMessage('stop');
    else this.begin();
  }

  cancel() {
    this.next = null;
    this.job = null;
    if (this.busy) this.worker.postMessage('stop');
  }

  begin() {
    this.job = this.next;
    this.next = null;
    this.lines = [];
    this.busy = true;
    this.worker.postMessage(`position fen ${this.job.fen}`);
    this.worker.postMessage('go movetime 1200');
  }

  read(line) {
    const m = line.match(/^info .*multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).*? pv (.+)$/);
    if (m) this.lines[m[1] - 1] = { mate: m[2] === 'mate' ? Number(m[3]) : null, cp: Number(m[3]), pv: m[4].trim().split(' ') };
    if (!line.startsWith('bestmove')) return;
    this.busy = false;
    const { job, lines } = this;
    this.job = null;
    if (this.next) this.begin();
    else if (job) job.done(lines.filter(Boolean));
  }
}

const step = (chess, uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });

function reason(fen, line) {
  const before = new Chess(fen);
  const me = before.turn();
  const them = me === 'w' ? 'b' : 'w';
  const from = line.pv[0].slice(0, 2);
  const wasHit = before.attackers(from, them);
  const wasGuarded = before.attackers(from, me).length > 0;
  const after = new Chess(fen);
  const mv = step(after, line.pv[0]);
  if (after.isCheckmate()) return 'Checkmate.';
  const why = [];
  if (mv.promotion) why.push(`turns the pawn into a ${NAMES[mv.promotion]}`);
  if (mv.san.startsWith('O-O')) why.push('castles, so your king is safer');
  const canRetake = after.moves({ verbose: true }).some((r) => r.to === mv.to);
  if (mv.captured) why.push(`takes the ${NAMES[mv.captured]}${canRetake ? '' : ' for free'}`);
  if (after.inCheck()) why.push('gives check');
  if (!mv.captured && mv.piece !== 'k' && wasHit.length
      && (!wasGuarded || wasHit.some((s) => VALUE[before.get(s).type] < VALUE[mv.piece]))) {
    why.push(`gets your ${NAMES[mv.piece]} out of danger`);
  }
  const hits = after.board().flat()
    .filter((p) => p && p.color === them && p.type !== 'k' && after.attackers(p.square, me).includes(mv.to))
    .filter((p) => VALUE[p.type] > VALUE[after.get(mv.to).type] || !after.attackers(p.square, them).length)
    .sort((a, b) => VALUE[b.type] - VALUE[a.type]);
  if (hits.length > 1) why.push(`attacks the ${NAMES[hits[0].type]} and the ${NAMES[hits[1].type]} at once`);
  else if (hits.length) why.push(`attacks the ${NAMES[hits[0].type]} on ${hits[0].square}`);
  if (!why.length) {
    const home = me === 'w' ? '1' : '8';
    if ((mv.piece === 'n' || mv.piece === 'b') && from[1] === home) why.push(`brings your ${NAMES[mv.piece]} into the game`);
    else if (mv.piece === 'p' && 'cdef'.includes(mv.to[0]) && '45'.includes(mv.to[1])) why.push('takes space in the centre');
    else if (mv.piece === 'p') why.push('a useful pawn step');
    else why.push(`puts your ${NAMES[mv.piece]} on a better square`);
  }
  const text = why.slice(0, 2).join(' and ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

export function explain(fen, lines) {
  return lines.map((line) => {
    const chess = new Chess(fen);
    const mv = step(chess, line.pv[0]);
    let reply = null;
    if (line.pv[1]) { const r = step(chess, line.pv[1]); reply = r.san.startsWith('O-O') ? 'by castling' : 'with ' + `${NAMES[r.piece]} ${r.captured ? 'takes on' : 'to'} ${r.to}`; }
    return {
      uci: line.pv[0], from: mv.from, to: mv.to, piece: NAMES[mv.piece],
      title: mv.san.startsWith('O-O') ? (mv.san.startsWith('O-O-O') ? 'Castle long' : 'Castle short')
        : `${NAMES[mv.piece][0].toUpperCase()}${NAMES[mv.piece].slice(1)} ${mv.from} to ${mv.to}`,
      why: reason(fen, line), reply,
    };
  });
}

export function verdict({ cp, mate }) {
  if (mate !== null) return mate > 0 ? `You have mate in ${mate}.` : `They have mate in ${Math.abs(mate)}. Best defence below.`;
  const size = Math.abs(cp);
  if (size < 45) return 'The game is even.';
  const who = cp > 0 ? 'You are' : 'They are';
  if (size < 130) return `${who} slightly better.`;
  if (size < 350) return `${who} clearly better.`;
  return `${who} winning.`;
}
