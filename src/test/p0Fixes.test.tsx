import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Wallet, getAddress, verifyMessage } from "ethers";
import PersonProfile from "@/pages/PersonProfile";
import Notifications from "@/pages/Notifications";
import Profile from "@/pages/Profile";
import Membership from "@/pages/Membership";
import { generateProfileIntro } from "@/lib/aiEngine";
import { buildSiweMessage } from "@/lib/siwe";
import { useApp } from "@/lib/store";
import {
  handleSiweAuth,
  type SiweAdminStore,
  type SiweNonceRow,
  type SiweProfileRow,
} from "../../supabase/functions/siwe-auth/index";

function createTestSiweStore(): SiweAdminStore {
  const nonces = new Map<string, SiweNonceRow>();
  const profiles = new Map<string, SiweProfileRow>();
  const emailsById = new Map<string, string>();
  let seq = 1;

  return {
    async getUserFromJwt() {
      return null;
    },
    async insertNonce(row) {
      nonces.set(row.nonce, { ...row, consumed_at: null });
    },
    async getNonce(nonce) {
      return nonces.get(nonce) ?? null;
    },
    async consumeNonce(nonce, consumedAt) {
      const existing = nonces.get(nonce);
      if (!existing || existing.consumed_at) return false;
      nonces.set(nonce, { ...existing, consumed_at: consumedAt });
      return true;
    },
    async findProfileByWallet(walletLower) {
      for (const p of profiles.values()) {
        if (p.wallet_address?.toLowerCase() === walletLower) return p;
      }
      return null;
    },
    async findUserEmailById(userId) {
      return emailsById.get(userId) ?? null;
    },
    async createOrFindWalletAuthUser({ email, walletAddress, nickname }) {
      for (const [id, e] of emailsById.entries()) {
        if (e.toLowerCase() === email.toLowerCase()) return { userId: id, email: e };
      }
      const userId = `wallet-user-${seq++}`;
      emailsById.set(userId, email);
      profiles.set(userId, { id: userId, wallet_address: walletAddress, nickname });
      return { userId, email };
    },
    async bindWalletToProfile({ userId, walletAddress, nickname }) {
      profiles.set(userId, { id: userId, wallet_address: walletAddress, nickname });
    },
    async generateMagicLinkToken(email) {
      return { tokenHash: `hash:${email}`, verificationType: "magiclink" };
    },
  };
}

describe("P0 Bug Fixes & Engineering Debt Regressions", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollTo) {
      HTMLElement.prototype.scrollTo = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("siwe-auth enforces default domain allowlist when allowedDomains is omitted", async () => {
    const wallet = new Wallet(
      "0x4444444444444444444444444444444444444444444444444444444444444444",
    );
    const store = createTestSiweStore();
    const verifySig = (msg: string, sig: string) => getAddress(verifyMessage(msg, sig));
    const nowMs = 1_765_000_000_000;

    // Phishing domain rejected with 403
    const evilNonceRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "nonce", address: wallet.address, purpose: "login" }),
      }),
      { store, now: () => nowMs, generateNonce: () => "evilnonce1234567" },
    );
    const evilNonce = (await evilNonceRes.json()) as {
      nonce: string;
      issuedAt: string;
      expiresAt: string;
    };
    const evilMsg = buildSiweMessage({
      domain: "evil.example",
      address: wallet.address,
      statement: "Sign in",
      uri: "https://evil.example",
      chainId: 1,
      nonce: evilNonce.nonce,
      issuedAt: evilNonce.issuedAt,
      expirationTime: evilNonce.expiresAt,
    });
    const evilSig = await wallet.signMessage(evilMsg);
    const evilRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", message: evilMsg, signature: evilSig }),
      }),
      { store, now: () => nowMs + 1000, verifySig },
    );
    expect(evilRes.status).toBe(403);

    // Allowed GitHub Pages host and localhost with port succeed with 200
    for (const domain of ["jhs59333.github.io", "localhost:4173"]) {
      const nonceRes = await handleSiweAuth(
        new Request("https://edge.local/siwe-auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "nonce", address: wallet.address, purpose: "login" }),
        }),
        { store, now: () => nowMs, generateNonce: () => `ok${domain.length}nonce12345` },
      );
      const nonceBody = (await nonceRes.json()) as {
        nonce: string;
        issuedAt: string;
        expiresAt: string;
      };
      const okMsg = buildSiweMessage({
        domain,
        address: wallet.address,
        statement: "Sign in to PurCC",
        uri: `https://${domain}/PurCC/`,
        chainId: 8453,
        nonce: nonceBody.nonce,
        issuedAt: nonceBody.issuedAt,
        expirationTime: nonceBody.expiresAt,
      });
      const okSig = await wallet.signMessage(okMsg);
      const okRes = await handleSiweAuth(
        new Request("https://edge.local/siwe-auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify", message: okMsg, signature: okSig }),
        }),
        { store, now: () => nowMs + 1000, verifySig },
      );
      expect(okRes.status).toBe(200);
    }
  });

  it("PersonProfile creates a match before navigating to Chat when clicking '喜歡並傳送訊息' on an unmatched person", async () => {
    expect(useApp.getState().matches.some((m) => m.personId === "p8")).toBe(false);

    render(
      <MemoryRouter initialEntries={["/person/p8"]}>
        <Routes>
          <Route path="/person/:id" element={<PersonProfile />} />
          <Route path="/chat/:id" element={<div data-testid="chat-route">chat</div>} />
        </Routes>
      </MemoryRouter>,
    );

    const btn = screen.getByRole("button", { name: /喜歡並傳送訊息/ });
    fireEvent.click(btn);

    expect(await screen.findByTestId("chat-route")).toBeInTheDocument();
    expect(useApp.getState().matches.some((m) => m.personId === "p8")).toBe(true);
  });

  it("Notifications displays empty state when there are no notifications", () => {
    useApp.setState({ notifications: [] });

    render(
      <MemoryRouter initialEntries={["/notifications"]}>
        <Routes>
          <Route path="/notifications" element={<Notifications />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("目前沒有任何通知 ✨")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "全部已讀" })).not.toBeInTheDocument();
  });

  it("Profile allows editing nickname in edit mode and persists to store", () => {
    useApp.setState({ stage: "app", nickname: "Alex" });

    render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /編輯/ }));
    const nicknameInput = screen.getByLabelText("暱稱");
    fireEvent.change(nicknameInput, { target: { value: "星光旅人" } });
    fireEvent.click(screen.getByRole("button", { name: /^完成$/ }));

    expect(useApp.getState().nickname).toBe("星光旅人");
  });

  it("Membership blocks simulated upgrade in Supabase cloud mode when no on-chain contract is deployed", () => {
    useApp.setState({ authMode: "supabase", plan: "Free" });

    render(
      <MemoryRouter initialEntries={["/membership"]}>
        <Routes>
          <Route path="/membership" element={<Membership />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Basic/ }));
    fireEvent.click(screen.getByRole("button", { name: /繼續結帳/ }));
    fireEvent.click(screen.getByRole("button", { name: /簽名並支付/ }));

    expect(useApp.getState().plan).toBe("Free");
  });

  it("generateProfileIntro returns localized Demo output without calling Edge Functions when allowEdge is false", async () => {
    const res = await generateProfileIntro({
      nickname: "測試者",
      tags: ["咖啡", "攝影"],
      toneIdx: 0,
      toneLabel: "溫柔真誠",
      activities: "大稻埕散步",
      lookingFor: "好聊的靈魂",
      about: "",
      lang: "zh",
      variant: 0,
      allowEdge: false,
    });

    expect(res.source).toBe("local");
    expect(res.oneLiner.length).toBeGreaterThan(0);
    expect(res.bio.length).toBeGreaterThan(0);
    expect(res.topics.length).toBeGreaterThanOrEqual(2);
  });
});
