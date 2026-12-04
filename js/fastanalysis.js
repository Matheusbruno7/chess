// Análise rápida de partidas inteiras. Quatro aceleradores combinados:
//  1. Cache local de posições: aberturas que você repete não são recalculadas.
//  2. Avaliações em nuvem do Lichess (profundidade 30–60) para posições conhecidas da abertura.
//  3. Vários Stockfish em paralelo (um por núcleo do processador, até 4).
//  4. Profundidade adaptativa: uma passada rápida em todas as posições e a profundidade
//     escolhida só nas posições que importam (posições já decididas não precisam de prof. 30).
import { Engine, getVariant } from './engine.js';
import { terminalEval, normalize } from './analysis.js';

const QUICK_DEPTH = 14;
const DECIDED_CP = 700;     // acima disso (±7 peões) a partida já está decidida
const CACHE_KEY = 'fc';
const CACHE_MAX = 1500;
const CACHE_PLY = 30;       // só guarda posições dos primeiros 30 meio-lances (as que se repetem)

// ---------- pool de motores ----------
let pool = [];
export function workerCount() {
  const cores = navigator.hardwareConcurrency || 2;
  const max = getVariant() === 'full' ? 2 : 4; // o NNUE completo usa ~100 MB de memória por motor
  return Math.max(1, Math.min(max, Math.floor(cores / 2)));
}
function getPool() {
  const n = workerCount();
  while (pool.length < n) pool.push(new Engine({ hash: 32 }));
  if (pool.length > n) { pool.slice(n).forEach((e) => e.terminate()); pool = pool.slice(0, n); }
  return pool;
}
export function stopAll() { pool.forEach((e) => e.stop()); }

// ---------- cache de posições ----------
const fenKey = (fen) => fen.split(' ').slice(0, 4).join(' ');
let cacheMem = null;
function cache() {
  if (!cacheMem) { try { cacheMem = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { cacheMem = {}; } }
  return cacheMem;
}
function cacheGet(fen, depth) {
  const e = cache()[fenKey(fen)];
  return e && e.depth >= depth ? e : null;
}
function cachePut(fen, ev) {
  if (!ev || ev.terminal || !ev.lines?.length) return;
  const c = cache(), k = fenKey(fen);
  if (c[k] && c[k].depth >= ev.depth) return;
  delete c[k];
  c[k] = { ...ev, lines: ev.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 8) })) };
  const keys = Object.keys(c);
  if (keys.length > CACHE_MAX) keys.slice(0, keys.length - CACHE_MAX).forEach((x) => delete c[x]);
}
function cacheSave() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache())); }
  catch { cacheMem = {}; localStorage.removeItem(CACHE_KEY); }
}

// ---------- nuvem do Lichess ----------
function fixCastle(fen, uci) {
  // A nuvem do Lichess pode trazer o roque como "rei captura torre" (e1h1); o padrão UCI é e1g1.
  const map = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
  if (!map[uci]) return uci;
  const board = fen.split(' ')[0].split('/');
  const rank = uci[1] === '1' ? board[7] : board[0];
  const kingOnE = rank.replace(/\d/g, (d) => '.'.repeat(+d))[4];
  return kingOnE === 'K' || kingOnE === 'k' ? map[uci] : uci;
}
async function cloudEval(fen) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3500);
  try {
    const r = await fetch('https://lichess.org/api/cloud-eval?multiPv=2&fen=' + encodeURIComponent(fen), { signal: ctrl.signal });
    if (r.status === 404) return { miss: true };
    if (!r.ok) return { error: true };
    const j = await r.json();
    if (!j.pvs?.length) return { miss: true };
    const sign = fen.split(' ')[1] === 'w' ? 1 : -1; // a nuvem dá a nota do ponto de vista das brancas
    const lines = j.pvs.map((p, i) => {
      const pv = p.moves.split(' ');
      pv[0] = fixCastle(fen, pv[0]);
      return { multipv: i + 1, depth: j.depth, pv, cp: p.cp != null ? p.cp * sign : undefined, mate: p.mate != null ? p.mate * sign : undefined };
    });
    const ev = normalize(fen, { lines, bestmove: lines[0].pv[0] });
    ev.depth = j.depth; ev.cloud = true;
    return { ev };
  } catch { return { error: true }; }
  finally { clearTimeout(t); }
}

// Teto de tempo por posição (ms): evita que uma posição "explosiva" trave a análise inteira.
const maxTimeFor = (depth) => (depth <= 14 ? 3000 : depth <= 16 ? 5000 : depth <= 20 ? 12000 : depth <= 24 ? 30000 : 90000);

// ---------- análise paralela ----------
async function runParallel(indices, fens, depth, evals, isCancelled, onDone) {
  const engines = getPool();
  let next = 0;
  const CHUNK = 3; // blocos de posições seguidas: o motor reaproveita a tabela de transposição
  await Promise.all(engines.map(async (eng) => {
    while (next < indices.length) {
      const start = next; next += CHUNK;
      for (const i of indices.slice(start, start + CHUNK)) {
        if (isCancelled()) return;
        const res = await eng.analyse(fens[i], { depth, multipv: 2, maxTime: maxTimeFor(depth) });
        if (isCancelled()) return;
        evals[i] = normalize(fens[i], res);
        onDone(i);
      }
    }
  }));
}

const decided = (ev) => ev && (ev.mate != null || Math.abs(ev.cp ?? 0) >= DECIDED_CP);

/**
 * Analisa todas as posições da partida.
 * onProgress({ stage, done, total, evals }) — stage: 'cloud' | 'quick' | 'deep'
 * Retorna { evals, info } ou null se cancelado.
 */
export async function analyseGame(game, depth, { onProgress = () => {}, isCancelled = () => false, useCloud = true } = {}) {
  const fens = game.fens, n = fens.length;
  const evals = new Array(n);
  const t0 = performance.now();
  const info = { cached: 0, cloud: 0, quick: 0, deep: 0, skipped: 0, workers: workerCount(), depth };
  const report = (stage, done, total) => onProgress({ stage, done, total, evals: evals.slice() });

  // 0. posições terminais e cache
  fens.forEach((fen, i) => {
    const t = terminalEval(fen);
    if (t) { evals[i] = t; return; }
    const c = cacheGet(fen, depth);
    if (c) { evals[i] = c; info.cached++; }
  });

  // 1. nuvem do Lichess (aberturas) — para na primeira posição que a nuvem não conhece
  if (useCloud) {
    let misses = 0;
    for (let i = 0; i < Math.min(n, CACHE_PLY); i++) {
      if (isCancelled()) return null;
      if (evals[i]) continue;
      report('cloud', i, Math.min(n, CACHE_PLY));
      const r = await cloudEval(fens[i]);
      if (r.ev && r.ev.depth >= Math.min(depth, 24)) { evals[i] = r.ev; info.cloud++; misses = 0; continue; }
      if (r.error || ++misses >= 2) break;
    }
  }

  // 2. passada rápida (ou direta, se a profundidade pedida já é baixa)
  const firstDepth = depth > QUICK_DEPTH + 4 ? QUICK_DEPTH : depth;
  const todo = fens.map((_, i) => i).filter((i) => !evals[i]);
  let done = 0;
  await runParallel(todo, fens, firstDepth, evals, isCancelled, () => report('quick', ++done, todo.length));
  if (isCancelled()) return null;
  info.quick = todo.length;

  // 3. passada profunda só onde faz diferença
  if (firstDepth < depth) {
    const deep = todo.filter((i) => !decided(evals[i]) || (i > 0 && !decided(evals[i - 1])) || (i < n - 1 && !decided(evals[i + 1])));
    info.skipped = todo.length - deep.length;
    info.deep = deep.length;
    done = 0;
    await runParallel(deep, fens, depth, evals, isCancelled, () => report('deep', ++done, deep.length));
    if (isCancelled()) return null;
  }

  fens.forEach((fen, i) => { if (i < CACHE_PLY && evals[i]?.depth >= firstDepth) cachePut(fen, evals[i]); });
  cacheSave();
  info.seconds = (performance.now() - t0) / 1000;
  return { evals, info };
}
