// One-time Workday sign-in: OAuth authorization code, with the redirect address pasted back by hand
// because nothing listens on the redirect URL.
import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config.mjs';

const { card, env, tokenFile } = loadConfig();
for (const name of ['WD_CLIENT_ID', 'WD_CLIENT_SECRET', 'WD_REDIRECT_URI']) {
  if (!env[name]) fail(`${name} is missing from .env.`);
}
const flow = card.securitySchemes.WorkdayOAuth.flows.authorizationCode;
const state = randomBytes(16).toString('base64url');
const verifier = env.WD_PKCE === '0' ? null : randomBytes(48).toString('base64url');

const authorize = new URL(env.WD_AUTH_URL || flow.authorizationUrl);
authorize.search = new URLSearchParams({
  response_type: 'code',
  client_id: env.WD_CLIENT_ID,
  redirect_uri: env.WD_REDIRECT_URI,
  state,
  ...(verifier && {
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }),
});
console.log(`1. Open this address and sign in to Workday:\n\n${authorize}\n`);
console.log("2. You'll land on a page that won't load. Copy its full address from the browser.\n");

const prompt = createInterface({ input: process.stdin, output: process.stdout });
const pasted = (await prompt.question('3. Paste it here: ')).trim();
prompt.close();

if (!URL.canParse(pasted)) fail("That isn't a full web address. Run npm run login to try again.");
const landed = new URL(pasted).searchParams;
if (landed.get('error')) fail(`Workday refused the sign-in: ${landed.get('error')}`);
if (landed.get('state') !== state) fail('That address is from a different sign-in. Run npm run login to try again.');
if (!landed.get('code')) fail("That address has no sign-in code in it. Run npm run login to try again.");

const res = await fetch(env.WD_TOKEN_URL || flow.tokenUrl, {
  method: 'POST',
  headers: { Accept: 'application/json' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: landed.get('code'),
    redirect_uri: env.WD_REDIRECT_URI,
    client_id: env.WD_CLIENT_ID,
    client_secret: env.WD_CLIENT_SECRET,
    ...(verifier && { code_verifier: verifier }),
  }),
});
if (!res.ok) fail(`Workday didn't accept the sign-in code (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
const token = { ...(await res.json()), obtained_at: Math.floor(Date.now() / 1000) };
await writeFile(tokenFile, JSON.stringify(token, null, 2), { mode: 0o600 });
console.log(`\nSigned in. Saved to ${tokenFile}`);

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
