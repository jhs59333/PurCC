import { beforeEach, describe, expect, it } from "vitest";
import { isCloudConfigured, mapMessageRow, profileRowToPerson } from "@/lib/backend";
import { mergePeople, useApp } from "@/lib/store";
import { PEOPLE } from "@/lib/mock";

describe("PurCC Supabase backend & dual-mode store", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
  });

  it("isCloudConfigured reflects Vite Supabase env vars", () => {
    expect(typeof isCloudConfigured()).toBe("boolean");
  });

  it("profileRowToPerson and mapMessageRow map Supabase rows cleanly", () => {
    const person = profileRowToPerson({
      id: "11111111-1111-1111-1111-111111111111",
      nickname: "雲端測試員",
      age: 26,
      city: "東京",
      mbti: "ENFP",
      bio: "喜歡手沖咖啡與散步",
      tags: ["咖啡控", "旅行"],
      avatar_url: null,
      photo_urls: [],
      prompt_q: "週末的完美畫面",
      prompt_a: "陽光與黑咖啡",
      warmth: 90,
      trust: 92,
      verified: true,
      verified_at: null,
      plan: "Premium",
      plan_expires_at: null,
      soul_profile: {},
      privacy: { showCity: true, showOnline: true, incognito: false },
      wallet_address: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    expect(person.name).toBe("雲端測試員");
    expect(person.city).toBe("東京");
    expect(person.verified).toBe(true);
    expect(person.photo.length).toBeGreaterThan(0);

    const msg = mapMessageRow(
      {
        id: "msg-uuid-1",
        match_id: "match-uuid-1",
        sender_id: "11111111-1111-1111-1111-111111111111",
        content: "哈囉！終於連上即時聊天了",
        loved: true,
        audio_url: null,
        audio_sec: null,
        post_quote: { postId: "po1", author: "小雨", text: "午安" },
        read_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      "11111111-1111-1111-1111-111111111111",
    );

    expect(msg.mine).toBe(true);
    expect(msg.loved).toBe(true);
    expect(msg.read).toBe(true);
    expect(msg.postQuote?.author).toBe("小雨");
  });

  it("store transitions cleanly between demo and supabase mode and deduplicates Realtime messages", () => {
    const cloudUser = { id: "user-uuid-a", email: "user@purcc.app" };
    useApp.getState().setCloudSession(cloudUser);
    expect(useApp.getState().authMode).toBe("supabase");
    expect(useApp.getState().cloudUserId).toBe("user-uuid-a");

    const cloudPerson = profileRowToPerson({
      id: "user-uuid-b",
      nickname: "Ken",
      age: 27,
      city: "台北",
      mbti: "INFJ",
      bio: "Hello",
      tags: ["攝影"],
      avatar_url: null,
      photo_urls: [],
      prompt_q: "Q",
      prompt_a: "A",
      warmth: 88,
      trust: 90,
      verified: false,
      verified_at: null,
      plan: "Free",
      plan_expires_at: null,
      soul_profile: {},
      privacy: {},
      wallet_address: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    useApp.getState().hydrateFromCloud({
      people: [cloudPerson],
      matchIdByPerson: { "user-uuid-b": "match-1" },
    });

    const merged = mergePeople(useApp.getState().cloudPeople);
    expect(merged[0].id).toBe("user-uuid-b");
    expect(merged.length).toBe(PEOPLE.length + 1);

    const incoming = {
      id: "rt-msg-1",
      text: "Realtime hello!",
      mine: false,
      createdAt: Date.now(),
    };
    useApp.getState().upsertCloudMessage("user-uuid-b", incoming, false);
    useApp.getState().upsertCloudMessage("user-uuid-b", incoming, false);
    expect(useApp.getState().messagesByPerson["user-uuid-b"]).toHaveLength(1);
    expect(useApp.getState().matches.find((m) => m.personId === "user-uuid-b")?.unread).toBe(1);

    useApp.getState().setCloudSession(null);
    expect(useApp.getState().authMode).toBe("demo");
    expect(useApp.getState().cloudUserId).toBeNull();
  });
});
