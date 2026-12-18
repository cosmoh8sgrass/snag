import type { Game } from "./types.ts";

// Tags that say how a game looks, who it is for or what it is set in, not what kind of game it is.
// Two games sharing one of these do not scratch the same itch.
const BROAD = new Set(
  [
    "Singleplayer", "Multiplayer", "Indie", "Action", "Adventure", "Casual", "Great Soundtrack", "Atmospheric",
    "2D", "3D", "Early Access", "Difficult", "Pixel Graphics", "Fantasy", "Funny", "Colorful", "Cute", "Classic",
    "Masterpiece", "Female Protagonist", "Mature", "Violent", "Gore", "Story Rich", "Exploration", "Free to Play",
    "Co-op", "Online Co-Op", "Local Co-Op", "Local Multiplayer", "Split Screen", "PvE", "PvP", "Sci-fi", "Space",
    "Dark Fantasy", "Dark", "Comedy", "Cartoon", "Cartoony", "Stylized", "Third Person", "First-Person",
    "Replay Value", "Moddable", "Controller", "Multiple Endings", "Choices Matter", "Character Customization",
    "Nudity", "Sexual Content", "Emotional", "Relaxing", "Family Friendly", "Dwarves", "Mythology", "Pirates",
    "Cult", "Medieval", "Cyberpunk", "Futuristic", "Post-apocalyptic", "Zombies", "Magic", "Anime", "Hand-drawn",
    "Top-Down", "Isometric", "Procedural Generation", "Class-Based", "Physics", "Dystopian", "Lore-Rich",
    "Beautiful", "Psychological", "Mystery", "Western", "Nature", "Cats", "Dragons", "Vampire", "Demons",
  ].map((tag) => tag.toLowerCase()),
);

// A game's first two telling tags are what it is; further down the list they turn into trivia,
// and two games that share only a minor tag are not the same kind of game.
const KIND_TAGS = 2;

/** True for a tag too general to describe a game or a taste. */
export const isBroad = (tag: string) => BROAD.has(tag.toLowerCase());

/** The tags that say what kind of game this is, the most telling first. */
export const kindsOf = (game: Pick<Game, "tags">): string[] => game.tags.filter((tag) => !isBroad(tag)).slice(0, KIND_TAGS);

/** The one tag that best says what kind of game this is, or "" when its tags are all broad ones. */
export const kindOf = (game: Pick<Game, "tags">): string => kindsOf(game)[0] ?? "";

// Steam files the same games under both spellings.
const family = (kind: string) => kind.toLowerCase().replace("roguelite", "roguelike");

/**
 * The tag on this game that matches something the shopper said they like, or "". "Roguelike"
 * also counts for a game tagged "Action Roguelike", and "Co-op" for "Online Co-Op".
 */
export function likedTag(game: Pick<Game, "tags">, wanted: string[]): { wanted: string; tag: string } | null {
  for (const want of wanted) {
    const tag = game.tags.find((own) => family(own).includes(family(want)));
    if (tag) return { wanted: want, tag };
  }
  return null;
}

/**
 * Groups of two or more games of the same kind, biggest group first. Three roguelikes in one
 * haul is worth a second look. A game counts toward one group only, the biggest it fits in.
 */
export function overlaps<T extends Pick<Game, "tags">>(games: T[]): { kind: string; games: T[] }[] {
  const byKind = new Map<string, { kind: string; games: T[] }>();
  for (const game of games)
    for (const kind of kindsOf(game)) {
      const group = byKind.get(family(kind)) ?? { kind, games: [] };
      if (!group.games.includes(game)) group.games.push(game);
      byKind.set(family(kind), group);
    }
  const groups: { kind: string; games: T[] }[] = [];
  const grouped = new Set<T>();
  for (;;) {
    let best: { kind: string; games: T[] } | null = null;
    for (const group of byKind.values()) {
      const free = group.games.filter((game) => !grouped.has(game));
      if (free.length >= 2 && (!best || free.length > best.games.length)) best = { kind: group.kind, games: free };
    }
    if (!best) return groups;
    groups.push(best);
    for (const game of best.games) grouped.add(game);
  }
}
