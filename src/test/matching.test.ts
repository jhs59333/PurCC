import { describe, expect, it } from "vitest";
import { PEOPLE } from "@/lib/mock";
import {
  computeVibeBreakdown,
  DEFAULT_PREFERENCE_WEIGHTS,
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
});
