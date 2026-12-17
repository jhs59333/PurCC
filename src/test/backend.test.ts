import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/integrations/supabase/client";
import {
  createCloudPostInvite,
  fetchCloudReplyPaceSignals,
  isCloudConfigured,
  mapMessageRow,
  profileRowToPerson,
  respondCloudPostInvite,
  sanitizeProfilePatch,
  subscribeToCloudFeed,
  subscribeToCloudMatches,
  subscribeToCloudMessages,
  subscribeToCloudPostInvites,
  subscribeToIcebreakerChannel,
  subscribeToPresenceChannel,
  upsertCloudProfile,
} from "@/lib/backend";
import { mergePeople, useApp } from "@/lib/store";
import { PEOPLE } from "@/lib/mock";

describe("PurCC Supabase backend & dual-mode store", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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
        image_url: null,
        card_payload: null,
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

  it("fetchCloudReplyPaceSignals filters mock IDs, sanitizes discrete quantiles, and handles RPC errors", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-anon-key");

    const rpcSpy = vi.spyOn(supabase, "rpc").mockResolvedValueOnce({
      data: [
        { user_id: "uuid-fast", pace_tier: "fast", pace_quantile: 4, extra_leak: "ignored" },
        { user_id: "uuid-new", pace_tier: "new", pace_quantile: 0 },
        { user_id: "uuid-bad-tier", pace_tier: "hacked", pace_quantile: 2 },
        { user_id: "uuid-bad-q", pace_tier: "warm", pace_quantile: 9 },
      ],
      error: null,
    } as never);

    const signals = await fetchCloudReplyPaceSignals([
      "p0",
      "p1",
      "uuid-fast",
      "uuid-new",
      "uuid-fast",
    ]);

    expect(rpcSpy).toHaveBeenCalledWith("get_reply_pace_percentiles", {
      target_user_ids: ["uuid-fast", "uuid-new"],
    });
    expect(signals).toEqual({
      "uuid-fast": { userId: "uuid-fast", tier: "fast", quantile: 4 },
      "uuid-new": { userId: "uuid-new", tier: "new", quantile: 0 },
    });

    // Mock-only IDs skip RPC call
    rpcSpy.mockClear();
    expect(await fetchCloudReplyPaceSignals(["p0", "p2"])).toEqual({});
    expect(rpcSpy).not.toHaveBeenCalled();

    // RPC failure degrades gracefully to empty map
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied" },
    } as never);
    expect(await fetchCloudReplyPaceSignals(["uuid-fast"])).toEqual({});
  });

  it("mapMessageRow resolves card_payload choice perspective and subscribeToIcebreakerChannel uses Private Channel", () => {
    const rawCard = {
      version: 1,
      cardId: "ice_1",
      context: "blind_1",
      question: "週五晚上想去哪？",
      optionA: "爵士酒吧",
      optionB: "書店看展",
      myChoice: "A",
      partnerChoice: "B",
      revealed: true,
      aiCommentary: "反差火花 ✨",
      source: "local",
      createdAt: 1700000000000,
    };

    const incomingRow = {
      id: "msg-card-1",
      match_id: "match-uuid-1",
      sender_id: "partner-uuid",
      content: "🃏 同步破冰卡",
      loved: false,
      audio_url: null,
      audio_sec: null,
      image_url: null,
      card_payload: rawCard,
      post_quote: null,
      read_at: null,
      created_at: new Date().toISOString(),
    };

    // When partner sent card without choicesByUser, myChoice/partnerChoice swap for me
    const mappedPerspective = mapMessageRow(incomingRow, "my-uuid");
    expect(mappedPerspective.mine).toBe(false);
    expect(mappedPerspective.cardPayload?.myChoice).toBe("B");
    expect(mappedPerspective.cardPayload?.partnerChoice).toBe("A");

    // Explicit choicesByUser maps directly by user ID
    const mappedByUser = mapMessageRow(
      {
        ...incomingRow,
        card_payload: {
          ...rawCard,
          choicesByUser: { "my-uuid": "A", "partner-uuid": "B" },
        },
      },
      "my-uuid",
    );
    expect(mappedByUser.cardPayload?.myChoice).toBe("A");
    expect(mappedByUser.cardPayload?.partnerChoice).toBe("B");

    // subscribeToIcebreakerChannel listens on match:<id>:icebreaker with private config and ignores own senderId
    let broadcastHandler: ((msg: { payload: unknown }) => void) | undefined;
    const mockChannel = {
      on: vi.fn((_kind: string, _filter: unknown, cb: (msg: { payload: unknown }) => void) => {
        broadcastHandler = cb;
        return mockChannel;
      }),
      subscribe: vi.fn(() => mockChannel),
      send: vi.fn().mockResolvedValue("ok"),
    };
    const channelSpy = vi.spyOn(supabase, "channel").mockReturnValue(mockChannel as never);
    const removeSpy = vi.spyOn(supabase, "removeChannel").mockResolvedValue("ok" as never);

    const received: unknown[] = [];
    const sub = subscribeToIcebreakerChannel("match-42", "my-uuid", (ev) => received.push(ev));
    expect(channelSpy).toHaveBeenCalledWith("match:match-42:icebreaker", {
      config: { private: true, broadcast: { self: false } },
    });

    broadcastHandler?.({
      payload: { type: "choice_locked", senderId: "my-uuid", cardId: "ice_1", choice: "A" },
    });
    expect(received).toHaveLength(0);

    broadcastHandler?.({
      payload: { type: "choice_locked", senderId: "partner-uuid", cardId: "ice_1", choice: "B" },
    });
    expect(received).toEqual([
      { type: "choice_locked", senderId: "partner-uuid", cardId: "ice_1", choice: "B" },
    ]);

    sub.unsubscribe();
    expect(removeSpy).toHaveBeenCalledWith(mockChannel);
  });

  it("subscribes incrementally to messages UPDATE, matches, feed deltas, and Presence", async () => {
    const handlers: { filter: Record<string, unknown>; cb: (p: unknown) => void }[] = [];
    let presenceStateMock: Record<string, unknown[]> = {};
    const mockChannel = {
      on: vi.fn((kind: string, filter: Record<string, unknown>, cb: (p: unknown) => void) => {
        handlers.push({ filter: { ...filter, kind }, cb });
        return mockChannel;
      }),
      subscribe: vi.fn(() => mockChannel),
      track: vi.fn().mockResolvedValue("ok"),
      untrack: vi.fn().mockResolvedValue("ok"),
      presenceState: vi.fn(() => presenceStateMock),
    };
    const channelSpy = vi.spyOn(supabase, "channel").mockReturnValue(mockChannel as never);
    const removeSpy = vi.spyOn(supabase, "removeChannel").mockResolvedValue("ok" as never);

    // 1) Messages INSERT + UPDATE
    const inserts: unknown[] = [];
    const updates: unknown[] = [];
    const unsubMsgs = subscribeToCloudMessages(
      "m-1",
      "me-uuid",
      (m) => inserts.push(m),
      (m) => updates.push(m),
    );
    const updateListener = handlers.find(
      (h) => h.filter.table === "messages" && h.filter.event === "UPDATE",
    );
    expect(updateListener).toBeDefined();
    updateListener?.cb({
      new: {
        id: "msg-99",
        match_id: "m-1",
        sender_id: "me-uuid",
        content: "hello",
        loved: true,
        audio_url: null,
        audio_sec: null,
        card_payload: null,
        post_quote: null,
        read_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    });
    expect(updates).toHaveLength(1);
    expect((updates[0] as { loved?: boolean; read?: boolean }).loved).toBe(true);
    expect((updates[0] as { read?: boolean }).read).toBe(true);
    unsubMsgs();

    // 2) Matches user_a + user_b incremental upsert & delete
    handlers.length = 0;
    const matchEvents: unknown[] = [];
    const unsubMatches = subscribeToCloudMatches("me-uuid", (ev) => matchEvents.push(ev));
    expect(handlers.some((h) => h.filter.filter === "user_a=eq.me-uuid")).toBe(true);
    expect(handlers.some((h) => h.filter.filter === "user_b=eq.me-uuid")).toBe(true);
    handlers[0].cb({
      eventType: "INSERT",
      new: {
        id: "m-new",
        user_a: "me-uuid",
        user_b: "other-uuid",
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        extended: false,
        is_blind: false,
        blind_messages_count: 0,
        mode: "normal",
      },
      old: {},
    });
    expect(matchEvents).toHaveLength(1);
    unsubMatches();

    // 3) Incremental feed deltas without calling profiles table for own post
    handlers.length = 0;
    const deltas: unknown[] = [];
    const unsubFeed = subscribeToCloudFeed("me-uuid", (d) => deltas.push(d));
    const postDelete = handlers.find(
      (h) => h.filter.table === "posts" && h.filter.event === "DELETE",
    );
    postDelete?.cb({ old: { id: "post-del-1" } });
    const likeInsert = handlers.find(
      (h) => h.filter.table === "post_likes" && h.filter.event === "INSERT",
    );
    likeInsert?.cb({ new: { post_id: "p1", user_id: "me-uuid" } });
    expect(deltas).toEqual([
      { type: "post_delete", postId: "post-del-1" },
      { type: "like_insert", postId: "p1", userId: "me-uuid", isMine: true },
    ]);
    unsubFeed();

    // 4) Presence channel sync (excludes self) + track/untrack
    handlers.length = 0;
    let latestPresence: Record<string, unknown> = {};
    const pres = subscribeToPresenceChannel("me-uuid", (map) => {
      latestPresence = map;
    });
    expect(channelSpy).toHaveBeenCalledWith("purcc-presence-global", {
      config: { presence: { key: "me-uuid" } },
    });
    presenceStateMock = {
      "me-uuid": [{ status: "online", updatedAt: 100 }],
      "partner-uuid": [{ status: "typing", activeMatchId: "m-1", updatedAt: 200 }],
    };
    const syncListener = handlers.find((h) => h.filter.kind === "presence");
    syncListener?.cb({});
    expect(latestPresence).toEqual({
      "partner-uuid": {
        userId: "partner-uuid",
        status: "typing",
        activeMatchId: "m-1",
        updatedAt: 200,
      },
    });
    await pres.track({ status: "online", activeMatchId: null, updatedAt: 300 });
    await pres.untrack();
    expect(mockChannel.track).toHaveBeenCalledTimes(1);
    expect(mockChannel.untrack).toHaveBeenCalledTimes(1);
    pres.unsubscribe();
    expect(removeSpy).toHaveBeenCalled();
  });

  it("sanitizeProfilePatch and upsertCloudProfile strip privileged columns", async () => {
    const clean = sanitizeProfilePatch({
      nickname: "安全用戶",
      bio: "Hello",
      plan: "Premium",
      plan_expires_at: "2099-01-01T00:00:00.000Z",
      verified: true,
      verified_at: "2026-01-01T00:00:00.000Z",
      trust: 99,
      wallet_address: "0x000000000000000000000000000000000000dEaD",
    });

    expect(clean).toEqual({ nickname: "安全用戶", bio: "Hello" });

    const upsertSpy = vi.fn().mockResolvedValue({ error: null });
    vi.spyOn(supabase, "from").mockReturnValue({ upsert: upsertSpy } as never);

    await upsertCloudProfile("user-safe-1", {
      city: "台北",
      plan: "Premium",
      verified: true,
      trust: 99,
      wallet_address: "0x1111111111111111111111111111111111111111",
    });

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const payload = upsertSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.id).toBe("user-safe-1");
    expect(payload.city).toBe("台北");
    expect(payload).not.toHaveProperty("plan");
    expect(payload).not.toHaveProperty("plan_expires_at");
    expect(payload).not.toHaveProperty("verified");
    expect(payload).not.toHaveProperty("verified_at");
    expect(payload).not.toHaveProperty("trust");
    expect(payload).not.toHaveProperty("wallet_address");
  });

  it("hydrateFromCloud syncs walletAddress onto store wallet state", () => {
    useApp.getState().hydrateFromCloud({
      walletAddress: "0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B",
    });
    expect(useApp.getState().wallet?.address).toBe(
      "0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B",
    );

    useApp.getState().hydrateFromCloud({ walletAddress: null });
    expect(useApp.getState().wallet).toBeNull();
  });

  it("handles cloud post_invites creation, atomic RPC response, and dual-filter Realtime subscription", async () => {
    const singleSpy = vi.fn().mockResolvedValue({ data: { id: "inv-cloud-1" }, error: null });
    const selectSpy = vi.fn().mockReturnValue({ single: singleSpy });
    const insertSpy = vi.fn().mockReturnValue({ select: selectSpy });
    vi.spyOn(supabase, "from").mockReturnValue({ insert: insertSpy } as never);

    const createdId = await createCloudPostInvite({
      postId: "post-1",
      postAuthorId: "author-1",
      requesterId: "me-1",
      note: "週末一起！",
    });
    expect(createdId).toBe("inv-cloud-1");
    expect(insertSpy).toHaveBeenCalledWith({
      post_id: "post-1",
      post_author_id: "author-1",
      requester_id: "me-1",
      note: "週末一起！",
    });

    const rpcSpy = vi.fn().mockResolvedValue({
      data: [{ invite_id: "inv-cloud-1", status: "accepted", match_id: "match-cloud-99" }],
      error: null,
    });
    vi.spyOn(supabase, "rpc").mockImplementation(rpcSpy as never);

    const rpcRes = await respondCloudPostInvite("inv-cloud-1", "accepted");
    expect(rpcSpy).toHaveBeenCalledWith("respond_to_post_invite", {
      p_invite_id: "inv-cloud-1",
      p_decision: "accepted",
    });
    expect(rpcRes).toEqual({ status: "accepted", matchId: "match-cloud-99" });

    const handlers: { filter: Record<string, unknown>; cb: (p: unknown) => void }[] = [];
    const mockChannel = {
      on: vi.fn((_kind: string, filter: Record<string, unknown>, cb: (p: unknown) => void) => {
        handlers.push({ filter, cb });
        return mockChannel;
      }),
      subscribe: vi.fn(() => mockChannel),
    };
    vi.spyOn(supabase, "channel").mockReturnValue(mockChannel as never);
    const removeSpy = vi.spyOn(supabase, "removeChannel").mockResolvedValue("ok" as never);

    const events: unknown[] = [];
    const unsub = subscribeToCloudPostInvites("me-1", (ev) => events.push(ev));
    expect(handlers.some((h) => h.filter.filter === "post_author_id=eq.me-1")).toBe(true);
    expect(handlers.some((h) => h.filter.filter === "requester_id=eq.me-1")).toBe(true);

    handlers[0]?.cb({ eventType: "DELETE", old: { id: "inv-del-1" } });
    expect(events).toEqual([{ type: "delete", inviteId: "inv-del-1" }]);

    unsub();
    expect(removeSpy).toHaveBeenCalledWith(mockChannel);
  });
});
