import { Engine } from './core/engine.js';

let ready;

/** One shared Stockfish in a worker, started on first use. */
export function getEngine() {
  ready ??= (async () => {
    const worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
    const engine = new Engine(cmd => worker.postMessage(cmd));
    worker.onmessage = e => typeof e.data === 'string' && e.data.split('\n').forEach(l => engine.onLine(l));
    worker.onerror = e => engine.fail(new Error(e.message || 'Stockfish failed to start'));
    await engine.init();
    return engine;
  })();
  ready.catch(() => (ready = undefined));
  return ready;
}
