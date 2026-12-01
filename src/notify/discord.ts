import type { Tweet } from "../types.js";

async function post(url: string, body: unknown, attempt = 0): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 429 && attempt < 3) {
    const j = (await res.json().catch(() => ({}))) as { retry_after?: number };
    await new Promise((r) => setTimeout(r, Math.ceil((j.retry_after ?? 1) * 1000)));
    return post(url, body, attempt + 1);
  }
  if (!res.ok) throw new Error(`Discord webhook failed: HTTP ${res.status}`);
}

export async function discordTweet(url: string, t: Tweet, matched: string[]) {
  await post(url, {
    embeds: [
      {
        author: { name: `@${t.handle}` },
        description: t.text.slice(0, 4000),
        url: t.url,
        title: "Open tweet",
        footer: { text: `Matched: ${matched.join(", ")}` },
        timestamp: t.createdAt || undefined,
      },
    ],
  });
}

export async function discordText(url: string, content: string) {
  await post(url, { content: content.slice(0, 1900) });
}
