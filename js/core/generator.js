// Turns one game into zero or more puzzles.
//
// A position becomes a puzzle when exactly one move works. Two passes:
//   1. a quick look at every position where it was my turn;
//   2. a deep look at the promising ones, following the line for as long as
//      each of my moves stays the only good one.
import { Chess } from '../../vendor/chess.js';
import { winChances } from './engine.js';
import { findThemes } from './themes.js';

export const LIMITS = {
  scanNodes: 20_000,
  confirmNodes: 150_000,
  deepNodes: 500_000,
  replyNodes: 200_000,
  scanGap: 0.35, // win-chance gap (scale -1..1) between best and second-best move
  gap: 0.5,
  winCp: 200, // the best move must reach at least this to count as winning
  saveCp: -70, // ... or at least this to count as holding the game
  maxMateIn: 4,
  mateMargin: 3, // a rival mate must be at least this many moves slower
  maxMoves: 6, // solver moves in one puzzle
  minPly: 6,
  perGame: 4,
};

const applyUci = (fen, uci) => {
  const c = new Chess(fen);
  c.move(uci);
  return c;
};

/** 'mate' | 'win' | 'save' when the best move is the only good one, else null. */
export function classify([best, second], limits = LIMITS, gap = limits.gap) {
  if (!best || !second) return null;
  // "Mate in N" is the stated goal, so a mere win is no rival. A mate nearly as fast is.
  if (best.mate > 0 && best.mate <= limits.maxMateIn && !(second.mate > 0 && second.mate < best.mate + limits.mateMargin)) return 'mate';
  if (winChances(best) - winChances(second) < gap) return null;
  const secondWins = second.mate > 0 || second.cp >= limits.winCp;
  if ((best.mate > 0 || best.cp >= limits.winCp) && !secondWins) return 'win';
  if (best.cp >= limits.saveCp && best.cp < limits.winCp) return 'save';
  return null;
}

async function mateInOneIsShared(fen, best) {
  if (best.mate !== 1) return false;
  const c = new Chess(fen);
  return c.moves().filter(m => m.endsWith('#')).length > 1;
}

/** Follows the line while the solver's move stays unique. */
async function buildLine(fen, kind, engine, limits) {
  const line = [];
  let position = fen;
  let first = null;
  let pv = [];

  while (line.length < limits.maxMoves * 2) {
    const c = new Chess(position);
    if (c.isGameOver()) break;
    const legal = c.moves().length;
    const result = await engine.analyse(position, { nodes: limits.deepNodes, multipv: 2 });
    const [best] = result.lines;
    if (!best) break;
    let ok;
    // Once the first move is found, any later move only has to be the fastest mate.
    if (kind === 'mate')
      ok = best.mate > 0 && (best.mate === 1 || legal === 1 || classify(result.lines, first ? { ...limits, mateMargin: 1 } : limits) === 'mate');
    else ok = legal === 1 || classify(result.lines, limits) === kind;
    if (!first) {
      if (!ok) return null;
      first = result;
    } else if (!ok) {
      // A mate that stops being unique halfway is not a clean "mate in N".
      if (kind === 'mate') return null;
      break;
    }
    pv = best.pv;
    line.push({ uci: best.move, forced: legal === 1 });
    const after = applyUci(position, best.move);
    if (after.isGameOver()) {
      pv = [best.move];
      break;
    }
    const reply = (await engine.analyse(after.fen(), { nodes: limits.replyNodes })).lines[0];
    if (!reply) break;
    line.push({ uci: reply.move });
    position = applyUci(after.fen(), reply.move).fen();
  }

  if (kind === 'mate' && !endsInMate(fen, line)) return null;
  // End on a solver move, and never on one that was the only legal move.
  if (line.length % 2 === 0) line.pop();
  while (kind !== 'mate' && line.length > 1 && line.at(-1).forced) line.splice(-2);
  const uci = line.map(m => m.uci);
  // What happens after the puzzle ends, so the payoff can be shown.
  const used = pv.indexOf(uci.at(-1)) === 0 ? pv.slice(1, 6) : [];
  return { uci, first, after: used };
}

function endsInMate(fen, line) {
  const c = new Chess(fen);
  line.forEach(m => c.move(m.uci));
  return c.isCheckmate();
}

/** How deep the engine must look before it settles on the solution. */
function discoveryDepth(firstByDepth, move) {
  const depths = Object.keys(firstByDepth).map(Number).sort((a, b) => b - a);
  let depth = depths[0] ?? 1;
  for (const d of depths) {
    if (firstByDepth[d] !== move) break;
    depth = d;
  }
  return depth;
}

/**
 * Difficulty on the Lichess puzzle scale. The weights are a least-squares fit to
 * 258 rated Lichess puzzles; the average error is about 285 points.
 */
function rate({ depth, themes, moves, kind, mateIn }) {
  let r = 1320 + 23 * Math.min(depth, 16) + 148 * (moves - 1);
  if (themes.includes('quietMove')) r += 233;
  if (themes.includes('sacrifice')) r += 125;
  if (themes.includes('hangingPiece')) r -= 184;
  if (themes.includes('endgame')) r -= 128;
  if (kind === 'save') r += 156;
  if (mateIn) r -= 181;
  if (mateIn === 1) r -= 300; // not in the fitted sample
  return Math.round(r / 10) * 10;
}

const toScore = s => (s.mate !== undefined ? `#${s.mate}` : s.cp);

export async function puzzlesFromGame(game, engine, limits = LIMITS) {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const history = chess.history({ verbose: true });
  const me = game.color[0];
  const puzzles = [];
  let skipUntil = 0;
  await engine.newGame();

  for (let ply = limits.minPly; ply < history.length && puzzles.length < limits.perGame; ply++) {
    const played = history[ply];
    if (played.color !== me || ply < skipUntil) continue;
    const fen = played.before;
    const position = new Chess(fen);
    if (position.moves().length < 2) continue;

    const scan = await engine.analyse(fen, { nodes: limits.scanNodes, multipv: 2 });
    if (!classify(scan.lines, limits, limits.scanGap)) continue;
    const confirm = await engine.analyse(fen, { nodes: limits.confirmNodes, multipv: 2 });
    const kind = classify(confirm.lines, limits);
    if (!kind || (await mateInOneIsShared(fen, confirm.lines[0]) && winChances(confirm.lines[1]) > 0.6)) continue;

    const built = await buildLine(fen, kind, engine, limits);
    if (!built) continue;
    const { uci, first, after } = built;
    const moves = (uci.length + 1) / 2;
    const last = history[ply - 1];
    const playedUci = played.lan;
    const found = playedUci === uci[0] || (uci.length === 1 && kind === 'mate' && played.san.endsWith('#'));
    const recapture = last.captured && last.to === uci[0].slice(2, 4);
    if (moves === 1 && recapture) continue; // taking back is not a puzzle

    const themes = findThemes(fen, uci, last, kind);
    const depth = discoveryDepth(first.firstByDepth, uci[0]);
    const mateIn = kind === 'mate' ? moves : 0;
    // One-movers I found at the board teach nothing unless they were hard to see.
    if (found && moves === 1 && depth <= 6) continue;

    const puzzle = {
      id: `${game.id}-${ply}`,
      fen: last.before,
      last: last.lan,
      line: uci,
      after,
      kind,
      found,
      themes,
      rating: rate({ depth, themes, moves, kind, mateIn }),
      eval: toScore(first.lines[0]),
      played: playedUci,
      game: {
        url: game.url,
        color: game.color,
        opponent: game.opponent,
        opponentRating: game.opponentRating,
        rating: game.rating,
        speed: game.speed,
        result: game.result,
        end: game.end,
      },
    };
    if (mateIn) puzzle.mateIn = mateIn;
    if (!found) {
      const [p] = (await engine.analyse(fen, { nodes: limits.replyNodes, searchmoves: [playedUci] })).lines;
      if (p) {
        puzzle.playedEval = toScore(p);
        puzzle.refutation = p.pv.slice(1, 4);
      }
    }
    puzzles.push(puzzle);
    skipUntil = ply + uci.length + 1;
  }
  return puzzles;
}

/** Same position from two games: keep the newest, prefer one I got wrong. */
export function dedupe(puzzles) {
  const byPosition = new Map();
  for (const p of puzzles) {
    const key = p.fen.split(' ').slice(0, 4).join(' ') + p.last;
    const seen = byPosition.get(key);
    if (!seen || (seen.found && !p.found) || (seen.found === p.found && p.game.end > seen.game.end)) byPosition.set(key, p);
  }
  return [...byPosition.values()].sort((a, b) => b.game.end - a.game.end);
}
