import { describe, expect, it } from "vitest";
import { parseTimeline } from "./x-graphql.js";

const entry = (id: string, extra: object = {}, user = "bob") => ({
  content: {
    itemContent: {
      tweet_results: {
        result: {
          rest_id: id,
          core: { user_results: { result: { core: { screen_name: user } } } },
          legacy: { id_str: id, full_text: `tweet ${id}`, created_at: "Wed Oct 10 20:19:24 +0000 2018", ...extra },
        },
      },
    },
  },
});

describe("parseTimeline", () => {
  it("extracts tweets, flags retweets/replies, dedupes", () => {
    const resp = {
      data: { user: { result: { timeline_v2: { timeline: { instructions: [{ type: "TimelineAddEntries", entries: [
        entry("3"),
        entry("2", { in_reply_to_status_id_str: "1" }),
        entry("3"),
        entry("4", { retweeted_status_result: { result: { rest_id: "9", legacy: { full_text: "orig" } } } }),
      ] }] } } } } },
    };
    const t = parseTimeline(resp, "bob");
    expect(t.map((x) => x.id)).toEqual(["3", "2", "4"]);
    expect(t[1].isReply).toBe(true);
    expect(t[2].isRetweet).toBe(true);
    expect(t[2].text).toBe("RT: orig");
    expect(t[0].url).toBe("https://x.com/bob/status/3");
  });

  it("prefers note_tweet long text", () => {
    const e: any = entry("5");
    e.content.itemContent.tweet_results.result.note_tweet = { note_tweet_results: { result: { text: "long text" } } };
    expect(parseTimeline({ entries: [e] }, "bob")[0].text).toBe("long text");
  });
});
