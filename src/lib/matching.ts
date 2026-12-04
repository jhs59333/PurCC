import type { Person } from "@/lib/mock";

export type PreferenceWeights = {
  tagAffinity: Record<string, number>;
  mbtiAffinity: Record<string, number>;
  cityAffinity: Record<string, number>;
  totalSwipes: number;
  likesCount: number;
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
  commonTags: string[];
  dimensions: VibeDimension[];
};

export const DEFAULT_PREFERENCE_WEIGHTS: PreferenceWeights = {
  tagAffinity: {},
  mbtiAffinity: {},
  cityAffinity: {},
  totalSwipes: 0,
  likesCount: 0,
  lastLearnedAt: null,
};

const ASIA_CITIES = new Set(["台北", "東京", "首爾", "曼谷", "新加坡"]);

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function updateAffinity(current: number | undefined, delta: number): number {
  return Number(clamp((current ?? 0) + delta, -1, 1).toFixed(3));
}

export function updatePreferencesFromSwipe(
  weights: PreferenceWeights,
  person: Person,
  kind: "like" | "pass" | "super",
): PreferenceWeights {
  const delta = kind === "super" ? 0.35 : kind === "like" ? 0.2 : -0.15;
  const tagAffinity = { ...weights.tagAffinity };
  for (const tag of person.tags) {
    tagAffinity[tag] = updateAffinity(tagAffinity[tag], delta);
  }
  const mbtiAffinity = {
    ...weights.mbtiAffinity,
    [person.mbti]: updateAffinity(weights.mbtiAffinity[person.mbti], delta),
  };
  const cityAffinity = {
    ...weights.cityAffinity,
    [person.city]: updateAffinity(weights.cityAffinity[person.city], delta),
  };

  return {
    tagAffinity,
    mbtiAffinity,
    cityAffinity,
    totalSwipes: weights.totalSwipes + 1,
    likesCount: weights.likesCount + (kind === "pass" ? 0 : 1),
    lastLearnedAt: Date.now(),
  };
}

function computeMbtiCompatibility(a: string, b: string): number {
  if (!a || !b || a.length < 4 || b.length < 4) return 75;
  let score = 64;
  // Shared intuition/sensing (N/S) & feeling/thinking (F/T) drives communication resonance
  if (a[1] === b[1]) score += 14;
  if (a[2] === b[2]) score += 10;
  // Complementary E/I & J/P often creates balanced chemistry
  if (a[0] !== b[0]) score += 6;
  else score += 3;
  if (a[3] !== b[3]) score += 4;
  else score += 2;
  return clamp(score, 58, 98);
}

export function computeVibeBreakdown(
  person: Person,
  opts: {
    myTags: string[];
    myMbti?: string;
    myCity?: string;
    weights: PreferenceWeights;
    quizResonance?: number;
  },
): VibeBreakdown {
  const myTags = opts.myTags ?? [];
  const myMbti = opts.myMbti ?? "INFJ";
  const myCity = opts.myCity ?? "台北";
  const weights = opts.weights ?? DEFAULT_PREFERENCE_WEIGHTS;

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

  const tagWeightAvg =
    person.tags.reduce((sum, t) => sum + (weights.tagAffinity[t] ?? 0), 0) /
    Math.max(1, person.tags.length);
  const mbtiWeight = weights.mbtiAffinity[person.mbti] ?? 0;
  const cityWeight = weights.cityAffinity[person.city] ?? 0;
  const combinedAff = tagWeightAvg * 0.55 + mbtiWeight * 0.25 + cityWeight * 0.2;
  const preferenceScore = Math.round(clamp(74 + combinedAff * 24, 48, 99));

  const trustScore = Math.round(clamp(person.trust + (person.verified ? 6 : 0), 50, 99));
  const warmthScore = Math.round(clamp(person.warmth, 45, 99));

  const resonanceScore =
    opts.quizResonance && opts.quizResonance > 0
      ? Math.round(clamp(62 + opts.quizResonance * 12, 55, 99))
      : Math.round(clamp(tagsScore * 0.45 + mbtiScore * 0.3 + warmthScore * 0.25, 52, 98));

  const weighted =
    tagsScore * 0.28 +
    mbtiScore * 0.16 +
    cityScore * 0.12 +
    preferenceScore * 0.16 +
    trustScore * 0.1 +
    warmthScore * 0.1 +
    resonanceScore * 0.08;

  const score = Math.round(clamp(weighted, 52, 99));

  const dimensions: VibeDimension[] = [
    { key: "tags", labelZh: "興趣", labelEn: "Interests", value: tagsScore },
    { key: "mbti", labelZh: "性格", labelEn: "Personality", value: mbtiScore },
    { key: "city", labelZh: "地區", labelEn: "Location", value: cityScore },
    { key: "preference", labelZh: "偏好", labelEn: "Preference", value: preferenceScore },
    { key: "trust", labelZh: "信任", labelEn: "Trust", value: trustScore },
    { key: "warmth", labelZh: "熱度", labelEn: "Warmth", value: warmthScore },
    { key: "resonance", labelZh: "共鳴", labelEn: "Resonance", value: resonanceScore },
  ];

  return { score, commonTags, dimensions };
}

export function rankPeopleByVibe(
  people: Person[],
  opts: {
    myTags: string[];
    myMbti?: string;
    myCity?: string;
    weights: PreferenceWeights;
    resonanceMap?: Record<string, number>;
  },
): { person: Person; breakdown: VibeBreakdown }[] {
  return people
    .map((person) => ({
      person,
      breakdown: computeVibeBreakdown(person, {
        myTags: opts.myTags,
        myMbti: opts.myMbti,
        myCity: opts.myCity,
        weights: opts.weights,
        quizResonance: opts.resonanceMap?.[person.id],
      }),
    }))
    .sort((a, b) => b.breakdown.score - a.breakdown.score);
}
