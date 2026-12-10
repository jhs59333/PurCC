import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PEOPLE } from "@/lib/mock";
import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_EDGE_TIMEOUT_MS,
  DEFAULT_SOUL_PROFILE,
  EDGE_COOLDOWN_MS,
  generateAgentSimulation,
  generateChatSuggestions,
  generatePersonaReply,
  getEdgeCircuitState,
  refreshSoulProfile,
  resetEdgeCircuitBreaker,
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
});
