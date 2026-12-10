import { describe, expect, it } from "vitest";
import { AbiCoder, Interface, Wallet, getAddress, verifyMessage } from "ethers";
import { MEMBERSHIP_ABI } from "@/lib/contract";
import { buildSiweMessage } from "@/lib/siwe";
import {
  handleSiweAuth,
  type SiweAdminStore,
  type SiweNonceRow,
  type SiweProfileRow,
} from "../../supabase/functions/siwe-auth/index";
import {
  MEMBERSHIPS_SELECTOR,
  SUBSCRIBED_TOPIC0,
  TIER_OF_SELECTOR,
  decodeMembershipsResult,
  decodeSubscribedLog,
  handleVerifyMembership,
  type MembershipVerificationRecord,
  type VerifyMembershipStore,
} from "../../supabase/functions/verify-membership/index";

function createInMemorySiweStore(seed?: {
  usersByJwt?: Record<string, { id: string; email?: string | null }>;
  profiles?: SiweProfileRow[];
  emailsById?: Record<string, string>;
}): {
  store: SiweAdminStore;
  nonces: Map<string, SiweNonceRow>;
  profiles: Map<string, SiweProfileRow>;
} {
  const nonces = new Map<string, SiweNonceRow>();
  const profiles = new Map<string, SiweProfileRow>(
    (seed?.profiles ?? []).map((p) => [p.id, p]),
  );
  const emailsById = new Map<string, string>(Object.entries(seed?.emailsById ?? {}));
  let seq = 1;

  const store: SiweAdminStore = {
    async getUserFromJwt(jwt) {
      return seed?.usersByJwt?.[jwt] ?? null;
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
      const prev = profiles.get(userId);
      profiles.set(userId, {
        id: userId,
        wallet_address: walletAddress,
        nickname: nickname ?? prev?.nickname,
      });
    },
    async generateMagicLinkToken(email) {
      return { tokenHash: `hash:${email}`, verificationType: "magiclink" };
    },
  };

  return { store, nonces, profiles };
}

describe("Web3 Edge Functions (siwe-auth & verify-membership)", () => {
  it("siwe-auth verifies EIP-4361 login, enforces single-use nonce replay guard, and handles wallet binding conflicts", async () => {
    const wallet = new Wallet(
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    );
    let nowMs = 1_765_000_000_000;
    const { store, profiles } = createInMemorySiweStore({
      usersByJwt: {
        "jwt-email-user": { id: "email-user-1", email: "alice@example.com" },
        "jwt-other-user": { id: "other-user-2", email: "bob@example.com" },
      },
      emailsById: {
        "email-user-1": "alice@example.com",
        "other-user-2": "bob@example.com",
      },
    });
    const verifySig = (msg: string, sig: string) => getAddress(verifyMessage(msg, sig));

    // 1. Issue nonce for SIWE login
    const nonceRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "nonce", address: wallet.address, purpose: "login" }),
      }),
      { store, now: () => nowMs, generateNonce: () => "deadbeef12345678" },
    );
    expect(nonceRes.status).toBe(200);
    const nonceBody = (await nonceRes.json()) as {
      nonce: string;
      issuedAt: string;
      expiresAt: string;
    };
    expect(nonceBody.nonce).toBe("deadbeef12345678");

    const message = buildSiweMessage({
      domain: "purcc.app",
      address: wallet.address,
      statement: "Sign in to PurCC",
      uri: "https://purcc.app",
      chainId: 8453,
      nonce: nonceBody.nonce,
      issuedAt: nonceBody.issuedAt,
      expirationTime: nonceBody.expiresAt,
    });
    const signature = await wallet.signMessage(message);

    // 2. Verify login -> issues shadow email magiclink token & binds profile wallet
    const verifyRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", message, signature, nickname: "Web3Nova" }),
      }),
      { store, verifySig, now: () => nowMs + 1000, allowedDomains: ["purcc.app"] },
    );
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as {
      mode: string;
      walletAddress: string;
      tokenHash: string;
    };
    expect(verifyBody.mode).toBe("login");
    expect(verifyBody.walletAddress).toBe(getAddress(wallet.address));
    expect(verifyBody.tokenHash).toContain("@wallet.purcc.local");

    // 3. Replay with same nonce must fail with 401
    const replayRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", message, signature }),
      }),
      { store, verifySig, now: () => nowMs + 2000 },
    );
    expect(replayRes.status).toBe(401);

    // 4. Bind mode succeeds for unbound wallet, and returns 409 if second user tries to bind same wallet
    const bindWallet = new Wallet(
      "0x2222222222222222222222222222222222222222222222222222222222222222",
    );
    const bindNonceRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-email-user",
        },
        body: JSON.stringify({ action: "nonce", address: bindWallet.address, purpose: "bind" }),
      }),
      { store, now: () => nowMs, generateNonce: () => "bindnonce00000001" },
    );
    const bindNonce = (await bindNonceRes.json()) as {
      nonce: string;
      issuedAt: string;
      expiresAt: string;
    };
    const bindMsg = buildSiweMessage({
      domain: "purcc.app",
      address: bindWallet.address,
      uri: "https://purcc.app",
      chainId: 8453,
      nonce: bindNonce.nonce,
      issuedAt: bindNonce.issuedAt,
      expirationTime: bindNonce.expiresAt,
    });
    const bindSig = await bindWallet.signMessage(bindMsg);
    const bindOk = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-email-user",
        },
        body: JSON.stringify({ action: "verify", message: bindMsg, signature: bindSig }),
      }),
      { store, verifySig, now: () => nowMs + 1000 },
    );
    expect(bindOk.status).toBe(200);
    expect(profiles.get("email-user-1")?.wallet_address).toBe(getAddress(bindWallet.address));

    // Another user tries to bind same wallet -> 409
    const conflictNonceRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-other-user",
        },
        body: JSON.stringify({ action: "nonce", address: bindWallet.address, purpose: "bind" }),
      }),
      { store, now: () => nowMs, generateNonce: () => "bindnonce00000002" },
    );
    const conflictNonce = (await conflictNonceRes.json()) as {
      nonce: string;
      issuedAt: string;
      expiresAt: string;
    };
    const conflictMsg = buildSiweMessage({
      domain: "purcc.app",
      address: bindWallet.address,
      uri: "https://purcc.app",
      chainId: 8453,
      nonce: conflictNonce.nonce,
      issuedAt: conflictNonce.issuedAt,
      expirationTime: conflictNonce.expiresAt,
    });
    const conflictSig = await bindWallet.signMessage(conflictMsg);
    const conflictRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-other-user",
        },
        body: JSON.stringify({ action: "verify", message: conflictMsg, signature: conflictSig }),
      }),
      { store, verifySig, now: () => nowMs + 1000 },
    );
    expect(conflictRes.status).toBe(409);

    // Expired nonce test
    nowMs += 20 * 60_000;
    const staleNonceRes = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "nonce", address: wallet.address, purpose: "login" }),
      }),
      { store, now: () => nowMs - 15 * 60_000, generateNonce: () => "expirednonce12345" },
    );
    const staleNonce = (await staleNonceRes.json()) as { nonce: string; issuedAt: string };
    const staleMsg = buildSiweMessage({
      domain: "purcc.app",
      address: wallet.address,
      uri: "https://purcc.app",
      chainId: 1,
      nonce: staleNonce.nonce,
      issuedAt: staleNonce.issuedAt,
    });
    const staleSig = await wallet.signMessage(staleMsg);
    const staleVerify = await handleSiweAuth(
      new Request("https://edge.local/siwe-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", message: staleMsg, signature: staleSig }),
      }),
      { store, verifySig, now: () => nowMs },
    );
    expect(staleVerify.status).toBe(401);
  });

  it("verify-membership ABI selectors match PurCCMembership and verifies receipt + on-chain state", async () => {
    const iface = new Interface(MEMBERSHIP_ABI);
    expect(SUBSCRIBED_TOPIC0).toBe(iface.getEvent("Subscribed")?.topicHash);
    expect(TIER_OF_SELECTOR).toBe(iface.getFunction("tierOf")?.selector);
    expect(MEMBERSHIPS_SELECTOR).toBe(iface.getFunction("memberships")?.selector);

    const boundWallet = new Wallet(
      "0x3333333333333333333333333333333333333333333333333333333333333333",
    ).address;
    const contractAddr = "0x9999999999999999999999999999999999999999";
    const txHash = "0x" + "ab".repeat(32);
    const nowSec = 1_765_000_000;
    const futureExp = nowSec + 30 * 86400;

    const coder = AbiCoder.defaultAbiCoder();
    const encodedData = coder.encode(
      ["uint8", "uint256", "uint64", "uint256"],
      [2, 1, futureExp, 5_000_000_000_000_000n],
    );
    const encodedTopicUser = coder.encode(["address"], [boundWallet]);
    const membershipsHex = coder.encode(["uint8", "uint64"], [2, futureExp]);
    const tierOfHex = coder.encode(["uint8"], [2]);

    const decodedLog = decodeSubscribedLog({
      address: contractAddr,
      topics: [SUBSCRIBED_TOPIC0, encodedTopicUser],
      data: encodedData,
    });
    expect(decodedLog?.tier).toBe(2);
    expect(decodedLog?.newExpiresAt).toBe(futureExp);
    expect(decodeMembershipsResult(membershipsHex)).toEqual({ tier: 2, expiresAt: futureExp });

    const verifications = new Map<string, MembershipVerificationRecord>();
    const profilePlans = new Map<string, { plan: string; planExpiresAtIso: string | null }>();
    const walletsByUser = new Map<string, string>([
      ["user-1", boundWallet],
      [
        "user-2",
        new Wallet("0x4444444444444444444444444444444444444444444444444444444444444444")
          .address,
      ],
    ]);

    const store: VerifyMembershipStore = {
      async getUserFromJwt(jwt) {
        if (jwt === "jwt-1") return { id: "user-1" };
        if (jwt === "jwt-2") return { id: "user-2" };
        return null;
      },
      async getProfileWallet(userId) {
        return walletsByUser.get(userId) ?? null;
      },
      async findVerificationByTx(chainId, txHashLower) {
        const rec = verifications.get(`${chainId}:${txHashLower}`);
        return rec ? { user_id: rec.user_id } : null;
      },
      async recordVerification(row) {
        verifications.set(`${row.chain_id}:${row.tx_hash}`, row);
      },
      async updateProfileMembership({ userId, plan, planExpiresAtIso }) {
        profilePlans.set(userId, { plan, planExpiresAtIso });
      },
    };

    const mockFetch: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        method: string;
        params: Array<{ data?: string } | string>;
      };
      if (payload.method === "eth_getTransactionReceipt") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              status: "0x1",
              logs: [
                {
                  address: contractAddr,
                  topics: [SUBSCRIBED_TOPIC0, encodedTopicUser],
                  data: encodedData,
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (payload.method === "eth_call") {
        const callObj = payload.params[0] as { data: string };
        const result = callObj.data.startsWith(TIER_OF_SELECTOR) ? tierOfHex : membershipsHex;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "unknown method" } }), {
        status: 400,
      });
    };

    // 1. Valid Premium tx verification updates profile + ledger
    const okRes = await handleVerifyMembership(
      new Request("https://edge.local/verify-membership", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-1",
        },
        body: JSON.stringify({ chainId: 8453, txHash, walletAddress: boundWallet }),
      }),
      {
        store,
        contractsByChain: { 8453: contractAddr },
        rpcUrlsByChain: { 8453: "https://rpc.mock.local" },
        fetchFn: mockFetch,
        nowSec: () => nowSec,
      },
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      verified: boolean;
      plan: string;
      planExpiresAt: number;
    };
    expect(okBody.verified).toBe(true);
    expect(okBody.plan).toBe("Premium");
    expect(okBody.planExpiresAt).toBe(futureExp);
    expect(profilePlans.get("user-1")?.plan).toBe("Premium");
    expect(verifications.get(`8453:${txHash}`)?.user_id).toBe("user-1");

    // 2. Second user trying to replay user-1's txHash gets 409 conflict
    const replayRes = await handleVerifyMembership(
      new Request("https://edge.local/verify-membership", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-2",
        },
        body: JSON.stringify({ chainId: 8453, txHash }),
      }),
      {
        store,
        contractsByChain: { 8453: contractAddr },
        rpcUrlsByChain: { 8453: "https://rpc.mock.local" },
        fetchFn: mockFetch,
        nowSec: () => nowSec,
      },
    );
    expect(replayRes.status).toBe(409);

    // 3. Reverted / mismatched receipt event rejected with 422
    const revertedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "0x0", logs: [] },
        }),
        { status: 200 },
      );
    const failRes = await handleVerifyMembership(
      new Request("https://edge.local/verify-membership", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-2",
        },
        body: JSON.stringify({ chainId: 8453, txHash: "0x" + "cd".repeat(32) }),
      }),
      {
        store,
        contractsByChain: { 8453: contractAddr },
        rpcUrlsByChain: { 8453: "https://rpc.mock.local" },
        fetchFn: revertedFetch,
        nowSec: () => nowSec,
      },
    );
    expect(failRes.status).toBe(422);
  });
});
