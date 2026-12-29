# Frostagent

SMS AI agent. People text a Twilio number; Frostagent answers with one configured model and keeps the thread.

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
# add one free-tier credential as described below
npx wrangler d1 migrations apply frostagent --local
npm run dev
```

Open `http://localhost:8787/`. Send a text from the console. The agent replies in the thread.

## Free-tier routing

Use only a dedicated free Groq account or an unbilled Gemini project. Check the plan at the provider before adding a key and after any billing change. These model IDs also work on paid accounts. The Worker cannot inspect billing. SMS charges are separate.

| Secret | Selected model |
| --- | --- |
| GROQ_FREE_API_KEY | Groq, openai/gpt-oss-20b |
| GEMINI_FREE_API_KEY | Gemini, gemini-3.1-flash-lite, used only when the Groq key is absent |

Both the console and Twilio use the same selection. There is one request at most, with the current message and up to six recent message excerpts. Only configure a provider approved for this data. STOP, START and HELP stay local. A failure or rate limit never sends the text to another provider. The status chip reports key presence, not a live test.

Migration from Grok requires a new key. Legacy XAI_API_KEY and Claude credentials are ignored. With neither free key, AI replies report that setup is required. Test with fictional messages before directing a phone line here. To roll back, restore the previous Worker version and its original secret configuration.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

## Twilio

Set these Worker secrets:

```sh
# Choose one free-tier key. Use GEMINI_FREE_API_KEY for Gemini.
npx wrangler secret put GROQ_FREE_API_KEY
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
