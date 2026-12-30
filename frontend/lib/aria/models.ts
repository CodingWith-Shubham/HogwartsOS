/** Which Claude model answers, and how much one question may cost. */
export interface ModelChoice {
  id: string;
  effort: 'low' | 'medium';
  maxTokens: number;
  /** US dollars per million tokens, for the usage log. */
  price: { input: number; output: number; cacheRead: number };
}

/** Lookups, counts and lists. Fastest and about 20 times cheaper. */
export const QUICK: ModelChoice = {
  id: 'claude-haiku-5-5', effort: 'low', maxTokens: 4000, price: { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
/** Comparisons, reasons, advice and writing. */
export const DEEP: ModelChoice = {
  id: 'claude-sonnet-5-6', effort: 'low', maxTokens: 8000, price: { input: 2, output: 10, cacheRead: 0.1 },
};

export const LIMITS = {
  /** Characters in one question. */
  question: 1000,
  /** Earlier messages sent along for context, and characters kept from each. */
  history: 8,
  historyChars: 1500,
  /** Times the model may go back for more data on one question. */
  rounds: 5,
  perMinute: 10,
  perDay: 150,
};

const NEEDS_THOUGHT =
  /\b(why|analy[sz]e|analysis|compar\w*|versus|vs|trends?|forecast|predict|projection|insights?|recommend\w*|suggest\w*|advice|advise|strateg\w*|improve|prioriti[sz]e|focus|risks?|bottlenecks?|underperform\w*|performance|perform\w*|conversion|growth|profit\w*|margin|correlat\w*|explain|report|write|compose|script|draft (?:a|an|the|me)|plan)\b|\b(kyun|kyon|kaise|tulna|sujhav)\b|क्यों|कैसे|तुलना/i;

/** Picked by rule, so choosing a model costs nothing and adds no delay. */
export function chooseModel(question: string): ModelChoice {
  const q = question.trim();
  const questions = (q.match(/\?/g) ?? []).length;
  // Someone who only wants contact details needs a lookup, whatever else the words suggest.
  const contactLookup = /\b(email|phone|contact|number)\b/i.test(q) && !/\b(write|draft|compose|send)\b/i.test(q) && q.length < 80;
  if (contactLookup) return QUICK;
  return NEEDS_THOUGHT.test(q) || q.length > 280 || questions > 2 ? DEEP : QUICK;
}

// Counts live in this server's memory, so they slow down runaway use but are not
// a hard cap. Set the hard cap as a spend limit in the Claude Console.
const seen: Record<string, number[]> = {};
export function overLimit(userId: string, now = Date.now()): 'minute' | 'day' | null {
  const recent = (seen[userId] ?? []).filter((t) => now - t < 86_400_000);
  seen[userId] = recent;
  if (recent.length >= LIMITS.perDay) return 'day';
  if (recent.filter((t) => now - t < 60_000).length >= LIMITS.perMinute) return 'minute';
  recent.push(now);
  return null;
}
