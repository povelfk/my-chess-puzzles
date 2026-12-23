// chess.com Published Data API: read-only, no key. Requests must be serial.

const API = 'https://api.chess.com/pub/player/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url, headers) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();
    if (res.status === 404) throw new Error(`chess.com has nothing at ${url}`);
    if (attempt >= 4 || (res.status !== 429 && res.status < 500))
      throw new Error(`chess.com answered ${res.status} for ${url}`);
    await sleep(2000 * 2 ** attempt);
  }
}

/** Monthly archive URLs, newest first. */
export async function listArchives(username, headers) {
  const { archives } = await getJson(`${API}${encodeURIComponent(username.toLowerCase())}/games/archives`, headers);
  return archives.reverse();
}

export async function fetchArchive(url, username, headers) {
  const { games } = await getJson(url, headers);
  return games
    .map(g => normalise(g, username))
    .filter(Boolean)
    .sort((a, b) => b.end - a.end);
}

/** Archive URLs end in /YYYY/MM. True if the month can hold games after `time` (unix seconds). */
export function archiveMayContain(url, time) {
  const [year, month] = url.split('/').slice(-2).map(Number);
  return Date.UTC(year, month, 1) / 1000 > time;
}

const DRAWS = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];

export function normalise(g, username) {
  if (g.rules !== 'chess' || !g.pgn) return null;
  if (/\[SetUp "1"\]/.test(g.pgn)) return null;
  const color = g.white.username.toLowerCase() === username.toLowerCase() ? 'white' : 'black';
  const me = g[color];
  const them = g[color === 'white' ? 'black' : 'white'];
  return {
    id: g.url.split('/').pop(),
    url: g.url,
    pgn: g.pgn,
    color,
    result: me.result === 'win' ? 'win' : DRAWS.includes(me.result) ? 'draw' : 'loss',
    opponent: them.username,
    opponentRating: them.rating,
    rating: me.rating,
    speed: g.time_class,
    end: g.end_time,
  };
}
