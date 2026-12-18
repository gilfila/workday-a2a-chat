import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { createAgent } from './agent.mjs';
import { createHandler } from './app.mjs';
import { loadConfig, root } from './config.mjs';

const port = Number(process.env.PORT ?? 5190);
const agent = createAgent(loadConfig());

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
function serveBuild(req, res) {
  const dist = join(root, 'dist');
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = join(dist, path === '/' ? 'index.html' : path);
  if (!file.startsWith(dist + sep) || !TYPES[extname(file)] || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] }).end(readFileSync(file));
}

const server = createServer();
let pages = serveBuild;
if (process.argv.includes('--dev')) {
  const { createServer: createVite } = await import('vite');
  pages = (await createVite({ root, server: { middlewareMode: true, hmr: { server } } })).middlewares;
}
server.on('request', createHandler(agent, port, pages));
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the app already running?` : e);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => console.log(`Employee lookup: http://localhost:${port}`));
