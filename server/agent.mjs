// A2A 0.3.0 client (JSON-RPC) for a Workday worker-lookup agent.
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

const TERMINAL = new Set(['completed', 'failed', 'canceled', 'rejected']);
const NEEDS_USER = new Set(['input-required', 'auth-required']);
const FIELDS = ['title', 'location', 'manager', 'workEmail', 'workPhone', 'homeEmail', 'homePhone', 'workAddress'];
const TOO_SLOW = 'Workday took longer than two minutes to answer. Try again.';

// The agent answers in free-form markdown by default, and its layout changes between replies.
// Asking for JSON lets each value land under the right person.
const FORMAT = `

Format your whole reply as one JSON object and nothing else:
{"answer": string, "workers": [{"name": string, ${FIELDS.map((f) => `"${f}": string|null`).join(', ')}}]}
"answer" is a one or two sentence plain-text reply to the question. "workers" lists every worker you looked up for this question, or [] if none. Copy values exactly as Workday returned them and use null for anything it did not return.`;

export class AgentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Agent text -> { answer, workers }. Anything that isn't the JSON we asked for is shown as plain text. */
export function parseReply(text) {
  try {
    const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const workers = (Array.isArray(data.workers) ? data.workers : [])
      .filter((w) => str(w?.name))
      .map((w) => ({ name: str(w.name), ...Object.fromEntries(FIELDS.map((f) => [f, str(w[f])])) }));
    const answer = str(data.answer) ?? '';
    if (answer || workers.length) return { answer, workers };
  } catch {
    // not JSON
  }
  return { answer: text.trim(), workers: [] };
}

const partsText = (parts) =>
  (parts ?? [])
    .map((p) => (p.kind === 'text' ? p.text : p.kind === 'data' ? JSON.stringify(p.data) : ''))
    .filter(Boolean)
    .join('\n');

function resultText(result) {
  if (result.kind === 'message') return partsText(result.parts);
  const fromArtifacts = (result.artifacts ?? []).map((a) => partsText(a.parts)).filter(Boolean).join('\n');
  return fromArtifacts || partsText(result.status?.message?.parts);
}

export function createAgent({ card, env, tokenFile, pollMs = 2000, timeoutMs = 120_000 }) {
  const agentUrl = env.WD_A2A_URL || card.url;
  const tokenUrl = env.WD_TOKEN_URL || card.securitySchemes.WorkdayOAuth.flows.authorizationCode.tokenUrl;
  let refreshing = null;

  async function post(url, headers, body, signal) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { Accept: 'application/json', ...headers }, body, signal });
      return { status: res.status, text: await res.text() };
    } catch {
      if (signal.aborted) throw new AgentError('timeout', TOO_SLOW);
      throw new AgentError('network', "Can't reach Workday. Check the internet connection or VPN, then try again.");
    }
  }

  async function refresh(refreshToken) {
    if (!env.WD_CLIENT_ID || !env.WD_CLIENT_SECRET) {
      throw new AgentError('signin', 'WD_CLIENT_ID or WD_CLIENT_SECRET is missing from .env.');
    }
    const { status, text } = await post(
      tokenUrl,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        // Workday rejects HTTP Basic here; it wants the client credentials in the body.
        client_id: env.WD_CLIENT_ID,
        client_secret: env.WD_CLIENT_SECRET,
      }).toString(),
      AbortSignal.timeout(30_000),
    );
    if (status >= 500) throw new AgentError('agent', `Workday sign-in returned an error (HTTP ${status}). Try again shortly.`);
    if (status !== 200) throw new AgentError('signin', 'The saved Workday sign-in has expired.');
    const token = { refresh_token: refreshToken, ...JSON.parse(text), obtained_at: Math.floor(Date.now() / 1000) };
    // Write then rename, so nothing else sharing it reads a half-written file.
    await writeFile(`${tokenFile}.tmp`, JSON.stringify(token, null, 2), { mode: 0o600 });
    await rename(`${tokenFile}.tmp`, tokenFile);
    return token.access_token;
  }

  async function accessToken(force = false) {
    if (env.WD_ACCESS_TOKEN) return env.WD_ACCESS_TOKEN;
    let saved = null;
    try {
      saved = JSON.parse(await readFile(tokenFile, 'utf8'));
    } catch {
      // no saved sign-in yet
    }
    const expires = (saved?.obtained_at ?? 0) + Number(saved?.expires_in ?? 3600) - 60;
    if (saved?.access_token && !force && Date.now() / 1000 < expires) return saved.access_token;
    const refreshToken = saved?.refresh_token || env.WD_REFRESH_TOKEN;
    if (!refreshToken) throw new AgentError('signin', "There's no saved Workday sign-in on this PC.");
    refreshing ??= refresh(refreshToken).finally(() => (refreshing = null));
    return refreshing;
  }

  async function rpc(method, params, signal) {
    const body = JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params });
    const call = (token) =>
      post(agentUrl, { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body, signal);
    let res = await call(await accessToken());
    if (res.status === 401 && !env.WD_ACCESS_TOKEN) res = await call(await accessToken(true));
    if (res.status === 401) throw new AgentError('signin', 'Workday rejected the saved sign-in.');
    if (res.status !== 200) throw new AgentError('agent', `The Workday agent returned an error (HTTP ${res.status}). Try again.`);
    let reply;
    try {
      reply = JSON.parse(res.text);
    } catch {
      throw new AgentError('agent', "The Workday agent sent a reply this app couldn't read. Try again.");
    }
    if (reply.error) throw new AgentError('agent', `The Workday agent reported a problem: ${reply.error.message}`);
    return reply.result;
  }

  return {
    async ask(text, contextId) {
      const signal = AbortSignal.timeout(timeoutMs);
      const message = {
        kind: 'message',
        role: 'user',
        messageId: randomUUID(),
        parts: [{ kind: 'text', text: text + FORMAT }],
        ...(contextId && { contextId }),
      };
      let result = await rpc(
        'message/send',
        { message, configuration: { acceptedOutputModes: card.defaultOutputModes, blocking: true } },
        signal,
      );
      while (result.kind === 'task' && !TERMINAL.has(result.status.state) && !NEEDS_USER.has(result.status.state)) {
        if (signal.aborted) throw new AgentError('timeout', TOO_SLOW);
        await new Promise((r) => setTimeout(r, pollMs));
        result = await rpc('tasks/get', { id: result.id }, signal);
      }
      const state = result.status?.state;
      if (state === 'auth-required') throw new AgentError('signin', 'Workday needs you to sign in again.');
      const reply = resultText(result);
      if (['failed', 'canceled', 'rejected'].includes(state) || !reply) {
        throw new AgentError('agent', reply || "The Workday agent didn't finish that request. Try again.");
      }
      return { ...parseReply(reply), contextId: result.contextId ?? contextId ?? null };
    },
  };
}
