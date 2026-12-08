// Where data/availability.json lives.
//
// On Vercel, with a GITHUB_TOKEN set, it is read from and committed to the
// GitHub repo, so every save is a commit you can see on GitHub. Without a
// token (on your own computer, for trying it out) it is the local file.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './data.js';

export const DATA_PATH = 'data/availability.json';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toJson = (data) => `${JSON.stringify(data, null, 2)}\n`;

export function getStore(env = process.env) {
  // On Vercel the repo is known from the deployment; elsewhere set GITHUB_REPO.
  const repo =
    env.GITHUB_REPO ||
    (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG && `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`);
  if (env.GITHUB_TOKEN && repo) {
    return githubStore({ token: env.GITHUB_TOKEN, repo, branch: env.GITHUB_BRANCH, apiUrl: env.GITHUB_API_URL });
  }
  if (env.VERCEL) {
    throw new HttpError(
      500,
      env.GITHUB_TOKEN
        ? "Set a GITHUB_REPO environment variable in Vercel to the repo's owner/name (see the README)."
        : "Saving isn't set up yet: add a GITHUB_TOKEN environment variable in Vercel (see the README).",
    );
  }
  // On your own computer, a GITHUB_TOKEN alone (many people have one set) doesn't switch to GitHub.
  return fileStore(env.DATA_FILE || path.join(ROOT, DATA_PATH));
}

/**
 * Reads the data, changes it with `change`, and saves it. If someone else saved
 * in between, it starts over from their version so nobody's answers are lost.
 */
export async function updateData(store, change, message, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    const { data, version } = await store.read();
    const next = change(data);
    if (await store.write(next, version, message)) return next;
    await sleep(200 * (i + 1));
  }
  throw new HttpError(503, 'Lots of people are saving right now. Try again in a moment.');
}

export function githubStore({ token, repo, branch, apiUrl, fetch = globalThis.fetch }) {
  const api = (apiUrl || 'https://api.github.com').replace(/\/$/, '');
  const fileUrl = `${api}/repos/${repo}/contents/${DATA_PATH}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'band-rehearsal',
  };

  async function call(url, init = {}) {
    let res;
    try {
      res = await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
    } catch {
      throw new HttpError(502, "Couldn't reach GitHub. Try again in a moment.");
    }
    const body = await res.json().catch(() => ({}));
    return { res, body };
  }

  function problem(res, body, doing) {
    if (res.status === 401) {
      return new HttpError(502, 'GitHub rejected the GITHUB_TOKEN. It may have expired: make a new one (see the README).');
    }
    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
      return new HttpError(503, 'GitHub is busy right now. Try again in a few minutes.');
    }
    if (res.status === 403 || res.status === 404) {
      return new HttpError(
        502,
        `The GITHUB_TOKEN can't ${doing} ${repo}. Give it access to that repo with "Contents: Read and write" (see the README).`,
      );
    }
    return new HttpError(502, `GitHub error ${res.status}: ${body.message || 'unknown'}`);
  }

  return {
    source: {
      repo,
      path: DATA_PATH,
      url: `https://github.com/${repo}/blob/${branch || 'HEAD'}/${DATA_PATH}`,
    },

    async read() {
      const { res, body } = await call(branch ? `${fileUrl}?ref=${encodeURIComponent(branch)}` : fileUrl);
      if (res.status === 404) {
        // No file yet is fine (the first save creates it). No repo is not.
        const check = await call(`${api}/repos/${repo}`);
        if (check.res.ok) return { data: null, version: null };
        throw problem(check.res, check.body, 'read');
      }
      if (!res.ok) throw problem(res, body, 'read');
      try {
        return { data: JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')), version: body.sha };
      } catch {
        throw new HttpError(500, `${DATA_PATH} on GitHub isn't valid JSON. Fix or delete it there.`);
      }
    },

    /** Commits the data. Returns false if the file changed since `version` was read. */
    async write(data, version, message) {
      const payload = { message, content: Buffer.from(toJson(data)).toString('base64') };
      if (version) payload.sha = version;
      if (branch) payload.branch = branch;
      const { res, body } = await call(fileUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 409 || (res.status === 422 && /sha/i.test(body.message || ''))) return false;
      if (!res.ok) throw problem(res, body, 'save to');
      return true;
    },
  };
}

export function fileStore(file) {
  let queue = Promise.resolve();
  return {
    source: { path: path.relative(ROOT, file) || file },

    async read() {
      // Wait for any save in progress, so two quick saves can't overwrite each other.
      await queue;
      try {
        return { data: JSON.parse(await readFile(file, 'utf8')), version: null };
      } catch (err) {
        if (err.code === 'ENOENT') return { data: null, version: null };
        throw new HttpError(500, `${file} isn't valid JSON.`);
      }
    },

    async write(data) {
      const save = queue.then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, toJson(data));
        await rename(temp, file);
      });
      queue = save.catch(() => {});
      await save;
      return true;
    },
  };
}
