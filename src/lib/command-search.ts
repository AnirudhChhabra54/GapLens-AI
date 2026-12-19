// GapLens AI — command palette search (pure, framework-free)

/** Case-insensitive match where every query word must appear; ranks prefix hits first. */
export function filterCommands<T extends { label: string; keywords?: string; group: string }>(commands: T[], query: string): T[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands;
  return commands
    .map((c, index) => {
      const hay = `${c.label} ${c.keywords ?? ""} ${c.group}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return null;
      const label = c.label.toLowerCase();
      const score = label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2;
      return { c, score, index };
    })
    .filter((x): x is { c: T; score: number; index: number } => x !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((x) => x.c);
}
