import { store, mixedQueue } from './store.js';
import { playSession } from './play.js';
import { syncNewGames } from './sync.js';

const app = document.getElementById('app');

export const THEME_NAMES = {
  mate: 'Checkmate', backRank: 'Back rank', smotheredMate: 'Smothered mate', fork: 'Fork', hangingPiece: 'Hanging piece',
  sacrifice: 'Sacrifice', promotion: 'Promotion', discoveredCheck: 'Discovered check', doubleCheck: 'Double check',
  enPassant: 'En passant', quietMove: 'Quiet move', defence: 'Defence', opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame',
};
const SPEED_NAMES = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', daily: 'Daily' };

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...children.flat().filter(c => c != null && c !== false));
  return node;
}

const filters = { outcome: 'all', theme: 'all', speed: 'all', color: 'all', status: 'all' };

function filtered() {
  return store.puzzles.filter(p => {
    const pr = store.progress[p.id];
    return (
      (filters.outcome === 'all' || (filters.outcome === 'found') === p.found) &&
      (filters.theme === 'all' || p.themes.includes(filters.theme)) &&
      (filters.speed === 'all' || p.game.speed === filters.speed) &&
      (filters.color === 'all' || p.game.color === filters.color) &&
      (filters.status === 'all' || (filters.status === 'new' ? !pr : filters.status === 'failed' ? pr && !pr.last : pr?.last))
    );
  });
}

function select(name, label, options, onchange) {
  return el('label', { class: 'field' }, el('span', {}, label),
    el('select', { onchange: e => { filters[name] = e.target.value; onchange(); } },
      options.map(([value, text]) => el('option', { value, selected: filters[name] === value }, text))));
}

let leave = () => {};

function show(view, ...args) {
  leave();
  leave = () => {};
  app.replaceChildren();
  scrollTo(0, 0);
  leave = view(...args) ?? (() => {});
}

function play(options) {
  history.pushState({ playing: true }, '');
  show(() => playSession(app, { ...options, onExit: () => history.back() }));
}
addEventListener('popstate', () => show(home));

function home() {
  if (!store.puzzles.length) return emptyHome();
  const due = store.due().length;
  const fresh = store.fresh().length;
  const missed = store.puzzles.filter(p => !p.found).length;
  const today = due ? `${due} to review, ${fresh} new` : `${fresh} new`;

  const count = el('span', {});
  const start = el('button', { class: 'button', onclick: () => play({ title: 'Your selection', queue: shuffle(filtered()) }) });
  const refresh = () => {
    const n = filtered().length;
    start.textContent = n ? `Play ${n} ${n === 1 ? 'puzzle' : 'puzzles'}` : 'No puzzles match';
    start.disabled = !n;
  };
  const themes = Object.entries(THEME_NAMES).filter(([k]) => store.puzzles.some(p => p.themes.includes(k)));
  const speeds = Object.entries(SPEED_NAMES).filter(([k]) => store.puzzles.some(p => p.game.speed === k));
  refresh();

  app.append(
    el('div', { class: 'home' },
      el('header', {},
        el('h1', {}, 'My chess puzzles'),
        el('p', { class: 'muted' }, `${store.puzzles.length.toLocaleString()} positions from ${gamesCount()} games by ${store.meta.username}. You missed ${missed.toLocaleString()} of them at the board.`)),
      el('div', { class: 'modes' },
        el('button', { class: 'mode primary', disabled: !due && !fresh, onclick: () => play({ title: 'Training', queue: mixedQueue() }) },
          el('strong', {}, 'Train'), el('span', {}, today)),
        el('button', { class: 'mode', onclick: () => play({ title: 'Rush', rush: true, queue: rushQueue() }) },
          el('strong', {}, 'Rush'), el('span', {}, `5 minutes, 3 lives. Best: ${store.stats.rushBest}`))),
      stats(),
      el('section', {}, el('h2', {}, 'Pick your own'),
        el('div', { class: 'fields' },
          select('outcome', 'In the game', [['all', 'Missed or found'], ['missed', 'I missed it'], ['found', 'I found it']], refresh),
          select('theme', 'Theme', [['all', 'Any theme'], ...themes], refresh),
          select('status', 'Status', [['all', 'Any status'], ['new', 'Not tried'], ['failed', 'Failed last time'], ['solved', 'Solved']], refresh),
          select('speed', 'Time control', [['all', 'Any time control'], ...speeds], refresh),
          select('color', 'Playing as', [['all', 'Either colour'], ['white', 'White'], ['black', 'Black']], refresh)),
        start, count),
      syncSection(),
      backupSection()));
}

function gamesCount() {
  return ((store.meta.gamesAnalysed ?? 0) + store.local.analysed.length).toLocaleString();
}

function stats() {
  const tried = Object.values(store.progress);
  const solved = tried.filter(p => p.last).length;
  const streak = store.streak();
  const item = (value, label) => el('div', {}, el('dd', {}, String(value)), el('dt', {}, label));
  return el('dl', { class: 'stats' },
    item(solved.toLocaleString(), 'solved'),
    item(tried.length ? store.stats.level : '–', 'puzzle level'),
    item(streak, streak === 1 ? 'day in a row' : 'days in a row'));
}

function syncSection() {
  const status = el('p', { class: 'muted', role: 'status' }, 'Checks chess.com and analyses games you played since the last update, on this device.');
  let abort = null;
  const button = el('button', { class: 'button quiet', onclick: async () => {
    if (abort) return abort.abort();
    abort = new AbortController();
    button.textContent = 'Stop after this game';
    try {
      await syncNewGames({ onStatus: t => (status.textContent = t), signal: abort.signal });
    } catch (e) {
      status.textContent = navigator.onLine ? `Could not finish: ${e.message}` : 'You are offline. Try again when you have a connection.';
    }
    abort = null;
    button.textContent = 'Get new games';
  } }, 'Get new games');
  return el('section', {}, el('h2', {}, 'New games'), status, button);
}

function backupSection() {
  const status = el('p', { class: 'muted', role: 'status' }, 'Progress is kept on this device. Save a file here and open it on your other device to carry it over.');
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    try {
      store.import(await file.files[0].text());
      show(home);
    } catch (e) {
      status.textContent = `Could not read that file. ${e.message}`;
    }
  } });
  const save = async () => {
    const f = new File([store.export()], 'chess-puzzles-progress.json', { type: 'application/json' });
    if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer: coarse)').matches) return navigator.share({ files: [f] }).catch(() => {});
    const a = el('a', { href: URL.createObjectURL(f), download: f.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return el('section', {}, el('h2', {}, 'Move progress between devices'), status,
    el('div', { class: 'row' }, el('button', { class: 'button quiet', onclick: save }, 'Save progress'),
      el('button', { class: 'button quiet', onclick: () => file.click() }, 'Load progress'), file));
}

function emptyHome() {
  app.append(el('div', { class: 'home' }, el('header', {}, el('h1', {}, 'My chess puzzles'),
    el('p', {}, 'There are no puzzles yet. Run the “Update puzzles and deploy” workflow in the GitHub repository, or open this page online once.'))));
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Easy first, getting harder. */
function rushQueue() {
  const pool = shuffle(store.puzzles).slice(0, 60);
  return pool.sort((a, b) => a.rating - b.rating);
}

await store.init();
show(home);
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
