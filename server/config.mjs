// Finds the agent card, .env and saved sign-in. They sit in this folder, in WD_AGENT_DIR,
// or in a sibling workday-a2a folder.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const root = resolve(import.meta.dirname, '..');

export function loadConfig() {
  const dirs = process.env.WD_AGENT_DIR ? [resolve(process.env.WD_AGENT_DIR)] : [root, resolve(root, '../workday-a2a')];
  const dir = dirs.find((d) => existsSync(join(d, 'agent-card.json')));
  if (!dir) {
    console.error('No agent-card.json found. Copy agent-card.example.json to agent-card.json and fill it in.');
    process.exit(1);
  }
  const envFile = join(dir, '.env');
  const env = { ...(existsSync(envFile) && parseEnv(readFileSync(envFile, 'utf8'))), ...process.env };
  return {
    card: JSON.parse(readFileSync(join(dir, 'agent-card.json'), 'utf8')),
    env,
    tokenFile: (env.WD_TOKEN_FILE || '~/.wd_a2a_token.json').replace(/^~/, homedir()),
  };
}
