import { readFileSync } from "node:fs";

export interface Account {
  handle: string;
  enabled: boolean;
  keywords: string[];
  wholeWord: boolean;
  pollIntervalSec: number;
  ignoreRetweets: boolean;
  ignoreReplies: boolean;
}

export interface Config {
  accounts: Account[];
  /** If set, all accounts are read from this private list in one request. */
  list?: { id: string; pollIntervalSec: number; defaultKeywords: string[]; defaultWholeWord: boolean };
  defaults: { ignoreRetweets: boolean; ignoreReplies: boolean };
  failureAlertThreshold: number;
}

export interface Env {
  authToken: string;
  ct0: string;
  discordWebhook?: string;
  ntfyUrl: string;
  ntfyTopic?: string;
  dataDir: string;
}

/**
 * Top-level wholeWord/pollIntervalSec/ignoreRetweets/ignoreReplies are defaults;
 * each account object may override any of them.
 */
export function loadConfig(path = process.env.CONFIG_PATH ?? "config.json"): Config {
  return parseConfig(JSON.parse(readFileSync(path, "utf8")));
}

/** Validates and normalizes a raw config object; throws on invalid input. */
export function parseConfig(raw: any): Config {
  if (!raw || typeof raw !== "object") throw new Error("config must be an object");
  const accounts: Account[] = (raw.accounts ?? []).map((a: any) => ({
    handle: String(a.handle).replace(/^@/, ""),
    enabled: a.enabled ?? true,
    // A keyword is a string, or { "text": "...", "enabled": false } to switch it off.
    keywords: (a.keywords ?? raw.keywords ?? [])
      .filter((k: any) => typeof k === "string" || k.enabled !== false)
      .map((k: any) => (typeof k === "string" ? k : k.text)),
    wholeWord: a.wholeWord ?? raw.wholeWord ?? true,
    pollIntervalSec: Math.max(30, a.pollIntervalSec ?? raw.pollIntervalSec ?? 240),
    ignoreRetweets: a.ignoreRetweets ?? raw.ignoreRetweets ?? true,
    ignoreReplies: a.ignoreReplies ?? raw.ignoreReplies ?? false,
  }));
  if (!accounts.length) throw new Error("config.accounts is empty");
  for (const a of accounts) if (a.enabled && !a.keywords.length) throw new Error(`@${a.handle} has no keywords`);
  const list = raw.list?.id
    ? {
        id: String(raw.list.id),
        pollIntervalSec: Math.max(20, raw.list.pollIntervalSec ?? 45),
        // Rule for list members that have no entry in "accounts".
        defaultKeywords: raw.list.defaultKeywords ?? [],
        defaultWholeWord: raw.list.defaultWholeWord ?? raw.wholeWord ?? true,
      }
    : undefined;
  const defaults = { ignoreRetweets: raw.ignoreRetweets ?? true, ignoreReplies: raw.ignoreReplies ?? false };
  return { accounts, list, defaults, failureAlertThreshold: raw.failureAlertThreshold ?? 5 };
}

export function loadEnv(): Env {
  const e = process.env;
  return {
    authToken: e.X_AUTH_TOKEN ?? "",
    ct0: e.X_CT0 ?? "",
    discordWebhook: e.DISCORD_WEBHOOK_URL || undefined,
    ntfyUrl: e.NTFY_URL || "https://ntfy.sh",
    ntfyTopic: e.NTFY_TOPIC || undefined,
    dataDir: e.DATA_DIR || "./data",
  };
}
