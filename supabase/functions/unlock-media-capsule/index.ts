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

export const PRIVATE_CAPSULES_BUCKET = "private-capsules";
export const SIGNED_URL_TTL_SEC = 120;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaCapsuleRecord = {
  id: string;
  match_id: string;
  owner_id: string;
  media_type: "photo" | "voice";
  storage_path: string;
  caption: string;
  duration_sec: number | null;
  required_turns: number;
  unlocked_at: string | null;
  created_at: string;
};

export type MatchParticipants = {
  id: string;
  user_a: string;
  user_b: string;
};

export type UnlockCapsuleStore = {
  getUserFromJwt(jwt: string): Promise<{ id: string } | null>;
  getCapsuleAndMatch(capsuleId: string): Promise<{
    capsule: MediaCapsuleRecord;
    match: MatchParticipants;
  } | null>;
  getMatchUserTurnCounts(
    matchId: string,
    userA: string,
    userB: string,
  ): Promise<{ countA: number; countB: number }>;
  markCapsuleUnlocked(capsuleId: string, unlockedAtIso: string): Promise<void>;
  createSignedUrl(storagePath: string, expiresInSec: number): Promise<string | null>;
};

export type UnlockCapsuleDeps = {
  store?: UnlockCapsuleStore;
  nowMs?: () => number;
};

async function createSupabaseCapsuleStore(): Promise<UnlockCapsuleStore> {
  const url = getEnv("SUPABASE_URL");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const { createClient } = (await import("@supabase/supabase-js")) as unknown as {
    createClient: (u: string, k: string, opts?: Record<string, unknown>) => {
      auth: {
        getUser: (jwt: string) => Promise<{
          data: { user: { id: string } | null };
          error: { message: string } | null;
        }>;
      };
      storage: {
        from: (bucket: string) => {
          createSignedUrl: (
            path: string,
            expiresIn: number,
          ) => Promise<{
            data: { signedUrl: string } | null;
            error: { message: string } | null;
          }>;
        };
      };
      from: (table: string) => {
        select: (
          cols: string,
          opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean },
        ) => {
          eq: (col: string, v: string) => {
            maybeSingle: () => Promise<{
              data: Record<string, unknown> | null;
              error: { message: string } | null;
            }>;
            eq: (col2: string, v2: string) => Promise<{
              count: number | null;
              error: { message: string } | null;
            }>;
            limit: (n: number) => Promise<{
              data: Array<{ sender_id?: unknown }> | null;
              error: { message: string } | null;
            }>;
          };
        };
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
    async getCapsuleAndMatch(capsuleId) {
      const { data: capRow, error: capErr } = await admin
        .from("media_capsules")
        .select("*")
        .eq("id", capsuleId)
        .maybeSingle();
      if (capErr) throw new Error(capErr.message);
      if (!capRow) return null;

      const matchId = typeof capRow.match_id === "string" ? capRow.match_id : "";
      if (!matchId) return null;

      const { data: matchRow, error: matchErr } = await admin
        .from("matches")
        .select("id, user_a, user_b")
        .eq("id", matchId)
        .maybeSingle();
      if (matchErr) throw new Error(matchErr.message);
      if (!matchRow) return null;

      return {
        capsule: capRow as unknown as MediaCapsuleRecord,
        match: matchRow as unknown as MatchParticipants,
      };
    },
    async getMatchUserTurnCounts(matchId, userA, userB) {
      const [resA, resB] = await Promise.all([
        admin
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("match_id", matchId)
          .eq("sender_id", userA),
        admin
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("match_id", matchId)
          .eq("sender_id", userB),
      ]);
      if (resA.error) throw new Error(resA.error.message);
      if (resB.error) throw new Error(resB.error.message);
      return { countA: resA.count ?? 0, countB: resB.count ?? 0 };
    },
    async markCapsuleUnlocked(capsuleId, unlockedAtIso) {
      const { error } = await admin
        .from("media_capsules")
        .update({ unlocked_at: unlockedAtIso })
        .eq("id", capsuleId);
      if (error) throw new Error(error.message);
    },
    async createSignedUrl(storagePath, expiresInSec) {
      const { data, error } = await admin.storage
        .from(PRIVATE_CAPSULES_BUCKET)
        .createSignedUrl(storagePath, expiresInSec);
      if (error || !data?.signedUrl) return null;
      return data.signedUrl;
    },
  };
}

function getBearerJwt(req: Request): string | null {
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const jwt = authHeader.slice(7).trim();
  return jwt || null;
}

export async function handleUnlockMediaCapsule(
  req: Request,
  deps: UnlockCapsuleDeps = {},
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

  const capsuleId = typeof body.capsuleId === "string" ? body.capsuleId.trim() : "";
  if (!UUID_RE.test(capsuleId)) {
    return jsonResponse({ error: "Invalid capsuleId" }, 400);
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const store = deps.store ?? (await createSupabaseCapsuleStore());

  const caller = await store.getUserFromJwt(jwt);
  if (!caller) {
    return jsonResponse({ error: "Unauthorized session" }, 401);
  }

  const found = await store.getCapsuleAndMatch(capsuleId);
  if (!found) {
    return jsonResponse({ error: "Media capsule not found" }, 404);
  }

  const { capsule, match } = found;
  if (caller.id !== match.user_a && caller.id !== match.user_b) {
    return jsonResponse({ error: "Forbidden: caller is not a match participant" }, 403);
  }

  const { countA, countB } = await store.getMatchUserTurnCounts(
    match.id,
    match.user_a,
    match.user_b,
  );
  const myCount = caller.id === match.user_a ? countA : countB;
  const partnerCount = caller.id === match.user_a ? countB : countA;
  const mutualTurns = Math.min(countA, countB);
  const isOwner = caller.id === capsule.owner_id;
  const unlocked = isOwner || mutualTurns >= capsule.required_turns;

  if (!unlocked) {
    return jsonResponse(
      {
        unlocked: false,
        mutualTurns,
        requiredTurns: capsule.required_turns,
        myCount,
        partnerCount,
        error: `雙方各傳送至少 ${capsule.required_turns} 句對話即可解鎖（目前雙方最低 ${mutualTurns}/${capsule.required_turns} 句）`,
      },
      403,
    );
  }

  let unlockedAt = capsule.unlocked_at;
  if (!isOwner && !unlockedAt) {
    await store.markCapsuleUnlocked(capsule.id, nowIso);
    unlockedAt = nowIso;
  }

  const signedUrl = await store.createSignedUrl(capsule.storage_path, SIGNED_URL_TTL_SEC);
  if (!signedUrl) {
    return jsonResponse({ error: "無法簽發短效解鎖連結，請稍後重試" }, 500);
  }

  return jsonResponse({
    unlocked: true,
    capsuleId: capsule.id,
    mediaType: capsule.media_type,
    caption: capsule.caption,
    durationSec: capsule.duration_sec,
    signedUrl,
    expiresInSec: SIGNED_URL_TTL_SEC,
    expiresAt: new Date(nowMs + SIGNED_URL_TTL_SEC * 1000).toISOString(),
    mutualTurns,
    requiredTurns: capsule.required_turns,
    unlockedAt,
  });
}

const deno = getDenoRuntime();
if (deno?.serve) {
  deno.serve((req) =>
    handleUnlockMediaCapsule(req).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Capsule unlock failed";
      return jsonResponse({ error: msg }, 500);
    }),
  );
}
