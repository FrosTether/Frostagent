# Frostagent

SMS AI agent and admin panel. People text a Twilio number; Frostagent answers with Grok, Claude or your own Frozen AI model, and keeps the thread.

The same agent also runs from the web console, so you can try a conversation before a phone number is wired up.

## What it does

- Receives inbound SMS on `POST /sms` and replies with TwiML
- Accepts only texts signed by Twilio (`/sms` is off until `TWILIO_AUTH_TOKEN` is set)
- Switches model with an admin code
- Blocks numbers, limits each phone to 30 texts an hour, and caps AI replies per day
- Can offer what you sell, using only the facts you save
- Remembers each phone number's recent messages
- Honors `STOP`, `START`, and `HELP`
- Serves a console at `/` for inbox, live threads, and a local text simulator

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars
# set CONSOLE_TOKEN (the console is locked without it) and at least one model key
npx wrangler d1 migrations apply frostagent --local
npm run dev
```

Open `http://localhost:8787/` and enter your console token. Send a text from the console. The agent replies in the thread.

If the chosen model isn't connected, texts still land in the inbox and the sender is asked to try again later.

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

## Facebook

Muse answers messages sent to a Facebook **Page**. Facebook doesn't let any app answer a personal profile's messages.

Needs four secrets: `META_API_KEY` (Muse), `FB_APP_SECRET`, `FB_PAGE_TOKEN` and `FB_VERIFY_TOKEN` (any long random text you choose). `/facebook` is off until the three `FB_` ones are set.

1. At developers.facebook.com, create an app with the **Engage with customers on Messenger** use case.
2. Set the callback URL to `https://<your-worker>/facebook` and the verify token to your `FB_VERIFY_TOKEN`.
3. Connect your Page, copy its token into `FB_PAGE_TOKEN`, and subscribe the Page to `messages`.

Until Facebook approves the app for `pages_messaging` (App Review), only people with a role on the app get answers.

The first reply in each conversation says it is automated. Facebook always uses Muse, whatever `/brain` is set to. Admin codes never work there.

## Models

| Name | Secrets | Notes |
|---|---|---|
| `grok` | `XAI_API_KEY` | The default until you switch |
| `claude` | `ANTHROPIC_API_KEY` | Claude Opus 5.6, which needs 30-day data retention on the Anthropic account |
| `muse` | `META_API_KEY` | Meta Muse Spark. Always used for Facebook |
| `frozen` | `FROZEN_AI_URL`, `FROZEN_AI_KEY` | Your own [Frozen AI](https://github.com/FrosTether/frozen-ai) server. The URL ends in `/v1` |

`frozen serve` ignores system messages and remembers each texter by itself, so Frostagent puts its rules inside each message and gives every phone number its own vault.

## Admin

By text, admin needs an owner phone **and** the code:

```sh
npx wrangler secret put ADMIN_CODE     # 6 or more digits
npx wrangler secret put OWNER_PHONES   # +15555550199, comma-separated
```

Text `/` followed by the code. That opens admin for 15 minutes and switches to Frozen AI if it is connected, otherwise to Claude. Five wrong codes lock that phone out for 15 minutes.

| Command | What it does |
|---|---|
| `/status` | Model, sales, blocked count, AI replies today |
| `/apps` | Checks that each site in `APPS` answers |
| `/brain grok`, `claude`, `muse` or `frozen` | Switch model |
| `/sales info TEXT`, `/sales on`, `/sales off` | What to offer, and whether to |
| `/block NUMBER`, `/unblock NUMBER` | Ignore a phone, or a Facebook sender by the `fb:` id shown in the inbox |
| `/lock` | End admin now |

The web console has the same controls. Ordinary code runs these commands, not a model, so nobody can talk the AI into one.

Never commit the code: this repo is public. It is also kept out of the inbox and away from the models. Caller ID can be faked, so while admin is open someone faking your number could send commands; text `/lock` when you finish.

## Console lock

`CONSOLE_TOKEN` is required. Use a long random value. The console asks for it once per browser tab and sends it as `Authorization: Bearer <token>` on `/api/*`. The Twilio webhook is protected by the Twilio signature instead.
