const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
const DEFAULT_FAST_MODEL = "google/gemini-2.5-flash-lite";
const UPSTREAM_TIMEOUT_MS = 8_000;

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const apiKey = Deno.env.get("LOVABLE_API_KEY");
    if (!apiKey) return json({ error: "AI 服務尚未設定" }, 500);

    const { nickname, tags, tone, lang, activities, lookingFor, about } = await req.json();
    if (!Array.isArray(tags) || tags.length === 0) {
      return json({ error: "請至少選一個興趣" }, 400);
    }

    const en = lang === "en";
    const system = en
      ? `You write profile intros for PurCC, a warm social app. Write in natural English: sincere, warm, not cheesy or exaggerated, no clichés.
Output JSON only (no markdown): {"oneLiner":"catchy line under 12 words","bio":"60-100 word intro, may include 1-2 emoji","topics":["3 conversation starters, each under 12 words"]}`
      : `你是 PurCC 溫馨社交 App 的自我介紹寫手。用繁體中文，語氣真誠溫暖、不油膩、不誇大，避免陳腔濫調。
只輸出 JSON（不要 markdown），格式：{"oneLiner":"一句 20 字內吸睛金句","bio":"80-140 字自我介紹，可含 1-2 個 emoji","topics":["3 個能聊的開場話題，每個 20 字內"]}`;

    const prompt = `暱稱：${String(nickname || "").slice(0, 30)}
興趣標籤：${tags.slice(0, 12).join("、")}
語氣：${String(tone || "溫暖真誠").slice(0, 20)}
喜歡的活動：${String(activities || "").slice(0, 200)}
想認識的人：${String(lookingFor || "").slice(0, 200)}
關於我：${String(about || "").slice(0, 300)}`;

    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    try {
      const resp = await fetch(GATEWAY_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: DEFAULT_FAST_MODEL,
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
          max_tokens: 400,
          temperature: 0.75,
        }),
        signal: controller.signal,
      });

      if (resp.status === 429) return json({ error: "請求太頻繁，請稍後再試" }, 429);
      if (resp.status === 402) return json({ error: "AI 額度已用完，請升級方案以加值" }, 402);
      if (resp.status === 403) return json({ error: "AI 服務目前無法使用" }, 403);
      if (!resp.ok) return json({ error: "產生失敗，請稍後再試" }, 502);

      const payload = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = payload.choices?.[0]?.message?.content ?? "";
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) return json({ error: "AI 沒有回傳內容，請再試一次" }, 502);

      const data = JSON.parse(match[0]) as {
        oneLiner?: unknown;
        bio?: unknown;
        topics?: unknown;
      };
      return json({
        oneLiner: typeof data.oneLiner === "string" ? data.oneLiner : "",
        bio: typeof data.bio === "string" ? data.bio : "",
        topics: Array.isArray(data.topics)
          ? data.topics.filter((t): t is string => typeof t === "string")
          : [],
      });
    } finally {
      clearTimeout(timerId);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "產生失敗，請稍後再試" }, 500);
  }
});
