import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Engine } from '../js/core/engine.js';

const SCRIPT = fileURLToPath(new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url));

export async function startEngine() {
  const child = spawn(process.execPath, [SCRIPT], { stdio: ['pipe', 'pipe', 'inherit'] });
  const engine = new Engine(cmd => child.stdin.write(cmd + '\n'));
  createInterface({ input: child.stdout }).on('line', l => engine.onLine(l));
  child.on('exit', code => engine.fail(new Error(`engine exited (${code})`)));
  await engine.init();
  engine.quit = () => child.kill();
  return engine;
}
