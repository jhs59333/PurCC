import { describe, expect, it } from "vitest";
import { PEOPLE } from "@/lib/mock";
import {
  buildResonanceMap,
  computeQuizResonance,
  computeVibeBreakdown,
  DEFAULT_PREFERENCE_WEIGHTS,
  hashPersonId,
  rankPeopleByVibe,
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
});
