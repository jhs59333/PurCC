import { getAddress, isAddress, verifyMessage } from "ethers";

export type SiweFields = {
  domain: string;
  address: string;
  statement?: string;
  uri: string;
  version?: "1";
  chainId: number;
  nonce: string;
  issuedAt?: string;
  expirationTime?: string;
  notBefore?: string;
  requestId?: string;
};

export type ParsedSiweMessage = {
  domain: string;
  address: string;
  statement?: string;
  uri: string;
  version: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime?: string;
  notBefore?: string;
  requestId?: string;
};

export type SiweValidationOptions = {
  domain?: string;
  uri?: string;
  address?: string;
  nonce?: string;
  chainId?: number;
  nowMs?: number;
  maxClockSkewMs?: number;
};

export type SiweVerifyResult =
  | { ok: true; fields: ParsedSiweMessage; recoveredAddress: string }
  | { ok: false; reason: string };

const NONCE_RE = /^[A-Za-z0-9]{8,128}$/;
const HEADER_SUFFIX = " wants you to sign in with your Ethereum account:";

export function createLocalNonce(byteLength = 16): string {
  const size = Math.max(8, Math.min(64, Math.floor(byteLength)));
  const bytes = new Uint8Array(size);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < size; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function buildSiweMessage(fields: SiweFields): string {
  const domain = fields.domain.trim();
  if (!domain || /\s/.test(domain)) {
    throw new Error("Invalid SIWE domain");
  }
  if (!isAddress(fields.address)) {
    throw new Error("Invalid Ethereum address");
  }
  const address = getAddress(fields.address);

  const uri = fields.uri.trim();
  if (!uri) {
    throw new Error("Invalid SIWE uri");
  }

  const version = fields.version ?? "1";
  if (version !== "1") {
    throw new Error("Unsupported SIWE version");
  }

  if (!Number.isInteger(fields.chainId) || fields.chainId <= 0) {
    throw new Error("Invalid SIWE chainId");
  }

  const nonce = fields.nonce.trim();
  if (!NONCE_RE.test(nonce)) {
    throw new Error("Invalid SIWE nonce");
  }

  const issuedAt = (fields.issuedAt ?? new Date().toISOString()).trim();
  if (Number.isNaN(Date.parse(issuedAt))) {
    throw new Error("Invalid SIWE issuedAt");
  }

  const lines: string[] = [
    `${domain}${HEADER_SUFFIX}`,
    address,
    "",
  ];

  const statement = fields.statement?.replace(/\r?\n/g, " ").trim();
  if (statement) {
    lines.push(statement);
    lines.push("");
  }

  lines.push(`URI: ${uri}`);
  lines.push(`Version: ${version}`);
  lines.push(`Chain ID: ${fields.chainId}`);
  lines.push(`Nonce: ${nonce}`);
  lines.push(`Issued At: ${issuedAt}`);

  if (fields.expirationTime) {
    if (Number.isNaN(Date.parse(fields.expirationTime))) {
      throw new Error("Invalid SIWE expirationTime");
    }
    lines.push(`Expiration Time: ${fields.expirationTime.trim()}`);
  }
  if (fields.notBefore) {
    if (Number.isNaN(Date.parse(fields.notBefore))) {
      throw new Error("Invalid SIWE notBefore");
    }
    lines.push(`Not Before: ${fields.notBefore.trim()}`);
  }
  if (fields.requestId?.trim()) {
    lines.push(`Request ID: ${fields.requestId.trim()}`);
  }

  return lines.join("\n");
}

export function parseSiweMessage(raw: string): ParsedSiweMessage | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  if (lines.length < 8) return null;

  const headerLine = lines[0];
  if (!headerLine.endsWith(HEADER_SUFFIX)) return null;
  const domain = headerLine.slice(0, -HEADER_SUFFIX.length).trim();
  if (!domain || /\s/.test(domain)) return null;

  const rawAddress = lines[1]?.trim() ?? "";
  if (!isAddress(rawAddress)) return null;
  const address = getAddress(rawAddress);

  if (lines[2] !== "") return null;

  let idx = 3;
  let statement: string | undefined;
  if (lines[idx] !== undefined && !lines[idx].startsWith("URI: ")) {
    const stmtLines: string[] = [];
    while (idx < lines.length && lines[idx] !== "") {
      stmtLines.push(lines[idx]);
      idx++;
    }
    statement = stmtLines.join("\n").trim() || undefined;
    if (lines[idx] !== "") return null;
    idx++;
  }

  const kv = new Map<string, string>();
  for (; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!line) continue;
    const colon = line.indexOf(": ");
    if (colon <= 0) return null;
    const key = line.slice(0, colon);
    const val = line.slice(colon + 2).trim();
    if (!val || kv.has(key)) return null;
    kv.set(key, val);
  }

  const uri = kv.get("URI");
  const version = kv.get("Version");
  const chainIdRaw = kv.get("Chain ID");
  const nonce = kv.get("Nonce");
  const issuedAt = kv.get("Issued At");

  if (!uri || !version || !chainIdRaw || !nonce || !issuedAt) return null;
  if (!/^\d+$/.test(chainIdRaw)) return null;
  const chainId = Number(chainIdRaw);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) return null;
  if (!NONCE_RE.test(nonce)) return null;
  if (Number.isNaN(Date.parse(issuedAt))) return null;

  const expirationTime = kv.get("Expiration Time");
  if (expirationTime !== undefined && Number.isNaN(Date.parse(expirationTime))) {
    return null;
  }
  const notBefore = kv.get("Not Before");
  if (notBefore !== undefined && Number.isNaN(Date.parse(notBefore))) {
    return null;
  }
  const requestId = kv.get("Request ID");

  return {
    domain,
    address,
    statement,
    uri,
    version,
    chainId,
    nonce,
    issuedAt,
    expirationTime,
    notBefore,
    requestId,
  };
}

export function validateSiweConstraints(
  parsed: ParsedSiweMessage,
  expected: SiweValidationOptions = {},
): { ok: true } | { ok: false; reason: string } {
  if (parsed.version !== "1") {
    return { ok: false, reason: "Unsupported SIWE version" };
  }

  if (expected.domain && parsed.domain.toLowerCase() !== expected.domain.toLowerCase()) {
    return { ok: false, reason: "Domain mismatch" };
  }

  if (expected.uri && parsed.uri !== expected.uri) {
    return { ok: false, reason: "URI mismatch" };
  }

  if (expected.address) {
    if (!isAddress(expected.address)) {
      return { ok: false, reason: "Invalid expected address" };
    }
    if (getAddress(expected.address) !== parsed.address) {
      return { ok: false, reason: "Address mismatch" };
    }
  }

  if (expected.nonce && parsed.nonce !== expected.nonce) {
    return { ok: false, reason: "Nonce mismatch" };
  }

  if (expected.chainId !== undefined && parsed.chainId !== expected.chainId) {
    return { ok: false, reason: "Chain ID mismatch" };
  }

  const nowMs = expected.nowMs ?? Date.now();
  const maxSkewMs = expected.maxClockSkewMs ?? 5 * 60_000;

  const issuedAtMs = Date.parse(parsed.issuedAt);
  if (Number.isNaN(issuedAtMs) || issuedAtMs > nowMs + maxSkewMs) {
    return { ok: false, reason: "Invalid or future Issued At timestamp" };
  }

  if (parsed.notBefore) {
    const nbfMs = Date.parse(parsed.notBefore);
    if (Number.isNaN(nbfMs) || nbfMs > nowMs + maxSkewMs) {
      return { ok: false, reason: "SIWE message not yet valid" };
    }
  }

  if (parsed.expirationTime) {
    const expMs = Date.parse(parsed.expirationTime);
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      return { ok: false, reason: "SIWE message expired" };
    }
  }

  return { ok: true };
}

export async function verifySiweSignature(params: {
  message: string;
  signature: string;
  expected?: SiweValidationOptions;
}): Promise<SiweVerifyResult> {
  const parsed = parseSiweMessage(params.message);
  if (!parsed) {
    return { ok: false, reason: "Malformed EIP-4361 message" };
  }

  const constraintResult = validateSiweConstraints(parsed, params.expected);
  if (!constraintResult.ok) {
    return {
      ok: false,
      reason: "reason" in constraintResult ? constraintResult.reason : "Invalid SIWE constraints",
    };
  }

  if (typeof params.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(params.signature.trim())) {
    return { ok: false, reason: "Invalid signature format" };
  }

  try {
    const recovered = getAddress(verifyMessage(params.message, params.signature.trim()));
    if (recovered !== parsed.address) {
      return { ok: false, reason: "Signature signer mismatch" };
    }
    return { ok: true, fields: parsed, recoveredAddress: recovered };
  } catch {
    return { ok: false, reason: "Signature verification failed" };
  }
}
