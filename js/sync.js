// Makes puzzles from new games right here, without waiting for the next build.
import { archiveMayContain, fetchArchive, listArchives } from './core/chesscom.js';
import { puzzlesFromGame } from './core/generator.js';
import { getEngine } from './browser-engine.js';
import { store } from './store.js';

export async function syncNewGames({ onStatus, signal, max = 40 }) {
  const { username, newestGame = 0 } = store.meta;
  if (!username) throw new Error('No username in data/puzzles.json yet.');
  onStatus('Asking chess.com for new games…');
  const known = new Set(store.local.analysed);
  const games = [];
  for (const url of await listArchives(username)) {
    if (!archiveMayContain(url, newestGame) || games.length >= max) break;
    games.push(...(await fetchArchive(url, username)).filter(g => g.end > newestGame && !known.has(g.id)));
  }
  games.splice(max);
  if (!games.length) return onStatus('No new games since the last update.');
  const engine = await getEngine();
  let made = 0;
  let done = 0;
  for (const game of games) {
    if (signal.aborted) break;
    onStatus(`Analysing game ${done + 1} of ${games.length}. ${made} new puzzles so far.`);
    const puzzles = await puzzlesFromGame(game, engine);
    if (!store.addLocal(puzzles, game.id)) throw new Error('This browser is out of storage.');
    made += puzzles.length;
    done++;
  }
  onStatus(`${done} games analysed, ${made} new puzzles.`);
}
