// ==============================================================================
// GapLens AI — Daily learning thoughts
// Every entry is a verbatim excerpt checked against the linked public-domain
// primary text (Project Gutenberg / Wikisource). Do not add paraphrases here
// without setting `kind: "paraphrase"` so the UI labels them honestly.
// ==============================================================================

export interface LearningThought {
  id: string;
  text: string;
  author: string;
  work: string;
  detail: string;
  sourceUrl: string;
  sourceLabel: string;
  kind: "verbatim" | "paraphrase";
}

export const LEARNING_THOUGHTS: LearningThought[] = [
  {
    id: "douglass-pathway",
    text: "From that moment, I understood the pathway from slavery to freedom.",
    author: "Frederick Douglass",
    work: "Narrative of the Life of Frederick Douglass, an American Slave",
    detail: "Chapter VI (1845), on learning to read",
    sourceUrl: "https://www.gutenberg.org/ebooks/23",
    sourceLabel: "Project Gutenberg #23",
    kind: "verbatim",
  },
  {
    id: "franklin-lost-time",
    text: "Lost time is never found again; and what we call time enough, always proves little enough.",
    author: "Benjamin Franklin",
    work: "The Way to Wealth (Father Abraham's speech)",
    detail: "Darton printing (1810) of Poor Richard's sayings",
    sourceUrl: "https://www.gutenberg.org/ebooks/43855",
    sourceLabel: "Project Gutenberg #43855",
    kind: "verbatim",
  },
  {
    id: "tagore-gitanjali-35",
    text: "Where the mind is without fear and the head is held high; Where knowledge is free;",
    author: "Rabindranath Tagore",
    work: "Gitanjali (Song Offerings)",
    detail: "Poem 35, the author's own English translation (1912)",
    sourceUrl: "https://www.gutenberg.org/ebooks/7164",
    sourceLabel: "Project Gutenberg #7164",
    kind: "verbatim",
  },
  {
    id: "seneca-learn-while-teach",
    text: "The process is mutual; for men learn while they teach.",
    author: "Seneca",
    work: "Moral Letters to Lucilius, Letter 7 \u201cOn crowds\u201d",
    detail: "Section 8, translated by Richard M. Gummere",
    sourceUrl: "https://en.wikisource.org/wiki/Moral_letters_to_Lucilius/Letter_7",
    sourceLabel: "Wikisource",
    kind: "verbatim",
  },
  {
    id: "curie-dreamers",
    text: "But it also needs dreamers, for whom the unselfish following of a purpose is so imperative that it becomes impossible for them to devote much attention to their own material benefit.",
    author: "Marie Curie",
    work: "Pierre Curie, Autobiographical Notes",
    detail: "Chapter III (1923), translated by Charlotte and Vernon Kellogg",
    sourceUrl: "https://www.gutenberg.org/ebooks/69617",
    sourceLabel: "Project Gutenberg #69617",
    kind: "verbatim",
  },
];

/** Days since the Unix epoch in the user's local calendar. */
export function localDayIndex(date: Date = new Date()): number {
  const localMidnight = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.floor(localMidnight / 86_400_000);
}

/**
 * Deterministic daily rotation that skips dismissed thoughts. Returns null when
 * every thought has been dismissed.
 */
export function pickDailyThought(
  date: Date = new Date(),
  dismissedIds: readonly string[] = [],
  thoughts: readonly LearningThought[] = LEARNING_THOUGHTS
): LearningThought | null {
  const available = thoughts.filter((t) => !dismissedIds.includes(t.id));
  if (available.length === 0) return null;
  return available[localDayIndex(date) % available.length];
}
