// Sala de estudos: capítulos com árvore de variantes e comentários, motor ao vivo,
// explorador de aberturas (Mestres / Lichess) e explorador do repertório de QUALQUER jogador do chess.com.
import { Chess } from './lib.js';
import { Board } from './board.js';
import * as api from './api.js';
import { normalize, terminalEval, fmtEval, winPct, uciToMove, pvToSan, parseGame } from './analysis.js';

const KEY = 'study.v1';
const START = new Chess().fen();
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const fenKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

// ======================= armazenamento =======================
export function loadStudy() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { chapters: [], current: null }; } catch { return { chapters: [], current: null }; }
}
function saveStudy(st) {
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { alert('Sem espaço no navegador para salvar o estudo. Exclua capítulos antigos.'); }
}

// ======================= árvore de lances =======================
function newTree(fen) { return { root: 'r', nodes: { r: { id: 'r', parent: null, fen, children: [], comment: '' } } }; }

function addMove(tree, parentId, mv) {
  const p = tree.nodes[parentId];
  const ex = p.children.find((id) => tree.nodes[id].uci === mv.uci);
  if (ex) return ex;
  const id = uid();
  tree.nodes[id] = { id, parent: parentId, san: mv.san, uci: mv.uci, fen: mv.fen, children: [], comment: '' };
  p.children.push(id);
  return id;
}

function addUciLine(tree, parentId, ucis) {
  const c = new Chess(tree.nodes[parentId].fen);
  let cur = parentId, first = null;
  for (const u of ucis) {
    try {
      const m = c.move(uciToMove(u));
      cur = addMove(tree, cur, { san: m.san, uci: u, fen: c.fen() });
      first ??= cur;
    } catch { break; }
  }
  return first;
}

function stripVariations(pgn) {
  let s = pgn, prev;
  do { prev = s; s = s.replace(/\([^()]*\)/g, ''); } while (s !== prev);
  return s.replace(/\$\d+/g, '');
}

/** Cria um capítulo a partir de PGN ou FEN. comments: { [ply]: texto } */
export function createChapter({ name, pgn = null, fen = null, comments = {}, orientation = 'w', source = '' }) {
  const st = loadStudy();
  let tree;
  if (pgn) {
    const g = parseGame(stripVariations(pgn));
    tree = newTree(g.fens[0]);
    let cur = 'r';
    g.moves.forEach((m, i) => {
      cur = addMove(tree, cur, { san: m.san, uci: m.uci, fen: m.after });
      if (comments[i + 1]) tree.nodes[cur].comment = comments[i + 1];
    });
  } else {
    new Chess(fen || START); // valida
    tree = newTree(fen || START);
  }
  const ch = { id: uid(), name: name || 'Capítulo ' + (st.chapters.length + 1), tree, orientation, source, created: Date.now() };
  st.chapters.unshift(ch);
  st.current = ch.id;
  saveStudy(st);
  return ch.id;
}

function chapterPgn(ch) {
  const t = ch.tree, root = t.nodes[t.root];
  const moveStr = (n, force) => {
    const pf = t.nodes[n.parent].fen.split(' ');
    const num = pf[5];
    return pf[1] === 'w' ? `${num}. ${n.san}` : force ? `${num}... ${n.san}` : n.san;
  };
  const cm = (n) => (n.comment ? ` {${n.comment.replace(/[{}]/g, '')}}` : '');
  const line = (id, force) => {
    const node = t.nodes[id];
    if (!node.children.length) return '';
    const [main, ...vars] = node.children.map((c) => t.nodes[c]);
    let s = moveStr(main, force) + cm(main);
    for (const v of vars) {
      const rest = line(v.id, !!v.comment);
      s += ` (${moveStr(v, true)}${cm(v)}${rest ? ' ' + rest : ''})`;
    }
    const rest = line(main.id, vars.length > 0 || !!main.comment);
    return s + (rest ? ' ' + rest : '');
  };
  const headers = [`[Event "${ch.name.replace(/"/g, "'")}"]`, `[Site "XadrezPro"]`, `[Result "*"]`];
  if (root.fen !== START) headers.push('[SetUp "1"]', `[FEN "${root.fen}"]`);
  return headers.join('\n') + '\n\n' + (root.comment ? `{${root.comment}} ` : '') + line(t.root, false) + ' *';
}

// ======================= exploradores =======================
async function explorerLichess(kind, fen) {
  const enc = encodeURIComponent(fen);
  const url = kind === 'masters'
    ? `https://explorer.lichess.ovh/masters?moves=12&topGames=0&fen=${enc}`
    : `https://explorer.lichess.ovh/lichess?variant=standard&speeds=blitz,rapid,classical&ratings=1600,1800,2000,2200,2500&moves=12&topGames=0&recentGames=0&fen=${enc}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status === 401 ? 'O explorador do Lichess pediu login (indisponível sem conta).' : 'Explorador indisponível (' + r.status + ').');
  const j = await r.json();
  return {
    opening: j.opening?.name || '',
    moves: (j.moves || []).map((m) => ({ san: m.san, uci: m.uci, n: m.white + m.draws + m.black, w: m.white, d: m.draws, b: m.black, avg: m.averageRating })),
  };
}

const playerIndexCache = new Map();
async function buildPlayerIndex(user, months, onProgress) {
  const key = user.toLowerCase() + '|' + months;
  if (playerIndexCache.has(key)) return playerIndexCache.get(key);
  const archives = (await api.getArchives(user)).slice(-months);
  const games = [];
  for (const [i, url] of archives.entries()) {
    onProgress(`Baixando partidas (${i + 1}/${archives.length})…`);
    const list = await api.getMonth(url);
    const [y, m] = url.split('/').slice(-2);
    list.forEach((g) => games.push({ g, y, m }));
  }
  const idx = { w: new Map(), b: new Map(), games: games.length };
  for (let k = 0; k < games.length; k++) {
    if (k % 25 === 0) { onProgress(`Indexando partidas ${k}/${games.length}…`); await new Promise((r) => setTimeout(r)); }
    const { g, y, m } = games[k];
    const color = api.myColor(g, user);
    const res = api.resultFor(g, user);
    let pg;
    try { pg = parseGame(g.pgn); } catch { continue; }
    const ref = { id: api.gameId(g), y, m, w: g.white.username, wr: g.white.rating, b: g.black.username, br: g.black.rating, res, t: g.end_time, tc: g.time_class };
    pg.moves.slice(0, 30).forEach((mv) => {
      const map = idx[color];
      const fk = fenKey(mv.before);
      let e = map.get(fk);
      if (!e) { e = { moves: new Map(), games: [] }; map.set(fk, e); }
      let s = e.moves.get(mv.san);
      if (!s) { s = { san: mv.san, uci: mv.uci, n: 0, win: 0, draw: 0, loss: 0 }; e.moves.set(mv.san, s); }
      s.n++; s[res]++;
      if (e.games.length < 300) e.games.push(ref);
    });
  }
  playerIndexCache.set(key, idx);
  return idx;
}

// ======================= tela =======================
export function renderStudy(app, { sub, arg, live, toast, setCleanup, go }) {
  const st = loadStudy();
  if (sub === 'c' && arg && st.chapters.some((c) => c.id === arg)) st.current = arg;
  if (!st.chapters.length) { createChapter({ name: 'Análise livre' }); return renderStudy(app, { sub, arg: null, live, toast, setCleanup, go }); }
  if (!st.chapters.some((c) => c.id === st.current)) st.current = st.chapters[0].id;
  saveStudy(st);

  const S = {
    st, ch: st.chapters.find((c) => c.id === st.current), cur: 'r', tab: sub === 'p' ? 'explorer' : 'moves',
    exSource: sub === 'p' ? 'player' : 'masters', exUser: sub === 'p' ? arg : (localStorage.getItem('study.exUser') || ''), exColor: 'w', exMonths: 3,
    liveToken: 0, liveData: null, liveFen: null, liveOn: true,
  };
  const save = () => saveStudy(S.st);
  const node = () => S.ch.tree.nodes[S.cur];

  app.innerHTML = `
  <div class="game-top">
    <a class="btn btn-dark btn-sm" href="#/">← Início</a>
    <div class="gt-title"><b>📚 Sala de estudos</b> <span class="muted">· <span id="chName"></span></span></div>
    <button class="btn btn-dark btn-sm" id="chRename">✎ Renomear</button>
  </div>
  <div class="game-layout">
    <section class="board-col">
      <div class="board-row">
        <div class="evalbar" id="sEvalbar"><div class="evalfill"></div><span class="evaltext"></span></div>
        <div class="board-holder"><div id="sBoard"></div></div>
      </div>
      <div class="opening-name small muted" id="sOpening"></div>
      <div class="controls" id="sControls">
        <button data-a="first">⏮</button><button data-a="prev">◀</button><button data-a="next">▶</button><button data-a="last">⏭</button><button data-a="flip">⇅</button>
      </div>
    </section>
    <aside class="panel">
      <div class="panel-head"><span>📚 Estudo</span><label class="switch"><input type="checkbox" id="sLive" checked><span></span> Motor</label></div>
      <div class="study-tabs" id="sTabs">
        <button data-t="moves">Lances</button><button data-t="explorer">Explorador</button><button data-t="chapters">Capítulos</button>
      </div>
      <div class="panel-body" id="sBody"></div>
    </aside>
  </div>`;

  const board = new Board($('#sBoard'), { onMove });
  board.setOrientation(S.ch.orientation || 'w');

  function onMove({ uci, san, fen }) {
    S.cur = addMove(S.ch.tree, S.cur, { san, uci, fen });
    save(); renderAll();
  }

  // ---------- navegação ----------
  function nav(a) {
    const t = S.ch.tree;
    if (a === 'prev' && node().parent) S.cur = node().parent;
    if (a === 'next' && node().children.length) S.cur = node().children[0];
    if (a === 'first') S.cur = t.root;
    if (a === 'last') while (t.nodes[S.cur].children.length) S.cur = t.nodes[S.cur].children[0];
    if (a === 'flip') { board.flip(); S.ch.orientation = board.orientation; save(); }
    renderAll();
  }
  $('#sControls').onclick = (e) => { const b = e.target.closest('button'); if (b) nav(b.dataset.a); };
  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const map = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', ArrowDown: 'last' };
    if (map[e.key]) { e.preventDefault(); nav(map[e.key]); }
    if (e.key === 'f') nav('flip');
  };
  document.addEventListener('keydown', onKey);
  $('#sTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.tab = b.dataset.t; renderPanel(); } };
  $('#sLive').onchange = (e) => { S.liveOn = e.target.checked; if (!S.liveOn) { live.stop(); S.liveToken++; } renderAll(); };
  $('#chRename').onclick = () => {
    const n = prompt('Nome do capítulo:', S.ch.name);
    if (n) { S.ch.name = n.trim(); save(); renderAll(); }
  };
  setCleanup(() => { document.removeEventListener('keydown', onKey); S.liveToken++; live.stop(); });

  // ---------- tabuleiro + barra ----------
  function renderBoard() {
    const n = node();
    const opts = { interactive: true, arrows: [] };
    if (n.uci) opts.lastMove = uciToMove(n.uci);
    const ev = S.liveFen === n.fen ? S.liveData : null;
    if (ev?.lines?.[0]) opts.arrows.push({ ...uciToMove(ev.lines[0].uci), color: '#4a8fd6', opacity: 0.7 });
    board.set(n.fen, opts);
    renderEvalBar(ev || terminalEval(n.fen));
    $('#chName').textContent = S.ch.name;
  }
  function renderEvalBar(ev) {
    const bar = $('#sEvalbar');
    const cp = ev?.cp ?? 0, mate = ev?.mate ?? null;
    const wp = mate != null ? (mate === 0 ? (cp > 0 ? 100 : 0) : mate > 0 ? 100 : 0) : winPct(cp);
    $('.evalfill', bar).style.height = wp + '%';
    bar.classList.toggle('flipped', board.orientation === 'b');
    const txt = $('.evaltext', bar);
    txt.textContent = ev ? fmtEval(cp, mate).replace('+', '') : '';
    txt.className = 'evaltext ' + (wp >= 50 ? 'on-white' : 'on-black');
    txt.classList.toggle('at-top', (wp >= 50) === (board.orientation === 'b'));
  }

  // ---------- motor ao vivo ----------
  function runLive() {
    const fen = node().fen;
    const token = ++S.liveToken;
    S.liveFen = fen; S.liveData = null;
    if (!S.liveOn || terminalEval(fen)) { renderLiveBox(); return; }
    live.stop();
    live.analyse(fen, {
      depth: 30, multipv: 3, isStale: () => token !== S.liveToken,
      onInfo: (lines, depth) => {
        if (token !== S.liveToken) return;
        S.liveData = normalize(fen, { lines }); S.liveData.depth = depth;
        renderLiveBox();
        if (depth % 4 === 0) renderBoard();
      },
    }).then((res) => {
      if (token !== S.liveToken || !res) return;
      S.liveData = normalize(fen, res);
      renderLiveBox(true); renderBoard();
    }).catch((e) => toast(e.message));
  }
  function renderLiveBox(final) {
    const box = $('#sLiveBox');
    if (!box) return;
    if (!S.liveOn) { box.innerHTML = ''; return; }
    const fen = node().fen, d = S.liveData;
    const term = terminalEval(fen);
    if (term) { box.innerHTML = `<div class="live muted small">${term.mate === 0 ? 'Xeque-mate.' : 'Empate.'}</div>`; return; }
    if (!d) { box.innerHTML = '<div class="live"><div class="live-head"><span>Stockfish</span><span class="muted small">calculando…</span></div></div>'; return; }
    box.innerHTML = `<div class="live"><div class="live-head"><span>${esc(live.name || 'Stockfish')}</span><span class="muted small">prof. ${d.depth}${final ? '' : '…'}</span></div>
      ${d.lines.map((l, i) => `<div class="live-line" data-i="${i}" title="Adicionar esta linha ao estudo"><span class="ev ${(l.mate ?? l.cp) >= 0 ? 'pos' : 'neg'}">${fmtEval(l.cp, l.mate)}</span>
      <span class="pv">${esc(pvToSan(fen, l.pv, 10).join(' '))}</span></div>`).join('')}</div>`;
    $$('.live-line', box).forEach((el) => (el.onclick = () => {
      const first = addUciLine(S.ch.tree, S.cur, d.lines[+el.dataset.i].pv.slice(0, 10));
      if (first) { S.cur = first; save(); renderAll(); toast('Linha adicionada ao estudo.'); }
    }));
  }

  // ---------- painel ----------
  function renderPanel() {
    $$('#sTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === S.tab));
    if (S.tab === 'moves') renderMovesTab();
    else if (S.tab === 'explorer') renderExplorerTab();
    else renderChaptersTab();
  }

  function treeHtml() {
    const t = S.ch.tree;
    const mv = (n, force) => {
      const pf = t.nodes[n.parent].fen.split(' ');
      const num = pf[1] === 'w' ? `<span class="tnum">${pf[5]}.</span>` : force ? `<span class="tnum">${pf[5]}…</span>` : '';
      return `${num}<span class="tmv ${n.id === S.cur ? 'cur' : ''}" data-id="${n.id}">${esc(n.san)}</span>${n.comment ? `<span class="tcm">${esc(n.comment)}</span>` : ''}`;
    };
    const line = (id, force) => {
      const nd = t.nodes[id];
      if (!nd.children.length) return '';
      const [main, ...vars] = nd.children.map((c) => t.nodes[c]);
      let s = mv(main, force);
      vars.forEach((v) => { s += `<div class="tvar">${mv(v, true)} ${line(v.id, !!v.comment)}</div>`; });
      return s + ' ' + line(main.id, vars.length > 0 || !!main.comment);
    };
    return line(t.root, false) || '<span class="muted">Faça lances no tabuleiro para começar. Cada lance diferente vira uma variante.</span>';
  }

  function renderMovesTab() {
    const n = node();
    $('#sBody').innerHTML = `
      <div id="sLiveBox"></div>
      <div class="tree" id="sTree">${treeHtml()}</div>
      <div class="note-box">
        <label class="small muted">${n.san ? `Comentário em <b>${esc(n.san)}</b>` : 'Comentário da posição inicial'}</label>
        <textarea id="sComment" rows="3" placeholder="Ideias, planos, o que lembrar desta posição…">${esc(n.comment)}</textarea>
        <div class="row wrap">
          ${n.parent ? '<button class="btn btn-sm btn-dark" id="sPromote" title="Tornar esta variante a linha principal">⬆ Promover</button><button class="btn btn-sm btn-dark" id="sDelete">🗑 Apagar daqui</button>' : ''}
          <button class="btn btn-sm btn-dark" id="sPgn">⬇ Exportar PGN</button>
          <button class="btn btn-sm btn-dark" id="sCopyFen">Copiar FEN</button>
        </div>
      </div>`;
    renderLiveBox(S.liveData && S.liveData.depth >= 30);
    $$('#sTree .tmv').forEach((el) => (el.onclick = () => { S.cur = el.dataset.id; renderAll(); }));
    const cur = $('#sTree .tmv.cur'); if (cur) cur.scrollIntoView({ block: 'nearest' });
    let tm;
    $('#sComment').oninput = (e) => {
      node().comment = e.target.value;
      clearTimeout(tm); tm = setTimeout(() => { save(); $('#sTree').innerHTML = treeHtml(); $$('#sTree .tmv').forEach((el) => (el.onclick = () => { S.cur = el.dataset.id; renderAll(); })); }, 600);
    };
    $('#sPromote') && ($('#sPromote').onclick = () => {
      let id = S.cur;
      while (S.ch.tree.nodes[id].parent) {
        const p = S.ch.tree.nodes[S.ch.tree.nodes[id].parent];
        p.children = [id, ...p.children.filter((c) => c !== id)];
        id = p.id;
      }
      save(); renderAll();
    });
    $('#sDelete') && ($('#sDelete').onclick = () => {
      if (!confirm('Apagar este lance e tudo que vem depois dele?')) return;
      const t = S.ch.tree, del = (id) => { t.nodes[id].children.forEach(del); delete t.nodes[id]; };
      const p = t.nodes[node().parent];
      p.children = p.children.filter((c) => c !== S.cur);
      del(S.cur); S.cur = p.id; save(); renderAll();
    });
    $('#sPgn').onclick = () => {
      const pgn = chapterPgn(S.ch);
      navigator.clipboard?.writeText(pgn).then(() => toast('PGN copiado! Também foi baixado como arquivo.')).catch(() => {});
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' }));
      a.download = S.ch.name.replace(/[^\w\- ]+/g, '').trim() + '.pgn';
      a.click();
    };
    $('#sCopyFen').onclick = () => navigator.clipboard?.writeText(n.fen).then(() => toast('FEN copiado.'));
  }

  // ---------- explorador ----------
  let exToken = 0;
  async function renderExplorerTab() {
    const body = $('#sBody');
    const fen = node().fen;
    body.innerHTML = `
      <div class="seg ex-seg" id="exSrc">
        <button data-s="masters" class="${S.exSource === 'masters' ? 'on' : ''}">🏆 Mestres</button>
        <button data-s="lichess" class="${S.exSource === 'lichess' ? 'on' : ''}">🌐 Lichess</button>
        <button data-s="player" class="${S.exSource === 'player' ? 'on' : ''}">👤 Jogador</button>
      </div>
      ${S.exSource === 'player' ? `
      <form class="row wrap ex-player" id="exForm">
        <input id="exUser" placeholder="Usuário do chess.com" value="${esc(S.exUser)}" autocomplete="off">
        <select id="exColor"><option value="w">de brancas</option><option value="b">de pretas</option></select>
        <select id="exMonths"><option value="1">1 mês</option><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">12 meses</option></select>
        <button class="btn btn-sm btn-green">Ver</button>
      </form>` : ''}
      <div id="exOut"><div class="loading small"><div class="spinner sm"></div> Carregando…</div></div>
      <p class="small muted">${S.exSource === 'player' ? 'Mostra o que esse jogador costuma jogar em cada posição e como se sai. Use para estudar seu repertório ou se preparar contra um adversário.' : 'Clique em um lance para jogá-lo no tabuleiro.'}</p>`;
    $('#exSrc').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.exSource = b.dataset.s; renderExplorerTab(); } };
    if ($('#exForm')) {
      $('#exColor').value = S.exColor; $('#exMonths').value = String(S.exMonths);
      $('#exForm').onsubmit = (e) => {
        e.preventDefault();
        S.exUser = $('#exUser').value.trim(); S.exColor = $('#exColor').value; S.exMonths = +$('#exMonths').value;
        localStorage.setItem('study.exUser', S.exUser);
        renderExplorerTab();
      };
      $('#exColor').onchange = () => { S.exColor = $('#exColor').value; if (S.exUser) renderExplorerTab(); };
    }
    const out = $('#exOut');
    const token = ++exToken;
    try {
      if (S.exSource === 'player') {
        if (!S.exUser) { out.innerHTML = '<p class="muted">Digite um usuário do chess.com (o seu ou de um adversário).</p>'; return; }
        const idx = await buildPlayerIndex(S.exUser, S.exMonths, (msg) => { if (token === exToken) out.innerHTML = `<div class="loading small"><div class="spinner sm"></div> ${esc(msg)}</div>`; });
        if (token !== exToken) return;
        renderPlayerExplorer(out, idx, fen);
      } else {
        const res = await explorerLichess(S.exSource, fen);
        if (token !== exToken) return;
        $('#sOpening').textContent = res.opening;
        renderMovesTable(out, res.moves.map((m) => ({ ...m, score: m.n ? (m.w + m.d / 2) / m.n : 0 })), 'white');
      }
    } catch (e) {
      const msg = e instanceof TypeError ? 'Sem conexão com o serviço (a rede pode estar bloqueando o site).' : e.message;
      if (token === exToken) out.innerHTML = `<p class="bad small">${esc(msg)}</p>`;
    }
  }

  function renderMovesTable(out, moves, pov) {
    if (!moves.length) { out.innerHTML = '<p class="muted">Nenhuma partida nesta posição.</p>'; return; }
    const total = moves.reduce((a, m) => a + m.n, 0);
    out.innerHTML = `<table class="tbl ex-tbl"><tr><th>Lance</th><th>Jogos</th><th>${pov === 'white' ? 'Brancas / Empate / Pretas' : 'Vitória / Empate / Derrota'}</th></tr>
      ${moves.map((m, i) => {
        const a = pov === 'white' ? [m.w, m.d, m.b] : [m.win, m.draw, m.loss];
        const pc = (x) => (m.n ? Math.round((100 * x) / m.n) : 0);
        return `<tr class="ex-row" data-i="${i}"><td><b>${esc(m.san)}</b></td><td>${m.n.toLocaleString('pt-BR')} <span class="muted small">${Math.round((100 * m.n) / total)}%</span>${m.avg ? `<div class="muted small">⌀ ${m.avg}</div>` : ''}</td>
        <td><div class="wdl ex-bar ${pov === 'white' ? '' : 'pl'}"><div class="w" style="flex:${a[0]}">${pc(a[0]) >= 12 ? pc(a[0]) + '%' : ''}</div><div class="d" style="flex:${a[1]}">${pc(a[1]) >= 12 ? pc(a[1]) + '%' : ''}</div><div class="l ${pov === 'white' ? 'blk' : ''}" style="flex:${a[2]}">${pc(a[2]) >= 12 ? pc(a[2]) + '%' : ''}</div></div></td></tr>`;
      }).join('')}</table>`;
    $$('.ex-row', out).forEach((tr) => (tr.onclick = () => {
      const m = moves[+tr.dataset.i];
      const id = addUciLine(S.ch.tree, S.cur, [m.uci]);
      if (id) { S.cur = id; save(); renderAll(); }
    }));
  }

  function renderPlayerExplorer(out, idx, fen) {
    const e = idx[S.exColor].get(fenKey(fen));
    const turn = fen.split(' ')[1];
    const head = `<div class="small muted">${idx.games} partidas indexadas de <b>${esc(S.exUser)}</b> jogando de ${S.exColor === 'w' ? 'brancas' : 'pretas'}.</div>`;
    if (!e) { out.innerHTML = head + '<p class="muted">Esse jogador nunca chegou a esta posição (nos primeiros 30 meio-lances).</p>'; return; }
    const moves = [...e.moves.values()].sort((a, b) => b.n - a.n);
    const mine = turn === S.exColor;
    out.innerHTML = head + `<div class="small">${mine ? '🎯 Vez dele: lances que ele escolhe aqui' : '↩ Vez do adversário: o que já jogaram contra ele'} (resultado do ponto de vista de ${esc(S.exUser)})</div><div id="exTbl"></div>
      <h4>Partidas que chegaram aqui</h4>
      <div class="ex-games">${[...new Map(e.games.map((g) => [g.id, g])).values()].sort((a, b) => b.t - a.t).slice(0, 10).map((g) =>
        `<a href="#/g/${encodeURIComponent(S.exUser)}/${g.y}/${g.m}/${g.id}" class="ex-game"><span class="res-${g.res}">${g.res === 'win' ? '+' : g.res === 'loss' ? '−' : '='}</span>
        ${esc(g.w)} (${g.wr}) × ${esc(g.b)} (${g.br}) <span class="muted small">${new Date(g.t * 1000).toLocaleDateString('pt-BR')}</span></a>`).join('')}</div>`;
    renderMovesTable($('#exTbl'), moves, 'player');
  }

  // ---------- capítulos ----------
  function renderChaptersTab() {
    $('#sBody').innerHTML = `
      <div class="row wrap"><button class="btn btn-sm btn-green" id="chNew">＋ Posição inicial</button><button class="btn btn-sm btn-dark" id="chFen">＋ De um FEN</button><button class="btn btn-sm btn-dark" id="chPgn">＋ De um PGN</button></div>
      <div id="chImport"></div>
      <div class="ch-list">${S.st.chapters.map((c) => `<div class="ch-item ${c.id === S.ch.id ? 'cur' : ''}" data-id="${c.id}">
        <div><b>${esc(c.name)}</b><div class="small muted">${Object.keys(c.tree.nodes).length - 1} lances · ${new Date(c.created).toLocaleDateString('pt-BR')}${c.source ? ' · ' + esc(c.source) : ''}</div></div>
        <button class="icon-btn ch-del" title="Excluir">🗑</button></div>`).join('')}</div>`;
    $$('.ch-item').forEach((el) => (el.onclick = (e) => {
      const id = el.dataset.id;
      if (e.target.closest('.ch-del')) {
        if (!confirm('Excluir este capítulo? Isso não pode ser desfeito.')) return;
        S.st.chapters = S.st.chapters.filter((c) => c.id !== id);
        if (!S.st.chapters.length) { save(); createChapter({ name: 'Análise livre' }); go('#/estudo'); return; }
        if (S.ch.id === id) openChapter(S.st.chapters[0].id); else { save(); renderChaptersTab(); }
        return;
      }
      openChapter(id);
    }));
    const importBox = (label, ph, fn) => {
      $('#chImport').innerHTML = `<div class="note-box"><textarea id="chText" rows="4" placeholder="${ph}"></textarea><div class="row"><input id="chName2" placeholder="Nome do capítulo"><button class="btn btn-sm btn-green" id="chOk">${label}</button></div></div>`;
      $('#chOk').onclick = () => {
        try { const id = fn($('#chText').value.trim(), $('#chName2').value.trim()); openChapter(id); }
        catch { toast('Conteúdo inválido.'); }
      };
    };
    $('#chNew').onclick = () => openChapter(createChapter({ name: prompt('Nome do capítulo:', 'Novo capítulo') || undefined }));
    $('#chFen').onclick = () => importBox('Criar', 'Cole o FEN da posição', (t, n) => createChapter({ fen: t, name: n }));
    $('#chPgn').onclick = () => importBox('Importar', 'Cole o PGN (variantes entre parênteses são ignoradas)', (t, n) => createChapter({ pgn: t, name: n, source: 'PGN' }));
  }

  function openChapter(id) {
    S.st = loadStudy();
    S.st.current = id; saveStudy(S.st);
    S.ch = S.st.chapters.find((c) => c.id === id);
    S.cur = 'r';
    board.setOrientation(S.ch.orientation || 'w');
    S.tab = 'moves';
    renderAll();
  }

  let lastFen = null;
  function renderAll() {
    renderBoard();
    renderPanel();
    if (node().fen !== lastFen) { lastFen = node().fen; $('#sOpening').textContent = ''; runLive(); }
  }
  renderAll();
}
