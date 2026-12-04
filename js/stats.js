// Aba Estatísticas: números detalhados das partidas (API do chess.com) + dados das análises do motor.
import * as api from './api.js';
import { CLS, CLS_ORDER } from './analysis.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const TERM = {
  checkmated: 'Xeque-mate', resigned: 'Abandono', timeout: 'Tempo', abandoned: 'Desistência',
  agreed: 'Acordo', repetition: 'Repetição', stalemate: 'Afogamento', insufficient: 'Material insuf.',
  '50move': '50 lances', timevsinsufficient: 'Tempo × mat. insuf.',
};

const tally = () => ({ n: 0, win: 0, loss: 0, draw: 0 });
const add = (t, r) => { t.n++; t[r]++; };
const score = (t) => (t.n ? (t.win + t.draw / 2) / t.n : 0);
const pct = (t) => (score(t) * 100).toFixed(0) + '%';
const scoreColor = (s) => (s >= 0.6 ? '#81b64c' : s >= 0.5 ? '#a3c26b' : s >= 0.4 ? '#f7c631' : s >= 0.3 ? '#ffa459' : '#fa412d');

function wdlBar(t) {
  return `<div class="wdl"><div class="w" style="flex:${t.win}"></div><div class="d" style="flex:${t.draw}"></div><div class="l" style="flex:${t.loss}"></div></div>`;
}
function rowsTable(rows, first = '') {
  return `<table class="tbl stat-tbl"><tr><th>${first}</th><th>Jogos</th><th>V/E/D</th><th>Aprov.</th><th class="hide-sm"></th></tr>
    ${rows.filter(([, t]) => t.n).map(([l, t]) => `<tr><td>${l}</td><td>${t.n}</td><td class="nowrap">${t.win}/${t.draw}/${t.loss}</td>
      <td style="color:${scoreColor(score(t))};font-weight:700">${pct(t)}</td><td class="wdl-cell hide-sm">${wdlBar(t)}</td></tr>`).join('')}</table>`;
}
function columns(buckets, labels) {
  const max = Math.max(1, ...buckets.map((t) => t.n));
  return `<div class="cols">${buckets.map((t, i) => `<div class="col" title="${labels[i]}: ${t.n} jogos, ${pct(t)}">
      <div class="col-bar" style="height:${(100 * t.n) / max}%;background:${t.n ? scoreColor(score(t)) : 'transparent'}"></div>
      <span>${labels[i]}</span></div>`).join('')}</div>
    <div class="small muted">Altura = nº de partidas · cor = aproveitamento (verde bom, vermelho ruim)</div>`;
}
function kpi(label, value, sub = '') {
  return `<div class="kpi"><div class="kpi-v">${value}</div><div class="kpi-l">${label}</div>${sub ? `<div class="kpi-s">${sub}</div>` : ''}</div>`;
}

function movesOf(pgn) {
  const body = (pgn.split(/\n\n/).slice(1).join(' ') || '').replace(/\{[^}]*\}/g, ' ').replace(/\d+\.\.\./g, ' ');
  return body.split(/\s+/).filter((t) => t && !/^\d+\.$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).map((t) => t.replace(/^\d+\./, ''));
}
function clocksOf(pgn) {
  return [...pgn.matchAll(/%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)/g)].map((m) => +m[1] * 3600 + +m[2] * 60 + +m[3]);
}

export function renderStats(body, { user, games, sums, nMonths, onPeriod }) {
  if (!games.length) { body.innerHTML = '<div class="empty">Sem partidas no período.</div>'; return; }
  games = games.slice().sort((a, b) => a.end_time - b.end_time);
  const total = tally(), byHour = Array.from({ length: 24 }, tally), byDay = Array.from({ length: 7 }, tally);
  const byDiff = {}, byLen = {}, byTc = {}, winTerm = {}, lossTerm = {}, firstW = {}, vsE4 = {}, vsD4 = {}, opps = {};
  let oppSum = 0, expSum = 0, myRatingFirst = {}, myRatingLast = {}, bestWin = null;
  let streak = 0, bestStreak = 0, curType = null, curLen = 0, worstLoseStreak = 0, loseStreak = 0;
  let timeLeftWin = [], timeLeftLoss = [], flagged = 0, flaggedWinning = 0, upsets = 0;
  const diffBuckets = [[-Infinity, -200, '< −200'], [-200, -100, '−200 a −100'], [-100, 0, '−100 a 0'], [0, 100, '0 a +100'], [100, 200, '+100 a +200'], [200, Infinity, '> +200']];
  const lenBuckets = [[0, 20, 'até 20'], [21, 30, '21–30'], [31, 40, '31–40'], [41, 60, '41–60'], [61, 999, '60+']];

  games.forEach((g) => {
    const r = api.resultFor(g, user), c = api.myColor(g, user);
    const me = c === 'w' ? g.white : g.black, op = c === 'w' ? g.black : g.white;
    add(total, r);
    const d = new Date(g.end_time * 1000);
    add(byHour[d.getHours()], r); add(byDay[d.getDay()], r);
    add(byTc[g.time_class] ||= tally(), r);
    const diff = op.rating - me.rating;
    const db = diffBuckets.find(([a, b]) => diff >= a && diff < b)[2];
    add(byDiff[db] ||= tally(), r);
    oppSum += op.rating;
    expSum += 1 / (1 + 10 ** (-(me.rating - op.rating) / 400));
    if (r === 'win' && diff >= 100) upsets++;
    if (r === 'win' && (!bestWin || op.rating > bestWin.rating)) bestWin = { rating: op.rating, name: op.username, url: g.url };
    myRatingFirst[g.time_class] ??= me.rating; myRatingLast[g.time_class] = me.rating;
    const mv = movesOf(g.pgn);
    const full = Math.ceil(mv.length / 2);
    add(byLen[lenBuckets.find(([a, b]) => full >= a && full <= b)[2]] ||= tally(), r);
    if (r === 'win') { winTerm[TERM[op.result] || op.result] = (winTerm[TERM[op.result] || op.result] || 0) + 1; }
    if (r === 'loss') { lossTerm[TERM[me.result] || me.result] = (lossTerm[TERM[me.result] || me.result] || 0) + 1; }
    if (c === 'w' && mv[0]) add(firstW[mv[0]] ||= tally(), r);
    if (c === 'b' && mv[0] === 'e4' && mv[1]) add(vsE4[mv[1]] ||= tally(), r);
    if (c === 'b' && mv[0] === 'd4' && mv[1]) add(vsD4[mv[1]] ||= tally(), r);
    const o = (opps[op.username] ||= { ...tally(), rating: op.rating }); add(o, r); o.rating = op.rating;
    // tempo
    if (!g.time_control.includes('/')) {
      const cl = clocksOf(g.pgn).filter((_, i) => i % 2 === (c === 'w' ? 0 : 1));
      const last = cl[cl.length - 1];
      const base = +g.time_control.split('+')[0];
      if (last != null && base) (r === 'win' ? timeLeftWin : r === 'loss' ? timeLeftLoss : []).push(last / base);
      if (r === 'loss' && me.result === 'timeout') flagged++;
    }
    // sequências
    if (r === 'win') { streak++; bestStreak = Math.max(bestStreak, streak); } else streak = 0;
    if (r === 'loss') { loseStreak++; worstLoseStreak = Math.max(worstLoseStreak, loseStreak); } else loseStreak = 0;
    if (r === curType) curLen++; else { curType = r; curLen = 1; }
  });

  const perf = Math.round(oppSum / total.n + (400 * (total.win - total.loss)) / total.n);
  const actual = total.win + total.draw / 2;
  const avgPct = (a) => (a.length ? Math.round((100 * a.reduce((x, y) => x + y, 0)) / a.length) + '%' : '—');
  const top = (obj, n = 6) => Object.entries(obj).sort((a, b) => b[1].n - a[1].n).slice(0, n);
  const termList = (obj, color) => {
    const tot = Object.values(obj).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
      `<div class="hbar"><span>${k}</span><div><div style="width:${(100 * v) / tot}%;background:${color}"></div></div><b>${v}</b></div>`).join('') || '<p class="muted">—</p>';
  };
  const ratingDelta = Object.keys(myRatingLast).map((k) => {
    const dlt = myRatingLast[k] - myRatingFirst[k];
    return `${api.TIME_CLASS[k] || k}: <b style="color:${dlt >= 0 ? '#81b64c' : '#fa412d'}">${dlt >= 0 ? '+' : ''}${dlt}</b>`;
  }).join(' · ');
  const curLabel = { win: ['vitória', 'vitórias'], loss: ['derrota', 'derrotas'], draw: ['empate', 'empates'] }[curType][curLen === 1 ? 0 : 1];

  // ----- dados do motor -----
  const an = Object.values(sums).sort((a, b) => a.date - b.date);
  let engineHtml = '';
  if (an.length) {
    const accBy = (f) => { const a = an.filter(f).map((s) => s.acc).filter((x) => x != null); return a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '—'; };
    const per = (k) => (an.reduce((a, s) => a + (s.counts[k] || 0), 0) / an.length).toFixed(2);
    engineHtml = `
    <div class="card span2"><h3>📈 Precisão ao longo do tempo <span class="muted small">(${an.length} partidas analisadas)</span></h3>
      <canvas id="accChart" height="180"></canvas></div>
    <div class="card"><h3>Precisão média</h3>
      <div class="kpis">${kpi('Vitórias', accBy((s) => s.result === 'win'))}${kpi('Empates', accBy((s) => s.result === 'draw'))}${kpi('Derrotas', accBy((s) => s.result === 'loss'))}</div>
      <div class="kpis">${kpi('Com brancas', accBy((s) => s.color === 'w'))}${kpi('Com pretas', accBy((s) => s.color === 'b'))}${kpi('Adversários', (an.reduce((a, s) => a + (s.oppAcc || 0), 0) / an.length).toFixed(1))}</div></div>
    <div class="card"><h3>Média por partida</h3>
      <table class="tbl cls-tbl">${CLS_ORDER.map((c) => `<tr><td><span class="cls-ico" style="background:${CLS[c].color}">${CLS[c].sym}</span> ${CLS[c].label}</td><td>${per(c)}</td></tr>`).join('')}</table></div>`;
  }

  body.innerHTML = `
  <div class="toolbar card"><span>Período:</span>
    <div class="seg" id="statSeg">${[1, 3, 6, 12].map((n) => `<button data-n="${n}" class="${n === nMonths ? 'on' : ''}">${n} ${n === 1 ? 'mês' : 'meses'}</button>`).join('')}</div></div>
  <div class="kpis big">
    ${kpi('Partidas', total.n, `${total.win}V · ${total.draw}E · ${total.loss}D`)}
    ${kpi('Aproveitamento', pct(total), `esperado ${((100 * expSum) / total.n).toFixed(0)}% pelo rating`)}
    ${kpi('Performance', perf, `rival médio ${Math.round(oppSum / total.n)}`)}
    ${kpi('Saldo vs esperado', (actual - expSum >= 0 ? '+' : '') + (actual - expSum).toFixed(1), 'pontos acima/abaixo do previsto')}
    ${kpi('Maior sequência', bestStreak + ' V', `pior: ${worstLoseStreak} D seguidas`)}
    ${kpi('Sequência atual', curLen + ' ' + curLabel, ratingDelta)}
  </div>
  <div class="report-grid">
    <div class="card span2"><h3>🕐 Desempenho por horário</h3>${columns(byHour, byHour.map((_, i) => String(i)))}</div>
    <div class="card"><h3>📅 Por dia da semana</h3>${columns(byDay, DAYS)}</div>
    <div class="card"><h3>⚖️ Por diferença de rating</h3><p class="small muted">Rating do adversário − o seu</p>
      ${rowsTable(diffBuckets.map(([, , l]) => [l, byDiff[l] || tally()]))}
      <p class="small">Vitórias contra quem tinha +100 ou mais: <b>${upsets}</b>${bestWin ? ` · Melhor vitória: <a href="${esc(bestWin.url)}" target="_blank" rel="noopener"><b>${esc(bestWin.name)}</b> (${bestWin.rating})</a>` : ''}</p></div>
    <div class="card"><h3>🏁 Como você vence</h3>${termList(winTerm, '#81b64c')}<h3>Como você perde</h3>${termList(lossTerm, '#fa412d')}</div>
    <div class="card"><h3>⏱ Relógio</h3>
      <div class="kpis">${kpi('Tempo restante nas vitórias', avgPct(timeLeftWin))}${kpi('Tempo restante nas derrotas', avgPct(timeLeftLoss))}${kpi('Derrotas por tempo', flagged, total.loss ? Math.round((100 * flagged) / total.loss) + '% das derrotas' : '')}</div>
      <p class="small muted">${flagged / Math.max(1, total.loss) > 0.3 ? '⚠️ Muitas derrotas por tempo: jogue a abertura mais rápido ou use ritmos com incremento.' : 'Bom controle do relógio.'}</p></div>
    <div class="card"><h3>📏 Por duração da partida</h3>${rowsTable(lenBuckets.map(([, , l]) => [l + ' lances', byLen[l] || tally()]))}</div>
    <div class="card"><h3>♙ Primeiro lance de brancas</h3>${rowsTable(top(firstW), 'Lance')}</div>
    <div class="card"><h3>♟ De pretas contra 1.e4 / 1.d4</h3>${rowsTable([...top(vsE4, 4).map(([k, t]) => ['1.e4 ' + k, t]), ...top(vsD4, 4).map(([k, t]) => ['1.d4 ' + k, t])], 'Resposta')}</div>
    <div class="card"><h3>Por ritmo</h3>${rowsTable(Object.entries(byTc).map(([k, t]) => [api.TIME_CLASS[k] || k, t]))}</div>
    <div class="card"><h3>👥 Adversários mais frequentes</h3>${rowsTable(top(opps, 8).map(([k, t]) => [`${esc(k)} <span class="muted">(${t.rating})</span>`, t]), 'Jogador')}</div>
    ${engineHtml || `<div class="card span2"><p class="muted">Analise partidas com o motor (aba Partidas → ⚡ Analisar em lote) para ver aqui também a evolução da sua precisão e a média de erros por partida.</p></div>`}
  </div>`;
  body.querySelector('#statSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) onPeriod(+b.dataset.n); };
  if (an.length) drawAcc(body.querySelector('#accChart'), an);
}

function drawAcc(cv, an) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = 180;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
  const pts = an.filter((s) => s.acc != null);
  const X = (i) => 34 + (i / Math.max(1, pts.length - 1)) * (W - 44);
  const Y = (v) => 10 + (1 - v / 100) * (H - 30);
  ctx.font = '11px system-ui'; ctx.fillStyle = '#8b8987'; ctx.strokeStyle = 'rgba(255,255,255,.08)';
  [0, 25, 50, 75, 100].forEach((v) => { ctx.beginPath(); ctx.moveTo(34, Y(v)); ctx.lineTo(W - 10, Y(v)); ctx.stroke(); ctx.fillText(v, 6, Y(v) + 4); });
  pts.forEach((s, i) => {
    ctx.fillStyle = s.result === 'win' ? '#81b64c' : s.result === 'loss' ? '#fa412d' : '#8b8987';
    ctx.beginPath(); ctx.arc(X(i), Y(s.acc), 3.5, 0, 7); ctx.fill();
  });
  // média móvel de 5 partidas
  ctx.strokeStyle = '#f7c631'; ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach((_, i) => {
    const win = pts.slice(Math.max(0, i - 4), i + 1);
    const m = win.reduce((a, s) => a + s.acc, 0) / win.length;
    i ? ctx.lineTo(X(i), Y(m)) : ctx.moveTo(X(i), Y(m));
  });
  ctx.stroke();
  ctx.fillStyle = '#cfcdca'; ctx.fillText('● vitória  ● derrota  — média móvel (5)', W - 230, H - 4);
}
