// Tabuleiro interativo (clique ou arraste), setas, destaques e ícones de classificação.
import { Chess } from './lib.js';
import { CLS } from './analysis.js';

const PIECE_URL = {
  wK: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Chess_klt45.svg',
  wQ: 'https://upload.wikimedia.org/wikipedia/commons/1/15/Chess_qlt45.svg',
  wR: 'https://upload.wikimedia.org/wikipedia/commons/7/72/Chess_rlt45.svg',
  wB: 'https://upload.wikimedia.org/wikipedia/commons/b/b1/Chess_blt45.svg',
  wN: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Chess_nlt45.svg',
  wP: 'https://upload.wikimedia.org/wikipedia/commons/4/45/Chess_plt45.svg',
  bK: 'https://upload.wikimedia.org/wikipedia/commons/f/f0/Chess_kdt45.svg',
  bQ: 'https://upload.wikimedia.org/wikipedia/commons/4/47/Chess_qdt45.svg',
  bR: 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Chess_rdt45.svg',
  bB: 'https://upload.wikimedia.org/wikipedia/commons/9/98/Chess_bdt45.svg',
  bN: 'https://upload.wikimedia.org/wikipedia/commons/e/ef/Chess_ndt45.svg',
  bP: 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Chess_pdt45.svg',
};
export const pieceImg = (color, type) => PIECE_URL[color + type.toUpperCase()];

const FILES = 'abcdefgh';

export class Board {
  constructor(el, { onMove } = {}) {
    this.el = el;
    this.onMove = onMove;
    this.orientation = 'w';
    this.fen = new Chess().fen();
    this.opts = {};
    this.selected = null;
    el.classList.add('board');
    el.innerHTML = '<div class="squares"></div><svg class="arrows" viewBox="0 0 8 8"></svg><div class="promo hidden"></div>';
    this.sqEl = el.querySelector('.squares');
    this.svg = el.querySelector('.arrows');
    this.promoEl = el.querySelector('.promo');
    this._bindPointer();
  }

  set(fen, opts = {}) {
    this.fen = fen;
    this.opts = opts;
    this.selected = null;
    this.render();
  }

  flip() { this.orientation = this.orientation === 'w' ? 'b' : 'w'; this.render(); }
  setOrientation(c) { this.orientation = c; this.render(); }

  squareAt(row, col) {
    const f = this.orientation === 'w' ? col : 7 - col;
    const r = this.orientation === 'w' ? 7 - row : row;
    return FILES[f] + (r + 1);
  }
  coords(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return this.orientation === 'w' ? { col: f, row: 7 - r } : { col: 7 - f, row: r };
  }

  render() {
    const chess = new Chess(this.fen);
    const { lastMove, badge, check = true } = this.opts;
    const legalTargets = this.selected ? chess.moves({ square: this.selected, verbose: true }) : [];
    const inCheckSq = check && chess.inCheck() ? this._kingSquare(chess, chess.turn()) : null;
    let html = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = this.squareAt(row, col);
        const light = (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 1;
        const cls = ['sq', light ? 'light' : 'dark'];
        if (lastMove && (lastMove.from === sq || lastMove.to === sq)) cls.push('last');
        if (this.selected === sq) cls.push('sel');
        if (inCheckSq === sq) cls.push('check');
        const target = legalTargets.find((m) => m.to === sq);
        if (target) cls.push(target.captured ? 'cap-target' : 'target');
        const p = chess.get(sq);
        let inner = '';
        if (col === 0) inner += `<span class="coord rank">${sq[1]}</span>`;
        if (row === 7) inner += `<span class="coord file">${sq[0]}</span>`;
        if (p) inner += `<img class="piece" draggable="false" data-sq="${sq}" src="${pieceImg(p.color, p.type)}" alt="${p.color}${p.type}">`;
        if (badge && badge.square === sq && CLS[badge.cls]) {
          const c = CLS[badge.cls];
          inner += `<span class="badge" style="background:${c.color}" title="${c.label}">${c.sym}</span>`;
        }
        html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
      }
    }
    this.sqEl.innerHTML = html;
    this._drawArrows();
  }

  _kingSquare(chess, color) {
    for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
    return null;
  }

  _drawArrows() {
    const arrows = this.opts.arrows || [];
    let s = '<defs>';
    arrows.forEach((a, i) => {
      s += `<marker id="ah${i}" markerWidth="4" markerHeight="4" refX="2.05" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="${a.color}"/></marker>`;
    });
    s += '</defs>';
    arrows.forEach((a, i) => {
      const f = this.coords(a.from), t = this.coords(a.to);
      const x1 = f.col + 0.5, y1 = f.row + 0.5, x2 = t.col + 0.5, y2 = t.row + 0.5;
      const len = Math.hypot(x2 - x1, y2 - y1);
      const k = (len - 0.32) / len;
      s += `<line x1="${x1}" y1="${y1}" x2="${x1 + (x2 - x1) * k}" y2="${y1 + (y2 - y1) * k}" stroke="${a.color}" stroke-width="0.17" stroke-linecap="round" opacity="${a.opacity ?? 0.85}" marker-end="url(#ah${i})"/>`;
    });
    this.svg.innerHTML = s;
  }

  _bindPointer() {
    let drag = null;
    const sqFromPoint = (x, y) => {
      const r = this.sqEl.getBoundingClientRect();
      const col = Math.floor(((x - r.left) / r.width) * 8);
      const row = Math.floor(((y - r.top) / r.height) * 8);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      return this.squareAt(row, col);
    };

    this.el.addEventListener('pointerdown', (e) => {
      if (!this.opts.interactive || e.button !== 0 || e.target.closest('.promo')) return;
      const sq = sqFromPoint(e.clientX, e.clientY);
      if (!sq) return;
      const chess = new Chess(this.fen);
      const p = chess.get(sq);
      if (this.selected && this.selected !== sq && (!p || p.color !== chess.turn())) {
        this._tryMove(this.selected, sq);
        return;
      }
      if (p && p.color === chess.turn()) {
        this.selected = sq;
        this.render();
        const img = this.sqEl.querySelector(`img[data-sq="${sq}"]`);
        if (img) {
          const ghost = img.cloneNode();
          ghost.classList.add('ghost');
          const size = img.getBoundingClientRect().width;
          ghost.style.width = ghost.style.height = size + 'px';
          document.body.appendChild(ghost);
          img.style.opacity = '0.35';
          drag = { from: sq, ghost, size, moved: false };
          moveGhost(e);
        }
        this.el.setPointerCapture(e.pointerId);
      } else {
        this.selected = null;
        this.render();
      }
    });

    const moveGhost = (e) => {
      if (!drag) return;
      drag.ghost.style.left = e.clientX - drag.size / 2 + 'px';
      drag.ghost.style.top = e.clientY - drag.size / 2 + 'px';
    };

    this.el.addEventListener('pointermove', (e) => { if (drag) { drag.moved = true; moveGhost(e); } });
    this.el.addEventListener('pointerup', (e) => {
      if (!drag) return;
      drag.ghost.remove();
      const to = sqFromPoint(e.clientX, e.clientY);
      const from = drag.from;
      drag = null;
      if (to && to !== from) this._tryMove(from, to);
      else this.render();
    });
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  async _tryMove(from, to) {
    const chess = new Chess(this.fen);
    const cands = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!cands.length) { this.selected = null; this.render(); return; }
    let promotion;
    if (cands[0].promotion) promotion = await this._askPromotion(chess.turn());
    const m = chess.move({ from, to, promotion });
    this.selected = null;
    if (this.onMove) this.onMove({ uci: from + to + (promotion || ''), san: m.san, fen: chess.fen(), move: m });
  }

  _askPromotion(color) {
    return new Promise((resolve) => {
      this.promoEl.innerHTML = ['q', 'r', 'b', 'n'].map((t) => `<button data-p="${t}"><img src="${pieceImg(color, t)}"></button>`).join('');
      this.promoEl.classList.remove('hidden');
      this.promoEl.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        this.promoEl.classList.add('hidden');
        resolve(b.dataset.p);
      };
    });
  }
}
