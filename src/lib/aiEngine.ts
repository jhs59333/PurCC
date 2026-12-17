import { supabase } from "@/integrations/supabase/client";
import type { Person } from "@/lib/mock";
import type { ChatMsg } from "@/lib/store";
import type { PreferenceWeights } from "@/lib/matching";
import { countConversationRounds, hashPersonId } from "@/lib/matching";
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
export const SIMULATION_EDGE_TIMEOUT_MS = 5000;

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

export const EXPIRING_THRESHOLD_MS = 4 * 3600 * 1000;
export const STALLED_SILENCE_MS = 6 * 3600 * 1000;

export type ChatCoachStage =
  | "icebreaker"
  | "expiring_soon"
  | "stalled_silence"
  | "active_flow";

export type TopicCapsule = {
  id: string;
  tagZh: string;
  tagEn: string;
  text: string;
};

export function isDryReplyMessage(text: string): boolean {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return true;
  if (/[?？]/.test(trimmed)) return false;
  if (
    /^(?:嗯+|恩+|喔+|哦+|好|好的|好哦|哈哈+|呵呵+|ok|okay|k|lol|hmm+|nice|cool|yeah|yep|sure|❤️|💜|👍|😂|😊|🙏|\s)+$/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return [...trimmed].length <= 3;
}

export function detectChatCoachStage(args: {
  messages: ChatMsg[];
  match?: { expiresAt: number; matchedAt?: number } | null;
  now?: number;
}): ChatCoachStage {
  const now = args.now ?? Date.now();
  if (args.match && args.match.expiresAt - now < EXPIRING_THRESHOLD_MS) {
    return "expiring_soon";
  }
  if (!args.messages.some((m) => m.mine)) {
    return "icebreaker";
  }
  const lastMsg = args.messages[args.messages.length - 1];
  if (
    lastMsg &&
    (now - lastMsg.createdAt > STALLED_SILENCE_MS ||
      (!lastMsg.mine && isDryReplyMessage(lastMsg.text)))
  ) {
    return "stalled_silence";
  }
  return "active_flow";
}

export function getChatStageMeta(stage: ChatCoachStage): {
  labelZh: string;
  labelEn: string;
  hintZh: string;
  hintEn: string;
} {
  switch (stage) {
    case "icebreaker":
      return {
        labelZh: "0 句破冰",
        labelEn: "Icebreaker",
        hintZh: "用共同細節輕鬆開場，降低對方回覆門檻",
        hintEn: "Open lightly with a shared detail for an easy reply",
      };
    case "expiring_soon":
      return {
        labelZh: "倒數 <4h 救援",
        labelEn: "<4h Rescue",
        hintZh: "零壓力換個切入點，送出下方話題膠囊免費續命 +12h",
        hintEn: "Pivot gently — send a topic capsule below for a free +12h boost",
      };
    case "stalled_silence":
      return {
        labelZh: "破除沉默",
        labelEn: "Revive Chat",
        hintZh: "對話稍微停頓了，改用低壓二選一重新接起節奏",
        hintEn: "Chat slowed down — restart gently with a fun either/or hook",
      };
    case "active_flow":
    default:
      return {
        labelZh: "熱絡對話",
        labelEn: "In Flow",
        hintZh: "節奏很棒！順著剛剛的話題再延伸一個小問題",
        hintEn: "Great momentum — follow up with one curious detail",
      };
  }
}

export function generateTopicCapsules(args: {
  person: Person;
  myTags: string[];
  soulProfile: SoulProfile;
  lang: "zh" | "en";
}): TopicCapsule[] {
  const { person, myTags, soulProfile, lang } = args;
  const rawTopics = (soulProfile?.favoriteTopics || DEFAULT_SOUL_PROFILE.favoriteTopics).trim();
  const firstTopicRaw =
    rawTopics
      .split(/[、,，/]+/)
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? "旅行";
  const firstSoulTopic = txStr(firstTopicRaw, lang);
  const soulVibe = txStr(
    (soulProfile?.idealVibe || DEFAULT_SOUL_PROFILE.idealVibe).trim(),
    lang,
  );
  const soulRhythm = txStr(
    (soulProfile?.rhythm || DEFAULT_SOUL_PROFILE.rhythm).trim(),
    lang,
  );
  const common = (person.tags ?? []).filter((t) => myTags.includes(t));
  const sharedTag = txStr(common[0] ?? person.tags?.[0] ?? "生活", lang);
  const pCity = txStr(person.city || "台北", lang);
  const pPromptA = txStr(person.prompt?.a || "慢步調日常", lang);

  if (lang === "en") {
    return [
      {
        id: "cap_soul_topic",
        tagZh: "Soul 話題",
        tagEn: "Soul Pivot",
        text: `Low-pressure reset ✨ I've been recharging with ${firstSoulTopic} lately — if you had a free afternoon in ${pCity}, cozy ${sharedTag} spot or aimless walk?`,
      },
      {
        id: "cap_vibe_rhythm",
        tagZh: "相處節奏",
        tagEn: "Vibe Check",
        text: `My ideal pace is "${soulVibe}" (${soulRhythm}) 🌙 No rush at all — besides "${pPromptA}", what small moment made you smile this week?`,
      },
    ];
  }

  return [
    {
      id: "cap_soul_topic",
      tagZh: "Soul 話題",
      tagEn: "Soul Pivot",
      text: `零壓力小插播 ✨ 我最近靠「${firstSoulTopic}」充電～如果在${pCity}突然空出一下午，你會選窩著聊${sharedTag}還是隨興散步？`,
    },
    {
      id: "cap_vibe_rhythm",
      tagZh: "相處節奏",
      tagEn: "Vibe Check",
      text: `我理想的相處感是「${soulVibe}」（${soulRhythm}）🌙 不急著接話，除了「${pPromptA}」，這週還有什麼日常小事讓你很開心？`,
    },
  ];
}

export async function generateChatSuggestions(args: {
  person: Person;
  myTags: string[];
  messages: ChatMsg[];
  lang: "zh" | "en";
  stage?: ChatCoachStage;
  soulProfile?: SoulProfile;
  match?: { expiresAt: number; matchedAt?: number } | null;
  now?: number;
}): Promise<{ items: AISuggestion[]; source: "edge" | "local"; stage: ChatCoachStage }> {
  const { person, myTags, messages, lang } = args;
  const stage =
    args.stage ??
    detectChatCoachStage({ messages, match: args.match, now: args.now });
  const soulProfile = args.soulProfile ?? DEFAULT_SOUL_PROFILE;

  const edge = await invokeEdgeWithTimeout<{
    suggestions?: { style?: string; label?: string; text?: string }[];
  }>(
    "generate-reply",
    {
      mode: "suggestions",
      person,
      myTags,
      messages: messages.slice(-6),
      stage,
      soulProfile,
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
      return { items: mapped, source: "edge", stage };
    }
  }

  const common = person.tags.filter((t) => myTags.includes(t));
  const sharedTag = txStr(common[0] ?? person.tags[0] ?? "生活", lang);
  const pName = txStr(person.name, lang);
  const pCity = txStr(person.city, lang);
  const promptAns = txStr(person.prompt.a, lang);
  const soulTopics = txStr(
    (soulProfile.favoriteTopics || DEFAULT_SOUL_PROFILE.favoriteTopics).split(/[、,，/]+/)[0]?.trim() || "生活",
    lang,
  );
  const soulRhythm = txStr(soulProfile.rhythm || DEFAULT_SOUL_PROFILE.rhythm, lang);
  const lastIncoming = [...messages].reverse().find((m) => !m.mine)?.text ?? "";

  const matchedTopic = KEYWORD_TOPICS.find((k) => k.pattern.test(lastIncoming));

  if (lang === "en") {
    let sincere: string;
    let playful: string;
    let deep: string;

    if (stage === "icebreaker") {
      sincere = `Hey ${pName}! I noticed we're both into ${sharedTag} — what got you started on it?`;
      playful = `Wait, "${promptAns}" is way too relatable 😂 Is that the ${pCity} ${person.mbti} lifestyle?`;
      deep = `Quick curiosity for a ${person.mbti}: what kind of ${soulTopics} moment instantly recharges you?`;
    } else if (stage === "stalled_silence") {
      sincere = `Zero pressure to reply fast — randomly thought of ${sharedTag}, have you tried anything new with it lately?`;
      playful = `Plot twist either/or for ${pCity}: sudden rainy afternoon → cozy ${soulTopics} or late-night café? ☔️`;
      deep = `Since my pace is "${soulRhythm}", I'm curious — what's one small thing that always helps you unwind?`;
    } else if (stage === "expiring_soon") {
      sincere = `Before our timer runs down ✨ We both enjoy ${sharedTag} — swap one quick recommendation from ${pCity}?`;
      playful = `Last-minute friendly ping! No pressure at all, just still curious about "${promptAns}" 😄`;
      deep = `If we save our chat for another 12h ⏳ would you rather trade ${soulTopics} picks or playlist favorites?`;
    } else {
      sincere = matchedTopic
        ? matchedTopic.sug.en[0]
        : `I love that! Since we both like ${sharedTag}, what's your favorite way to spend a slow day?`;
      playful = matchedTopic
        ? matchedTopic.sug.en[1]
        : `Honestly "${promptAns}" feels like peak ${pCity} energy 😂 What's next on your list?`;
      deep = `Curious — for your ${person.mbti} side, what small detail in ${soulTopics} makes you lose track of time?`;
    }

    return {
      source: "local",
      stage,
      items: [
        { id: `s_sincere_${stage}`, style: "sincere", labelZh: "真誠", labelEn: "Sincere", text: sincere },
        { id: `s_playful_${stage}`, style: "playful", labelZh: "微幽默", labelEn: "Playful", text: playful },
        { id: `s_deep_${stage}`, style: "deep", labelZh: "深入話題", labelEn: "Deep topic", text: deep },
      ],
    };
  }

  let sincere: string;
  let playful: string;
  let deep: string;

  if (stage === "icebreaker") {
    sincere = `嗨 ${pName}！看到我們都喜歡${sharedTag}，你平常最常怎麼入坑這件事呀？`;
    playful = `看到你寫「${promptAns}」忍不住笑出來 😂 ${pCity}的 ${person.mbti} 都這麼有梗嗎？`;
    deep = `好奇問一下，身為 ${person.mbti} 的你，最近有哪個日常小瞬間讓你覺得特別被治癒？`;
  } else if (stage === "stalled_silence") {
    sincere = `不急著回沒關係～突然想到我們都對${sharedTag}有興趣，你最近有發現什麼新玩法嗎？`;
    playful = `輕鬆二選一救援題：如果${pCity}週末突然下雨，你選窩著看「${soulTopics}」還是衝去咖啡廳？☔️`;
    deep = `像我平常是「${soulRhythm}」派，很好奇忙碌一天後，你最喜歡怎麼讓自己重新開機？`;
  } else if (stage === "expiring_soon") {
    sincere = `倒數前輕鬆敲一下 ✨ 難得都喜歡${sharedTag}，先互相交換一個${pCity}口袋清單如何？`;
    playful = `趕在倒數結束前小問一下 😄 我其實對你的「${promptAns}」後續超好奇的！`;
    deep = `如果先偷偷幫我們多留一點時間 ⏳ 你比較想交換「${soulTopics}」故事還是深夜歌單？`;
  } else {
    sincere = matchedTopic
      ? matchedTopic.sug.zh[0]
      : `我也覺得！對了，說到${sharedTag}，你平常最享受哪一個小細節呀？`;
    playful = matchedTopic
      ? matchedTopic.sug.zh[1]
      : `哈哈真的假的 😂 那你平日在${pCity}的放鬆固定行程是什麼？`;
    deep = `好奇問一下，以你 ${person.mbti} 的視角，在「${soulTopics}」裡什麼瞬間最能打動你？`;
  }

  return {
    source: "local",
    stage,
    items: [
      { id: `s_sincere_${stage}`, style: "sincere", labelZh: "真誠", labelEn: "Sincere", text: sincere },
      { id: `s_playful_${stage}`, style: "playful", labelZh: "微幽默", labelEn: "Playful", text: playful },
      { id: `s_deep_${stage}`, style: "deep", labelZh: "深入話題", labelEn: "Deep topic", text: deep },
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
      timeoutMs: SIMULATION_EDGE_TIMEOUT_MS,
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

export type IcebreakerContext = "match_modal" | "zero_msg" | "blind_1" | "blind_3";
export type IcebreakerChoice = "A" | "B";

export type IcebreakerCardPayload = {
  version: 1;
  cardId: string;
  context: IcebreakerContext;
  question: string;
  optionA: string;
  optionB: string;
  myChoice?: IcebreakerChoice;
  partnerChoice?: IcebreakerChoice;
  choicesByUser?: Record<string, IcebreakerChoice>;
  revealed: boolean;
  aiCommentary?: string;
  source: "edge" | "local";
  createdAt: number;
};

export type BlindMatchSummary = {
  headline: string;
  highlights: string[];
  nextStep: string;
  compatibilityTag: string;
  source: "edge" | "local";
};

function firstTopic(raw: string | undefined, fallback: string, lang: "zh" | "en"): string {
  const cleaned = String(raw ?? "")
    .split(/[、,，/]+/)
    .map((s) => s.trim())
    .filter(Boolean)[0];
  return txStr(cleaned || fallback, lang);
}

export async function generateSyncIcebreakerCard(args: {
  person: Person;
  myTags: string[];
  mySoulProfile: SoulProfile;
  partnerSoulProfile?: Partial<SoulProfile> | null;
  latestPostText?: string;
  context: IcebreakerContext;
  lang: "zh" | "en";
}): Promise<IcebreakerCardPayload> {
  const { person, myTags, mySoulProfile, partnerSoulProfile, latestPostText, context, lang } = args;
  const now = Date.now();
  const cardId = `ice_${context}_${person.id}_${now.toString(36)}`;

  const edge = await invokeEdgeWithTimeout<{
    question?: string;
    optionA?: string;
    optionB?: string;
  }>(
    "generate-reply",
    {
      mode: "icebreaker",
      person,
      myTags,
      soulProfile: mySoulProfile,
      partnerSoulProfile: partnerSoulProfile ?? undefined,
      latestPostText,
      cardContext: context,
      lang,
    },
    {
      validate: (data) =>
        typeof data.question === "string" &&
        data.question.trim().length > 0 &&
        typeof data.optionA === "string" &&
        data.optionA.trim().length > 0 &&
        typeof data.optionB === "string" &&
        data.optionB.trim().length > 0,
    },
  );

  if (edge?.question && edge.optionA && edge.optionB) {
    return {
      version: 1,
      cardId,
      context,
      question: edge.question.trim(),
      optionA: edge.optionA.trim(),
      optionB: edge.optionB.trim(),
      revealed: false,
      source: "edge",
      createdAt: now,
    };
  }

  const common = (person.tags ?? []).filter((t) => myTags.includes(t));
  const sharedTag = txStr(common[0] ?? person.tags?.[0] ?? "生活", lang);
  const myTopic = firstTopic(mySoulProfile?.favoriteTopics, "咖啡", lang);
  const partnerTopic = firstTopic(partnerSoulProfile?.favoriteTopics, person.tags?.[1] ?? sharedTag, lang);
  const myVibe = txStr((mySoulProfile?.idealVibe || DEFAULT_SOUL_PROFILE.idealVibe).trim(), lang);
  const myRhythm = txStr((mySoulProfile?.rhythm || DEFAULT_SOUL_PROFILE.rhythm).trim(), lang);
  const pCity = txStr(person.city || "台北", lang);
  const pPromptA = txStr(person.prompt?.a || "慢步調日常", lang);
  const cleanPost = String(latestPostText ?? "").trim().slice(0, 18);

  if (lang === "en") {
    if (context === "match_modal") {
      return {
        version: 1,
        cardId,
        context,
        question: `Instant vibe check in ${pCity}: what kicks off your favorite ${sharedTag} moment?`,
        optionA: `${myTopic} & slow deep talk`,
        optionB: `Spontaneous walk around ${pCity}`,
        revealed: false,
        source: "local",
        createdAt: now,
      };
    }
    if (context === "blind_1") {
      return {
        version: 1,
        cardId,
        context,
        question: cleanPost
          ? `Blind Card #1 (inspired by "${cleanPost}…"): weekend recharge pick?`
          : `Blind Card #1: what matches your ideal weekend pace best?`,
        optionA: `Cozy "${myVibe}" & ${myTopic}`,
        optionB: `Playful ${sharedTag} adventure`,
        revealed: false,
        source: "local",
        createdAt: now,
      };
    }
    if (context === "blind_3") {
      return {
        version: 1,
        cardId,
        context,
        question: `Blind Card #3 before reveal: which connection style feels warmer to you?`,
        optionA: `Honest late-night check-in (${myRhythm})`,
        optionB: `Trading small "${pPromptA}" stories`,
        revealed: false,
        source: "local",
        createdAt: now,
      };
    }
    return {
      version: 1,
      cardId,
      context: "zero_msg",
      question: cleanPost
        ? `Icebreaker from recent moment "${cleanPost}…": how should we break the ice?`
        : `First-hello vibe check between ${myTopic} & ${partnerTopic}:`,
      optionA: `Share one ${sharedTag} hidden gem`,
      optionB: `React to "${pPromptA}" together`,
      revealed: false,
      source: "local",
      createdAt: now,
    };
  }

  if (context === "match_modal") {
    return {
      version: 1,
      cardId,
      context,
      question: `剛配對同頻測試：如果今天在${pCity}遇見，你想怎麼開啟「${sharedTag}」話題？`,
      optionA: `邊聊「${myTopic}」邊慢熱深聊 ☕️`,
      optionB: `先分享各自在${pCity}的小故事 ✨`,
      revealed: false,
      source: "local",
      createdAt: now,
    };
  }

  if (context === "blind_1") {
    return {
      version: 1,
      cardId,
      context,
      question: cleanPost
        ? `盲盒第 1 關（靈感來自動態「${cleanPost}…」）：週末更想選哪一種充電？`
        : `盲盒第 1 關（不看臉先同頻）：哪種週末節奏更像你？`,
      optionA: `偏愛「${myVibe}」配「${myTopic}」🌙`,
      optionB: `輕鬆約個「${sharedTag}」小探索 🌿`,
      revealed: false,
      source: "local",
      createdAt: now,
    };
  }

  if (context === "blind_3") {
    return {
      version: 1,
      cardId,
      context,
      question: `盲盒第 3 關（快解鎖樣貌囉）：你更期待我們接下來的對話氛圍是？`,
      optionA: `深夜節奏「${myRhythm}」聊生活細節 🎧`,
      optionB: `從「${pPromptA}」延伸幽默互虧 😂`,
      revealed: false,
      source: "local",
      createdAt: now,
    };
  }

  return {
    version: 1,
    cardId,
    context: "zero_msg",
    question: cleanPost
      ? `破冰二選一（參考動態「${cleanPost}…」）：第一句想先聊什麼？`
      : `零壓力破冰題：對「${sharedTag}」跟「${partnerTopic}」，你偏向哪一邊？`,
    optionA: `交換彼此最愛的「${sharedTag}」口袋清單`,
    optionB: `聊聊你寫的「${pPromptA}」背後故事`,
    revealed: false,
    source: "local",
    createdAt: now,
  };
}

export function simulatePartnerIcebreakerPick(
  person: Pick<Person, "id" | "mbti">,
  cardId: string,
): IcebreakerChoice {
  return (hashPersonId(`${person.id}:${cardId}`) & 1) === 0 ? "A" : "B";
}

export function buildIcebreakerCommentary(args: {
  person: Person;
  card: Pick<IcebreakerCardPayload, "question" | "optionA" | "optionB">;
  myChoice: IcebreakerChoice;
  partnerChoice: IcebreakerChoice;
  lang: "zh" | "en";
}): string {
  const { person, card, myChoice, partnerChoice, lang } = args;
  const pName = txStr(person.name || "Friend", lang);
  const same = myChoice === partnerChoice;
  const pickedText = (myChoice === "A" ? card.optionA : card.optionB).slice(0, 22);

  if (lang === "en") {
    return same
      ? `DELULU: Instant sync! Both you and ${pName} picked "${pickedText}" — ask why first!`
      : `DELULU: Playful contrast! Compare your pick "${pickedText}" with ${pName}'s view to spark a laugh.`;
  }

  return same
    ? `DELULU 點評：默契同頻！你和${pName}都選了「${pickedText}」，剛好順勢問問對方的細節 💜`
    : `DELULU 點評：反差火花！你選了「${pickedText}」而${pName}選了另一邊，正好互相交換想法 ✨`;
}

export async function generateBlindRevealSummary(args: {
  person: Person;
  myTags: string[];
  messages: ChatMsg[];
  soulProfile: SoulProfile;
  cardHistory: IcebreakerCardPayload[];
  lang: "zh" | "en";
}): Promise<BlindMatchSummary> {
  const { person, myTags, messages, soulProfile, cardHistory, lang } = args;

  const edge = await invokeEdgeWithTimeout<Omit<BlindMatchSummary, "source">>(
    "generate-reply",
    {
      mode: "blind_summary",
      person,
      myTags,
      soulProfile,
      messages: messages.slice(-6),
      cardHistory: cardHistory.map((c) => ({
        question: c.question,
        matched:
          c.myChoice && c.partnerChoice ? c.myChoice === c.partnerChoice : undefined,
      })),
      lang,
    },
    {
      validate: (data) =>
        typeof data.headline === "string" &&
        data.headline.trim().length > 0 &&
        Array.isArray(data.highlights) &&
        data.highlights.some((h) => typeof h === "string" && h.trim().length > 0) &&
        typeof data.nextStep === "string" &&
        data.nextStep.trim().length > 0 &&
        typeof data.compatibilityTag === "string" &&
        data.compatibilityTag.trim().length > 0,
    },
  );

  if (edge) {
    const cleanHighlights = edge.highlights
      .filter((h): h is string => typeof h === "string")
      .map((h) => h.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (cleanHighlights.length > 0) {
      return {
        headline: edge.headline.trim(),
        highlights: cleanHighlights,
        nextStep: edge.nextStep.trim(),
        compatibilityTag: edge.compatibilityTag.trim(),
        source: "edge",
      };
    }
  }

  const common = (person.tags ?? []).filter((t) => myTags.includes(t));
  const sharedTag = txStr(common[0] ?? person.tags?.[0] ?? "生活", lang);
  const pName = txStr(person.name || "Friend", lang);
  const pCity = txStr(person.city || "台北", lang);
  const rounds = countConversationRounds(messages);
  const syncedCards = cardHistory.filter(
    (c) => c.revealed && c.myChoice && c.partnerChoice && c.myChoice === c.partnerChoice,
  ).length;
  const totalCards = cardHistory.filter((c) => c.revealed).length;
  const myVibe = txStr((soulProfile?.idealVibe || DEFAULT_SOUL_PROFILE.idealVibe).trim(), lang);

  if (lang === "en") {
    return {
      source: "local",
      compatibilityTag: syncedCards > 0 ? "Same-Wave Duo ✨" : "Spark & Contrast ⚡",
      headline: `Unlocked ${pName} after ${Math.max(1, rounds)} genuine turns in ${pCity}!`,
      highlights: [
        totalCards > 0
          ? `Icebreaker Cards: ${syncedCards}/${totalCards} synced picks before reveal`
          : `Shared curiosity around ${sharedTag}`,
        `Vibe check aligns with "${myVibe}" (${person.mbti})`,
      ],
      nextStep: `Now that I see your face ✨ want to plan a chill ${sharedTag} hangout in ${pCity}?`,
    };
  }

  return {
    source: "local",
    compatibilityTag: syncedCards > 0 ? "同頻靈魂拍檔 ✨" : "互補反差火花 ⚡",
    headline: `經歷 ${Math.max(1, rounds)} 輪零外貌濾鏡的對話，終於揭曉 ${pName}（${pCity}）！`,
    highlights: [
      totalCards > 0
        ? `同步破冰卡紀錄：解鎖前完成 ${totalCards} 題（同頻命中 ${syncedCards} 題）`
        : `共同焦點：對「${sharedTag}」很有共鳴`,
      `頻率筆記：${person.mbti} × 你偏好的「${myVibe}」相當合拍`,
    ],
    nextStep: `終於看到本人啦 ✨ 剛聊到我們都喜歡${sharedTag}，在${pCity}有推薦的秘密基地嗎？`,
  };
}

export function getActiveIcebreakerContext(args: {
  match?: { isBlind?: boolean; blindMessagesCount?: number } | null;
  messages: ChatMsg[];
}): IcebreakerContext | null {
  const { match, messages } = args;
  const used = new Set<IcebreakerContext>(
    messages
      .filter((m) => m.cardPayload?.revealed)
      .map((m) => m.cardPayload!.context),
  );

  if (match?.isBlind) {
    const blindCount = match.blindMessagesCount ?? 0;
    if (blindCount === 0 && !used.has("blind_1")) return "blind_1";
    if (blindCount === 2 && !used.has("blind_3")) return "blind_3";
    return null;
  }

  if (!messages.some((m) => m.mine) && !used.has("zero_msg") && !used.has("match_modal")) {
    return "zero_msg";
  }
  return null;
}

export type ProfileIntroResult = {
  oneLiner: string;
  bio: string;
  topics: string[];
  source: "edge" | "local";
};

function buildLocalProfileIntro(args: {
  nickname: string;
  tags: string[];
  toneIdx: number;
  activities: string;
  lookingFor: string;
  about: string;
  lang: "zh" | "en";
  variant: number;
}): ProfileIntroResult {
  const { nickname, tags, toneIdx, activities, lookingFor, about, lang, variant } = args;
  const name = nickname.trim() || (lang === "en" ? "PurCCer" : "我");
  const primary = tags[0] ?? (lang === "en" ? "Coffee" : "咖啡控");
  const secondary = tags[1] ?? (lang === "en" ? "Travel" : "散步");
  const third = tags[2] ?? (lang === "en" ? "Music" : "音樂");
  const actText = activities.trim();
  const lookText = lookingFor.trim();
  const aboutText = about.trim();

  if (lang === "en") {
    const openers = [
      `${name} · Chasing warm moments over ${primary} & ${secondary}`,
      `${name} · Powered by ${primary}, good playlists & spontaneous laughs`,
      `${name} · Collecting quiet magic in ${primary} and ${secondary}`,
      `${name} · Always down for ${primary}, ${third} & sunny weekend plans`,
    ];
    const toneBody = [
      `Slow to rush, fast to care. ${aboutText || `Most weekends you'll find me immersed in ${actText || `${primary} and ${secondary}`}.`}`,
      `Half serious, half spontaneous — ${aboutText || `I never say no to ${actText || `${primary} runs`} or good banter.`}`,
      `${aboutText || `Drawn to small details, late-night ${third}, and unhurried conversations over ${actText || primary}.`}`,
      `${aboutText || `Always bringing upbeat energy to ${actText || `${secondary} adventures`} and discovering new spots.`}`,
    ];
    const closing = lookText
      ? `Looking to meet someone who shares ${lookText}.`
      : `Let's start with something easy and see where our vibe goes.`;
    return {
      oneLiner: openers[(toneIdx + variant) % openers.length],
      bio: `${toneBody[toneIdx % toneBody.length]}\n${closing}`,
      topics: [
        `Favorite ritual around ${primary}`,
        `Best spontaneous ${secondary} memory`,
        actText ? `Must-try tips for ${actText}` : `What song is on your repeat list lately?`,
      ],
      source: "local",
    };
  }

  const openers = [
    `${name} · 用一杯${primary}的時間，慢慢認識同頻的你`,
    `${name} · 擅長把${secondary}日常過成有笑聲的小冒險`,
    `${name} · 喜歡安靜質感生活，在${primary}與${third}裡找靈感`,
    `${name} · 隨時準備出發，想找一起分享${secondary}太陽的夥伴`,
  ];
  const toneBodies = [
    aboutText || `平常喜歡在${actText || `${primary}與${secondary}`}裡沉澱步調，重視相處時自在舒服的感覺。`,
    aboutText || `帶一點反差萌的幽默感，${actText || `約我去${primary}或${secondary}`}幾乎不會被我拒絕。`,
    aboutText || `對${third}和細微的生活光影很有感，相信好的對話比熱鬧的場合更讓人心動。`,
    aboutText || `行動力滿點的樂觀派，${actText || `週末最常在${secondary}與${primary}的路上`}。`,
  ];
  const closing = lookText
    ? `希望遇見「${lookText}」的你，一起聊聊日常裡的小驚喜。`
    : `不急著定義關係，先從一句剛好的問候開始同頻吧 ✨`;

  const rotatedBody =
    variant % 2 === 1
      ? `${toneBodies[toneIdx % toneBodies.length]}\n${closing}`
      : `${toneBodies[toneIdx % toneBodies.length]} ${closing}`;

  return {
    oneLiner: openers[(toneIdx + variant) % openers.length],
    bio: rotatedBody,
    topics: [
      `最近讓你覺得超值得的「${primary}」口袋名單`,
      actText
        ? `關於「${actText}」你有什麼私房推薦？`
        : `如果週末臨時有半天放空，你會想安排「${secondary}」嗎？`,
      `最近單曲循環的歌，或是最想分享的一張照片`,
    ],
    source: "local",
  };
}

export async function generateProfileIntro(args: {
  nickname: string;
  tags: string[];
  toneIdx: number;
  toneLabel: string;
  activities: string;
  lookingFor: string;
  about: string;
  lang: "zh" | "en";
  variant: number;
  allowEdge?: boolean;
}): Promise<ProfileIntroResult> {
  if (args.allowEdge) {
    const edge = await invokeEdgeWithTimeout<Omit<ProfileIntroResult, "source">>(
      "generate-intro",
      {
        nickname: args.nickname,
        tags: args.tags,
        tone: args.toneLabel,
        lang: args.lang,
        activities: args.activities,
        lookingFor: args.lookingFor,
        about: args.about,
      },
      {
        validate: (data) =>
          typeof data.bio === "string" &&
          data.bio.trim().length > 0 &&
          typeof data.oneLiner === "string",
      },
    );
    if (edge) {
      return {
        oneLiner: edge.oneLiner.trim(),
        bio: edge.bio.trim(),
        topics: Array.isArray(edge.topics)
          ? edge.topics.filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
          : [],
        source: "edge",
      };
    }
  }
  return buildLocalProfileIntro(args);
}
