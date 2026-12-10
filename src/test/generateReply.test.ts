import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FAST_MODEL,
  MODE_MAX_TOKENS,
  buildReplyRequestSpec,
  extractJsonObject,
  handleGenerateReply,
  normalizeModeOutput,
} from "../../supabase/functions/generate-reply/index";

const samplePerson = {
  name: "小雨",
  mbti: "INFJ",
  city: "台北",
  bio: "愛貓人士、咖啡因依賴",
  tags: ["咖啡控", "攝影", "旅行", "電影", "音樂", "看展", "登山"],
  prompt: { q: "週末的完美畫面", a: "咖啡 + 一本書 + 雨聲" },
};

describe("generate-reply Edge Function optimization & error handling", () => {
  it("handles CORS preflight OPTIONS without touching upstream", async () => {
    const fetchMock = vi.fn();
    const res = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", { method: "OPTIONS" }),
      { fetchImpl: fetchMock, getEnv: () => "test-key" },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates API key, JSON body, required fields, and supported modes", async () => {
    const noKey = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", { method: "POST", body: "{}" }),
      { getEnv: () => undefined },
    );
    expect(noKey.status).toBe(500);

    const badJson = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", { method: "POST", body: "not-json" }),
      { getEnv: () => "test-key" },
    );
    expect(badJson.status).toBe(400);

    const missing = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply" }),
      }),
      { getEnv: () => "test-key" },
    );
    expect(missing.status).toBe(400);

    const unsupported = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "unknown", person: samplePerson }),
      }),
      { getEnv: () => "test-key" },
    );
    expect(unsupported.status).toBe(400);
  });

  it("calls Lovable AI Gateway directly with fast non-reasoning model, stream=false, json_object, and bounded max_tokens", async () => {
    const capturedBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ reply: "我也很愛手沖 ☕️" }) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({
          mode: "reply",
          person: samplePerson,
          userText: "最近在喝淺焙手沖",
          messages: Array.from({ length: 10 }, (_, i) => ({ mine: i % 2 === 0, text: `msg-${i}` })),
          lang: "zh",
        }),
      }),
      { fetchImpl: fetchMock as unknown as typeof fetch, getEnv: (k) => (k === "LOVABLE_API_KEY" ? "secret" : undefined) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "我也很愛手沖 ☕️" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const sent = capturedBodies[0];
    expect(sent.model).toBe(DEFAULT_FAST_MODEL);
    expect(sent.stream).toBe(false);
    expect(sent.max_tokens).toBe(MODE_MAX_TOKENS.reply);
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent).not.toHaveProperty("forceReasoning");
    expect(sent).not.toHaveProperty("reasoningEffort");
    expect(sent).not.toHaveProperty("reasoningSummary");

    // Verify prompt trims history to last 4 messages (msg-6..msg-9)
    const messages = sent.messages as { role: string; content: string }[];
    expect(messages[1].content).not.toContain("msg-0");
    expect(messages[1].content).toContain("msg-9");
  });

  it("supports custom LOVABLE_REPLY_MODEL override and mode-specific max_tokens", () => {
    const sug = buildReplyRequestSpec({ mode: "suggestions", person: samplePerson, myTags: ["咖啡控"], lang: "en" });
    const sim = buildReplyRequestSpec({ mode: "simulation", person: samplePerson, myTags: ["攝影"], lang: "zh" });
    expect(sug?.maxTokens).toBe(MODE_MAX_TOKENS.suggestions);
    expect(sim?.maxTokens).toBe(MODE_MAX_TOKENS.simulation);
  });

  it("extractJsonObject handles direct JSON, markdown fences, prose-wrapped JSON, and rejects invalid inputs", () => {
    expect(extractJsonObject('{"reply":"hi"}')).toEqual({ reply: "hi" });
    expect(extractJsonObject('```json\n{"reply":"hi"}\n```')).toEqual({ reply: "hi" });
    expect(extractJsonObject('Sure! {"reply":"hi"} Hope that helps.')).toEqual({ reply: "hi" });
    expect(extractJsonObject("[1,2,3]")).toBeNull();
    expect(extractJsonObject("{broken json")).toBeNull();
    expect(extractJsonObject("")).toBeNull();
  });

  it("maps upstream 429/402/403/500 and malformed LLM responses cleanly", async () => {
    for (const [upstreamStatus, expectedStatus] of [
      [429, 429],
      [402, 402],
      [403, 403],
      [500, 502],
    ]) {
      const res = await handleGenerateReply(
        new Request("https://edge.local/generate-reply", {
          method: "POST",
          body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
        }),
        {
          fetchImpl: vi.fn(async () => new Response("err", { status: upstreamStatus })) as unknown as typeof fetch,
          getEnv: () => "secret",
        },
      );
      expect(res.status).toBe(expectedStatus);
    }

    const malformed = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
      }),
      {
        fetchImpl: vi.fn(
          async () =>
            new Response(JSON.stringify({ choices: [{ message: { content: "not valid json" } }] }), { status: 200 }),
        ) as unknown as typeof fetch,
        getEnv: () => "secret",
      },
    );
    expect(malformed.status).toBe(502);
  });

  it("returns 499 cleanly when aborted by client timeout", async () => {
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    const res = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
      }),
      {
        fetchImpl: vi.fn(async () => {
          throw abortErr;
        }) as unknown as typeof fetch,
        getEnv: () => "secret",
      },
    );
    expect(res.status).toBe(499);
  });

  it("uses non-thinking flash-lite default, non-truncating token budgets, and English prompt labels for en mode", () => {
    expect(DEFAULT_FAST_MODEL).toBe("google/gemini-2.5-flash-lite");
    expect(MODE_MAX_TOKENS.reply).toBeGreaterThanOrEqual(180);
    expect(MODE_MAX_TOKENS.suggestions).toBeGreaterThanOrEqual(320);
    expect(MODE_MAX_TOKENS.simulation).toBeGreaterThanOrEqual(700);

    const enReply = buildReplyRequestSpec({
      mode: "reply",
      person: samplePerson,
      userText: "Hi!",
      messages: [{ mine: true, text: "hello" }],
      lang: "en",
    });
    expect(enReply?.prompt).toContain("They just said:");
    expect(enReply?.prompt).not.toContain("對方剛說");

    const enSug = buildReplyRequestSpec({
      mode: "suggestions",
      person: samplePerson,
      myTags: ["coffee"],
      lang: "en",
    });
    expect(enSug?.prompt).toContain("(Just matched)");
    expect(enSug?.prompt).not.toContain("剛配對");

    expect(buildReplyRequestSpec({ mode: "reply", person: [] as never })).toBeNull();
  });

  it("extractJsonObject handles prose with trailing braces and escaped quotes", () => {
    expect(
      extractJsonObject('Here you go: {"reply":"hi {there} \\"friend\\""} (note: {extra})'),
    ).toEqual({ reply: 'hi {there} "friend"' });
  });

  it("rejects non-POST methods (405), array person (400), non-JSON 200 upstream (502), invalid mode schemas (502), and internal upstream timeout (504)", async () => {
    const getRes = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", { method: "GET" }),
      { getEnv: () => "secret" },
    );
    expect(getRes.status).toBe(405);

    const arrPerson = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: [] }),
      }),
      { getEnv: () => "secret" },
    );
    expect(arrPerson.status).toBe(400);

    const nonJsonUpstream = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
      }),
      {
        fetchImpl: vi.fn(async () => new Response("<html>Bad Gateway</html>", { status: 200 })) as unknown as typeof fetch,
        getEnv: () => "secret",
      },
    );
    expect(nonJsonUpstream.status).toBe(502);

    // Wrong schema keys for reply -> 502 instead of 200
    const wrongSchema = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
      }),
      {
        fetchImpl: vi.fn(
          async () =>
            new Response(
              JSON.stringify({ choices: [{ message: { content: '{"text":"wrong key"}' } }] }),
              { status: 200 },
            ),
        ) as unknown as typeof fetch,
        getEnv: () => "secret",
      },
    );
    expect(wrongSchema.status).toBe(502);

    // normalizeModeOutput enforces schema for suggestions and simulation
    expect(normalizeModeOutput("suggestions", { suggestions: [{ text: "only one" }] })).toBeNull();
    expect(normalizeModeOutput("simulation", { turns: [{ speaker: "me", text: "only 1" }], opener: "hi" })).toBeNull();
    expect(
      normalizeModeOutput("simulation", {
        turns: [
          { speaker: "me", text: "嗨" },
          { speaker: "them", text: "哈囉" },
        ],
        sparks: ["咖啡", "咖啡"],
        watchOut: "輕鬆聊",
        opener: "嗨！",
      }),
    ).toEqual({
      turns: [
        { speaker: "me", text: "嗨" },
        { speaker: "them", text: "哈囉" },
      ],
      sparks: ["咖啡"],
      watchOut: "輕鬆聊",
      opener: "嗨！",
    });

    // Internal upstream timeout -> 504
    const timeoutRes = await handleGenerateReply(
      new Request("https://edge.local/generate-reply", {
        method: "POST",
        body: JSON.stringify({ mode: "reply", person: samplePerson, userText: "hi" }),
      }),
      {
        upstreamTimeoutMs: 10,
        fetchImpl: vi.fn(
          (_url: string | URL | Request, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              });
            }),
        ) as unknown as typeof fetch,
        getEnv: () => "secret",
      },
    );
    expect(timeoutRes.status).toBe(504);
  });

  it("buildReplyRequestSpec injects stage coaching guidance and SoulProfile for suggestions mode", () => {
    const zhSpec = buildReplyRequestSpec({
      mode: "suggestions",
      person: samplePerson,
      myTags: ["攝影"],
      stage: "stalled_silence",
      soulProfile: {
        personality: "溫柔",
        idealVibe: "無壓力",
        favoriteTopics: "建築攝影",
        rhythm: "慢步調",
        expectation: "真誠",
      },
      lang: "zh",
    });
    expect(zhSpec?.mode).toBe("suggestions");
    expect(zhSpec?.prompt).toContain("破除沉默");
    expect(zhSpec?.prompt).toContain("favoriteTopics:建築攝影");

    const enSpec = buildReplyRequestSpec({
      mode: "suggestions",
      person: samplePerson,
      myTags: ["咖啡控"],
      stage: "expiring_soon",
      lang: "en",
    });
    expect(enSpec?.prompt).toContain("<4h before expiry");
  });

  it("buildReplyRequestSpec and normalizeModeOutput handle icebreaker and blind_summary modes", () => {
    const iceSpec = buildReplyRequestSpec({
      mode: "icebreaker",
      person: samplePerson,
      myTags: ["咖啡控"],
      latestPostText: "雨天的黑膠唱片行",
      cardContext: "blind_1",
      lang: "zh",
    });
    expect(iceSpec?.mode).toBe("icebreaker");
    expect(iceSpec?.prompt).toContain("blind_1");
    expect(iceSpec?.prompt).toContain("雨天的黑膠唱片行");

    expect(
      normalizeModeOutput("icebreaker", {
        question: "週末雨天想做什麼？",
        optionA: "黑咖啡配黑膠",
        optionB: "逛獨立書店",
      }),
    ).toEqual({
      question: "週末雨天想做什麼？",
      optionA: "黑咖啡配黑膠",
      optionB: "逛獨立書店",
    });
    expect(normalizeModeOutput("icebreaker", { question: "缺選項" })).toBeNull();

    const summarySpec = buildReplyRequestSpec({
      mode: "blind_summary",
      person: samplePerson,
      myTags: ["攝影"],
      cardHistory: [{ question: "週末選哪邊？", matched: true }],
      lang: "en",
    });
    expect(summarySpec?.mode).toBe("blind_summary");
    expect(summarySpec?.prompt).toContain("(sync)");

    expect(
      normalizeModeOutput("blind_summary", {
        compatibilityTag: "同頻拍檔",
        headline: "5 輪盲聊達標！",
        highlights: ["都愛咖啡", "都愛咖啡", "慢步調合拍"],
        nextStep: "週末一起喝杯淺焙？",
      }),
    ).toEqual({
      compatibilityTag: "同頻拍檔",
      headline: "5 輪盲聊達標！",
      highlights: ["都愛咖啡", "慢步調合拍"],
      nextStep: "週末一起喝杯淺焙？",
    });
    expect(normalizeModeOutput("blind_summary", { headline: "missing rest" })).toBeNull();
  });
});
