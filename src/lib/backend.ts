import { supabase } from "@/integrations/supabase/client";
import type { Json, Tables, TablesInsert } from "@/integrations/supabase/types";
import type { ReplyPaceSignal, ReplyPaceTier } from "@/lib/matching";
import { PEOPLE, type Person } from "@/lib/mock";
import type {
  ChatMsg,
  DiscoverMode,
  FeedPost,
  MatchRecord,
  PostQuote,
  SwipeKind,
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

export async function upsertCloudProfile(
  userId: string,
  patch: Omit<TablesInsert<"profiles">, "id">,
) {
  const { error } = await supabase.from("profiles").upsert({
    id: userId,
    ...patch,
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

export function subscribeToCloudFeed(onChange: () => void): () => void {
  const channel = supabase
    .channel("purcc-feed-realtime")
    .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "post_comments" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "post_likes" }, onChange)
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
    postQuote: quote,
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
    postQuote?: PostQuote;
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
      post_quote: (payload.postQuote as unknown as Json) ?? null,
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
        onInsert(mapMessageRow(row, myUserId));
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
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
