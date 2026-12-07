const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MENTION_RE = /@([^\s@]+)/g;

export function extractMentionAgentIds(
  text: string,
  agents: Array<{ id: string; name: string }>,
): string[] {
  const byName = new Map(agents.map((a) => [a.name.toLowerCase(), a.id]));
  const byId = new Set(agents.map((a) => a.id));
  const found: string[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(MENTION_RE)) {
    const token = match[1]!;
    let id: string | undefined;
    if (UUID_RE.test(token) && byId.has(token)) {
      id = token;
    } else {
      id = byName.get(token.toLowerCase());
    }
    if (id && !seen.has(id)) {
      seen.add(id);
      found.push(id);
    }
  }
  return found;
}