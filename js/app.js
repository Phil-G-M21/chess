import { Match, readSaved, parseCode } from './net.js';
import { Board } from './board.js';
import { checkOwner } from './owner.js';
import { Chess } from '../vendor/chess.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
let match = null;
let owner = false;
let hints = null;          // the hints module, only fetched for the owner
let engine = null;
let hintMode = localStorage.getItem('chess:hints') || 'moves';   // off | nudge | moves
let hintData = null;       // { fen, moves, verdict }
let hintPick = 0;
let confirmResign = false;
let flash = '';

const board = new Board($('board'), {
  canPick: (sq) => Boolean(match?.myTurn) && match.chess.get(sq)?.color === match.myColor,
  // Dots for where a piece can go are part of the owner's help too.
  targets: (sq) => (owner && match ? match.chess.moves({ square: sq, verbose: true }).map((m) => m.to) : []),
  onMove,
});

function onMove(from, to) {
  const options = match.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!options.length) return false;
  if (!options[0].promotion) return match.play(from + to);
  choosePromotion(from, to);
  return true;
}

function choosePromotion(from, to) {
  const box = $('promo');
  box.replaceChildren(...['q', 'r', 'b', 'n'].map((p) => {
    const b = document.createElement('button');
    b.innerHTML = `<div class="pc pc-${match.myColor}${p}"></div>`;
    b.setAttribute('aria-label', { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[p]);
    b.onclick = () => { box.hidden = true; match.play(from + to + p); };
    return b;
  }));
  box.hidden = false;
  box.firstChild.focus();
}

const position = (chess) =>
  Object.fromEntries(chess.board().flat().filter(Boolean).map((p) => [p.square, p.color + p.type]));

// ---- screens --------------------------------------------------------------

function show(view) {
  app.dataset.view = view;
  for (const id of ['home', 'invite', 'joining', 'play']) $(id).hidden = id !== view;
}

function goHome() {
  match?.stop();
  match = null;
  engine?.cancel();
  hintData = null;
  board.drawArrows([]);
  board.nudge(null);
  board.mark({});
  history.replaceState(null, '', location.pathname);
  document.title = 'Chess';
  const last = localStorage.getItem('chess:last');
  const saved = last && readSaved(last);
  $('resume').hidden = !(saved && !saved.result && (saved.seat || saved.game > 0));
  $('resume').onclick = () => enter(Match.open(last));
  previewSide();
  show('home');
}

function previewSide() {
  board.flip(document.querySelector('[name=side]:checked').value === 'b');
  board.setPosition(position(new Chess()));
}

function enter(next) {
  match?.stop();
  match = next;
  confirmResign = false;
  flash = '';
  $('promo').hidden = true;
  history.replaceState(null, '', `${location.pathname}?join=${match.code}`);
  match.onchange = render;
  match.start();
  render('sync');
}

function render(what) {
  if (!match) return;
  if (what === 'full') {
    show('joining');
    $('joiningTitle').textContent = 'This game is taken';
    $('joiningText').textContent = 'Two people are already playing on this link. Ask for a new one, or start your own.';
    return;
  }
  if (what === 'move' || what === 'sync' || what === 'end') { confirmResign = false; flash = ''; $('promo').hidden = true; }
  if (what === 'declined') flash = 'They want to play on.';
  board.flip(match.myColor === 'b');
  drawBoard();
  if (!match.started) return match.isHost ? renderInvite() : renderJoining();
  renderPlay();
}

function drawBoard() {
  const { chess, data } = match;
  const last = data.moves.at(-1);
  board.setPosition(position(chess));
  board.mark({
    last: last ? [last.slice(0, 2), last.slice(2, 4)] : [],
    check: chess.inCheck() ? chess.findPiece({ type: 'k', color: chess.turn() })[0] : null,
  });
}

function renderInvite() {
  const url = `${location.origin}${location.pathname}?join=${match.code}`;
  $('url').textContent = url;
  $('codeText').textContent = match.code;
  $('whatsapp').href = `https://wa.me/?text=${encodeURIComponent(`Play me at chess. Open this and we start: ${url}`)}`;
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(url); $('copy').textContent = 'Link copied'; }
    catch { $('copy').textContent = 'Hold the link above to copy it'; }
    setTimeout(() => { $('copy').textContent = 'Copy link'; }, 2000);
  };
  $('inviteStatus').textContent = match.peer?.open
    ? 'Waiting for them to open it. Come back to this page after you send it.'
    : 'Setting up the game. Check your internet if this takes long.';
  show('invite');
}

function renderJoining() {
  $('joiningTitle').textContent = 'Joining the game';
  $('joiningText').textContent = match.peer?.open
    ? 'Waiting for the person who sent the link to be on the page. This connects by itself.'
    : 'Connecting. Check your internet if this takes long.';
  show('joining');
}

function resultText({ type, loser }) {
  const won = loser !== match.myColor;
  if (type === 'mate') return won ? 'Checkmate. You won.' : 'Checkmate. You lost.';
  if (type === 'resign') return won ? 'They resigned. You won.' : 'You resigned.';
  return {
    stalemate: 'Stalemate. It is a draw.', repetition: 'Same position three times. Draw.',
    material: 'Not enough pieces left. Draw.', fifty: 'Fifty quiet moves. Draw.', agreed: 'Draw agreed.',
  }[type];
}

function renderPlay() {
  const { chess, data, myColor, myTurn, online } = match;
  const over = data.result;
  const colour = myColor === 'w' ? 'white' : 'black';
  $('meName').textContent = `You (${colour})`;
  $('meStrip').classList.toggle('turn', myTurn);
  $('themStrip').classList.toggle('turn', !myTurn && !over);
  $('themLink').textContent = online ? '' : 'Away';
  renderTaken();

  $('status').textContent = over ? resultText(over)
    : myTurn ? (chess.inCheck() ? 'Check. Your move.' : 'Your move') : 'Their move';
  document.title = over ? 'Game over' : myTurn ? 'Your move' : 'Their move';
  $('note').textContent = flash || (online ? '' : over ? 'They have left the page.'
    : 'They are not on the page right now. The game is saved and picks up when they come back.');
  $('note').hidden = !$('note').textContent;

  const san = chess.history();
  $('moves').innerHTML = '';
  for (let i = 0; i < san.length; i += 2) {
    const li = document.createElement('li');
    li.textContent = `${i / 2 + 1}. ${san[i]} ${san[i + 1] || ''}`;
    $('moves').append(li);
  }
  $('moves').scrollLeft = $('moves').scrollWidth;
  $('moves').scrollTop = $('moves').scrollHeight;

  renderOffer();
  renderActions();
  show('play');
  if (owner) updateHints();
}

function renderTaken() {
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const worth = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const count = { w: {}, b: {} };
  const points = { w: 0, b: 0 };
  for (const p of match.chess.board().flat()) {
    if (!p || p.type === 'k') continue;
    count[p.color][p.type] = (count[p.color][p.type] || 0) + 1;
    points[p.color] += worth[p.type];
  }
  const me = match.myColor;
  const them = me === 'w' ? 'b' : 'w';
  for (const [id, side, foe] of [['meTaken', me, them], ['themTaken', them, me]]) {
    const icons = Object.keys(start).map((t) => `<i class="pc-${foe}${t}"></i>`.repeat(Math.max(0, start[t] - (count[foe][t] || 0)))).join('');
    const lead = points[side] - points[foe];
    $(id).innerHTML = icons + (lead > 0 ? `<b>+${lead}</b>` : '');
  }
}

const button = (label, onclick, cls = 'btn') => {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = label;
  b.onclick = onclick;
  return b;
};

function renderOffer() {
  const box = $('offer');
  const p = document.createElement('p');
  const two = document.createElement('div');
  two.className = 'two';
  box.hidden = false;
  if (confirmResign && !match.data.result) {
    p.textContent = 'Give up this game?';
    two.append(button('Resign', () => match.resign()), button('Keep playing', () => { confirmResign = false; render(); }, 'btn main'));
  } else if (match.offered.draw && !match.data.result) {
    p.textContent = 'They offer a draw.';
    two.append(button('Accept draw', () => match.offerDraw(), 'btn main'), button('Play on', () => match.declineDraw()));
  } else { box.hidden = true; return; }
  box.replaceChildren(p, two);
}

function renderActions() {
  const box = $('actions');
  if (match.data.result) {
    const label = match.asked.rematch ? 'Waiting for them' : match.offered.rematch ? 'They want a rematch. Play' : 'Rematch';
    const again = button(label, () => match.rematch(), 'btn main');
    again.disabled = match.asked.rematch;
    box.replaceChildren(again, button('Leave', goHome));
    return;
  }
  const draw = button(match.asked.draw ? 'Draw offered' : 'Offer draw', () => match.offerDraw());
  draw.disabled = match.asked.draw || !match.online;
  box.replaceChildren(draw, button('Resign', () => { confirmResign = true; render(); }));
}

// ---- hints (owner only) ---------------------------------------------------

function updateHints() {
  const box = $('hints');
  box.hidden = Boolean(match.data.result);
  const fen = match.chess.fen();
  const wanted = match.myTurn && hintMode !== 'off';
  if (!wanted) { engine.cancel(); hintData = null; }
  else if (hintData?.fen !== fen) {
    hintData = { fen, moves: null };
    hintPick = 0;
    engine.think(fen, (lines) => {
      if (!match || hintData?.fen !== fen || !lines.length) return;
      hintData.moves = hints.explain(fen, lines);
      hintData.verdict = hints.verdict(lines[0]);
      drawHints();
    });
  }
  drawHints();
}

function drawHints() {
  const box = $('hints');
  const modes = document.createElement('div');
  modes.className = 'modes';
  for (const [id, label] of [['moves', 'Best moves'], ['nudge', 'Small nudge'], ['off', 'Hints off']]) {
    const b = button(label, () => { hintMode = id; localStorage.setItem('chess:hints', id); updateHints(); }, '');
    b.setAttribute('aria-pressed', String(hintMode === id));
    modes.append(b);
  }
  box.replaceChildren(modes);
  const moves = hintData?.moves;
  const say = document.createElement('p');
  say.className = 'say';
  board.nudge(null);
  board.drawArrows([]);
  if (hintMode === 'off') return;
  box.append(say);
  if (!hintData) { say.textContent = 'Hints come back on your move.'; return; }
  if (!moves) { say.textContent = 'Looking for the best move.'; return; }
  if (hintMode === 'nudge') {
    say.textContent = `${hintData.verdict} Look at the ${moves[0].piece} on ${moves[0].from}.`;
    board.nudge(moves[0].from);
    return;
  }
  say.textContent = hintData.verdict;
  board.drawArrows(moves.map((m, i) => ({ ...m, main: i === hintPick })).sort((a, b) => a.main - b.main));
  moves.forEach((m, i) => {
    const row = document.createElement('div');
    row.className = `hint${i === hintPick ? ' on' : ''}`;
    const info = button('', () => { hintPick = i; drawHints(); }, 'show');
    const title = document.createElement('b');
    title.textContent = m.title;
    const why = document.createElement('span');
    why.textContent = m.why + (m.reply && i === hintPick ? ` They will likely answer ${m.reply}.` : '');
    info.append(title, why);
    row.append(info, button('Play', () => match.play(m.uci), 'go'));
    row.lastChild.setAttribute('aria-label', `Play ${m.title}`);
    box.append(row);
  });
}

// Says on the home screen whether this browser is unlocked. Each browser keeps its own.
function ownerNote(text) {
  let note = $('ownerNote');
  if (!note) {
    note = document.createElement('p');
    note.id = 'ownerNote';
    note.className = 'quiet';
    note.setAttribute('role', 'status');
    $('create').before(note);
  }
  note.textContent = text;
  note.hidden = !text;
}

async function unlock() {
  const tried = location.hash.startsWith('#key=');
  try { owner = await checkOwner(); } catch { owner = false; }
  ownerNote(owner ? 'Hints are on in this browser.'
    : tried ? 'That private link did not work. Copy the whole link and open it again.' : '');
  if (!owner || engine) return;
  hints = await import('./hints.js');
  engine = new hints.Engine();
  if (match) render();
}

// ---- start ----------------------------------------------------------------

document.querySelectorAll('[name=side]').forEach((r) => r.addEventListener('change', previewSide));
$('create').onclick = () => enter(Match.create(document.querySelector('[name=side]:checked').value));
$('cancel').onclick = $('joiningBack').onclick = goHome;
$('joinForm').onsubmit = async (e) => {
  e.preventDefault();
  // The owner can paste the private link here instead of opening it.
  const key = $('joinCode').value.trim().match(/#key=([\w-]+)$/);
  if (key) {
    $('joinCode').value = '';
    history.replaceState(null, '', `${location.pathname}#key=${key[1]}`);
    await unlock();
    return;
  }
  const code = parseCode($('joinCode').value);
  if (code) enter(Match.open(code)); else $('joinCode').focus();
};
window.addEventListener('hashchange', unlock);

await unlock();
const code = parseCode(new URLSearchParams(location.search).get('join') || '');
if (code) enter(Match.open(code)); else goHome();
