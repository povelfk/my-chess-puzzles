// Thin UCI wrapper. Works with any transport: a Web Worker in the browser,
// a child process in Node. One search runs at a time; calls are queued.

export class Engine {
  constructor(send) {
    this.send = send;
    this.queue = Promise.resolve();
    this.current = null;
  }

  onLine(line) {
    const job = this.current;
    if (!job) return;
    if (job.waitFor) {
      if (line.startsWith(job.waitFor)) this.finish();
      return;
    }
    if (line.startsWith('info ')) parseInfo(line, job);
    else if (line.startsWith('bestmove')) this.finish();
  }

  finish() {
    const job = this.current;
    this.current = null;
    job.resolve(job);
  }

  run(job, commands) {
    const next = this.queue.then(
      () =>
        new Promise((resolve, reject) => {
          if (this.dead) return reject(this.dead);
          this.current = { ...job, resolve, reject };
          commands.forEach(c => this.send(c));
        }),
    );
    this.queue = next.catch(() => {});
    return next;
  }

  fail(error) {
    this.dead = error;
    this.current?.reject(error);
    this.current = null;
  }

  init() {
    return this.run({ waitFor: 'uciok' }, ['uci']);
  }

  newGame() {
    return this.run({ waitFor: 'readyok' }, ['ucinewgame', 'isready']);
  }

  /** Scores are from the point of view of the side to move. */
  async analyse(fen, { nodes, multipv = 1, searchmoves } = {}) {
    const go = `go nodes ${nodes}` + (searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : '');
    const job = await this.run({ lines: [], firstByDepth: {} }, [
      `setoption name MultiPV value ${multipv}`,
      `position fen ${fen}`,
      go,
    ]);
    return { lines: job.lines.filter(Boolean).slice(0, multipv), firstByDepth: job.firstByDepth };
  }
}

function parseInfo(line, job) {
  const m = line.match(/ depth (\d+) .*?(?:multipv (\d+) )?score (cp|mate) (-?\d+)( \w+bound)?.* pv (.+)$/);
  if (!m || m[5]) return;
  const index = Number(m[2] || 1) - 1;
  const pv = m[6].trim().split(/\s+/);
  job.lines[index] = { depth: +m[1], [m[3]]: +m[4], move: pv[0], pv };
  if (index === 0) job.firstByDepth[m[1]] = pv[0];
}

/** Winning chances in [-1, 1]. Same curve Lichess uses. */
export function winChances(score) {
  if (score.mate !== undefined) return score.mate > 0 ? 1 : -1;
  return 2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1;
}
