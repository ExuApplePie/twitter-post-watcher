import { loadConfig, loadEnv, type Account, type Config, type Env } from "./config.js";
import { matches } from "./matcher.js";
import { State, idGt } from "./state.js";
import { discordTweet, discordText } from "./notify/discord.js";
import { ntfySend } from "./notify/ntfy.js";
import { XGraphQLSource } from "./sources/x-graphql.js";
import { AuthError, BlockedError, RateLimitError, type Tweet } from "./types.js";
import { Health } from "./health.js";
import { startWeb } from "./web.js";

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function notifyTweet(env: Env, t: Tweet, matched: string[]): Promise<boolean> {
  const jobs: Promise<void>[] = [];
  if (env.discordWebhook) jobs.push(discordTweet(env.discordWebhook, t, matched));
  if (env.ntfyTopic) {
    jobs.push(ntfySend(env.ntfyUrl, env.ntfyTopic, {
      title: `@${t.handle} (${matched.join(", ")})`,
      message: t.text.slice(0, 500),
      click: t.url,
    }));
  }
  if (!jobs.length) throw new Error("No notification channel configured (DISCORD_WEBHOOK_URL / NTFY_TOPIC)");
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") log("notify error:", r.reason?.message ?? r.reason);
  return results.some((r) => r.status === "fulfilled");
}

async function broadcast(env: Env, title: string, text: string, emoji: string, priority: 1 | 2 | 3 | 4 | 5) {
  log(`${title.toUpperCase()}:`, text);
  await Promise.allSettled([
    env.discordWebhook ? discordText(env.discordWebhook, `${emoji} tweet-notifier: ${text}`) : Promise.resolve(),
    env.ntfyTopic ? ntfySend(env.ntfyUrl, env.ntfyTopic, { title: `tweet-notifier ${title}`, message: text, priority }) : Promise.resolve(),
  ]);
}

const alert = (env: Env, text: string) => broadcast(env, "problem", text, "⚠️", 4);
const info = (env: Env, text: string) => broadcast(env, "info", text, "✅", 2);

/** Per-loop failure reporter: alerts, repeats, and recovery notices. Returns extra wait (ms) after a failure. */
function makeReporter(env: Env, label: string, threshold: number) {
  const health = new Health(threshold);
  return {
    async ok() {
      if (health.success()) await info(env, `${label} is working again.`);
    },
    async fail(e: any): Promise<number> {
      log(`${label}: error (${health.consecutiveFailures + 1}): ${e.message}`);
      const isAuth = e instanceof AuthError;
      if (health.failure(isAuth)) {
        await alert(env, isAuth ? e.message : `${label} failed ${health.consecutiveFailures} times in a row: ${e.message}`);
      }
      if (isAuth) return 30 * 60_000;
      if (e instanceof RateLimitError) return e.retryAfterMs;
      if (e instanceof BlockedError) return 5 * 60_000;
      return 0;
    },
  };
}

// Snowflake ID for "now", used to seed accounts that have no tweets in the current response.
const nowSnowflake = () => String((BigInt(Date.now()) - 1288834974657n) << 22n);

async function processTweets(acct: Account, env: Env, state: State, tweets: Tweet[]) {
  const handle = acct.handle;
  const last = state.lastSeen(handle);

  if (!last) {
    // First run for this account: seed, never notify for history.
    const max = tweets.reduce<string>((m, t) => (idGt(t.id, m) ? t.id : m), tweets.length ? "0" : nowSnowflake());
    state.advance(handle, max);
    log(`@${handle}: seeded at ${max} (${tweets.length} tweets, no notifications)`);
    return;
  }

  const fresh = tweets.filter((t) => idGt(t.id, last)).sort((a, b) => (idGt(a.id, b.id) ? 1 : -1));
  for (const t of fresh) {
    const skip = (acct.ignoreRetweets && t.isRetweet) || (acct.ignoreReplies && t.isReply);
    const matched = skip ? [] : matches(t.text, acct.keywords, acct.wholeWord);
    if (matched.length) {
      log(`@${handle}: match [${matched.join(", ")}] ${t.url}`);
      if (!(await notifyTweet(env, t, matched))) throw new Error("All notification channels failed; will retry");
    }
    state.advance(handle, t.id);
  }
}

async function pollAccount(acct: Account, env: Env, state: State, src: XGraphQLSource) {
  await processTweets(acct, env, state, await src.fetchTweets(acct.handle));
}

async function pollList(cfg: Config, env: Env, state: State, src: XGraphQLSource) {
  const list = cfg.list!;
  const tweets = await src.fetchList(list.id);

  let baseline = state.listBaseline(list.id);
  if (!baseline) {
    baseline = tweets.reduce<string>((m, t) => (idGt(t.id, m) ? t.id : m), tweets.length ? "0" : nowSnowflake());
    state.setListBaseline(list.id, baseline);
    log(`list ${list.id}: baseline ${baseline} (${tweets.length} existing tweets will not notify)`);
  }

  const byHandle = new Map<string, Tweet[]>();
  for (const t of tweets) {
    const k = t.handle.toLowerCase();
    byHandle.set(k, [...(byHandle.get(k) ?? []), t]);
  }

  const configured = new Map(cfg.accounts.map((a) => [a.handle.toLowerCase(), a]));
  // Configured accounts with no tweets in the window still get a (possibly seeding) pass.
  for (const a of cfg.accounts) if (a.enabled && !byHandle.has(a.handle.toLowerCase())) byHandle.set(a.handle.toLowerCase(), []);

  for (const [key, mine] of byHandle) {
    let acct = configured.get(key);
    if (acct) {
      if (!acct.enabled) continue;
    } else {
      if (!list.defaultKeywords.length) continue;
      acct = {
        handle: mine[0].handle,
        enabled: true,
        keywords: list.defaultKeywords,
        wholeWord: list.defaultWholeWord,
        pollIntervalSec: list.pollIntervalSec,
        ...cfg.defaults,
      };
      if (!state.lastSeen(acct.handle)) state.advance(acct.handle, baseline);
    }
    await processTweets(acct, env, state, mine);
  }
}

async function main() {
  const cfg = loadConfig();
  const env = loadEnv();

  if (process.argv.includes("--test")) {
    const t: Tweet = {
      id: "0", handle: "test", text: "This is a test notification from tweet-notifier",
      url: "https://x.com", createdAt: new Date().toISOString(), isRetweet: false, isReply: false,
    };
    log("sent:", await notifyTweet(env, t, ["test"]));
    return;
  }

  if (process.env.WEB_PORT) {
    startWeb(Number(process.env.WEB_PORT), process.env.CONFIG_PATH ?? "config.json", process.env.WEB_TOKEN || undefined, log);
  }

  const state = new State(env.dataDir);
  const src = new XGraphQLSource(env.authToken, env.ct0, state);
  let stopping = false;
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopping = true; log("stopping"); process.exit(0); });

  // Serialize all X requests through one queue so accounts never hit X concurrently.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.then(() => sleep(1500 + Math.random() * 1500), () => sleep(1500));
    return run;
  };

  // Each account runs its own loop at its own interval.
  const watch = async (acct: Account, startDelayMs: number) => {
    const rep = makeReporter(env, `@${acct.handle}`, cfg.failureAlertThreshold);
    await sleep(startDelayMs);
    while (!stopping) {
      let extraWait = 0;
      try {
        // Re-read config every cycle so edits (enable/disable, keywords) apply without a restart.
        const cur = loadConfig().accounts.find((a) => a.handle.toLowerCase() === acct.handle.toLowerCase());
        if (cur) acct = cur;
        if (!cur || !acct.enabled) { await sleep(30_000); continue; }
        await enqueue(() => pollAccount(acct, env, state, src));
        await rep.ok();
      } catch (e: any) {
        extraWait = await rep.fail(e);
      }
      await sleep(acct.pollIntervalSec * 1000 * (0.85 + Math.random() * 0.3) + extraWait);
    }
  };

  const what = cfg.list
    ? `list ${cfg.list.id} (every ~${cfg.list.pollIntervalSec}s) for ${cfg.accounts.map((a) => "@" + a.handle).join(", ")} plus default rule`
    : cfg.accounts.map((a) => `@${a.handle}`).join(", ");
  log(`watching ${what}`);
  await info(env, `Started, watching ${what}.`);

  if (cfg.list) {
    // List mode: one request per cycle covers every tracked account.
    const rep = makeReporter(env, "list polling", cfg.failureAlertThreshold);
    while (!stopping) {
      let extraWait = 0;
      try {
        const cur = loadConfig();
        if (!cur.list) throw new Error("list was removed from config.json; restart to leave list mode");
        await enqueue(() => pollList(cur, env, state, src));
        await rep.ok();
      } catch (e: any) {
        extraWait = await rep.fail(e);
      }
      await sleep(cfg.list.pollIntervalSec * 1000 * (0.85 + Math.random() * 0.3) + extraWait);
    }
    return;
  }

  // Pick up accounts added to config.json (e.g. from the web page) without a restart.
  const started = new Set<string>();
  while (!stopping) {
    try {
      let i = 0;
      for (const a of loadConfig().accounts) {
        const key = a.handle.toLowerCase();
        if (started.has(key)) continue;
        started.add(key);
        void watch(a, i++ * 5000);
      }
    } catch (e: any) {
      log("config reload error:", e.message);
    }
    await sleep(30_000);
  }
}

async function fatal(err: unknown) {
  console.error(err);
  const msg = err instanceof Error ? err.message : String(err);
  try {
    // Best effort, bounded so a dead network can't hang the exit.
    await Promise.race([alert(loadEnv(), `Crashed and exiting (Docker will restart it): ${msg}`), sleep(5000)]);
  } catch {}
  process.exit(1);
}
process.on("uncaughtException", fatal);
process.on("unhandledRejection", fatal);
main().catch(fatal);
