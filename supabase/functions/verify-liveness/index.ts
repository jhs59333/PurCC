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

export const LIVENESS_BUCKET = "liveness-selfies";
const CHALLENGE_TTL_MS = 5 * 60_000;
const MIN_SELFIE_BYTES = 512;
const MAX_SELFIE_BYTES = 5 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_STORAGE_PATH_RE = /^[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/;

export type LivenessGesture = "peace" | "heart" | "thumbs_up";

export const LIVENESS_GESTURES: Record<
  LivenessGesture,
  { emoji: string; labelZh: string; labelEn: string; promptHint: string }
> = {
  peace: {
    emoji: "✌️",
    labelZh: "比出 V 手勢",
    labelEn: "Show a Peace sign ✌️",
    promptHint: "a visible peace/victory V-sign with index and middle fingers raised",
  },
  heart: {
    emoji: "🫶",
    labelZh: "比愛心手勢",
    labelEn: "Make a heart hand sign 🫶",
    promptHint: "a heart gesture formed with hands or fingers (two-hand heart or finger heart)",
  },
  thumbs_up: {
    emoji: "👍",
    labelZh: "比出讚手勢",
    labelEn: "Give a thumbs-up 👍",
    promptHint: "a clear thumbs-up gesture with thumb raised upward",
  },
};

const GESTURE_KEYS: LivenessGesture[] = ["peace", "heart", "thumbs_up"];

export type LivenessChallengeRow = {
  id: string;
  user_id: string;
  gesture: LivenessGesture;
  challenge_code: string;
  storage_path: string | null;
  status: "pending" | "passed" | "failed" | "expired";
  confidence: number | null;
  provider: string | null;
  failure_reason: string | null;
  selfie_deleted_at: string | null;
  created_at: string;
  expires_at: string;
  verified_at: string | null;
};

export type VisionVerifyResult = {
  configured: boolean;
  passed: boolean;
  isLiveHuman: boolean;
  detectedGesture: string;
  confidence: number;
  reason?: string;
  provider: string;
};

export type VerifyLivenessStore = {
  getUserFromJwt(jwt: string): Promise<{ id: string } | null>;
  listExpiredWithSelfie(nowIso: string): Promise<Array<{ id: string; storage_path: string; status: string }>>;
  markExpiredSelfieCleaned(id: string, cleanedAtIso: string, prevStatus: string): Promise<void>;
  insertChallenge(row: {
    user_id: string;
    gesture: LivenessGesture;
    challenge_code: string;
    expires_at: string;
  }): Promise<LivenessChallengeRow>;
  getChallenge(id: string): Promise<LivenessChallengeRow | null>;
  updateChallenge(id: string, patch: Partial<LivenessChallengeRow>): Promise<void>;
  downloadSelfie(storagePath: string): Promise<Uint8Array | null>;
  deleteSelfie(storagePath: string): Promise<void>;
  getProfileTrust(userId: string): Promise<number | null>;
  markProfileVerified(params: {
    userId: string;
    verifiedAtIso: string;
    trust: number;
  }): Promise<void>;
};

export type VisionVerifier = (params: {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  expectedGesture: LivenessGesture;
  challengeCode: string;
}) => Promise<VisionVerifyResult>;

export type VerifyLivenessDeps = {
  store?: VerifyLivenessStore;
  visionVerifier?: VisionVerifier;
  nowMs?: () => number;
  pickGesture?: () => LivenessGesture;
  generateCode?: () => string;
};

export function detectImageMimeFromMagicBytes(
  bytes: Uint8Array,
): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function defaultPickGesture(): LivenessGesture {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return GESTURE_KEYS[buf[0] % GESTURE_KEYS.length];
}

function defaultGenerateCode(): string {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return String(1000 + (buf[0] % 9000));
}

function parseVisionJson(rawText: string, provider: string): VisionVerifyResult {
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    return {
      configured: true,
      passed: false,
      isLiveHuman: false,
      detectedGesture: "unknown",
      confidence: 0,
      reason: "AI Vision 未回傳有效 JSON 結果",
      provider,
    };
  }
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const confidence =
      typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(1, parsed.confidence))
        : 0;
    return {
      configured: true,
      passed: Boolean(parsed.passed),
      isLiveHuman: Boolean(parsed.isLiveHuman),
      detectedGesture:
        typeof parsed.detectedGesture === "string" ? parsed.detectedGesture : "none",
      confidence,
      reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
      provider,
    };
  } catch {
    return {
      configured: true,
      passed: false,
      isLiveHuman: false,
      detectedGesture: "unknown",
      confidence: 0,
      reason: "AI Vision JSON 解析失敗",
      provider,
    };
  }
}

async function defaultVisionVerifier(params: {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  expectedGesture: LivenessGesture;
  challengeCode: string;
}): Promise<VisionVerifyResult> {
  const gestureInfo = LIVENESS_GESTURES[params.expectedGesture];
  const prompt = [
    `You are a strict anti-spoofing liveness verifier for PurCC.`,
    `Inspect this selfie photo carefully and check TWO things:`,
    `1) isLiveHuman: Is this a real live person taking a selfie (NOT a screen-of-screen photo, printed photo, cartoon/anime, blank wall, or blurry obscured object)?`,
    `2) detectedGesture: Is the person clearly performing the expected gesture "${params.expectedGesture}" (${gestureInfo.promptHint})?`,
    `Output ONLY valid JSON with no markdown:`,
    `{"passed":boolean,"isLiveHuman":boolean,"detectedGesture":"peace"|"heart"|"thumbs_up"|"none","confidence":number,"reason":"short Traditional Chinese explanation"}`,
    `Set passed=true ONLY if isLiveHuman=true AND detectedGesture === "${params.expectedGesture}" AND confidence >= 0.72.`,
  ].join("\n");

  const base64 = bytesToBase64(params.bytes);
  const geminiKey = getEnv("GEMINI_API_KEY");
  if (geminiKey) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: params.mimeType, data: base64 } },
              ],
            },
          ],
          generationConfig: {
            response_mime_type: "application/json",
            temperature: 0.1,
          },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Gemini Vision HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return parseVisionJson(text, "gemini-2.5-flash");
  }

  const openaiKey = getEnv("OPENAI_API_KEY");
  if (openaiKey) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:${params.mimeType};base64,${base64}` },
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI Vision HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content ?? "";
    return parseVisionJson(text, "openai-gpt-4o-mini");
  }

  const lovableKey = getEnv("LOVABLE_API_KEY");
  if (lovableKey) {
    const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${lovableKey}`,
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        temperature: 0.1,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:${params.mimeType};base64,${base64}` },
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Lovable Vision HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content ?? "";
    return parseVisionJson(text, "lovable-vision");
  }

  return {
    configured: false,
    passed: false,
    isLiveHuman: false,
    detectedGesture: "none",
    confidence: 0,
    reason: "伺服器端尚未設定 AI Vision 金鑰（GEMINI_API_KEY / OPENAI_API_KEY）",
    provider: "unconfigured",
  };
}

async function createSupabaseLivenessStore(): Promise<VerifyLivenessStore> {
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
          download: (path: string) => Promise<{
            data: Blob | null;
            error: { message: string } | null;
          }>;
          remove: (paths: string[]) => Promise<{ error: { message: string } | null }>;
        };
      };
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, v: string) => {
            maybeSingle: () => Promise<{
              data: Record<string, unknown> | null;
              error: { message: string } | null;
            }>;
          };
          not: (col: string, op: string, v: null) => {
            lte: (col2: string, v2: string) => {
              limit: (n: number) => Promise<{
                data: Array<Record<string, unknown>> | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
        insert: (val: Record<string, unknown>) => {
          select: (cols: string) => {
            single: () => Promise<{
              data: Record<string, unknown> | null;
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
    async listExpiredWithSelfie(nowIso) {
      const { data, error } = await admin
        .from("liveness_challenges")
        .select("id, storage_path, status")
        .not("storage_path", "is", null)
        .lte("expires_at", nowIso)
        .limit(20);
      if (error || !data) return [];
      return data.filter(
        (r): r is { id: string; storage_path: string; status: string } =>
          typeof r.id === "string" &&
          typeof r.storage_path === "string" &&
          typeof r.status === "string",
      );
    },
    async markExpiredSelfieCleaned(id, cleanedAtIso, prevStatus) {
      const patch: Record<string, unknown> = {
        storage_path: null,
        selfie_deleted_at: cleanedAtIso,
      };
      if (prevStatus === "pending") patch.status = "expired";
      await admin.from("liveness_challenges").update(patch).eq("id", id);
    },
    async insertChallenge(row) {
      const { data, error } = await admin
        .from("liveness_challenges")
        .insert(row)
        .select("*")
        .single();
      if (error || !data) {
        throw new Error(error?.message || "Failed to create liveness challenge");
      }
      return data as unknown as LivenessChallengeRow;
    },
    async getChallenge(id) {
      const { data, error } = await admin
        .from("liveness_challenges")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as unknown as LivenessChallengeRow | null) ?? null;
    },
    async updateChallenge(id, patch) {
      const { error } = await admin
        .from("liveness_challenges")
        .update(patch as Record<string, unknown>)
        .eq("id", id);
      if (error) throw new Error(error.message);
    },
    async downloadSelfie(storagePath) {
      const { data, error } = await admin.storage.from(LIVENESS_BUCKET).download(storagePath);
      if (error || !data) return null;
      const ab = await data.arrayBuffer();
      return new Uint8Array(ab);
    },
    async deleteSelfie(storagePath) {
      await admin.storage.from(LIVENESS_BUCKET).remove([storagePath]);
    },
    async getProfileTrust(userId) {
      const { data, error } = await admin
        .from("profiles")
        .select("trust")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return typeof data?.trust === "number" ? data.trust : null;
    },
    async markProfileVerified({ userId, verifiedAtIso, trust }) {
      const { error } = await admin
        .from("profiles")
        .update({
          verified: true,
          verified_at: verifiedAtIso,
          trust,
          updated_at: verifiedAtIso,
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

async function purgeExpiredSelfies(store: VerifyLivenessStore, nowIso: string): Promise<void> {
  try {
    const expired = await store.listExpiredWithSelfie(nowIso);
    for (const row of expired) {
      await store.deleteSelfie(row.storage_path).catch(() => {});
      await store.markExpiredSelfieCleaned(row.id, nowIso, row.status).catch(() => {});
    }
  } catch {
    // opportunistic TTL cleanup must never crash challenge/verify path
  }
}

export async function handleVerifyLiveness(
  req: Request,
  deps: VerifyLivenessDeps = {},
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

  const action = body.action;
  if (action !== "challenge" && action !== "verify") {
    return jsonResponse({ error: "Invalid action; expected challenge or verify" }, 400);
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const store = deps.store ?? (await createSupabaseLivenessStore());

  const user = await store.getUserFromJwt(jwt);
  if (!user) {
    return jsonResponse({ error: "Unauthorized session" }, 401);
  }

  await purgeExpiredSelfies(store, nowIso);

  if (action === "challenge") {
    const gesture = (deps.pickGesture ?? defaultPickGesture)();
    const challengeCode = (deps.generateCode ?? defaultGenerateCode)();
    const expiresAt = new Date(nowMs + CHALLENGE_TTL_MS).toISOString();

    const row = await store.insertChallenge({
      user_id: user.id,
      gesture,
      challenge_code: challengeCode,
      expires_at: expiresAt,
    });

    const meta = LIVENESS_GESTURES[gesture];
    return jsonResponse({
      challengeId: row.id,
      gesture,
      emoji: meta.emoji,
      labelZh: meta.labelZh,
      labelEn: meta.labelEn,
      challengeCode,
      bucket: LIVENESS_BUCKET,
      uploadPath: `${user.id}/${row.id}.jpg`,
      expiresAt: row.expires_at,
    });
  }

  // action === "verify"
  const challengeId = typeof body.challengeId === "string" ? body.challengeId.trim() : "";
  const storagePath = typeof body.storagePath === "string" ? body.storagePath.trim() : "";

  if (!UUID_RE.test(challengeId)) {
    return jsonResponse({ error: "Invalid challengeId" }, 400);
  }

  if (
    !storagePath ||
    storagePath.includes("..") ||
    !SAFE_STORAGE_PATH_RE.test(storagePath) ||
    !storagePath.startsWith(`${user.id}/`)
  ) {
    return jsonResponse({ error: "Forbidden selfie storagePath" }, 403);
  }

  const challenge = await store.getChallenge(challengeId);
  if (!challenge || challenge.user_id !== user.id) {
    await store.deleteSelfie(storagePath).catch(() => {});
    return jsonResponse({ error: "Liveness challenge not found" }, 404);
  }

  if (challenge.status !== "pending") {
    await store.deleteSelfie(storagePath).catch(() => {});
    return jsonResponse({ error: "此活體挑戰已完成或已失效，請重新領取手勢" }, 409);
  }

  if (Date.parse(challenge.expires_at) <= nowMs) {
    await store.deleteSelfie(storagePath).catch(() => {});
    await store.updateChallenge(challenge.id, {
      status: "expired",
      storage_path: null,
      selfie_deleted_at: nowIso,
    });
    return jsonResponse({ error: "活體手勢挑戰已超過 5 分鐘效期，請重新取得手勢" }, 410);
  }

  await store.updateChallenge(challenge.id, { storage_path: storagePath });

  let bytes: Uint8Array | null = null;
  try {
    bytes = await store.downloadSelfie(storagePath);
    if (!bytes) {
      await store.updateChallenge(challenge.id, {
        status: "failed",
        failure_reason: "找不到私密自拍檔案",
        storage_path: null,
        selfie_deleted_at: nowIso,
      });
      return jsonResponse({ error: "私密 Bucket 中找不到對應的自拍影像，請重新上傳" }, 400);
    }

    if (bytes.length < MIN_SELFIE_BYTES || bytes.length > MAX_SELFIE_BYTES) {
      await store.updateChallenge(challenge.id, {
        status: "failed",
        failure_reason: "影像檔案大小不符規定",
        storage_path: null,
        selfie_deleted_at: nowIso,
      });
      return jsonResponse(
        {
          verified: false,
          error: "影像大小需介於 512 bytes 至 5MB 之間",
          selfieDestroyed: true,
        },
        422,
      );
    }

    const mimeType = detectImageMimeFromMagicBytes(bytes);
    if (!mimeType) {
      await store.updateChallenge(challenge.id, {
        status: "failed",
        failure_reason: "非有效的 JPEG/PNG/WebP 影像檔案",
        storage_path: null,
        selfie_deleted_at: nowIso,
      });
      return jsonResponse(
        {
          verified: false,
          error: "影像格式驗證失敗（僅接受 JPEG / PNG / WebP）",
          selfieDestroyed: true,
        },
        422,
      );
    }

    const vision = await (deps.visionVerifier ?? defaultVisionVerifier)({
      bytes,
      mimeType,
      expectedGesture: challenge.gesture,
      challengeCode: challenge.challenge_code,
    });

    if (!vision.configured) {
      await store.updateChallenge(challenge.id, {
        status: "failed",
        provider: vision.provider,
        failure_reason: vision.reason ?? "Vision key missing",
        storage_path: null,
        selfie_deleted_at: nowIso,
      });
      return jsonResponse(
        {
          verified: false,
          error: vision.reason ?? "伺服器 AI Vision 服務尚未設定",
          selfieDestroyed: true,
        },
        503,
      );
    }

    const gestureMatched =
      vision.passed &&
      vision.isLiveHuman &&
      vision.confidence >= 0.72 &&
      vision.detectedGesture === challenge.gesture;

    if (!gestureMatched) {
      const reason =
        vision.reason ||
        (!vision.isLiveHuman
          ? "未偵測到清晰真人臉部與活體特徵"
          : `偵測到的手勢與指定手勢 (${LIVENESS_GESTURES[challenge.gesture].emoji}) 不符`);

      await store.updateChallenge(challenge.id, {
        status: "failed",
        confidence: vision.confidence,
        provider: vision.provider,
        failure_reason: reason,
        storage_path: null,
        selfie_deleted_at: nowIso,
      });

      return jsonResponse(
        {
          verified: false,
          error: reason,
          detectedGesture: vision.detectedGesture,
          confidence: vision.confidence,
          selfieDestroyed: true,
        },
        422,
      );
    }

    const currentTrust = await store.getProfileTrust(user.id);
    const nextTrust = Math.min(99, Math.max(currentTrust ?? 85, 85) + 7);

    await store.markProfileVerified({
      userId: user.id,
      verifiedAtIso: nowIso,
      trust: nextTrust,
    });

    await store.updateChallenge(challenge.id, {
      status: "passed",
      confidence: vision.confidence,
      provider: vision.provider,
      failure_reason: null,
      storage_path: null,
      selfie_deleted_at: nowIso,
      verified_at: nowIso,
    });

    return jsonResponse({
      verified: true,
      verifiedAt: nowIso,
      trust: nextTrust,
      confidence: vision.confidence,
      gesture: challenge.gesture,
      selfieDestroyed: true,
    });
  } finally {
    // Always destroy the original private selfie immediately after verification attempt
    await store.deleteSelfie(storagePath).catch(() => {});
  }
}

const deno = getDenoRuntime();
if (deno?.serve) {
  deno.serve((req) =>
    handleVerifyLiveness(req).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Liveness verification failed";
      return jsonResponse({ error: msg }, 500);
    }),
  );
}
