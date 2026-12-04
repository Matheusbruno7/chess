// Classificação de lances (estilo chess.com), precisão e explicações do treinador.
import { Chess } from './lib.js';

export const CLS = {
  brilliant:  { label: 'Brilhante',   sym: '!!', color: '#26c2a3' },
  great:      { label: 'Ótimo',       sym: '!',  color: '#749bbf' },
  best:       { label: 'Melhor',      sym: '★',  color: '#81b64c' },
  excellent:  { label: 'Excelente',   sym: '👍', color: '#96bc4b' },
  good:       { label: 'Bom',         sym: '✓',  color: '#96af8b' },
  book:       { label: 'Teoria',      sym: '📖', color: '#a88865' },
  inaccuracy: { label: 'Imprecisão',  sym: '?!', color: '#f7c631' },
  mistake:    { label: 'Erro',        sym: '?',  color: '#ffa459' },
  miss:       { label: 'Oportunidade perdida', sym: '✕', color: '#ff7769' },
  blunder:    { label: 'Capivarada',  sym: '??', color: '#fa412d' },
};
export const CLS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
export const BAD = ['inaccuracy', 'mistake', 'miss', 'blunder'];

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama', k: 'rei' };

export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

/** Converte pontuação (cp ou mate) em centipeões. */
export function toCp(cp, mate) {
  if (mate != null) return mate > 0 ? 10000 - mate * 10 : -10000 - mate * 10;
  return cp;
}

export function fmtEval(cp, mate) {
  if (mate != null) return mate === 0 ? '#' : (mate > 0 ? 'M' : '-M') + Math.abs(mate);
  const v = cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(Math.abs(v) >= 10 ? 0 : 1);
}

export function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

export function uciToSan(fen, uci) {
  try { return new Chess(fen).move(uciToMove(uci)).san; } catch { return uci; }
}

export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(c.move(uciToMove(u)).san); } catch { break; }
  }
  return out;
}

/** Lê o PGN e devolve lances com FEN antes/depois e relógio. */
export function parseGame(pgn) {
  const c = new Chess();
  c.loadPgn(pgn);
  const headers = c.header();
  const hist = c.history({ verbose: true });
  const clocks = [...pgn.matchAll(/%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)/g)].map((m) => +m[1] * 3600 + +m[2] * 60 + +m[3]);
  const startFen = headers.FEN || new Chess().fen();
  const replay = new Chess(startFen);
  const moves = hist.map((m, i) => {
    const before = replay.fen();
    replay.move(m.san);
    return {
      san: m.san, from: m.from, to: m.to, piece: m.piece, captured: m.captured, promotion: m.promotion,
      color: m.color, uci: m.from + m.to + (m.promotion || ''), before, after: replay.fen(),
      clock: clocks[i] ?? null, ply: i,
    };
  });
  const fens = [startFen, ...moves.map((m) => m.after)];
  return { headers, moves, fens };
}

/** Avalia posição terminal sem motor (mate/afogamento). */
export function terminalEval(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { cp: c.turn() === 'w' ? -10000 : 10000, mate: 0, lines: [], best: null, terminal: true };
  if (c.isStalemate() || c.isInsufficientMaterial() || c.isDraw()) return { cp: 0, mate: null, lines: [], best: null, terminal: true };
  return null;
}

/** Normaliza o resultado do motor para o ponto de vista das brancas. */
export function normalize(fen, res) {
  const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
  const lines = (res?.lines || []).map((l) => ({
    uci: l.pv[0], pv: l.pv.slice(0, 12), depth: l.depth,
    cp: l.mate != null ? null : l.cp * sign, mate: l.mate != null ? l.mate * sign : null,
  }));
  const top = lines[0] || { cp: 0, mate: null };
  return { cp: top.cp, mate: top.mate, lines, best: res?.bestmove && res.bestmove !== '(none)' ? res.bestmove : top.uci, depth: top.depth };
}

const whiteCp = (e) => toCp(e.cp, e.mate);

function isSacrifice(move) {
  if (move.piece === 'p' || move.piece === 'k') return false;
  const v = VALUE[move.promotion || move.piece];
  const gained = move.captured ? VALUE[move.captured] : 0;
  const c = new Chess(move.after);
  const captures = c.moves({ verbose: true }).filter((m) => m.to === move.to && m.captured);
  if (!captures.length) return false;
  const lowest = Math.min(...captures.map((m) => VALUE[m.piece] || 0));
  let defended = false;
  try { defended = c.isAttacked(move.to, move.color); } catch {}
  const recoup = gained + (defended ? lowest : 0);
  return recoup <= v - 2;
}

function materialPhase(fen) {
  const board = fen.split(' ')[0];
  let m = 0;
  for (const ch of board) { const p = ch.toLowerCase(); if ('nbrq'.includes(p)) m += VALUE[p]; }
  return m;
}

export function phaseOf(move) {
  if (move.ply < 20) return 'opening';
  return materialPhase(move.before) <= 26 ? 'endgame' : 'middlegame';
}
export const PHASE_LABEL = { opening: 'Abertura', middlegame: 'Meio-jogo', endgame: 'Final' };

/**
 * Classifica todos os lances.
 * evals[i] = avaliação da posição fens[i] (ponto de vista das brancas).
 */
export function classifyGame(game, evals) {
  const out = [];
  let inBook = true;
  game.moves.forEach((mv, i) => {
    const before = evals[i], after = evals[i + 1];
    if (!before || !after) { out.push(null); return; }
    const sign = mv.color === 'w' ? 1 : -1;
    const bestCp = sign * whiteCp(before);
    const afterCp = sign * whiteCp(after);
    const wpB = winPct(bestCp), wpA = winPct(afterCp);
    const loss = Math.max(0, wpB - wpA);
    const isBest = before.best === mv.uci;
    const second = before.lines[1];
    const gap = second ? wpB - winPct(sign * toCp(second.cp, second.mate)) : 0;
    const legal = new Chess(mv.before).moves().length;
    const prev = out[i - 1];

    let cls;
    if (inBook && i < 16 && loss < 2.5) cls = 'book';
    else {
      inBook = false;
      if (isBest || loss < 1) {
        if (loss < 1.5 && wpA >= 45 && wpB < 97 && isSacrifice(mv)) cls = 'brilliant';
        else if (isBest && legal > 1 && gap >= 12 && wpA >= 35 && wpB < 97) cls = 'great';
        else if (isBest && prev && ['mistake', 'blunder', 'miss'].includes(prev.cls) && prev.loss >= 15 && wpA > 60) cls = 'great';
        else cls = isBest ? 'best' : 'excellent';
      } else if (loss < 2.5) cls = 'excellent';
      else if (loss < 6) cls = 'good';
      else if (loss < 11) cls = 'inaccuracy';
      else if (loss < 20) cls = 'mistake';
      else cls = 'blunder';
      if (['inaccuracy', 'mistake', 'blunder'].includes(cls) && prev && prev.loss >= 15 && wpA >= 40 && loss >= 8) cls = 'miss';
    }
    if (cls !== 'book') inBook = false;

    const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
    const bestSan = before.best ? uciToSan(mv.before, before.best) : null;
    out.push({
      cls, loss, wpB, wpA, acc, isBest, bestUci: before.best, bestSan,
      bestPv: before.lines[0] ? pvToSan(mv.before, before.lines[0].pv, 6) : [],
      evalBefore: before, evalAfter: after, phase: phaseOf(mv),
    });
  });
  out.forEach((r, i) => { if (r) r.text = explain(game, evals, out, i); });
  return out;
}

export function accuracyFor(results, game, color) {
  const accs = results.filter((r, i) => r && game.moves[i].color === color).map((r) => r.acc);
  if (!accs.length) return null;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harm = accs.length / accs.reduce((a, b) => a + 1 / Math.max(b, 5), 0);
  return (mean + harm) / 2;
}

/** Estimativa de desempenho (rating) a partir da precisão — aproximação simples. */
export function estimateRating(acc) {
  if (acc == null) return null;
  return Math.round(Math.max(100, Math.min(3200, 400 + (acc - 40) * 40 + Math.max(0, acc - 85) * 40)));
}

function describeEval(cpWhite, mate, color) {
  const s = color === 'w' ? 1 : -1;
  if (mate != null) return mate * s > 0 ? `você tem mate em ${Math.abs(mate)}` : `o adversário tem mate em ${Math.abs(mate)}`;
  const v = (cpWhite * s) / 100;
  if (v > 3) return 'você está ganhando';
  if (v > 1.2) return 'você tem clara vantagem';
  if (v > 0.4) return 'você está um pouco melhor';
  if (v > -0.4) return 'a posição está equilibrada';
  if (v > -1.2) return 'você está um pouco pior';
  if (v > -3) return 'você está em clara desvantagem';
  return 'você está perdendo';
}

function explain(game, evals, results, i) {
  const mv = game.moves[i], r = results[i], after = evals[i + 1], before = evals[i];
  const parts = [];
  const lbl = CLS[r.cls].label;
  switch (r.cls) {
    case 'brilliant': parts.push(`${mv.san} é brilhante! Um sacrifício correto que mantém a vantagem.`); break;
    case 'great': parts.push(`${mv.san} é um ótimo lance — praticamente o único que mantém a posição.`); break;
    case 'best': parts.push(`${mv.san} é o melhor lance.`); break;
    case 'book': parts.push(`${mv.san} é um lance de teoria.`); break;
    case 'excellent': case 'good':
      parts.push(`${mv.san} é ${lbl.toLowerCase()}.`);
      if (r.bestSan && r.bestSan !== mv.san) parts.push(`O melhor era ${r.bestSan}.`);
      break;
    default: {
      parts.push(`${mv.san} é ${r.cls === 'miss' ? 'uma oportunidade perdida' : lbl.toLowerCase()}.`);
      // Peça pendurada: a melhor resposta do adversário captura material
      if (after.best) {
        const c = new Chess(mv.after);
        try {
          const reply = c.move(uciToMove(after.best));
          if (reply.captured && VALUE[reply.captured] >= 3) parts.push(`Isso deixa ${NAME[reply.captured] === 'dama' ? 'sua dama' : 'seu ' + NAME[reply.captured]} em ${reply.to} vulnerável: ${reply.san}.`);
          else if (reply.san.includes('#')) parts.push(`Agora ${reply.san} é mate!`);
        } catch {}
      }
      if (after.mate != null && Math.sign(after.mate) !== (mv.color === 'w' ? 1 : -1)) parts.push(`O adversário agora tem mate em ${Math.abs(after.mate)}.`);
      if (before.mate != null && Math.sign(before.mate) === (mv.color === 'w' ? 1 : -1) && r.bestSan) parts.push(`Você tinha mate em ${Math.abs(before.mate)} começando com ${r.bestSan}.`);
      else if (r.bestSan) {
        const c = new Chess(mv.before);
        try {
          const b = c.move(uciToMove(r.bestUci));
          if (r.cls === 'miss') parts.push(`O adversário errou no lance anterior e ${r.bestSan} aproveitava.`);
          else if (b.captured) parts.push(`${r.bestSan} ganhava material.`);
          else parts.push(`O melhor era ${r.bestSan}.`);
        } catch { parts.push(`O melhor era ${r.bestSan}.`); }
      }
      break;
    }
  }
  parts.push(`Depois do lance, ${describeEval(after.cp, after.mate, mv.color)} (${fmtEval(after.cp, after.mate)}).`);
  return parts.join(' ');
}

/** Gera dicas de estudo a partir de várias partidas analisadas. */
export function studyTips(summary) {
  const tips = [];
  const { byPhase, total, timeTrouble, hangs, missedMates, avgAcc } = summary;
  const phaseWorst = Object.entries(byPhase).sort((a, b) => b[1] - a[1])[0];
  if (phaseWorst && phaseWorst[1] > 0) {
    const t = {
      opening: 'A maioria dos seus erros acontece na abertura. Estude os princípios (centro, desenvolvimento, roque) e aprofunde 1–2 aberturas fixas com brancas e com pretas.',
      middlegame: 'Seus erros se concentram no meio-jogo. Faça 15–20 min diários de táticas (garfos, cravadas, ataques duplos) e antes de cada lance pergunte: “o que o adversário ameaça?”.',
      endgame: 'Você perde pontos nos finais. Estude finais básicos: rei e peão, oposição, torre (Lucena/Philidor). Finais decidem muitas partidas equilibradas.',
    }[phaseWorst[0]];
    tips.push(t);
  }
  if (hangs >= 2) tips.push(`Você deixou peças desprotegidas ${hangs} vez(es). Antes de jogar, confira se a peça que você moveu e as que ficaram para trás continuam defendidas (checagem “blunder check”).`);
  if (missedMates >= 1) tips.push(`Você perdeu ${missedMates} mate(s) disponível(is). Sempre procure xeques, capturas e ameaças (nessa ordem) para você também — não só para o adversário.`);
  if (timeTrouble >= 2) tips.push(`${timeTrouble} erros graves ocorreram com pouco tempo no relógio. Gaste menos tempo na abertura e use um ritmo mais lento (Rápidas) para treinar.`);
  if (avgAcc != null && avgAcc < 70) tips.push('Sua precisão média está abaixo de 70%. Foque em evitar capivaradas: lances simples e seguros valem mais que lances “bonitos”.');
  if (!tips.length && total) tips.push('Bom trabalho! Continue revisando suas partidas e use o modo Treinar para fixar os padrões em que errou.');
  return tips;
}
