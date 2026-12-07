import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { applyUpdate, commitMessage, normalize, validateUpdate } from '../lib/data.js';
import { getStore, githubStore, updateData } from '../lib/store.js';

const members = ['Kirk', 'Matt', 'Tony', 'Zach', 'Zack'];
const NOW = new Date('2026-12-07T20:00:00Z');
const good = { name: 'Kirk', answeredFrom: '2026-12-07', answeredTo: '2026-12-20', free: { '2026-12-10': '18:00-22:00' } };

// ---------- Checking what the page sends ----------

test('accepts a normal save', () => {
  assert.deepEqual(validateUpdate(good, members, NOW), good);
  assert.deepEqual(validateUpdate({ ...good, free: {} }, members, NOW).free, {});
  assert.deepEqual(validateUpdate({ ...good, free: { '2026-12-20': '08:00-24:00' } }, members, NOW).free, { '2026-12-20': '08:00-24:00' });
});

test('drops anything extra the page sends', () => {
  assert.deepEqual(validateUpdate({ ...good, extra: 'x' }, members, NOW), good);
});

test('rejects bad saves with a 400', () => {
  const bad = [
    null,
    [],
    'Kirk',
    { ...good, name: 'Ringo' },
    { ...good, name: 'kirk' },
    { ...good, answeredFrom: '2026-12-32' },
    { ...good, answeredFrom: '12/07/2026' },
    { ...good, answeredTo: '2026-12-06' },
    { ...good, answeredTo: '2027-03-01' }, // more than 62 days
    { ...good, answeredFrom: '2026-11-01', answeredTo: '2026-11-14' }, // not starting today
    { ...good, free: null },
    { ...good, free: ['2026-12-10'] },
    { ...good, free: { '2026-12-25': '18:00-22:00' } }, // outside the dates answered
    { ...good, free: { '2026-12-10': '22:00-18:00' } },
    { ...good, free: { '2026-12-10': '18:00-18:00' } },
    { ...good, free: { '2026-12-10': '18:00-24:30' } },
    { ...good, free: { '2026-12-10': '6pm-10pm' } },
    { ...good, free: { '2026-12-10': 1080 } },
  ];
  for (const body of bad) {
    assert.throws(() => validateUpdate(body, members, NOW), (err) => err.status === 400, JSON.stringify(body));
  }
});

test('allows a phone a day ahead of or behind the server', () => {
  assert.ok(validateUpdate({ ...good, answeredFrom: '2026-12-08', answeredTo: '2026-12-21', free: {} }, members, NOW));
  assert.ok(validateUpdate({ ...good, answeredFrom: '2026-12-06', answeredTo: '2026-12-19', free: {} }, members, NOW));
});

test('an update replaces one member and keeps everyone else', () => {
  const before = { members: { Matt: { answeredFrom: '2026-12-06', answeredTo: '2026-12-19', free: {} }, Ringo: { free: {} } } };
  const next = applyUpdate(before, good, members, NOW);
  assert.deepEqual(Object.keys(next.members), [...members, 'Ringo']);
  assert.deepEqual(next.members.Kirk, {
    updated: '2026-12-07T20:00:00Z',
    answeredFrom: '2026-12-07',
    answeredTo: '2026-12-20',
    free: { '2026-12-10': '18:00-22:00' },
  });
  assert.deepEqual(next.members.Matt, before.members.Matt);
  assert.equal(next.members.Tony, null);
  assert.deepEqual(normalize(null, members), { members: Object.fromEntries(members.map((n) => [n, null])) });
  assert.equal(commitMessage(good), 'Kirk updated their times (free 1 of 14 days)');
});

// ---------- Saving to GitHub ----------

/** A stand-in for GitHub's contents API: just enough to test saving. */
function fakeGitHub({ repoExists = true } = {}) {
  const gh = { file: null, sha: null, commits: [], requests: [], beforeWrite: null };
  let n = 0;
  const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  gh.fetch = async (url, init = {}) => {
    gh.requests.push({ url, method: init.method || 'GET', headers: init.headers });
    const { pathname } = new URL(url);
    if (pathname === '/repos/me/band') return repoExists ? reply(200, { full_name: 'me/band' }) : reply(404, { message: 'Not Found' });
    if (pathname !== '/repos/me/band/contents/data/availability.json') return reply(404, { message: 'Not Found' });
    if ((init.method || 'GET') === 'GET') {
      if (!gh.file || !repoExists) return reply(404, { message: 'Not Found' });
      // GitHub wraps its base64 at 60 characters.
      const content = Buffer.from(gh.file).toString('base64').replace(/.{60}/g, '$&\n');
      return reply(200, { content, encoding: 'base64', sha: gh.sha });
    }
    if (gh.beforeWrite) {
      const hook = gh.beforeWrite;
      gh.beforeWrite = null;
      hook();
    }
    const body = JSON.parse(init.body);
    if (gh.file && !body.sha) return reply(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
    if (gh.file && body.sha !== gh.sha) return reply(409, { message: `data/availability.json does not match ${body.sha}` });
    gh.file = Buffer.from(body.content, 'base64').toString('utf8');
    gh.sha = `sha${++n}`;
    gh.commits.push(body.message);
    return reply(200, { content: { sha: gh.sha } });
  };
  return gh;
}

const store = (gh, extra = {}) => githubStore({ token: 'secret', repo: 'me/band', apiUrl: 'https://gh.test', fetch: gh.fetch, ...extra });

test('GitHub: the first save creates data/availability.json', async () => {
  const gh = fakeGitHub();
  const s = store(gh);
  assert.deepEqual(await s.read(), { data: null, version: null });
  const saved = await updateData(s, (d) => applyUpdate(d, good, members, NOW), 'Kirk updated their times');
  assert.equal(gh.commits.length, 1);
  assert.deepEqual(JSON.parse(gh.file), saved);
  assert.ok(gh.file.endsWith('}\n'), 'pretty-printed with a final newline');
  const { headers } = gh.requests.at(-1);
  assert.equal(headers.Authorization, 'Bearer secret');
  assert.equal(headers['User-Agent'], 'band-rehearsal');
  assert.deepEqual(s.source, { repo: 'me/band', path: 'data/availability.json', url: 'https://github.com/me/band/blob/HEAD/data/availability.json' });
});

test('GitHub: reads what was saved, including names with accents', async () => {
  const gh = fakeGitHub();
  gh.file = JSON.stringify({ members: { Kirk: { free: {}, note: 'Zoë ✓' } } });
  gh.sha = 'abc';
  assert.deepEqual(await store(gh).read(), { data: JSON.parse(gh.file), version: 'abc' });
});

test('GitHub: if someone else saves at the same moment, both saves are kept', async () => {
  const gh = fakeGitHub();
  const s = store(gh);
  await updateData(s, (d) => applyUpdate(d, good, members, NOW), 'Kirk');
  // Matt's save lands between Tony reading the file and Tony writing it.
  gh.beforeWrite = () => {
    const current = JSON.parse(gh.file);
    current.members.Matt = { answeredFrom: '2026-12-07', answeredTo: '2026-12-20', free: {} };
    gh.file = JSON.stringify(current);
    gh.sha = 'matts-commit';
  };
  const tony = { ...good, name: 'Tony', free: { '2026-12-11': '19:00-23:00' } };
  await updateData(s, (d) => applyUpdate(d, tony, members, NOW), 'Tony');
  const final = JSON.parse(gh.file);
  assert.ok(final.members.Kirk && final.members.Matt && final.members.Tony, 'nobody was lost');
  assert.equal(gh.requests.filter((r) => r.method === 'PUT').length, 3); // Kirk, Tony's clash, Tony's retry
});

test('GitHub: gives a clear message when the token is wrong', async () => {
  const s = githubStore({
    token: 'bad',
    repo: 'me/band',
    apiUrl: 'https://gh.test',
    fetch: async () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
  });
  await assert.rejects(s.read(), /GITHUB_TOKEN.*expired/);
});

test('GitHub: gives a clear message when the token cannot see the repo', async () => {
  await assert.rejects(store(fakeGitHub({ repoExists: false })).read(), /can't read me\/band.*Contents: Read and write/);
});

test('GitHub: saves to a chosen branch when GITHUB_BRANCH is set', async () => {
  const gh = fakeGitHub();
  const s = store(gh, { branch: 'data' });
  await updateData(s, (d) => applyUpdate(d, good, members, NOW), 'Kirk');
  assert.ok(gh.requests[0].url.endsWith('?ref=data'));
});

test('picks where to save from the environment', () => {
  assert.equal(getStore({ GITHUB_TOKEN: 't', GITHUB_REPO: 'a/b' }).source.repo, 'a/b');
  assert.equal(getStore({ GITHUB_TOKEN: 't', VERCEL_GIT_REPO_OWNER: 'me', VERCEL_GIT_REPO_SLUG: 'band-rehearsal' }).source.repo, 'me/band-rehearsal');
  assert.throws(() => getStore({ VERCEL: '1' }), /add a GITHUB_TOKEN/);
  assert.throws(() => getStore({ VERCEL: '1', GITHUB_TOKEN: 't' }), /GITHUB_REPO/);
  assert.equal(getStore({ DATA_FILE: '/tmp/x.json' }).source.path.endsWith('x.json'), true);
  // A token left in someone's shell for other reasons doesn't make local runs write to GitHub.
  assert.equal(getStore({ GITHUB_TOKEN: 't', DATA_FILE: '/tmp/x.json' }).source.repo, undefined);
});

// ---------- The /api/availability endpoint, saving to a local file ----------

let server;
let base;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'band-'));
  process.env.DATA_FILE = path.join(dir, 'availability.json');
  delete process.env.GITHUB_TOKEN;
  delete process.env.VERCEL;
  const { default: handler } = await import('../api/availability.js');
  server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/availability`;
});

after(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('endpoint: GET before anyone has saved lists everyone as not answered', async () => {
  const res = await fetch(base);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.deepEqual(Object.keys(body.members), members);
  assert.ok(Object.values(body.members).every((m) => m === null));
});

test('endpoint: POST saves, and GET returns it', async () => {
  const from = today();
  const res = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Zack', answeredFrom: from, answeredTo: from, free: { [from]: '19:00-23:00' } }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const saved = JSON.parse(await readFile(process.env.DATA_FILE, 'utf8'));
  assert.equal(saved.members.Zack.free[from], '19:00-23:00');
  assert.equal(saved.members.Zach, null, 'Zach and Zack are different people');
  const body = await (await fetch(base)).json();
  assert.deepEqual(body.members.Zack.free, { [from]: '19:00-23:00' });
});

test('endpoint: bad requests get a helpful error', async () => {
  const post = (body) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  let res = await post('{not json');
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not valid JSON/);
  res = await post(JSON.stringify({ name: 'Ringo' }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /isn't in the band/);
  res = await fetch(base, { method: 'DELETE' });
  assert.equal(res.status, 405);
  res = await post('x'.repeat(60_000));
  assert.equal(res.status, 413);
});
