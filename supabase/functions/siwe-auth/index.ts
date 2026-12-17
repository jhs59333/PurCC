type DenoRuntime = {
  env?: { get(key: string): string | undefined };
  serve?: (handler: (req: Request) => Response | Promise<Response>) => void;
};

function getDenoRuntime(): DenoRuntime | undefined {
  return (globalThis as { Deno?: DenoRuntime }).Deno;
}

function getEnv(key: string): string | undefined {
  return getDenoRuntime()?.env?.get(key);
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/;
const NONCE_RE = /^[A-Za-z0-9]{8,128}$/;
const HEADER_SUFFIX = " wants you to sign in with your Ethereum account:";

export type ParsedSiwePayload = {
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
};

export function parseSiwePayload(raw: string): ParsedSiwePayload | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  if (lines.length < 8) return null;

  const headerLine = lines[0];
  if (!headerLine.endsWith(HEADER_SUFFIX)) return null;
  const domain = headerLine.slice(0, -HEADER_SUFFIX.length).trim();
  if (!domain || /\s/.test(domain)) return null;

  const address = lines[1]?.trim() ?? "";
  if (!ADDRESS_RE.test(address)) return null;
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
  if (version !== "1" || !/^\d+$/.test(chainIdRaw)) return null;
  const chainId = Number(chainIdRaw);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) return null;
  if (!NONCE_RE.test(nonce) || Number.isNaN(Date.parse(issuedAt))) return null;

  const expirationTime = kv.get("Expiration Time");
  if (expirationTime !== undefined && Number.isNaN(Date.parse(expirationTime))) return null;
  const notBefore = kv.get("Not Before");
  if (notBefore !== undefined && Number.isNaN(Date.parse(notBefore))) return null;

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
  };
}

export type SiweNonceRow = {
  nonce: string;
  address: string | null;
  user_id: string | null;
  purpose: "login" | "bind";
  issued_at: string;
  expires_at: string;
  consumed_at: string | null;
};

export type SiweProfileRow = {
  id: string;
  wallet_address: string | null;
  nickname?: string;
};

export type SiweAdminStore = {
  getUserFromJwt(jwt: string): Promise<{ id: string; email?: string | null } | null>;
  insertNonce(row: {
    nonce: string;
    address: string | null;
    user_id: string | null;
    purpose: "login" | "bind";
    issued_at: string;
    expires_at: string;
  }): Promise<void>;
  getNonce(nonce: string): Promise<SiweNonceRow | null>;
  consumeNonce(nonce: string, consumedAt: string): Promise<boolean>;
  findProfileByWallet(walletLower: string): Promise<SiweProfileRow | null>;
  findUserEmailById(userId: string): Promise<string | null>;
  createOrFindWalletAuthUser(params: {
    email: string;
    walletAddress: string;
    nickname?: string;
  }): Promise<{ userId: string; email: string }>;
  bindWalletToProfile(params: {
    userId: string;
    walletAddress: string;
    nickname?: string;
  }): Promise<void>;
  generateMagicLinkToken(email: string): Promise<{
    tokenHash: string;
    verificationType: "magiclink";
  }>;
};

export type SiweAuthDeps = {
  store?: SiweAdminStore;
  verifySig?: (message: string, signature: string) => Promise<string> | string;
  now?: () => number;
  generateNonce?: () => string;
  allowedDomains?: string[];
};

function defaultGenerateNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function defaultVerifySignature(message: string, signature: string): Promise<string> {
  const ethersMod = (await import("ethers")) as unknown as {
    verifyMessage: (msg: string, sig: string) => string;
    getAddress: (addr: string) => string;
  };
  return ethersMod.getAddress(ethersMod.verifyMessage(message, signature));
}

async function createSupabaseAdminStore(): Promise<SiweAdminStore> {
  const url = getEnv("SUPABASE_URL");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const { createClient } = (await import("@supabase/supabase-js")) as unknown as {
    createClient: (u: string, k: string, opts?: Record<string, unknown>) => {
      auth: {
        getUser: (jwt: string) => Promise<{
          data: { user: { id: string; email?: string | null } | null };
          error: { message: string } | null;
        }>;
        admin: {
          getUserById: (id: string) => Promise<{
            data: { user: { id: string; email?: string | null } | null };
            error: { message: string } | null;
          }>;
          createUser: (attrs: Record<string, unknown>) => Promise<{
            data: { user: { id: string; email?: string | null } | null };
            error: { message: string } | null;
          }>;
          listUsers: (opts: { page: number; perPage: number }) => Promise<{
            data: { users: Array<{ id: string; email?: string | null }> } | null;
            error: { message: string } | null;
          }>;
          generateLink: (opts: { type: "magiclink"; email: string }) => Promise<{
            data: { properties?: { hashed_token?: string } } | null;
            error: { message: string } | null;
          }>;
        };
      };
      from: (table: string) => {
        insert: (val: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
        upsert: (
          val: Record<string, unknown>,
          opts?: { onConflict?: string },
        ) => Promise<{ error: { message: string } | null }>;
        update: (val: Record<string, unknown>) => {
          eq: (col: string, v: string) => {
            is: (col2: string, v2: null) => {
              select: (cols: string) => {
                maybeSingle: () => Promise<{
                  data: Record<string, unknown> | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
        };
        select: (cols: string) => {
          eq: (col: string, v: string) => {
            maybeSingle: () => Promise<{
              data: Record<string, unknown> | null;
              error: { message: string } | null;
            }>;
          };
          ilike: (col: string, v: string) => {
            maybeSingle: () => Promise<{
              data: Record<string, unknown> | null;
              error: { message: string } | null;
            }>;
          };
        };
      };
    };
  };

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    async getUserFromJwt(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      if (error || !data.user) return null;
      return { id: data.user.id, email: data.user.email ?? null };
    },
    async insertNonce(row) {
      const { error } = await admin.from("siwe_nonces").insert(row);
      if (error) throw new Error(error.message);
    },
    async getNonce(nonce) {
      const { data, error } = await admin
        .from("siwe_nonces")
        .select("nonce, address, user_id, purpose, issued_at, expires_at, consumed_at")
        .eq("nonce", nonce)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as SiweNonceRow | null) ?? null;
    },
    async consumeNonce(nonce, consumedAt) {
      const { data, error } = await admin
        .from("siwe_nonces")
        .update({ consumed_at: consumedAt })
        .eq("nonce", nonce)
        .is("consumed_at", null)
        .select("nonce")
        .maybeSingle();
      if (error) throw new Error(error.message);
      return Boolean(data);
    },
    async findProfileByWallet(walletLower) {
      const { data, error } = await admin
        .from("profiles")
        .select("id, wallet_address, nickname")
        .ilike("wallet_address", walletLower)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as SiweProfileRow | null) ?? null;
    },
    async findUserEmailById(userId) {
      const { data, error } = await admin.auth.admin.getUserById(userId);
      if (error || !data.user?.email) return null;
      return data.user.email;
    },
    async createOrFindWalletAuthUser({ email, walletAddress, nickname }) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: {
          wallet_address: walletAddress,
          auth_provider: "siwe",
          ...(nickname ? { nickname } : {}),
        },
      });
      if (!error && data.user) {
        return { userId: data.user.id, email: data.user.email ?? email };
      }

      let matched: { id: string; email?: string } | undefined;
      for (let page = 1; page <= 50; page++) {
        const listed = await admin.auth.admin.listUsers({ page, perPage: 200 });
        const users = listed.data?.users ?? [];
        matched = users.find(
          (u) => u.email?.toLowerCase() === email.toLowerCase(),
        );
        if (matched || users.length < 200) break;
      }
      if (!matched) {
        throw new Error(error?.message || "Failed to provision wallet auth user");
      }
      return { userId: matched.id, email: matched.email ?? email };
    },
    async bindWalletToProfile({ userId, walletAddress, nickname }) {
      const payload: Record<string, unknown> = {
        id: userId,
        wallet_address: walletAddress,
        updated_at: new Date().toISOString(),
      };
      if (nickname) payload.nickname = nickname;
      const { error } = await admin.from("profiles").upsert(payload, { onConflict: "id" });
      if (error) throw new Error(error.message);
    },
    async generateMagicLinkToken(email) {
      const { data, error } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const tokenHash = data?.properties?.hashed_token;
      if (error || !tokenHash) {
        throw new Error(error?.message || "Failed to generate magiclink token");
      }
      return { tokenHash, verificationType: "magiclink" };
    },
  };
}

function getBearerJwt(req: Request): string | null {
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const jwt = authHeader.slice(7).trim();
  return jwt || null;
}

export async function handleSiweAuth(req: Request, deps: SiweAuthDeps = {}): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const action = body.action;
  if (action !== "nonce" && action !== "verify") {
    return jsonResponse({ error: "Invalid action; expected nonce or verify" }, 400);
  }

  const nowMs = (deps.now ?? Date.now)();
  const store = deps.store ?? (await createSupabaseAdminStore());

  if (action === "nonce") {
    const purpose = body.purpose === "bind" ? "bind" : "login";
    const rawAddress = typeof body.address === "string" ? body.address.trim() : "";
    if (rawAddress && !ADDRESS_RE.test(rawAddress)) {
      return jsonResponse({ error: "Invalid Ethereum address" }, 400);
    }

    let callerUserId: string | null = null;
    const jwt = getBearerJwt(req);
    if (jwt) {
      const user = await store.getUserFromJwt(jwt);
      if (user) callerUserId = user.id;
    }

    if (purpose === "bind" && !callerUserId) {
      return jsonResponse({ error: "Authentication required to bind wallet" }, 401);
    }

    const nonce = (deps.generateNonce ?? defaultGenerateNonce)();
    const issuedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 10 * 60_000).toISOString();

    await store.insertNonce({
      nonce,
      address: rawAddress ? rawAddress.toLowerCase() : null,
      user_id: callerUserId,
      purpose,
      issued_at: issuedAt,
      expires_at: expiresAt,
    });

    return jsonResponse({ nonce, issuedAt, expiresAt, purpose });
  }

  // action === "verify"
  const message = typeof body.message === "string" ? body.message : "";
  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  const nickname =
    typeof body.nickname === "string" && body.nickname.trim()
      ? body.nickname.trim().slice(0, 32)
      : undefined;

  if (!message || !SIGNATURE_RE.test(signature)) {
    return jsonResponse({ error: "Missing SIWE message or valid signature" }, 400);
  }

  const parsed = parseSiwePayload(message);
  if (!parsed) {
    return jsonResponse({ error: "Malformed EIP-4361 message" }, 400);
  }

  const envDomains = (getEnv("ALLOWED_SIWE_DOMAINS") ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const DEFAULT_ALLOWED_SIWE_DOMAINS = [
    "purcc.app",
    "jhs59333.github.io",
    "localhost",
    "127.0.0.1",
  ];
  const normalizeDomainHost = (domain: string) =>
    domain.trim().toLowerCase().replace(/:\d+$/, "");
  const allowedHosts = (
    deps.allowedDomains?.length
      ? deps.allowedDomains
      : envDomains.length
        ? envDomains
        : DEFAULT_ALLOWED_SIWE_DOMAINS
  ).map(normalizeDomainHost);
  if (!allowedHosts.includes(normalizeDomainHost(parsed.domain))) {
    return jsonResponse({ error: "SIWE domain not allowed" }, 403);
  }

  const issuedAtMs = Date.parse(parsed.issuedAt);
  if (Number.isNaN(issuedAtMs) || issuedAtMs > nowMs + 5 * 60_000) {
    return jsonResponse({ error: "Invalid SIWE Issued At timestamp" }, 400);
  }
  if (parsed.notBefore && Date.parse(parsed.notBefore) > nowMs + 5 * 60_000) {
    return jsonResponse({ error: "SIWE message not yet valid" }, 400);
  }
  if (parsed.expirationTime && Date.parse(parsed.expirationTime) <= nowMs) {
    return jsonResponse({ error: "SIWE message expired" }, 401);
  }

  const nonceRow = await store.getNonce(parsed.nonce);
  if (!nonceRow) {
    return jsonResponse({ error: "Unknown SIWE nonce" }, 401);
  }
  if (nonceRow.consumed_at) {
    return jsonResponse({ error: "SIWE nonce already used" }, 401);
  }
  if (Date.parse(nonceRow.expires_at) <= nowMs) {
    return jsonResponse({ error: "SIWE nonce expired" }, 401);
  }
  if (nonceRow.address && nonceRow.address.toLowerCase() !== parsed.address.toLowerCase()) {
    return jsonResponse({ error: "Nonce does not match wallet address" }, 401);
  }

  const verifySig = deps.verifySig ?? defaultVerifySignature;
  let recovered: string;
  try {
    recovered = await verifySig(message, signature);
  } catch {
    return jsonResponse({ error: "Invalid Ethereum signature" }, 401);
  }

  if (!ADDRESS_RE.test(recovered) || recovered.toLowerCase() !== parsed.address.toLowerCase()) {
    return jsonResponse({ error: "Signature signer mismatch" }, 401);
  }

  const consumed = await store.consumeNonce(parsed.nonce, new Date(nowMs).toISOString());
  if (!consumed) {
    return jsonResponse({ error: "SIWE nonce already consumed" }, 401);
  }

  const walletLower = recovered.toLowerCase();
  const existingProfile = await store.findProfileByWallet(walletLower);

  // Bind mode: attach wallet to currently authenticated account
  if (nonceRow.purpose === "bind") {
    const jwt = getBearerJwt(req);
    const callerUser = jwt ? await store.getUserFromJwt(jwt) : null;
    if (!callerUser || (nonceRow.user_id && nonceRow.user_id !== callerUser.id)) {
      return jsonResponse({ error: "Authenticated session mismatch for wallet bind" }, 401);
    }
    if (existingProfile && existingProfile.id !== callerUser.id) {
      return jsonResponse({ error: "此錢包地址已綁定另一個 PurCC 帳號" }, 409);
    }

    await store.bindWalletToProfile({
      userId: callerUser.id,
      walletAddress: recovered,
    });

    return jsonResponse({
      mode: "bind",
      userId: callerUser.id,
      walletAddress: recovered,
    });
  }

  // Login mode: resolve existing bound account or create deterministic wallet shadow account
  let targetUserId: string;
  let targetEmail: string | null = null;

  if (existingProfile) {
    targetUserId = existingProfile.id;
    targetEmail = await store.findUserEmailById(existingProfile.id);
    if (!targetEmail) {
      return jsonResponse({ error: "Bound profile missing auth user email" }, 500);
    }
  } else {
    const shadowEmail = `${walletLower}@wallet.purcc.local`;
    const created = await store.createOrFindWalletAuthUser({
      email: shadowEmail,
      walletAddress: recovered,
      nickname,
    });
    targetUserId = created.userId;
    targetEmail = created.email;
    await store.bindWalletToProfile({
      userId: targetUserId,
      walletAddress: recovered,
      nickname,
    });
  }

  const link = await store.generateMagicLinkToken(targetEmail);
  return jsonResponse({
    mode: "login",
    userId: targetUserId,
    walletAddress: recovered,
    email: targetEmail,
    tokenHash: link.tokenHash,
    verificationType: link.verificationType,
  });
}

const deno = getDenoRuntime();
if (deno?.serve) {
  deno.serve((req) =>
    handleSiweAuth(req).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "SIWE authentication error";
      return jsonResponse({ error: msg }, 500);
    }),
  );
}
