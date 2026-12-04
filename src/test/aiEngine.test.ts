import { describe, expect, it } from "vitest";
import { PEOPLE } from "@/lib/mock";
import {
  DEFAULT_SOUL_PROFILE,
  generateAgentSimulation,
  generateChatSuggestions,
  generatePersonaReply,
  refreshSoulProfile,
} from "@/lib/aiEngine";
import { DEFAULT_PREFERENCE_WEIGHTS } from "@/lib/matching";

describe("PurCC Hybrid AI Engine", () => {
  const person = PEOPLE[0];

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
});
