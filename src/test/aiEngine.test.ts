import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PEOPLE } from "@/lib/mock";
import { supabase } from "@/integrations/supabase/client";
import {
  buildIcebreakerCommentary,
  DEFAULT_EDGE_TIMEOUT_MS,
  DEFAULT_SOUL_PROFILE,
  detectChatCoachStage,
  EDGE_COOLDOWN_MS,
  EXPIRING_THRESHOLD_MS,
  generateAgentSimulation,
  generateBlindRevealSummary,
  generateChatSuggestions,
  generatePersonaReply,
  generateSyncIcebreakerCard,
  generateTopicCapsules,
  getActiveIcebreakerContext,
  getEdgeCircuitState,
  isDryReplyMessage,
  refreshSoulProfile,
  resetEdgeCircuitBreaker,
  STALLED_SILENCE_MS,
} from "@/lib/aiEngine";
import { DEFAULT_PREFERENCE_WEIGHTS } from "@/lib/matching";

describe("PurCC Hybrid AI Engine", () => {
  const person = PEOPLE[0];

  beforeEach(() => {
    resetEdgeCircuitBreaker();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetEdgeCircuitBreaker();
  });

  it("generateChatSuggestions returns 3 styled contextual suggestions in zh and en", async () => {
    const zh = await generateChatSuggestions({
      person,
      myTags: ["咖啡控", "攝影"],
      messages: [{ id: "m1", text: "你好，我最近在學手沖咖啡！", mine: false, createdAt: Date.now() }],
      lang: "zh",
    });
    expect(zh.items).toHaveLength(3);
    expect(zh.items.map((x) => x.style)).toEqual(["sincere", "playful", "deep"]);
    zh.items.forEach((item) => expect(item.text.trim().length).toBeGreaterThan(0));

    const en = await generateChatSuggestions({
      person,
      myTags: ["咖啡控", "攝影"],
      messages: [{ id: "m1", text: "Hi! Love photography too", mine: false, createdAt: Date.now() }],
      lang: "en",
    });
    expect(en.items).toHaveLength(3);
    en.items.forEach((item) => expect(item.text.trim().length).toBeGreaterThan(0));
  });

  it("generatePersonaReply returns contextual reply and avoids repeating recent replies", async () => {
    const first = await generatePersonaReply({
      person,
      userText: "我週末想去喝手沖咖啡！",
      messages: [],
      myTags: ["咖啡控"],
      lang: "zh",
    });
    expect(first.reply.trim().length).toBeGreaterThan(0);

    const second = await generatePersonaReply({
      person,
      userText: "我週末想去喝手沖咖啡！",
      messages: [{ id: "m2", text: first.reply, mine: false, createdAt: Date.now() }],
      myTags: ["咖啡控"],
      lang: "zh",
    });
    expect(second.reply.trim().length).toBeGreaterThan(0);
    expect(second.reply).not.toBe(first.reply);
  });

  it("generateAgentSimulation returns 6 dialogue turns, 2 sparks, watchOut, and opener", async () => {
    const sim = await generateAgentSimulation({
      person,
      myNickname: "PurCCer",
      myTags: ["咖啡控", "攝影"],
      myBio: "設計師 / 喜歡散步",
      soulProfile: DEFAULT_SOUL_PROFILE,
      lang: "zh",
    });
    expect(sim.turns).toHaveLength(6);
    expect(sim.sparks).toHaveLength(2);
    expect(sim.watchOut.trim().length).toBeGreaterThan(0);
    expect(sim.opener.trim().length).toBeGreaterThan(0);
  });

  it("refreshSoulProfile synthesizes all 5 dimensions", () => {
    const profile = refreshSoulProfile({
      tags: ["攝影", "咖啡控", "旅行"],
      bio: "白天設計師，晚上聽歌",
      weights: {
        ...DEFAULT_PREFERENCE_WEIGHTS,
        tagAffinity: { 攝影: 0.6, 咖啡控: 0.4 },
        mbtiAffinity: { ENFP: 0.5 },
      },
      lang: "zh",
    });
    expect(profile.personality.length).toBeGreaterThan(0);
    expect(profile.idealVibe.length).toBeGreaterThan(0);
    expect(profile.favoriteTopics).toContain("攝影");
    expect(profile.rhythm.length).toBeGreaterThan(0);
    expect(profile.expectation).toContain("ENFP");
  });

  describe("Edge Circuit Breaker (30s cooldown)", () => {
    const enableEdgeEnv = () => {
      vi.stubEnv("VITE_ENABLE_EDGE_REPLY", "true");
      vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-anon-key");
    };

    it("opens for 30s on failure, skips invoke during cooldown, then probes and closes on recovery", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      enableEdgeEnv();

      const invokeSpy = vi
        .spyOn(Object.getPrototypeOf(supabase.functions), "invoke")
        .mockResolvedValueOnce({ data: null, error: new Error("Edge 502") } as never)
        .mockResolvedValueOnce({ data: { reply: "雲端回覆成功 ✨" }, error: null } as never);

      // 1) Initial call fails -> falls back to local & opens circuit for 30s
      const first = await generatePersonaReply({
        person,
        userText: "嗨",
        messages: [],
        myTags: ["咖啡控"],
        lang: "zh",
      });
      expect(first.source).toBe("local");
      expect(invokeSpy).toHaveBeenCalledTimes(1);
      expect(getEdgeCircuitState()).toEqual({
        state: "open",
        open: true,
        remainingMs: EDGE_COOLDOWN_MS,
      });

      // 2) Within 30s cooldown -> fails fast without hitting Edge Function
      vi.advanceTimersByTime(15_000);
      expect(getEdgeCircuitState().open).toBe(true);
      expect(getEdgeCircuitState().remainingMs).toBe(15_000);

      const duringCooldown = await generatePersonaReply({
        person,
        userText: "還在冷卻嗎",
        messages: [],
        myTags: ["咖啡控"],
        lang: "zh",
      });
      expect(duringCooldown.source).toBe("local");
      expect(invokeSpy).toHaveBeenCalledTimes(1);

      // 3) After 30s cooldown -> half-open probe succeeds and closes circuit
      vi.advanceTimersByTime(15_000);
      expect(getEdgeCircuitState().state).toBe("half-open");

      const recovered = await generatePersonaReply({
        person,
        userText: "恢復了嗎",
        messages: [],
        myTags: ["咖啡控"],
        lang: "zh",
      });
      expect(recovered.source).toBe("edge");
      expect(recovered.reply).toBe("雲端回覆成功 ✨");
      expect(invokeSpy).toHaveBeenCalledTimes(2);
      expect(getEdgeCircuitState()).toEqual({
        state: "closed",
        open: false,
        remainingMs: 0,
      });
    });

    it("re-opens for another 30s when the half-open probe fails", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      enableEdgeEnv();

      const invokeSpy = vi
        .spyOn(Object.getPrototypeOf(supabase.functions), "invoke")
        .mockResolvedValue({ data: { error: "AI 服務暫時無法回應" }, error: null } as never);

      await generatePersonaReply({ person, userText: "hi", messages: [], myTags: [], lang: "zh" });
      expect(invokeSpy).toHaveBeenCalledTimes(1);
      expect(getEdgeCircuitState().open).toBe(true);

      vi.advanceTimersByTime(EDGE_COOLDOWN_MS);
      const probeFail = await generatePersonaReply({
        person,
        userText: "probe",
        messages: [],
        myTags: [],
        lang: "zh",
      });
      expect(probeFail.source).toBe("local");
      expect(invokeSpy).toHaveBeenCalledTimes(2);
      expect(getEdgeCircuitState()).toEqual({
        state: "open",
        open: true,
        remainingMs: EDGE_COOLDOWN_MS,
      });

      vi.advanceTimersByTime(10_000);
      await generatePersonaReply({ person, userText: "still open", messages: [], myTags: [], lang: "zh" });
      expect(invokeSpy).toHaveBeenCalledTimes(2);
    });

    it("aborts in-flight request at 3.2s timeout and opens circuit", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      enableEdgeEnv();

      let capturedSignal: AbortSignal | undefined;
      vi.spyOn(Object.getPrototypeOf(supabase.functions), "invoke").mockImplementation(((_fn, opts) => {
        capturedSignal = opts?.signal;
        return new Promise(() => {});
      }) as typeof supabase.functions.invoke);

      const pending = generatePersonaReply({
        person,
        userText: "超時測試",
        messages: [],
        myTags: ["咖啡控"],
        lang: "zh",
      });

      await vi.advanceTimersByTimeAsync(DEFAULT_EDGE_TIMEOUT_MS);
      const res = await pending;

      expect(res.source).toBe("local");
      expect(capturedSignal?.aborted).toBe(true);
      expect(getEdgeCircuitState().open).toBe(true);
      expect(getEdgeCircuitState().remainingMs).toBe(EDGE_COOLDOWN_MS);
    });

    it("allows only a single in-flight probe during half-open to avoid thundering herd", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      enableEdgeEnv();

      let resolveProbe!: (val: unknown) => void;
      const invokeSpy = vi
        .spyOn(Object.getPrototypeOf(supabase.functions), "invoke")
        .mockRejectedValueOnce(new Error("network down"))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveProbe = resolve;
            }) as never,
        );

      // Trip the breaker
      await generatePersonaReply({ person, userText: "1", messages: [], myTags: [], lang: "zh" });
      expect(getEdgeCircuitState().open).toBe(true);

      // Expire cooldown
      vi.advanceTimersByTime(EDGE_COOLDOWN_MS);

      // Fire two concurrent calls in half-open state
      const p1 = generatePersonaReply({ person, userText: "probe", messages: [], myTags: [], lang: "zh" });
      const p2 = generatePersonaReply({ person, userText: "concurrent", messages: [], myTags: [], lang: "zh" });

      const r2 = await p2;
      expect(r2.source).toBe("local");
      expect(invokeSpy).toHaveBeenCalledTimes(2);

      resolveProbe({ data: { reply: "probe ok" }, error: null });
      const r1 = await p1;
      expect(r1.source).toBe("edge");
      expect(r1.reply).toBe("probe ok");
      expect(getEdgeCircuitState().state).toBe("closed");
    });

    it("trips circuit breaker on HTTP 200 with invalid/empty/partial payloads instead of falsely closing it", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      enableEdgeEnv();

      const invokeSpy = vi
        .spyOn(Object.getPrototypeOf(supabase.functions), "invoke")
        .mockResolvedValueOnce({ data: { reply: "   " }, error: null } as never)
        .mockResolvedValueOnce({ data: { suggestions: [{ style: "sincere", text: "only 1" }] }, error: null } as never)
        .mockResolvedValueOnce({ data: { turns: [{ speaker: "me", text: "" }], opener: "   " }, error: null } as never)
        .mockResolvedValueOnce({ data: "Internal Server Error", error: null } as never);

      // 1) Empty reply -> local fallback + circuit opens
      const r1 = await generatePersonaReply({ person, userText: "hi", messages: [], myTags: [], lang: "zh" });
      expect(r1.source).toBe("local");
      expect(getEdgeCircuitState().open).toBe(true);

      // 2) Partial suggestions (<3) after cooldown -> local fallback (3 items) + circuit re-opens
      vi.advanceTimersByTime(EDGE_COOLDOWN_MS);
      const r2 = await generateChatSuggestions({ person, myTags: [], messages: [], lang: "zh" });
      expect(r2.source).toBe("local");
      expect(r2.items).toHaveLength(3);
      expect(getEdgeCircuitState().open).toBe(true);

      // 3) Blank simulation turns/opener after cooldown -> local fallback + circuit re-opens
      vi.advanceTimersByTime(EDGE_COOLDOWN_MS);
      const r3 = await generateAgentSimulation({
        person,
        myNickname: "Me",
        myTags: [],
        myBio: "",
        soulProfile: DEFAULT_SOUL_PROFILE,
        lang: "zh",
      });
      expect(r3.source).toBe("local");
      expect(r3.turns).toHaveLength(6);
      expect(getEdgeCircuitState().open).toBe(true);

      // 4) Non-object string 200 payload after cooldown -> local fallback + circuit re-opens
      vi.advanceTimersByTime(EDGE_COOLDOWN_MS);
      const r4 = await generatePersonaReply({ person, userText: "hi", messages: [], myTags: [], lang: "zh" });
      expect(r4.source).toBe("local");
      expect(getEdgeCircuitState().open).toBe(true);
      expect(invokeSpy).toHaveBeenCalledTimes(4);
    });
  });

  it("handles person with empty tags without interpolating undefined", async () => {
    const tagless = { ...person, tags: [] };
    const sug = await generateChatSuggestions({ person: tagless, myTags: [], messages: [], lang: "zh" });
    const rep = await generatePersonaReply({ person: tagless, userText: "hello", messages: [], myTags: [], lang: "zh" });
    const sim = await generateAgentSimulation({
      person: tagless,
      myNickname: "Me",
      myTags: [],
      myBio: "",
      soulProfile: DEFAULT_SOUL_PROFILE,
      lang: "zh",
    });

    expect(sug.items.every((i) => !i.text.includes("undefined"))).toBe(true);
    expect(rep.reply).not.toContain("undefined");
    expect(sim.opener).not.toContain("undefined");
    expect(sim.turns.every((t) => !t.text.includes("undefined"))).toBe(true);
  });

  describe("Stage-aware Chat Coach & SoulProfile Topic Capsules", () => {
    it("detectChatCoachStage handles expiring_soon priority, icebreaker, stalled_silence (>6h & dry replies), and active_flow", () => {
      const now = 1_700_000_000_000;

      // Priority 1: <4h before expiry overrides even 0 mine msgs
      expect(
        detectChatCoachStage({
          messages: [{ id: "m1", text: "嗨！", mine: false, createdAt: now - 10_000 }],
          match: { expiresAt: now + EXPIRING_THRESHOLD_MS - 60_000 },
          now,
        }),
      ).toBe("expiring_soon");

      // Priority 2: 0 mine messages -> icebreaker
      expect(
        detectChatCoachStage({
          messages: [{ id: "m1", text: "嗨！", mine: false, createdAt: now - 10_000 }],
          match: { expiresAt: now + 10 * 3600 * 1000 },
          now,
        }),
      ).toBe("icebreaker");

      // Priority 3a: >6h silence -> stalled_silence
      expect(
        detectChatCoachStage({
          messages: [
            { id: "m1", text: "你好", mine: true, createdAt: now - STALLED_SILENCE_MS - 10_000 },
          ],
          match: { expiresAt: now + 10 * 3600 * 1000 },
          now,
        }),
      ).toBe("stalled_silence");

      // Priority 3b: incoming dry reply -> stalled_silence
      expect(isDryReplyMessage("嗯")).toBe(true);
      expect(isDryReplyMessage("ok")).toBe(true);
      expect(isDryReplyMessage("❤️")).toBe(true);
      expect(isDryReplyMessage("週末一起去喝手沖嗎？")).toBe(false);

      expect(
        detectChatCoachStage({
          messages: [
            { id: "m1", text: "今天咖啡好好喝", mine: true, createdAt: now - 120_000 },
            { id: "m2", text: "嗯", mine: false, createdAt: now - 60_000 },
          ],
          match: { expiresAt: now + 10 * 3600 * 1000 },
          now,
        }),
      ).toBe("stalled_silence");

      // Priority 4: normal engaged conversation -> active_flow
      expect(
        detectChatCoachStage({
          messages: [
            { id: "m1", text: "你好", mine: true, createdAt: now - 120_000 },
            { id: "m2", text: "哈囉～最近都在看攝影展嗎？", mine: false, createdAt: now - 60_000 },
          ],
          match: { expiresAt: now + 10 * 3600 * 1000 },
          now,
        }),
      ).toBe("active_flow");
    });

    it("generateChatSuggestions adapts copy by stage in zh/en and generateTopicCapsules uses SoulProfile safely", async () => {
      const now = 1_700_000_000_000;
      const stalledZh = await generateChatSuggestions({
        person,
        myTags: ["咖啡控"],
        messages: [
          { id: "m1", text: "今天天氣不錯", mine: true, createdAt: now - 20_000 },
          { id: "m2", text: "嗯", mine: false, createdAt: now - 10_000 },
        ],
        soulProfile: {
          ...DEFAULT_SOUL_PROFILE,
          favoriteTopics: "底片攝影",
          rhythm: "夜貓散步派",
        },
        lang: "zh",
        now,
      });
      expect(stalledZh.stage).toBe("stalled_silence");
      expect(stalledZh.items).toHaveLength(3);
      expect(stalledZh.items.some((s) => s.text.includes("底片攝影") || s.text.includes("夜貓散步派"))).toBe(true);

      const expiringEn = await generateChatSuggestions({
        person,
        myTags: ["咖啡控"],
        messages: [{ id: "m1", text: "hi", mine: true, createdAt: now - 10_000 }],
        match: { expiresAt: now + 3600 * 1000 },
        soulProfile: DEFAULT_SOUL_PROFILE,
        lang: "en",
        now,
      });
      expect(expiringEn.stage).toBe("expiring_soon");
      expect(expiringEn.items).toHaveLength(3);
      expect(expiringEn.items.every((i) => i.text.length > 0 && !i.text.includes("undefined"))).toBe(true);

      const caps = generateTopicCapsules({
        person: { ...person, tags: [] },
        myTags: [],
        soulProfile: { ...DEFAULT_SOUL_PROFILE, favoriteTopics: "手沖咖啡", idealVibe: "自在漫步" },
        lang: "zh",
      });
      expect(caps).toHaveLength(2);
      expect(caps[0].text).toContain("手沖咖啡");
      expect(caps[1].text).toContain("自在漫步");
      expect(caps.every((c) => !c.text.includes("undefined"))).toBe(true);
    });
  });

  describe("Unified Sync Icebreaker Card & Blind Reveal Summary", () => {
    it("generates distinct cards across match_modal, zero_msg, blind_1, and blind_3 using SoulProfile & latest post", async () => {
      const args = {
        person: { ...person, tags: [] },
        myTags: [],
        mySoulProfile: { ...DEFAULT_SOUL_PROFILE, favoriteTopics: "手沖咖啡", rhythm: "夜貓閱讀" },
        latestPostText: "巷口新開了一家爵士黑膠店",
        lang: "zh" as const,
      };

      const modalCard = await generateSyncIcebreakerCard({ ...args, context: "match_modal" });
      const zeroCard = await generateSyncIcebreakerCard({ ...args, context: "zero_msg" });
      const blind1 = await generateSyncIcebreakerCard({ ...args, context: "blind_1" });
      const blind3 = await generateSyncIcebreakerCard({ ...args, context: "blind_3" });

      expect(modalCard.question).not.toContain("undefined");
      expect(zeroCard.question).toContain("巷口新開");
      expect(blind1.question).toContain("巷口新開");
      expect(blind1.question).not.toBe(blind3.question);
      expect(blind1.optionA).not.toBe(blind3.optionA);
      expect(blind3.question).not.toContain("undefined");
    });

    it("builds sync vs contrast commentary, BlindRevealSummary, and selects active card context accurately", async () => {
      const card = await generateSyncIcebreakerCard({
        person,
        myTags: ["咖啡控"],
        mySoulProfile: DEFAULT_SOUL_PROFILE,
        context: "blind_1",
        lang: "zh",
      });

      const syncNote = buildIcebreakerCommentary({
        person,
        card,
        myChoice: "A",
        partnerChoice: "A",
        lang: "zh",
      });
      const contrastNote = buildIcebreakerCommentary({
        person,
        card,
        myChoice: "A",
        partnerChoice: "B",
        lang: "en",
      });
      expect(syncNote).toContain("默契同頻");
      expect(contrastNote).toMatch(/contrast/i);

      expect(getActiveIcebreakerContext({ match: { isBlind: false }, messages: [] })).toBe("zero_msg");
      expect(
        getActiveIcebreakerContext({
          match: { isBlind: false },
          messages: [{ id: "m1", text: "hi", mine: true, createdAt: 1 }],
        }),
      ).toBeNull();
      expect(getActiveIcebreakerContext({ match: { isBlind: true, blindMessagesCount: 0 }, messages: [] })).toBe("blind_1");
      expect(getActiveIcebreakerContext({ match: { isBlind: true, blindMessagesCount: 1 }, messages: [] })).toBeNull();
      expect(getActiveIcebreakerContext({ match: { isBlind: true, blindMessagesCount: 2 }, messages: [] })).toBe("blind_3");

      const revealedBlind1 = { ...card, myChoice: "A" as const, partnerChoice: "A" as const, revealed: true };
      expect(
        getActiveIcebreakerContext({
          match: { isBlind: true, blindMessagesCount: 0 },
          messages: [{ id: "c1", text: "card", mine: true, createdAt: 1, cardPayload: revealedBlind1 }],
        }),
      ).toBeNull();

      const summary = await generateBlindRevealSummary({
        person,
        myTags: ["咖啡控"],
        messages: [
          { id: "m1", text: "hi", mine: true, createdAt: 1, cardPayload: revealedBlind1 },
          { id: "m2", text: "hey", mine: false, createdAt: 2 },
        ],
        soulProfile: DEFAULT_SOUL_PROFILE,
        cardHistory: [revealedBlind1],
        lang: "zh",
      });
      expect(summary.compatibilityTag.length).toBeGreaterThan(0);
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.highlights.some((h) => h.includes("1 題"))).toBe(true);
      expect(summary.nextStep.length).toBeGreaterThan(0);
    });
  });
});
