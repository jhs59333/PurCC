import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { ME, PEOPLE, POSTS, POST_IMAGES, type Person } from "@/lib/mock";
import {
  countConversationRounds,
  DEFAULT_PREFERENCE_WEIGHTS,
  normalizePreferenceWeights,
  updatePreferencesFromConversion,
  updatePreferencesFromSwipe,
  type PreferenceWeights,
  type ReplyPaceSignal,
} from "@/lib/matching";
import {
  DEFAULT_SOUL_PROFILE,
  type IcebreakerCardPayload,
  type SoulProfile,
} from "@/lib/aiEngine";

export type Stage = "wallet" | "onboarding" | "app";
export type PlanTier = "Free" | "Basic" | "Premium";
export type SwipeKind = "like" | "pass" | "super";
export type DiscoverMode = "normal" | "blind" | "passport" | "quiz";

export type PostQuote = {
  postId: string;
  author: string;
  text: string;
};

export type ChatMsg = {
  id: string;
  text: string;
  mine: boolean;
  loved?: boolean;
  createdAt: number;
  audioDataUrl?: string;
  audioSec?: number;
  imageUrl?: string;
  postQuote?: PostQuote;
  cardPayload?: IcebreakerCardPayload;
  read?: boolean;
};

export type MatchRecord = {
  personId: string;
  matchedAt: number;
  expiresAt: number;
  extended?: boolean;
  capsuleRescued?: boolean;
  unread: number;
  isBlind?: boolean;
  blindMessagesCount?: number;
  mode?: DiscoverMode;
};

export type NotificationType = "match" | "message" | "super" | "topic" | "boost";

export type NotificationItem = {
  id: string;
  type: NotificationType;
  text: string;
  createdAt: number;
  read: boolean;
  targetPath?: string;
};

export type PrivacySettings = {
  showCity: boolean;
  showOnline: boolean;
  incognito: boolean;
};

export type PostComment = {
  id: string;
  author: string;
  avatar: string;
  text: string;
  createdAt: number;
};

export type FeedPost = {
  id: string;
  authorId?: string;
  author: string;
  avatar: string;
  createdAt: number;
  text: string;
  likes: number;
  liked: boolean;
  activityTag?: string;
  imageUrl?: string;
  commentsList: PostComment[];
};

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function genId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildSeededGreeting(personId: string, cloudPeople: Person[] = []): string {
  const person = mergePeople(cloudPeople).find((p) => p.id === personId);
  if (!person) return "嗨！很高興認識你 👋";
  const tag = person.tags[0] ?? "聊天";
  return `嗨！很高興配對成功 👋 我最近「${person.prompt.a}」，你也喜歡${tag}嗎？`;
}

function applyConversationConversionSignals(
  state: { cloudPeople: Person[]; preferenceWeights: PreferenceWeights },
  personId: string,
  nextMsgs: ChatMsg[],
  nextMatches: MatchRecord[],
  msg: ChatMsg,
): PreferenceWeights {
  const person = mergePeople(state.cloudPeople).find((p) => p.id === personId);
  if (!person) return state.preferenceWeights;
  let weights = normalizePreferenceWeights(state.preferenceWeights);
  if (msg.mine) {
    const match = nextMatches.find((m) => m.personId === personId);
    if (
      match &&
      msg.createdAt - match.matchedAt <= DAY &&
      msg.createdAt >= match.matchedAt - 60_000
    ) {
      weights = updatePreferencesFromConversion(weights, person, "opened_24h");
    }
  }
  if (countConversationRounds(nextMsgs) >= 3) {
    weights = updatePreferencesFromConversion(weights, person, "back_and_forth_3");
  }
  return weights;
}

function createInitialPosts(now = Date.now()): FeedPost[] {
  const authorMap: Record<string, string> = {
    po1: "p0",
    po2: "p1",
    po3: "p2",
    po4: "p4",
  };
  const tagMap: Record<string, string> = {
    po1: "喝咖啡",
    po2: "攝影",
    po3: "旅行",
    po4: "連線寫 code",
  };
  const timeOffsets: Record<string, number> = {
    po1: 2 * HOUR,
    po2: 5 * HOUR,
    po3: 24 * HOUR,
    po4: 48 * HOUR,
  };
  const seededComments: Record<string, PostComment[]> = {
    po1: [
      { id: "c1", author: "Aiden", avatar: "🦊", text: "這朵雲也太可愛，在哪一間咖啡廳？", createdAt: now - 90 * 60000 },
      { id: "c2", author: "檸檬", avatar: "🍓", text: "+1 我也想吃草莓蛋糕 🍰", createdAt: now - 40 * 60000 },
    ],
    po2: [
      { id: "c3", author: "小雨", avatar: "🌸", text: "我想報名街拍！周末天氣不錯", createdAt: now - 3 * HOUR },
    ],
    po3: [
      { id: "c4", author: "星野", avatar: "🌙", text: "東京便利商店的熱玉米濃湯真的救命 🌽", createdAt: now - 16 * HOUR },
    ],
    po4: [
      { id: "c5", author: "Aiden", avatar: "🦊", text: "lofi + 雨聲寫 code 效率直接翻倍 🎧", createdAt: now - 28 * HOUR },
    ],
  };

  return [
    ...POSTS.map((p) => ({
      id: p.id,
      authorId: authorMap[p.id],
      author: p.author,
      avatar: p.avatar,
      createdAt: now - (timeOffsets[p.id] ?? 2 * HOUR),
      text: p.text,
      likes: p.likes,
      liked: p.liked,
      activityTag: tagMap[p.id],
      imageUrl: POST_IMAGES[p.id],
      commentsList: seededComments[p.id] ?? [],
    })),
    {
      id: "po_me_1",
      authorId: undefined,
      author: "我",
      avatar: "💜",
      createdAt: now - 35 * 60000,
      text: "這週六下午想去大稻埕喝手沖順便拍底片，有人想一起嗎？☕️📷",
      likes: 7,
      liked: false,
      activityTag: "喝咖啡",
      imageUrl: POST_IMAGES.po_me_1,
      commentsList: [],
    },
  ];
}

function createInitialDemoData(now = Date.now()) {
  const matches: MatchRecord[] = [
    {
      personId: "p0",
      matchedAt: now - 1 * HOUR,
      expiresAt: now + 23 * HOUR,
      unread: 2,
      mode: "normal",
    },
    {
      personId: "p1",
      matchedAt: now - 2 * HOUR,
      expiresAt: now + 22 * HOUR,
      unread: 0,
      mode: "normal",
    },
    {
      personId: "p2",
      matchedAt: now - 3 * HOUR,
      expiresAt: now + 21 * HOUR,
      unread: 1,
      mode: "normal",
    },
    {
      personId: "p3",
      matchedAt: now - 6 * HOUR,
      expiresAt: now + 18 * HOUR,
      unread: 0,
      mode: "normal",
    },
  ];

  const messagesByPerson: Record<string, ChatMsg[]> = {
    p0: [
      { id: "seed_p0_1", text: "嗨！很高興認識你 👋", mine: false, createdAt: now - 12 * 60000 },
      { id: "seed_p0_2", text: "你好～看到你也喜歡攝影!", mine: true, read: true, createdAt: now - 8 * 60000 },
      { id: "seed_p0_3", text: "哈囉～你也喜歡爬山！", mine: false, createdAt: now - 2 * 60000 },
    ],
    p1: [
      { id: "seed_p1_1", text: "Hi！你也喜歡在咖啡廳工作嗎 ☕️", mine: true, read: true, createdAt: now - 20 * 60000 },
      { id: "seed_p1_2", text: "你今天有空嗎？", mine: false, createdAt: now - 5 * 60000 },
    ],
    p2: [
      { id: "seed_p2_1", text: "看到你的介紹好有趣！", mine: true, read: true, createdAt: now - 70 * 60000 },
      { id: "seed_p2_2", text: "❤️", mine: false, createdAt: now - 60 * 60000 },
    ],
    p3: [
      { id: "seed_p3_1", text: "看到你的照片，超有質感", mine: false, createdAt: now - 4 * HOUR },
    ],
  };

  const notifications: NotificationItem[] = [
    {
      id: "n1",
      type: "match",
      text: "你和小雨配對成功！",
      createdAt: now - 60 * 1000,
      read: false,
      targetPath: "/chat/p0",
    },
    {
      id: "n2",
      type: "message",
      text: "Aiden 傳了訊息給你",
      createdAt: now - 10 * 60000,
      read: false,
      targetPath: "/chat/p1",
    },
    {
      id: "n3",
      type: "super",
      text: "檸檬給了你 Super Like ⭐",
      createdAt: now - 60 * 60000,
      read: false,
      targetPath: "/discover",
    },
    {
      id: "n4",
      type: "topic",
      text: "今日話題：你最理想的週末？",
      createdAt: now - 3 * HOUR,
      read: true,
      targetPath: "/discover",
    },
  ];

  return {
    blocked: [] as string[],
    swiped: {} as Record<string, SwipeKind>,
    matches,
    messagesByPerson,
    notifications,
    boostUntil: null as number | null,
    quizAnswers: [] as number[],
    quizPersona: null as string | null,
    preferenceWeights: normalizePreferenceWeights(DEFAULT_PREFERENCE_WEIGHTS),
    replyPaceByPerson: {} as Record<string, ReplyPaceSignal>,
    agentGreetedIds: [] as string[],
    admirerIds: ["p4", "p5", "p6", "p7", "p8", "p9"],
    dailySwipes: { date: todayDateKey(), count: 0 },
    posts: createInitialPosts(now),
    postInvites: [
      {
        id: "inv_demo_1",
        postId: "po_me_1",
        postAuthorId: "me",
        requesterId: "p5",
        requesterName: PEOPLE[5]?.name ?? "Luca",
        requesterAvatar: PEOPLE[5]?.avatar ?? "🍓",
        postText: "這週六下午想去大稻埕喝手沖順便拍底片，有人想一起嗎？☕️📷",
        activityTag: "喝咖啡",
        note: "+1！我也超愛大稻埕手沖咖啡廳，週末有空 ✨",
        status: "pending",
        createdAt: now - 18 * 60000,
      },
    ] as PostInvite[],
    capsulesByPerson: {
      p0: [
        {
          id: "cap_demo_p0",
          personId: "p0",
          ownerIsMe: false,
          mediaType: "photo",
          caption: "週末去陽明山偷拍的秘密日落 🌅",
          requiredTurns: 2,
          createdAt: now - 45 * 60000,
          localMediaUrl: PEOPLE[0]?.photo,
        },
      ],
      p1: [
        {
          id: "cap_demo_p1",
          personId: "p1",
          ownerIsMe: false,
          mediaType: "voice",
          caption: "在雨天咖啡廳錄給你的 12 秒悄悄話 ☕️",
          durationSec: 12,
          requiredTurns: 2,
          createdAt: now - 55 * 60000,
        },
      ],
    } as Record<string, MediaCapsule[]>,
  };
}

const DEFAULT_PRIVACY: PrivacySettings = {
  showCity: true,
  showOnline: true,
  incognito: false,
};

export type AuthMode = "demo" | "supabase";

export type PresenceActivity = "online" | "typing" | "recording";

export type UserPresence = {
  userId: string;
  status: PresenceActivity;
  activeMatchId?: string | null;
  updatedAt: number;
};

export type CloudFeedDelta =
  | { type: "post_insert"; post: FeedPost }
  | { type: "post_delete"; postId: string }
  | { type: "comment_insert"; postId: string; comment: PostComment }
  | { type: "comment_delete"; postId: string; commentId: string }
  | { type: "like_insert"; postId: string; userId: string; isMine: boolean }
  | { type: "like_delete"; postId: string; userId: string; isMine: boolean };

export type CloudMatchEvent =
  | { type: "upsert"; matchId: string; partnerId: string; match: MatchRecord }
  | { type: "delete"; matchId: string; partnerId?: string };

export type PostInviteStatus = "pending" | "accepted" | "declined";

export type PostInvite = {
  id: string;
  postId: string;
  postAuthorId: string;
  requesterId: string;
  requesterName: string;
  requesterAvatar: string;
  postText: string;
  activityTag?: string;
  note?: string;
  status: PostInviteStatus;
  matchId?: string;
  createdAt: number;
  respondedAt?: number;
};

export type CloudPostInviteEvent =
  | { type: "upsert"; invite: PostInvite }
  | { type: "delete"; inviteId: string };

export type MediaCapsuleType = "photo" | "voice";

export type MediaCapsule = {
  id: string;
  matchId?: string;
  personId: string;
  ownerIsMe: boolean;
  mediaType: MediaCapsuleType;
  storagePath?: string;
  caption: string;
  durationSec?: number;
  requiredTurns: number;
  unlockedAt?: number | null;
  createdAt: number;
  localMediaUrl?: string;
  signedUrl?: string;
  signedUrlExpiresAt?: number;
};

export type CloudMediaCapsuleEvent =
  | { type: "upsert"; personId: string; capsule: MediaCapsule }
  | { type: "delete"; personId: string; capsuleId: string };

export function computeMutualTurns(messages: ChatMsg[]): {
  myCount: number;
  partnerCount: number;
  mutualTurns: number;
} {
  let myCount = 0;
  let partnerCount = 0;
  for (const m of messages) {
    if (m.mine) myCount++;
    else partnerCount++;
  }
  return {
    myCount,
    partnerCount,
    mutualTurns: Math.min(myCount, partnerCount),
  };
}

export function canBroadcastPresence(privacy: PrivacySettings): boolean {
  return Boolean(privacy.showOnline) && !privacy.incognito;
}

export function isPersonVisibleOnline(
  personId: string,
  onlineByUserId: Record<string, UserPresence>,
  privacy: PrivacySettings,
  authMode: AuthMode,
): boolean {
  if (!canBroadcastPresence(privacy)) return false;
  if (onlineByUserId[personId]) return true;
  if (authMode === "supabase" && !personId.startsWith("p")) return false;
  let sum = 0;
  for (let i = 0; i < personId.length; i++) sum += personId.charCodeAt(i);
  return sum % 3 !== 2;
}

export function mergePeople(cloudPeople: Person[]): Person[] {
  if (!cloudPeople.length) return PEOPLE;
  const seen = new Set(cloudPeople.map((p) => p.id));
  return [...cloudPeople, ...PEOPLE.filter((p) => !seen.has(p.id))];
}

function createInitialState() {
  return {
    authMode: "demo" as AuthMode,
    cloudUserId: null as string | null,
    cloudEmail: null as string | null,
    cloudPeople: [] as Person[],
    matchIdByPerson: {} as Record<string, string>,
    stage: "wallet" as Stage,
    wallet: null as { name: string; address: string } | null,
    nickname: "",
    mbti: ME.mbti,
    city: ME.city,
    tags: [] as string[],
    photos: 0,
    bio: ME.bio,
    avatarDataUrl: null as string | null,
    photoUrls: [] as string[],
    verified: false,
    verifiedAt: null as number | null,
    trust: ME.trust,
    privacy: { ...DEFAULT_PRIVACY },
    plan: "Free" as PlanTier,
    planExpiresAt: null as number | null,
    soulProfile: { ...DEFAULT_SOUL_PROFILE },
    agentEnabled: true,
    onlineByUserId: {} as Record<string, UserPresence>,
    localChatActivity: {
      matchId: null as string | null,
      status: "online" as PresenceActivity,
    },
    ...createInitialDemoData(),
  };
}

export type CloudHydratePayload = {
  nickname?: string;
  mbti?: string;
  city?: string;
  bio?: string;
  tags?: string[];
  avatarDataUrl?: string | null;
  photoUrls?: string[];
  verified?: boolean;
  verifiedAt?: number | null;
  trust?: number;
  walletAddress?: string | null;
  plan?: PlanTier;
  planExpiresAt?: number | null;
  soulProfile?: SoulProfile;
  privacy?: PrivacySettings;
  people?: Person[];
  swiped?: Record<string, SwipeKind>;
  blocked?: string[];
  admirerIds?: string[];
  matches?: MatchRecord[];
  matchIdByPerson?: Record<string, string>;
  messagesByPerson?: Record<string, ChatMsg[]>;
  replyPaceByPerson?: Record<string, ReplyPaceSignal>;
  posts?: FeedPost[];
  postInvites?: PostInvite[];
  capsulesByPerson?: Record<string, MediaCapsule[]>;
};

export type State = ReturnType<typeof createInitialState> & {
  setCloudSession: (user: { id: string; email: string } | null) => void;
  setCloudPeople: (people: Person[]) => void;
  mergeCloudProfile: (person: Person) => void;
  setOnlineByUserId: (onlineByUserId: Record<string, UserPresence>) => void;
  setLocalChatActivity: (matchId: string | null, status: PresenceActivity) => void;
  setMatchId: (personId: string, matchId: string) => void;
  hydrateFromCloud: (payload: CloudHydratePayload) => void;
  setPostsFromCloud: (posts: FeedPost[]) => void;
  applyCloudFeedDelta: (delta: CloudFeedDelta) => void;
  applyCloudMatchEvent: (event: CloudMatchEvent) => void;
  applyCloudPostInviteEvent: (event: CloudPostInviteEvent) => void;
  applyCloudMediaCapsuleEvent: (event: CloudMediaCapsuleEvent) => void;
  addMediaCapsule: (
    personId: string,
    capsule: Omit<MediaCapsule, "id" | "personId" | "createdAt"> & { id?: string },
  ) => MediaCapsule;
  markMediaCapsuleUnlocked: (
    personId: string,
    capsuleId: string,
    opts?: { signedUrl?: string; signedUrlExpiresAt?: number; unlockedAt?: number },
  ) => void;
  upsertCloudMessage: (personId: string, msg: ChatMsg, markRead?: boolean) => void;
  setStage: (s: Stage) => void;
  setWallet: (w: { name: string; address: string } | null) => void;
  setNickname: (n: string) => void;
  setMbti: (mbti: string) => void;
  setCity: (city: string) => void;
  setTags: (t: string[]) => void;
  setPhotos: (n: number) => void;
  setBio: (bio: string) => void;
  setAvatarDataUrl: (url: string | null) => void;
  addPhotoUrl: (url: string) => void;
  removePhotoUrl: (index: number) => void;
  setVerified: (
    v: boolean,
    opts?: { verifiedAt?: number | null; trust?: number },
  ) => void;
  toggleBlock: (id: string) => void;
  updatePrivacy: (patch: Partial<PrivacySettings>) => void;
  setPlan: (plan: PlanTier, expiresAt?: number | null) => void;
  setSoulProfile: (patch: Partial<SoulProfile>) => void;
  setAgentEnabled: (on: boolean) => void;
  agentGreetPerson: (personId: string, opener: string) => void;
  acceptAdmirer: (personId: string) => { matched: boolean; match?: MatchRecord };
  dismissAdmirer: (personId: string) => void;
  addPost: (post: { text: string; activityTag?: string; imageUrl?: string }) => void;
  toggleLikePost: (postId: string) => void;
  addCommentToPost: (postId: string, text: string) => void;
  sendPostInvite: (postId: string, note?: string, overrideId?: string) => PostInvite | null;
  cancelPostInvite: (inviteId: string) => void;
  respondPostInvite: (
    inviteId: string,
    decision: "accepted" | "declined",
    cloudMatchId?: string | null,
  ) => {
    accepted: boolean;
    partnerId?: string;
    postQuote?: PostQuote;
    match?: MatchRecord;
  };
  recordSwipe: (
    personId: string,
    kind: SwipeKind,
    opts?: { isBlind?: boolean; mode?: DiscoverMode; forceMatch?: boolean },
  ) => { matched: boolean; match?: MatchRecord };
  undoSwipe: (personId: string) => void;
  resetSwipes: () => void;
  unmatch: (personId: string) => void;
  extendMatch: (personId: string) => boolean;
  rescueMatchWithCapsule: (personId: string) => { rescued: boolean; newExpiresAt?: number };
  addMessage: (
    personId: string,
    msg: {
      text: string;
      mine: boolean;
      loved?: boolean;
      markRead?: boolean;
      audioDataUrl?: string;
      audioSec?: number;
      imageUrl?: string;
      postQuote?: PostQuote;
      cardPayload?: IcebreakerCardPayload;
      read?: boolean;
    },
  ) => ChatMsg;
  markMyMessagesRead: (personId: string) => void;
  toggleLoveMessage: (personId: string, msgId: string) => void;
  markChatRead: (personId: string) => void;
  pushNotification: (n: Omit<NotificationItem, "id" | "createdAt" | "read"> & { read?: boolean }) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  activateBoost: () => void;
  setQuizResult: (answers: number[], persona: string) => void;
  clearQuiz: () => void;
  resetDemoData: () => void;
  reset: () => void;
};

export const useApp = create<State>()(
  persist(
    (set, get) => ({
      ...createInitialState(),
      setCloudSession: (user) =>
        set((s) => {
          if (user) {
            return { authMode: "supabase", cloudUserId: user.id, cloudEmail: user.email };
          }
          const wasCloud = s.authMode === "supabase" || Boolean(s.cloudUserId);
          if (wasCloud) {
            const freshDemo = createInitialDemoData();
            return {
              authMode: "demo",
              cloudUserId: null,
              cloudEmail: null,
              cloudPeople: [],
              matchIdByPerson: {},
              replyPaceByPerson: {},
              onlineByUserId: {},
              postInvites: freshDemo.postInvites,
              capsulesByPerson: freshDemo.capsulesByPerson,
              localChatActivity: { matchId: null, status: "online" },
            };
          }
          return {
            authMode: "demo",
            cloudUserId: null,
            cloudEmail: null,
            cloudPeople: [],
            matchIdByPerson: {},
            replyPaceByPerson: {},
            onlineByUserId: {},
            localChatActivity: { matchId: null, status: "online" },
          };
        }),
      setCloudPeople: (cloudPeople) => set({ cloudPeople }),
      mergeCloudProfile: (person) =>
        set((s) => {
          const exists = s.cloudPeople.some((p) => p.id === person.id);
          return {
            cloudPeople: exists
              ? s.cloudPeople.map((p) => (p.id === person.id ? person : p))
              : [person, ...s.cloudPeople],
          };
        }),
      setOnlineByUserId: (onlineByUserId) => set({ onlineByUserId }),
      setLocalChatActivity: (matchId, status) =>
        set((s) =>
          s.localChatActivity.matchId === matchId && s.localChatActivity.status === status
            ? s
            : { localChatActivity: { matchId, status } },
        ),
      setMatchId: (personId, matchId) =>
        set((s) => ({
          matchIdByPerson: { ...s.matchIdByPerson, [personId]: matchId },
        })),
      hydrateFromCloud: (payload) =>
        set((s) => ({
          nickname: payload.nickname !== undefined ? payload.nickname : s.nickname,
          mbti:
            typeof payload.mbti === "string" && payload.mbti.trim()
              ? payload.mbti.trim()
              : s.mbti,
          city:
            typeof payload.city === "string" && payload.city.trim()
              ? payload.city.trim()
              : s.city,
          bio: payload.bio !== undefined ? payload.bio : s.bio,
          tags: payload.tags !== undefined ? payload.tags : s.tags,
          avatarDataUrl:
            payload.avatarDataUrl !== undefined ? payload.avatarDataUrl : s.avatarDataUrl,
          photoUrls: payload.photoUrls !== undefined ? payload.photoUrls : s.photoUrls,
          photos:
            payload.photoUrls !== undefined ? payload.photoUrls.length : s.photos,
          verified: payload.verified !== undefined ? payload.verified : s.verified,
          verifiedAt:
            payload.verifiedAt !== undefined ? payload.verifiedAt : s.verifiedAt,
          trust: typeof payload.trust === "number" ? payload.trust : s.trust,
          wallet:
            payload.walletAddress !== undefined
              ? payload.walletAddress
                ? {
                    name: s.wallet?.name || "SIWE Wallet",
                    address: payload.walletAddress,
                  }
                : null
              : s.wallet,
          plan: payload.plan !== undefined ? payload.plan : s.plan,
          planExpiresAt:
            payload.planExpiresAt !== undefined ? payload.planExpiresAt : s.planExpiresAt,
          soulProfile: payload.soulProfile ?? s.soulProfile,
          privacy: payload.privacy ?? s.privacy,
          cloudPeople: payload.people ?? s.cloudPeople,
          swiped: payload.swiped ?? s.swiped,
          blocked: payload.blocked ?? s.blocked,
          admirerIds: payload.admirerIds ?? s.admirerIds,
          matches: payload.matches ?? s.matches,
          matchIdByPerson: payload.matchIdByPerson ?? s.matchIdByPerson,
          messagesByPerson: payload.messagesByPerson ?? s.messagesByPerson,
          replyPaceByPerson: payload.replyPaceByPerson ?? s.replyPaceByPerson,
          posts: payload.posts !== undefined ? payload.posts : s.posts,
          postInvites:
            payload.postInvites !== undefined ? payload.postInvites : s.postInvites,
          capsulesByPerson:
            payload.capsulesByPerson !== undefined
              ? payload.capsulesByPerson
              : s.capsulesByPerson,
        })),
      setPostsFromCloud: (posts) => set({ posts }),
      addMediaCapsule: (personId, input) => {
        const capsule: MediaCapsule = {
          id: input.id ?? genId("cap"),
          personId,
          matchId: input.matchId,
          ownerIsMe: input.ownerIsMe,
          mediaType: input.mediaType,
          storagePath: input.storagePath,
          caption: input.caption.trim().slice(0, 120),
          durationSec: input.durationSec,
          requiredTurns: Math.max(1, Math.min(10, input.requiredTurns)),
          unlockedAt: input.unlockedAt ?? null,
          createdAt: Date.now(),
          localMediaUrl: input.localMediaUrl,
          signedUrl: input.signedUrl,
          signedUrlExpiresAt: input.signedUrlExpiresAt,
        };
        set((s) => ({
          capsulesByPerson: {
            ...s.capsulesByPerson,
            [personId]: [capsule, ...(s.capsulesByPerson[personId] ?? [])],
          },
        }));
        return capsule;
      },
      markMediaCapsuleUnlocked: (personId, capsuleId, opts) =>
        set((s) => ({
          capsulesByPerson: {
            ...s.capsulesByPerson,
            [personId]: (s.capsulesByPerson[personId] ?? []).map((cap) =>
              cap.id === capsuleId
                ? {
                    ...cap,
                    unlockedAt: opts?.unlockedAt ?? cap.unlockedAt ?? Date.now(),
                    signedUrl: opts?.signedUrl ?? cap.signedUrl,
                    signedUrlExpiresAt: opts?.signedUrlExpiresAt ?? cap.signedUrlExpiresAt,
                  }
                : cap,
            ),
          },
        })),
      applyCloudMediaCapsuleEvent: (event) =>
        set((s) => {
          const list = s.capsulesByPerson[event.personId] ?? [];
          if (event.type === "delete") {
            return {
              capsulesByPerson: {
                ...s.capsulesByPerson,
                [event.personId]: list.filter((c) => c.id !== event.capsuleId),
              },
            };
          }
          const idx = list.findIndex((c) => c.id === event.capsule.id);
          const prev = idx >= 0 ? list[idx] : undefined;
          const merged: MediaCapsule = {
            ...event.capsule,
            // Preserve active ephemeral signedUrl already granted in memory
            signedUrl: prev?.signedUrl,
            signedUrlExpiresAt: prev?.signedUrlExpiresAt,
          };
          const nextList =
            idx >= 0
              ? list.map((c, i) => (i === idx ? merged : c))
              : [merged, ...list];
          return {
            capsulesByPerson: {
              ...s.capsulesByPerson,
              [event.personId]: nextList,
            },
          };
        }),
      applyCloudPostInviteEvent: (event) =>
        set((s) => {
          if (event.type === "delete") {
            return {
              postInvites: s.postInvites.filter((inv) => inv.id !== event.inviteId),
            };
          }
          const incoming = event.invite;
          const prevIdx = s.postInvites.findIndex((inv) => inv.id === incoming.id);
          const prev = prevIdx >= 0 ? s.postInvites[prevIdx] : undefined;
          const nextInvites =
            prevIdx >= 0
              ? s.postInvites.map((inv, idx) => (idx === prevIdx ? incoming : inv))
              : [incoming, ...s.postInvites];

          const myId = s.cloudUserId ?? "me";
          const isOutgoingAccepted =
            incoming.requesterId === myId &&
            incoming.status === "accepted" &&
            prev?.status !== "accepted";

          if (!isOutgoingAccepted) {
            return { postInvites: nextInvites };
          }

          const partnerId = incoming.postAuthorId;
          const partner = mergePeople(s.cloudPeople).find((p) => p.id === partnerId);
          const nextMap = incoming.matchId
            ? { ...s.matchIdByPerson, [partnerId]: incoming.matchId }
            : s.matchIdByPerson;
          const notif: NotificationItem = {
            id: genId("notif"),
            type: "match",
            text: `${partner?.name ?? "貼文作者"} 接受了你的 +1 同頻邀約！`,
            createdAt: Date.now(),
            read: false,
            targetPath: `/chat/${partnerId}`,
          };
          return {
            postInvites: nextInvites,
            matchIdByPerson: nextMap,
            notifications: [notif, ...s.notifications].slice(0, 30),
          };
        }),
      applyCloudFeedDelta: (delta) =>
        set((s) => {
          if (delta.type === "post_insert") {
            if (s.posts.some((p) => p.id === delta.post.id)) return s;
            if (delta.post.authorId === undefined) {
              const optIdx = s.posts.findIndex(
                (p) =>
                  p.id.startsWith("post_") &&
                  p.text.trim() === delta.post.text.trim() &&
                  Math.abs(p.createdAt - delta.post.createdAt) < 15_000,
              );
              if (optIdx >= 0) {
                const nextPosts = [...s.posts];
                nextPosts[optIdx] = {
                  ...s.posts[optIdx],
                  id: delta.post.id,
                  createdAt: delta.post.createdAt,
                };
                return { posts: nextPosts };
              }
            }
            return { posts: [delta.post, ...s.posts] };
          }
          if (delta.type === "post_delete") {
            return { posts: s.posts.filter((p) => p.id !== delta.postId) };
          }
          if (delta.type === "comment_insert") {
            return {
              posts: s.posts.map((p) => {
                if (p.id !== delta.postId) return p;
                if (p.commentsList.some((c) => c.id === delta.comment.id)) return p;
                const optIdx = p.commentsList.findIndex(
                  (c) =>
                    c.id.startsWith("cmt_") &&
                    c.text.trim() === delta.comment.text.trim() &&
                    Math.abs(c.createdAt - delta.comment.createdAt) < 15_000,
                );
                if (optIdx >= 0) {
                  const nextComments = [...p.commentsList];
                  nextComments[optIdx] = delta.comment;
                  return { ...p, commentsList: nextComments };
                }
                return { ...p, commentsList: [...p.commentsList, delta.comment] };
              }),
            };
          }
          if (delta.type === "comment_delete") {
            return {
              posts: s.posts.map((p) =>
                p.id === delta.postId
                  ? {
                      ...p,
                      commentsList: p.commentsList.filter((c) => c.id !== delta.commentId),
                    }
                  : p,
              ),
            };
          }
          if (delta.type === "like_insert") {
            return {
              posts: s.posts.map((p) => {
                if (p.id !== delta.postId) return p;
                if (delta.isMine && p.liked) return p;
                return {
                  ...p,
                  likes: p.likes + 1,
                  liked: p.liked || delta.isMine,
                };
              }),
            };
          }
          if (delta.type === "like_delete") {
            return {
              posts: s.posts.map((p) => {
                if (p.id !== delta.postId) return p;
                if (delta.isMine && !p.liked) return p;
                return {
                  ...p,
                  likes: Math.max(0, p.likes - 1),
                  liked: delta.isMine ? false : p.liked,
                };
              }),
            };
          }
          return s;
        }),
      applyCloudMatchEvent: (event) =>
        set((s) => {
          if (event.type === "delete") {
            const partnerId =
              event.partnerId ??
              Object.entries(s.matchIdByPerson).find(([, mId]) => mId === event.matchId)?.[0];
            if (!partnerId) return s;
            const nextMap = { ...s.matchIdByPerson };
            delete nextMap[partnerId];
            return {
              matches: s.matches.filter((m) => m.personId !== partnerId),
              matchIdByPerson: nextMap,
            };
          }

          const nextMap = { ...s.matchIdByPerson, [event.partnerId]: event.matchId };
          const existingIdx = s.matches.findIndex((m) => m.personId === event.partnerId);
          if (existingIdx >= 0) {
            const cur = s.matches[existingIdx];
            const nextMatches = [...s.matches];
            nextMatches[existingIdx] = {
              ...cur,
              expiresAt: event.match.expiresAt,
              extended: event.match.extended,
              capsuleRescued: event.match.capsuleRescued ?? cur.capsuleRescued,
              isBlind: event.match.isBlind,
              blindMessagesCount: event.match.blindMessagesCount,
              mode: event.match.mode,
            };
            return { matches: nextMatches, matchIdByPerson: nextMap };
          }

          const partner = mergePeople(s.cloudPeople).find((p) => p.id === event.partnerId);
          const notif: NotificationItem = {
            id: genId("notif"),
            type: "match",
            text: `你和${partner?.name ?? "新朋友"}配對成功！`,
            createdAt: Date.now(),
            read: false,
            targetPath: `/chat/${event.partnerId}`,
          };
          return {
            matches: [event.match, ...s.matches],
            matchIdByPerson: nextMap,
            admirerIds: s.admirerIds.filter((id) => id !== event.partnerId),
            notifications: [notif, ...s.notifications].slice(0, 30),
          };
        }),
      upsertCloudMessage: (personId, msg, markRead = false) =>
        set((s) => {
          const existing = s.messagesByPerson[personId] ?? [];
          const existingIdx = existing.findIndex((m) => m.id === msg.id);
          if (existingIdx >= 0) {
            const prev = existing[existingIdx];
            const nextRead = msg.read ?? prev.read;
            const nextLoved = msg.loved ?? prev.loved;
            const nextText = msg.text ?? prev.text;
            const nextCard = msg.cardPayload ?? prev.cardPayload;
            if (
              prev.loved === nextLoved &&
              prev.read === nextRead &&
              prev.text === nextText &&
              JSON.stringify(prev.cardPayload) === JSON.stringify(nextCard)
            ) {
              return s;
            }
            const nextMsgs = [...existing];
            nextMsgs[existingIdx] = {
              ...prev,
              text: nextText,
              loved: nextLoved,
              read: nextRead,
              cardPayload: nextCard,
            };
            return {
              messagesByPerson: {
                ...s.messagesByPerson,
                [personId]: nextMsgs,
              },
            };
          }
          const now = Date.now();
          const hasMatch = s.matches.some((m) => m.personId === personId);
          const nextMatches = hasMatch
            ? s.matches.map((m) => {
                if (m.personId !== personId) return m;
                return {
                  ...m,
                  unread: msg.mine || markRead ? 0 : m.unread + 1,
                  blindMessagesCount: m.isBlind
                    ? (m.blindMessagesCount ?? 0) + 1
                    : m.blindMessagesCount,
                };
              })
            : [
                {
                  personId,
                  matchedAt: now,
                  expiresAt: now + DAY,
                  unread: msg.mine || markRead ? 0 : 1,
                  mode: "normal" as DiscoverMode,
                },
                ...s.matches,
              ];

          const nextMsgs = [...existing, msg];
          const nextWeights = applyConversationConversionSignals(
            s,
            personId,
            nextMsgs,
            nextMatches,
            msg,
          );

          return {
            matches: nextMatches,
            messagesByPerson: {
              ...s.messagesByPerson,
              [personId]: nextMsgs,
            },
            preferenceWeights: nextWeights,
          };
        }),
      setStage: (stage) => set({ stage }),
      setWallet: (wallet) => set({ wallet }),
      setNickname: (nickname) => set({ nickname }),
      setMbti: (mbti) =>
        set((s) => ({ mbti: mbti.trim() ? mbti.trim() : s.mbti })),
      setCity: (city) =>
        set((s) => ({ city: city.trim() ? city.trim() : s.city })),
      setTags: (tags) => set({ tags }),
      setPhotos: (photos) => set({ photos }),
      setBio: (bio) => set({ bio }),
      setAvatarDataUrl: (avatarDataUrl) => set({ avatarDataUrl }),
      addPhotoUrl: (url) =>
        set((s) => {
          const next = [...s.photoUrls, url].slice(0, 6);
          return { photoUrls: next, photos: Math.max(s.photos, next.length) };
        }),
      removePhotoUrl: (index) =>
        set((s) => {
          const next = s.photoUrls.filter((_, i) => i !== index);
          return { photoUrls: next, photos: next.length };
        }),
      setVerified: (verified, opts) =>
        set((s) => ({
          verified,
          verifiedAt:
            opts?.verifiedAt !== undefined
              ? opts.verifiedAt
              : verified
                ? Date.now()
                : null,
          trust:
            opts?.trust !== undefined
              ? opts.trust
              : verified && !s.verified
                ? Math.min(99, s.trust + 7)
                : s.trust,
        })),
      toggleBlock: (id) => {
        const cur = get().blocked;
        set({
          blocked: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
        });
      },
      updatePrivacy: (patch) =>
        set((s) => ({ privacy: { ...s.privacy, ...patch } })),
      setPlan: (plan, expiresAt = null) => set({ plan, planExpiresAt: expiresAt }),
      setSoulProfile: (patch) =>
        set((s) => ({ soulProfile: { ...s.soulProfile, ...patch } })),
      setAgentEnabled: (agentEnabled) => set({ agentEnabled }),

      agentGreetPerson: (personId, opener) => {
        const state = get();
        const now = Date.now();
        const person = mergePeople(state.cloudPeople).find((p) => p.id === personId);
        const alreadyMatched = state.matches.some((m) => m.personId === personId);
        const prevMsgs = state.messagesByPerson[personId] ?? [];
        const msg: ChatMsg = {
          id: genId("msg"),
          text: opener,
          mine: true,
          read: state.plan === "Premium",
          createdAt: now,
        };
        const nextMatches = alreadyMatched
          ? state.matches
          : [
              {
                personId,
                matchedAt: now,
                expiresAt: now + DAY,
                unread: 0,
                mode: "normal" as DiscoverMode,
              },
              ...state.matches,
            ];
        const nextGreeted = state.agentGreetedIds.includes(personId)
          ? state.agentGreetedIds
          : [...state.agentGreetedIds, personId];
        const nextMsgs = [...prevMsgs, msg];
        const nextWeights = applyConversationConversionSignals(
          state,
          personId,
          nextMsgs,
          nextMatches,
          msg,
        );

        set({
          matches: nextMatches,
          messagesByPerson: {
            ...state.messagesByPerson,
            [personId]: nextMsgs,
          },
          preferenceWeights: nextWeights,
          agentGreetedIds: nextGreeted,
          notifications: [
            {
              id: genId("notif"),
              type: "message" as NotificationType,
              text: `🤖 DELULU 已替你向 ${person?.name ?? "新朋友"} 打招呼`,
              createdAt: now,
              read: false,
              targetPath: `/chat/${personId}`,
            },
            ...state.notifications,
          ].slice(0, 30),
        });
      },

      acceptAdmirer: (personId) => {
        const res = get().recordSwipe(personId, "like", { forceMatch: true });
        set((s) => ({
          admirerIds: s.admirerIds.filter((id) => id !== personId),
        }));
        return res;
      },

      dismissAdmirer: (personId) =>
        set((s) => ({
          admirerIds: s.admirerIds.filter((id) => id !== personId),
          swiped: { ...s.swiped, [personId]: "pass" },
        })),

      addPost: ({ text, activityTag, imageUrl }) => {
        const state = get();
        const now = Date.now();
        const newPost: FeedPost = {
          id: genId("post"),
          author: state.nickname || "我",
          avatar: "💜",
          createdAt: now,
          text,
          likes: 0,
          liked: false,
          activityTag,
          imageUrl,
          commentsList: [],
        };
        set({ posts: [newPost, ...state.posts] });
      },

      toggleLikePost: (postId) =>
        set((s) => ({
          posts: s.posts.map((p) =>
            p.id === postId
              ? { ...p, liked: !p.liked, likes: p.liked ? Math.max(0, p.likes - 1) : p.likes + 1 }
              : p,
          ),
        })),

      addCommentToPost: (postId, text) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        const state = get();
        const comment: PostComment = {
          id: genId("cmt"),
          author: state.nickname || "我",
          avatar: "💜",
          text: trimmed,
          createdAt: Date.now(),
        };
        set({
          posts: state.posts.map((p) =>
            p.id === postId
              ? { ...p, commentsList: [...p.commentsList, comment] }
              : p,
          ),
        });
      },

      sendPostInvite: (postId, note, overrideId) => {
        const state = get();
        const post = state.posts.find((p) => p.id === postId);
        if (!post || !post.authorId) return null;
        if (state.matches.some((m) => m.personId === post.authorId)) return null;

        const myId = state.cloudUserId ?? "me";
        const existing = state.postInvites.find(
          (inv) => inv.postId === postId && inv.requesterId === myId,
        );
        if (existing) return existing;

        const trimmedNote = note?.trim().slice(0, 140) || undefined;
        const created: PostInvite = {
          id: overrideId ?? genId("inv"),
          postId,
          postAuthorId: post.authorId,
          requesterId: myId,
          requesterName: state.nickname || "我",
          requesterAvatar: "💜",
          postText: post.text,
          activityTag: post.activityTag,
          note: trimmedNote,
          status: "pending",
          createdAt: Date.now(),
        };
        set({ postInvites: [created, ...state.postInvites] });
        return created;
      },

      cancelPostInvite: (inviteId) =>
        set((s) => ({
          postInvites: s.postInvites.filter((inv) => inv.id !== inviteId),
        })),

      respondPostInvite: (inviteId, decision, cloudMatchId) => {
        const state = get();
        const invite = state.postInvites.find((inv) => inv.id === inviteId);
        if (!invite) return { accepted: false };

        const now = Date.now();
        const updatedInvites = state.postInvites.map((inv) =>
          inv.id === inviteId
            ? {
                ...inv,
                status: decision,
                matchId: cloudMatchId ?? inv.matchId,
                respondedAt: now,
              }
            : inv,
        );

        if (decision === "declined") {
          set({ postInvites: updatedInvites });
          return { accepted: false };
        }

        const myId = state.cloudUserId ?? "me";
        const partnerId =
          invite.requesterId === myId ? invite.postAuthorId : invite.requesterId;
        const partner = mergePeople(state.cloudPeople).find((p) => p.id === partnerId);
        const existingMatch = state.matches.find((m) => m.personId === partnerId);

        const matchRecord: MatchRecord = existingMatch ?? {
          personId: partnerId,
          matchedAt: now,
          expiresAt: now + DAY,
          unread: 0,
          isBlind: false,
          blindMessagesCount: 0,
          mode: "normal",
        };

        const nextMatches = existingMatch
          ? state.matches
          : [matchRecord, ...state.matches];

        const nextMatchIdMap = cloudMatchId
          ? { ...state.matchIdByPerson, [partnerId]: cloudMatchId }
          : state.matchIdByPerson;

        const nextNotifs = existingMatch
          ? state.notifications
          : [
              {
                id: genId("notif"),
                type: "match" as const,
                text: `你和${partner?.name ?? invite.requesterName ?? "新朋友"}因為貼文「想同頻 +1」配對成功！`,
                createdAt: now,
                read: false,
                targetPath: `/chat/${partnerId}`,
              },
              ...state.notifications,
            ].slice(0, 30);

        set({
          postInvites: updatedInvites,
          matches: nextMatches,
          matchIdByPerson: nextMatchIdMap,
          admirerIds: state.admirerIds.filter((id) => id !== partnerId),
          notifications: nextNotifs,
        });

        return {
          accepted: true,
          partnerId,
          postQuote: {
            postId: invite.postId,
            author:
              invite.postAuthorId === myId
                ? state.nickname || "我"
                : partner?.name ?? "PurCCer",
            text: invite.postText,
          },
          match: matchRecord,
        };
      },

      recordSwipe: (personId, kind, opts) => {
        const now = Date.now();
        const state = get();
        const person = mergePeople(state.cloudPeople).find((p) => p.id === personId);
        const today = todayDateKey();
        const nextDaily = {
          date: today,
          count: state.dailySwipes.date === today ? state.dailySwipes.count + 1 : 1,
        };
        const nextWeights = person
          ? updatePreferencesFromSwipe(state.preferenceWeights, person, kind)
          : state.preferenceWeights;
        const nextSwiped = { ...state.swiped, [personId]: kind };

        if (kind === "pass") {
          set({
            swiped: nextSwiped,
            preferenceWeights: nextWeights,
            dailySwipes: nextDaily,
          });
          return { matched: false };
        }

        const shouldMatch =
          opts?.forceMatch ?? (kind === "super" ? true : Math.random() < 0.65);
        const existing = state.matches.find((m) => m.personId === personId);

        if (!shouldMatch || existing) {
          set({
            swiped: nextSwiped,
            preferenceWeights: nextWeights,
            dailySwipes: nextDaily,
          });
          return { matched: !!existing && shouldMatch, match: existing };
        }

        const newMatch: MatchRecord = {
          personId,
          matchedAt: now,
          expiresAt: now + DAY,
          unread: 1,
          isBlind: !!opts?.isBlind,
          blindMessagesCount: 0,
          mode: opts?.mode ?? "normal",
        };
        const existingMsgs = state.messagesByPerson[personId];
        const nextMsgs = existingMsgs?.length
          ? existingMsgs
          : [
              {
                id: genId("msg"),
                text: buildSeededGreeting(personId, state.cloudPeople),
                mine: false,
                createdAt: now,
              },
            ];
        const newNotification: NotificationItem = {
          id: genId("notif"),
          type: "match",
          text: `你和${person?.name ?? "新朋友"}配對成功！`,
          createdAt: now,
          read: false,
          targetPath: `/chat/${personId}`,
        };

        set({
          swiped: nextSwiped,
          preferenceWeights: nextWeights,
          dailySwipes: nextDaily,
          admirerIds: state.admirerIds.filter((id) => id !== personId),
          matches: [newMatch, ...state.matches],
          messagesByPerson: { ...state.messagesByPerson, [personId]: nextMsgs },
          notifications: [newNotification, ...state.notifications].slice(0, 30),
        });
        return { matched: true, match: newMatch };
      },

      undoSwipe: (personId) =>
        set((s) => {
          const hadSwipe = Boolean(s.swiped[personId]);
          const next = { ...s.swiped };
          delete next[personId];
          const today = todayDateKey();
          const nextDaily =
            hadSwipe && s.dailySwipes.date === today && s.dailySwipes.count > 0
              ? { date: today, count: s.dailySwipes.count - 1 }
              : s.dailySwipes;
          return { swiped: next, dailySwipes: nextDaily };
        }),

      resetSwipes: () => set({ swiped: {} }),

      unmatch: (personId) =>
        set((s) => ({
          matches: s.matches.filter((m) => m.personId !== personId),
        })),

      extendMatch: (personId) => {
        const match = get().matches.find((m) => m.personId === personId);
        if (!match || match.extended) return false;
        set((s) => ({
          matches: s.matches.map((m) =>
            m.personId === personId
              ? { ...m, expiresAt: m.expiresAt + DAY, extended: true }
              : m,
          ),
        }));
        return true;
      },

      rescueMatchWithCapsule: (personId) => {
        const state = get();
        const match = state.matches.find((m) => m.personId === personId);
        if (!match || match.capsuleRescued) return { rescued: false };
        const now = Date.now();
        const newExpiresAt = Math.max(match.expiresAt, now) + 12 * HOUR;
        const person = mergePeople(state.cloudPeople).find((p) => p.id === personId);
        const notif: NotificationItem = {
          id: genId("notif"),
          type: "match",
          text: `⏳ 話題膠囊已免費為你和${person?.name ?? "新朋友"}續命 +12 小時 ✨`,
          createdAt: now,
          read: false,
          targetPath: `/chat/${personId}`,
        };
        set((s) => ({
          matches: s.matches.map((m) =>
            m.personId === personId
              ? { ...m, expiresAt: newExpiresAt, capsuleRescued: true }
              : m,
          ),
          notifications: [notif, ...s.notifications].slice(0, 30),
        }));
        return { rescued: true, newExpiresAt };
      },

      addMessage: (personId, msg) => {
        const now = Date.now();
        const state = get();
        const created: ChatMsg = {
          id: genId("msg"),
          text: msg.text,
          mine: msg.mine,
          loved: msg.loved,
          audioDataUrl: msg.audioDataUrl,
          audioSec: msg.audioSec,
          imageUrl: msg.imageUrl,
          postQuote: msg.postQuote,
          cardPayload: msg.cardPayload,
          read: msg.read ?? (msg.mine ? state.plan === "Premium" : true),
          createdAt: now,
        };
        set((s) => {
          const prevMsgs = s.messagesByPerson[personId] ?? [];
          const hasMatch = s.matches.some((m) => m.personId === personId);
          const nextMatches = hasMatch
            ? s.matches.map((m) => {
                if (m.personId !== personId) return m;
                return {
                  ...m,
                  unread: msg.mine || msg.markRead ? 0 : m.unread + 1,
                  blindMessagesCount:
                    msg.mine && m.isBlind
                      ? (m.blindMessagesCount ?? 0) + 1
                      : m.blindMessagesCount,
                };
              })
            : [
                {
                  personId,
                  matchedAt: now,
                  expiresAt: now + DAY,
                  unread: msg.mine || msg.markRead ? 0 : 1,
                  mode: "normal" as DiscoverMode,
                },
                ...s.matches,
              ];

          const nextMsgs = [...prevMsgs, created];
          const nextWeights = applyConversationConversionSignals(
            s,
            personId,
            nextMsgs,
            nextMatches,
            created,
          );

          return {
            matches: nextMatches,
            messagesByPerson: {
              ...s.messagesByPerson,
              [personId]: nextMsgs,
            },
            preferenceWeights: nextWeights,
          };
        });
        return created;
      },

      markMyMessagesRead: (personId) =>
        set((s) => {
          const prev = s.messagesByPerson[personId] ?? [];
          if (!prev.some((m) => m.mine && !m.read)) return s;
          return {
            messagesByPerson: {
              ...s.messagesByPerson,
              [personId]: prev.map((m) => (m.mine ? { ...m, read: true } : m)),
            },
          };
        }),

      toggleLoveMessage: (personId, msgId) =>
        set((s) => ({
          messagesByPerson: {
            ...s.messagesByPerson,
            [personId]: (s.messagesByPerson[personId] ?? []).map((m) =>
              m.id === msgId ? { ...m, loved: !m.loved } : m,
            ),
          },
        })),

      markChatRead: (personId) =>
        set((s) => ({
          matches: s.matches.map((m) =>
            m.personId === personId && m.unread !== 0 ? { ...m, unread: 0 } : m,
          ),
        })),

      pushNotification: (n) =>
        set((s) => ({
          notifications: [
            {
              id: genId("notif"),
              createdAt: Date.now(),
              read: n.read ?? false,
              type: n.type,
              text: n.text,
              targetPath: n.targetPath,
            },
            ...s.notifications,
          ].slice(0, 30),
        })),

      markNotificationRead: (id) =>
        set((s) => ({
          notifications: s.notifications.map((n) =>
            n.id === id ? { ...n, read: true } : n,
          ),
        })),

      markAllNotificationsRead: () =>
        set((s) => ({
          notifications: s.notifications.map((n) => ({ ...n, read: true })),
        })),

      activateBoost: () => {
        const now = Date.now();
        set((s) => ({
          boostUntil: now + 30 * 60 * 1000,
          notifications: [
            {
              id: genId("notif"),
              type: "boost" as NotificationType,
              text: "⚡ Boost 已啟動！接下來 30 分鐘你的曝光度提升 3 倍",
              createdAt: now,
              read: false,
              targetPath: "/discover",
            },
            ...s.notifications,
          ].slice(0, 30),
        }));
      },

      setQuizResult: (quizAnswers, quizPersona) =>
        set({ quizAnswers, quizPersona }),

      clearQuiz: () => set({ quizAnswers: [], quizPersona: null }),

      resetDemoData: () => set(createInitialDemoData()),

      reset: () => set(createInitialState()),
    }),
    {
      name: "purcc-app",
      version: 5,
      storage: createJSONStorage(() => localStorage),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<State>) ?? {};
        return {
          ...currentState,
          ...persisted,
          authMode: persisted.authMode ?? currentState.authMode,
          cloudUserId: persisted.cloudUserId ?? currentState.cloudUserId,
          cloudEmail: persisted.cloudEmail ?? currentState.cloudEmail,
          cloudPeople: Array.isArray(persisted.cloudPeople) ? persisted.cloudPeople : currentState.cloudPeople,
          matchIdByPerson: persisted.matchIdByPerson ?? currentState.matchIdByPerson,
          replyPaceByPerson:
            persisted.replyPaceByPerson &&
            typeof persisted.replyPaceByPerson === "object" &&
            !Array.isArray(persisted.replyPaceByPerson)
              ? persisted.replyPaceByPerson
              : currentState.replyPaceByPerson,
          // Keep Realtime presence ephemeral (never hydrate stale online/typing state from localStorage)
          onlineByUserId: {},
          localChatActivity: { matchId: null, status: "online" },
          privacy: {
            ...DEFAULT_PRIVACY,
            ...(persisted.privacy ?? {}),
          },
          soulProfile: {
            ...DEFAULT_SOUL_PROFILE,
            ...(persisted.soulProfile ?? {}),
          },
          preferenceWeights: normalizePreferenceWeights(persisted.preferenceWeights),
          blocked: Array.isArray(persisted.blocked) ? persisted.blocked : currentState.blocked,
          tags: Array.isArray(persisted.tags) ? persisted.tags : currentState.tags,
          photoUrls: Array.isArray(persisted.photoUrls) ? persisted.photoUrls : currentState.photoUrls,
          swiped: persisted.swiped ?? currentState.swiped,
          matches: Array.isArray(persisted.matches) ? persisted.matches : currentState.matches,
          messagesByPerson:
            persisted.messagesByPerson && typeof persisted.messagesByPerson === "object"
              ? persisted.messagesByPerson
              : currentState.messagesByPerson,
          notifications: Array.isArray(persisted.notifications)
            ? persisted.notifications
            : currentState.notifications,
          quizAnswers: Array.isArray(persisted.quizAnswers)
            ? persisted.quizAnswers
            : currentState.quizAnswers,
          agentGreetedIds: Array.isArray(persisted.agentGreetedIds)
            ? persisted.agentGreetedIds
            : currentState.agentGreetedIds,
          admirerIds: Array.isArray(persisted.admirerIds)
            ? persisted.admirerIds
            : currentState.admirerIds,
          posts: Array.isArray(persisted.posts) ? persisted.posts : currentState.posts,
          postInvites: Array.isArray(persisted.postInvites)
            ? persisted.postInvites
            : currentState.postInvites,
          capsulesByPerson: (() => {
            const rawCaps =
              persisted.capsulesByPerson && typeof persisted.capsulesByPerson === "object"
                ? persisted.capsulesByPerson
                : currentState.capsulesByPerson;
            const sanitized: Record<string, MediaCapsule[]> = {};
            for (const [pid, items] of Object.entries(rawCaps)) {
              if (!Array.isArray(items)) continue;
              sanitized[pid] = items.map((c) => ({
                ...c,
                // Strip ephemeral signed URLs on reload so they must be re-minted server-side
                signedUrl: undefined,
                signedUrlExpiresAt: undefined,
              }));
            }
            return sanitized;
          })(),
          dailySwipes: persisted.dailySwipes ?? currentState.dailySwipes,
          bio: typeof persisted.bio === "string" ? persisted.bio : currentState.bio,
          mbti:
            typeof persisted.mbti === "string" && persisted.mbti.trim()
              ? persisted.mbti
              : currentState.mbti,
          city:
            typeof persisted.city === "string" && persisted.city.trim()
              ? persisted.city
              : currentState.city,
          trust: typeof persisted.trust === "number" ? persisted.trust : currentState.trust,
          plan: persisted.plan ?? currentState.plan,
        };
      },
    },
  ),
);
