import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Chat from "@/pages/Chat";
import { computeMutualTurns, useApp } from "@/lib/store";
import {
  handleUnlockMediaCapsule,
  type MatchParticipants,
  type MediaCapsuleRecord,
  type UnlockCapsuleStore,
} from "../../supabase/functions/unlock-media-capsule/index";

function createMemoryCapsuleStore(seed: {
  capsule: MediaCapsuleRecord;
  match: MatchParticipants;
  countA: number;
  countB: number;
}) {
  let capsule = { ...seed.capsule };
  const signedCalls: Array<{ path: string; ttl: number }> = [];
  let counts = { countA: seed.countA, countB: seed.countB };

  const store: UnlockCapsuleStore = {
    async getUserFromJwt(jwt) {
      if (jwt === "jwt-user-a") return { id: seed.match.user_a };
      if (jwt === "jwt-user-b") return { id: seed.match.user_b };
      if (jwt === "jwt-outsider") return { id: "user-outsider" };
      return null;
    },
    async getCapsuleAndMatch(id) {
      if (id !== capsule.id) return null;
      return { capsule, match: seed.match };
    },
    async getMatchUserTurnCounts() {
      return counts;
    },
    async markCapsuleUnlocked(_id, unlockedAtIso) {
      capsule = { ...capsule, unlocked_at: unlockedAtIso };
    },
    async createSignedUrl(storagePath, expiresInSec) {
      signedCalls.push({ path: storagePath, ttl: expiresInSec });
      return `https://signed.mock.local/${storagePath}?exp=${expiresInSec}`;
    },
  };

  return {
    store,
    signedCalls,
    getCapsule: () => capsule,
    setCounts: (next: { countA: number; countB: number }) => {
      counts = next;
    },
  };
}

describe("Bidirectional-turn Private Media Capsules (#9)", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computeMutualTurns measures min(myCount, partnerCount) rather than total messages", () => {
    expect(
      computeMutualTurns([
        { id: "1", text: "a", mine: true, createdAt: 1 },
        { id: "2", text: "b", mine: true, createdAt: 2 },
        { id: "3", text: "c", mine: true, createdAt: 3 },
        { id: "4", text: "d", mine: false, createdAt: 4 },
      ]),
    ).toEqual({ myCount: 3, partnerCount: 1, mutualTurns: 1 });
  });

  it("unlock-media-capsule enforces match participation, blocks one-sided spam, and issues 120s signed URL on mutual turns", async () => {
    const capsuleId = "11111111-1111-4111-8111-111111111111";
    const match: MatchParticipants = {
      id: "22222222-2222-4222-8222-222222222222",
      user_a: "owner-a",
      user_b: "partner-b",
    };
    const { store, signedCalls, getCapsule, setCounts } = createMemoryCapsuleStore({
      capsule: {
        id: capsuleId,
        match_id: match.id,
        owner_id: "owner-a",
        media_type: "photo",
        storage_path: "owner-a/secret.jpg",
        caption: "悄悄藏起來的照片",
        duration_sec: null,
        required_turns: 3,
        unlocked_at: null,
        created_at: "2026-12-13T00:00:00.000Z",
      },
      match,
      countA: 10,
      countB: 1,
    });

    // 1. Missing JWT -> 401
    const unauth = await handleUnlockMediaCapsule(
      new Request("https://edge.local/unlock-media-capsule", {
        method: "POST",
        body: JSON.stringify({ capsuleId }),
      }),
      { store },
    );
    expect(unauth.status).toBe(401);

    // 2. Non-participant -> 403
    const outsider = await handleUnlockMediaCapsule(
      new Request("https://edge.local/unlock-media-capsule", {
        method: "POST",
        headers: { Authorization: "Bearer jwt-outsider", "Content-Type": "application/json" },
        body: JSON.stringify({ capsuleId }),
      }),
      { store },
    );
    expect(outsider.status).toBe(403);

    // 3. One-sided 10 vs 1 -> 403 and NO signedUrl minted
    const oneSided = await handleUnlockMediaCapsule(
      new Request("https://edge.local/unlock-media-capsule", {
        method: "POST",
        headers: { Authorization: "Bearer jwt-user-b", "Content-Type": "application/json" },
        body: JSON.stringify({ capsuleId }),
      }),
      { store },
    );
    expect(oneSided.status).toBe(403);
    expect(signedCalls).toHaveLength(0);

    // 4. Owner can preview own capsule without premature unlock stamp
    const ownerPreview = await handleUnlockMediaCapsule(
      new Request("https://edge.local/unlock-media-capsule", {
        method: "POST",
        headers: { Authorization: "Bearer jwt-user-a", "Content-Type": "application/json" },
        body: JSON.stringify({ capsuleId }),
      }),
      { store },
    );
    expect(ownerPreview.status).toBe(200);
    expect(getCapsule().unlocked_at).toBeNull();
    expect(signedCalls).toEqual([{ path: "owner-a/secret.jpg", ttl: 120 }]);

    // 5. Partner reaches 3 mutual turns (10 vs 3) -> 200, stamps unlocked_at, mints 120s URL
    setCounts({ countA: 10, countB: 3 });
    const unlockedRes = await handleUnlockMediaCapsule(
      new Request("https://edge.local/unlock-media-capsule", {
        method: "POST",
        headers: { Authorization: "Bearer jwt-user-b", "Content-Type": "application/json" },
        body: JSON.stringify({ capsuleId }),
      }),
      { store, nowMs: () => 1_765_600_000_000 },
    );
    expect(unlockedRes.status).toBe(200);
    const unlockedBody = (await unlockedRes.json()) as {
      unlocked: boolean;
      signedUrl: string;
      expiresInSec: number;
      mutualTurns: number;
    };
    expect(unlockedBody.unlocked).toBe(true);
    expect(unlockedBody.expiresInSec).toBe(120);
    expect(unlockedBody.mutualTurns).toBe(3);
    expect(unlockedBody.signedUrl).toContain("owner-a/secret.jpg");
    expect(getCapsule().unlocked_at).toBe(new Date(1_765_600_000_000).toISOString());
  });

  it("Chat unlocks demo blurred photo capsule after reaching mutual turns and buries a new 15s voice capsule", async () => {
    render(
      <MemoryRouter initialEntries={["/chat/p0"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    // p0 seeded with 1 mine / 2 partner -> locked at 1/2
    expect(screen.getByTestId("media-capsule-card")).toBeInTheDocument();
    expect(screen.getByText(/我 1\/2 · 對方 2\/2/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /雙向達標 · 點此解鎖/ })).not.toBeInTheDocument();

    // User sends 1 message -> reaches 2 mutual turns -> unlock button appears
    const input = screen.getByPlaceholderText("說點什麼…");
    fireEvent.change(input, { target: { value: "陽明山日落聽起來超棒！" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    const unlockBtn = await screen.findByRole("button", { name: /雙向達標 · 點此解鎖/ });
    fireEvent.click(unlockBtn);

    await waitFor(() => {
      expect(screen.getByText(/已透過雙向互動安全解鎖/)).toBeInTheDocument();
    });

    // Bury a new 15s voice capsule from composer button
    fireEvent.click(screen.getByRole("button", { name: "埋藏私密膠囊" }));
    fireEvent.click(screen.getByRole("button", { name: /15 秒語音膠囊/ }));
    const teaserInput = screen.getByPlaceholderText(/給對方的線索提示/);
    fireEvent.change(teaserInput, { target: { value: "早安悄悄話" } });
    fireEvent.click(screen.getByRole("button", { name: /埋藏 12s 私密語音膠囊/ }));

    await waitFor(() => {
      expect(screen.getAllByTestId("media-capsule-card")).toHaveLength(2);
      expect(screen.getByText(/早安悄悄話/)).toBeInTheDocument();
    });
    expect(
      useApp.getState().capsulesByPerson.p0?.some(
        (c) => c.ownerIsMe && c.mediaType === "voice" && c.caption === "早安悄悄話",
      ),
    ).toBe(true);
  });

  it("setCloudSession(null) preserves seeded demo invites/capsules on Demo entry and restores fresh seeds on cloud signout", () => {
    // Entering Demo mode from initial state calls setCloudSession(null)
    useApp.getState().setCloudSession(null);
    expect(useApp.getState().postInvites.some((i) => i.id === "inv_demo_1")).toBe(true);
    expect(useApp.getState().capsulesByPerson.p0?.some((c) => c.id === "cap_demo_p0")).toBe(true);
    expect(useApp.getState().capsulesByPerson.p1?.some((c) => c.id === "cap_demo_p1")).toBe(true);

    // Signing into cloud and hydrating cloud data, then signing back out to Demo restores fresh demo seeds
    useApp.getState().setCloudSession({ id: "cloud-1", email: "c@purcc.app" });
    useApp.getState().hydrateFromCloud({ postInvites: [], capsulesByPerson: {} });
    expect(useApp.getState().postInvites).toHaveLength(0);
    expect(useApp.getState().capsulesByPerson).toEqual({});

    useApp.getState().setCloudSession(null);
    expect(useApp.getState().authMode).toBe("demo");
    expect(useApp.getState().postInvites.some((i) => i.id === "inv_demo_1")).toBe(true);
    expect(useApp.getState().capsulesByPerson.p0?.some((c) => c.id === "cap_demo_p0")).toBe(true);
  });
});
