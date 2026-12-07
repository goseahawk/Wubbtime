// GET  /api/availability  → everyone's saved times
// POST /api/availability  → save one member's times: { name, answeredFrom, answeredTo, free }
//
// Runs as a Vercel function. Saves are committed to data/availability.json in
// the GitHub repo (see lib/store.js).

import band from '../public/band.config.js';
import { applyUpdate, commitMessage, HttpError, normalize, validateUpdate } from '../lib/data.js';
import { getStore, updateData } from '../lib/store.js';

const MAX_BODY = 50_000;

export default async function handler(req, res) {
  try {
    const store = getStore();
    if (req.method === 'GET' || req.method === 'HEAD') {
      const { data } = await store.read();
      return send(res, 200, { ...normalize(data, band.members), source: store.source });
    }
    if (req.method === 'POST') {
      const update = validateUpdate(await readJson(req), band.members);
      const data = await updateData(store, (current) => applyUpdate(current, update, band.members), commitMessage(update));
      return send(res, 200, { ...normalize(data, band.members), source: store.source });
    }
    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { error: 'Use GET or POST.' });
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    const message = err instanceof HttpError ? err.message : 'Something went wrong on the server.';
    return send(res, err.status || 500, { error: message });
  }
}

async function readJson(req) {
  let body;
  try {
    // Vercel has already read and parsed the body; a plain Node server has not.
    body = req.body;
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'That request is too big.');
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (body.length > MAX_BODY) throw new HttpError(413, 'That request is too big.');
    try {
      body = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'The request body is not valid JSON.');
    }
  }
  return body;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
