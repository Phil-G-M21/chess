// The board: tap a piece then a square, or drag it. Knows nothing about rules.
const FILES = 'abcdefgh';
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export class Board {
  constructor(root, { onMove, canPick, targets }) {
    Object.assign(this, { root, onMove, canPick, targets });
    this.flipped = false;
    this.pieces = new Map();
    this.selected = null;
    root.innerHTML = '<div class="squares"></div><svg class="arrows" viewBox="0 0 8 8" aria-hidden="true"></svg><div class="pieces" aria-hidden="true"></div>';
    [this.squaresEl, this.arrowsEl, this.piecesEl] = root.children;
    this.buildSquares();
    this.squaresEl.addEventListener('click', (e) => this.tap(e));
    this.squaresEl.addEventListener('pointerdown', (e) => this.grab(e));
  }

  buildSquares() {
    this.squares = {};
    this.squaresEl.innerHTML = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const name = this.at(col, row);
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `sq ${(col + row) % 2 ? 'dark' : 'light'}`;
        el.dataset.sq = name;
        if (row === 7) el.dataset.file = name[0];
        if (col === 0) el.dataset.rank = name[1];
        this.squares[name] = el;
        this.squaresEl.append(el);
      }
    }
  }

  at(col, row) {
    return this.flipped ? FILES[7 - col] + (row + 1) : FILES[col] + (8 - row);
  }

  xy(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return this.flipped ? [7 - f, r] : [f, 7 - r];
  }

  place(el, sq) {
    const [x, y] = this.xy(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  flip(flipped) {
    if (flipped === this.flipped) return;
    this.flipped = flipped;
    this.buildSquares();
    this.piecesEl.classList.add('still');
    for (const [sq, p] of this.pieces) this.place(p.el, sq);
    requestAnimationFrame(() => requestAnimationFrame(() => this.piecesEl.classList.remove('still')));
  }

  // position: { e4: 'wp', ... }. Pieces that moved slide, taken ones disappear.
  setPosition(position) {
    const gone = [];
    for (const [sq, p] of this.pieces) if (position[sq] !== p.kind) { gone.push([sq, p]); this.pieces.delete(sq); }
    for (const [sq, kind] of Object.entries(position)) {
      if (this.pieces.has(sq)) continue;
      const i = gone.findIndex(([, p]) => p.kind === kind);
      let p;
      if (i >= 0) [[, p]] = gone.splice(i, 1);
      else {
        p = { kind, el: document.createElement('div') };
        p.el.className = `pc pc-${kind}`;
        this.piecesEl.append(p.el);
      }
      this.place(p.el, sq);
      this.pieces.set(sq, p);
    }
    for (const [, p] of gone) p.el.remove();
    for (const [sq, el] of Object.entries(this.squares)) {
      const kind = position[sq];
      el.setAttribute('aria-label', kind ? `${sq}, ${kind[0] === 'w' ? 'white' : 'black'} ${NAMES[kind[1]]}` : sq);
      el.classList.toggle('mine', Boolean(kind) && this.canPick(sq));
    }
    if (this.selected && !this.canPick(this.selected)) this.select(null);
  }

  mark({ last = [], check = null }) {
    for (const [sq, el] of Object.entries(this.squares)) {
      el.classList.toggle('last', last.includes(sq));
      el.classList.toggle('check', sq === check);
    }
  }

  nudge(sq) {
    for (const [name, el] of Object.entries(this.squares)) el.classList.toggle('nudge', name === sq);
  }

  // arrows: [{ from, to, main }]
  drawArrows(arrows) {
    this.arrowsEl.innerHTML = arrows.map(({ from, to, main }) => {
      const [x1, y1] = this.xy(from).map((v) => v + 0.5);
      const [x2, y2] = this.xy(to).map((v) => v + 0.5);
      const len = Math.hypot(x2 - x1, y2 - y1);
      const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
      const w = main ? 0.085 : 0.05;
      const head = main ? 0.36 : 0.26;
      const [bx, by] = [x2 - ux * head, y2 - uy * head];
      const pts = [
        [x1 - uy * w, y1 + ux * w], [bx - uy * w, by + ux * w], [bx - uy * w * 2.6, by + ux * w * 2.6],
        [x2, y2], [bx + uy * w * 2.6, by - ux * w * 2.6], [bx + uy * w, by - ux * w], [x1 + uy * w, y1 - ux * w],
      ];
      return `<polygon class="${main ? 'main' : 'alt'}" points="${pts.map((p) => p.map((n) => n.toFixed(3)).join()).join(' ')}"/>`;
    }).join('');
  }

  select(sq) {
    this.selected = sq;
    const dots = sq ? this.targets(sq) : [];
    for (const [name, el] of Object.entries(this.squares)) {
      el.classList.toggle('selected', name === sq);
      el.classList.toggle('dot', dots.includes(name));
    }
  }

  tryMove(from, to) {
    this.select(null);
    if (this.onMove(from, to)) return;
    const el = this.squares[to];
    el.classList.remove('refuse');
    void el.offsetWidth;
    el.classList.add('refuse');
  }

  tap(e) {
    const sq = e.target.closest('.sq')?.dataset.sq;
    if (!sq) return;
    if (this.skipClick) { this.skipClick = false; return; }
    if (this.selected === sq) this.select(null);
    else if (this.canPick(sq)) this.select(sq);
    else if (this.selected) this.tryMove(this.selected, sq);
  }

  grab(e) {
    this.skipClick = false;
    const from = e.target.closest('.sq')?.dataset.sq;
    if (!from || e.button || !this.canPick(from)) return;
    const { el } = this.pieces.get(from);
    const box = this.root.getBoundingClientRect();
    const size = box.width / 8;
    let dragging = false;
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 7) return;
      if (!dragging) { dragging = true; this.select(from); el.classList.add('held'); }
      el.style.transform = `translate(${ev.clientX - box.left - size / 2}px, ${ev.clientY - box.top - size / 2}px)`;
    };
    const drop = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      if (!dragging) return;
      this.skipClick = true;
      setTimeout(() => { this.skipClick = false; }, 60);
      el.classList.remove('held');
      this.place(el, from);
      const col = Math.floor((ev.clientX - box.left) / size);
      const row = Math.floor((ev.clientY - box.top) / size);
      const inside = ev.type === 'pointerup' && col >= 0 && col < 8 && row >= 0 && row < 8;
      const to = inside ? this.at(col, row) : from;
      if (to === from) this.select(null);
      else this.tryMove(from, to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
  }
}
