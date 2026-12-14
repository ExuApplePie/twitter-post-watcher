import { AuthError, BlockedError, RateLimitError, type Tweet, type TweetSource } from "../types.js";
import type { State } from "../state.js";
import {
  BEARER,
  TWEET_FEATURES,
  USER_BY_SCREEN_NAME_ID,
  USER_FEATURES,
  USER_TWEETS_ID,
  LIST_TIMELINE_ID,
} from "./x-constants.js";

type Json = any;

/** Walks the UserTweets response and returns normalized tweets. Exported for tests. */
export function parseTimeline(resp: Json, handle: string): Tweet[] {
  const out: Tweet[] = [];
  const seen = new Set<string>();

  const visit = (node: Json) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);

    const tr = node.tweet_results?.result;
    if (tr) {
      const t = tr.tweet ?? tr; // TweetWithVisibilityResults wraps in .tweet
      const legacy = t.legacy;
      if (legacy?.id_str ?? t.rest_id) {
        const id: string = t.rest_id ?? legacy.id_str;
        if (!seen.has(id)) {
          seen.add(id);
          const isRetweet = !!legacy?.retweeted_status_result;
          const rt = legacy?.retweeted_status_result?.result;
          const rtT = rt?.tweet ?? rt;
          const text: string = isRetweet
            ? `RT: ${rtT?.note_tweet?.note_tweet_results?.result?.text ?? rtT?.legacy?.full_text ?? legacy.full_text}`
            : t.note_tweet?.note_tweet_results?.result?.text ?? legacy?.full_text ?? "";
          const author: string =
            t.core?.user_results?.result?.core?.screen_name ??
            t.core?.user_results?.result?.legacy?.screen_name ??
            handle;
          out.push({
            id,
            handle: author,
            text,
            url: `https://x.com/${author}/status/${id}`,
            createdAt: legacy?.created_at ? new Date(legacy.created_at).toISOString() : "",
            isRetweet,
            isReply: !!legacy?.in_reply_to_status_id_str,
          });
        }
      }
    }
    for (const v of Object.values(node)) visit(v);
  };
  visit(resp);
  return out;
}

export class XGraphQLSource implements TweetSource {
  constructor(
    private authToken: string,
    private ct0: string,
    private state: State,
  ) {
    if (!authToken || !ct0) throw new Error("X_AUTH_TOKEN and X_CT0 must be set");
  }

  private async call(queryId: string, op: string, variables: object, features: object, extra = {}): Promise<Json> {
    const params = new URLSearchParams({
      variables: JSON.stringify(variables),
      features: JSON.stringify(features),
      ...extra,
    });
    const res = await fetch(`https://x.com/i/api/graphql/${queryId}/${op}?${params}`, {
      headers: {
        authorization: `Bearer ${BEARER}`,
        "x-csrf-token": this.ct0,
        cookie: `auth_token=${this.authToken}; ct0=${this.ct0}`,
        "x-twitter-auth-type": "OAuth2Session",
        "x-twitter-active-user": "yes",
        "x-twitter-client-language": "en",
        accept: "*/*",
        "accept-language": "en-US,en;q=0.9",
        referer: "https://x.com/",
        origin: "https://x.com",
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
        "user-agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      },
    });
    if (res.status === 401 || res.status === 403) {
      const body = (await res.text()).slice(0, 4000);
      if (/cloudflare|attention required/i.test(body) && !body.trimStart().startsWith("{")) {
        throw new BlockedError(
          `Cloudflare blocked the request to X (HTTP ${res.status} on ${op}). Your cookies are probably fine; this is an IP or client-fingerprint block. Check the logs; it may clear on its own.`,
        );
      }
      throw new AuthError(`X returned HTTP ${res.status} for ${op}: cookies expired or account locked?`);
    }
    if (res.status === 429) {
      const reset = Number(res.headers.get("x-rate-limit-reset"));
      const wait = reset ? Math.max(reset * 1000 - Date.now(), 60_000) : 15 * 60_000;
      throw new RateLimitError(`X rate limit on ${op}`, wait);
    }
    if (!res.ok) {
      throw new Error(`X ${op} HTTP ${res.status} (query ID stale? see README): ${(await res.text()).slice(0, 200)}`);
    }
    return res.json();
  }

  private async userId(handle: string): Promise<string> {
    const cached = this.state.userId(handle);
    if (cached) return cached;
    const j = await this.call(
      USER_BY_SCREEN_NAME_ID,
      "UserByScreenName",
      { screen_name: handle, withSafetyModeUserFields: true },
      USER_FEATURES,
      { fieldToggles: JSON.stringify({ withAuxiliaryUserLabels: false }) },
    );
    const id = j?.data?.user?.result?.rest_id;
    if (!id) throw new Error(`Could not resolve user @${handle} (suspended, misspelled, or query changed)`);
    this.state.setUserId(handle, id);
    return id;
  }

  async fetchTweets(handle: string): Promise<Tweet[]> {
    const userId = await this.userId(handle);
    const j = await this.call(
      USER_TWEETS_ID,
      "UserTweets",
      {
        userId,
        count: 20,
        includePromotedContent: false,
        withQuickPromoteEligibilityTweetFields: false,
        withVoice: true,
        withV2Timeline: true,
      },
      TWEET_FEATURES,
      { fieldToggles: JSON.stringify({ withArticlePlainText: false }) },
    );
    const tweets = parseTimeline(j, handle);
    if (!tweets.length && !JSON.stringify(j).includes("TimelineAddEntries")) {
      throw new Error("UserTweets response had no timeline (query ID or features stale?)");
    }
    // Only keep the target's own posts (drops pinned/promoted from others, if any).
    return tweets.filter((t) => t.handle.toLowerCase() === handle.toLowerCase());
  }

  /** Latest tweets from every member of a list, in one request. */
  async fetchList(listId: string): Promise<Tweet[]> {
    if (!LIST_TIMELINE_ID) throw new Error("X_QID_LIST_TIMELINE is not set (see README)");
    const j = await this.call(LIST_TIMELINE_ID, "ListLatestTweetsTimeline", { listId, count: 100 }, TWEET_FEATURES);
    const tweets = parseTimeline(j, "");
    if (!tweets.length && !JSON.stringify(j).includes("TimelineAddEntries")) {
      throw new Error("List response had no timeline (query ID, features or list ID stale?)");
    }
    return tweets;
  }
}
