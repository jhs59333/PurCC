import { supabase } from "@/integrations/supabase/client";
import type { Person } from "@/lib/mock";
import type { ChatMsg } from "@/lib/store";
import type { PreferenceWeights } from "@/lib/matching";
import { EN } from "@/lib/i18n";

export type AISuggestion = {
  id: string;
  style: "sincere" | "playful" | "deep";
  labelZh: string;
  labelEn: string;
  text: string;
};

export type AgentSimulationResult = {
  turns: { speaker: "me" | "them"; text: string }[];
  sparks: string[];
  watchOut: string;
  opener: string;
  source: "edge" | "local";
};

export type SoulProfile = {
  personality: string;
  idealVibe: string;
  favoriteTopics: string;
  rhythm: string;
  expectation: string;
};

export const DEFAULT_SOUL_PROFILE: SoulProfile = {
  personality: "溫柔內斂、慢熱",
  idealVibe: "輕鬆無壓、可獨處",
  favoriteTopics: "電影、攝影、旅行",
  rhythm: "夜貓、慢步調",
  expectation: "誠實、有共鳴",
};

function txStr(s: string, lang: "zh" | "en"): string {
  return lang === "en" ? EN[s] ?? s : s;
}

export const EDGE_COOLDOWN_MS = 30_000;
export const DEFAULT_EDGE_TIMEOUT_MS = 3200;

let edgeCircuitOpenUntil = 0;
let edgeHalfOpenProbeInFlight = false;

export function resetEdgeCircuitBreaker(): void {
  edgeCircuitOpenUntil = 0;
  edgeHalfOpenProbeInFlight = false;
}

export function getEdgeCircuitState(now = Date.now()): {
  state: "closed" | "open" | "half-open";
  open: boolean;
  remainingMs: number;
} {
  if (edgeCircuitOpenUntil === 0) {
    return { state: "closed", open: false, remainingMs: 0 };
  }
  const remainingMs = Math.max(0, edgeCircuitOpenUntil - now);
  if (remainingMs > 0) {
    return { state: "open", open: true, remainingMs };
  }
  return { state: "half-open", open: false, remainingMs: 0 };
}

function tripEdgeCircuit(now = Date.now()): void {
  edgeCircuitOpenUntil = now + EDGE_COOLDOWN_MS;
}

async function invokeEdgeWithTimeout<T>(
  fnName: string,
  body: Record<string, unknown>,
  options?: {
    timeoutMs?: number;
    validate?: (data: T) => boolean;
  },
): Promise<T | null> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_EDGE_TIMEOUT_MS;
  const validate = options?.validate;
  // Never throw or stall static/offline demos when Edge Functions aren't deployed or reachable.
  if (typeof window === "undefined") return null;
  if (import.meta.env.VITE_ENABLE_EDGE_REPLY !== "true") {
    return null;
  }
  if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
    return null;
  }

  const now = Date.now();
  let isHalfOpenProbe = false;
  if (edgeCircuitOpenUntil > 0) {
    if (now < edgeCircuitOpenUntil) {
      return null;
    }
    if (edgeHalfOpenProbeInFlight) {
      return null;
    }
    isHalfOpenProbe = true;
    edgeHalfOpenProbeInFlight = true;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timerId: number | undefined;
  let timedOut = false;

  try {
    const invokePromise = supabase.functions
      .invoke<T>(fnName, {
        body,
        ...(controller ? { signal: controller.signal } : {}),
      })
      .catch(() => null);

    const timeoutPromise = new Promise<null>((resolve) => {
      timerId = window.setTimeout(() => {
        timedOut = true;
        controller?.abort();
        resolve(null);
      }, Math.max(0, timeoutMs));
    });

    const res = await Promise.race([invokePromise, timeoutPromise]);
    const isPlainObject =
      res?.data !== null &&
      typeof res?.data === "object" &&
      !Array.isArray(res?.data);
    const hasPayloadError =
      isPlainObject &&
      "error" in (res.data as Record<string, unknown>) &&
      Boolean((res.data as { error?: unknown }).error);

    if (
      timedOut ||
      !res ||
      res.error ||
      !isPlainObject ||
      hasPayloadError ||
      (validate && !validate(res.data))
    ) {
      tripEdgeCircuit();
      return null;
    }

    edgeCircuitOpenUntil = 0;
    return res.data;
  } catch {
    tripEdgeCircuit();
    return null;
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
    if (isHalfOpenProbe) {
      edgeHalfOpenProbeInFlight = false;
    }
  }
}

type TopicMatch = {
  zh: string[];
  en: string[];
};

const KEYWORD_TOPICS: { pattern: RegExp; reply: TopicMatch; sug: TopicMatch }[] = [
  {
    pattern: /咖啡|coffee|cafe|拿鐵|手沖/i,
    reply: {
      zh: [
        "我也超愛手沖！最近很喜歡淺焙帶點果香的豆子 ☕️ 你平常都點什麼？",
        "說到咖啡廳，我有幾間安靜又有好喝美式的口袋名單，改天可以一起去！",
      ],
      en: [
        "I love pour-over too! Lately I'm into light-roast fruity beans ☕️ What's your go-to order?",
        "Speaking of cafés, I have a few quiet favorite spots — maybe we can check one out sometime!",
      ],
    },
    sug: {
      zh: [
        "你平常喝拿鐵還是黑咖啡比較多？☕️",
        "有沒有私藏那種可以安靜待一下午的咖啡廳？",
      ],
      en: [
        "Are you more of a latte or black coffee person? ☕️",
        "Do you have a hidden gem café you love spending an afternoon in?",
      ],
    },
  },
  {
    pattern: /攝影|相機|拍照|photo|camera/i,
    reply: {
      zh: [
        "我喜歡捕捉街邊的光影跟陰天氛圍 📷 你平常偏愛底片還是數位？",
        "太棒了！有同好可以一起去散步街拍感覺超放鬆～",
      ],
      en: [
        "I love capturing street light and rainy-day moods 📷 Do you shoot film or digital?",
        "Awesome! Going on a chill photo walk with someone who gets it sounds so fun~",
      ],
    },
    sug: {
      zh: [
        "你最近最常拍的題材是什麼？街拍還是風景？📷",
        "改天一起帶著相機去城市散步好像很不錯！",
      ],
      en: [
        "What do you shoot most lately — street or landscapes? 📷",
        "A relaxed camera walk around the city sometime sounds really fun!",
      ],
    },
  },
  {
    pattern: /爬山|登山|旅行|旅遊|環島|hike|travel|trip/i,
    reply: {
      zh: [
        "大自然真的很療癒！我上次去走步道看到雲海，整週心情都超好 🌿",
        "旅行時我最喜歡沒有趕行程、隨意找巷子裡的小店坐下來。",
      ],
      en: [
        "Nature is so healing! Last time I caught a sea of clouds on a trail and felt great all week 🌿",
        "When I travel, I love skipping tight schedules and wandering into cozy side-street spots.",
      ],
    },
    sug: {
      zh: [
        "你最難忘的一次旅行或路線是哪裡？🌿",
        "我也是慢步調派！不趕行程的散步最舒服",
      ],
      en: [
        "What's the most memorable trip or trail you've done? 🌿",
        "I'm all for slow travel too — aimless wandering is the best",
      ],
    },
  },
  {
    pattern: /電影|看劇|追劇|movie|film|netflix/i,
    reply: {
      zh: [
        "最近剛好想找片單！你偏愛療癒系還是懸疑燒腦的電影呀？🎬",
        "配爆米花或熱茶在家看一部好電影，真的是週末最幸福的事。",
      ],
      en: [
        "I'm actually looking for new watchlist picks! Do you prefer cozy films or mind-bending thrillers? 🎬",
        "A great movie at home with warm tea is honestly peak weekend comfort.",
      ],
    },
    sug: {
      zh: [
        "最近有哪部電影讓你看完後勁超強？🎬",
        "我也超愛窩著看片！你有推薦的口袋片單嗎？",
      ],
      en: [
        "Any movie lately that stayed on your mind for days? 🎬",
        "Love cozy movie nights too! Any favorites on your list?",
      ],
    },
  },
  {
    pattern: /音樂|playlist|lofi|聽歌|演唱會|music/i,
    reply: {
      zh: [
        "戴上耳機整個世界都安靜下來 🎧 你最近循環播放哪一首？",
        "感覺我們的歌單會很合拍！深夜聽獨立音樂超有氛圍。",
      ],
      en: [
        "Putting on headphones makes the whole world slow down 🎧 What track is on repeat for you?",
        "Feel like our playlists would match! Late-night indie tracks hit different.",
      ],
    },
    sug: {
      zh: [
        "交換一下最近的循環歌單吧？🎧",
        "你是聽歌看歌詞派，還是純粹聽旋律氛圍派？",
      ],
      en: [
        "Want to swap our current on-repeat playlists? 🎧",
        "Are you a lyrics listener or purely into the melody and vibe?",
      ],
    },
  },
  {
    pattern: /周末|週末|有空|約|吃飯|下午茶|weekend|free/i,
    reply: {
      zh: [
        "這週末下午應該有空！可以先約一間安靜的咖啡廳聊聊 ☕️",
        "好呀，我週末通常比較隨興，看天氣決定出門散步還是窩著看書～",
      ],
      en: [
        "I should be free this weekend afternoon! A quiet café chat sounds lovely ☕️",
        "Sounds good! My weekends are pretty spontaneous depending on the weather~",
      ],
    },
    sug: {
      zh: [
        "如果週末要放空半天，你通常會怎麼安排？",
        "那這週末先約個輕鬆的下午茶怎麼樣？🍰",
      ],
      en: [
        "If you had half a weekend just to unwind, how would you spend it?",
        "How about a low-key afternoon tea or coffee this weekend? 🍰",
      ],
    },
  },
  {
    pattern: /code|程式|工程|設計|陶藝|畫|展/i,
    reply: {
      zh: [
        "專注做自己喜歡的作品真的很有成就感！你最近在做什麼新嘗試嗎？✨",
        "哈哈好巧，我對創作類的事物也特別著迷，每次都能忘記時間。",
      ],
      en: [
        "Getting in the flow on something creative feels so rewarding! Working on anything new lately? ✨",
        "Haha same, I get totally absorbed in creative projects and lose track of time.",
      ],
    },
    sug: {
      zh: [
        "聽起來超酷！做這件事最讓你上癮的地方是什麼？✨",
        "我也對這個超有興趣，下次可以分享你的作品給我看看嗎？",
      ],
      en: [
        "That sounds super cool! What's your favorite part about it? ✨",
        "I'm really curious about that too — would love to see what you're making!",
      ],
    },
  },
];

export async function generateChatSuggestions(args: {
  person: Person;
  myTags: string[];
  messages: ChatMsg[];
  lang: "zh" | "en";
}): Promise<{ items: AISuggestion[]; source: "edge" | "local" }> {
  const { person, myTags, messages, lang } = args;
  const edge = await invokeEdgeWithTimeout<{
    suggestions?: { style?: string; label?: string; text?: string }[];
  }>(
    "generate-reply",
    {
      mode: "suggestions",
      person,
      myTags,
      messages: messages.slice(-6),
      lang,
    },
    {
      validate: (data) =>
        Array.isArray(data.suggestions) &&
        data.suggestions.length >= 3 &&
        data.suggestions
          .slice(0, 3)
          .every((s) => typeof s?.text === "string" && s.text.trim().length > 0),
    },
  );

  if (edge?.suggestions?.length) {
    const defaultStyles: AISuggestion["style"][] = ["sincere", "playful", "deep"];
    const mapped: AISuggestion[] = edge.suggestions.slice(0, 3).map((s, idx) => {
      const style: AISuggestion["style"] =
        s.style === "sincere" || s.style === "playful" || s.style === "deep"
          ? s.style
          : defaultStyles[idx];
      const labelZh = style === "playful" ? "微幽默" : style === "deep" ? "深入話題" : "真誠";
      const labelEn = style === "playful" ? "Playful" : style === "deep" ? "Deep topic" : "Sincere";
      const customLabel = typeof s.label === "string" ? s.label.trim() : "";
      return {
        id: `edge_${idx}_${Date.now()}`,
        style,
        labelZh: customLabel || labelZh,
        labelEn: customLabel || labelEn,
        text: String(s.text ?? "").trim(),
      };
    });
    if (mapped.length === 3 && mapped.every((m) => m.text.length > 0)) {
      return { items: mapped, source: "edge" };
    }
  }

  const common = person.tags.filter((t) => myTags.includes(t));
  const sharedTag = txStr(common[0] ?? person.tags[0] ?? "生活", lang);
  const pName = txStr(person.name, lang);
  const pCity = txStr(person.city, lang);
  const promptAns = txStr(person.prompt.a, lang);
  const lastIncoming = [...messages].reverse().find((m) => !m.mine)?.text ?? "";

  const matchedTopic = KEYWORD_TOPICS.find((k) => k.pattern.test(lastIncoming));

  if (lang === "en") {
    const sincere = matchedTopic
      ? matchedTopic.sug.en[0]
      : `Hey ${pName}! I noticed we're both into ${sharedTag} — what got you into it?`;
    const playful = matchedTopic
      ? matchedTopic.sug.en[1]
      : `Wait, "${promptAns}" is way too relatable 😂 Are you always this fun in ${pCity}?`;
    const deep = `Curious — for your ${person.mbti} side, what kind of small moment instantly recharges you?`;
    return {
      source: "local",
      items: [
        { id: "s_sincere", style: "sincere", labelZh: "真誠", labelEn: "Sincere", text: sincere },
        { id: "s_playful", style: "playful", labelZh: "微幽默", labelEn: "Playful", text: playful },
        { id: "s_deep", style: "deep", labelZh: "深入話題", labelEn: "Deep topic", text: deep },
      ],
    };
  }

  const sincere = matchedTopic
    ? matchedTopic.sug.zh[0]
    : `嗨 ${pName}！看到我們都喜歡${sharedTag}，你平常最常怎麼入坑這件事呀？`;
  const playful = matchedTopic
    ? matchedTopic.sug.zh[1]
    : `看到你寫「${promptAns}」忍不住笑出來 😂 ${pCity}的同好都這麼有趣嗎？`;
  const deep = `好奇問一下，身為 ${person.mbti} 的你，最近有哪個日常小瞬間讓你覺得特別被治癒？`;

  return {
    source: "local",
    items: [
      { id: "s_sincere", style: "sincere", labelZh: "真誠", labelEn: "Sincere", text: sincere },
      { id: "s_playful", style: "playful", labelZh: "微幽默", labelEn: "Playful", text: playful },
      { id: "s_deep", style: "deep", labelZh: "深入話題", labelEn: "Deep topic", text: deep },
    ],
  };
}

export async function generatePersonaReply(args: {
  person: Person;
  userText: string;
  messages: ChatMsg[];
  myTags: string[];
  lang: "zh" | "en";
}): Promise<{ reply: string; source: "edge" | "local" }> {
  const { person, userText, messages, myTags, lang } = args;
  const edge = await invokeEdgeWithTimeout<{ reply?: string }>(
    "generate-reply",
    {
      mode: "reply",
      person,
      userText,
      messages: messages.slice(-6),
      myTags,
      lang,
    },
    {
      validate: (data) => typeof data.reply === "string" && data.reply.trim().length > 0,
    },
  );
  if (edge?.reply && edge.reply.trim()) {
    return { reply: edge.reply.trim(), source: "edge" };
  }

  const recentTheirTexts = new Set(
    messages
      .filter((m) => !m.mine)
      .slice(-3)
      .map((m) => m.text),
  );

  const common = person.tags.filter((t) => myTags.includes(t));
  const tag = txStr(common[0] ?? person.tags[0] ?? "生活", lang);
  const city = txStr(person.city, lang);
  const promptA = txStr(person.prompt.a, lang);
  const bio = txStr(person.bio, lang);

  const matched = KEYWORD_TOPICS.find((k) => k.pattern.test(userText));
  const pool = lang === "en"
    ? [
        ...(matched ? matched.reply.en : []),
        `Haha I feel that! Especially since I'm ${person.mbti} — "${bio}" pretty much sums me up 💜`,
        `Tell me more! Having ${tag} in common already feels like a great start.`,
        `Honestly, hearing that made my day in ${city} a little warmer ✨`,
        `Wait, that actually reminds me of "${promptA}" — we definitely have similar energy!`,
      ]
    : [
        ...(matched ? matched.reply.zh : []),
        `哈哈這句好有共鳴！其實身為 ${person.mbti}，我平常就是「${bio}」那種節奏 💜`,
        `真的嗎！感覺我們在${tag}這塊應該會超有話聊，你平常都什麼時候玩這個？`,
        `聽你這樣說突然覺得今天在${city}特別溫暖 ✨`,
        `這跟我最近「${promptA}」完全同一個頻率耶，好巧！`,
      ];

  const candidate = pool.find((r) => !recentTheirTexts.has(r)) ?? pool[0];
  return { reply: candidate, source: "local" };
}

export async function generateAgentSimulation(args: {
  person: Person;
  myNickname: string;
  myTags: string[];
  myBio: string;
  soulProfile: SoulProfile;
  lang: "zh" | "en";
}): Promise<AgentSimulationResult> {
  const { person, myNickname, myTags, myBio, soulProfile, lang } = args;
  const sanitizeSimTurns = (
    rawTurns: unknown,
  ): { speaker: "me" | "them"; text: string }[] => {
    if (!Array.isArray(rawTurns)) return [];
    return rawTurns
      .slice(0, 6)
      .map((turn, idx) => {
        if (!turn || typeof turn !== "object") return null;
        const rec = turn as { speaker?: unknown; text?: unknown };
        const text = typeof rec.text === "string" ? rec.text.trim() : "";
        if (!text) return null;
        const speaker: "me" | "them" =
          rec.speaker === "me" || rec.speaker === "them"
            ? rec.speaker
            : idx % 2 === 0 ? "me" : "them";
        return { speaker, text };
      })
      .filter((t): t is { speaker: "me" | "them"; text: string } => t !== null);
  };

  const edge = await invokeEdgeWithTimeout<Omit<AgentSimulationResult, "source">>(
    "generate-reply",
    {
      mode: "simulation",
      person,
      myNickname,
      myTags,
      myBio,
      soulProfile,
      lang,
    },
    {
      validate: (data) =>
        sanitizeSimTurns(data.turns).length >= 2 &&
        typeof data.opener === "string" &&
        data.opener.trim().length > 0,
    },
  );

  if (edge) {
    const validTurns = sanitizeSimTurns(edge.turns);
    const cleanOpener = typeof edge.opener === "string" ? edge.opener.trim() : "";
    if (validTurns.length >= 2 && cleanOpener) {
      const cleanSparks = Array.isArray(edge.sparks)
        ? Array.from(
            new Set(
              edge.sparks
                .filter((s): s is string => typeof s === "string")
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ).slice(0, 2)
        : [];
      return {
        turns: validTurns,
        sparks: cleanSparks,
        watchOut: typeof edge.watchOut === "string" ? edge.watchOut.trim() : "",
        opener: cleanOpener,
        source: "edge",
      };
    }
  }

  const pName = txStr(person.name, lang);
  const pCity = txStr(person.city, lang);
  const pBio = txStr(person.bio, lang);
  const pPromptA = txStr(person.prompt.a, lang);
  const common = person.tags.filter((t) => myTags.includes(t));
  const shared = txStr(common[0] ?? person.tags[0] ?? "生活", lang);
  const second = txStr(common[1] ?? person.tags[1] ?? person.tags[0] ?? "日常", lang);
  const meName = myNickname || (lang === "en" ? "Me" : "我");

  if (lang === "en") {
    const opener = `Hey ${pName}! My DELULU told me we both love ${shared} — and "${pPromptA}" honestly made me smile 💜`;
    return {
      source: "local",
      turns: [
        { speaker: "me", text: `Hi ${pName}'s twin! ${meName} and you both love ${shared}. How's ${pCity} treating you?` },
        { speaker: "them", text: `Hey! ${pCity} is cozy today. "${pBio}" is basically my whole vibe right now.` },
        { speaker: "me", text: `Love that! Plus you're ${person.mbti} — ${meName} prefers "${soulProfile.idealVibe}" too.` },
        { speaker: "them", text: `Zero-pressure chats are the best. Also we both like ${second}!` },
        { speaker: "me", text: `Do you think "${pPromptA}" would be a fun first topic?` },
        { speaker: "them", text: `100%! Send a playful note about it and ${pName} will reply right away ✨` },
      ],
      sparks: [
        `Shared enthusiasm for ${shared} & ${second} makes icebreaking effortless`,
        `Aligned slow-paced vibe (${person.mbti} × ${soulProfile.rhythm})`,
      ],
      watchOut: `Start light and curious rather than rapid-fire questions; let ${pName} warm up naturally.`,
      opener,
    };
  }

  const opener = `嗨 ${pName}！看到我們都喜歡${shared}，而且「${pPromptA}」也太真實了吧 💜`;
  return {
    source: "local",
    turns: [
      { speaker: "me", text: `哈囉 ${pName} 的分身！我們家 ${meName} 跟你們都超喜歡「${shared}」，${pCity}最近天氣還好嗎？` },
      { speaker: "them", text: `嗨嗨～${pCity}這幾天很適合散步！我平時就是「${pBio}」這種步調。` },
      { speaker: "me", text: `太搭了吧！而且你是 ${person.mbti}，我們家也偏好「${soulProfile.idealVibe}」的相處感。` },
      { speaker: "them", text: `對！最怕太有壓力的聊天了～我們另外還有共同點「${second}」可以聊！` },
      { speaker: "me", text: `如果用你檔案裡的「${pPromptA}」當開場白，本人會想回嗎？` },
      { speaker: "them", text: `一定會回！語氣真誠帶一點幽默，${pName} 秒回率超高 ✨` },
    ],
    sparks: [
      `你們都喜歡「${shared}」與「${second}」，話題自然接得上`,
      `${person.mbti} 的頻率與你的「${soulProfile.idealVibe}」節奏高度互補`,
    ],
    watchOut: `建議前幾句保持輕鬆、分享一個小細節，不用一次問太多問題，給 ${pName} 舒適的互動空間。`,
    opener,
  };
}

export function refreshSoulProfile(args: {
  tags: string[];
  bio: string;
  weights: PreferenceWeights;
  lang: "zh" | "en";
}): SoulProfile {
  const { tags, bio, weights, lang } = args;
  const topLearnedTags = Object.entries(weights.tagAffinity)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k]) => txStr(k, lang));

  const topicList = (topLearnedTags.length ? topLearnedTags : tags.slice(0, 3).map((t) => txStr(t, lang)));
  const topMbti = Object.entries(weights.mbtiAffinity)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])[0]?.[0];

  if (lang === "en") {
    return {
      personality: bio.includes("設計") || bio.toLowerCase().includes("design")
        ? "Observant, warm & quietly creative"
        : "Gentle, genuine & slowly radiant",
      idealVibe: "Unforced comfort, thoughtful banter & quiet company",
      favoriteTopics: topicList.length ? topicList.join(", ") : "Coffee, Films, Travel",
      rhythm: tags.includes("健身") || tags.includes("登山") ? "Active weekends, cozy nights" : "Night owl, slow-paced",
      expectation: topMbti
        ? `Honest connection (drawn to ${topMbti} energy)`
        : "Sincerity, shared laughter & mutual curiosity",
    };
  }

  return {
    personality: bio.includes("設計") ? "細膩觀察、慢熱但真誠" : "溫柔真誠、重感覺與細節",
    idealVibe: "輕鬆無壓、聊得開也能安靜陪伴",
    favoriteTopics: topicList.length ? topicList.join("、") : "咖啡、電影、旅行",
    rhythm: tags.includes("健身") || tags.includes("登山") ? "動靜皆宜、週末愛出門" : "夜貓、慢步調",
    expectation: topMbti ? `誠實有共鳴（偏好 ${topMbti} 頻率）` : "誠實、有共鳴、能分享生活小事",
  };
}
