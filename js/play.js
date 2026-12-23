import { Chess } from '../vendor/chess.js';
import { Chessground } from '../vendor/chessground/chessground.min.js';
import { winChances } from './core/engine.js';
import { getEngine } from './browser-engine.js';
import { store } from './store.js';
import { el, THEME_NAMES } from './app.js';

const RUSH_MS = 5 * 60_000;
const wait = ms => new Promise(r => setTimeout(r, ms));
const colorName = c => (c === 'w' ? 'white' : 'black');
const squares = uci => [uci.slice(0, 2), uci.slice(2, 4)];

export function toDests(chess) {
  const dests = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    dests.get(m.from).push(m.to);
  }
  return dests;
}

function sanLine(fen, moves) {
  const c = new Chess(fen);
  return moves.map((m, i) => {
    const n = c.moveNumber();
    const prefix = c.turn() === 'w' ? `${n}. ` : i === 0 ? `${n}… ` : '';
    return prefix + c.move(m).san;
  }).join(' ');
}

const showScore = s => (typeof s === 'string' ? `mate in ${Math.abs(s.slice(1))}${s.includes('-') ? ' against you' : ''}` : (s > 0 ? '+' : '') + (s / 100).toFixed(1));

export function playSession(root, { title, queue, rush = false, onExit }) {
  let index = -1;
  let puzzle, start, chess, step, mistakes, hints, state, token = 0;
  let review = null; // {fens, moves, at}
  let score = 0;
  let lives = 3;
  let alive = true;
  let timer;
  const endsAt = Date.now() + RUSH_MS;

  const counter = el('span', { class: 'counter' });
  const goal = el('h1', { class: 'goal' });
  const context = el('p', { class: 'muted' });
  const boardEl = el('div', { class: 'cg-wrap' });
  const promo = el('div', { class: 'promo', hidden: true });
  const feedback = el('div', { class: 'feedback', role: 'status' });
  const actions = el('div', { class: 'actions' });
  root.append(el('div', { class: 'play' },
    el('nav', {}, el('button', { class: 'back', onclick: onExit }, '‹ Home'), el('span', { class: 'title' }, title), counter),
    el('div', { class: 'prompt' }, goal, context),
    el('div', { class: 'board' }, boardEl, promo),
    el('div', { class: 'side' }, feedback, actions)));

  const ground = Chessground(boardEl, {
    coordinates: true,
    animation: { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220 },
    movable: { free: false, showDests: true },
    premovable: { enabled: false },
    draggable: { showGhost: true },
    drawable: { enabled: true, eraseOnClick: true },
  });
  const onResize = () => ground.redrawAll();
  addEventListener('resize', onResize);

  const onKey = e => {
    if (e.target.matches?.('select, input') || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowLeft' && review) stepReview(-1);
    else if (e.key === 'ArrowRight' && review) stepReview(1);
    else if (e.key === 'Enter' && state === 'done' && !e.target.closest?.('button')) next();
    else return;
    e.preventDefault();
  };
  addEventListener('keydown', onKey);

  if (rush) timer = setInterval(tick, 250);

  function tick() {
    const left = Math.max(0, endsAt - Date.now());
    const s = Math.ceil(left / 1000);
    counter.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}  ·  ${score} solved  ·  ${lives} ${lives === 1 ? 'life' : 'lives'}`;
    if (!left) finishRush('Time is up');
  }

  function setBoard(movable, last) {
    const turn = colorName(chess.turn());
    ground.set({
      fen: chess.fen(),
      turnColor: turn,
      lastMove: last ? squares(last) : undefined,
      check: chess.inCheck(),
      movable: { color: movable ? turn : undefined, dests: movable ? toDests(chess) : new Map(), events: { after: onMove } },
    });
  }

  async function next() {
    const mine = ++token;
    index++;
    scrollTo(0, 0);
    review = null;
    promo.hidden = true;
    if (index >= queue.length) return rush ? finishRush('You cleared every puzzle') : finishQueue();
    puzzle = queue[index];
    mistakes = hints = step = 0;
    state = 'intro';
    chess = new Chess(puzzle.fen);
    ground.set({ orientation: puzzle.game.color, drawable: { autoShapes: [] }, animation: { enabled: false } });
    setBoard(false);
    ground.set({ animation: { enabled: true } });
    if (rush) tick();
    else counter.textContent = `${index + 1} of ${queue.length}`;
    goal.textContent = puzzle.kind === 'mate' ? `Mate in ${puzzle.mateIn}` : puzzle.kind === 'win' ? 'Find the winning move' : 'Only one move holds. Find it';
    context.textContent = `You are ${puzzle.game.color}, against ${puzzle.game.opponent} (${puzzle.game.opponentRating}), ${puzzle.game.speed}, ${new Date(puzzle.game.end * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
    say('');
    buttons();
    await wait(rush ? 250 : 500);
    if (!alive || mine !== token) return;
    chess.move(puzzle.last);
    start = chess.fen();
    setBoard(true, puzzle.last);
    solving();
  }

  function solving() {
    state = 'solving';
    if (!rush) buttons(['Hint', hint, 'quiet'], ['Show solution', giveUp, 'quiet']);
  }

  function say(headline, tone, ...body) {
    feedback.className = `feedback ${tone ?? ''}`;
    feedback.replaceChildren(...(headline ? [el('strong', {}, headline)] : []), ...body.map(b => (typeof b === 'string' ? el('p', {}, b) : b)));
  }

  function buttons(...list) {
    actions.replaceChildren(...list.filter(Boolean).map(([label, onclick, kind]) => el('button', { class: `button ${kind ?? ''}`, onclick }, label)));
  }

  function onMove(from, to) {
    const options = chess.moves({ verbose: true }).filter(m => m.from === from && m.to === to);
    if (options.length > 1) return askPromotion(from, to);
    submit(from + to);
  }

  function askPromotion(from, to) {
    const color = colorName(chess.turn());
    promo.replaceChildren(...['queen', 'knight', 'rook', 'bishop'].map(role =>
      el('button', { 'aria-label': role, onclick: () => { promo.hidden = true; submit(from + to + (role === 'knight' ? 'n' : role[0])); } }, el('piece', { class: `${role} ${color}` }))),
      el('button', { class: 'cancel', onclick: () => { promo.hidden = true; setBoard(true); } }, 'Cancel'));
    promo.hidden = false;
  }

  async function submit(uci) {
    if (state === 'explore') return exploreMove(uci);
    if (state !== 'solving') return;
    const mine = token;
    const before = chess.fen();
    chess.move(uci);
    ground.set({ drawable: { autoShapes: [] } });
    // Any checkmate solves the puzzle, whichever one it is.
    const right = uci === puzzle.line[step] || chess.isCheckmate();
    setBoard(false, uci);
    if (!right) return wrong(uci, before);
    if (chess.isCheckmate() || step + 1 >= puzzle.line.length) return solved();
    state = 'reply';
    say('Yes, keep going', 'good');
    buttons();
    await wait(350);
    if (!alive || mine !== token) return;
    const reply = puzzle.line[step + 1];
    chess.move(reply);
    step += 2;
    setBoard(true, reply);
    solving();
  }

  async function wrong(uci, before) {
    mistakes++;
    state = 'wrong';
    const mine = token;
    if (rush) {
      lives--;
      store.record(puzzle, false);
      say('Not that one', 'bad');
      arrow(puzzle.line[step], 'green');
      chess = new Chess(before);
      setBoard(false);
      tick();
      await wait(1300);
      if (!alive || mine !== token) return;
      return lives ? next() : finishRush('Out of lives');
    }
    const retry = () => {
      token++; // drops any engine answer still on its way
      chess = new Chess(before);
      ground.set({ drawable: { autoShapes: [] } });
      setBoard(true, step ? puzzle.line[step - 1] : puzzle.last);
      say('');
      solving();
    };
    buttons(['Try again', retry], ['Show solution', giveUp, 'quiet']);
    const same = step === 0 && uci === puzzle.played;
    const headline = same ? 'That is what you played in the game' : 'Not that one';
    const after = chess.fen();
    const explain = (reply, s) => {
      const theirs = reply && new Chess(after).move(reply).san;
      if (reply) arrow(reply, 'red');
      // s is from my point of view
      const good = s && (s.mate > 0 || s.cp >= 200);
      say(headline, 'bad', good && puzzle.kind === 'mate' ? `It still wins, but there is a mate in ${puzzle.mateIn - step / 2}.` : theirs ? `${theirs} is the answer to it.` : '');
    };
    if (same && puzzle.refutation?.length) {
      const e = puzzle.playedEval;
      return explain(puzzle.refutation[0], typeof e === 'string' ? { mate: Number(e.slice(1)) } : { cp: e });
    }
    say(headline, 'bad');
    if (chess.isGameOver()) return say(headline, 'bad', 'That ends the game as a draw.');
    try {
      const { lines } = await (await getEngine()).analyse(after, { nodes: 100_000 });
      if (!alive || mine !== token || state !== 'wrong' || !lines[0]) return;
      const [l] = lines;
      explain(l.move, l.mate !== undefined ? { mate: -l.mate } : { cp: -l.cp });
    } catch { /* the verdict stands without an explanation */ }
  }

  function arrow(uci, brush) {
    const [orig, dest] = squares(uci);
    ground.set({ drawable: { autoShapes: [{ orig, dest, brush }] } });
  }

  function hint() {
    hints++;
    const move = puzzle.line[step];
    if (hints % 2) {
      ground.set({ drawable: { autoShapes: [{ orig: move.slice(0, 2), brush: 'green' }] } });
      say('Move this piece');
    } else arrow(move, 'green');
  }

  function solved() {
    if (rush) {
      score++;
      store.record(puzzle, true);
      say('Correct', 'good');
      tick();
      state = 'done';
      const mine = token;
      return wait(450).then(() => alive && mine === token && next());
    }
    const clean = !mistakes && !hints;
    store.record(puzzle, clean);
    finish(clean ? 'Solved' : 'Solved, with help. It will come back soon', 'good');
  }

  function giveUp() {
    token++;
    store.record(puzzle, false);
    finish('Here is the solution. It will come back soon', '');
  }

  function finish(headline, tone) {
    state = 'done';
    ground.set({ drawable: { autoShapes: [] } });
    const moves = [...puzzle.line, ...puzzle.after];
    const c = new Chess(start);
    const fens = [start];
    for (const m of moves) {
      c.move(m);
      fens.push(c.fen());
    }
    const shownSolution = tone === '' ? 0 : puzzle.line.length;
    review = { fens, moves, at: shownSolution };
    showReview();
    const tags = puzzle.themes.map(t => el('li', {}, THEME_NAMES[t]));
    const story = puzzle.found
      ? 'You found this one in the game.'
      : `In the game you played ${sanLine(start, [puzzle.played])}${puzzle.playedEval !== undefined ? ` (${showScore(puzzle.playedEval)}` + ` instead of ${showScore(puzzle.eval)})` : ''}.`;
    const lineText = el('p', { class: 'line' }, el('b', {}, sanLine(start, puzzle.line)), puzzle.after.length ? ` ${sanLine(new Chess(fens[puzzle.line.length]).fen(), puzzle.after)}` : '');
    say(headline, tone, lineText, story,
      el('ul', { class: 'tags' }, tags),
      el('p', { class: 'muted' }, `Difficulty ${puzzle.rating}. `, el('a', { href: puzzle.game.url, target: '_blank', rel: 'noopener' }, 'Open the game')));
    doneButtons();
  }

  function doneButtons() {
    buttons(['Next puzzle', next]);
    actions.append(el('div', { class: 'row' },
      el('button', { class: 'button quiet', 'aria-label': 'Step back', onclick: () => stepReview(-1) }, '‹'),
      el('button', { class: 'button quiet', 'aria-label': 'Step forward', onclick: () => stepReview(1) }, '›'),
      el('button', { class: 'button quiet', onclick: explore }, 'Explore')));
  }

  function showReview() {
    chess = new Chess(review.fens[review.at]);
    setBoard(false, review.at ? review.moves[review.at - 1] : puzzle.last);
  }

  function stepReview(by) {
    const at = review.at + by;
    if (at < 0 || at >= review.fens.length) return;
    review.at = at;
    showReview();
  }

  // Free analysis from the position on the board, with Stockfish's opinion.
  let trail;
  function explore() {
    state = 'explore';
    trail = [{ fen: chess.fen(), last: undefined }];
    review = null;
    say('Explore', '', 'Move either side. Stockfish is thinking…');
    buttons(['Next puzzle', next]);
    actions.append(el('div', { class: 'row' }, el('button', { class: 'button quiet', onclick: () => {
      if (trail.length < 2) return;
      trail.pop();
      chess = new Chess(trail.at(-1).fen);
      evaluate();
    } }, 'Take back')));
    evaluate();
  }

  function exploreMove(uci) {
    chess.move(uci);
    trail.push({ fen: chess.fen(), last: uci });
    evaluate();
  }

  async function evaluate() {
    const mine = ++token;
    const fen = chess.fen();
    ground.set({ drawable: { autoShapes: [] } });
    setBoard(true, trail.at(-1).last);
    if (chess.isGameOver()) return say(chess.isCheckmate() ? 'Checkmate' : 'Draw', '');
    try {
      const { lines: [best] } = await (await getEngine()).analyse(fen, { nodes: 400_000 });
      if (!alive || mine !== token || !best) return;
      const sign = colorName(chess.turn()) === puzzle.game.color ? 1 : -1;
      const s = best.mate !== undefined ? `#${best.mate * sign}` : best.cp * sign;
      const percent = Math.round(50 + 50 * sign * winChances(best));
      arrow(best.move, 'blue');
      say('Explore', '', `For you: ${showScore(s)}, about ${percent}% to win.`, el('p', { class: 'line' }, `Best: ${sanLine(fen, best.pv.slice(0, 5))}`));
    } catch (e) {
      if (alive && mine === token) say('Explore', '', `Stockfish did not start: ${e.message}`);
    }
  }

  function endScreen(headline, ...body) {
    token++;
    state = 'over';
    review = null;
    clearInterval(timer);
    ground.set({ movable: { color: undefined }, drawable: { autoShapes: [] } });
    promo.hidden = true;
    goal.textContent = headline;
    context.textContent = '';
    say('', '', ...body);
    buttons(['Back to home', onExit]);
  }

  function finishQueue() {
    endScreen('That was the last one', 'Puzzles you failed come back in ten minutes, the others in a few days.');
  }

  function finishRush(reason) {
    if (state === 'over') return;
    const best = score > store.stats.rushBest;
    if (best) {
      store.stats.rushBest = score;
      store.save();
    }
    endScreen(`${reason}. You solved ${score}`, best ? 'That is a new best.' : `Your best is ${store.stats.rushBest}.`);
  }

  next();
  return () => {
    alive = false;
    clearInterval(timer);
    removeEventListener('resize', onResize);
    removeEventListener('keydown', onKey);
    ground.destroy();
  };
}
