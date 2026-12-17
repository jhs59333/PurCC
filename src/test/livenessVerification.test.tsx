import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Chat from "@/pages/Chat";
import Profile from "@/pages/Profile";
import { PEOPLE } from "@/lib/mock";
import { useApp } from "@/lib/store";
import * as backend from "@/lib/backend";
import * as imageUpload from "@/lib/imageUpload";
import {
  detectImageMimeFromMagicBytes,
  handleVerifyLiveness,
  type LivenessChallengeRow,
  type VerifyLivenessStore,
  type VisionVerifier,
} from "../../supabase/functions/verify-liveness/index";

function makeFakeJpeg(length = 1024): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  return bytes;
}

function makeFakePng(length = 1024): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  return bytes;
}

function createMemoryLivenessStore(seed?: {
  nowIso?: string;
  initialTrust?: number;
  expiredSelfies?: Array<{ id: string; storage_path: string; status: string }>;
}) {
  const challenges = new Map<string, LivenessChallengeRow>();
  const storage = new Map<string, Uint8Array>();
  const deletedPaths: string[] = [];
  const profileUpdates: Array<{ userId: string; verifiedAtIso: string; trust: number }> = [];
  let expiredQueue = [...(seed?.expiredSelfies ?? [])];
  let seq = 1;

  for (const exp of expiredQueue) {
    storage.set(exp.storage_path, makeFakeJpeg());
  }

  const store: VerifyLivenessStore = {
    async getUserFromJwt(jwt) {
      if (jwt === "valid-jwt") return { id: "user-1" };
      return null;
    },
    async listExpiredWithSelfie() {
      return expiredQueue;
    },
    async markExpiredSelfieCleaned(id) {
      expiredQueue = expiredQueue.filter((item) => item.id !== id);
    },
    async insertChallenge(row) {
      const id = `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;
      const full: LivenessChallengeRow = {
        id,
        user_id: row.user_id,
        gesture: row.gesture,
        challenge_code: row.challenge_code,
        storage_path: null,
        status: "pending",
        confidence: null,
        provider: null,
        failure_reason: null,
        selfie_deleted_at: null,
        created_at: seed?.nowIso ?? new Date().toISOString(),
        expires_at: row.expires_at,
        verified_at: null,
      };
      challenges.set(id, full);
      return full;
    },
    async getChallenge(id) {
      return challenges.get(id) ?? null;
    },
    async updateChallenge(id, patch) {
      const cur = challenges.get(id);
      if (cur) challenges.set(id, { ...cur, ...patch });
    },
    async downloadSelfie(storagePath) {
      return storage.get(storagePath) ?? null;
    },
    async deleteSelfie(storagePath) {
      deletedPaths.push(storagePath);
      storage.delete(storagePath);
    },
    async getProfileTrust() {
      return seed?.initialTrust ?? 85;
    },
    async markProfileVerified(params) {
      profileUpdates.push(params);
    },
  };

  return { store, challenges, storage, deletedPaths, profileUpdates };
}

describe("Server-side Liveness Verification & Mutual Verified Chat Badge (#8)", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    HTMLElement.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detects JPEG/PNG/WebP magic bytes and rejects non-image payloads", () => {
    expect(detectImageMimeFromMagicBytes(makeFakeJpeg())).toBe("image/jpeg");
    expect(detectImageMimeFromMagicBytes(makeFakePng())).toBe("image/png");
    const webp = new Uint8Array(64);
    webp.set([0x52, 0x49, 0x46, 0x46]); // RIFF
    webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    expect(detectImageMimeFromMagicBytes(webp)).toBe("image/webp");
    expect(detectImageMimeFromMagicBytes(new TextEncoder().encode("not an image at all"))).toBeNull();
  });

  it("verify-liveness Edge Function handles challenge, TTL cleanup, auth/path/expiry guards, Vision pass/fail, and always deletes original selfie", async () => {
    let nowMs = 1_765_500_000_000;
    const { store, challenges, storage, deletedPaths, profileUpdates } = createMemoryLivenessStore({
      nowIso: new Date(nowMs).toISOString(),
      initialTrust: 88,
      expiredSelfies: [{ id: "old-exp-1", storage_path: "user-1/stale.jpg", status: "pending" }],
    });

    // 1. Unauthenticated rejected 401
    const unauthRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        body: JSON.stringify({ action: "challenge" }),
      }),
      { store },
    );
    expect(unauthRes.status).toBe(401);

    // 2. Authenticated challenge triggers opportunistic cleanup of stale selfie and returns peace gesture
    const challengeRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-jwt",
        },
        body: JSON.stringify({ action: "challenge" }),
      }),
      {
        store,
        nowMs: () => nowMs,
        pickGesture: () => "peace",
        generateCode: () => "4821",
      },
    );
    expect(challengeRes.status).toBe(200);
    expect(deletedPaths).toContain("user-1/stale.jpg");
    const chBody = (await challengeRes.json()) as {
      challengeId: string;
      gesture: string;
      challengeCode: string;
      uploadPath: string;
    };
    expect(chBody.gesture).toBe("peace");
    expect(chBody.challengeCode).toBe("4821");
    expect(chBody.uploadPath).toBe(`user-1/${chBody.challengeId}.jpg`);

    // 3. Path traversal / foreign user folder blocked with 403
    const traversalRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({
          action: "verify",
          challengeId: chBody.challengeId,
          storagePath: "user-1/../other-user/hack.jpg",
        }),
      }),
      { store, nowMs: () => nowMs },
    );
    expect(traversalRes.status).toBe(403);

    // 4. Non-image bytes return 422 AND delete the uploaded object immediately
    storage.set(chBody.uploadPath, new Uint8Array(700).fill(0x41));
    const badMimeRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({
          action: "verify",
          challengeId: chBody.challengeId,
          storagePath: chBody.uploadPath,
        }),
      }),
      { store, nowMs: () => nowMs + 1000 },
    );
    expect(badMimeRes.status).toBe(422);
    expect(storage.has(chBody.uploadPath)).toBe(false);

    // 5. Failed Vision check (wrong gesture) returns 422 & deletes selfie
    const failChRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({ action: "challenge" }),
      }),
      { store, nowMs: () => nowMs, pickGesture: () => "heart", generateCode: () => "7712" },
    );
    const failCh = (await failChRes.json()) as { challengeId: string; uploadPath: string };
    storage.set(failCh.uploadPath, makeFakeJpeg());

    const rejectVision: VisionVerifier = async () => ({
      configured: true,
      passed: false,
      isLiveHuman: true,
      detectedGesture: "peace",
      confidence: 0.85,
      reason: "手勢比對為 V 字，非愛心手勢",
      provider: "mock-vision",
    });
    const wrongGestureRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({
          action: "verify",
          challengeId: failCh.challengeId,
          storagePath: failCh.uploadPath,
        }),
      }),
      { store, visionVerifier: rejectVision, nowMs: () => nowMs + 2000 },
    );
    expect(wrongGestureRes.status).toBe(422);
    expect(storage.has(failCh.uploadPath)).toBe(false);

    // 6. Vision pass updates profile verified + trust (88 -> 95) and deletes original selfie
    const okChRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({ action: "challenge" }),
      }),
      { store, nowMs: () => nowMs, pickGesture: () => "thumbs_up", generateCode: () => "9901" },
    );
    const okCh = (await okChRes.json()) as { challengeId: string; uploadPath: string };
    storage.set(okCh.uploadPath, makeFakePng(2048));

    const passVision: VisionVerifier = async () => ({
      configured: true,
      passed: true,
      isLiveHuman: true,
      detectedGesture: "thumbs_up",
      confidence: 0.96,
      provider: "mock-vision",
    });
    const okRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({
          action: "verify",
          challengeId: okCh.challengeId,
          storagePath: okCh.uploadPath,
        }),
      }),
      { store, visionVerifier: passVision, nowMs: () => nowMs + 3000 },
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      verified: boolean;
      trust: number;
      selfieDestroyed: boolean;
    };
    expect(okBody.verified).toBe(true);
    expect(okBody.trust).toBe(95);
    expect(okBody.selfieDestroyed).toBe(true);
    expect(storage.has(okCh.uploadPath)).toBe(false);
    expect(profileUpdates).toHaveLength(1);
    expect(challenges.get(okCh.challengeId)?.status).toBe("passed");

    // 7. Expired challenge returns 410 and deletes uploaded selfie
    const expChRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({ action: "challenge" }),
      }),
      { store, nowMs: () => nowMs, pickGesture: () => "peace", generateCode: () => "0011" },
    );
    const expCh = (await expChRes.json()) as { challengeId: string; uploadPath: string };
    storage.set(expCh.uploadPath, makeFakeJpeg());
    nowMs += 6 * 60_000;

    const expRes = await handleVerifyLiveness(
      new Request("https://edge.local/verify-liveness", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({
          action: "verify",
          challengeId: expCh.challengeId,
          storagePath: expCh.uploadPath,
        }),
      }),
      { store, nowMs: () => nowMs },
    );
    expect(expRes.status).toBe(410);
    expect(storage.has(expCh.uploadPath)).toBe(false);
  });

  it("Chat displays 雙認證安心標 only when both participants are verified and match is not blind-locked", async () => {
    const verifiedPartner = PEOPLE.find((p) => p.verified)!;

    // 1. User not yet verified -> nudge link shown, mutual badge absent
    useApp.setState({
      verified: false,
      matches: [
        {
          personId: verifiedPartner.id,
          matchedAt: Date.now() - 3600_000,
          expiresAt: Date.now() + 20 * 3600_000,
          unread: 0,
        },
      ],
    });
    const view1 = render(
      <MemoryRouter initialEntries={[`/chat/${verifiedPartner.id}`]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("coach-stage-badge");
    expect(screen.queryByTestId("mutual-verified-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("verify-nudge-badge")).toBeInTheDocument();
    view1.unmount();

    // 2. Both verified and unmasked -> 雙認證安心標 shown
    useApp.setState({ verified: true });
    const view2 = render(
      <MemoryRouter initialEntries={[`/chat/${verifiedPartner.id}`]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("coach-stage-badge");
    expect(screen.getByTestId("mutual-verified-badge")).toBeInTheDocument();
    expect(screen.getByText(/雙認證安心標/)).toBeInTheDocument();
    view2.unmount();

    // 3. Blind locked match (<5 messages) hides mutual badge to preserve blind reveal suspense
    useApp.setState({
      verified: true,
      matches: [
        {
          personId: verifiedPartner.id,
          matchedAt: Date.now() - 3600_000,
          expiresAt: Date.now() + 20 * 3600_000,
          unread: 0,
          isBlind: true,
          blindMessagesCount: 2,
        },
      ],
      messagesByPerson: { [verifiedPartner.id]: [] },
    });
    render(
      <MemoryRouter initialEntries={[`/chat/${verifiedPartner.id}`]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("coach-stage-badge");
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("mutual-verified-badge")).not.toBeInTheDocument();
  });

  it("Profile uses server-side liveness challenge + private upload in Supabase cloud mode", async () => {
    vi.spyOn(backend, "isCloudConfigured").mockReturnValue(true);
    const challengeSpy = vi.spyOn(backend, "requestLivenessChallenge").mockResolvedValue({
      challengeId: "00000000-0000-4000-8000-000000000777",
      gesture: "heart",
      emoji: "🫶",
      labelZh: "比愛心手勢",
      labelEn: "Make a heart hand sign 🫶",
      challengeCode: "5588",
      bucket: "liveness-selfies",
      uploadPath: "cloud-user-1/00000000-0000-4000-8000-000000000777.jpg",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    const uploadSpy = vi
      .spyOn(backend, "uploadPrivateLivenessSelfie")
      .mockResolvedValue(undefined);
    const verifySpy = vi.spyOn(backend, "submitLivenessVerification").mockResolvedValue({
      verified: true,
      verifiedAt: "2026-12-13T01:30:00.000Z",
      trust: 96,
      confidence: 0.94,
      gesture: "heart",
      selfieDestroyed: true,
    });
    vi.spyOn(imageUpload, "compressImageToDataUrl").mockResolvedValue(
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/",
    );

    useApp.setState({
      authMode: "supabase",
      cloudUserId: "cloud-user-1",
      cloudEmail: "user@example.com",
      verified: false,
      trust: 89,
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /真人手勢驗證/ }));

    await waitFor(() => {
      expect(challengeSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/5588/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/模擬快速驗證/)).not.toBeInTheDocument();

    const fileInputs = container.querySelectorAll('input[type="file"][capture="user"]');
    expect(fileInputs).toHaveLength(1);
    const file = new File(["fake-jpeg"], "selfie.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInputs[0], { target: { files: [file] } });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(
        "cloud-user-1/00000000-0000-4000-8000-000000000777.jpg",
        expect.any(Blob),
      );
      expect(verifySpy).toHaveBeenCalledWith(
        "00000000-0000-4000-8000-000000000777",
        "cloud-user-1/00000000-0000-4000-8000-000000000777.jpg",
      );
    });

    expect(useApp.getState().verified).toBe(true);
    expect(useApp.getState().trust).toBe(96);
  });
});
