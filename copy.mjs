// Copies the live planner, file for file, from its first address into the folder named.
//   node copy.mjs <folder>
// The planner's own sw.js lists every file of the build with its SHA-256. Each file fetched is held to that hash, so a copy taken
// while a new build is going up, or cut short, stops here and nothing is put up. The next run tries again.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const FROM = 'https://loftyendeavors.github.io/little-river-planner/';
const out = process.argv[2];
if (!out) throw new Error('usage: node copy.mjs <folder>');
const stamp = Date.now();
const get = async file => {
  for (let turn = 1; ; turn++) {
    try {
      const res = await fetch(`${FROM}${file}?copy=${stamp}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      if (turn === 3) throw error;
      await new Promise(done => setTimeout(done, 1000 * turn));
    }
  }
};
const put = async (file, bytes) => {
  if (!/^[\w][\w./-]*$/.test(file) || file.includes('..')) throw new Error(`Not a file name to write: ${file}`);
  await mkdir(dirname(join(out, file)), { recursive: true });
  await writeFile(join(out, file), bytes);
};

const commit = (await get('deployed-commit.txt')).toString().trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('deployed-commit.txt holds no commit');
const worker = await get('sw.js');
const found = /^const FILES = (\[.*\]);$/m.exec(worker.toString());
if (!found) throw new Error('sw.js has no list of files');
const files = JSON.parse(found[1]).filter(([file]) => file !== './');
if (files.length < 50 || !files.some(([file]) => file === 'index.html')) throw new Error('the list of files is too short');

const waiting = [...files];
await Promise.all(Array.from({ length: 8 }, async () => {
  while (waiting.length) {
    const [file, hash] = waiting.shift(), bytes = await get(file);
    if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error(`${file} is not the file this build names`);
    await put(file, bytes);
  }
}));
// not in the list, since the offline copy does without them
for (const file of ['privacy.html', 'LICENSE', 'fonts/LICENSES.txt', 'readers/LICENSES.txt']) await put(file, await get(file));
await put('sw.js', worker);
await put('deployed-commit.txt', Buffer.from(commit + '\n'));
if ((await get('deployed-commit.txt')).toString().trim() !== commit) throw new Error('A new build went up during the copy');
console.log(`${files.length + 6} files of ${commit}`);
