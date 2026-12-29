# Frostagent

SMS AI agent. People text a Twilio number; Frostagent answers with Grok and keeps the thread.

The same agent also runs from the web console, so you can try a conversation before a phone number is wired up.

## What it does

- Receives inbound SMS on `POST /sms` and replies with TwiML
- Validates Twilio signatures when `TWILIO_AUTH_TOKEN` is set
- Remembers each phone number's recent messages
- Honors `STOP`, `START`, and `HELP`
- Serves a console at `/` for inbox, live threads, and a local text simulator

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars
# put XAI_API_KEY in .dev.vars to get real Grok replies
npx wrangler d1 migrations apply frostagent --local
npm run dev
```

Open `http://localhost:8787/`. Send a text from the console. The agent replies in the thread.

Without `XAI_API_KEY`, inbound texts still land in the inbox and the agent says it is not configured yet.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

## Twilio

Set these Worker secrets:

```sh
npx wrangler secret put XAI_API_KEY
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put TWILIO_PHONE_NUMBER
```

Point the Twilio number's **A Message Comes In** webhook to:

```text
https://<your-worker>/sms
```

Set `PUBLIC_URL` to that same origin so signature checks use the URL Twilio signed.

## Console lock

Set `CONSOLE_TOKEN` to require `Authorization: Bearer <token>` on `/api/*`. The Twilio webhook stays public and is protected by the Twilio signature instead.
