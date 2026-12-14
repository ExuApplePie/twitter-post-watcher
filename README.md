# twitter-post-watcher

A small self-hosted worker that watches public X (Twitter) accounts and sends you a **Discord** message and/or a **phone push notification** (via [ntfy](https://ntfy.sh)) when a new post contains keywords you care about.

- Plain HTTP, no browser. Tiny Alpine container, tens of MB of RAM.
- Per-account keywords, case-insensitive, whole-word or substring (use substring for Japanese and other languages without spaces), plus `/regex/` keywords.
- Optional **list mode**: put the accounts in a private X List and the worker reads all of them in one request, so you can poll every ~45 seconds.
- Catches up after downtime: it remembers the last post it handled for each account.
- Tells you when something breaks (expired session, repeated failures, crash) and when it recovers.
- Edit accounts and keywords while it runs, from a small **web page** (`http://localhost:8787`) or by editing `config.json`. No restart or rebuild.

> **Heads-up:** X has no free API for reading other people's posts. This project uses X's unofficial web GraphQL endpoints with a **throwaway account's** session cookies. That is against X's Terms of Service, the account may be rate-limited or locked, and the endpoints change from time to time. Never use your main account.

## Setup

1. **Config**: `cp config.example.json config.json` and edit it (see [Configuration](#configuration)).
2. **Secrets**: `cp .env.example .env` and fill in:
   - `X_AUTH_TOKEN`, `X_CT0`: log into x.com with the throwaway account, then devtools → Application → Cookies → copy `auth_token` and `ct0`.
   - `DISCORD_WEBHOOK_URL`: channel settings → Integrations → Webhooks.
   - `NTFY_TOPIC`: any long random string. Install the ntfy app on your phone and subscribe to the same topic. Anyone who knows the topic can read it, so keep it private. Set `NTFY_URL` if you self-host ntfy.
   - At least one of Discord or ntfy is required.
3. **Run**: `docker compose up -d --build`, then `docker compose logs -f`.
4. **Test notifications**: `docker compose run --rm notifier node dist/index.js --test`.

On first run the worker only records the latest post of each account; it does not notify for history.

`config.json`, `.env` and `data/` are git-ignored, so your accounts, keywords and tokens stay local.

## Configuration

`config.json` (top-level values are defaults; each account can override them):

| Key | Meaning |
| --- | --- |
| `accounts[].handle` | X handle, without `@` |
| `accounts[].keywords` | Strings, `/regex/`, or `{ "text": "...", "enabled": false }` to switch one off |
| `accounts[].enabled` | `false` pauses the whole account |
| `accounts[].wholeWord` | `true` (default) matches whole words; `false` matches substrings |
| `accounts[].pollIntervalSec` | Per-account poll interval (min 30; ignored in list mode) |
| `ignoreRetweets` / `ignoreReplies` | Skip retweets (default `true`) / replies (default `false`) |
| `failureAlertThreshold` | Consecutive failures before an alert (default 5) |
| `list.id` | Enables list mode (see below) |
| `list.pollIntervalSec` | List poll interval (min 20, default 45) |
| `list.defaultKeywords` / `list.defaultWholeWord` | Rule for list members that have no entry in `accounts` |

Changes to `config.json` apply on the next poll (new accounts in per-account mode within ~30 s). Adding or removing the `list` block needs `docker compose restart`.

### Web config page

Open `http://localhost:8787` to add/remove accounts and keywords, toggle them on or off, and change the match mode. Save writes `config.json` (validated first). The port is published on `127.0.0.1` only. To reach it from another device, change the port mapping in `docker-compose.yml` and set `WEB_TOKEN` in `.env` (the page then asks for it). There is no HTTPS, so put it behind a VPN such as Tailscale rather than the open internet. Remove `WEB_PORT` from the compose file to disable it. Saving rewrites `config.json` as pretty-printed JSON.

### List mode

Create a **private** list on the throwaway account, add the accounts to it (adding to a list does not follow them), and put the list ID (the number in `x.com/i/lists/<id>`) in `list.id`. The worker polls the list's timeline once per cycle (latest ~100 posts) and applies each author's rule: their entry in `accounts` if present, otherwise `list.defaultKeywords`.

You also need the `ListLatestTweetsTimeline` query ID (next section).

## Refreshing query IDs

X rotates GraphQL query IDs every few weeks or months. Bundled defaults may be stale. If the logs show HTTP 400/404 or "query ID stale", open x.com with devtools → Network, filter for the operation name, and copy the ID from the request path (`/graphql/<ID>/<Operation>`) into `.env`, then `docker compose up -d`:

| Operation | `.env` variable |
| --- | --- |
| `UserTweets` | `X_QID_USER_TWEETS` |
| `UserByScreenName` | `X_QID_USER_BY_SCREEN_NAME` |
| `ListLatestTweetsTimeline` | `X_QID_LIST_TIMELINE` (required for list mode) |

If requests still fail, the `features` flags in `src/sources/x-constants.ts` may need updating from the same request.

## Alerts

You get a Discord/ntfy message when the worker starts, when X rejects the cookies (immediately), when polling fails several times in a row (including rate limits), and when it crashes. Alerts repeat every 6 h while the problem lasts, and a "working again" message follows recovery.

## Sleep and downtime

A sleeping PC or stopped container cannot poll or alert. After it resumes, the worker catches up from the last handled post, as long as fewer than ~100 posts arrived in the list meanwhile. An external dead-man's switch (for example healthchecks.io) would cover a stopped worker.

## Development

```bash
npm install
npm test          # vitest
npm run build     # tsc -> dist/
node --env-file=.env --import tsx src/index.ts   # run from source (needs .env and config.json)
```

Layout: `src/sources/` (X GraphQL client and parser), `src/matcher.ts`, `src/state.ts` (last-seen IDs in `data/state.json`), `src/notify/` (Discord, ntfy), `src/health.ts` (alert timing), `src/web.ts` (config page), `src/index.ts` (poll loops).

## License

MIT
