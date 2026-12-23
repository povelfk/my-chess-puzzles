// Fetches my chess.com games and adds puzzles from the ones not analysed yet.
//   node scripts/build-puzzles.mjs [--max-games N] [--minutes N] [--cache DIR]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { listArchives, fetchArchive } from '../js/core/chesscom.js';
import { dedupe, puzzlesFromGame } from '../js/core/generator.js';
import { startEngine } from './node-engine.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const root = new URL('..', import.meta.url);
const read = (path, fallback) => (existsSync(new URL(path, root)) ? JSON.parse(readFileSync(new URL(path, root))) : fallback);

const { username } = read('config.json');
const maxGames = Number(arg('max-games', Infinity));
const deadline = Date.now() + Number(arg('minutes', 300)) * 60_000;
const cache = arg('cache');
const headers = { 'User-Agent': 'my-chess-puzzles/1.0 (personal puzzle generator)' };

const store = read('data/puzzles.json', { username, puzzles: [] });
const done = new Set(read('data/analysed.json', []));

async function loadGames() {
  const games = [];
  const archives = await listArchives(username, headers);
  for (const [i, url] of archives.entries()) {
    const file = cache && join(cache, url.split('/').slice(-2).join('-') + '.json');
    // The newest month is still growing, so never trust a cached copy of it.
    if (file && i > 0 && existsSync(file)) {
      games.push(...JSON.parse(readFileSync(file)));
      continue;
    }
    const month = await fetchArchive(url, username, headers);
    if (file) {
      mkdirSync(cache, { recursive: true });
      writeFileSync(file, JSON.stringify(month));
    }
    games.push(...month);
  }
  return games;
}

function save(games) {
  store.username = username;
  store.puzzles = dedupe(store.puzzles);
  store.gamesAnalysed = done.size;
  store.newestGame = Math.max(store.newestGame ?? 0, ...games.filter(g => done.has(g.id)).map(g => g.end));
  store.generatedAt = new Date().toISOString();
  const { puzzles, ...meta } = store;
  // One puzzle per line keeps git diffs small.
  const body = `${JSON.stringify(meta).slice(0, -1)},"puzzles":[\n${puzzles.map(p => JSON.stringify(p)).join(',\n')}\n]}\n`;
  writeFileSync(new URL('data/puzzles.json', root), body);
  writeFileSync(new URL('data/analysed.json', root), JSON.stringify([...done].sort(), null, 0).replaceAll(',', ',\n') + '\n');
}

const games = await loadGames();
const todo = games.filter(g => !done.has(g.id)).slice(0, maxGames);
console.log(`${games.length} games, ${todo.length} to analyse`);
if (!todo.length) process.exit(0);

let next = 0;
let finished = 0;
let failed = 0;
const started = Date.now();
await Promise.all(
  Array.from({ length: Math.min(cpus().length, todo.length) }, async () => {
    const engine = await startEngine();
    while (next < todo.length && Date.now() < deadline) {
      const game = todo[next++];
      try {
        store.puzzles.push(...(await puzzlesFromGame(game, engine)));
        done.add(game.id);
      } catch (error) {
        if (engine.dead) throw error;
        failed++;
        console.error(`skipped ${game.url}: ${error.message}`);
      }
      if (++finished % 25 === 0) {
        save(games);
        const rate = finished / ((Date.now() - started) / 60_000);
        console.log(`${finished}/${todo.length} games, ${store.puzzles.length} puzzles, ${rate.toFixed(1)} games/min`);
      }
    }
    engine.quit();
  }),
);
save(games);
console.log(`done: ${finished - failed} games analysed, ${failed} skipped, ${store.puzzles.length} puzzles in total`);
process.exit(0);
