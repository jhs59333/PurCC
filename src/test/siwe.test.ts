import { describe, expect, it } from "vitest";
import { Wallet, getAddress } from "ethers";
import {
  buildSiweMessage,
  createLocalNonce,
  parseSiweMessage,
  validateSiweConstraints,
  verifySiweSignature,
} from "@/lib/siwe";

describe("SIWE (EIP-4361) shared helper", () => {
  it("builds, parses, and cryptographically verifies a valid SIWE signature", async () => {
    const wallet = new Wallet(
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    );
    const nonce = createLocalNonce();
    const now = Date.now();
    const issuedAt = new Date(now).toISOString();
    const expirationTime = new Date(now + 10 * 60_000).toISOString();

    const message = buildSiweMessage({
      domain: "purcc.app",
      address: wallet.address.toLowerCase(),
      statement: "Sign in to PurCC — Verify your wallet.",
      uri: "https://purcc.app",
      version: "1",
      chainId: 8453,
      nonce,
      issuedAt,
      expirationTime,
    });

    const parsed = parseSiweMessage(message);
    expect(parsed).not.toBeNull();
    expect(parsed?.domain).toBe("purcc.app");
    expect(parsed?.address).toBe(getAddress(wallet.address));
    expect(parsed?.chainId).toBe(8453);
    expect(parsed?.nonce).toBe(nonce);

    const signature = await wallet.signMessage(message);
    const verified = await verifySiweSignature({
      message,
      signature,
      expected: {
        domain: "purcc.app",
        uri: "https://purcc.app",
        address: wallet.address,
        nonce,
        chainId: 8453,
        nowMs: now + 1000,
      },
    });

    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.recoveredAddress).toBe(getAddress(wallet.address));
    }
  });

  it("rejects mismatched signer, domain mismatch, expired message, and malformed payloads", async () => {
    const signerA = new Wallet(
      "0x2222222222222222222222222222222222222222222222222222222222222222",
    );
    const signerB = new Wallet(
      "0x3333333333333333333333333333333333333333333333333333333333333333",
    );
    const now = Date.now();
    const nonce = createLocalNonce();

    const msg = buildSiweMessage({
      domain: "purcc.app",
      address: signerA.address,
      uri: "https://purcc.app",
      chainId: 1,
      nonce,
      issuedAt: new Date(now - 60_000).toISOString(),
      expirationTime: new Date(now + 60_000).toISOString(),
    });

    // Signed by wrong wallet
    const wrongSig = await signerB.signMessage(msg);
    const mismatchRes = await verifySiweSignature({
      message: msg,
      signature: wrongSig,
      expected: { domain: "purcc.app", nonce, nowMs: now },
    });
    expect(mismatchRes).toEqual({ ok: false, reason: "Signature signer mismatch" });

    // Valid signature but expired
    const goodSig = await signerA.signMessage(msg);
    const expiredRes = await verifySiweSignature({
      message: msg,
      signature: goodSig,
      expected: { domain: "purcc.app", nonce, nowMs: now + 120_000 },
    });
    expect(expiredRes).toEqual({ ok: false, reason: "SIWE message expired" });

    // Domain constraint mismatch
    const parsed = parseSiweMessage(msg)!;
    expect(validateSiweConstraints(parsed, { domain: "evil.example" })).toEqual({
      ok: false,
      reason: "Domain mismatch",
    });

    // Malformed header
    expect(parseSiweMessage("hello world")).toBeNull();
  });
});
