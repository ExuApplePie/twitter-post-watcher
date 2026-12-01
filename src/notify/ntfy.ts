export interface NtfyMessage {
  title: string;
  message: string;
  click?: string;
  priority?: 1 | 2 | 3 | 4 | 5;
}

// HTTP headers must be latin1; encode non-ASCII titles per ntfy's RFC 2047 support.
const hdr = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);

export async function ntfySend(baseUrl: string, topic: string, m: NtfyMessage) {
  const headers: Record<string, string> = { Title: hdr(m.title), Priority: String(m.priority ?? 4) };
  if (m.click) headers.Click = m.click;
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/${encodeURIComponent(topic)}`, {
    method: "POST",
    headers,
    body: m.message,
  });
  if (!res.ok) throw new Error(`ntfy failed: HTTP ${res.status}`);
}
