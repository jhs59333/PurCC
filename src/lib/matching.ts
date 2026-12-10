import type { Person } from "@/lib/mock";

export type BetaStats = {
  alpha: number;
  beta: number;
};

export type ReplyPaceTier = "new" | "steady" | "warm" | "active" | "fast";

export type ReplyPaceSignal = {
  userId: string;
  tier: ReplyPaceTier;
  quantile: 0 | 1 | 2 | 3 | 4;
};

export type ConversionMilestone = "opened_24h" | "back_and_forth_3";

export type WarmthSummary = {
  value: number;
  delta: number;
  rounds: number;
  heated: boolean;
  tier: "base" | "warming" | "glowing";
};

export type PreferenceWeights = {
  tagAffinity: Record<string, number>;
  mbtiAffinity: Record<string, number>;
  cityAffinity: Record<string, number>;
  tagBeta: Record<string, BetaStats>;
  mbtiBeta: Record<string, BetaStats>;
  cityBeta: Record<string, BetaStats>;
  totalSwipes: number;
  likesCount: number;
  conversationSignals: number;
  recordedSignals: Record<string, ConversionMilestone[]>;
  lastLearnedAt: number | null;
};

export type VibeDimension = {
  key: string;
  labelZh: string;
  labelEn: string;
  value: number;
};

export type VibeBreakdown = {
  score: number;
  pLike: number;
  pReply: number;
  twoSidedScore: number;
  replyPaceTier: ReplyPaceTier;
  explored?: boolean;
  thompsonScore?: number;
  commonTags: string[];
  dimensions: VibeDimension[];
};

export const COLD_START_PRIOR: BetaStats = { alpha: 3, beta: 2 };
export const DEFAULT_EXPLORATION_RATE = 0.15;
export const SIGNAL_WEIGHTS = {
  pass: 1,
  like: 1,
  super: 2,
  opened_24h: 3,
  back_and_forth_3: 5,
} as const;

export const DEFAULT_PREFERENCE_WEIGHTS: PreferenceWeights = {
  tagAffinity: {},
  mbtiAffinity: {},
  cityAffinity: {},
  tagBeta: {},
  mbtiBeta: {},
  cityBeta: {},
  totalSwipes: 0,
  likesCount: 0,
  conversationSignals: 0,
  recordedSignals: {},
  lastLearnedAt: null,
};

const ASIA_CITIES = new Set(["台北", "東京", "首爾", "曼谷", "新加坡"]);

const REPLY_PACE_PRIORS: Record<ReplyPaceTier, BetaStats> = {
  new: { ...COLD_START_PRIOR }, // mean 0.60, high variance: cold-start protection
  steady: { alpha: 4.2, beta: 5.8 }, // mean 0.42
  warm: { alpha: 5.6, beta: 4.4 }, // mean 0.56
  active: { alpha: 6.8, beta: 3.2 }, // mean 0.68
  fast: { alpha: 7.8, beta: 2.2 }, // mean 0.78
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function sanitizeBetaRecord(raw: unknown): Record<string, BetaStats> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, BetaStats> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (
      isPlainRecord(v) &&
      typeof v.alpha === "number" &&
      Number.isFinite(v.alpha) &&
      v.alpha > 0 &&
      typeof v.beta === "number" &&
      Number.isFinite(v.beta) &&
      v.beta > 0
    ) {
      out[k] = { alpha: v.alpha, beta: v.beta };
    }
  }
  return out;
}

function sanitizeNumberRecord(raw: unknown): Record<string, number> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = clamp(v, -1, 1);
    }
  }
  return out;
}

function sanitizeRecordedSignals(raw: unknown): Record<string, ConversionMilestone[]> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, ConversionMilestone[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) {
      const valid = v.filter(
        (item): item is ConversionMilestone =>
          item === "opened_24h" || item === "back_and_forth_3",
      );
      if (valid.length) out[k] = Array.from(new Set(valid));
    }
  }
  return out;
}

export function normalizePreferenceWeights(
  raw?: Partial<PreferenceWeights> | null,
): PreferenceWeights {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_PREFERENCE_WEIGHTS,
      tagAffinity: {},
      mbtiAffinity: {},
      cityAffinity: {},
      tagBeta: {},
      mbtiBeta: {},
      cityBeta: {},
      recordedSignals: {},
    };
  }
  return {
    tagAffinity: sanitizeNumberRecord(raw.tagAffinity),
    mbtiAffinity: sanitizeNumberRecord(raw.mbtiAffinity),
    cityAffinity: sanitizeNumberRecord(raw.cityAffinity),
    tagBeta: sanitizeBetaRecord(raw.tagBeta),
    mbtiBeta: sanitizeBetaRecord(raw.mbtiBeta),
    cityBeta: sanitizeBetaRecord(raw.cityBeta),
    totalSwipes:
      typeof raw.totalSwipes === "number" && Number.isFinite(raw.totalSwipes) && raw.totalSwipes >= 0
        ? raw.totalSwipes
        : 0,
    likesCount:
      typeof raw.likesCount === "number" && Number.isFinite(raw.likesCount) && raw.likesCount >= 0
        ? raw.likesCount
        : 0,
    conversationSignals:
      typeof raw.conversationSignals === "number" &&
      Number.isFinite(raw.conversationSignals) &&
      raw.conversationSignals >= 0
        ? raw.conversationSignals
        : 0,
    recordedSignals: sanitizeRecordedSignals(raw.recordedSignals),
    lastLearnedAt:
      typeof raw.lastLearnedAt === "number" && Number.isFinite(raw.lastLearnedAt)
        ? raw.lastLearnedAt
        : null,
  };
}

/**
 * Deterministic 32-bit FNV-1a hash with avalanche mixing so both short mock IDs ("p0")
 * and 36-char cloud UUIDs produce well-distributed unsigned 32-bit seeds without float overflow.
 */
export function hashPersonId(id: string): number {
  const input = String(id ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function computeQuizResonance(
  person: Pick<Person, "id" | "warmth">,
  answers: number[],
): number {
  if (answers.length !== 3) return 0;
  const seed = hashPersonId(person.id);
  const q0 = seed & 3;
  const q1 = (seed >>> 2) & 3;
  const q2 = (seed >>> 4) & 3;
  const matchScore =
    (answers[0] === q0 ? 1 : 0) +
    (answers[1] === q1 ? 1 : 0) +
    (answers[2] === q2 ? 1 : 0);
  return clamp(matchScore + (person.warmth >= 85 ? 1 : 0), 1, 3);
}

export function buildResonanceMap(
  people: Pick<Person, "id" | "warmth">[],
  answers: number[],
): Record<string, number> {
  const map: Record<string, number> = {};
  if (answers.length !== 3) return map;
  for (const p of people) {
    map[p.id] = computeQuizResonance(p, answers);
  }
  return map;
}

function updateAffinity(current: number | undefined, delta: number): number {
  return Number(clamp((current ?? 0) + delta, -1, 1).toFixed(3));
}

function updateBeta(
  current: BetaStats | undefined,
  addAlpha: number,
  addBeta: number,
): BetaStats {
  const base = current ?? COLD_START_PRIOR;
  return {
    alpha: Number((base.alpha + addAlpha).toFixed(3)),
    beta: Number((base.beta + addBeta).toFixed(3)),
  };
}

function applySignalToPersonFeatures(
  normalized: PreferenceWeights,
  person: Person,
  options: { addAlpha: number; addBeta: number; affinityDelta: number },
) {
  const tagAffinity = { ...normalized.tagAffinity };
  const tagBeta = { ...normalized.tagBeta };
  for (const tag of person.tags ?? []) {
    if (!tag) continue;
    tagAffinity[tag] = updateAffinity(tagAffinity[tag], options.affinityDelta);
    tagBeta[tag] = updateBeta(tagBeta[tag], options.addAlpha, options.addBeta);
  }

  const mbtiAffinity = { ...normalized.mbtiAffinity };
  const mbtiBeta = { ...normalized.mbtiBeta };
  if (person.mbti) {
    mbtiAffinity[person.mbti] = updateAffinity(
      mbtiAffinity[person.mbti],
      options.affinityDelta,
    );
    mbtiBeta[person.mbti] = updateBeta(
      mbtiBeta[person.mbti],
      options.addAlpha,
      options.addBeta,
    );
  }

  const cityAffinity = { ...normalized.cityAffinity };
  const cityBeta = { ...normalized.cityBeta };
  if (person.city) {
    cityAffinity[person.city] = updateAffinity(
      cityAffinity[person.city],
      options.affinityDelta,
    );
    cityBeta[person.city] = updateBeta(
      cityBeta[person.city],
      options.addAlpha,
      options.addBeta,
    );
  }

  return {
    tagAffinity,
    mbtiAffinity,
    cityAffinity,
    tagBeta,
    mbtiBeta,
    cityBeta,
  };
}

export function updatePreferencesFromSwipe(
  weights: PreferenceWeights,
  person: Person,
  kind: "like" | "pass" | "super",
): PreferenceWeights {
  const normalized = normalizePreferenceWeights(weights);
  const delta = kind === "super" ? 0.35 : kind === "like" ? 0.2 : -0.15;
  const addAlpha =
    kind === "super" ? SIGNAL_WEIGHTS.super : kind === "like" ? SIGNAL_WEIGHTS.like : 0;
  const addBeta = kind === "pass" ? SIGNAL_WEIGHTS.pass : 0;

  const features = applySignalToPersonFeatures(normalized, person, {
    addAlpha,
    addBeta,
    affinityDelta: delta,
  });

  return {
    ...normalized,
    ...features,
    totalSwipes: normalized.totalSwipes + 1,
    likesCount: normalized.likesCount + (kind === "pass" ? 0 : 1),
    lastLearnedAt: Date.now(),
  };
}

export function updatePreferencesFromConversion(
  weights: PreferenceWeights,
  person: Person,
  milestone: ConversionMilestone,
): PreferenceWeights {
  const normalized = normalizePreferenceWeights(weights);
  const recorded = normalized.recordedSignals[person.id] ?? [];
  if (recorded.includes(milestone)) return normalized;

  const isDeepChat = milestone === "back_and_forth_3";
  const addAlpha = isDeepChat
    ? SIGNAL_WEIGHTS.back_and_forth_3
    : SIGNAL_WEIGHTS.opened_24h;
  const affinityDelta = isDeepChat ? 0.4 : 0.25;

  const features = applySignalToPersonFeatures(normalized, person, {
    addAlpha,
    addBeta: 0,
    affinityDelta,
  });

  return {
    ...normalized,
    ...features,
    conversationSignals: normalized.conversationSignals + 1,
    recordedSignals: {
      ...normalized.recordedSignals,
      [person.id]: [...recorded, milestone],
    },
    lastLearnedAt: Date.now(),
  };
}

export function countConversationRounds(messages: { mine: boolean }[]): number {
  let runs = 0;
  let lastSpeaker: boolean | null = null;
  for (const msg of messages) {
    if (lastSpeaker === null || msg.mine !== lastSpeaker) {
      runs += 1;
      lastSpeaker = msg.mine;
    }
  }
  return Math.floor(runs / 2);
}

export function computeDynamicWarmth(
  baseWarmth: number,
  messages: { mine: boolean; loved?: boolean; createdAt: number }[],
  opts?: { matchedAt?: number; capsuleRescued?: boolean },
): WarmthSummary {
  const rounds = countConversationRounds(messages);
  const clampedBase = Math.round(clamp(baseWarmth, 0, 99));

  let rawBoost = 0;
  if (rounds >= 1) {
    const roundBoost = Math.min(20, rounds * 4);
    const lovedCount = messages.filter((m) => m.loved).length;
    const loveBoost = Math.min(4, lovedCount * 2);
    const openedIn24h =
      opts?.matchedAt !== undefined &&
      messages.some(
        (m) => m.mine && m.createdAt - opts.matchedAt! <= 24 * 3600 * 1000,
      );
    const capsuleBoost = opts?.capsuleRescued ? 2 : 0;
    rawBoost = roundBoost + loveBoost + (openedIn24h ? 2 : 0) + capsuleBoost;
  }

  const value = Math.round(clamp(clampedBase + rawBoost, 0, 99));
  const delta = Math.max(0, value - clampedBase);
  const heated = rounds >= 2;
  const tier: WarmthSummary["tier"] =
    rounds >= 3 ? "glowing" : rounds >= 1 ? "warming" : "base";

  return { value, delta, rounds, heated, tier };
}

export function getReplyPaceBetaPrior(tier: ReplyPaceTier): BetaStats {
  const prior = REPLY_PACE_PRIORS[tier] ?? COLD_START_PRIOR;
  return { alpha: prior.alpha, beta: prior.beta };
}

export function inferReplyPaceFromProfile(
  person: Pick<Person, "id" | "warmth" | "verified">,
): ReplyPaceSignal {
  if (!person.id.startsWith("p")) {
    return { userId: person.id, tier: "new", quantile: 0 };
  }
  const effectiveWarmth = person.warmth + (person.verified ? 4 : 0);
  if (effectiveWarmth >= 92) return { userId: person.id, tier: "fast", quantile: 4 };
  if (effectiveWarmth >= 82) return { userId: person.id, tier: "active", quantile: 3 };
  if (effectiveWarmth >= 72) return { userId: person.id, tier: "warm", quantile: 2 };
  return { userId: person.id, tier: "steady", quantile: 1 };
}

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleGamma(shape: number, rng: () => number = Math.random): number {
  const safeShape = Number.isFinite(shape) && shape > 0 ? shape : 1;
  if (safeShape < 1) {
    const u = Math.max(1e-12, rng());
    return sampleGamma(safeShape + 1, rng) * Math.pow(u, 1 / safeShape);
  }
  const d = safeShape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      const u1 = Math.max(1e-12, rng());
      const u2 = Math.max(1e-12, rng());
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);

    v = v * v * v;
    const u = Math.max(1e-12, rng());
    const x2 = x * x;
    if (u < 1 - 0.0331 * x2 * x2) return d * v;
    if (Math.log(u) < 0.5 * x2 + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(
  alpha: number,
  beta: number,
  rng: () => number = Math.random,
): number {
  const safeAlpha = Number.isFinite(alpha) && alpha > 0 ? alpha : COLD_START_PRIOR.alpha;
  const safeBeta = Number.isFinite(beta) && beta > 0 ? beta : COLD_START_PRIOR.beta;
  const g1 = sampleGamma(safeAlpha, rng);
  const g2 = sampleGamma(safeBeta, rng);
  const sum = g1 + g2;
  if (!(sum > 0)) return 0.5;
  return clamp(g1 / sum, 0.001, 0.999);
}

function computeMbtiCompatibility(a: string, b: string): number {
  const normA = a?.trim().toUpperCase() ?? "";
  const normB = b?.trim().toUpperCase() ?? "";
  if (normA.length < 4 || normB.length < 4) return 75;
  let score = 64;
  // Shared intuition/sensing (N/S) & feeling/thinking (F/T) drives communication resonance
  if (normA[1] === normB[1]) score += 14;
  if (normA[2] === normB[2]) score += 10;
  // Complementary E/I & J/P often creates balanced chemistry
  if (normA[0] !== normB[0]) score += 6;
  else score += 3;
  if (normA[3] !== normB[3]) score += 4;
  else score += 2;
  return clamp(score, 58, 98);
}

function getCandidateFeatureBeta(
  person: Person,
  weights: PreferenceWeights,
): { mean: number; avgAlpha: number; avgBeta: number } {
  const tags = person.tags ?? [];
  let tagAlphaSum = 0;
  let tagBetaSum = 0;
  for (const t of tags) {
    const b = weights.tagBeta[t] ?? COLD_START_PRIOR;
    tagAlphaSum += b.alpha;
    tagBetaSum += b.beta;
  }
  const tagAlpha = tags.length ? tagAlphaSum / tags.length : COLD_START_PRIOR.alpha;
  const tagBeta = tags.length ? tagBetaSum / tags.length : COLD_START_PRIOR.beta;
  const tagMean = tagAlpha / (tagAlpha + tagBeta);

  const mbtiStat = weights.mbtiBeta[person.mbti] ?? COLD_START_PRIOR;
  const mbtiMean = mbtiStat.alpha / (mbtiStat.alpha + mbtiStat.beta);

  const cityStat = weights.cityBeta[person.city] ?? COLD_START_PRIOR;
  const cityMean = cityStat.alpha / (cityStat.alpha + cityStat.beta);

  return {
    mean: tagMean * 0.55 + mbtiMean * 0.25 + cityMean * 0.2,
    avgAlpha: tagAlpha * 0.55 + mbtiStat.alpha * 0.25 + cityStat.alpha * 0.2,
    avgBeta: tagBeta * 0.55 + mbtiStat.beta * 0.25 + cityStat.beta * 0.2,
  };
}

function computeBreakdownInternal(
  person: Person,
  opts: {
    myTags: string[];
    myMbti?: string;
    myCity?: string;
    weights: PreferenceWeights;
    quizResonance?: number;
    replyPace?: ReplyPaceSignal;
  },
): {
  breakdown: VibeBreakdown;
  featureBeta: { mean: number; avgAlpha: number; avgBeta: number };
  replyPrior: BetaStats;
  reciprocityFit: number;
} {
  const myTags = opts.myTags ?? [];
  const myMbti = opts.myMbti?.trim() || "INFJ";
  const myCity = opts.myCity?.trim() || "台北";
  const weights = normalizePreferenceWeights(opts.weights);

  const mySet = new Set(myTags);
  const commonTags = person.tags.filter((t) => mySet.has(t));
  const unionSize = new Set([...myTags, ...person.tags]).size;
  const jaccard = unionSize > 0 ? commonTags.length / unionSize : 0;

  const tagsScore = Math.round(clamp(54 + jaccard * 60 + commonTags.length * 9, 48, 99));
  const mbtiScore = computeMbtiCompatibility(myMbti, person.mbti);

  const cityBoost = (weights.cityAffinity[person.city] ?? 0) * 10;
  const baseCity =
    person.city === myCity
      ? 96
      : ASIA_CITIES.has(person.city) && ASIA_CITIES.has(myCity)
        ? 78
        : 64;
  const cityScore = Math.round(clamp(baseCity + cityBoost, 50, 99));

  const featureBeta = getCandidateFeatureBeta(person, weights);
  const preferenceScore = Math.round(clamp(42 + featureBeta.mean * 58, 48, 99));

  const trustScore = Math.round(clamp(person.trust + (person.verified ? 6 : 0), 50, 99));
  const warmthScore = Math.round(clamp(person.warmth, 45, 99));

  const resonanceScore =
    opts.quizResonance && opts.quizResonance > 0
      ? Math.round(clamp(62 + opts.quizResonance * 12, 55, 99))
      : Math.round(clamp(tagsScore * 0.45 + mbtiScore * 0.3 + warmthScore * 0.25, 52, 98));

  const likeLinear =
    tagsScore * 0.3 +
    mbtiScore * 0.16 +
    cityScore * 0.12 +
    preferenceScore * 0.22 +
    trustScore * 0.1 +
    resonanceScore * 0.1;
  const pLike = Number(clamp(likeLinear / 100, 0.3, 0.98).toFixed(3));

  const paceSignal = opts.replyPace ?? inferReplyPaceFromProfile(person);
  const replyPrior = getReplyPaceBetaPrior(paceSignal.tier);
  const baseReplyProb = replyPrior.alpha / (replyPrior.alpha + replyPrior.beta);
  const reciprocityFit =
    0.88 + 0.28 * ((tagsScore * 0.5 + mbtiScore * 0.3 + trustScore * 0.2) / 100);
  const pReply = Number(clamp(baseReplyProb * reciprocityFit, 0.35, 0.96).toFixed(3));

  const twoSidedScore = Number((pLike * pReply).toFixed(4));
  const score = Math.round(clamp(20 + Math.sqrt(twoSidedScore) * 86, 52, 99));

  const dimensions: VibeDimension[] = [
    { key: "tags", labelZh: "興趣", labelEn: "Interests", value: tagsScore },
    { key: "mbti", labelZh: "性格", labelEn: "Personality", value: mbtiScore },
    { key: "city", labelZh: "地區", labelEn: "Location", value: cityScore },
    { key: "preference", labelZh: "偏好", labelEn: "Preference", value: preferenceScore },
    { key: "trust", labelZh: "信任", labelEn: "Trust", value: trustScore },
    { key: "replyPace", labelZh: "回覆節奏", labelEn: "Reply Pace", value: Math.round(pReply * 100) },
    { key: "resonance", labelZh: "共鳴", labelEn: "Resonance", value: resonanceScore },
  ];

  return {
    breakdown: {
      score,
      pLike,
      pReply,
      twoSidedScore,
      replyPaceTier: paceSignal.tier,
      commonTags,
      dimensions,
    },
    featureBeta,
    replyPrior,
    reciprocityFit,
  };
}

export function computeVibeBreakdown(
  person: Person,
  opts: {
    myTags: string[];
    myMbti?: string;
    myCity?: string;
    weights: PreferenceWeights;
    quizResonance?: number;
    replyPace?: ReplyPaceSignal;
  },
): VibeBreakdown {
  return computeBreakdownInternal(person, opts).breakdown;
}

export function rankPeopleByVibe(
  people: Person[],
  opts: {
    myTags: string[];
    myMbti?: string;
    myCity?: string;
    weights: PreferenceWeights;
    resonanceMap?: Record<string, number>;
    replyPaceMap?: Record<string, ReplyPaceSignal>;
    thompsonSampling?: boolean;
    explorationRate?: number;
    seed?: number;
    rng?: () => number;
    reserveTopSlot?: boolean;
  },
): { person: Person; breakdown: VibeBreakdown }[] {
  const computed = people.map((person) => {
    const internal = computeBreakdownInternal(person, {
      myTags: opts.myTags,
      myMbti: opts.myMbti,
      myCity: opts.myCity,
      weights: opts.weights,
      quizResonance: opts.resonanceMap?.[person.id],
      replyPace: opts.replyPaceMap?.[person.id],
    });
    return { person, ...internal };
  });

  computed.sort(
    (a, b) =>
      b.breakdown.twoSidedScore - a.breakdown.twoSidedScore ||
      b.breakdown.score - a.breakdown.score,
  );

  if (!opts.thompsonSampling) {
    return computed.map(({ person, breakdown }) => ({ person, breakdown }));
  }

  const rng =
    opts.rng ??
    (opts.seed !== undefined ? createSeededRng(opts.seed) : Math.random);
  const explorationRate = clamp(
    opts.explorationRate ?? DEFAULT_EXPLORATION_RATE,
    0,
    1,
  );
  const contentPriorStrength = 4;

  const remaining = computed.map((item) => {
    const likeAlpha = Math.max(
      0.5,
      item.featureBeta.avgAlpha + item.breakdown.pLike * contentPriorStrength,
    );
    const likeBeta = Math.max(
      0.5,
      item.featureBeta.avgBeta + (1 - item.breakdown.pLike) * contentPriorStrength,
    );
    const sampledLike = sampleBeta(likeAlpha, likeBeta, rng);
    const sampledReply = clamp(
      sampleBeta(item.replyPrior.alpha, item.replyPrior.beta, rng) *
        item.reciprocityFit,
      0.35,
      0.96,
    );
    const thompsonScore = Number((sampledLike * sampledReply).toFixed(4));
    return {
      person: item.person,
      breakdown: {
        ...item.breakdown,
        thompsonScore,
      },
    };
  });

  const ranked: { person: Person; breakdown: VibeBreakdown }[] = [];
  let slotIndex = 0;

  while (remaining.length > 0) {
    const exploitIdx = 0; // remaining stays sorted descending by twoSidedScore -> score
    let chosenIdx = exploitIdx;
    let explored = false;

    if (
      !(slotIndex === 0 && opts.reserveTopSlot) &&
      remaining.length > 1 &&
      rng() < explorationRate
    ) {
      let bestIdx = 1;
      let bestSample = remaining[1].breakdown.thompsonScore ?? 0;
      for (let i = 2; i < remaining.length; i++) {
        const s = remaining[i].breakdown.thompsonScore ?? 0;
        if (s > bestSample) {
          bestSample = s;
          bestIdx = i;
        }
      }
      chosenIdx = bestIdx;
      explored = true;
    }

    const [picked] = remaining.splice(chosenIdx, 1);
    ranked.push({
      person: picked.person,
      breakdown: {
        ...picked.breakdown,
        explored,
      },
    });
    slotIndex += 1;
  }

  return ranked;
}
