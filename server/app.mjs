// Local HTTP API. It returns employee data with no login of its own, so it only answers this PC:
// the Host check stops DNS rebinding, and the Origin and JSON checks stop other sites posting to it.
import { AgentError } from './agent.mjs';

const MAX_BODY = 10_000;

export function createHandler(agent, port, next) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  return async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const { host, origin } = req.headers;
    if (!hosts.has(host) || (origin && !hosts.has(origin.replace('http://', '')))) {
      return send(403, { code: 'forbidden', error: 'This app only answers requests from this PC.' });
    }
    if (!req.url.startsWith('/api/')) return next(req, res);
    if (req.url !== '/api/chat') return send(404, { code: 'not-found', error: 'Not found.' });
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
      return send(405, { code: 'bad-request', error: 'Send a JSON POST.' });
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) return send(413, { code: 'bad-request', error: 'That message is too long.' });
        chunks.push(chunk);
      }
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        // handled as an empty message below
      }
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      if (!message) return send(400, { code: 'bad-request', error: 'Type a name or question first.' });
      send(200, await agent.ask(message, typeof body.contextId === 'string' ? body.contextId : null));
    } catch (e) {
      if (e instanceof AgentError) return send(502, { code: e.code, error: e.message });
      console.error(e);
      send(500, { code: 'server', error: 'The local server hit an error. Its terminal window has the details.' });
    }
  };
}
