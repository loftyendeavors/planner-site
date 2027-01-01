// Copies the live planner, file for file, from its first address into the folder named.
//   node copy.mjs <folder>
// Two lists say what to take. The planner's own sw.js lists what an offline copy needs, each file with its SHA-256. It leaves out what
// only a page with signal uses, such as the sign-in's pictures, so the rest is read from the planner's repository at the commit that is
// live: every file in the folders its pages.yml serves, held to the hash git keeps. A file that is missing or is not the one named
// stops the copy, and nothing is put up. So does a build that changes meanwhile. The next run tries again.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const FROM = 'https://loftyendeavors.github.io/little-river-planner/';
const REPO = 'loftyendeavors/little-river-planner';
const out = process.argv[2];
if (!out) throw new Error('usage: node copy.mjs <folder>');
const stamp = Date.now();
const get = async (file, mayLack) => {
  for (let turn = 1; ; turn++) {
    try {
      const res = await fetch(`${FROM}${file}?copy=${stamp}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (mayLack && res.status === 404) return null;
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

const ask = async (url, headers) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
};
const pages = await (await ask(`https://raw.githubusercontent.com/${REPO}/${commit}/.github/workflows/pages.yml`)).text();
const serve = /^ *SERVE: (.+)$/m.exec(pages);
if (!serve) throw new Error('pages.yml does not say what is served');
const served = serve[1].trim().split(/\s+/);
const token = process.env.GITHUB_TOKEN;
const tree = await (await ask(`https://api.github.com/repos/${REPO}/git/trees/${commit}?recursive=1`, token ? { authorization: `Bearer ${token}` } : {})).json();
if (tree.truncated) throw new Error('GitHub cut the list of files short');
const listed = new Set(files.map(([file]) => file));
const rest = tree.tree.filter(one => one.type === 'blob' && !listed.has(one.path) && served.some(name => one.path === name || one.path.startsWith(`${name}/`)));
if (rest.length < 10) throw new Error('the repository’s list of files is too short');

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const waiting = [...files.map(([file, hash]) => [file, hash, sha256]), ...rest.map(one => [one.path, one.sha, blob])];
const total = waiting.length;
let joined = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (waiting.length) {
    const [file, hash, of] = waiting.shift(), bytes = await get(file, of === blob && /^(js|css)\/[^/]+\.(js|css)$/.test(file));
    if (!bytes) { joined++; continue; }   // the build joins most scripts and styles into packs, which sw.js lists, and serves no loose copy
    if (of(bytes) !== hash) throw new Error(`${file} is not the file this build names`);
    await put(file, bytes);
  }
}));
await put('sw.js', worker);
await put('deployed-commit.txt', Buffer.from(commit + '\n'));
if ((await get('deployed-commit.txt')).toString().trim() !== commit) throw new Error('A new build went up during the copy');
console.log(`${total - joined + 2} files of ${commit}; ${joined} more are inside its packs`);
