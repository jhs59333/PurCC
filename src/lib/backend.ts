import { supabase } from "@/integrations/supabase/client";
import type { Json, Tables, TablesInsert } from "@/integrations/supabase/types";
import type {
  IcebreakerCardPayload,
  IcebreakerChoice,
  IcebreakerContext,
} from "@/lib/aiEngine";
import type { ReplyPaceSignal, ReplyPaceTier } from "@/lib/matching";
import { PEOPLE, type Person } from "@/lib/mock";
import type {
  ChatMsg,
  CloudFeedDelta,
  CloudMatchEvent,
  CloudMediaCapsuleEvent,
  CloudPostInviteEvent,
  DiscoverMode,
  FeedPost,
  MatchRecord,
  MediaCapsule,
  MediaCapsuleType,
  PlanTier,
  PostInvite,
  PostInviteStatus,
  PostQuote,
  PresenceActivity,
  SwipeKind,
  UserPresence,
} from "@/lib/store";

const FALLBACK_COLORS = [
  "from-violet-400 to-fuchsia-400",
  "from-pink-400 to-rose-400",
  "from-indigo-400 to-purple-400",
  "from-amber-300 to-pink-400",
  "from-emerald-300 to-cyan-400",
  "from-sky-400 to-violet-400",
];
const FALLBACK_AVATARS = ["🌸", "🦊", "🌙", "☕️", "🎨", "🍓", "🪐", "🐱"];

function hashIndex(id: string, mod: number): number {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum * 31 + id.charCodeAt(i)) >>> 0;
  return sum % mod;
}

export function isCloudConfigured(): boolean {
  return Boolean(
    import.meta.env.VITE_SUPABASE_URL &&
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  );
}

export function profileRowToPerson(row: Tables<"profiles">): Person {
  const fallbackPhoto = PEOPLE[hashIndex(row.id, PEOPLE.length)]?.photo ?? PEOPLE[0].photo;
  const primaryPhoto = row.avatar_url || row.photo_urls?.[0] || fallbackPhoto;
  return {
    id: row.id,
    name: row.nickname || "PurCCer",
    age: row.age || 25,
    city: row.city || "台北",
    mbti: row.mbti || "INFJ",
    bio: row.bio || "來到 PurCC 認識新朋友 💜",
    warmth: row.warmth ?? 82,
    tags: row.tags?.length ? row.tags : ["咖啡控", "旅行"],
    prompt: {
      q: row.prompt_q || "週末的完美畫面",
      a: row.prompt_a || "咖啡 + 一本書 + 雨聲",
    },
    avatar: FALLBACK_AVATARS[hashIndex(row.id, FALLBACK_AVATARS.length)],
    photo: primaryPhoto,
    color: FALLBACK_COLORS[hashIndex(row.id, FALLBACK_COLORS.length)],
    verified: !!row.verified,
    trust: row.trust ?? 85,
  };
}

// ---------- Auth ----------

export async function signUpWithEmail(email: string, password: string, nickname?: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: nickname ? { nickname } : undefined,
      emailRedirectTo: typeof window !== "undefined" ? window.location.origin : undefined,
    },
  });
  if (error) throw error;
  return {
    user: data.user,
    session: data.session,
    needsEmailConfirm: !!data.user && !data.session,
  };
}

export async function signInWithEmail(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { user: data.user, session: data.session };
}

export async function signOutCloud() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function getCloudSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

// ---------- Storage ----------

export async function uploadMediaToStorage(
  bucket: "photos" | "voice-notes",
  userId: string,
  fileOrBlob: Blob,
  ext = "jpg",
): Promise<string | null> {
  if (!isCloudConfigured() || !userId) return null;
  const path = `${userId}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, fileOrBlob, {
    upsert: true,
    contentType: fileOrBlob.type || undefined,
  });
  if (error) {
    console.warn("Storage upload fallback:", error.message);
    return null;
  }
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

// ---------- Profiles ----------

export async function fetchCloudProfile(userId: string): Promise<Tables<"profiles"> | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    console.warn("fetchCloudProfile:", error.message);
    return null;
  }
  return data;
}

export const PRIVILEGED_PROFILE_COLUMNS = [
  "plan",
  "plan_expires_at",
  "verified",
  "verified_at",
  "trust",
  "wallet_address",
] as const;

export function sanitizeProfilePatch(
  patch: Omit<TablesInsert<"profiles">, "id">,
): Omit<TablesInsert<"profiles">, "id"> {
  const clean: Record<string, unknown> = { ...patch };
  for (const col of PRIVILEGED_PROFILE_COLUMNS) {
    delete clean[col];
  }
  return clean as Omit<TablesInsert<"profiles">, "id">;
}

export async function upsertCloudProfile(
  userId: string,
  patch: Omit<TablesInsert<"profiles">, "id">,
) {
  const cleanPatch = sanitizeProfilePatch(patch);
  const { error } = await supabase.from("profiles").upsert({
    id: userId,
    ...cleanPatch,
    updated_at: new Date().toISOString(),
  });
  if (error) console.warn("upsertCloudProfile:", error.message);
}

// ---------- Community Feed & Realtime ----------

export async function fetchCloudPosts(myUserId: string): Promise<FeedPost[]> {
  const { data: postRows, error } = await supabase
    .from("posts")
    .select("id, author_id, text, activity_tag, image_url, created_at")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error || !postRows?.length) return [];

  const postIds = postRows.map((p) => p.id);
  const [{ data: likesRows }, { data: commentRows }] = await Promise.all([
    supabase.from("post_likes").select("post_id, user_id").in("post_id", postIds),
    supabase
      .from("post_comments")
      .select("id, post_id, author_id, text, created_at")
      .in("post_id", postIds)
      .order("created_at", { ascending: true }),
  ]);

  const authorIds = Array.from(
    new Set([
      ...postRows.map((p) => p.author_id),
      ...(commentRows ?? []).map((c) => c.author_id),
    ]),
  );
  const { data: profileRows } = authorIds.length
    ? await supabase.from("profiles").select("id, nickname").in("id", authorIds)
    : { data: [] as { id: string; nickname: string }[] };

  const nameMap = new Map<string, string>();
  for (const pr of profileRows ?? []) nameMap.set(pr.id, pr.nickname || "PurCCer");

  const likesByPost = new Map<string, Set<string>>();
  for (const lk of likesRows ?? []) {
    const set = likesByPost.get(lk.post_id) ?? new Set<string>();
    set.add(lk.user_id);
    likesByPost.set(lk.post_id, set);
  }

  const commentsByPost = new Map<string, FeedPost["commentsList"]>();
  for (const c of commentRows ?? []) {
    const arr = commentsByPost.get(c.post_id) ?? [];
    arr.push({
      id: c.id,
      author: c.author_id === myUserId ? "我" : nameMap.get(c.author_id) ?? "PurCCer",
      avatar: c.author_id === myUserId ? "💜" : FALLBACK_AVATARS[hashIndex(c.author_id, FALLBACK_AVATARS.length)],
      text: c.text,
      createdAt: new Date(c.created_at).getTime(),
    });
    commentsByPost.set(c.post_id, arr);
  }

  return postRows.map((p) => {
    const likeSet = likesByPost.get(p.id) ?? new Set<string>();
    const isSelf = p.author_id === myUserId;
    return {
      id: p.id,
      authorId: isSelf ? undefined : p.author_id,
      author: isSelf ? "我" : nameMap.get(p.author_id) ?? "PurCCer",
      avatar: isSelf ? "💜" : FALLBACK_AVATARS[hashIndex(p.author_id, FALLBACK_AVATARS.length)],
      createdAt: new Date(p.created_at).getTime(),
      text: p.text,
      likes: likeSet.size,
      liked: likeSet.has(myUserId),
      activityTag: p.activity_tag ?? undefined,
      imageUrl: p.image_url ?? undefined,
      commentsList: commentsByPost.get(p.id) ?? [],
    };
  });
}

export async function createCloudPost(
  authorId: string,
  payload: { text: string; activityTag?: string; imageUrl?: string },
) {
  const { data, error } = await supabase
    .from("posts")
    .insert({
      author_id: authorId,
      text: payload.text,
      activity_tag: payload.activityTag ?? null,
      image_url: payload.imageUrl ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function toggleCloudPostLike(
  postId: string,
  userId: string,
  nextLiked: boolean,
) {
  if (nextLiked) {
    await supabase.from("post_likes").upsert({ post_id: postId, user_id: userId });
  } else {
    await supabase
      .from("post_likes")
      .delete()
      .eq("post_id", postId)
      .eq("user_id", userId);
  }
}

export async function addCloudPostComment(
  postId: string,
  authorId: string,
  text: string,
) {
  const { error } = await supabase.from("post_comments").insert({
    post_id: postId,
    author_id: authorId,
    text,
  });
  if (error) throw error;
}

export function subscribeToCloudFeed(
  myUserId: string,
  onDelta: (delta: CloudFeedDelta) => void,
): () => void {
  const authorNameCache = new Map<string, string>();

  const resolveAuthorName = async (authorId: string): Promise<string> => {
    if (authorId === myUserId) return "我";
    const cached = authorNameCache.get(authorId);
    if (cached) return cached;
    try {
      const profile = await fetchCloudProfile(authorId);
      const name = profile?.nickname || "PurCCer";
      authorNameCache.set(authorId, name);
      return name;
    } catch {
      return "PurCCer";
    }
  };

  const channel = supabase
    .channel("purcc-feed-realtime")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "posts" },
      async (payload) => {
        const row = payload.new as Tables<"posts">;
        if (!row?.id || !row.author_id) return;
        const isSelf = row.author_id === myUserId;
        const author = isSelf ? "我" : await resolveAuthorName(row.author_id);
        onDelta({
          type: "post_insert",
          post: {
            id: row.id,
            authorId: isSelf ? undefined : row.author_id,
            author,
            avatar: isSelf
              ? "💜"
              : FALLBACK_AVATARS[hashIndex(row.author_id, FALLBACK_AVATARS.length)],
            createdAt: new Date(row.created_at).getTime(),
            text: row.text,
            likes: 0,
            liked: false,
            activityTag: row.activity_tag ?? undefined,
            imageUrl: row.image_url ?? undefined,
            commentsList: [],
          },
        });
      },
    )
    .on(
      "postgres_changes",
      { event: "DELETE", schema: "public", table: "posts" },
      (payload) => {
        const oldRow = payload.old as Partial<Tables<"posts">>;
        if (oldRow?.id) {
          onDelta({ type: "post_delete", postId: oldRow.id });
        }
      },
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "post_comments" },
      async (payload) => {
        const row = payload.new as Tables<"post_comments">;
        if (!row?.id || !row.post_id || !row.author_id) return;
        const isSelf = row.author_id === myUserId;
        const author = isSelf ? "我" : await resolveAuthorName(row.author_id);
        onDelta({
          type: "comment_insert",
          postId: row.post_id,
          comment: {
            id: row.id,
            author,
            avatar: isSelf
              ? "💜"
              : FALLBACK_AVATARS[hashIndex(row.author_id, FALLBACK_AVATARS.length)],
            text: row.text,
            createdAt: new Date(row.created_at).getTime(),
          },
        });
      },
    )
    .on(
      "postgres_changes",
      { event: "DELETE", schema: "public", table: "post_comments" },
      (payload) => {
        const oldRow = payload.old as Partial<Tables<"post_comments">>;
        if (oldRow?.id && oldRow.post_id) {
          onDelta({
            type: "comment_delete",
            postId: oldRow.post_id,
            commentId: oldRow.id,
          });
        }
      },
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "post_likes" },
      (payload) => {
        const row = payload.new as Tables<"post_likes">;
        if (row?.post_id && row.user_id) {
          onDelta({
            type: "like_insert",
            postId: row.post_id,
            userId: row.user_id,
            isMine: row.user_id === myUserId,
          });
        }
      },
    )
    .on(
      "postgres_changes",
      { event: "DELETE", schema: "public", table: "post_likes" },
      (payload) => {
        const oldRow = payload.old as Partial<Tables<"post_likes">>;
        if (oldRow?.post_id && oldRow.user_id) {
          onDelta({
            type: "like_delete",
            postId: oldRow.post_id,
            userId: oldRow.user_id,
            isMine: oldRow.user_id === myUserId,
          });
        }
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// ---------- Post Invites ("想同頻 +1") ----------

function normalizeInviteStatus(raw: unknown): PostInviteStatus {
  if (raw === "accepted" || raw === "declined") return raw;
  return "pending";
}

function mapPostInviteRow(
  row: Tables<"post_invites">,
  myUserId: string,
  nameByUserId: Map<string, string>,
  postById: Map<string, { text: string; activity_tag: string | null }>,
): PostInvite {
  const isMyRequest = row.requester_id === myUserId;
  const requesterName = isMyRequest
    ? "我"
    : nameByUserId.get(row.requester_id) ?? "PurCCer";
  const requesterAvatar = isMyRequest
    ? "💜"
    : FALLBACK_AVATARS[hashIndex(row.requester_id, FALLBACK_AVATARS.length)];
  const postMeta = postById.get(row.post_id);
  return {
    id: row.id,
    postId: row.post_id,
    postAuthorId: row.post_author_id,
    requesterId: row.requester_id,
    requesterName,
    requesterAvatar,
    postText: postMeta?.text ?? "",
    activityTag: postMeta?.activity_tag ?? undefined,
    note: row.note || undefined,
    status: normalizeInviteStatus(row.status),
    matchId: row.match_id ?? undefined,
    createdAt: new Date(row.created_at).getTime(),
    respondedAt: row.responded_at ? new Date(row.responded_at).getTime() : undefined,
  };
}

export async function fetchCloudPostInvites(myUserId: string): Promise<PostInvite[]> {
  const { data: rows, error } = await supabase
    .from("post_invites")
    .select("*")
    .or(`requester_id.eq.${myUserId},post_author_id.eq.${myUserId}`)
    .order("created_at", { ascending: false })
    .limit(60);

  if (error || !rows?.length) {
    if (error) console.warn("fetchCloudPostInvites:", error.message);
    return [];
  }

  const requesterIds = Array.from(
    new Set(rows.map((r) => r.requester_id).filter((id) => id && id !== myUserId)),
  );
  const postIds = Array.from(new Set(rows.map((r) => r.post_id).filter(Boolean)));

  const [{ data: profileRows }, { data: postRows }] = await Promise.all([
    requesterIds.length
      ? supabase.from("profiles").select("id, nickname").in("id", requesterIds)
      : Promise.resolve({ data: [] as { id: string; nickname: string }[] }),
    postIds.length
      ? supabase.from("posts").select("id, text, activity_tag").in("id", postIds)
      : Promise.resolve({
          data: [] as { id: string; text: string; activity_tag: string | null }[],
        }),
  ]);

  const nameMap = new Map<string, string>();
  for (const pr of profileRows ?? []) nameMap.set(pr.id, pr.nickname || "PurCCer");

  const postMap = new Map<string, { text: string; activity_tag: string | null }>();
  for (const po of postRows ?? []) postMap.set(po.id, { text: po.text, activity_tag: po.activity_tag });

  return rows.map((row) => mapPostInviteRow(row, myUserId, nameMap, postMap));
}

export async function createCloudPostInvite(params: {
  postId: string;
  postAuthorId: string;
  requesterId: string;
  note?: string;
}): Promise<string> {
  const { data, error } = await supabase
    .from("post_invites")
    .insert({
      post_id: params.postId,
      post_author_id: params.postAuthorId,
      requester_id: params.requesterId,
      note: (params.note ?? "").trim().slice(0, 140),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function cancelCloudPostInvite(inviteId: string): Promise<void> {
  const { error } = await supabase.from("post_invites").delete().eq("id", inviteId);
  if (error) throw error;
}

export async function respondCloudPostInvite(
  inviteId: string,
  decision: "accepted" | "declined",
): Promise<{ status: PostInviteStatus; matchId: string | null }> {
  const { data, error } = await supabase.rpc("respond_to_post_invite", {
    p_invite_id: inviteId,
    p_decision: decision,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return {
    status: normalizeInviteStatus(row?.status ?? decision),
    matchId: typeof row?.match_id === "string" ? row.match_id : null,
  };
}

export function subscribeToCloudPostInvites(
  myUserId: string,
  onEvent: (ev: CloudPostInviteEvent) => void,
): () => void {
  const nameCache = new Map<string, string>();
  const postCache = new Map<string, { text: string; activity_tag: string | null }>();

  const enrichAndEmit = async (row: Tables<"post_invites">) => {
    if (!row?.id || !row.post_id || !row.requester_id || !row.post_author_id) return;
    if (row.requester_id !== myUserId && !nameCache.has(row.requester_id)) {
      try {
        const profile = await fetchCloudProfile(row.requester_id);
        nameCache.set(row.requester_id, profile?.nickname || "PurCCer");
      } catch {
        // fallback to PurCCer
      }
    }
    if (!postCache.has(row.post_id)) {
      try {
        const { data: postRow } = await supabase
          .from("posts")
          .select("id, text, activity_tag")
          .eq("id", row.post_id)
          .maybeSingle();
        if (postRow) {
          postCache.set(row.post_id, {
            text: postRow.text,
            activity_tag: postRow.activity_tag,
          });
        }
      } catch {
        // ignore
      }
    }
    onEvent({
      type: "upsert",
      invite: mapPostInviteRow(row, myUserId, nameCache, postCache),
    });
  };

  const handleDelete = (oldRow: Partial<Tables<"post_invites">>) => {
    if (oldRow?.id) {
      onEvent({ type: "delete", inviteId: oldRow.id });
    }
  };

  const channel = supabase
    .channel(`purcc-post-invites-${myUserId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "post_invites",
        filter: `post_author_id=eq.${myUserId}`,
      },
      (payload) => {
        if (payload.eventType === "DELETE") {
          handleDelete(payload.old as Partial<Tables<"post_invites">>);
          return;
        }
        void enrichAndEmit(payload.new as Tables<"post_invites">);
      },
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "post_invites",
        filter: `requester_id=eq.${myUserId}`,
      },
      (payload) => {
        if (payload.eventType === "DELETE") {
          handleDelete(payload.old as Partial<Tables<"post_invites">>);
          return;
        }
        void enrichAndEmit(payload.new as Tables<"post_invites">);
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// ---------- Discover, Swipes, Matches & Realtime Chat ----------

export async function fetchCloudDiscoverData(myUserId: string) {
  const [{ data: profileRows }, { data: mySwipes }, { data: incomingLikes }, { data: myBlocks }] =
    await Promise.all([
      supabase.from("profiles").select("*").neq("id", myUserId).limit(50),
      supabase.from("swipes").select("target_id, kind").eq("swiper_id", myUserId),
      supabase
        .from("swipes")
        .select("swiper_id")
        .eq("target_id", myUserId)
        .in("kind", ["like", "super"]),
      supabase.from("blocks").select("blocked_id").eq("blocker_id", myUserId),
    ]);

  const people = (profileRows ?? []).map(profileRowToPerson);
  const swipedMap: Record<string, SwipeKind> = {};
  for (const s of mySwipes ?? []) {
    if (s.kind === "like" || s.kind === "pass" || s.kind === "super") {
      swipedMap[s.target_id] = s.kind;
    }
  }
  const blockedIds = (myBlocks ?? []).map((b) => b.blocked_id);
  const admirerIds = (incomingLikes ?? [])
    .map((s) => s.swiper_id)
    .filter((id) => !swipedMap[id] && !blockedIds.includes(id));

  return { people, swipedMap, blockedIds, admirerIds };
}

export async function recordCloudSwipe(
  myUserId: string,
  targetId: string,
  kind: SwipeKind,
  mode: DiscoverMode = "normal",
) {
  const { error } = await supabase.from("swipes").upsert({
    swiper_id: myUserId,
    target_id: targetId,
    kind,
    mode,
  });
  if (error) console.warn("recordCloudSwipe:", error.message);
}

export async function ensureCloudMatch(
  myUserId: string,
  targetId: string,
  opts?: { mode?: DiscoverMode; isBlind?: boolean },
): Promise<string | null> {
  const userA = myUserId < targetId ? myUserId : targetId;
  const userB = myUserId < targetId ? targetId : myUserId;

  const { data: existing } = await supabase
    .from("matches")
    .select("id")
    .eq("user_a", userA)
    .eq("user_b", userB)
    .maybeSingle();

  if (existing?.id) return existing.id;

  const { data: created, error } = await supabase
    .from("matches")
    .insert({
      user_a: userA,
      user_b: userB,
      mode: opts?.mode ?? "normal",
      is_blind: !!opts?.isBlind,
    })
    .select("id")
    .single();

  if (error) {
    console.warn("ensureCloudMatch:", error.message);
    return null;
  }
  return created.id;
}

const VALID_CARD_CONTEXTS = new Set<IcebreakerContext>([
  "match_modal",
  "zero_msg",
  "blind_1",
  "blind_3",
]);

function asChoice(val: unknown): IcebreakerChoice | undefined {
  return val === "A" || val === "B" ? val : undefined;
}

export function parseCardPayload(
  raw: Json | null | undefined,
  senderId: string,
  myUserId: string,
): IcebreakerCardPayload | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const cardId = typeof rec.cardId === "string" ? rec.cardId.trim() : "";
  const question = typeof rec.question === "string" ? rec.question.trim() : "";
  const optionA = typeof rec.optionA === "string" ? rec.optionA.trim() : "";
  const optionB = typeof rec.optionB === "string" ? rec.optionB.trim() : "";
  if (!cardId || !question || !optionA || !optionB) return undefined;

  const context: IcebreakerContext =
    typeof rec.context === "string" && VALID_CARD_CONTEXTS.has(rec.context as IcebreakerContext)
      ? (rec.context as IcebreakerContext)
      : "zero_msg";

  let choicesByUser: Record<string, IcebreakerChoice> | undefined;
  if (
    rec.choicesByUser &&
    typeof rec.choicesByUser === "object" &&
    !Array.isArray(rec.choicesByUser)
  ) {
    const cleanMap: Record<string, IcebreakerChoice> = {};
    for (const [uid, choice] of Object.entries(rec.choicesByUser as Record<string, unknown>)) {
      const parsedChoice = asChoice(choice);
      if (uid && parsedChoice) cleanMap[uid] = parsedChoice;
    }
    if (Object.keys(cleanMap).length > 0) choicesByUser = cleanMap;
  }

  let myChoice: IcebreakerChoice | undefined;
  let partnerChoice: IcebreakerChoice | undefined;
  if (choicesByUser) {
    myChoice = choicesByUser[myUserId];
    const partnerEntry = Object.entries(choicesByUser).find(([uid]) => uid !== myUserId);
    partnerChoice = partnerEntry?.[1];
  } else {
    const rawMy = asChoice(rec.myChoice);
    const rawPartner = asChoice(rec.partnerChoice);
    if (senderId === myUserId) {
      myChoice = rawMy;
      partnerChoice = rawPartner;
    } else {
      myChoice = rawPartner;
      partnerChoice = rawMy;
    }
  }

  return {
    version: 1,
    cardId,
    context,
    question,
    optionA,
    optionB,
    myChoice,
    partnerChoice,
    choicesByUser,
    revealed: Boolean(rec.revealed),
    aiCommentary: typeof rec.aiCommentary === "string" ? rec.aiCommentary : undefined,
    source: rec.source === "edge" ? "edge" : "local",
    createdAt:
      typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
        ? rec.createdAt
        : Date.now(),
  };
}

export function mapMessageRow(row: Tables<"messages">, myUserId: string): ChatMsg {
  const quote =
    row.post_quote && typeof row.post_quote === "object" && !Array.isArray(row.post_quote)
      ? (row.post_quote as unknown as PostQuote)
      : undefined;
  return {
    id: row.id,
    text: row.content,
    mine: row.sender_id === myUserId,
    loved: row.loved,
    audioDataUrl: row.audio_url ?? undefined,
    audioSec: row.audio_sec ?? undefined,
    imageUrl: row.image_url ?? undefined,
    postQuote: quote,
    cardPayload: parseCardPayload(row.card_payload, row.sender_id, myUserId),
    read: !!row.read_at,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export async function fetchCloudMatchesAndMessages(myUserId: string): Promise<{
  matches: MatchRecord[];
  matchIdByPerson: Record<string, string>;
  messagesByPerson: Record<string, ChatMsg[]>;
  partnerProfiles: Person[];
}> {
  const { data: matchRows, error } = await supabase
    .from("matches")
    .select("*")
    .or(`user_a.eq.${myUserId},user_b.eq.${myUserId}`)
    .order("created_at", { ascending: false });

  if (error || !matchRows?.length) {
    return { matches: [], matchIdByPerson: {}, messagesByPerson: {}, partnerProfiles: [] };
  }

  const partnerIds = matchRows.map((m) => (m.user_a === myUserId ? m.user_b : m.user_a));
  const matchIds = matchRows.map((m) => m.id);

  const [{ data: profileRows }, { data: msgRows }] = await Promise.all([
    supabase.from("profiles").select("*").in("id", partnerIds),
    supabase
      .from("messages")
      .select("*")
      .in("match_id", matchIds)
      .order("created_at", { ascending: true }),
  ]);

  const partnerProfiles = (profileRows ?? []).map(profileRowToPerson);
  const matchIdByPerson: Record<string, string> = {};
  const personByMatchId = new Map<string, string>();

  for (const m of matchRows) {
    const partnerId = m.user_a === myUserId ? m.user_b : m.user_a;
    matchIdByPerson[partnerId] = m.id;
    personByMatchId.set(m.id, partnerId);
  }

  const messagesByPerson: Record<string, ChatMsg[]> = {};
  const unreadByPerson: Record<string, number> = {};

  for (const row of msgRows ?? []) {
    const partnerId = personByMatchId.get(row.match_id);
    if (!partnerId) continue;
    const mapped = mapMessageRow(row, myUserId);
    messagesByPerson[partnerId] = [...(messagesByPerson[partnerId] ?? []), mapped];
    if (!mapped.mine && !row.read_at) {
      unreadByPerson[partnerId] = (unreadByPerson[partnerId] ?? 0) + 1;
    }
  }

  const matches: MatchRecord[] = matchRows.map((m) => {
    const partnerId = m.user_a === myUserId ? m.user_b : m.user_a;
    return {
      personId: partnerId,
      matchedAt: new Date(m.created_at).getTime(),
      expiresAt: new Date(m.expires_at).getTime(),
      extended: m.extended,
      unread: unreadByPerson[partnerId] ?? 0,
      isBlind: m.is_blind,
      blindMessagesCount: m.blind_messages_count,
      mode: (m.mode as DiscoverMode) || "normal",
    };
  });

  return { matches, matchIdByPerson, messagesByPerson, partnerProfiles };
}

export async function sendCloudMessage(
  matchId: string,
  senderId: string,
  payload: {
    content: string;
    audioUrl?: string;
    audioSec?: number;
    imageUrl?: string;
    postQuote?: PostQuote;
    cardPayload?: IcebreakerCardPayload;
  },
): Promise<ChatMsg | null> {
  const { data, error } = await supabase
    .from("messages")
    .insert({
      match_id: matchId,
      sender_id: senderId,
      content: payload.content,
      audio_url: payload.audioUrl ?? null,
      audio_sec: payload.audioSec ?? null,
      image_url: payload.imageUrl ?? null,
      post_quote: (payload.postQuote as unknown as Json) ?? null,
      card_payload: (payload.cardPayload as unknown as Json) ?? null,
    })
    .select("*")
    .single();
  if (error || !data) {
    console.warn("sendCloudMessage:", error?.message);
    return null;
  }
  return mapMessageRow(data, senderId);
}

export async function markCloudMessagesRead(matchId: string, myUserId: string) {
  await supabase
    .from("messages")
    .update({ read_at: new Date().toISOString() })
    .eq("match_id", matchId)
    .neq("sender_id", myUserId)
    .is("read_at", null);
}

export async function toggleCloudMessageLove(messageId: string, nextLoved: boolean) {
  await supabase.from("messages").update({ loved: nextLoved }).eq("id", messageId);
}

export async function extendCloudMatch(matchId: string, newExpiresAtMs: number) {
  await supabase
    .from("matches")
    .update({ expires_at: new Date(newExpiresAtMs).toISOString(), extended: true })
    .eq("id", matchId);
}

export async function deleteCloudMatch(matchId: string) {
  await supabase.from("matches").delete().eq("id", matchId);
}

export async function toggleCloudBlock(myUserId: string, targetId: string, block: boolean) {
  if (block) {
    await supabase.from("blocks").upsert({ blocker_id: myUserId, blocked_id: targetId });
  } else {
    await supabase
      .from("blocks")
      .delete()
      .eq("blocker_id", myUserId)
      .eq("blocked_id", targetId);
  }
}

export function subscribeToCloudMessages(
  matchId: string,
  myUserId: string,
  onInsert: (msg: ChatMsg) => void,
  onUpdate?: (msg: ChatMsg) => void,
): () => void {
  const channel = supabase
    .channel(`purcc-chat-${matchId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: `match_id=eq.${matchId}`,
      },
      (payload) => {
        const row = payload.new as Tables<"messages">;
        if (row?.id) onInsert(mapMessageRow(row, myUserId));
      },
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: `match_id=eq.${matchId}`,
      },
      (payload) => {
        const row = payload.new as Tables<"messages">;
        if (row?.id && onUpdate) onUpdate(mapMessageRow(row, myUserId));
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

export function subscribeToCloudMatches(
  myUserId: string,
  onEvent: (ev: CloudMatchEvent) => void,
): () => void {
  const handlePayload = (payload: {
    eventType: string;
    new: Record<string, unknown>;
    old: Record<string, unknown>;
  }) => {
    if (payload.eventType === "DELETE") {
      const oldRow = payload.old as Partial<Tables<"matches">>;
      if (!oldRow?.id) return;
      const partnerId =
        oldRow.user_a && oldRow.user_b
          ? oldRow.user_a === myUserId
            ? oldRow.user_b
            : oldRow.user_a
          : undefined;
      onEvent({ type: "delete", matchId: oldRow.id, partnerId });
      return;
    }

    const row = payload.new as Tables<"matches">;
    if (!row?.id || !row.user_a || !row.user_b) return;
    const partnerId = row.user_a === myUserId ? row.user_b : row.user_a;
    onEvent({
      type: "upsert",
      matchId: row.id,
      partnerId,
      match: {
        personId: partnerId,
        matchedAt: new Date(row.created_at).getTime(),
        expiresAt: new Date(row.expires_at).getTime(),
        extended: row.extended,
        unread: 0,
        isBlind: row.is_blind,
        blindMessagesCount: row.blind_messages_count,
        mode: (row.mode as DiscoverMode) || "normal",
      },
    });
  };

  const channel = supabase
    .channel(`purcc-matches-${myUserId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "matches",
        filter: `user_a=eq.${myUserId}`,
      },
      handlePayload,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "matches",
        filter: `user_b=eq.${myUserId}`,
      },
      handlePayload,
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

const VALID_PRESENCE_STATUSES = new Set<PresenceActivity>([
  "online",
  "typing",
  "recording",
]);

function parsePresenceEntries(
  rawState: Record<string, unknown[]>,
  myUserId: string,
): Record<string, UserPresence> {
  const result: Record<string, UserPresence> = {};
  for (const [key, entries] of Object.entries(rawState)) {
    if (!key || key === myUserId || !Array.isArray(entries) || entries.length === 0) {
      continue;
    }
    const latest = entries[entries.length - 1];
    if (!latest || typeof latest !== "object") continue;
    const rec = latest as Record<string, unknown>;
    const status: PresenceActivity =
      typeof rec.status === "string" &&
      VALID_PRESENCE_STATUSES.has(rec.status as PresenceActivity)
        ? (rec.status as PresenceActivity)
        : "online";
    const activeMatchId =
      typeof rec.activeMatchId === "string" ? rec.activeMatchId : null;
    const updatedAt =
      typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt)
        ? rec.updatedAt
        : Date.now();
    result[key] = {
      userId: key,
      status,
      activeMatchId,
      updatedAt,
    };
  }
  return result;
}

export function subscribeToPresenceChannel(
  myUserId: string,
  onSync: (onlineMap: Record<string, UserPresence>) => void,
): {
  track: (payload: Omit<UserPresence, "userId">) => Promise<void>;
  untrack: () => Promise<void>;
  unsubscribe: () => void;
} {
  const channel = supabase
    .channel("purcc-presence-global", {
      config: { presence: { key: myUserId } },
    })
    .on("presence", { event: "sync" }, () => {
      const state = channel.presenceState() as Record<string, unknown[]>;
      onSync(parsePresenceEntries(state, myUserId));
    })
    .subscribe();

  return {
    track: async (payload: Omit<UserPresence, "userId">) => {
      try {
        await channel.track(payload);
      } catch (err) {
        console.warn("presence track:", err);
      }
    },
    untrack: async () => {
      try {
        await channel.untrack();
      } catch (err) {
        console.warn("presence untrack:", err);
      }
    },
    unsubscribe: () => {
      supabase.removeChannel(channel);
    },
  };
}

export type IcebreakerBroadcastEvent =
  | {
      type: "card_offer";
      senderId: string;
      card: IcebreakerCardPayload;
    }
  | {
      type: "choice_locked";
      senderId: string;
      cardId: string;
      choice: IcebreakerChoice;
    }
  | {
      type: "card_revealed";
      senderId: string;
      cardId: string;
    };

export function subscribeToIcebreakerChannel(
  matchId: string,
  myUserId: string,
  onEvent: (event: IcebreakerBroadcastEvent) => void,
): {
  broadcast: (event: IcebreakerBroadcastEvent) => Promise<void>;
  unsubscribe: () => void;
} {
  const channel = supabase
    .channel(`match:${matchId}:icebreaker`, {
      config: { private: true, broadcast: { self: false } },
    })
    .on("broadcast", { event: "icebreaker" }, ({ payload }) => {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
      const rec = payload as Record<string, unknown>;
      const senderId = typeof rec.senderId === "string" ? rec.senderId : "";
      if (!senderId || senderId === myUserId) return;

      if (rec.type === "choice_locked") {
        const cardId = typeof rec.cardId === "string" ? rec.cardId : "";
        const choice = asChoice(rec.choice);
        if (cardId && choice) {
          onEvent({ type: "choice_locked", senderId, cardId, choice });
        }
      } else if (rec.type === "card_offer") {
        const parsed = parseCardPayload(rec.card as Json, senderId, myUserId);
        if (parsed) {
          onEvent({ type: "card_offer", senderId, card: parsed });
        }
      } else if (rec.type === "card_revealed") {
        const cardId = typeof rec.cardId === "string" ? rec.cardId : "";
        if (cardId) {
          onEvent({ type: "card_revealed", senderId, cardId });
        }
      }
    })
    .subscribe();

  return {
    broadcast: async (event: IcebreakerBroadcastEvent) => {
      try {
        await channel.send({
          type: "broadcast",
          event: "icebreaker",
          payload: event,
        });
      } catch (err) {
        console.warn("icebreaker broadcast:", err);
      }
    },
    unsubscribe: () => {
      supabase.removeChannel(channel);
    },
  };
}

const VALID_PACE_TIERS = new Set<ReplyPaceTier>([
  "new",
  "steady",
  "warm",
  "active",
  "fast",
]);

export async function fetchCloudReplyPaceSignals(
  userIds: string[],
): Promise<Record<string, ReplyPaceSignal>> {
  const cloudIds = Array.from(
    new Set(
      userIds.filter(
        (id): id is string =>
          typeof id === "string" && id.trim().length > 0 && !id.startsWith("p"),
      ),
    ),
  );
  if (!cloudIds.length || !isCloudConfigured()) return {};

  try {
    const { data, error } = await supabase.rpc("get_reply_pace_percentiles", {
      target_user_ids: cloudIds.slice(0, 100),
    });
    if (error || !Array.isArray(data)) {
      if (error) console.warn("fetchCloudReplyPaceSignals:", error.message);
      return {};
    }

    const result: Record<string, ReplyPaceSignal> = {};
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const userId = row.user_id;
      const tier = row.pace_tier;
      const quantile = row.pace_quantile;
      if (
        typeof userId === "string" &&
        userId.length > 0 &&
        typeof tier === "string" &&
        VALID_PACE_TIERS.has(tier as ReplyPaceTier) &&
        typeof quantile === "number" &&
        Number.isInteger(quantile) &&
        quantile >= 0 &&
        quantile <= 4
      ) {
        result[userId] = {
          userId,
          tier: tier as ReplyPaceTier,
          quantile: quantile as 0 | 1 | 2 | 3 | 4,
        };
      }
    }
    return result;
  } catch (err) {
    console.warn("fetchCloudReplyPaceSignals:", err);
    return {};
  }
}

// ---------- SIWE & On-Chain Membership Verification ----------

export type SiweNonceResponse = {
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  purpose: "login" | "bind";
};

export async function requestSiweNonce(params?: {
  address?: string;
  purpose?: "login" | "bind";
}): Promise<SiweNonceResponse> {
  const { data, error } = await supabase.functions.invoke("siwe-auth", {
    body: {
      action: "nonce",
      address: params?.address,
      purpose: params?.purpose ?? "login",
    },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "無法取得 SIWE Nonce"));
  }
  const res = data as Partial<SiweNonceResponse> & { error?: string };
  if (!res?.nonce || !res.issuedAt || !res.expiresAt) {
    throw new Error(res?.error || "SIWE Nonce 回應格式錯誤");
  }
  return {
    nonce: res.nonce,
    issuedAt: res.issuedAt,
    expiresAt: res.expiresAt,
    purpose: res.purpose === "bind" ? "bind" : "login",
  };
}

export async function verifySiweAndAuth(params: {
  message: string;
  signature: string;
  nickname?: string;
}): Promise<{
  mode: "login" | "bind";
  userId: string;
  walletAddress: string;
}> {
  const { data, error } = await supabase.functions.invoke("siwe-auth", {
    body: {
      action: "verify",
      message: params.message,
      signature: params.signature,
      nickname: params.nickname,
    },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "SIWE 簽名驗證失敗"));
  }

  const res = data as {
    error?: string;
    mode?: "login" | "bind";
    userId?: string;
    walletAddress?: string;
    tokenHash?: string;
    verificationType?: "magiclink";
  };
  if (!res?.mode || !res.userId || !res.walletAddress) {
    throw new Error(res?.error || "SIWE 驗證回應不完整");
  }

  if (res.mode === "login") {
    if (!res.tokenHash) {
      throw new Error("SIWE 登入缺少雲端驗證權杖");
    }
    const { error: otpErr } = await supabase.auth.verifyOtp({
      type: res.verificationType ?? "magiclink",
      token_hash: res.tokenHash,
    });
    if (otpErr) {
      throw new Error(otpErr.message || "無法建立 Supabase 雲端工作階段");
    }
  }

  return {
    mode: res.mode,
    userId: res.userId,
    walletAddress: res.walletAddress,
  };
}

export type VerifyMembershipResult = {
  verified: boolean;
  plan: PlanTier;
  planExpiresAt: number | null;
  walletAddress: string;
  chainId: number;
  txHash: string | null;
};

export async function verifyCloudMembership(params: {
  chainId: number;
  txHash?: string;
  walletAddress?: string;
}): Promise<VerifyMembershipResult> {
  const { data, error } = await supabase.functions.invoke("verify-membership", {
    body: {
      chainId: params.chainId,
      txHash: params.txHash,
      walletAddress: params.walletAddress,
    },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "鏈上會員驗算失敗"));
  }
  const res = data as Partial<VerifyMembershipResult> & { error?: string };
  if (!res?.verified || !res.plan || !res.walletAddress) {
    throw new Error(res?.error || "鏈上會員驗算回應不完整");
  }
  return {
    verified: Boolean(res.verified),
    plan: res.plan,
    planExpiresAt: res.planExpiresAt ?? null,
    walletAddress: res.walletAddress,
    chainId: res.chainId ?? params.chainId,
    txHash: res.txHash ?? null,
  };
}

// ---------- Server-Side Liveness Gesture Verification ----------

export const LIVENESS_BUCKET = "liveness-selfies";

export type LivenessGesture = "peace" | "heart" | "thumbs_up";

export type LivenessChallenge = {
  challengeId: string;
  gesture: LivenessGesture;
  emoji: string;
  labelZh: string;
  labelEn: string;
  challengeCode: string;
  bucket: string;
  uploadPath: string;
  expiresAt: string;
};

export type LivenessVerifyResponse = {
  verified: boolean;
  verifiedAt: string;
  trust: number;
  confidence: number;
  gesture: LivenessGesture;
  selfieDestroyed: boolean;
};

async function extractFunctionErrorMessage(
  err: unknown,
  fallback: string,
): Promise<string> {
  if (err && typeof err === "object" && "context" in err) {
    const ctx = (err as { context?: unknown }).context;
    if (ctx instanceof Response) {
      try {
        const parsed = (await ctx.clone().json()) as { error?: string; reason?: string };
        if (parsed?.error) return parsed.error;
        if (parsed?.reason) return parsed.reason;
      } catch {
        // ignore JSON parse errors on error body
      }
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export async function requestLivenessChallenge(): Promise<LivenessChallenge> {
  const { data, error } = await supabase.functions.invoke("verify-liveness", {
    body: { action: "challenge" },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "無法取得活體手勢挑戰"));
  }
  const res = data as Partial<LivenessChallenge> & { error?: string };
  if (!res?.challengeId || !res.gesture || !res.uploadPath) {
    throw new Error(res?.error || "活體手勢挑戰回應格式錯誤");
  }
  return {
    challengeId: res.challengeId,
    gesture: res.gesture,
    emoji: res.emoji ?? "✌️",
    labelZh: res.labelZh ?? "比出指定手勢",
    labelEn: res.labelEn ?? "Show the requested gesture",
    challengeCode: res.challengeCode ?? "",
    bucket: res.bucket ?? LIVENESS_BUCKET,
    uploadPath: res.uploadPath,
    expiresAt: res.expiresAt ?? "",
  };
}

export async function uploadPrivateLivenessSelfie(
  storagePath: string,
  fileOrBlob: Blob,
): Promise<void> {
  const { error } = await supabase.storage
    .from(LIVENESS_BUCKET)
    .upload(storagePath, fileOrBlob, {
      upsert: true,
      contentType: fileOrBlob.type || "image/jpeg",
    });
  if (error) {
    throw new Error(error.message || "私密自拍上傳失敗");
  }
}

export async function submitLivenessVerification(
  challengeId: string,
  storagePath: string,
): Promise<LivenessVerifyResponse> {
  const { data, error } = await supabase.functions.invoke("verify-liveness", {
    body: {
      action: "verify",
      challengeId,
      storagePath,
    },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "伺服器端活體手勢認證失敗"));
  }
  const res = data as Partial<LivenessVerifyResponse> & { error?: string };
  if (!res?.verified || !res.verifiedAt) {
    throw new Error(res?.error || "手勢活體比對未通過");
  }
  return {
    verified: true,
    verifiedAt: res.verifiedAt,
    trust: typeof res.trust === "number" ? res.trust : 92,
    confidence: typeof res.confidence === "number" ? res.confidence : 0.9,
    gesture: (res.gesture ?? "peace") as LivenessGesture,
    selfieDestroyed: res.selfieDestroyed !== false,
  };
}

// ---------- Mutual-Turn Unlocked Private Media Capsules ----------

export const PRIVATE_CAPSULES_BUCKET = "private-capsules";

function mapMediaCapsuleRow(
  row: Tables<"media_capsules">,
  myUserId: string,
  partnerId: string,
): MediaCapsule {
  return {
    id: row.id,
    matchId: row.match_id,
    personId: partnerId,
    ownerIsMe: row.owner_id === myUserId,
    mediaType: row.media_type === "voice" ? "voice" : "photo",
    storagePath: row.storage_path,
    caption: row.caption || "",
    durationSec: row.duration_sec ?? undefined,
    requiredTurns: row.required_turns,
    unlockedAt: row.unlocked_at ? new Date(row.unlocked_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export async function uploadPrivateMediaCapsule(
  userId: string,
  blob: Blob,
  ext: string,
): Promise<string> {
  const cleanExt = ext.replace(/[^a-zA-Z0-9]/g, "") || "bin";
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${cleanExt}`;
  const { error } = await supabase.storage
    .from(PRIVATE_CAPSULES_BUCKET)
    .upload(path, blob, {
      upsert: false,
      contentType: blob.type || undefined,
    });
  if (error) {
    throw new Error(error.message || "私密膠囊媒體上傳失敗");
  }
  return path;
}

export async function createCloudMediaCapsule(params: {
  matchId: string;
  ownerId: string;
  mediaType: MediaCapsuleType;
  storagePath: string;
  caption?: string;
  durationSec?: number;
  requiredTurns: number;
}): Promise<MediaCapsule> {
  const { data, error } = await supabase
    .from("media_capsules")
    .insert({
      match_id: params.matchId,
      owner_id: params.ownerId,
      media_type: params.mediaType,
      storage_path: params.storagePath,
      caption: (params.caption ?? "").trim().slice(0, 120),
      duration_sec:
        params.mediaType === "voice"
          ? Math.max(1, Math.min(15, params.durationSec ?? 8))
          : null,
      required_turns: Math.max(1, Math.min(10, params.requiredTurns)),
    })
    .select("*")
    .single();
  if (error || !data) {
    throw new Error(error?.message || "無法建立私密膠囊");
  }
  return mapMediaCapsuleRow(data, params.ownerId, "");
}

export async function fetchCloudMediaCapsules(
  myUserId: string,
  matchIdByPerson: Record<string, string>,
): Promise<Record<string, MediaCapsule[]>> {
  const personByMatchId = new Map<string, string>();
  const matchIds: string[] = [];
  for (const [personId, matchId] of Object.entries(matchIdByPerson)) {
    if (matchId) {
      personByMatchId.set(matchId, personId);
      matchIds.push(matchId);
    }
  }
  if (!matchIds.length) return {};

  const { data: rows, error } = await supabase
    .from("media_capsules")
    .select("*")
    .in("match_id", matchIds)
    .order("created_at", { ascending: false });

  if (error || !rows?.length) {
    if (error) console.warn("fetchCloudMediaCapsules:", error.message);
    return {};
  }

  const out: Record<string, MediaCapsule[]> = {};
  for (const row of rows) {
    const partnerId = personByMatchId.get(row.match_id);
    if (!partnerId) continue;
    if (!out[partnerId]) out[partnerId] = [];
    out[partnerId].push(mapMediaCapsuleRow(row, myUserId, partnerId));
  }
  return out;
}

export type UnlockMediaCapsuleResponse = {
  unlocked: boolean;
  capsuleId: string;
  mediaType: MediaCapsuleType;
  signedUrl: string;
  expiresInSec: number;
  expiresAt: string;
  mutualTurns: number;
  requiredTurns: number;
  unlockedAt: string | null;
};

export async function requestUnlockMediaCapsule(
  capsuleId: string,
): Promise<UnlockMediaCapsuleResponse> {
  const { data, error } = await supabase.functions.invoke("unlock-media-capsule", {
    body: { capsuleId },
  });
  if (error) {
    throw new Error(await extractFunctionErrorMessage(error, "解鎖私密膠囊失敗"));
  }
  const res = data as Partial<UnlockMediaCapsuleResponse> & { error?: string };
  if (!res?.unlocked || !res.signedUrl) {
    throw new Error(res?.error || "無法取得短效解鎖連結");
  }
  return {
    unlocked: true,
    capsuleId: res.capsuleId ?? capsuleId,
    mediaType: res.mediaType === "voice" ? "voice" : "photo",
    signedUrl: res.signedUrl,
    expiresInSec: typeof res.expiresInSec === "number" ? res.expiresInSec : 120,
    expiresAt: res.expiresAt ?? new Date(Date.now() + 120_000).toISOString(),
    mutualTurns: typeof res.mutualTurns === "number" ? res.mutualTurns : 0,
    requiredTurns: typeof res.requiredTurns === "number" ? res.requiredTurns : 3,
    unlockedAt: res.unlockedAt ?? null,
  };
}

export function subscribeToCloudMediaCapsules(
  matchId: string,
  myUserId: string,
  partnerId: string,
  onEvent: (ev: CloudMediaCapsuleEvent) => void,
): () => void {
  const channel = supabase
    .channel(`media-capsules-${matchId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "media_capsules",
        filter: `match_id=eq.${matchId}`,
      },
      (payload) => {
        if (payload.eventType === "DELETE") {
          const oldRow = payload.old as Partial<Tables<"media_capsules">>;
          if (oldRow?.id) {
            onEvent({ type: "delete", personId: partnerId, capsuleId: oldRow.id });
          }
          return;
        }
        const row = payload.new as Tables<"media_capsules">;
        if (row?.id) {
          onEvent({
            type: "upsert",
            personId: partnerId,
            capsule: mapMediaCapsuleRow(row, myUserId, partnerId),
          });
        }
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
