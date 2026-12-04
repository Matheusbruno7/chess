// Stockfish 19 (NNUE, WebAssembly) rodando no navegador, carregado de CDN.
// Funciona no GitHub Pages sem nenhuma configuração de servidor.
//
// Variantes:
//   lite → stockfish-19-lite-single  (~2 MB, rede NNUE reduzida, carrega rápido)
//   full → stockfish-19-single       (~99 MB, rede NNUE completa — a mais forte; fica em cache após o 1º uso)

const VERSION = '19.0.1';
const CDNS = ['https://unpkg.com/stockfish@' + VERSION + '/bin/', 'https://cdn.jsdelivr.net/npm/stockfish@' + VERSION + '/bin/'];
export const VARIANTS = {
  lite: { file: 'stockfish-19-lite-single', label: 'Stockfish 19 Lite (2 MB, rápido)', hash: 64 },
  full: { file: 'stockfish-19-single', label: 'Stockfish 19 NNUE completo (99 MB, o mais forte)', hash: 128 },
};

export const getVariant = () => (VARIANTS[localStorage.getItem('engine.variant')] ? localStorage.getItem('engine.variant') : 'lite');
export const setVariant = (v) => localStorage.setItem('engine.variant', v);

const scriptCache = {};
async function workerUrl(variant) {
  const file = VARIANTS[variant].file;
  if (!scriptCache[variant]) {
    scriptCache[variant] = (async () => {
      for (const cdn of CDNS) {
        try {
          const r = await fetch(cdn + file + '.js');
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const blob = URL.createObjectURL(new Blob([await r.text()], { type: 'application/javascript' }));
          // O worker do Stockfish lê o endereço do .wasm a partir do #hash da própria URL.
          return blob + '#' + encodeURIComponent(cdn + file + '.wasm');
        } catch (e) { console.warn('Stockfish falhou em', cdn, e); }
      }
      delete scriptCache[variant];
      throw new Error('Não foi possível carregar o Stockfish. Verifique sua conexão.');
    })();
  }
  return scriptCache[variant];
}

function parseInfo(line) {
  const t = line.split(' ');
  const out = { multipv: 1 };
  for (let i = 0; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': out.depth = +t[++i]; break;
      case 'multipv': out.multipv = +t[++i]; break;
      case 'nodes': out.nodes = +t[++i]; break;
      case 'nps': out.nps = +t[++i]; break;
      case 'score':
        if (t[i + 1] === 'cp') out.cp = +t[i + 2];
        else if (t[i + 1] === 'mate') out.mate = +t[i + 2];
        i += 2;
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') { out.bound = true; i++; }
        break;
      case 'pv': out.pv = t.slice(i + 1); i = t.length; break;
    }
  }
  if (!out.pv || out.bound || out.depth == null || (out.cp == null && out.mate == null)) return null;
  return out;
}

export class Engine {
  constructor({ hash = null } = {}) {
    this.hashOverride = hash;
    this.worker = null;
    this.readyPromise = null;
    this.queue = Promise.resolve();
    this.handler = null;
    this.variant = null;
    this.name = '';
  }

  init() {
    const v = getVariant();
    if (this.readyPromise && this.variant !== v) this.terminate(); // trocou de motor nas configurações
    if (!this.readyPromise) {
      this.variant = v;
      this.readyPromise = workerUrl(v)
        .then((url) => this._start(url, this.hashOverride || VARIANTS[v].hash))
        .catch((e) => { this.readyPromise = null; throw e; });
    }
    return this.readyPromise;
  }

  terminate() {
    if (this.worker) this.worker.terminate();
    this.worker = null; this.readyPromise = null; this.handler = null;
  }

  _start(url, hash) {
    return new Promise((resolve, reject) => {
      const w = new Worker(url);
      const timer = setTimeout(() => { w.terminate(); reject(new Error('O Stockfish demorou demais para carregar.')); }, 180000);
      w.onmessage = (e) => {
        const line = String(e.data);
        if (line.startsWith('id name')) this.name = line.slice(8);
        if (line === 'uciok') {
          clearTimeout(timer);
          this.worker = w;
          w.onmessage = (ev) => this._line(String(ev.data));
          this.send('setoption name Hash value ' + hash);
          this.send('isready');
          resolve();
        }
      };
      w.onerror = (err) => { clearTimeout(timer); w.terminate(); reject(new Error(err.message || 'Falha no Stockfish')); };
      w.postMessage('uci');
    });
  }

  send(cmd) { if (this.worker) this.worker.postMessage(cmd); }

  _line(line) { if (this.handler) this.handler(line); }

  /**
   * Analisa uma posição. Retorna { lines:[{multipv,depth,cp|mate,pv[]}], bestmove }.
   * Pontuação do ponto de vista de quem joga (padrão UCI).
   */
  analyse(fen, { depth = 18, multipv = 1, movetime = null, maxTime = null, onInfo = null, isStale = null } = {}) {
    const job = this.queue.then(async () => {
      await this.init();
      if (isStale && isStale()) return null;
      return new Promise((resolve) => {
        const lines = [];
        let stopped = false;
        this.handler = (line) => {
          if (line.startsWith('info') && line.includes(' pv ')) {
            const p = parseInfo(line);
            if (p) {
              lines[p.multipv - 1] = p;
              // Mate curto já encontrado: aprofundar não muda nada e pode demorar muito (explosão da 2ª linha).
              if (!stopped && maxTime && p.multipv === 1 && p.mate != null && Math.abs(p.mate) <= 6 && p.depth >= Math.min(depth, 14)) {
                stopped = true; this.send('stop');
              }
              if (onInfo && p.multipv === Math.min(multipv, lines.length)) onInfo(lines.filter(Boolean), p.depth);
            }
          } else if (line.startsWith('bestmove')) {
            this.handler = null;
            resolve({ lines: lines.filter(Boolean), bestmove: line.split(' ')[1] });
          }
        };
        this.send('setoption name MultiPV value ' + multipv);
        this.send('position fen ' + fen);
        // maxTime: teto de segurança — para no que vier primeiro (profundidade ou tempo)
        this.send(movetime ? 'go movetime ' + movetime : 'go depth ' + depth + (maxTime ? ' movetime ' + maxTime : ''));
      });
    });
    this.queue = job.catch(() => {});
    return job;
  }

  stop() { this.send('stop'); }
}
