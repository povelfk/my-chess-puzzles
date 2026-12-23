// Puzzles come from data/puzzles.json plus any made on this device.
// Progress lives in localStorage, on this device only.
import { dedupe } from './core/generator.js';

const KEYS = { progress: 'progress.v1', stats: 'stats.v1', local: 'local.v1' };
const DAY = 86_400_000;
const INTERVALS = [0, 1, 3, 7, 21, 60]; // days until a puzzle returns, by box

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

export const store = {
  meta: {},
  puzzles: [],
  progress: load(KEYS.progress, {}),
  stats: { level: 1200, rushBest: 0, days: {}, ...load(KEYS.stats, {}) },
  local: { puzzles: [], analysed: [], ...load(KEYS.local, {}) },

  async init() {
    try {
      const res = await fetch('data/puzzles.json');
      if (!res.ok) throw new Error(res.status);
      const { puzzles, ...meta } = await res.json();
      this.meta = meta;
      this.shipped = puzzles;
    } catch {
      this.shipped = [];
    }
    this.merge();
  },

  merge() {
    this.puzzles = dedupe([...this.shipped, ...this.local.puzzles]);
  },

  addLocal(puzzles, gameId) {
    this.local.puzzles.push(...puzzles);
    this.local.analysed.push(gameId);
    this.merge();
    return write(KEYS.local, this.local);
  },

  /** One attempt. Clean means solved with no wrong move and no hint. */
  record(puzzle, clean, now = Date.now()) {
    const p = this.progress[puzzle.id] ?? { box: 0, tries: 0, clean: 0 };
    const isNew = p.tries === 0;
    p.tries++;
    if (clean) p.clean++;
    p.box = clean ? Math.min(p.box + (isNew ? 2 : 1), INTERVALS.length - 1) : 0;
    p.due = now + (clean ? INTERVALS[p.box] * DAY : 10 * 60_000);
    p.last = clean ? 1 : 0;
    this.progress[puzzle.id] = p;
    if (isNew) {
      const expected = 1 / (1 + 10 ** ((puzzle.rating - this.stats.level) / 400));
      const k = Object.keys(this.progress).length < 30 ? 48 : 24;
      this.stats.level = Math.round(this.stats.level + k * ((clean ? 1 : 0) - expected));
    }
    const today = dayKey(now);
    this.stats.days[today] = (this.stats.days[today] ?? 0) + 1;
    this.save();
  },

  save() {
    write(KEYS.progress, this.progress);
    write(KEYS.stats, this.stats);
  },

  due(now = Date.now()) {
    return this.puzzles.filter(p => this.progress[p.id]?.due <= now).sort((a, b) => this.progress[a.id].due - this.progress[b.id].due);
  },

  fresh() {
    return this.puzzles.filter(p => !this.progress[p.id]);
  },

  streak(now = Date.now()) {
    let n = 0;
    const d = new Date(now);
    if (!this.stats.days[dayKey(d)]) d.setDate(d.getDate() - 1);
    while (this.stats.days[dayKey(d)]) {
      n++;
      d.setDate(d.getDate() - 1);
    }
    return n;
  },

  export() {
    return JSON.stringify({ app: 'my-chess-puzzles', progress: this.progress, stats: this.stats, local: this.local });
  },

  import(text) {
    const data = JSON.parse(text);
    if (data.app !== 'my-chess-puzzles') throw new Error('That is not a backup from this app.');
    // Keep whichever device knows a puzzle better.
    for (const [id, p] of Object.entries(data.progress))
      if ((this.progress[id]?.tries ?? 0) <= p.tries) this.progress[id] = p;
    for (const [day, n] of Object.entries(data.stats.days)) this.stats.days[day] = Math.max(this.stats.days[day] ?? 0, n);
    this.stats.level = data.stats.level;
    this.stats.rushBest = Math.max(this.stats.rushBest, data.stats.rushBest);
    this.local.puzzles.push(...data.local.puzzles);
    this.local.analysed = [...new Set([...this.local.analysed, ...data.local.analysed])];
    this.local.puzzles = dedupe(this.local.puzzles);
    write(KEYS.local, this.local);
    this.save();
    this.merge();
  },
};

function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Due reviews first, then new puzzles near my level, missed ones favoured. */
export function mixedQueue() {
  const reviews = store.due();
  const { level } = store.stats;
  const cost = p => Math.abs(p.rating - level - 50) + (p.found ? 150 : 0) + Math.random() * 250;
  const fresh = store
    .fresh()
    .map(p => [cost(p), p])
    .sort((a, b) => a[0] - b[0])
    .map(x => x[1]);
  return [...reviews, ...fresh];
}
