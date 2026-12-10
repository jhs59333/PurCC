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

// Verified against contracts/PurCCMembership.sol ABI
export const SUBSCRIBED_TOPIC0 =
  "0xb3698556e6f2652484f41759f218567d6f9bd78ad5766b22f07a7e32d5508c94";
export const TIER_OF_SELECTOR = "0xc8f74bb8";
export const MEMBERSHIPS_SELECTOR = "0x73d98799";

export const DEFAULT_RPC_URLS: Record<number, string> = {
  1: "https://eth.llamarpc.com",
  8453: "https://mainnet.base.org",
  42161: "https://arb1.arbitrum.io/rpc",
  10: "https://mainnet.optimism.io",
  137: "https://polygon-rpc.com",
  11155111: "https://ethereum-sepolia-rpc.publicnode.com",
};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const TOPIC_WORD_RE = /^0x[0-9a-fA-F]{64}$/;

export type PlanTier = "Free" | "Basic" | "Premium";

export type TxReceiptLog = {
  address: string;
  topics: string[];
  data: string;
};

export type TxReceipt = {
  status?: string;
  logs?: TxReceiptLog[];
};

export type MembershipVerificationRecord = {
  user_id: string;
  wallet_address: string;
  chain_id: number;
  contract_address: string;
  tx_hash: string;
  tier: PlanTier;
  expires_at: string;
};

export type VerifyMembershipStore = {
  getUserFromJwt(jwt: string): Promise<{ id: string } | null>;
  getProfileWallet(userId: string): Promise<string | null>;
  findVerificationByTx(
    chainId: number,
    txHashLower: string,
  ): Promise<{ user_id: string } | null>;
  recordVerification(row: MembershipVerificationRecord): Promise<void>;
  updateProfileMembership(params: {
    userId: string;
    plan: PlanTier;
    planExpiresAtIso: string | null;
  }): Promise<void>;
};

export type VerifyMembershipDeps = {
  store?: VerifyMembershipStore;
  contractsByChain?: Record<number, string>;
  rpcUrlsByChain?: Record<number, string>;
  fetchFn?: typeof fetch;
  nowSec?: () => number;
};

export function tierNumberToPlan(tier: number): PlanTier {
  if (tier === 1) return "Basic";
  if (tier === 2) return "Premium";
  return "Free";
}

export function encodeAddressArg(address: string): string {
  return address.toLowerCase().slice(2).padStart(64, "0");
}

export function decodeSubscribedLog(log: TxReceiptLog): {
  userLower: string;
  tier: number;
  monthsAdded: number;
  newExpiresAt: number;
  paidWei: bigint;
} | null {
  if (!Array.isArray(log.topics) || log.topics.length < 2) return null;
  if (log.topics[0]?.toLowerCase() !== SUBSCRIBED_TOPIC0) return null;
  if (!TOPIC_WORD_RE.test(log.topics[1] ?? "")) return null;

  const userLower = `0x${log.topics[1].slice(26).toLowerCase()}`;
  const cleanData = (log.data ?? "").startsWith("0x") ? log.data.slice(2) : (log.data ?? "");
  if (cleanData.length < 256 || !/^[0-9a-fA-F]+$/.test(cleanData)) return null;

  const tier = Number(BigInt(`0x${cleanData.slice(0, 64)}`));
  const monthsAdded = Number(BigInt(`0x${cleanData.slice(64, 128)}`));
  const newExpiresAt = Number(BigInt(`0x${cleanData.slice(128, 192)}`));
  const paidWei = BigInt(`0x${cleanData.slice(192, 256)}`);

  return { userLower, tier, monthsAdded, newExpiresAt, paidWei };
}

export function decodeUintResult(hex: string): number {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!clean || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex uint256 response");
  }
  return Number(BigInt(`0x${clean}`));
}

export function decodeMembershipsResult(hex: string): { tier: number; expiresAt: number } {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length < 128 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid memberships() RPC response");
  }
  const tier = Number(BigInt(`0x${clean.slice(0, 64)}`));
  const expiresAt = Number(BigInt(`0x${clean.slice(64, 128)}`));
  return { tier, expiresAt };
}

function parseChainAddressMapEnv(raw: string | undefined): Record<number, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const chainId = Number(k);
      if (Number.isInteger(chainId) && typeof v === "string" && ADDRESS_RE.test(v.trim())) {
        out[chainId] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

function parseChainUrlMapEnv(raw: string | undefined): Record<number, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const chainId = Number(k);
      if (Number.isInteger(chainId) && typeof v === "string" && /^https?:\/\//i.test(v.trim())) {
        out[chainId] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function rpcRequest<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchFn: typeof fetch,
): Promise<T> {
  const res = await fetchFn(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    result?: T;
    error?: { message?: string; code?: number };
  };
  if (payload.error) {
    throw new Error(payload.error.message || `RPC error ${payload.error.code ?? ""}`);
  }
  return payload.result as T;
}

async function createSupabaseVerifyStore(): Promise<VerifyMembershipStore> {
  const url = getEnv("SUPABASE_URL");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const modName = "npm:@supabase/supabase-js@2";
  const { createClient } = (await import(
    /* @vite-ignore */ modName
  )) as {
    createClient: (u: string, k: string, opts?: Record<string, unknown>) => {
      auth: {
        getUser: (jwt: string) => Promise<{
          data: { user: { id: string } | null };
          error: { message: string } | null;
        }>;
      };
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, v: string | number) => {
            eq?: (col2: string, v2: string | number) => {
              maybeSingle: () => Promise<{
                data: Record<string, unknown> | null;
                error: { message: string } | null;
              }>;
            };
            maybeSingle: () => Promise<{
              data: Record<string, unknown> | null;
              error: { message: string } | null;
            }>;
          };
        };
        upsert: (
          val: Record<string, unknown>,
          opts?: { onConflict?: string },
        ) => Promise<{ error: { message: string } | null }>;
        update: (val: Record<string, unknown>) => {
          eq: (col: string, v: string) => Promise<{ error: { message: string } | null }>;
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
      return { id: data.user.id };
    },
    async getProfileWallet(userId) {
      const { data, error } = await admin
        .from("profiles")
        .select("wallet_address")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const addr = data?.wallet_address;
      return typeof addr === "string" && ADDRESS_RE.test(addr) ? addr : null;
    },
    async findVerificationByTx(chainId, txHashLower) {
      const chainFilter = admin
        .from("membership_verifications")
        .select("user_id")
        .eq("chain_id", chainId);
      if (!chainFilter.eq) return null;
      const { data, error } = await chainFilter.eq("tx_hash", txHashLower).maybeSingle();
      if (error) throw new Error(error.message);
      return data && typeof data.user_id === "string" ? { user_id: data.user_id } : null;
    },
    async recordVerification(row) {
      const { error } = await admin
        .from("membership_verifications")
        .upsert(row, { onConflict: "chain_id,tx_hash" });
      if (error) throw new Error(error.message);
    },
    async updateProfileMembership({ userId, plan, planExpiresAtIso }) {
      const { error } = await admin
        .from("profiles")
        .update({
          plan,
          plan_expires_at: planExpiresAtIso,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);
      if (error) throw new Error(error.message);
    },
  };
}

function getBearerJwt(req: Request): string | null {
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const jwt = authHeader.slice(7).trim();
  return jwt || null;
}

export async function handleVerifyMembership(
  req: Request,
  deps: VerifyMembershipDeps = {},
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const jwt = getBearerJwt(req);
  if (!jwt) {
    return jsonResponse({ error: "Missing Authorization bearer token" }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const chainId = Number(body.chainId);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    return jsonResponse({ error: "Invalid chainId" }, 400);
  }

  const txHashRaw = typeof body.txHash === "string" ? body.txHash.trim() : "";
  if (txHashRaw && !TX_HASH_RE.test(txHashRaw)) {
    return jsonResponse({ error: "Invalid txHash format" }, 400);
  }
  const txHashLower = txHashRaw ? txHashRaw.toLowerCase() : "";

  const contractsByChain =
    deps.contractsByChain ?? parseChainAddressMapEnv(getEnv("PURCC_MEMBERSHIP_CONTRACTS_JSON"));
  const contractAddr = contractsByChain[chainId];
  if (!contractAddr || !ADDRESS_RE.test(contractAddr)) {
    return jsonResponse(
      { error: "Membership contract not configured for this chain on server" },
      503,
    );
  }

  const rpcUrlsByChain = {
    ...DEFAULT_RPC_URLS,
    ...parseChainUrlMapEnv(getEnv("PURCC_RPC_URLS_JSON")),
    ...(deps.rpcUrlsByChain ?? {}),
  };
  const rpcUrl = rpcUrlsByChain[chainId];
  if (!rpcUrl) {
    return jsonResponse({ error: "Unsupported chain RPC" }, 400);
  }

  const store = deps.store ?? (await createSupabaseVerifyStore());
  const user = await store.getUserFromJwt(jwt);
  if (!user) {
    return jsonResponse({ error: "Unauthorized session" }, 401);
  }

  const boundWallet = await store.getProfileWallet(user.id);
  if (!boundWallet) {
    return jsonResponse(
      { error: "請先透過 SIWE 錢包簽名綁定地址，再進行鏈上會員驗算" },
      400,
    );
  }
  const boundWalletLower = boundWallet.toLowerCase();

  const reqWallet = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
  if (reqWallet && reqWallet.toLowerCase() !== boundWalletLower) {
    return jsonResponse({ error: "錢包地址與目前綁定的身份不符" }, 403);
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const nowSec = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();

  let txMatchedEvent: ReturnType<typeof decodeSubscribedLog> = null;
  if (txHashLower) {
    const existingClaim = await store.findVerificationByTx(chainId, txHashLower);
    if (existingClaim && existingClaim.user_id !== user.id) {
      return jsonResponse({ error: "此交易雜湊已由其他 PurCC 帳號完成驗算" }, 409);
    }

    const receipt = await rpcRequest<TxReceipt | null>(
      rpcUrl,
      "eth_getTransactionReceipt",
      [txHashLower],
      fetchFn,
    );
    if (!receipt) {
      return jsonResponse({ error: "鏈上尚未找到交易回執，請稍後重試" }, 409);
    }
    if (receipt.status !== "0x1") {
      return jsonResponse({ error: "鏈上交易執行失敗，無法開通會員" }, 422);
    }

    const contractLower = contractAddr.toLowerCase();
    for (const log of receipt.logs ?? []) {
      if (log.address?.toLowerCase() !== contractLower) continue;
      const decoded = decodeSubscribedLog(log);
      if (decoded && decoded.userLower === boundWalletLower) {
        txMatchedEvent = decoded;
        break;
      }
    }

    if (!txMatchedEvent) {
      return jsonResponse(
        { error: "交易回執中找不到符合此錢包與授權合約的 Subscribed 事件" },
        422,
      );
    }
  }

  const paddedAddr = encodeAddressArg(boundWalletLower);
  const [tierHex, membershipHex] = await Promise.all([
    rpcRequest<string>(
      rpcUrl,
      "eth_call",
      [{ to: contractAddr, data: `${TIER_OF_SELECTOR}${paddedAddr}` }, "latest"],
      fetchFn,
    ),
    rpcRequest<string>(
      rpcUrl,
      "eth_call",
      [{ to: contractAddr, data: `${MEMBERSHIPS_SELECTOR}${paddedAddr}` }, "latest"],
      fetchFn,
    ),
  ]);

  const activeTier = decodeUintResult(tierHex);
  const membershipState = decodeMembershipsResult(membershipHex);

  const effectiveActive = activeTier > 0 && membershipState.expiresAt > nowSec;
  const resolvedPlan: PlanTier = effectiveActive ? tierNumberToPlan(activeTier) : "Free";
  const resolvedExpiresAt = effectiveActive ? membershipState.expiresAt : null;
  const resolvedExpiresAtIso = resolvedExpiresAt
    ? new Date(resolvedExpiresAt * 1000).toISOString()
    : null;

  if (txMatchedEvent && resolvedPlan === "Free") {
    return jsonResponse(
      { error: "合約狀態尚未呈現有效會員（可能已到期或 RPC 節點尚未同步）" },
      409,
    );
  }

  if (txHashLower && txMatchedEvent && resolvedExpiresAtIso) {
    await store.recordVerification({
      user_id: user.id,
      wallet_address: boundWallet,
      chain_id: chainId,
      contract_address: contractAddr,
      tx_hash: txHashLower,
      tier: resolvedPlan,
      expires_at: resolvedExpiresAtIso,
    });
  }

  await store.updateProfileMembership({
    userId: user.id,
    plan: resolvedPlan,
    planExpiresAtIso: resolvedExpiresAtIso,
  });

  return jsonResponse({
    verified: true,
    plan: resolvedPlan,
    planExpiresAt: resolvedExpiresAt,
    walletAddress: boundWallet,
    chainId,
    txHash: txHashLower || null,
  });
}

const deno = getDenoRuntime();
if (deno?.serve) {
  deno.serve((req) =>
    handleVerifyMembership(req).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Membership verification failed";
      return jsonResponse({ error: msg }, 500);
    }),
  );
}
