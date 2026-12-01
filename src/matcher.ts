const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Returns the keywords found in text. A keyword written as /pattern/ is a
 * case-insensitive regex; otherwise it is a literal, optionally whole-word.
 */
export function matches(text: string, keywords: string[], wholeWord = true): string[] {
  const found: string[] = [];
  for (const kw of keywords) {
    const rx = kw.length > 2 && kw.startsWith("/") && kw.endsWith("/")
      ? new RegExp(kw.slice(1, -1), "i")
      : new RegExp(
          wholeWord ? `(?<![\\p{L}\\p{N}_])${escape(kw)}(?![\\p{L}\\p{N}_])` : escape(kw),
          "iu",
        );
    if (rx.test(text)) found.push(kw);
  }
  return found;
}
