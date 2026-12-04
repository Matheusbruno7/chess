// API pública do chess.com (não precisa de login, aceita CORS).
const BASE = 'https://api.chess.com/pub/player/';

async function getJSON(url) {
  const r = await fetch(url);
  if (r.status === 404) throw new Error('Usuário não encontrado no chess.com');
  if (r.status === 429) throw new Error('Muitas requisições ao chess.com. Aguarde alguns segundos.');
  if (!r.ok) throw new Error('Erro ' + r.status + ' ao consultar o chess.com');
  return r.json();
}

export const getProfile = (u) => getJSON(BASE + encodeURIComponent(u.toLowerCase()));
export const getStats = (u) => getJSON(BASE + encodeURIComponent(u.toLowerCase()) + '/stats');
export const getArchives = async (u) =>
  (await getJSON(BASE + encodeURIComponent(u.toLowerCase()) + '/games/archives')).archives || [];

const monthCache = new Map();
export async function getMonth(url) {
  if (!monthCache.has(url)) {
    const p = getJSON(url).then((d) => (d.games || []).filter((g) => g.rules === 'chess' && g.pgn));
    monthCache.set(url, p);
    p.catch(() => monthCache.delete(url));
  }
  return monthCache.get(url);
}

export function archiveUrl(user, y, m) {
  return `${BASE}${encodeURIComponent(user.toLowerCase())}/games/${y}/${String(m).padStart(2, '0')}`;
}

export const gameId = (g) => g.url.split('/').pop();

const DRAWS = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];
/** Resultado do ponto de vista do usuário: 'win' | 'draw' | 'loss' */
export function resultFor(g, user) {
  const me = g.white.username.toLowerCase() === user.toLowerCase() ? g.white : g.black;
  if (me.result === 'win') return 'win';
  if (DRAWS.includes(me.result)) return 'draw';
  return 'loss';
}

export function myColor(g, user) {
  return g.white.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
}

const REASONS = {
  checkmated: 'xeque-mate', timeout: 'tempo', resigned: 'abandono', abandoned: 'desistência',
  agreed: 'acordo', repetition: 'repetição', stalemate: 'afogamento', insufficient: 'material insuficiente',
  '50move': 'regra dos 50 lances', timevsinsufficient: 'tempo vs material insuficiente', win: '',
};
export function endReason(g) {
  const loser = g.white.result === 'win' ? g.black : g.black.result === 'win' ? g.white : g.white;
  return REASONS[loser.result] ?? loser.result;
}

export function openingName(g) {
  const src = g.eco || '';
  let slug = src.split('/openings/')[1];
  if (!slug) {
    const m = g.pgn.match(/\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/);
    slug = m ? m[1] : '';
  }
  if (!slug) return 'Abertura desconhecida';
  slug = decodeURIComponent(slug).split(/-\d/)[0]; // corta a sequência de lances
  return slug.replace(/-/g, ' ').replace(/\.\.\./g, '').trim();
}

export function timeControlLabel(tc) {
  if (!tc) return '';
  if (tc.includes('/')) { const d = +tc.split('/')[1]; return Math.round(d / 86400) + ' dia(s)'; }
  const [base, inc] = tc.split('+').map(Number);
  const min = base >= 60 ? base / 60 : base + 's';
  return inc ? `${min}+${inc}` : `${min} min`;
}

export const TIME_CLASS = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápida', daily: 'Diária' };
