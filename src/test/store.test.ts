import { beforeEach, describe, expect, it } from "vitest";
import { PEOPLE } from "@/lib/mock";
import { COLD_START_PRIOR, normalizePreferenceWeights } from "@/lib/matching";
import {
  canBroadcastPresence,
  isPersonVisibleOnline,
  useApp,
} from "@/lib/store";

describe("PurCC useApp store", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
  });

  it("recordSwipe creates match, seeded message, notification, and updates preferenceWeights & dailySwipes", () => {
    const beforeNotifs = useApp.getState().notifications.length;
    const res = useApp.getState().recordSwipe("p5", "like", {
      isBlind: true,
      mode: "blind",
      forceMatch: true,
    });

    expect(res.matched).toBe(true);
    expect(res.match?.personId).toBe("p5");
    expect(res.match?.isBlind).toBe(true);

    const state = useApp.getState();
    expect(state.swiped["p5"]).toBe("like");
    expect(state.matches.some((m) => m.personId === "p5")).toBe(true);
    expect((state.messagesByPerson["p5"] ?? []).length).toBeGreaterThan(0);
    expect(state.notifications.length).toBe(beforeNotifs + 1);
    expect(state.notifications[0].targetPath).toBe("/chat/p5");
    expect(state.preferenceWeights.totalSwipes).toBe(1);
    expect(state.preferenceWeights.likesCount).toBe(1);
    expect(state.dailySwipes.count).toBe(1);
  });

  it("recordSwipe with pass does not create a match and undoSwipe reverts swipe and dailySwipes", () => {
    const res = useApp.getState().recordSwipe("p6", "pass");
    expect(res.matched).toBe(false);
    expect(useApp.getState().swiped["p6"]).toBe("pass");
    expect(useApp.getState().dailySwipes.count).toBe(1);

    useApp.getState().undoSwipe("p6");
    expect(useApp.getState().swiped["p6"]).toBeUndefined();
    expect(useApp.getState().dailySwipes.count).toBe(0);
  });

  it("addMessage, toggleLoveMessage, and markChatRead update messages and unread counts", () => {
    useApp.getState().recordSwipe("p7", "super", {
      isBlind: true,
      mode: "blind",
      forceMatch: true,
    });

    const msg = useApp.getState().addMessage("p7", { text: "Hello!", mine: true });
    expect(useApp.getState().matches.find((m) => m.personId === "p7")?.blindMessagesCount).toBe(1);

    useApp.getState().toggleLoveMessage("p7", msg.id);
    const lovedMsg = useApp.getState().messagesByPerson["p7"]?.find((m) => m.id === msg.id);
    expect(lovedMsg?.loved).toBe(true);

    useApp.getState().addMessage("p7", { text: "Reply!", mine: false });
    expect(useApp.getState().matches.find((m) => m.personId === "p7")?.unread).toBe(1);

    useApp.getState().markChatRead("p7");
    expect(useApp.getState().matches.find((m) => m.personId === "p7")?.unread).toBe(0);
  });

  it("extendMatch adds 24h once and unmatch removes the match", () => {
    const initialMatch = useApp.getState().matches.find((m) => m.personId === "p0")!;
    const first = useApp.getState().extendMatch("p0");
    expect(first).toBe(true);
    const updated = useApp.getState().matches.find((m) => m.personId === "p0")!;
    expect(updated.extended).toBe(true);
    expect(updated.expiresAt).toBeGreaterThan(initialMatch.expiresAt);

    const second = useApp.getState().extendMatch("p0");
    expect(second).toBe(false);

    useApp.getState().unmatch("p0");
    expect(useApp.getState().matches.some((m) => m.personId === "p0")).toBe(false);
  });

  it("toggleBlock, activateBoost, setBio, setPlan, and setSoulProfile update state", () => {
    useApp.getState().toggleBlock("p1");
    expect(useApp.getState().blocked).toContain("p1");
    useApp.getState().toggleBlock("p1");
    expect(useApp.getState().blocked).not.toContain("p1");

    useApp.getState().activateBoost();
    expect(useApp.getState().boostUntil).toBeGreaterThan(Date.now());

    useApp.getState().setBio("New custom bio");
    expect(useApp.getState().bio).toBe("New custom bio");

    useApp.getState().setPlan("Premium", 1893456000);
    expect(useApp.getState().plan).toBe("Premium");
    expect(useApp.getState().planExpiresAt).toBe(1893456000);

    useApp.getState().setSoulProfile({ personality: "活潑好奇" });
    expect(useApp.getState().soulProfile.personality).toBe("活潑好奇");
  });

  it("agentGreetPerson, acceptAdmirer, addPost, toggleLikePost, and addCommentToPost persist", () => {
    useApp.getState().agentGreetPerson("p10", "嗨！我是 DELULU 幫主人來打招呼 💜");
    expect(useApp.getState().agentGreetedIds).toContain("p10");
    expect(useApp.getState().matches.some((m) => m.personId === "p10")).toBe(true);
    expect(useApp.getState().messagesByPerson["p10"]?.[0]?.text).toContain("DELULU");

    const admirerRes = useApp.getState().acceptAdmirer("p4");
    expect(admirerRes.matched).toBe(true);
    expect(useApp.getState().admirerIds).not.toContain("p4");
    expect(useApp.getState().matches.some((m) => m.personId === "p4")).toBe(true);

    const beforePosts = useApp.getState().posts.length;
    useApp.getState().addPost({ text: "手沖一杯拿鐵 ☕️", activityTag: "喝咖啡" });
    const post = useApp.getState().posts[0];
    expect(useApp.getState().posts.length).toBe(beforePosts + 1);
    expect(post.activityTag).toBe("喝咖啡");

    useApp.getState().toggleLikePost(post.id);
    expect(useApp.getState().posts[0].liked).toBe(true);
    expect(useApp.getState().posts[0].likes).toBe(1);

    useApp.getState().addCommentToPost(post.id, "看起來好好喝！");
    expect(useApp.getState().posts[0].commentsList).toHaveLength(1);
    expect(useApp.getState().posts[0].commentsList[0].text).toBe("看起來好好喝！");
  });

  it("resetDemoData restores seeded interactions while keeping user profile", () => {
    useApp.getState().setStage("app");
    useApp.getState().setNickname("PurCCer");
    useApp.getState().setBio("Keep my bio");
    useApp.getState().setMbti("ENFP");
    useApp.getState().setCity("東京");
    useApp.getState().toggleBlock("p2");
    useApp.getState().recordSwipe("p8", "pass");
    useApp.getState().activateBoost();

    useApp.getState().resetDemoData();

    const state = useApp.getState();
    expect(state.stage).toBe("app");
    expect(state.nickname).toBe("PurCCer");
    expect(state.bio).toBe("Keep my bio");
    expect(state.mbti).toBe("ENFP");
    expect(state.city).toBe("東京");
    expect(state.blocked).toEqual([]);
    expect(state.swiped).toEqual({});
    expect(state.boostUntil).toBeNull();
    expect(state.matches.length).toBe(4);
    expect(state.preferenceWeights.totalSwipes).toBe(0);
    expect(state.dailySwipes.count).toBe(0);
  });

  it("hydrateFromCloud updates user mbti and city when present and ignores blank values", () => {
    useApp.getState().hydrateFromCloud({ mbti: "ENTJ", city: "倫敦" });
    expect(useApp.getState().mbti).toBe("ENTJ");
    expect(useApp.getState().city).toBe("倫敦");

    useApp.getState().hydrateFromCloud({ mbti: "   ", city: "" });
    useApp.getState().setMbti("   ");
    useApp.getState().setCity("");
    expect(useApp.getState().mbti).toBe("ENTJ");
    expect(useApp.getState().city).toBe("倫敦");
  });

  it("recordSwipe and agentGreetPerson resolve cloud UUID users for Bayesian learning and notifications", () => {
    const cloudUuid = "550e8400-e29b-41d4-a716-446655440000";
    useApp.getState().setCloudPeople([
      {
        ...PEOPLE[0],
        id: cloudUuid,
        name: "CloudMina",
        city: "柏林",
        mbti: "ENTP",
        tags: ["攝影", "看展"],
      },
    ]);

    useApp.getState().recordSwipe(cloudUuid, "like", { forceMatch: true });
    const afterSwipe = useApp.getState();
    expect(afterSwipe.preferenceWeights.cityAffinity["柏林"]).toBeGreaterThan(0);
    expect(afterSwipe.preferenceWeights.mbtiAffinity["ENTP"]).toBeGreaterThan(0);
    expect(afterSwipe.notifications[0].text).toContain("CloudMina");

    useApp.getState().agentGreetPerson(cloudUuid, "嗨 CloudMina！");
    expect(useApp.getState().notifications[0].text).toContain("CloudMina");
  });

  it("triggers opened_24h (+3) and back_and_forth_3 (+5) idempotently, ignores stale matches & one-sided spam", () => {
    const matched = useApp.getState().recordSwipe("p9", "like", { forceMatch: true });
    expect(matched.matched).toBe(true);

    // Within 24h, sending first mine message logs opened_24h (+3 alpha) once
    useApp.getState().addMessage("p9", { text: "嗨！很高興認識你", mine: true });
    let w = useApp.getState().preferenceWeights;
    expect(w.conversationSignals).toBe(1);
    expect(w.recordedSignals["p9"]).toEqual(["opened_24h"]);
    const firstTag = PEOPLE.find((p) => p.id === "p9")!.tags[0];
    // +1 from initial like swipe, +3 from opened_24h
    expect(w.tagBeta[firstTag].alpha).toBe(COLD_START_PRIOR.alpha + 4);

    // One-sided spam does NOT trigger back_and_forth_3 or duplicate opened_24h
    useApp.getState().addMessage("p9", { text: "連發 2", mine: true });
    useApp.getState().addMessage("p9", { text: "連發 3", mine: true });
    useApp.getState().addMessage("p9", { text: "連發 4", mine: true });
    expect(useApp.getState().preferenceWeights.conversationSignals).toBe(1);

    // Alternating replies until 3 full rounds triggers back_and_forth_3 (+5 alpha) once
    useApp.getState().addMessage("p9", { text: "哈囉！", mine: false });
    useApp.getState().addMessage("p9", { text: "最近在忙什麼？", mine: true });
    useApp.getState().addMessage("p9", { text: "在喝手沖咖啡", mine: false });
    useApp.getState().addMessage("p9", { text: "我也很喜歡手沖！", mine: true });
    w = useApp.getState().preferenceWeights;
    expect(w.conversationSignals).toBe(2);
    expect(w.recordedSignals["p9"]).toEqual(["opened_24h", "back_and_forth_3"]);
    expect(w.tagBeta[firstTag].alpha).toBe(COLD_START_PRIOR.alpha + 9);

    // Further messages stay idempotent
    useApp.getState().addMessage("p9", { text: "週末見！", mine: false });
    expect(useApp.getState().preferenceWeights.conversationSignals).toBe(2);

    // Stale match (>24h ago) does not earn opened_24h
    useApp.setState((s) => ({
      matches: s.matches.map((m) =>
        m.personId === "p3" ? { ...m, matchedAt: Date.now() - 48 * 3600 * 1000 } : m,
      ),
    }));
    const beforeStale = useApp.getState().preferenceWeights.conversationSignals;
    useApp.getState().addMessage("p3", { text: "遲來的問候", mine: true });
    expect(useApp.getState().preferenceWeights.conversationSignals).toBe(beforeStale);
  });

  it("normalizes legacy v4 preferenceWeights and hydrates/clears replyPaceByPerson", () => {
    const legacyNormalized = normalizePreferenceWeights({
      tagAffinity: { 咖啡控: 0.4 },
      totalSwipes: 3,
    });
    expect(legacyNormalized.tagBeta).toEqual({});
    expect(legacyNormalized.conversationSignals).toBe(0);
    expect(legacyNormalized.recordedSignals).toEqual({});

    useApp.getState().setCloudSession({ id: "u1", email: "u1@purcc.app" });
    useApp.getState().hydrateFromCloud({
      replyPaceByPerson: {
        "uuid-fast": { userId: "uuid-fast", tier: "fast", quantile: 4 },
      },
    });
    expect(useApp.getState().replyPaceByPerson["uuid-fast"].tier).toBe("fast");

    useApp.getState().setCloudSession(null);
    expect(useApp.getState().replyPaceByPerson).toEqual({});
  });

  it("rescueMatchWithCapsule extends expiresAt by +12h once, marks capsuleRescued, and pushes notification", () => {
    const before = useApp.getState().matches.find((m) => m.personId === "p0")!;
    const beforeNotifs = useApp.getState().notifications.length;

    const first = useApp.getState().rescueMatchWithCapsule("p0");
    expect(first.rescued).toBe(true);
    expect(first.newExpiresAt).toBe(before.expiresAt + 12 * 3600 * 1000);

    const updated = useApp.getState().matches.find((m) => m.personId === "p0")!;
    expect(updated.capsuleRescued).toBe(true);
    expect(updated.expiresAt).toBe(first.newExpiresAt);
    expect(useApp.getState().notifications.length).toBe(beforeNotifs + 1);
    expect(useApp.getState().notifications[0].text).toContain("+12");

    // Second rescue attempt is blocked
    const second = useApp.getState().rescueMatchWithCapsule("p0");
    expect(second.rescued).toBe(false);
  });

  it("enforces privacy rules for Presence and handles incremental message, match, and feed deltas", () => {
    expect(canBroadcastPresence({ showCity: true, showOnline: true, incognito: false })).toBe(true);
    expect(canBroadcastPresence({ showCity: true, showOnline: false, incognito: false })).toBe(false);
    expect(canBroadcastPresence({ showCity: true, showOnline: true, incognito: true })).toBe(false);

    const onlineMap = {
      "cloud-p1": { userId: "cloud-p1", status: "online" as const, updatedAt: Date.now() },
    };
    expect(
      isPersonVisibleOnline("cloud-p1", onlineMap, { showCity: true, showOnline: true, incognito: false }, "supabase"),
    ).toBe(true);
    expect(
      isPersonVisibleOnline("cloud-p1", onlineMap, { showCity: true, showOnline: true, incognito: true }, "supabase"),
    ).toBe(false);
    expect(
      isPersonVisibleOnline("cloud-offline", onlineMap, { showCity: true, showOnline: true, incognito: false }, "supabase"),
    ).toBe(false);

    // upsertCloudMessage patches loved & read in place without bumping unread
    useApp.getState().upsertCloudMessage(
      "cloud-p1",
      { id: "m-rt-1", text: "Hi!", mine: true, loved: false, read: false, createdAt: 1000 },
      false,
    );
    const initialUnread = useApp.getState().matches.find((m) => m.personId === "cloud-p1")?.unread;
    useApp.getState().upsertCloudMessage(
      "cloud-p1",
      { id: "m-rt-1", text: "Hi!", mine: true, loved: true, read: true, createdAt: 1000 },
      false,
    );
    const msgs = useApp.getState().messagesByPerson["cloud-p1"] ?? [];
    expect(msgs).toHaveLength(1);
    expect(msgs[0].loved).toBe(true);
    expect(msgs[0].read).toBe(true);
    expect(useApp.getState().matches.find((m) => m.personId === "cloud-p1")?.unread).toBe(initialUnread);

    // applyCloudMatchEvent upsert & delete (via matchId reverse lookup)
    useApp.getState().applyCloudMatchEvent({
      type: "upsert",
      matchId: "match-uuid-99",
      partnerId: "cloud-p2",
      match: { personId: "cloud-p2", matchedAt: 1000, expiresAt: 2000, unread: 0, mode: "normal" },
    });
    expect(useApp.getState().matchIdByPerson["cloud-p2"]).toBe("match-uuid-99");
    expect(useApp.getState().matches.some((m) => m.personId === "cloud-p2")).toBe(true);

    useApp.getState().applyCloudMatchEvent({
      type: "upsert",
      matchId: "match-uuid-99",
      partnerId: "cloud-p2",
      match: { personId: "cloud-p2", matchedAt: 1000, expiresAt: 9999, extended: true, unread: 0 },
    });
    expect(useApp.getState().matches.find((m) => m.personId === "cloud-p2")?.extended).toBe(true);

    useApp.getState().applyCloudMatchEvent({ type: "delete", matchId: "match-uuid-99" });
    expect(useApp.getState().matches.some((m) => m.personId === "cloud-p2")).toBe(false);
    expect(useApp.getState().matchIdByPerson["cloud-p2"]).toBeUndefined();

    // applyCloudFeedDelta insert, like (no optimistic double-count), comment, delete
    useApp.getState().applyCloudFeedDelta({
      type: "post_insert",
      post: {
        id: "cloud-post-1",
        authorId: "cloud-p2",
        author: "Ken",
        avatar: "🦊",
        createdAt: Date.now(),
        text: "Incremental feed hello",
        likes: 0,
        liked: false,
        commentsList: [],
      },
    });
    expect(useApp.getState().posts[0].id).toBe("cloud-post-1");

    useApp.getState().applyCloudFeedDelta({ type: "like_insert", postId: "cloud-post-1", userId: "me", isMine: true });
    useApp.getState().applyCloudFeedDelta({ type: "like_insert", postId: "cloud-post-1", userId: "me", isMine: true });
    expect(useApp.getState().posts[0].likes).toBe(1);
    expect(useApp.getState().posts[0].liked).toBe(true);

    useApp.getState().applyCloudFeedDelta({
      type: "comment_insert",
      postId: "cloud-post-1",
      comment: { id: "cmt-cloud-1", author: "Ken", avatar: "🦊", text: "Nice!", createdAt: Date.now() },
    });
    expect(useApp.getState().posts[0].commentsList).toHaveLength(1);

    useApp.getState().applyCloudFeedDelta({ type: "comment_delete", postId: "cloud-post-1", commentId: "cmt-cloud-1" });
    expect(useApp.getState().posts[0].commentsList).toHaveLength(0);

    useApp.getState().applyCloudFeedDelta({ type: "like_delete", postId: "cloud-post-1", userId: "me", isMine: true });
    expect(useApp.getState().posts[0].likes).toBe(0);
    expect(useApp.getState().posts[0].liked).toBe(false);

    useApp.getState().applyCloudFeedDelta({ type: "post_delete", postId: "cloud-post-1" });
    expect(useApp.getState().posts.some((p) => p.id === "cloud-post-1")).toBe(false);
  });
});
