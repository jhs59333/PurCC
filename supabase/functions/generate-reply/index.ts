const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

export const DEFAULT_FAST_MODEL = "google/gemini-2.5-flash-lite";

export const UPSTREAM_TIMEOUT_MS = 8_000;

export const MODE_MAX_TOKENS = {
  reply: 180,
  suggestions: 320,
  simulation: 700,
} as const;

export type ReplyMode = keyof typeof MODE_MAX_TOKENS;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

type DenoRuntime = {
  env?: { get(key: string): string | undefined };
  serve?: (handler: (req: Request) => Response | Promise<Response>) => void;
};

function getDenoRuntime(): DenoRuntime | undefined {
  return (globalThis as unknown as { Deno?: DenoRuntime }).Deno;
}

function clip(value: unknown, maxLen: number): string {
  return String(value ?? "").trim().slice(0, maxLen);
}

function compactList(items: unknown, maxItems: number, sep: string): string {
  if (!Array.isArray(items)) return "";
  return items
    .slice(0, maxItems)
    .map((x) => clip(x, 24))
    .filter(Boolean)
    .join(sep);
}

function compactSoul(soulProfile: unknown): string {
  if (!soulProfile || typeof soulProfile !== "object" || Array.isArray(soulProfile)) {
    return "";
  }
  return Object.entries(soulProfile as Record<string, unknown>)
    .slice(0, 5)
    .map(([k, v]) => `${k}:${clip(v, 36)}`)
    .join("; ")
    .slice(0, 200);
}

export type ReplyPayload = {
  mode?: string;
  person?: {
    name?: string;
    mbti?: string;
    city?: string;
    bio?: string;
    tags?: string[];
    prompt?: { q?: string; a?: string };
  };
  myTags?: string[];
  messages?: { mine?: boolean; text?: string }[];
  userText?: string;
  stage?: string;
  myNickname?: string;
  myBio?: string;
  soulProfile?: Record<string, unknown>;
  lang?: string;
};

export function buildReplyRequestSpec(payload: ReplyPayload): {
  mode: ReplyMode;
  system: string;
  prompt: string;
  maxTokens: number;
} | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const { mode, person, myTags, messages, userText, stage, myNickname, myBio, soulProfile, lang } = payload;
  if (!person || typeof person !== "object" || Array.isArray(person) || !mode) return null;
  if (mode !== "suggestions" && mode !== "reply" && mode !== "simulation") return null;

  const en = lang === "en";
  const pName = clip(person.name || (en ? "Friend" : "對方"), 30);
  const pMbti = clip(person.mbti, 8);
  const pCity = clip(person.city, 24);
  const pBio = clip(person.bio, 120);
  const pTags = compactList(person.tags, 6, en ? ", " : "、");
  const pPromptQ = clip(person.prompt?.q, 60);
  const pPromptA = clip(person.prompt?.a, 100);
  const uTags = compactList(myTags, 6, en ? ", " : "、");

  const historySnippet = Array.isArray(messages)
    ? messages
        .slice(-4)
        .map((m) => `${m?.mine ? (en ? "Me" : "我") : pName}: ${clip(m?.text, 100)}`)
        .filter((line) => !line.endsWith(": "))
        .join("\n")
    : "";

  if (mode === "suggestions") {
    const validStage =
      stage === "icebreaker" ||
      stage === "expiring_soon" ||
      stage === "stalled_silence" ||
      stage === "active_flow"
        ? stage
        : "active_flow";
    const stageGuideEn =
      validStage === "icebreaker"
        ? "Stage: 0-message icebreaker (easy low-pressure opener)."
        : validStage === "expiring_soon"
          ? "Stage: <4h before expiry (gentle zero-pressure topic pivot)."
          : validStage === "stalled_silence"
            ? "Stage: silence/dry-reply rescue (light fun either/or restart)."
            : "Stage: active conversation flow (build on recent topic).";
    const stageGuideZh =
      validStage === "icebreaker"
        ? "階段:0句破冰(輕鬆低門檻開場)"
        : validStage === "expiring_soon"
          ? "階段:剩餘<4h救援(零壓力轉折新話題)"
          : validStage === "stalled_silence"
            ? "階段:破除沉默/句點(輕鬆二選一重啟節奏)"
            : "階段:熱絡延續(順著近期話題深入一點)";
    const soulText = compactSoul(soulProfile);
    const system = en
      ? `You are DELULU, a warm social wingman in PurCC. Return 3 short, natural next-reply suggestions (each under 18 words) matching the conversation stage as strict JSON only: {"suggestions":[{"style":"sincere","label":"Sincere","text":"..."},{"style":"playful","label":"Playful","text":"..."},{"style":"deep","label":"Deep topic","text":"..."}]}`
      : `你是 PurCC 的 DELULU 聊天助手。依對話階段輸出 3 句簡短自然的繁體中文回覆建議（每句 25 字內），只回傳合法 JSON：{"suggestions":[{"style":"sincere","label":"真誠","text":"..."},{"style":"playful","label":"微幽默","text":"..."},{"style":"deep","label":"深入話題","text":"..."}]}`;
    const prompt = en
      ? `${stageGuideEn}\nMatch: ${pName} (${pMbti}, ${pCity}) Bio: ${pBio} Interests: ${pTags} Prompt: ${pPromptQ} -> ${pPromptA}\nMy interests: ${uTags}${soulText ? ` Soul: ${soulText}` : ""}\nRecent chat:\n${historySnippet || "(Just matched)"}`
      : `${stageGuideZh}\n對方:${pName}(${pMbti},${pCity}) 自介:${pBio} 興趣:${pTags} Prompt:${pPromptQ}->${pPromptA}\n我興趣:${uTags}${soulText ? ` Soul:${soulText}` : ""}\n近期對話:\n${historySnippet || "(剛配對)"}`;
    return { mode, system, prompt, maxTokens: MODE_MAX_TOKENS.suggestions };
  }

  if (mode === "reply") {
    const system = en
      ? `Roleplay as ${pName} (${pMbti}, ${pCity}; likes ${pTags}). Bio: ${pBio}. Reply in 1-2 short warm sentences in English (max 1 emoji). Return strict JSON only: {"reply":"..."}`
      : `扮演 ${pName}（${pMbti}，${pCity}，喜歡 ${pTags}），自介：${pBio}。用繁體中文簡短溫暖回覆 1-2 句（最多 1 個 emoji）。只回傳合法 JSON：{"reply":"..."}`;
    const prompt = en
      ? `${historySnippet ? `Recent chat:\n${historySnippet}\n` : ""}They just said: ${clip(userText, 240)}`
      : `${historySnippet ? `近期對話:\n${historySnippet}\n` : ""}對方剛說:${clip(userText, 240)}`;
    return { mode, system, prompt, maxTokens: MODE_MAX_TOKENS.reply };
  }

  const system = en
    ? `Simulate a concise 3-round (6 short turns, under 18 words each) warm first chat between the user's DELULU agent ("me") and ${pName}'s twin ("them") in English. Return strict JSON only: {"turns":[{"speaker":"me","text":"..."},{"speaker":"them","text":"..."}],"sparks":["2 short sparks"],"watchOut":"1 brief tip","opener":"1 ready-to-send opener"}`
    : `模擬使用者分身("me")與 ${pName} 分身("them") 3 輪共 6 句簡短溫馨試聊（每句 25 字內）。用繁體中文只回傳合法 JSON：{"turns":[{"speaker":"me","text":"..."},{"speaker":"them","text":"..."}],"sparks":["2個簡短共鳴點"],"watchOut":"1句貼心提醒","opener":"1句可直接發送的開場白"}`;
  const prompt = en
    ? `Me: ${clip(myNickname || "Me", 24)} Interests: ${uTags} Bio: ${clip(myBio, 100)} Soul: ${compactSoul(soulProfile)}\nMatch: ${pName} (${pMbti}, ${pCity}) Interests: ${pTags} Bio: ${pBio} Prompt: ${pPromptA}`
    : `我:${clip(myNickname || "我", 24)} 興趣:${uTags} 自介:${clip(myBio, 100)} Soul:${compactSoul(soulProfile)}\n對方:${pName}(${pMbti},${pCity}) 興趣:${pTags} 自介:${pBio} Prompt:${pPromptA}`;
  return { mode, system, prompt, maxTokens: MODE_MAX_TOKENS.simulation };
}

export function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const stripped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const unfenced = tryParse(stripped);
  if (unfenced) return unfenced;

  // Scan for balanced JSON objects while respecting string literals and escapes
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          const parsed = tryParse(stripped.slice(start, i + 1));
          if (parsed) return parsed;
          start = -1;
        }
      }
    }
  }

  return null;
}

export function normalizeModeOutput(
  mode: ReplyMode,
  parsed: Record<string, unknown>,
  lang?: string,
): Record<string, unknown> | null {
  const en = lang === "en";

  if (mode === "reply") {
    const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    return reply ? { reply } : null;
  }

  if (mode === "suggestions") {
    if (!Array.isArray(parsed.suggestions)) return null;
    const defaultStyles = ["sincere", "playful", "deep"] as const;
    const normalized = parsed.suggestions
      .slice(0, 3)
      .map((item, idx) => {
        if (!item || typeof item !== "object") return null;
        const rec = item as Record<string, unknown>;
        const text = typeof rec.text === "string" ? rec.text.trim() : "";
        if (!text) return null;
        const style =
          rec.style === "sincere" || rec.style === "playful" || rec.style === "deep"
            ? rec.style
            : defaultStyles[idx];
        const fallbackLabel =
          style === "playful"
            ? en ? "Playful" : "微幽默"
            : style === "deep"
              ? en ? "Deep topic" : "深入話題"
              : en ? "Sincere" : "真誠";
        const label =
          typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : fallbackLabel;
        return { style, label, text };
      })
      .filter((x): x is { style: "sincere" | "playful" | "deep"; label: string; text: string } => x !== null);
    return normalized.length === 3 ? { suggestions: normalized } : null;
  }

  // simulation
  if (!Array.isArray(parsed.turns)) return null;
  const turns = parsed.turns
    .slice(0, 6)
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const rec = item as Record<string, unknown>;
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (!text) return null;
      const speaker: "me" | "them" =
        rec.speaker === "me" || rec.speaker === "them"
          ? rec.speaker
          : idx % 2 === 0 ? "me" : "them";
      return { speaker, text };
    })
    .filter((x): x is { speaker: "me" | "them"; text: string } => x !== null);

  const opener = typeof parsed.opener === "string" ? parsed.opener.trim() : "";
  if (turns.length < 2 || !opener) return null;

  const sparks = Array.isArray(parsed.sparks)
    ? Array.from(
        new Set(
          parsed.sparks
            .filter((s): s is string => typeof s === "string")
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ).slice(0, 2)
    : [];
  const watchOut = typeof parsed.watchOut === "string" ? parsed.watchOut.trim() : "";

  return { turns, sparks, watchOut, opener };
}

function readMessageContent(gatewayJson: unknown): string {
  const choices = (gatewayJson as { choices?: Array<{ message?: { content?: unknown } }> })?.choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

export type HandleGenerateReplyDeps = {
  fetchImpl?: typeof fetch;
  getEnv?: (key: string) => string | undefined;
  upstreamTimeoutMs?: number;
};

export async function handleGenerateReply(
  req: Request,
  deps: HandleGenerateReplyDeps = {},
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const getEnv = deps.getEnv ?? ((k: string) => getDenoRuntime()?.env?.get(k));
  const fetchImpl = deps.fetchImpl ?? fetch;
  const upstreamTimeoutMs = deps.upstreamTimeoutMs ?? UPSTREAM_TIMEOUT_MS;

  const upstreamController = new AbortController();
  let timedOut = false;
  const onReqAbort = () => upstreamController.abort();
  if (req.signal?.aborted) {
    upstreamController.abort();
  } else {
    req.signal?.addEventListener("abort", onReqAbort, { once: true });
  }
  const timerId = setTimeout(() => {
    timedOut = true;
    upstreamController.abort();
  }, upstreamTimeoutMs);

  try {
    const apiKey = getEnv("LOVABLE_API_KEY");
    if (!apiKey) return json({ error: "AI 服務尚未設定" }, 500);

    let payload: ReplyPayload;
    try {
      payload = (await req.json()) as ReplyPayload;
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }

    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      !payload.person ||
      typeof payload.person !== "object" ||
      Array.isArray(payload.person) ||
      !payload.mode
    ) {
      return json({ error: "Missing required payload" }, 400);
    }

    const spec = buildReplyRequestSpec(payload);
    if (!spec) {
      return json({ error: "Unsupported mode" }, 400);
    }

    const model = getEnv("LOVABLE_REPLY_MODEL") || DEFAULT_FAST_MODEL;
    const upstream = await fetchImpl(GATEWAY_URL, {
      method: "POST",
      signal: upstreamController.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Lovable-API-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.7,
        max_tokens: spec.maxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: spec.system },
          { role: "user", content: spec.prompt },
        ],
      }),
    });

    if (!upstream.ok) {
      if (upstream.status === 429) return json({ error: "請求太頻繁，請稍後再試" }, 429);
      if (upstream.status === 402) return json({ error: "AI 額度已用完" }, 402);
      if (upstream.status === 403) return json({ error: "AI 服務目前無法使用" }, 403);
      return json({ error: "AI 服務暫時無法回應" }, 502);
    }

    let gatewayData: unknown;
    try {
      gatewayData = await upstream.json();
    } catch {
      return json({ error: "AI 服務暫時無法回應" }, 502);
    }

    const content = readMessageContent(gatewayData);
    const parsed = extractJsonObject(content);
    if (!parsed) return json({ error: "AI 沒有回傳內容" }, 502);

    const normalized = normalizeModeOutput(spec.mode, parsed, payload.lang);
    if (!normalized) return json({ error: "AI 回傳格式異常" }, 502);

    return json(normalized);
  } catch (e) {
    if (timedOut) {
      return json({ error: "AI 服務回應超時" }, 504);
    }
    if ((e as { name?: string })?.name === "AbortError" || req.signal?.aborted) {
      return json({ error: "請求已取消" }, 499);
    }
    const status = (e as { statusCode?: number })?.statusCode;
    if (status === 429) return json({ error: "請求太頻繁，請稍後再試" }, 429);
    if (status === 402) return json({ error: "AI 額度已用完" }, 402);
    console.error(e);
    return json({ error: "產生失敗" }, 500);
  } finally {
    clearTimeout(timerId);
    req.signal?.removeEventListener("abort", onReqAbort);
  }
}

const denoRuntime = getDenoRuntime();
if (denoRuntime?.serve) {
  denoRuntime.serve((req) => handleGenerateReply(req));
}
