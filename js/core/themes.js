// Tactical motifs, in the spirit of lichess-puzzler's tagger but smaller.
import { Chess } from '../../vendor/chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 99 };
const other = c => (c === 'w' ? 'b' : 'w');

function material(chess, side) {
  let sum = 0;
  for (const row of chess.board())
    for (const p of row) if (p && p.type !== 'k') sum += p.color === side ? VALUE[p.type] : -VALUE[p.type];
  return sum;
}

function pieceCount(chess) {
  return chess.board().flat().filter(p => p && p.type !== 'p' && p.type !== 'k').length;
}

const pieces = (chess, color) => chess.board().flat().filter(p => p && p.color === color);
const defended = (chess, sq, color) => chess.attackers(sq, color).length > 0;

/** The moved piece attacks two or more worthwhile targets and can't simply be taken. */
function isFork(chess, square) {
  const piece = chess.get(square);
  const enemy = other(piece.color);
  const takers = chess.attackers(square, enemy);
  const cheapTaker = takers.some(s => VALUE[chess.get(s).type] < VALUE[piece.type]);
  if (cheapTaker || (takers.length && !defended(chess, square, piece.color))) return false;
  const targets = pieces(chess, enemy).filter(t => {
    if (t.type === 'p' || !chess.attackers(t.square, piece.color).includes(square)) return false;
    return VALUE[t.type] > VALUE[piece.type] || (!defended(chess, t.square, enemy) && !takers.includes(t.square));
  });
  return targets.length > 1;
}

/**
 * @param fen   position to solve
 * @param line  UCI moves, solver first, ending on a solver move
 * @param last  the opponent move that led here ({to, captured})
 */
export function findThemes(fen, line, last, kind) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const start = material(chess, me);
  const themes = new Set();
  let forked = false;

  line.forEach((uci, i) => {
    const mine = i % 2 === 0;
    const to = uci.slice(2, 4);
    if (i === 0) {
      const target = chess.get(to);
      const recapture = last?.captured && last.to === to;
      if (target && target.type !== 'p' && !recapture && !defended(chess, to, other(me))) themes.add('hangingPiece');
    }
    const move = chess.move(uci);
    if (mine) {
      if (move.promotion) themes.add('promotion');
      if (move.isEnPassant()) themes.add('enPassant');
      if (chess.inCheck()) {
        const king = pieces(chess, other(me)).find(p => p.type === 'k').square;
        const checkers = chess.attackers(king, me);
        if (checkers.length > 1) themes.add('doubleCheck');
        else if (!checkers.includes(to) && !move.isKingsideCastle() && !move.isQueensideCastle()) themes.add('discoveredCheck');
      }
      if (!chess.isCheckmate() && isFork(chess, to)) forked = true;
      // Still down after my next move, so it was not just a trade.
      if (i > 0 && material(chess, me) - start <= -2) themes.add('sacrifice');
    }
  });

  if (forked) themes.add('fork');
  if (chess.isCheckmate()) {
    themes.add('mate');
    const king = pieces(chess, other(me)).find(p => p.type === 'k').square;
    const checker = chess.attackers(king, me)[0];
    const type = chess.get(checker)?.type;
    const home = me === 'w' ? '8' : '1';
    const shield = neighbours(king).filter(s => s[1] !== home);
    if (king[1] === home && checker[1] === home && 'rq'.includes(type) &&
      shield.every(s => chess.get(s)?.color === other(me) && !chess.attackers(s, me).length)) themes.add('backRank');
    if (type === 'n' && chess.attackers(king, me).length === 1 && neighbours(king).every(s => chess.get(s)?.color === other(me)))
      themes.add('smotheredMate');
  }
  if (themes.has('promotion')) themes.delete('sacrifice');
  if (kind === 'save') themes.add('defence');

  const startPos = new Chess(fen);
  const first = startPos.move(line[0]);
  if (!first.captured && !first.promotion && !startPos.inCheck()) themes.add('quietMove');

  const count = pieceCount(new Chess(fen));
  const moveNumber = Number(fen.split(' ')[5]);
  themes.add(count <= 6 ? 'endgame' : moveNumber <= 12 ? 'opening' : 'middlegame');
  return [...themes];
}

function neighbours(square) {
  const f = square.charCodeAt(0);
  const r = +square[1];
  const out = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 1; dr++) {
      const nf = f + df;
      const nr = r + dr;
      if ((df || dr) && nf >= 97 && nf <= 104 && nr >= 1 && nr <= 8) out.push(String.fromCharCode(nf) + nr);
    }
  return out;
}
