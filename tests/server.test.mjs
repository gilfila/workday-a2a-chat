import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAgent, parseReply } from '../server/agent.mjs';
import { createHandler } from '../server/app.mjs';

const listen = (t, handler) =>
  new Promise((resolve) => {
    const s = createServer(handler).listen(0, '127.0.0.1', () => resolve(s.address().port));
    t.after(() => {
      s.closeAllConnections();
      s.close();
    });
  });

/** A fake Workday: token endpoint plus agent. `reply(call, authHeader)` returns [status, result]. */
async function fakeWorkday(t, { token, tokenStatus = 200, reply }) {
  const calls = [];
  let refreshes = 0;
  const port = await listen(t, async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    if (req.url === '/token') {
      refreshes++;
      res.writeHead(tokenStatus).end(JSON.stringify({ access_token: 'fresh', expires_in: '3600' }));
      return;
    }
    const call = JSON.parse(raw);
    calls.push(call);
    const [status, result] = reply(call, req.headers.authorization);
    res.writeHead(status).end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
  });
  const tokenFile = join(await mkdtemp(join(tmpdir(), 'wd-')), 'token.json');
  if (token) await writeFile(tokenFile, JSON.stringify(token));
  const tokenUrl = `http://127.0.0.1:${port}/token`;
  const agent = createAgent({
    card: {
      url: `http://127.0.0.1:${port}/agent`,
      defaultOutputModes: ['text/plain'],
      securitySchemes: { WorkdayOAuth: { flows: { authorizationCode: { tokenUrl } } } },
    },
    env: { WD_CLIENT_ID: 'id', WD_CLIENT_SECRET: 'secret' },
    tokenFile,
    pollMs: 5,
  });
  return { agent, calls, tokenFile, refreshes: () => refreshes };
}

const valid = () => ({
  access_token: 'good', refresh_token: 'r', expires_in: '3600', obtained_at: Math.floor(Date.now() / 1000),
});
const done = (text) => ({
  kind: 'task', id: 't', contextId: 'ctx', status: { state: 'completed' },
  artifacts: [{ parts: [{ kind: 'text', text }] }],
});

test('parseReply reads JSON, fenced JSON, and falls back to text', () => {
  const json = '{"answer":"Hi","workers":[{"name":"Ann Lee","title":" ","manager":"Bo"},{"title":"no name"}]}';
  for (const text of [json, '```json\n' + json + '\n```']) {
    const r = parseReply(text);
    assert.equal(r.answer, 'Hi');
    assert.equal(r.workers.length, 1);
    assert.equal(r.workers[0].title, null);
    assert.equal(r.workers[0].manager, 'Bo');
  }
  assert.deepEqual(parseReply('**Ann** is here'), { answer: '**Ann** is here', workers: [] });
  assert.deepEqual(parseReply('{"other":1}'), { answer: '{"other":1}', workers: [] });
});

test('polls an unfinished task and passes the context on', async (t) => {
  const working = { kind: 'task', id: 't', contextId: 'ctx', status: { state: 'working' } };
  const w = await fakeWorkday(t, {
    token: valid(),
    reply: (c) => [200, c.method === 'message/send' ? working : done('{"answer":"ok","workers":[]}')],
  });
  assert.deepEqual(await w.agent.ask('Ann', 'ctx'), { answer: 'ok', workers: [], contextId: 'ctx' });
  assert.equal(w.calls[0].params.message.contextId, 'ctx');
  assert.equal(w.calls[1].method, 'tasks/get');
});

test('an expired token refreshes once for parallel questions and keeps the refresh token', async (t) => {
  const w = await fakeWorkday(t, {
    token: { ...valid(), obtained_at: 0 },
    reply: (c, auth) => [auth === 'Bearer fresh' ? 200 : 401, done('hi')],
  });
  await Promise.all([w.agent.ask('a'), w.agent.ask('b')]);
  assert.equal(w.refreshes(), 1);
  const saved = JSON.parse(await readFile(w.tokenFile, 'utf8'));
  assert.equal(saved.access_token, 'fresh');
  assert.equal(saved.refresh_token, 'r');
});

test('a rejected token is refreshed and retried', async (t) => {
  const w = await fakeWorkday(t, {
    token: valid(),
    reply: (c, auth) => [auth === 'Bearer fresh' ? 200 : 401, done('hi')],
  });
  assert.equal((await w.agent.ask('a')).answer, 'hi');
});

test('sign-in and agent failures carry the right code', async (t) => {
  const ok = () => [200, done('x')];
  const none = await fakeWorkday(t, { reply: ok });
  await assert.rejects(none.agent.ask('a'), { code: 'signin' });
  const dead = await fakeWorkday(t, { token: { ...valid(), obtained_at: 0 }, tokenStatus: 400, reply: ok });
  await assert.rejects(dead.agent.ask('a'), { code: 'signin' });
  const down = await fakeWorkday(t, { token: valid(), reply: () => [500, null] });
  await assert.rejects(down.agent.ask('a'), { code: 'agent' });
});

test('the API refuses other hosts, other origins and non-JSON posts', async (t) => {
  let asked = 0;
  const agent = {
    ask: async () => {
      asked++;
      return { answer: 'ok', workers: [], contextId: null };
    },
  };
  let handler;
  const port = await listen(t, (req, res) => handler(req, res));
  handler = createHandler(agent, port, (req, res) => res.end('page'));
  const hit = (headers, body = '{"message":"Ann"}') =>
    new Promise((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', path: '/api/chat', method: 'POST', headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(body);
    });
  const json = { 'Content-Type': 'application/json' };
  assert.equal(await hit({ ...json, Host: 'evil.example' }), 403);
  assert.equal(await hit({ ...json, Origin: 'https://evil.example' }), 403);
  assert.equal(await hit({ 'Content-Type': 'text/plain' }), 405);
  assert.equal(await hit(json, 'nope'), 400);
  assert.equal(asked, 0);
  assert.equal(await hit({ ...json, Origin: `http://127.0.0.1:${port}` }), 200);
  assert.equal(asked, 1);
});
