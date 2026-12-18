# Workday A2A chat

A React chat for a Workday agent that looks up workers by name. It talks to the agent over the
[A2A protocol](https://a2a-protocol.org) and shows each person found as an employee badge.

- Click a manager to look them up.
- Ask follow-ups such as "What is their office address?"
- If several people share a name, you get a badge for each.

## How it works

```
React app  ->  local Node server  ->  Workday agent (A2A, JSON-RPC)
```

The Node server holds the Workday credentials and token, so they never reach the browser. It asks the agent to reply
in JSON, which the app turns into badges. If a reply isn't JSON, the app shows it as text.

## Set up

You need Node 22 or later, a Workday agent that accepts A2A requests, and a Workday API client that uses the
authorization code grant.

1. Install the packages: `npm install`
2. Copy `agent-card.example.json` to `agent-card.json`, then fill in your tenant and agent ID.
3. Copy `.env.example` to `.env`, then fill in your API client's details.
4. Sign in to Workday: `npm run login`
5. Start the app: `npm run dev`, then open http://localhost:5190

`npm start` serves the production build, and `npm test` runs the server tests against a fake Workday.

## Keep it private

- The app shows personal details such as home phone numbers and has no login of its own. It only accepts requests from
  your own computer. Add a login before you host it anywhere.
- `.env`, `agent-card.json` and saved sign-ins are ignored by git. The sign-in is saved to `~/.wd_a2a_token.json`;
  set `WD_TOKEN_FILE` to move it.

This is a personal project, not an official Workday product.
