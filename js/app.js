import { Chess } from './lib.js';
import { Engine, VARIANTS, getVariant, setVariant } from './engine.js';
import { Board, pieceImg } from './board.js';
import * as api from './api.js';
import {
  CLS, CLS_ORDER, BAD, PHASE_LABEL, parseGame, terminalEval, normalize, classifyGame, accuracyFor,
  estimateRating, fmtEval, toCp, winPct, uciToMove, pvToSan, studyTips,
} from './analysis.js';
import { getSettings, saveSettings, coachEnabled, askCoach } from './coach.js';
import { renderStats } from './stats.js';
import { analyseGame, workerCount, stopAll } from './fastanalysis.js';
import { renderStudy, createChapter } from './study.js';

// ---------- utilidades ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (t) => new Date(t * 1000).toLocaleDateString('pt-BR');
const fmtClock = (s) => {
  if (s == null) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const ss = sec < 10 && h === 0 && m === 0 ? sec.toFixed(1) : String(Math.floor(sec)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch {
      // Sem espaço: remove as análises mais antigas e tenta de novo
      const keys = Object.keys(localStorage).filter((x) => x.startsWith('an:'))
        .sort((a, b) => (store.get(a)?.t || 0) - (store.get(b)?.t || 0));
      keys.slice(0, Math.max(5, keys.length / 4)).forEach((x) => localStorage.removeItem(x));
      try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
    }
  },
};

const live = new Engine();   // análise ao vivo da posição exibida

// ---------- roteamento ----------
let cleanup = null;
function go(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
window.addEventListener('hashchange', route);

function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  window.scrollTo(0, 0);
  if (parts[0] === 'u' && parts[1]) return renderPlayer(parts[1], parts[2] || 'partidas');
  if (parts[0] === 'g' && parts[4]) return openChessComGame(parts[1], parts[2], parts[3], parts[4]);
  if (parts[0] === 'estudo') {
    return renderStudy(app, { sub: parts[1], arg: parts[2], live, toast, go, setCleanup: (fn) => { cleanup = fn; } });
  }
  if (parts[0] === 'pgn') {
    const pgn = sessionStorage.getItem('pgn');
    if (pgn) return renderGame({ pgn, id: 'pgn-' + hash(pgn), user: null, raw: null });
  }
  renderHome();
}

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); }

// ---------- busca ----------
$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  const u = $('#topSearchInput').value.trim();
  if (u) { $('#topSearchInput').value = ''; go('#/u/' + encodeURIComponent(u)); }
});

function rememberUser(u) {
  const list = store.get('recent', []).filter((x) => x.toLowerCase() !== u.toLowerCase());
  list.unshift(u);
  store.set('recent', list.slice(0, 8));
}

// ---------- Configurações do Coach IA ----------
$('#settingsBtn').addEventListener('click', () => {
  const f = $('#settingsForm'), s = getSettings();
  f.endpoint.value = s.endpoint; f.model.value = s.model; f.apiKey.value = s.apiKey;
  f.variant.innerHTML = Object.entries(VARIANTS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  f.variant.value = getVariant();
  $('#settingsDlg').showModal();
});
$('#settingsDlg').addEventListener('close', () => {
  if ($('#settingsDlg').returnValue !== 'save') return;
  const f = $('#settingsForm');
  saveSettings({ endpoint: f.endpoint.value.trim(), model: f.model.value.trim(), apiKey: f.apiKey.value.trim() });
  if (f.variant.value !== getVariant()) {
    setVariant(f.variant.value);
    live.stop();
    route(); // recarrega a tela para usar o novo motor
  }
  toast('Configurações salvas.');
});

// =====================================================================
// HOME
// =====================================================================
function renderHome() {
  const recent = store.get('recent', []);
  app.innerHTML = `
  <section class="hero">
    <div class="hero-board">${miniBoardSvg()}</div>
    <div class="hero-text">
      <h1>Analise suas partidas.<br><span>Jogue melhor.</span></h1>
      <p>Digite o usuário de <b>qualquer conta do chess.com</b> e receba uma revisão completa de cada partida com Stockfish:
        precisão, capivaradas, melhores lances, relatório de aberturas e treino com seus próprios erros.</p>
      <form id="heroForm" class="hero-search">
        <input id="heroInput" placeholder="Ex.: hikaru, magnuscarlsen, seu_usuario" autocomplete="off" spellcheck="false" autofocus>
        <button class="btn btn-green btn-lg">Analisar partidas</button>
      </form>
      ${recent.length ? `<div class="chips"><span class="muted">Recentes:</span>${recent.map((u) => `<a class="chip" href="#/u/${encodeURIComponent(u)}">${esc(u)}</a>`).join('')}</div>` : ''}
    </div>
  </section>
  <section class="features">
    ${[
      ['🔍', 'Revisão lance a lance', 'Brilhante, Ótimo, Melhor, Imprecisão, Erro, Capivarada — com a explicação do treinador e a melhor continuação.'],
      ['📈', 'Gráfico e precisão', 'Gráfico de vantagem, precisão das duas cores e desempenho estimado em cada partida.'],
      ['🧠', 'Treine seus erros', 'Cada erro grave vira um exercício: encontre o lance que você deixou passar.'],
      ['📚', 'Relatório de aberturas', 'Veja com quais aberturas você ganha e perde mais e onde concentrar o estudo.'],
    ].map(([i, t, d]) => `<div class="feature"><div class="f-icon">${i}</div><h3>${t}</h3><p>${d}</p></div>`).join('')}
  </section>
  <section class="card pgn-card">
    <h2>Ou cole um PGN</h2>
    <textarea id="pgnInput" rows="5" placeholder="[Event &quot;...&quot;]&#10;1. e4 e5 2. Cf3 ..."></textarea>
    <button id="pgnBtn" class="btn btn-dark">Analisar PGN</button>
  </section>`;
  $('#heroForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const u = $('#heroInput').value.trim();
    if (u) go('#/u/' + encodeURIComponent(u));
  });
  $('#pgnBtn').addEventListener('click', () => {
    const pgn = $('#pgnInput').value.trim();
    try { parseGame(pgn); } catch { return toast('PGN inválido.'); }
    sessionStorage.setItem('pgn', pgn);
    go('#/pgn');
  });
}

function miniBoardSvg() {
  const pos = { 0: 'bR', 4: 'bK', 9: 'bP', 10: 'bP', 13: 'bQ', 21: 'bN', 27: 'wP', 28: 'bP', 34: 'wB', 36: 'wN', 45: 'wQ', 52: 'wP', 53: 'wP', 60: 'wK', 63: 'wR' };
  let s = '';
  for (let i = 0; i < 64; i++) {
    const r = Math.floor(i / 8), c = i % 8;
    s += `<div class="${(r + c) % 2 ? 'dark' : 'light'}">${pos[i] ? `<img src="${pieceImg(pos[i][0], pos[i][1].toLowerCase())}">` : ''}</div>`;
  }
  return `<div class="mini-board">${s}</div>`;
}

// =====================================================================
// JOGADOR
// =====================================================================
const P = { user: null, profile: null, stats: null, archives: [], monthIdx: 0, games: [], loadedMonths: 0, filter: 'all', result: 'all', batch: false };

async function renderPlayer(user, tab) {
  const sameUser = P.user && P.user.toLowerCase() === user.toLowerCase() && P.profile;
  if (!sameUser) {
    app.innerHTML = `<div class="loading"><div class="spinner"></div>Buscando ${esc(user)} no chess.com…</div>`;
    try {
      const [profile, stats, archives] = await Promise.all([api.getProfile(user), api.getStats(user).catch(() => ({})), api.getArchives(user)]);
      Object.assign(P, { user: profile.username || user, profile, stats, archives: archives.slice().reverse(), monthIdx: 0, games: [], loadedMonths: 0, filter: 'all', result: 'all' });
      rememberUser(P.user);
    } catch (e) {
      app.innerHTML = `<div class="empty"><h2>😕 ${esc(e.message)}</h2><p>Confira o nome de usuário e tente novamente.</p><a class="btn btn-green" href="#/">Voltar</a></div>`;
      return;
    }
  }
  const pr = P.profile, st = P.stats || {};
  const rating = (k, label, icon) => {
    const d = st[k];
    if (!d?.last) return '';
    const rec = d.record ? `${d.record.win}V / ${d.record.loss}D / ${d.record.draw}E` : '';
    return `<div class="rating-card"><div class="rc-icon">${icon}</div><div><div class="rc-label">${label}</div><div class="rc-value">${d.last.rating}</div>
      <div class="rc-sub">Melhor: ${d.best?.rating ?? '-'} · ${rec}</div></div></div>`;
  };
  app.innerHTML = `
  <section class="player-head card">
    <div class="avatar">${pr.avatar ? `<img src="${esc(pr.avatar)}" alt="">` : esc(P.user[0].toUpperCase())}</div>
    <div class="ph-info">
      <h1>${pr.title ? `<span class="title-badge">${esc(pr.title)}</span>` : ''}${esc(P.user)}</h1>
      <div class="muted">${esc(pr.name || '')} ${pr.joined ? '· Membro desde ' + fmtDate(pr.joined) : ''} ${pr.followers != null ? '· ' + pr.followers + ' seguidores' : ''}</div>
      <a class="muted small" href="${esc(pr.url)}" target="_blank" rel="noopener">Ver perfil no chess.com ↗</a>
      <div><a class="btn btn-sm btn-dark" style="margin-top:8px" href="#/estudo/p/${encodeURIComponent(P.user)}">🔍 Explorar repertório</a></div>
    </div>
    <div class="ratings">
      ${rating('chess_rapid', 'Rápida', '⏱')}${rating('chess_blitz', 'Blitz', '⚡')}${rating('chess_bullet', 'Bullet', '•')}${rating('chess_daily', 'Diária', '☀')}
      ${st.tactics?.highest ? `<div class="rating-card"><div class="rc-icon">🧩</div><div><div class="rc-label">Problemas</div><div class="rc-value">${st.tactics.highest.rating}</div><div class="rc-sub">Recorde</div></div></div>` : ''}
    </div>
  </section>
  <nav class="tabs">
    ${[['partidas', 'Partidas'], ['estatisticas', 'Estatísticas'], ['relatorio', 'Relatório'], ['treinar', 'Treinar']].map(([k, l]) =>
      `<a href="#/u/${encodeURIComponent(P.user)}/${k}" class="${tab === k ? 'active' : ''}">${l}</a>`).join('')}
  </nav>
  <section id="tabBody"></section>`;
  if (!P.archives.length) { $('#tabBody').innerHTML = '<div class="empty">Esta conta ainda não tem partidas.</div>'; return; }
  if (tab === 'relatorio') return renderReport();
  if (tab === 'estatisticas') return renderStatsTab();
  if (tab === 'treinar') return renderTraining();
  return renderGamesTab();
}

async function loadMonth(idx) {
  const url = P.archives[idx];
  return api.getMonth(url);
}

function archiveYM(url) { const p = url.split('/'); return [p[p.length - 2], p[p.length - 1]]; }

async function renderGamesTab() {
  const body = $('#tabBody');
  const opts = P.archives.map((u, i) => { const [y, m] = archiveYM(u); return `<option value="${i}" ${i === P.monthIdx ? 'selected' : ''}>${MONTHS[+m - 1]} ${y}</option>`; }).join('');
  body.innerHTML = `
  <div class="toolbar card">
    <select id="monthSel">${opts}</select>
    <div class="seg" id="tcSeg">${[['all', 'Todas'], ['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rápida'], ['daily', 'Diária']].map(([k, l]) =>
      `<button data-k="${k}" class="${P.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg" id="resSeg">${[['all', 'Todos'], ['win', 'Vitórias'], ['loss', 'Derrotas'], ['draw', 'Empates']].map(([k, l]) =>
      `<button data-k="${k}" class="${P.result === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="grow"></div>
    <select id="batchN"><option value="5">5 partidas</option><option value="10">10 partidas</option><option value="20">20 partidas</option></select>
    <button id="batchBtn" class="btn btn-green">⚡ Analisar em lote</button>
  </div>
  <div id="batchStatus"></div>
  <div id="gameList" class="game-list"><div class="loading"><div class="spinner"></div>Carregando partidas…</div></div>`;
  $('#monthSel').onchange = (e) => { P.monthIdx = +e.target.value; renderGamesTab(); };
  $('#tcSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) { P.filter = b.dataset.k; renderGamesTab(); } };
  $('#resSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) { P.result = b.dataset.k; renderGamesTab(); } };
  let games;
  try { games = (await loadMonth(P.monthIdx)).slice().reverse(); } catch (e) { $('#gameList').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const list = games.filter((g) => (P.filter === 'all' || g.time_class === P.filter) && (P.result === 'all' || api.resultFor(g, P.user) === P.result));
  const [y, m] = archiveYM(P.archives[P.monthIdx]);
  const listEl = $('#gameList');
  if (!list.length) { listEl.innerHTML = '<div class="empty">Nenhuma partida com esses filtros neste mês.</div>'; }
  else listEl.innerHTML = `
    <div class="gl-head"><span></span><span>Jogadores</span><span>Resultado</span><span>Precisão</span><span>Lances</span><span>Data</span><span></span></div>
    ${list.map((g) => gameRow(g, y, m)).join('')}`;
  $('#batchBtn').onclick = () => batchAnalyze(list, +$('#batchN').value, y, m);
}

function gameRow(g, y, m) {
  const res = api.resultFor(g, P.user);
  const id = api.gameId(g);
  const mine = api.myColor(g, P.user);
  const cached = store.get('sum:' + P.user.toLowerCase(), {})[id];
  const accW = cached ? (mine === 'w' ? cached.acc : cached.oppAcc) : g.accuracies?.white;
  const accB = cached ? (mine === 'b' ? cached.acc : cached.oppAcc) : g.accuracies?.black;
  const nMoves = Math.ceil(((g.pgn.split('\n\n')[1] || '').match(/\d+\.(?!\.)/g) || []).length);
  const tcIcon = { bullet: '•', blitz: '⚡', rapid: '⏱', daily: '☀' }[g.time_class] || '';
  const pl = (p, c) => `<div class="gl-player"><span class="sq-ico ${c}"></span><b class="${p.username.toLowerCase() === P.user.toLowerCase() ? 'me' : ''}">${esc(p.username)}</b> <span class="muted">(${p.rating})</span></div>`;
  return `<a class="gl-row" href="#/g/${encodeURIComponent(P.user)}/${y}/${m}/${id}">
    <span class="tc" title="${api.TIME_CLASS[g.time_class] || ''}">${tcIcon}<small>${api.timeControlLabel(g.time_control)}</small></span>
    <div>${pl(g.white, 'w')}${pl(g.black, 'b')}<div class="muted small opening">${esc(api.openingName(g))}</div></div>
    <span class="res res-${res}">${res === 'win' ? '+' : res === 'loss' ? '−' : '='}<small>${g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½'}</small></span>
    <span class="acc">${accW != null ? `<span>${accW.toFixed(1)}</span><span>${accB.toFixed(1)}</span>${cached ? '<small class="ok">✓ analisada</small>' : ''}` : '<span class="muted">—</span>'}</span>
    <span>${nMoves}</span>
    <span class="muted">${fmtDate(g.end_time)}</span>
    <span class="btn btn-sm btn-green">Revisar</span>
  </a>`;
}

async function batchAnalyze(list, n, y, m) {
  if (P.batch) return toast('Já existe uma análise em lote rodando.');
  const done = store.get('sum:' + P.user.toLowerCase(), {});
  const todo = list.filter((g) => !done[api.gameId(g)]).slice(0, n);
  if (!todo.length) return toast('Todas as partidas desta lista já foram analisadas.');
  P.batch = true;
  const status = $('#batchStatus');
  let cancelled = false;
  try {
    for (let k = 0; k < todo.length; k++) {
      const g = todo[k];
      const game = parseGame(g.pgn);
      const el = $('#batchStatus');
      if (el) el.innerHTML = `<div class="card progress-card">Analisando ${k + 1}/${todo.length}: ${esc(g.white.username)} × ${esc(g.black.username)}
        <div class="progress"><div style="width:0%"></div></div><button class="btn btn-sm btn-dark" id="batchStop">Parar</button></div>`;
      $('#batchStop')?.addEventListener('click', () => { cancelled = true; stopAll(); });
      const out = await runAnalysis(game, 16, ({ frac }) => {
        const bar = $('#batchStatus .progress div');
        if (bar) bar.style.width = (100 * frac) + '%';
      }, () => cancelled);
      if (!out) break;
      finalizeAnalysis({ id: api.gameId(g), game, evals: out.evals, depth: 16, user: P.user, raw: g, route: `#/g/${encodeURIComponent(P.user)}/${y}/${m}/${api.gameId(g)}` });
    }
  } finally {
    P.batch = false;
  }
  if (status.isConnected) { status.innerHTML = ''; renderGamesTab(); }
  toast(cancelled ? 'Análise em lote interrompida.' : 'Análise em lote concluída! Veja o Relatório e o Treinar.');
}

// ---------- estimativa de tempo por profundidade ----------
// Segundos aproximados por posição (Stockfish 19 Lite num notebook comum). O NNUE completo é ~2,5× mais lento.
const SEC_PER_POS = { 14: 0.2, 16: 0.35, 20: 1.2, 24: 4, 30: 18 };
function estimateMinutes(depth, positions) {
  // passada rápida + aprofundamento em ~70% das posições, dividido entre os motores paralelos
  const per = depth > 18 ? SEC_PER_POS[14] + 0.7 * (SEC_PER_POS[depth] || 1) : SEC_PER_POS[depth] || 1;
  const s = (per * positions * (getVariant() === 'full' ? 2.5 : 1)) / (workerCount() * 0.85);
  if (s < 60) return `~${Math.max(5, Math.round(s / 5) * 5)} segundos`;
  const lo = Math.round(s / 60), hi = Math.round((s * 2) / 60);
  return `~${lo}–${hi} minutos`;
}
function depthHint(depth, positions) {
  const level = depth >= 30 ? 'slow' : depth >= 24 ? 'warn' : 'ok';
  const msg = {
    ok: 'Boa relação entre velocidade e precisão.',
    warn: '⚠️ Profundidade alta: análise mais precisa, porém bem mais demorada.',
    slow: '🐢 Profundidade máxima: a mais precisa, mas MUITO demorada. Recomendado só para partidas importantes.',
  }[level];
  return `<span class="dh-${level}">${msg}</span> <span class="muted">Tempo estimado: <b>${estimateMinutes(depth, positions)}</b>${getVariant() === 'full' ? ' (NNUE completo)' : ''}.</span>`;
}

// ---------- análise (compartilhada) ----------
// onProgress({ frac 0..1, label, evals }) · retorna { evals, info } ou null se cancelado
async function runAnalysis(game, depth, onProgress, isCancelled) {
  const twoPass = depth > 18;
  const W = twoPass ? { cloud: [0, 0.05], quick: [0.05, 0.3], deep: [0.35, 0.65] } : { cloud: [0, 0.05], quick: [0.05, 0.95] };
  const LBL = { cloud: 'Consultando aberturas na nuvem', quick: twoPass ? 'Passada rápida' : 'Analisando posições', deep: `Aprofundando posições críticas (prof. ${depth})` };
  return analyseGame(game, depth, {
    isCancelled,
    onProgress: ({ stage, done, total, evals }) => {
      const [a, w] = W[stage];
      onProgress({ frac: a + w * (total ? done / total : 1), label: `${LBL[stage]} ${done}/${total}`, evals });
    },
  });
}

function finalizeAnalysis({ id, game, evals, depth, user, raw, route }) {
  store.set('an:' + id, { depth, evals, t: Date.now() });
  const results = classifyGame(game, evals);
  if (!user || !raw) return results;
  const key = user.toLowerCase();
  const color = api.myColor(raw, user);
  const opp = color === 'w' ? 'b' : 'w';
  const counts = {}; CLS_ORDER.forEach((c) => (counts[c] = 0));
  const byPhase = { opening: 0, middlegame: 0, endgame: 0 };
  let hangs = 0, missedMates = 0, timeTrouble = 0;
  const base = +(raw.time_control || '').split('+')[0] || 0;
  const puzzles = [];
  results.forEach((r, i) => {
    const mv = game.moves[i];
    if (!r || mv.color !== color) return;
    counts[r.cls]++;
    if (!BAD.includes(r.cls)) return;
    if (r.cls !== 'inaccuracy') byPhase[r.phase]++;
    if (r.text.includes('vulnerável')) hangs++;
    if (r.evalBefore.mate != null && Math.sign(r.evalBefore.mate) === (color === 'w' ? 1 : -1)) missedMates++;
    if (['mistake', 'blunder'].includes(r.cls) && mv.clock != null && base && !raw.time_control.includes('/') && mv.clock < Math.max(15, base * 0.1)) timeTrouble++;
    if (r.cls !== 'inaccuracy' && r.bestUci) {
      const sign = color === 'w' ? 1 : -1;
      const alts = r.evalBefore.lines.filter((l) => r.wpB - winPct(sign * toCp(l.cp, l.mate)) < 3).map((l) => l.uci);
      puzzles.push({
        id: id + '-' + i, fen: mv.before, best: r.bestUci, alts: [...new Set([r.bestUci, ...alts])], played: mv.san,
        bestSan: r.bestSan, pv: r.bestPv, cls: r.cls, route, ply: i + 1, solved: 0, tries: 0,
        title: `${raw.white.username} × ${raw.black.username}`, date: raw.end_time,
      });
    }
  });
  const sums = store.get('sum:' + key, {});
  sums[id] = {
    acc: accuracyFor(results, game, color), oppAcc: accuracyFor(results, game, opp), counts, byPhase, hangs, missedMates, timeTrouble,
    date: raw.end_time, result: api.resultFor(raw, user), opening: api.openingName(raw), color, tc: raw.time_class,
  };
  store.set('sum:' + key, sums);
  const pz = store.get('pz:' + key, []).filter((p) => !p.id.startsWith(id + '-'));
  store.set('pz:' + key, [...puzzles, ...pz].slice(0, 400));
  return results;
}

// ---------- ESTATÍSTICAS ----------
async function renderStatsTab() {
  const body = $('#tabBody');
  body.innerHTML = `<div class="loading"><div class="spinner"></div>Calculando estatísticas…</div>`;
  const nMonths = Math.min(P.reportMonths || 3, P.archives.length);
  let games;
  try { games = (await Promise.all(P.archives.slice(0, nMonths).map((u) => api.getMonth(u)))).flat(); }
  catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!body.isConnected) return;
  renderStats(body, {
    user: P.user, games, nMonths, sums: store.get('sum:' + P.user.toLowerCase(), {}),
    onPeriod: (n) => { P.reportMonths = n; renderStatsTab(); },
  });
}

// ---------- RELATÓRIO ----------
async function renderReport() {
  const body = $('#tabBody');
  body.innerHTML = `<div class="loading"><div class="spinner"></div>Montando relatório…</div>`;
  const nMonths = Math.min(P.reportMonths || 3, P.archives.length);
  let games = [];
  try {
    const months = await Promise.all(P.archives.slice(0, nMonths).map((u) => api.getMonth(u)));
    games = months.flat();
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const u = P.user;
  const tally = () => ({ n: 0, win: 0, loss: 0, draw: 0 });
  const total = tally(), byColor = { w: tally(), b: tally() }, byTc = {}, openings = { w: {}, b: {} };
  const ratingSeries = {};
  games.forEach((g) => {
    const r = api.resultFor(g, u), c = api.myColor(g, u);
    [total, byColor[c], (byTc[g.time_class] ||= tally())].forEach((t) => { t.n++; t[r]++; });
    const on = api.openingName(g);
    const o = (openings[c][on] ||= tally()); o.n++; o[r]++;
    (ratingSeries[g.time_class] ||= []).push([g.end_time, (c === 'w' ? g.white : g.black).rating]);
  });
  const pct = (t) => (t.n ? ((t.win + t.draw / 2) / t.n) * 100 : 0);
  const wdl = (t) => `<div class="wdl"><div class="w" style="flex:${t.win}"></div><div class="d" style="flex:${t.draw}"></div><div class="l" style="flex:${t.loss}"></div></div>
    <div class="small muted">${t.win}V · ${t.draw}E · ${t.loss}D — ${pct(t).toFixed(0)}% de aproveitamento</div>`;
  const openTable = (c) => {
    const rows = Object.entries(openings[c]).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
    if (!rows.length) return '<p class="muted">Sem partidas.</p>';
    return `<table class="tbl"><tr><th>Abertura</th><th>Jogos</th><th>Aproveit.</th><th></th></tr>${rows.map(([n, t]) => {
      const p = pct(t);
      return `<tr><td>${esc(n)}</td><td>${t.n}</td><td class="${p >= 55 ? 'good' : p < 45 ? 'bad' : ''}">${p.toFixed(0)}%</td><td class="wdl-cell">${`<div class="wdl"><div class="w" style="flex:${t.win}"></div><div class="d" style="flex:${t.draw}"></div><div class="l" style="flex:${t.loss}"></div></div>`}</td></tr>`;
    }).join('')}</table>`;
  };
  const weak = [...Object.entries(openings.w).map((x) => [...x, 'brancas']), ...Object.entries(openings.b).map((x) => [...x, 'pretas'])]
    .filter(([, t]) => t.n >= 3).sort((a, b) => pct(a[1]) - pct(b[1])).slice(0, 3);

  // Dados das análises do motor
  const sums = Object.values(store.get('sum:' + u.toLowerCase(), {}));
  const agg = { counts: {}, byPhase: { opening: 0, middlegame: 0, endgame: 0 }, hangs: 0, missedMates: 0, timeTrouble: 0, total: sums.length };
  CLS_ORDER.forEach((c) => (agg.counts[c] = 0));
  let accSum = 0, accN = 0;
  sums.forEach((s) => {
    CLS_ORDER.forEach((c) => (agg.counts[c] += s.counts[c] || 0));
    Object.keys(agg.byPhase).forEach((p) => (agg.byPhase[p] += s.byPhase[p] || 0));
    agg.hangs += s.hangs; agg.missedMates += s.missedMates; agg.timeTrouble += s.timeTrouble;
    if (s.acc != null) { accSum += s.acc; accN++; }
  });
  agg.avgAcc = accN ? accSum / accN : null;
  const tips = studyTips(agg);
  const maxPhase = Math.max(1, ...Object.values(agg.byPhase));

  body.innerHTML = `
  <div class="toolbar card"><span>Período:</span>
    <div class="seg" id="perSeg">${[1, 3, 6, 12].map((n) => `<button data-n="${n}" class="${n === nMonths ? 'on' : ''}">${n} ${n === 1 ? 'mês' : 'meses'}</button>`).join('')}</div>
    <span class="muted">${total.n} partidas</span></div>
  <div class="report-grid">
    <div class="card"><h3>Resultado geral</h3>${wdl(total)}
      <h4>Com brancas</h4>${wdl(byColor.w)}<h4>Com pretas</h4>${wdl(byColor.b)}</div>
    <div class="card"><h3>Por ritmo</h3>${Object.entries(byTc).map(([k, t]) => `<h4>${api.TIME_CLASS[k] || k} <span class="muted">(${t.n})</span></h4>${wdl(t)}`).join('')}</div>
    <div class="card span2"><h3>Evolução do rating</h3><canvas id="ratingChart" height="200"></canvas><div id="ratingLegend" class="legend"></div></div>
    <div class="card"><h3>Aberturas com brancas</h3>${openTable('w')}</div>
    <div class="card"><h3>Aberturas com pretas</h3>${openTable('b')}</div>
    <div class="card span2"><h3>🎯 O que estudar</h3>
      ${weak.length ? `<p><b>Aberturas com pior resultado:</b> ${weak.map(([n, t, c]) => `${esc(n)} (${c}, ${pct(t).toFixed(0)}% em ${t.n} jogos)`).join('; ')}.</p>` : ''}
      ${agg.total ? `<ul class="tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>` : '<p class="muted">Analise algumas partidas (botão <b>⚡ Analisar em lote</b> na aba Partidas) para receber dicas personalizadas baseadas nos seus erros.</p>'}
    </div>
    ${agg.total ? `
    <div class="card"><h3>Partidas analisadas pelo motor: ${agg.total}</h3>
      <div class="big-acc">${agg.avgAcc != null ? agg.avgAcc.toFixed(1) : '—'}<small>precisão média</small></div>
      <table class="tbl cls-tbl">${CLS_ORDER.map((c) => `<tr><td>${clsIcon(c)} ${CLS[c].label}</td><td>${agg.counts[c]}</td></tr>`).join('')}</table></div>
    <div class="card"><h3>Onde você erra (erros + capivaradas)</h3>
      ${Object.entries(agg.byPhase).map(([p, n]) => `<div class="hbar"><span>${PHASE_LABEL[p]}</span><div><div style="width:${(100 * n) / maxPhase}%"></div></div><b>${n}</b></div>`).join('')}
      <p class="small muted">Peças deixadas sem defesa: <b>${agg.hangs}</b> · Mates perdidos: <b>${agg.missedMates}</b> · Erros graves com pouco tempo: <b>${agg.timeTrouble}</b></p></div>` : ''}
  </div>`;
  $('#perSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) { P.reportMonths = +b.dataset.n; renderReport(); } };
  drawRatingChart($('#ratingChart'), ratingSeries);
}

function drawRatingChart(cv, series) {
  const colors = { rapid: '#81b64c', blitz: '#f7c631', bullet: '#e58f2a', daily: '#749bbf' };
  const entries = Object.entries(series).filter(([, s]) => s.length > 1);
  $('#ratingLegend').innerHTML = entries.map(([k]) => `<span><i style="background:${colors[k]}"></i>${api.TIME_CLASS[k] || k}</span>`).join('');
  const dpr = devicePixelRatio || 1;
  const W = cv.clientWidth, H = 200;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  if (!entries.length) { ctx.fillStyle = '#999'; ctx.fillText('Poucos dados para o gráfico.', 10, 20); return; }
  const all = entries.flatMap(([, s]) => s);
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
  const r0 = Math.min(...all.map((p) => p[1])) - 20, r1 = Math.max(...all.map((p) => p[1])) + 20;
  const X = (t) => 40 + ((t - t0) / Math.max(1, t1 - t0)) * (W - 50);
  const Y = (r) => 10 + (1 - (r - r0) / (r1 - r0)) * (H - 30);
  ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.fillStyle = '#8b8987'; ctx.font = '11px system-ui';
  for (let i = 0; i <= 4; i++) {
    const r = r0 + ((r1 - r0) * i) / 4, y = Y(r);
    ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(W - 10, y); ctx.stroke();
    ctx.fillText(Math.round(r), 4, y + 4);
  }
  entries.forEach(([k, s]) => {
    s.sort((a, b) => a[0] - b[0]);
    ctx.strokeStyle = colors[k] || '#fff'; ctx.lineWidth = 2; ctx.beginPath();
    s.forEach(([t, r], i) => (i ? ctx.lineTo(X(t), Y(r)) : ctx.moveTo(X(t), Y(r))));
    ctx.stroke();
  });
}

const clsIcon = (c) => `<span class="cls-ico" style="background:${CLS[c].color}">${CLS[c].sym}</span>`;

// ---------- TREINAR ----------
function renderTraining() {
  const key = 'pz:' + P.user.toLowerCase();
  const all = store.get(key, []);
  const body = $('#tabBody');
  if (!all.length) {
    body.innerHTML = `<div class="empty card"><h2>🧠 Treine com seus próprios erros</h2>
      <p>Quando você analisa partidas, cada erro, capivarada ou oportunidade perdida vira um exercício aqui.</p>
      <a class="btn btn-green" href="#/u/${encodeURIComponent(P.user)}/partidas">Analisar partidas</a></div>`;
    return;
  }
  const pending = all.filter((p) => !p.solved);
  const queue = (pending.length ? pending : all).slice().sort(() => Math.random() - 0.5);
  let idx = 0, attempts = 0, done = false;
  body.innerHTML = `
  <div class="train-layout">
    <div class="board-holder"><div id="tBoard"></div></div>
    <div class="card train-panel">
      <div class="muted small">${all.length - pending.length} de ${all.length} resolvidos</div>
      <div id="tPrompt"></div>
      <div class="train-actions">
        <button id="tHint" class="btn btn-dark">💡 Dica</button>
        <button id="tSol" class="btn btn-dark">Ver solução</button>
        <button id="tNext" class="btn btn-green">Próximo ➜</button>
      </div>
      <div id="tInfo" class="small muted"></div>
    </div>
  </div>`;
  const board = new Board($('#tBoard'), { onMove: onTrainMove });
  function load() {
    const p = queue[idx % queue.length];
    attempts = 0; done = false;
    const turn = p.fen.split(' ')[1];
    board.setOrientation(turn);
    board.set(p.fen, { interactive: true });
    $('#tPrompt').innerHTML = `<div class="coach-msg"><div class="coach-avatar">♞</div><div>
      <h3>${turn === 'w' ? 'Brancas' : 'Pretas'} jogam</h3>
      <p>Na partida você jogou <b>${esc(p.played)}</b> ${clsIcon(p.cls)} ${CLS[p.cls].label.toLowerCase()}. Encontre o melhor lance.</p></div></div>`;
    $('#tInfo').innerHTML = `<a href="${p.route}">${esc(p.title)} · ${fmtDate(p.date)}</a>`;
  }
  function onTrainMove({ uci, san, fen }) {
    const p = queue[idx % queue.length];
    if (done) return;
    attempts++;
    p.tries = (p.tries || 0) + 1;
    if (p.alts.includes(uci)) {
      done = true;
      if (attempts === 1) p.solved = 1;
      board.set(fen, { lastMove: uciToMove(uci), badge: { square: uci.slice(2, 4), cls: 'best' } });
      $('#tPrompt').insertAdjacentHTML('beforeend', `<div class="result-ok">✔ Correto! ${esc(san)}${p.pv?.length ? ` — linha: ${esc(p.pv.join(' '))}` : ''}</div>`);
    } else {
      board.set(fen, { lastMove: uciToMove(uci), badge: { square: uci.slice(2, 4), cls: 'mistake' } });
      setTimeout(() => board.set(p.fen, { interactive: true }), 700);
      toast('Não é esse. Tente de novo!');
    }
    persist(p);
  }
  function persist(p) {
    const list = store.get(key, []);
    const i = list.findIndex((x) => x.id === p.id);
    if (i >= 0) { list[i] = p; store.set(key, list); }
  }
  $('#tHint').onclick = () => {
    const p = queue[idx % queue.length];
    board.set(board.fen, { interactive: true, arrows: [] });
    const img = $(`#tBoard .sq[data-sq="${p.best.slice(0, 2)}"]`);
    img?.classList.add('hint');
    toast('Mova a peça destacada.');
  };
  $('#tSol').onclick = () => {
    const p = queue[idx % queue.length];
    done = true;
    board.set(p.fen, { arrows: [{ ...uciToMove(p.best), color: '#81b64c' }] });
    $('#tPrompt').insertAdjacentHTML('beforeend', `<div class="result-bad">Solução: <b>${esc(p.bestSan)}</b>${p.pv?.length ? ` — ${esc(p.pv.join(' '))}` : ''}</div>`);
  };
  $('#tNext').onclick = () => { idx++; load(); };
  load();
}

// =====================================================================
// PARTIDA (revisão)
// =====================================================================
async function openChessComGame(user, y, m, id) {
  app.innerHTML = `<div class="loading"><div class="spinner"></div>Carregando partida…</div>`;
  try {
    const games = await api.getMonth(api.archiveUrl(user, y, m));
    const raw = games.find((g) => api.gameId(g) === id);
    if (!raw) throw new Error('Partida não encontrada.');
    renderGame({ pgn: raw.pgn, id, user, raw, route: location.hash });
  } catch (e) {
    app.innerHTML = `<div class="empty"><h2>${esc(e.message)}</h2><a class="btn btn-green" href="#/u/${encodeURIComponent(user)}">Voltar</a></div>`;
  }
}

function renderGame({ pgn, id, user, raw, route: gameRoute }) {
  let game;
  try { game = parseGame(pgn); } catch { app.innerHTML = '<div class="empty"><h2>Não foi possível ler o PGN desta partida.</h2></div>'; return; }
  const H = game.headers;
  const white = raw ? raw.white : { username: H.White || 'Brancas', rating: H.WhiteElo || '?' };
  const black = raw ? raw.black : { username: H.Black || 'Pretas', rating: H.BlackElo || '?' };
  const myC = user && raw ? api.myColor(raw, user) : 'w';
  const saved = store.get('an:' + id);
  const S = {
    ply: 0, evals: saved?.evals || [], results: saved ? classifyGame(game, saved.evals) : [],
    depth: saved?.depth || 20, analyzing: false, cancelled: false, variation: null, retry: null,
    showBest: true, liveOn: true, liveData: null, liveFen: null, liveToken: 0, coachAnswer: null,
  };
  const n = game.moves.length;
  const result = H.Result || '*';
  const baseTime = raw?.time_control && !raw.time_control.includes('/') ? +raw.time_control.split('+')[0] : null;

  app.innerHTML = `
  <div class="game-top">
    <a class="btn btn-dark btn-sm" href="${user ? '#/u/' + encodeURIComponent(user) : '#/'}">← Voltar</a>
    <div class="gt-title"><b>${esc(white.username)}</b> (${white.rating}) × <b>${esc(black.username)}</b> (${black.rating})
      <span class="muted">· ${result} ${raw ? '· ' + esc(api.endReason(raw)) + ' · ' + api.timeControlLabel(raw.time_control) + ' · ' + fmtDate(raw.end_time) : ''}</span>
      <div class="muted small">${esc(raw ? api.openingName(raw) : H.Opening || H.ECO || '')}</div></div>
    <button class="btn btn-green btn-sm" id="toStudy">📚 Estudar</button>
    ${raw ? `<a class="btn btn-dark btn-sm" target="_blank" rel="noopener" href="${esc(raw.url)}">Abrir no chess.com ↗</a>` : ''}
  </div>
  <div class="game-layout">
    <section class="board-col">
      <div class="strip" id="stripTop"></div>
      <div class="board-row">
        <div class="evalbar" id="evalbar"><div class="evalfill"></div><span class="evaltext"></span></div>
        <div class="board-holder"><div id="board"></div></div>
      </div>
      <div class="strip" id="stripBottom"></div>
      <div class="controls">
        <button data-a="first" title="Início (↑)">⏮</button>
        <button data-a="prev" title="Anterior (←)">◀</button>
        <button data-a="play" title="Reproduzir">▶︎❚❚</button>
        <button data-a="next" title="Próximo (→)">▶</button>
        <button data-a="last" title="Fim (↓)">⏭</button>
        <button data-a="flip" title="Girar tabuleiro (F)">⇅</button>
      </div>
    </section>
    <aside class="panel">
      <div class="panel-head"><span>⭐ Revisão da partida</span>
        <label class="switch" title="Motor ao vivo"><input type="checkbox" id="liveToggle" checked><span></span> Motor</label>
      </div>
      <div class="panel-body">
        <div id="analyzeBox"></div>
        <div id="coachBox"></div>
        <div id="liveBox"></div>
        <div class="graph-wrap"><canvas id="graph" height="80"></canvas></div>
        <div id="moveList" class="move-list"></div>
        <div id="summaryBox"></div>
      </div>
    </aside>
  </div>`;

  const board = new Board($('#board'), { onMove: onBoardMove });
  board.setOrientation(myC);

  // Envia a partida para a Sala de estudos, com os comentários da análise nos lances importantes
  $('#toStudy').onclick = () => {
    const comments = {};
    S.results.forEach((r, i) => {
      if (!r || ['book', 'best', 'excellent', 'good'].includes(r.cls)) return;
      comments[i + 1] = `${CLS[r.cls].label} (${fmtEval(r.evalAfter.cp, r.evalAfter.mate)}). ${r.isBest ? '' : 'Melhor: ' + r.bestPv.slice(0, 5).join(' ')}`.trim();
    });
    const id = createChapter({
      name: `${white.username} × ${black.username}${raw ? ' · ' + fmtDate(raw.end_time) : ''}`,
      pgn, comments, orientation: board.orientation, source: raw ? 'chess.com' : 'PGN',
    });
    go('#/estudo/c/' + id);
  };

  // ----- caixa de análise -----
  function renderAnalyzeBox() {
    const box = $('#analyzeBox');
    if (S.analyzing) {
      const p = S.prog || { frac: 0, label: 'Carregando o Stockfish…' };
      const el = (Date.now() - S.anStart) / 1000;
      const eta = p.frac > 0.08 ? Math.round((el / p.frac) * (1 - p.frac)) : null;
      box.innerHTML = `<div class="analyze-box"><div>⚡ Stockfish × ${workerCount()} em paralelo · profundidade ${S.depth}</div>
        <div class="small muted">${esc(p.label)}${eta != null ? ` · faltam ~${eta >= 60 ? Math.round(eta / 60) + ' min' : eta + ' s'}` : ''}</div>
        <div class="progress"><div style="width:${100 * p.frac}%"></div></div>
        <button class="btn btn-sm btn-dark" id="cancelAn">Cancelar</button></div>`;
      $('#cancelAn').onclick = () => { S.cancelled = true; stopAll(); };
      return;
    }
    const has = S.results.length && S.results.every(Boolean);
    const inf = S.anInfo;
    const infoTxt = inf ? ` em ${inf.seconds < 60 ? Math.round(inf.seconds) + ' s' : (inf.seconds / 60).toFixed(1) + ' min'}
      <span title="Posições do cache · da nuvem do Lichess · aprofundadas · já decididas (sem aprofundar)">(${[
        inf.cached ? inf.cached + ' do cache' : '', inf.cloud ? inf.cloud + ' da nuvem' : '',
        inf.deep ? inf.deep + ' aprofundadas' : '', inf.skipped ? inf.skipped + ' já decididas' : ''].filter(Boolean).join(' · ')})</span>` : '';
    box.innerHTML = `<div class="analyze-box ${has ? 'compact' : ''}">
      ${has ? `<span class="muted small">Analisada na profundidade ${S.depth}${infoTxt}.</span>` : '<div class="muted">Esta partida ainda não foi analisada.</div>'}
      <div class="row">
        <select id="depthSel">
          <option value="16">Rápida (prof. 16)</option>
          <option value="20">Padrão (prof. 20)</option>
          <option value="24">Profunda (prof. 24)</option>
          <option value="30">Máxima (prof. 30 — lenta)</option>
        </select>
        <button class="btn ${has ? 'btn-dark' : 'btn-green'}" id="runAn">${has ? 'Reanalisar' : '⚡ Analisar partida'}</button>
      </div>
      <div id="depthHint" class="depth-hint"></div></div>`;
    $('#depthSel').value = [16, 20, 24, 30].includes(S.depth) ? String(S.depth) : '20';
    const showHint = () => {
      const d = +$('#depthSel').value;
      $('#depthHint').innerHTML = depthHint(d, game.fens.length);
    };
    $('#depthSel').onchange = showHint;
    showHint();
    $('#runAn').onclick = () => {
      const d = +$('#depthSel').value;
      if (d >= 30 && !confirm(`A profundidade ${d} é muito mais lenta: esta partida pode levar ${estimateMinutes(d, game.fens.length)} para ser analisada. Deseja continuar?`)) return;
      startAnalysis();
    };
  }

  async function startAnalysis() {
    S.depth = +$('#depthSel').value;
    S.analyzing = true; S.cancelled = false; S.evals = []; S.results = []; S.anStart = Date.now(); S.prog = null; S.anInfo = null;
    live.stop();
    renderAnalyzeBox(); renderAll();
    let lastPaint = 0;
    try {
      const out = await runAnalysis(game, S.depth, (p) => {
        S.prog = p; S.evals = p.evals;
        if (Date.now() - lastPaint > 250) { lastPaint = Date.now(); renderAnalyzeBox(); drawGraph(); }
      }, () => S.cancelled || !document.body.contains($('#board')));
      if (!out) { S.analyzing = false; S.evals = []; renderAnalyzeBox(); renderAll(); return; }
      const evals = out.evals;
      S.anInfo = out.info;
      S.evals = evals;
      S.results = finalizeAnalysis({ id, game, evals, depth: S.depth, user, raw, route: gameRoute });
    } catch (e) {
      toast(e.message, 5000);
    }
    S.analyzing = false;
    renderAnalyzeBox(); renderAll();
    toast('Análise concluída!');
  }

  // ----- posição atual -----
  const curFen = () => (S.variation ? (S.variation.idx >= 0 ? S.variation.moves[S.variation.idx].fen : game.fens[S.variation.base]) : game.fens[S.ply]);

  function evalForCurrent() {
    const fen = curFen();
    if (S.liveData && S.liveFen === fen && S.liveData.lines.length) return S.liveData;
    if (!S.variation && S.evals[S.ply]) return S.evals[S.ply];
    return terminalEval(fen);
  }

  function renderBoard() {
    const fen = curFen();
    const opts = { interactive: true, arrows: [] };
    if (S.variation) {
      const v = S.variation.moves[S.variation.idx];
      if (v) opts.lastMove = uciToMove(v.uci);
    } else if (S.ply > 0) {
      const mv = game.moves[S.ply - 1];
      opts.lastMove = mv;
      const r = S.results[S.ply - 1];
      if (r) {
        opts.badge = { square: mv.to, cls: r.cls };
        if (!['best', 'book', 'brilliant', 'great'].includes(r.cls) && r.bestUci && S.showBest)
          opts.arrows.push({ ...uciToMove(r.bestUci), color: '#81b64c', opacity: 0.9 });
      }
    }
    const ev = evalForCurrent();
    if (S.showBest && ev?.lines?.[0] && S.liveFen === fen && S.liveOn)
      opts.arrows.push({ ...uciToMove(ev.lines[0].uci), color: '#4a8fd6', opacity: 0.65 });
    if (S.retry) opts.arrows = [];
    board.set(fen, opts);
    renderEvalBar(ev);
    renderStrips();
  }

  function renderEvalBar(ev) {
    const bar = $('#evalbar');
    let cp = 0, mate = null;
    if (ev) { cp = ev.cp ?? 0; mate = ev.mate; }
    const wp = mate != null ? (mate === 0 ? (cp > 0 ? 100 : 0) : mate > 0 ? 100 : 0) : winPct(cp);
    const fill = $('.evalfill', bar);
    fill.style.height = wp + '%';
    bar.classList.toggle('flipped', board.orientation === 'b');
    const txt = $('.evaltext', bar);
    txt.textContent = ev ? fmtEval(cp, mate).replace('+', '') : '0.0';
    const whiteAhead = wp >= 50;
    txt.className = 'evaltext ' + (whiteAhead ? 'on-white' : 'on-black');
    txt.classList.toggle('at-top', whiteAhead === (board.orientation === 'b'));
  }

  function clockAt(color) {
    let c = null;
    for (let i = 0; i < Math.min(S.ply, n); i++) if (game.moves[i].color === color && game.moves[i].clock != null) c = game.moves[i].clock;
    if (c == null && baseTime) c = baseTime;
    return c;
  }

  function capturedFor(color) {
    // material capturado POR "color" na posição atual
    const fen = curFen().split(' ')[0];
    const count = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const opp = color === 'w' ? 'b' : 'w';
    for (const ch of fen) {
      const isOpp = opp === 'w' ? ch === ch.toUpperCase() : ch === ch.toLowerCase();
      const t = ch.toLowerCase();
      if (isOpp && count[t] != null && /[a-z]/i.test(ch)) count[t]--;
    }
    return Object.entries(count).flatMap(([t, k]) => Array(Math.max(0, k)).fill(t));
  }

  function renderStrips() {
    const top = board.orientation === 'w' ? 'b' : 'w';
    const strip = (c) => {
      const p = c === 'w' ? white : black;
      const turn = curFen().split(' ')[1] === c;
      const caps = capturedFor(c).map((t) => `<img src="${pieceImg(c === 'w' ? 'b' : 'w', t)}">`).join('');
      const acc = S.results.length && S.results.every(Boolean) ? accuracyFor(S.results, game, c) : null;
      return `<div class="sp-avatar ${c}">${esc(p.username[0]?.toUpperCase())}</div>
        <div class="sp-name"><b>${esc(p.username)}</b> <span class="muted">(${p.rating})</span>${acc != null ? `<span class="acc-pill">${acc.toFixed(1)}%</span>` : ''}<div class="caps">${caps}</div></div>
        <div class="clock ${turn && !S.variation ? 'active' : ''} ${c}">${fmtClock(clockAt(c))}</div>`;
    };
    $('#stripTop').innerHTML = strip(top);
    $('#stripBottom').innerHTML = strip(top === 'w' ? 'b' : 'w');
  }

  // ----- treinador -----
  function renderCoach() {
    const box = $('#coachBox');
    if (S.retry) {
      box.innerHTML = `<div class="coach-msg"><div class="coach-avatar">♞</div><div>
        <h3>Tente novamente</h3><p>Encontre um lance melhor que <b>${esc(game.moves[S.retry.ply].san)}</b>.</p>
        <div class="row"><button class="btn btn-sm btn-dark" id="retryHint">💡 Dica</button><button class="btn btn-sm btn-dark" id="retryCancel">Cancelar</button></div></div></div>`;
      $('#retryHint').onclick = () => { $(`#board .sq[data-sq="${S.retry.best.slice(0, 2)}"]`)?.classList.add('hint'); };
      $('#retryCancel').onclick = () => { S.retry = null; S.ply++; renderAll(); };
      return;
    }
    if (S.variation) {
      const v = S.variation;
      const startNum = Math.floor(v.base / 2) + 1;
      const parts = v.moves.map((m, i) => {
        const ply = v.base + i;
        const num = ply % 2 === 0 ? `${Math.floor(ply / 2) + 1}. ` : i === 0 ? `${startNum}… ` : '';
        return `${num}<a data-vi="${i}" class="${i === v.idx ? 'cur' : ''}">${esc(m.san)}</a>`;
      }).join(' ');
      box.innerHTML = `<div class="coach-msg variation"><div class="coach-avatar">♞</div><div><h3>Explorando uma variante</h3>
        <p class="var-line">${parts || '<span class="muted">Faça um lance no tabuleiro.</span>'}</p>
        <button class="btn btn-sm btn-green" id="backToGame">↩ Voltar à partida</button></div></div>`;
      $$('#coachBox [data-vi]').forEach((a) => (a.onclick = () => { S.variation.idx = +a.dataset.vi; renderAll(); }));
      $('#backToGame').onclick = () => { S.variation = null; renderAll(); };
      return;
    }
    if (S.ply === 0) {
      box.innerHTML = `<div class="coach-msg"><div class="coach-avatar">♞</div><div><h3>Vamos revisar!</h3>
        <p>${S.results.length ? 'Use as setas ← → ou clique nos lances. Clique nos ícones do resumo para pular direto para os erros.' : 'Clique em <b>Analisar partida</b> para que o Stockfish avalie cada lance. Você também pode mover as peças para explorar variantes.'}</p></div></div>`;
      return;
    }
    const mv = game.moves[S.ply - 1];
    const r = S.results[S.ply - 1];
    if (!r) {
      box.innerHTML = `<div class="coach-msg"><div class="coach-avatar">♞</div><div><h3>${Math.ceil(S.ply / 2)}${mv.color === 'w' ? '.' : '…'} ${esc(mv.san)}</h3>
        <p class="muted">${S.analyzing ? 'Analisando…' : 'Lance ainda não analisado.'}</p></div></div>`;
      return;
    }
    const c = CLS[r.cls];
    const bad = BAD.includes(r.cls);
    const sign = mv.color === 'w' ? 1 : -1;
    box.innerHTML = `<div class="coach-msg cls-${r.cls}"><div class="coach-avatar">♞</div><div class="grow">
      <h3 style="color:${c.color}">${clsIcon(r.cls)} ${esc(mv.san)} — ${c.label}</h3>
      <p>${esc(r.text)}</p>
      ${r.bestPv.length && !r.isBest ? `<p class="small">Melhor linha: <a class="pv-link" id="bestLine">${esc(r.bestPv.join(' '))}</a></p>` : ''}
      <div class="row wrap">
        ${bad ? '<button class="btn btn-sm btn-green" id="retryBtn">↻ Tentar novamente</button>' : ''}
        ${!r.isBest && r.bestUci ? '<button class="btn btn-sm btn-dark" id="showBestBtn">★ Jogar melhor lance</button>' : ''}
        <button class="btn btn-sm btn-dark" id="askCoach">🤖 Explicar com IA</button>
      </div>
      <div id="coachAnswer" class="coach-answer ${S.coachAnswer?.ply === S.ply ? '' : 'hidden'}">${S.coachAnswer?.ply === S.ply ? formatAnswer(S.coachAnswer.text) : ''}</div>
      <div class="small muted wp">Chance de vitória: ${r.wpB.toFixed(0)}% → ${r.wpA.toFixed(0)}% (${sign > 0 ? 'brancas' : 'pretas'})</div>
    </div></div>`;
    $('#retryBtn') && ($('#retryBtn').onclick = () => {
      const alts = r.evalBefore.lines.filter((l) => r.wpB - winPct(sign * toCp(l.cp, l.mate)) < 3).map((l) => l.uci);
      S.retry = { ply: S.ply - 1, best: r.bestUci, alts: [...new Set([r.bestUci, ...alts])] };
      S.ply = S.ply - 1;
      renderAll();
    });
    const playBest = () => startVariationFromPv(S.ply - 1, r.evalBefore.lines[0]?.pv || [r.bestUci]);
    $('#showBestBtn') && ($('#showBestBtn').onclick = playBest);
    $('#bestLine') && ($('#bestLine').onclick = playBest);
    $('#askCoach').onclick = async () => {
      if (!coachEnabled()) { $('#settingsBtn').click(); return; }
      const ans = $('#coachAnswer');
      ans.classList.remove('hidden');
      ans.innerHTML = '<div class="spinner sm"></div> Pensando…';
      const ply = S.ply;
      try {
        const text = await askCoach({
          fen: mv.before, color: mv.color, san: mv.san, label: c.label,
          evalBefore: fmtEval(r.evalBefore.cp, r.evalBefore.mate), evalAfter: fmtEval(r.evalAfter.cp, r.evalAfter.mate),
          bestSan: r.bestSan, bestPv: r.bestPv,
          replyPv: r.evalAfter.lines?.[0] ? pvToSan(mv.after, r.evalAfter.lines[0].pv, 5) : [],
        });
        S.coachAnswer = { ply, text };
        if (S.ply === ply) $('#coachAnswer').innerHTML = formatAnswer(text);
      } catch (e) {
        if (S.ply === ply) $('#coachAnswer').innerHTML = `<span class="bad">${esc(e.message)}</span>`;
      }
    };
  }

  const formatAnswer = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

  function startVariationFromPv(basePly, pv) {
    const c = new Chess(game.fens[basePly]);
    const moves = [];
    for (const u of pv.slice(0, 10)) {
      try { const m = c.move(uciToMove(u)); moves.push({ san: m.san, uci: u, fen: c.fen() }); } catch { break; }
    }
    S.variation = { base: basePly, moves, idx: 0 };
    renderAll();
  }

  // ----- lances jogados no tabuleiro -----
  function onBoardMove({ uci, san, fen }) {
    if (S.retry) {
      if (S.retry.alts.includes(uci)) {
        toast('✔ Correto! ' + san);
        const base = S.retry.ply;
        S.retry = null;
        S.variation = { base, moves: [{ san, uci, fen }], idx: 0 };
        renderAll();
        $('#coachBox').insertAdjacentHTML('afterbegin', `<div class="result-ok">✔ Muito bem! ${esc(san)} era o caminho.</div>`);
      } else {
        board.set(fen, { lastMove: uciToMove(uci), badge: { square: uci.slice(2, 4), cls: 'mistake' } });
        toast('Não é esse. Tente outro lance.');
        setTimeout(renderBoard, 700);
      }
      return;
    }
    if (!S.variation && S.ply < n && game.moves[S.ply].uci === uci) { S.ply++; renderAll(); return; }
    if (S.variation) {
      const v = S.variation;
      const next = v.moves[v.idx + 1];
      if (next && next.uci === uci) { v.idx++; }
      else { v.moves = v.moves.slice(0, v.idx + 1); v.moves.push({ san, uci, fen }); v.idx = v.moves.length - 1; }
    } else {
      S.variation = { base: S.ply, moves: [{ san, uci, fen }], idx: 0 };
    }
    renderAll();
  }

  // ----- motor ao vivo -----
  function runLive() {
    const box = $('#liveBox');
    const fen = curFen();
    const token = ++S.liveToken;
    if (!S.liveOn) { box.innerHTML = ''; return; }
    if (S.analyzing) { box.innerHTML = '<div class="live muted small">Motor ao vivo pausado durante a análise.</div>'; return; }
    const term = terminalEval(fen);
    if (term) { box.innerHTML = `<div class="live muted small">${term.mate === 0 ? 'Xeque-mate.' : 'Empate.'}</div>`; return; }
    S.liveFen = fen; S.liveData = null;
    box.innerHTML = '<div class="live"><div class="live-head"><span>Stockfish</span><span class="muted small">carregando…</span></div></div>';
    live.stop();
    live.analyse(fen, {
      depth: 30, multipv: 3, isStale: () => token !== S.liveToken,
      onInfo: (lines, depth) => {
        if (token !== S.liveToken) return;
        S.liveData = normalize(fen, { lines });
        renderLive(fen, depth);
        if (depth % 3 === 0 || depth <= 10) { renderEvalBar(S.liveData); if (depth === 10 || depth % 6 === 0) renderBoard(); }
      },
    }).then((res) => {
      if (token !== S.liveToken || !res) return;
      S.liveData = normalize(fen, res);
      renderLive(fen, S.liveData.depth, true);
      renderBoard();
    }).catch((e) => { box.innerHTML = `<div class="live bad small">${esc(e.message)}</div>`; });
  }

  function renderLive(fen, depth, final) {
    const d = S.liveData;
    if (!d) return;
    $('#liveBox').innerHTML = `<div class="live"><div class="live-head"><span>${esc(live.name || 'Stockfish')}</span><span class="muted small">prof. ${depth}${final ? '' : '…'}</span></div>
      ${d.lines.map((l, i) => `<div class="live-line" data-i="${i}"><span class="ev ${(l.mate ?? l.cp) >= 0 ? 'pos' : 'neg'}">${fmtEval(l.cp, l.mate)}</span>
        <span class="pv">${esc(pvToSan(fen, l.pv, 8).join(' '))}</span></div>`).join('')}</div>`;
    $$('#liveBox .live-line').forEach((el) => (el.onclick = () => {
      const l = d.lines[+el.dataset.i];
      const c = new Chess(fen);
      const moves = [];
      for (const u of l.pv.slice(0, 10)) { try { const m = c.move(uciToMove(u)); moves.push({ san: m.san, uci: u, fen: c.fen() }); } catch { break; } }
      if (S.variation) {
        const v = S.variation;
        v.moves = v.moves.slice(0, v.idx + 1).concat(moves);
        v.idx = v.idx + 1;
      } else S.variation = { base: S.ply, moves, idx: 0 };
      renderAll();
    }));
  }

  // ----- lista de lances -----
  function renderMoves() {
    let html = '';
    for (let i = 0; i < n; i += 2) {
      const cell = (k) => {
        const mv = game.moves[k];
        if (!mv) return '<span></span>';
        const r = S.results[k];
        const icon = r && r.cls !== 'best' && r.cls !== 'excellent' && r.cls !== 'good' ? clsIcon(r.cls) : '';
        return `<span class="mv ${S.ply === k + 1 && !S.variation ? 'cur' : ''}" data-p="${k + 1}">${icon}${esc(mv.san)}</span>`;
      };
      html += `<div class="mrow"><span class="num">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</div>`;
    }
    html += `<div class="mrow result"><span></span><span>${result}</span></div>`;
    const list = $('#moveList');
    list.innerHTML = html;
    $$('.mv', list).forEach((el) => (el.onclick = () => { S.variation = null; S.retry = null; S.ply = +el.dataset.p; renderAll(); }));
    const cur = $('.mv.cur', list);
    if (cur) {
      const top = cur.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - 30) list.scrollTop = top - list.clientHeight / 2;
    }
  }

  // ----- resumo -----
  function renderSummary() {
    const box = $('#summaryBox');
    if (!S.results.length || !S.results.every(Boolean)) { box.innerHTML = ''; return; }
    const aw = accuracyFor(S.results, game, 'w'), ab = accuracyFor(S.results, game, 'b');
    const count = (c, col) => S.results.filter((r, i) => r.cls === c && game.moves[i].color === col).length;
    const phases = ['opening', 'middlegame', 'endgame'];
    const phaseAcc = (p, col) => {
      const a = S.results.filter((r, i) => r.phase === p && game.moves[i].color === col).map((r) => r.acc);
      return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    };
    const phaseIcon = (v) => v == null ? '<span class="muted">—</span>' : `<span class="phase-dot" style="background:${v >= 85 ? '#81b64c' : v >= 70 ? '#96af8b' : v >= 55 ? '#f7c631' : v >= 40 ? '#ffa459' : '#fa412d'}">${v.toFixed(0)}</span>`;
    box.innerHTML = `<div class="summary">
      <div class="acc-row">
        <div class="acc-card w"><div class="muted small">${esc(white.username)}</div><div class="acc-num">${aw?.toFixed(1) ?? '—'}</div><div class="small muted">Precisão</div>
          <div class="small">Desempenho ≈ <b>${estimateRating(aw) ?? '—'}</b></div></div>
        <div class="acc-card b"><div class="muted small">${esc(black.username)}</div><div class="acc-num">${ab?.toFixed(1) ?? '—'}</div><div class="small muted">Precisão</div>
          <div class="small">Desempenho ≈ <b>${estimateRating(ab) ?? '—'}</b></div></div>
      </div>
      ${raw?.accuracies ? `<div class="small muted center">Precisão oficial do chess.com: ${raw.accuracies.white.toFixed(1)} × ${raw.accuracies.black.toFixed(1)}</div>` : ''}
      <table class="cls-table">
        ${CLS_ORDER.map((c) => `<tr data-c="${c}"><td class="n w" data-col="w">${count(c, 'w')}</td><td class="lbl">${clsIcon(c)} ${CLS[c].label}</td><td class="n b" data-col="b">${count(c, 'b')}</td></tr>`).join('')}
        <tr class="phase-row"><td colspan="3" class="muted small center">Precisão por fase</td></tr>
        ${phases.map((p) => `<tr><td class="n">${phaseIcon(phaseAcc(p, 'w'))}</td><td class="lbl">${PHASE_LABEL[p]}</td><td class="n">${phaseIcon(phaseAcc(p, 'b'))}</td></tr>`).join('')}
      </table></div>`;
    $$('.cls-table td[data-col]', box).forEach((td) => (td.onclick = () => {
      const c = td.parentElement.dataset.c, col = td.dataset.col;
      const idxs = S.results.map((r, i) => (r.cls === c && game.moves[i].color === col ? i + 1 : -1)).filter((x) => x > 0);
      if (!idxs.length) return;
      const nxt = idxs.find((p) => p > S.ply) ?? idxs[0];
      S.variation = null; S.retry = null; S.ply = nxt; renderAll();
    }));
  }

  // ----- gráfico -----
  function drawGraph() {
    const cv = $('#graph');
    if (!cv) return;
    const dpr = devicePixelRatio || 1;
    const W = cv.clientWidth, Hh = 80;
    cv.width = W * dpr; cv.height = Hh * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#403d39'; ctx.fillRect(0, 0, W, Hh);
    const pts = game.fens.length;
    const X = (i) => (i / Math.max(1, pts - 1)) * W;
    const vals = S.evals.map((e) => (e ? (e.mate != null ? (e.mate > 0 || (e.mate === 0 && e.cp > 0) ? 100 : 0) : winPct(e.cp)) : null));
    if (vals.some((v) => v != null)) {
      ctx.beginPath(); ctx.moveTo(0, Hh);
      vals.forEach((v, i) => { if (v != null) ctx.lineTo(X(i), Hh - (v / 100) * Hh); });
      const lastI = vals.reduce((a, v, i) => (v != null ? i : a), 0);
      ctx.lineTo(X(lastI), Hh); ctx.closePath();
      ctx.fillStyle = '#f4f4f4'; ctx.fill();
    }
    ctx.strokeStyle = 'rgba(128,128,128,.6)'; ctx.beginPath(); ctx.moveTo(0, Hh / 2); ctx.lineTo(W, Hh / 2); ctx.stroke();
    S.results.forEach((r, i) => {
      if (!r || !['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(r.cls)) return;
      const v = vals[i + 1]; if (v == null) return;
      ctx.fillStyle = CLS[r.cls].color; ctx.beginPath(); ctx.arc(X(i + 1), Hh - (v / 100) * Hh, 3.5, 0, 7); ctx.fill();
    });
    const cx = X(S.variation ? S.variation.base : S.ply);
    ctx.strokeStyle = '#81b64c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, Hh); ctx.stroke();
  }
  $('#graph').onclick = (e) => {
    const r = e.target.getBoundingClientRect();
    S.variation = null; S.retry = null;
    S.ply = Math.round(((e.clientX - r.left) / r.width) * n);
    renderAll();
  };

  // ----- navegação -----
  function nav(a) {
    S.retry = null;
    if (S.variation) {
      const v = S.variation;
      if (a === 'next' && v.idx < v.moves.length - 1) v.idx++;
      else if (a === 'prev') { if (v.idx >= 0) v.idx--; else { S.variation = null; S.ply = v.base; } }
      else if (a === 'first' || a === 'last') { S.ply = v.base; S.variation = null; if (a === 'first') S.ply = 0; else S.ply = n; }
      renderAll(); return;
    }
    if (a === 'next') S.ply = Math.min(n, S.ply + 1);
    if (a === 'prev') S.ply = Math.max(0, S.ply - 1);
    if (a === 'first') S.ply = 0;
    if (a === 'last') S.ply = n;
    renderAll();
  }
  let playTimer = null;
  $('.controls').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'flip') { board.flip(); renderAll(); return; }
    if (a === 'play') {
      if (playTimer) { clearInterval(playTimer); playTimer = null; return; }
      playTimer = setInterval(() => { if (S.ply >= n) { clearInterval(playTimer); playTimer = null; } else nav('next'); }, 900);
      return;
    }
    nav(a);
  };
  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const map = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', ArrowDown: 'last' };
    if (map[e.key]) { e.preventDefault(); nav(map[e.key]); }
    if (e.key === 'f' || e.key === 'F') { board.flip(); renderAll(); }
  };
  document.addEventListener('keydown', onKey);
  $('#liveToggle').onchange = (e) => { S.liveOn = e.target.checked; if (!S.liveOn) live.stop(); renderAll(); };
  const onResize = () => drawGraph();
  window.addEventListener('resize', onResize);
  cleanup = () => {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    if (playTimer) clearInterval(playTimer);
    if (S.analyzing) stopAll();
    S.cancelled = true; S.liveToken++;
    live.stop();
  };

  let lastLiveFen = null;
  function renderAll() {
    renderBoard(); renderCoach(); renderMoves(); renderSummary(); drawGraph();
    const fen = curFen();
    if (fen !== lastLiveFen || !S.liveData) { lastLiveFen = fen; runLive(); }
  }
  renderAnalyzeBox();
  renderAll();
}

route();
