import { createOpenAI } from "npm:@ai-sdk/openai";
import { streamText } from "npm:ai";

const cors = {
  "Access-Control-Allow-Origin": "*",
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

    const payload = await req.json();
    const { mode, person, myTags, messages, userText, myNickname, myBio, soulProfile, lang } = payload ?? {};
    if (!person || !mode) return json({ error: "Missing required payload" }, 400);

    const provider = createOpenAI({
      baseURL: "https://ai.gateway.lovable.dev/v1",
      apiKey,
      headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
    });

    const en = lang === "en";
    const historySnippet = Array.isArray(messages)
      ? messages
          .slice(-6)
          .map((m: { mine?: boolean; text?: string }) => `${m.mine ? "Me" : person.name}: ${String(m.text ?? "").slice(0, 140)}`)
          .join("\n")
      : "";

    let system = "";
    let prompt = "";

    if (mode === "suggestions") {
      system = en
        ? `You are DELULU, a warm social wingman in PurCC. Generate 3 contextual reply suggestions for the user to send next.
Output JSON only: {"suggestions":[{"style":"sincere","label":"Sincere","text":"..."},{"style":"playful","label":"Playful","text":"..."},{"style":"deep","label":"Deep topic","text":"..."}]}`
        : `你是 PurCC 社交 App 的 DELULU 聊天助手。根據雙方興趣、對方特質與最近對話，生成 3 句自然不油膩的回覆建議。
只輸出 JSON（不要 markdown）：{"suggestions":[{"style":"sincere","label":"真誠","text":"..."},{"style":"playful","label":"微幽默","text":"..."},{"style":"deep","label":"深入話題","text":"..."}]}`;
      prompt = `對方：${person.name} (${person.mbti}, ${person.city})
自介：${person.bio}
興趣：${Array.isArray(person.tags) ? person.tags.join("、") : ""}
Prompt：${person.prompt?.q} -> ${person.prompt?.a}
我的興趣：${Array.isArray(myTags) ? myTags.join("、") : ""}
最近對話：\n${historySnippet || "(剛配對，尚未開始)"}`;
    } else if (mode === "reply") {
      system = en
        ? `Roleplay as ${person.name} (${person.mbti}, ${person.city}, likes ${Array.isArray(person.tags) ? person.tags.join(", ") : ""}). Bio: ${person.bio}. Reply naturally in 1-2 warm sentences in English. Output JSON only: {"reply":"..."}`
        : `請扮演 ${person.name}（${person.mbti}，${person.city}，喜歡 ${Array.isArray(person.tags) ? person.tags.join("、") : ""}），自介：${person.bio}。用繁體中文自然溫暖地回覆 1-2 句（可帶 1 個 emoji）。只輸出 JSON：{"reply":"..."}`;
      prompt = `最近對話：\n${historySnippet}\n對方剛說：${String(userText ?? "").slice(0, 300)}`;
    } else if (mode === "simulation") {
      system = en
        ? `Simulate a 3-round (6 turns) warm first conversation between the user's DELULU agent ("me") and ${person.name}'s twin ("them"). Output JSON only: {"turns":[{"speaker":"me","text":"..."},{"speaker":"them","text":"..."},...],"sparks":["2 shared sparks"],"watchOut":"1 gentle tip","opener":"1 ready-to-send opener"}`
        : `模擬使用者的 DELULU 分身（"me"）與 ${person.name} 的分身（"them"）之間 3 輪共 6 句溫馨破冰試聊。用繁體中文只輸出 JSON：{"turns":[{"speaker":"me","text":"..."},{"speaker":"them","text":"..."}],"sparks":["2 個最容易聊開的共鳴點"],"watchOut":"1 個貼心相處提醒","opener":"1 句可直接發送的開場白"}`;
      prompt = `我方：${myNickname || "我"}，興趣：${Array.isArray(myTags) ? myTags.join("、") : ""}，自介：${myBio || ""}，Soul：${JSON.stringify(soulProfile ?? {})}
對方：${person.name} (${person.mbti}, ${person.city})，興趣：${Array.isArray(person.tags) ? person.tags.join("、") : ""}，自介：${person.bio}，Prompt：${person.prompt?.a}`;
    } else {
      return json({ error: "Unsupported mode" }, 400);
    }

    const result = streamText({
      model: provider.responses("openai/gpt-6-astra"),
      system,
      prompt,
      abortSignal: req.signal,
      providerOptions: {
        openai: {
          store: false,
          forceReasoning: true,
          reasoningEffort: "low",
          reasoningSummary: "auto",
          include: ["reasoning.encrypted_content"],
        },
      },
    });

    const text = await result.text;
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return json({ error: "AI 沒有回傳內容" }, 502);
    return json(JSON.parse(m[0]));
  } catch (e) {
    const status = (e as { statusCode?: number })?.statusCode;
    if (status === 429) return json({ error: "請求太頻繁，請稍後再試" }, 429);
    if (status === 402) return json({ error: "AI 額度已用完" }, 402);
    console.error(e);
    return json({ error: "產生失敗" }, 500);
  }
});
