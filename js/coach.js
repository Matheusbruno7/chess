// Coach IA opcional: explicações em linguagem natural usando um modelo de linguagem
// via API compatível com OpenAI (padrão: Amazon Ergo pelo OpenRouter).
// O Stockfish continua sendo a fonte da verdade das avaliações; o modelo só explica.

const KEY = 'coach.settings';
export const DEFAULTS = {
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  model: 'amazon/ergo',
  apiKey: '',
};

export function getSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
export const coachEnabled = () => !!getSettings().apiKey;

const SYSTEM = `Você é um treinador de xadrez paciente e direto, falando português do Brasil.
Você recebe a posição (FEN), o lance jogado, a classificação e a análise do Stockfish.
Regras: confie SEMPRE na análise do Stockfish fornecida — não invente variantes nem avaliações.
Explique em no máximo 6 frases curtas: (1) o que o lance jogado fez de errado ou certo,
(2) a ideia por trás do melhor lance, (3) um princípio/padrão geral para o aluno lembrar.
Use notação algébrica em português (R, D, T, B, C) ou a fornecida.`;

export async function askCoach(ctx, question) {
  const s = getSettings();
  if (!s.apiKey) throw new Error('Configure sua chave de API do Coach IA (ícone ⚙).');
  const user = [
    `FEN antes do lance: ${ctx.fen}`,
    `Lado que jogou: ${ctx.color === 'w' ? 'brancas' : 'pretas'}`,
    `Lance jogado: ${ctx.san} — classificação: ${ctx.label}`,
    `Avaliação antes: ${ctx.evalBefore} | depois: ${ctx.evalAfter} (positivo = brancas melhor)`,
    `Melhor lance do Stockfish: ${ctx.bestSan || '-'} | linha: ${(ctx.bestPv || []).join(' ')}`,
    ctx.replyPv?.length ? `Melhor resposta do adversário após o lance jogado: ${ctx.replyPv.join(' ')}` : '',
    question ? `Pergunta do aluno: ${question}` : 'Explique este lance.',
  ].filter(Boolean).join('\n');

  const r = await fetch(s.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.apiKey },
    body: JSON.stringify({
      model: s.model,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
      max_tokens: 600,
      temperature: 0.3,
    }),
  });
  if (!r.ok) {
    let msg = r.status + '';
    try { const j = await r.json(); msg = j.error?.message || JSON.stringify(j); } catch {}
    throw new Error('Coach IA: ' + msg);
  }
  const j = await r.json();
  return j.choices?.[0]?.message?.content?.trim() || '(sem resposta)';
}
