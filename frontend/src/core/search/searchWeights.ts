/** Every ranking number in one place. */
export const searchWeights = {
  exact: 1000,
  prefix: 800,
  wordStart: 600,
  substring: 400,
  /** Scattered letters. Stays below `substring` whatever the bonuses. */
  fuzzy: 100,
  fuzzyWordStart: 20,
  fuzzyAdjacent: 15,
  fuzzyMax: 390,
  /** Taken off per character of the name, so the shorter of two equal matches wins. */
  length: 0.5,
  kind: { table: 30, view: 20, materializedView: 20 } as Record<string, number>,
  /** Added to an object opened before, per open and capped. */
  recent: 40,
  recentMax: 200
};
