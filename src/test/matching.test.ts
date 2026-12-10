import { describe, expect, it } from "vitest";
import { PEOPLE, type Person } from "@/lib/mock";
import {
  buildResonanceMap,
  COLD_START_PRIOR,
  computeDynamicWarmth,
  computeQuizResonance,
  computeVibeBreakdown,
  countConversationRounds,
  DEFAULT_EXPLORATION_RATE,
  DEFAULT_PREFERENCE_WEIGHTS,
  getReplyPaceBetaPrior,
  hashPersonId,
  normalizePreferenceWeights,
  rankPeopleByVibe,
  updatePreferencesFromConversion,
  updatePreferencesFromSwipe,
} from "@/lib/matching";

describe("PurCC matching & Vibe Score engine", () => {
  it("computeVibeBreakdown returns 7 bounded dimensions and higher score for shared tags", () => {
    const target = PEOPLE[0];
    const noCommon = computeVibeBreakdown(target, {
      myTags: ["桌遊", "自駕"].filter((t) => !target.tags.includes(t)),
      myMbti: "ESTP",
      myCity: "柏林",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    const highCommon = computeVibeBreakdown(target, {
      myTags: target.tags,
      myMbti: target.mbti,
      myCity: target.city,
      weights: DEFAULT_PREFERENCE_WEIGHTS,
      quizResonance: 3,
    });

    expect(noCommon.dimensions).toHaveLength(7);
    expect(highCommon.dimensions).toHaveLength(7);
    for (const d of highCommon.dimensions) {
      expect(d.value).toBeGreaterThanOrEqual(0);
      expect(d.value).toBeLessThanOrEqual(100);
    }
    expect(highCommon.score).toBeGreaterThanOrEqual(52);
    expect(highCommon.score).toBeLessThanOrEqual(99);
    expect(highCommon.score).toBeGreaterThan(noCommon.score);
    expect(highCommon.commonTags).toEqual(target.tags);
  });

  it("updatePreferencesFromSwipe adjusts affinities within [-1, 1] and tracks counts", () => {
    const p = PEOPLE[1];
    let w = { ...DEFAULT_PREFERENCE_WEIGHTS };
    for (let i = 0; i < 6; i++) {
      w = updatePreferencesFromSwipe(w, p, "super");
    }
    expect(w.totalSwipes).toBe(6);
    expect(w.likesCount).toBe(6);
    expect(w.lastLearnedAt).not.toBeNull();
    expect(w.mbtiAffinity[p.mbti]).toBeLessThanOrEqual(1);
    expect(w.mbtiAffinity[p.mbti]).toBeGreaterThan(0);

    for (let i = 0; i < 20; i++) {
      w = updatePreferencesFromSwipe(w, p, "pass");
    }
    expect(w.totalSwipes).toBe(26);
    expect(w.likesCount).toBe(6);
    expect(w.mbtiAffinity[p.mbti]).toBeGreaterThanOrEqual(-1);
    expect(w.mbtiAffinity[p.mbti]).toBeLessThan(0);
  });

  it("rankPeopleByVibe sorts candidates descending by computed score", () => {
    const ranked = rankPeopleByVibe(PEOPLE, {
      myTags: ["咖啡控", "攝影", "旅行"],
      myMbti: "INFJ",
      myCity: "台北",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    expect(ranked).toHaveLength(PEOPLE.length);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].breakdown.score).toBeGreaterThanOrEqual(ranked[i].breakdown.score);
    }
  });

  it("hashPersonId & buildResonanceMap handle cloud UUIDs (including hex-only and >16-digit UUIDs) without overflow", () => {
    const cloudUsers = [
      { id: "550e8400-e29b-41d4-a716-446655440000", warmth: 70 },
      { id: "f47ac10b-58cc-4372-a567-0e02b2c3d479", warmth: 70 },
      { id: "abcdefab-cdef-abcd-efab-cdefabcdefab", warmth: 70 },
      { id: "aaaa1111-2222-3333-4444-555566667777", warmth: 70 },
      { id: "bbbb1111-2222-3333-4444-555566667777", warmth: 70 },
      { id: "99999999-8888-7777-6666-555544443333", warmth: 70 },
      { id: "12345678-9012-3456-7890-123456789012", warmth: 70 },
      { id: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0", warmth: 70 },
      { id: "c0ffee00-cafe-4b00-9abc-deadbeef0001", warmth: 70 },
      { id: "c0ffee00-cafe-4b00-9abc-deadbeef0002", warmth: 70 },
      { id: "c0ffee00-cafe-4b00-9abc-deadbeef0003", warmth: 70 },
      { id: "c0ffee00-cafe-4b00-9abc-deadbeef0004", warmth: 70 },
    ];

    // All hashes are safe unsigned 32-bit integers and distinguish hex-letter differences
    const hashes = cloudUsers.map((u) => hashPersonId(u.id));
    for (const h of hashes) {
      expect(Number.isSafeInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0xffffffff);
    }
    expect(hashPersonId("aaaa1111-2222-3333-4444-555566667777")).not.toBe(
      hashPersonId("bbbb1111-2222-3333-4444-555566667777"),
    );
    expect(hashPersonId("")).toBeGreaterThanOrEqual(0);

    // Incomplete quiz answers return empty map / 0 resonance
    expect(buildResonanceMap(cloudUsers, [])).toEqual({});
    expect(buildResonanceMap(cloudUsers, [0, 1])).toEqual({});
    expect(computeQuizResonance(cloudUsers[0], [0, 1])).toBe(0);

    // Complete quiz answers produce bounded [1, 3] scores with real variation across UUIDs
    const answers = [0, 0, 0];
    const map = buildResonanceMap(cloudUsers, answers);
    expect(Object.keys(map)).toHaveLength(cloudUsers.length);
    for (const v of Object.values(map)) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(3);
    }
    // Check across all 64 answer combos that cloud UUIDs are not collapsed to a single constant
    const distinctBuckets = new Set(
      cloudUsers.map((u) => {
        const s = hashPersonId(u.id);
        return `${s & 3}-${(s >>> 2) & 3}-${(s >>> 4) & 3}`;
      }),
    );
    expect(distinctBuckets.size).toBeGreaterThan(6);
  });

  it("rankPeopleByVibe reflects custom myMbti and myCity dynamically", () => {
    const berlinEstp = { ...PEOPLE[0], id: "u-berlin", city: "柏林", mbti: "ESTP", tags: ["咖啡控"] };
    const taipeiInfj = { ...PEOPLE[0], id: "u-taipei", city: "台北", mbti: "INFJ", tags: ["咖啡控"] };

    const rankedForBerlin = rankPeopleByVibe([taipeiInfj, berlinEstp], {
      myTags: ["咖啡控"],
      myMbti: "ESTP",
      myCity: "柏林",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    expect(rankedForBerlin[0].person.id).toBe("u-berlin");

    const rankedForTaipei = rankPeopleByVibe([taipeiInfj, berlinEstp], {
      myTags: ["咖啡控"],
      myMbti: "INFJ",
      myCity: "台北",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    expect(rankedForTaipei[0].person.id).toBe("u-taipei");

    // Case-insensitive MBTI & whitespace fallback
    const lowerMbti = computeVibeBreakdown(taipeiInfj, {
      myTags: ["咖啡控"],
      myMbti: "infj",
      myCity: "台北",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    const upperMbti = computeVibeBreakdown(taipeiInfj, {
      myTags: ["咖啡控"],
      myMbti: "INFJ",
      myCity: "台北",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    });
    expect(lowerMbti.score).toBe(upperMbti.score);

    // Consistent rejection of non-3-length quiz answers
    expect(computeQuizResonance(taipeiInfj, [0, 1, 2, 3])).toBe(0);
    expect(buildResonanceMap([taipeiInfj], [0, 1, 2, 3])).toEqual({});
  });

  it("uses two-sided P(like)*P(reply) formula and monotonic reply-pace uplift with cold-start protection", () => {
    const basePerson: Person = { ...PEOPLE[0], id: "u-cloud-1", verified: true, trust: 90 };
    const opts = {
      myTags: basePerson.tags,
      myMbti: basePerson.mbti,
      myCity: basePerson.city,
      weights: DEFAULT_PREFERENCE_WEIGHTS,
    };

    const steady = computeVibeBreakdown(basePerson, {
      ...opts,
      replyPace: { userId: basePerson.id, tier: "steady", quantile: 1 },
    });
    const coldStartNew = computeVibeBreakdown(basePerson, {
      ...opts,
      replyPace: { userId: basePerson.id, tier: "new", quantile: 0 },
    });
    const warm = computeVibeBreakdown(basePerson, {
      ...opts,
      replyPace: { userId: basePerson.id, tier: "warm", quantile: 2 },
    });
    const active = computeVibeBreakdown(basePerson, {
      ...opts,
      replyPace: { userId: basePerson.id, tier: "active", quantile: 3 },
    });
    const fast = computeVibeBreakdown(basePerson, {
      ...opts,
      replyPace: { userId: basePerson.id, tier: "fast", quantile: 4 },
    });

    expect(fast.twoSidedScore).toBeCloseTo(fast.pLike * fast.pReply, 3);
    expect(fast.pReply).toBeGreaterThan(active.pReply);
    expect(active.pReply).toBeGreaterThan(warm.pReply);
    expect(warm.pReply).toBeGreaterThan(steady.pReply);
    expect(fast.score).toBeGreaterThanOrEqual(steady.score);

    // Cold-start Beta(3, 2) prior protects new users over low-reply accounts
    expect(getReplyPaceBetaPrior("new")).toEqual(COLD_START_PRIOR);
    expect(coldStartNew.pReply).toBeGreaterThan(steady.pReply);
    expect(coldStartNew.twoSidedScore).toBeGreaterThan(steady.twoSidedScore);
    expect(fast.dimensions.some((d) => d.key === "replyPace")).toBe(true);
  });

  it("tracks weighted swipe/conversion Beta posteriors idempotently and counts alternating rounds", () => {
    const target: Person = { ...PEOPLE[2], id: "p-conv-test", tags: ["攝影"], mbti: "INTP", city: "首爾" };
    let w = normalizePreferenceWeights(undefined);
    expect(w.conversationSignals).toBe(0);

    w = updatePreferencesFromSwipe(w, target, "like");
    expect(w.tagBeta["攝影"]).toEqual({ alpha: COLD_START_PRIOR.alpha + 1, beta: COLD_START_PRIOR.beta });

    w = updatePreferencesFromSwipe(w, target, "super");
    expect(w.tagBeta["攝影"]).toEqual({ alpha: COLD_START_PRIOR.alpha + 3, beta: COLD_START_PRIOR.beta });

    w = updatePreferencesFromSwipe(w, target, "pass");
    expect(w.tagBeta["攝影"]).toEqual({ alpha: COLD_START_PRIOR.alpha + 3, beta: COLD_START_PRIOR.beta + 1 });

    // Conversion milestones (+3 opened_24h, +5 back_and_forth_3) are idempotent per partner
    w = updatePreferencesFromConversion(w, target, "opened_24h");
    w = updatePreferencesFromConversion(w, target, "opened_24h");
    expect(w.conversationSignals).toBe(1);
    expect(w.tagBeta["攝影"].alpha).toBe(COLD_START_PRIOR.alpha + 6);

    w = updatePreferencesFromConversion(w, target, "back_and_forth_3");
    w = updatePreferencesFromConversion(w, target, "back_and_forth_3");
    expect(w.conversationSignals).toBe(2);
    expect(w.tagBeta["攝影"].alpha).toBe(COLD_START_PRIOR.alpha + 11);

    expect(
      countConversationRounds([
        { mine: true },
        { mine: true },
        { mine: true },
        { mine: true },
        { mine: true },
      ]),
    ).toBe(0);
    expect(
      countConversationRounds([
        { mine: false },
        { mine: true },
        { mine: false },
        { mine: true },
        { mine: false },
        { mine: true },
      ]),
    ).toBe(3);
  });

  it("rankPeopleByVibe Thompson Sampling is seeded-reproducible and explores ~15% on slot 0 including cold-start accounts", () => {
    const candidates: Person[] = [
      { ...PEOPLE[0], id: "p0", warmth: 95, verified: true, tags: ["咖啡控", "攝影"], mbti: "INFJ", city: "台北" },
      { ...PEOPLE[1], id: "new-cloud-uuid-1", warmth: 76, verified: false, tags: ["咖啡控"], mbti: "ENFP", city: "台北" },
      { ...PEOPLE[2], id: "p2", warmth: 70, verified: false, tags: ["閱讀"], mbti: "ESTP", city: "倫敦" },
    ];
    const baseOpts = {
      myTags: ["咖啡控", "攝影"],
      myMbti: "INFJ",
      myCity: "台北",
      weights: DEFAULT_PREFERENCE_WEIGHTS,
      replyPaceMap: {
        "new-cloud-uuid-1": { userId: "new-cloud-uuid-1", tier: "new" as const, quantile: 0 as const },
      },
      thompsonSampling: true,
      explorationRate: DEFAULT_EXPLORATION_RATE,
    };

    const runA1 = rankPeopleByVibe(candidates, { ...baseOpts, seed: 4242 });
    const runA2 = rankPeopleByVibe(candidates, { ...baseOpts, seed: 4242 });
    expect(runA1.map((r) => r.person.id)).toEqual(runA2.map((r) => r.person.id));
    expect(runA1.map((r) => r.breakdown.explored)).toEqual(runA2.map((r) => r.breakdown.explored));

    let slot0ExploredCount = 0;
    let coldStartExploredToSlot0 = 0;
    const trials = 400;
    for (let s = 1; s <= trials; s++) {
      const ranked = rankPeopleByVibe(candidates, { ...baseOpts, seed: s * 97 });
      if (ranked[0].breakdown.explored) {
        slot0ExploredCount += 1;
        if (ranked[0].person.id === "new-cloud-uuid-1") coldStartExploredToSlot0 += 1;
      }
    }

    const rate = slot0ExploredCount / trials;
    expect(rate).toBeGreaterThanOrEqual(0.09);
    expect(rate).toBeLessThanOrEqual(0.22);
    expect(coldStartExploredToSlot0).toBeGreaterThan(0);

    // reserveTopSlot keeps highest twoSidedScore at index 0
    const reserved = rankPeopleByVibe(candidates, {
      ...baseOpts,
      seed: 1,
      explorationRate: 1,
      reserveTopSlot: true,
    });
    expect(reserved[0].person.id).toBe("p0");
    expect(reserved[0].breakdown.explored).toBe(false);
  });

  it("computeDynamicWarmth heats only on mutual rounds and stays invariant under one-sided spam", () => {
    const t0 = 1_700_000_000_000;
    const spamOnly = computeDynamicWarmth(75, [
      { mine: true, loved: true, createdAt: t0 + 1000 },
      { mine: true, loved: true, createdAt: t0 + 2000 },
      { mine: true, createdAt: t0 + 3000 },
    ]);
    expect(spamOnly.rounds).toBe(0);
    expect(spamOnly.delta).toBe(0);
    expect(spamOnly.value).toBe(75);
    expect(spamOnly.heated).toBe(false);
    expect(spamOnly.tier).toBe("base");

    const heated = computeDynamicWarmth(
      75,
      [
        { mine: false, createdAt: t0 + 1000 },
        { mine: true, createdAt: t0 + 2000 },
        { mine: false, loved: true, createdAt: t0 + 3000 },
        { mine: true, createdAt: t0 + 4000 },
        { mine: false, createdAt: t0 + 5000 },
        { mine: true, createdAt: t0 + 6000 },
      ],
      { matchedAt: t0, capsuleRescued: true },
    );
    expect(heated.rounds).toBe(3);
    expect(heated.delta).toBe(18);
    expect(heated.value).toBe(93);
    expect(heated.heated).toBe(true);
    expect(heated.tier).toBe("glowing");

    // Clamped at 99
    const capped = computeDynamicWarmth(96, [
      { mine: false, createdAt: t0 + 1000 },
      { mine: true, createdAt: t0 + 2000 },
      { mine: false, createdAt: t0 + 3000 },
      { mine: true, createdAt: t0 + 4000 },
    ]);
    expect(capped.value).toBe(99);
    expect(capped.delta).toBe(3);
  });
});
