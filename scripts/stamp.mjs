// Writes a content hash into sw.js, so devices fetch a new copy when anything changes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const sw = readFileSync(new URL('sw.js', root), 'utf8').replace(/const VERSION = '.*'/, "const VERSION = 'dev'");
const files = [...sw.matchAll(/^ {2}'(.+)',$/gm)].map(m => (m[1] === './' ? 'index.html' : m[1]));
const hash = createHash('sha256').update(sw);
for (const f of files) hash.update(readFileSync(new URL(f, root)));
const version = hash.digest('hex').slice(0, 12);
writeFileSync(new URL('sw.js', root), sw.replace("'dev'", `'${version}'`));
console.log(`${files.length} files, version ${version}`);
