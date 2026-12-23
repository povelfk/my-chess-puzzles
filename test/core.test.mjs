import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, dedupe, puzzlesFromGame } from '../js/core/generator.js';
import { findThemes } from '../js/core/themes.js';
import { archiveMayContain, normalise } from '../js/core/chesscom.js';
import { Chess } from '../vendor/chess.js';
import { startEngine } from '../scripts/node-engine.mjs';

test('classify wants exactly one good move', () => {
  assert.equal(classify([{ cp: 500 }, { cp: 20 }]), 'win');
  assert.equal(classify([{ cp: 900 }, { cp: 700 }]), null, 'two winning moves');
  assert.equal(classify([{ cp: 0 }, { cp: -500 }]), 'save');
  assert.equal(classify([{ cp: -600 }, { mate: -2 }]), null, 'lost anyway');
  assert.equal(classify([{ mate: 2 }, { mate: 5 }]), 'mate');
  assert.equal(classify([{ mate: 2 }, { mate: 2 }]), null, 'two equally fast mates');
  assert.equal(classify([{ mate: 2 }, { mate: 3 }]), null, 'nearly as fast');
  assert.equal(classify([{ cp: 500 }]), null, 'only one legal move');
});

test('themes', () => {
  // Knight takes the undefended rook and hits king and queen.
  assert.ok(findThemes('q3k3/2r5/8/3N4/8/8/8/4K3 w - - 0 30', ['d5c7'], {}, 'win').includes('fork'));
  assert.ok(findThemes('q3k3/2r5/8/3N4/8/8/8/4K3 w - - 0 30', ['d5c7'], {}, 'win').includes('hangingPiece'));
  assert.ok(findThemes('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 30', ['a1a8'], {}, 'mate').includes('backRank'));
  assert.ok(findThemes('6rk/6pp/8/4N3/8/8/8/4K3 w - - 0 30', ['e5f7'], {}, 'mate').includes('smotheredMate'));
});

test('archive months', () => {
  const url = 'https://api.chess.com/pub/player/x/games/2025/03';
  assert.ok(archiveMayContain(url, Date.UTC(2025, 2, 31) / 1000));
  assert.ok(!archiveMayContain(url, Date.UTC(2025, 3, 2) / 1000));
});

test('normalise reads chess.com games and skips variants', () => {
  const g = { rules: 'chess', pgn: '1. e4', url: 'https://www.chess.com/game/live/42', time_class: 'blitz', end_time: 5,
    white: { username: 'Me', rating: 1, result: 'win' }, black: { username: 'You', rating: 2, result: 'resigned' } };
  assert.deepEqual([normalise(g, 'me').color, normalise(g, 'me').result, normalise(g, 'you').result, normalise(g, 'me').id], ['white', 'win', 'loss', '42']);
  assert.equal(normalise({ ...g, rules: 'chess960' }, 'me'), null);
});

test('a missed mate becomes a puzzle', async () => {
  const engine = await startEngine();
  const base = { id: '1', url: 'u', color: 'white', opponent: 'x', speed: 'blitz', end: 1 };
  const found = await puzzlesFromGame({ ...base, pgn: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Nf3 a6 5. d3 *' }, engine);
  engine.quit();
  const mate = found.find(p => p.mateIn === 1);
  assert.deepEqual(mate.line, ['h5f7']);
  assert.equal(mate.found, false);
  assert.equal(mate.played, 'g1f3');
});

test('shipped puzzles are playable', () => {
  const { puzzles } = JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url)));
  assert.equal(new Set(puzzles.map(p => p.id)).size, puzzles.length);
  assert.equal(dedupe(puzzles).length, puzzles.length);
  for (const p of puzzles) {
    const c = new Chess(p.fen);
    c.move(p.last);
    assert.equal(c.turn(), p.game.color[0], p.id);
    assert.equal(p.line.length % 2, 1, p.id);
    p.line.forEach(m => c.move(m));
    if (p.kind === 'mate') assert.ok(c.isCheckmate(), p.id);
    p.after.forEach(m => c.move(m));
  }
});
