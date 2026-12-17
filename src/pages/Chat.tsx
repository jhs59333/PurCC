import { useLang, useT, useTx } from "@/lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { PEOPLE, type Person } from "@/lib/mock";
import {
  canBroadcastPresence,
  computeMutualTurns,
  isPersonVisibleOnline,
  mergePeople,
  useApp,
  type ChatMsg,
  type MediaCapsule,
  type MediaCapsuleType,
  type PostQuote,
} from "@/lib/store";
import {
  createCloudMediaCapsule,
  deleteCloudMatch,
  ensureCloudMatch,
  extendCloudMatch,
  markCloudMessagesRead,
  requestUnlockMediaCapsule,
  sendCloudMessage,
  subscribeToCloudMediaCapsules,
  subscribeToCloudMessages,
  subscribeToIcebreakerChannel,
  toggleCloudBlock,
  toggleCloudMessageLove,
  uploadMediaToStorage,
  uploadPrivateMediaCapsule,
} from "@/lib/backend";
import { compressImageToDataUrl } from "@/lib/imageUpload";
import { MediaCapsuleCard } from "@/components/MediaCapsuleCard";
import {
  detectChatCoachStage,
  EXPIRING_THRESHOLD_MS,
  generateBlindRevealSummary,
  generateChatSuggestions,
  generatePersonaReply,
  generateSyncIcebreakerCard,
  generateTopicCapsules,
  getActiveIcebreakerContext,
  getChatStageMeta,
  type AISuggestion,
  type BlindMatchSummary,
  type ChatCoachStage,
  type IcebreakerCardPayload,
  type IcebreakerChoice,
  type SoulProfile,
} from "@/lib/aiEngine";
import { computeDynamicWarmth } from "@/lib/matching";
import { SyncIcebreakerCard } from "@/components/SyncIcebreakerCard";
import { WarmthRing } from "@/components/WarmthRing";
import { toast } from "sonner";
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Clock,
  EyeOff,
  ImagePlus,
  Loader2,
  Lock,
  Mic,
  MoreVertical,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Sparkles,
  User,
  UserX,
  X,
} from "lucide-react";

const QUICK_EMOJIS = ["💜", "😊", "😂", "🥹", "🔥", "✨", "☕️", "📷", "🌙", "🎉"];
const BLUR_STEPS = ["blur-xl", "blur-lg", "blur-md", "blur-sm", "blur-[2px]", "blur-0"];

export default function Chat() {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();
  const location = useLocation();
  const { id } = useParams();

  const {
    authMode,
    cloudUserId,
    cloudPeople,
    matchIdByPerson,
    messagesByPerson,
    matches,
    tags: myTags,
    privacy,
    plan,
    verified,
    soulProfile,
    posts,
    capsulesByPerson,
    onlineByUserId,
    setLocalChatActivity,
    addMessage,
    upsertCloudMessage,
    setMatchId,
    addMediaCapsule,
    markMediaCapsuleUnlocked,
    applyCloudMediaCapsuleEvent,
    toggleLoveMessage,
    markChatRead,
    markMyMessagesRead,
    extendMatch,
    rescueMatchWithCapsule,
    unmatch,
    toggleBlock,
  } = useApp();

  const person = useMemo(
    () => mergePeople(cloudPeople).find((p) => p.id === id) ?? PEOPLE[0],
    [cloudPeople, id],
  );
  const isCloudPartner = authMode === "supabase" && !!cloudUserId && !person.id.startsWith("p");
  const cloudMatchId = matchIdByPerson[person.id];

  const msgs = useMemo(
    () => messagesByPerson[person.id] ?? [],
    [messagesByPerson, person.id],
  );
  const match = matches.find((m) => m.personId === person.id);

  const [text, setText] = useState("");
  const [activeQuote, setActiveQuote] = useState<PostQuote | null>(null);
  const [typing, setTyping] = useState(false);
  const [showAi, setShowAi] = useState(true);
  const [aiItems, setAiItems] = useState<AISuggestion[]>([]);
  const [aiSource, setAiSource] = useState<"edge" | "local">("local");
  const [aiLoading, setAiLoading] = useState(false);

  const [showEmoji, setShowEmoji] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showCapsuleModal, setShowCapsuleModal] = useState(false);
  const [capsuleType, setCapsuleType] = useState<MediaCapsuleType>("photo");
  const [capsuleTurns, setCapsuleTurns] = useState<number>(3);
  const [capsuleCaption, setCapsuleCaption] = useState("");
  const [capsuleDuration, setCapsuleDuration] = useState<number>(12);
  const [capsuleUploading, setCapsuleUploading] = useState(false);
  const [unlockingCapsuleId, setUnlockingCapsuleId] = useState<string | null>(null);
  const capsulePhotoInputRef = useRef<HTMLInputElement>(null);
  const chatPhotoInputRef = useRef<HTMLInputElement>(null);
  const [voice, setVoice] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [revealModal, setRevealModal] = useState(false);
  const [floats, setFloats] = useState<{ id: number; x: number; y: number }[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [capsuleDismissed, setCapsuleDismissed] = useState(false);
  const [activeCard, setActiveCard] = useState<IcebreakerCardPayload | null>(null);
  const [icebreakerDismissed, setIcebreakerDismissed] = useState(false);
  const [remotePartnerChoices, setRemotePartnerChoices] = useState<
    Record<string, IcebreakerChoice>
  >({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const replyTimerRef = useRef<number | null>(null);
  const readReceiptTimerRef = useRef<number | null>(null);
  const typingPresenceTimerRef = useRef<number | null>(null);
  const iceChannelRef = useRef<ReturnType<typeof subscribeToIcebreakerChannel> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const playTimerRef = useRef<number | null>(null);
  const recSecRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
      if (readReceiptTimerRef.current) window.clearTimeout(readReceiptTimerRef.current);
      if (typingPresenceTimerRef.current) window.clearTimeout(typingPresenceTimerRef.current);
      if (playTimerRef.current) window.clearTimeout(playTimerRef.current);
      audioElRef.current?.pause();
      mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      setLocalChatActivity(null, "online");
    };
  }, [setLocalChatActivity]);

  // Prefill draft or post quote if navigated from Community or Agent Simulation
  useEffect(() => {
    const state = location.state as { draft?: string; postQuote?: PostQuote } | null;
    if (state?.draft) setText(state.draft);
    if (state?.postQuote) setActiveQuote(state.postQuote);
  }, [location.state, person.id]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    markChatRead(person.id);
    setCapsuleDismissed(false);
    setIcebreakerDismissed(false);
    setRemotePartnerChoices({});
    if (typingPresenceTimerRef.current) {
      window.clearTimeout(typingPresenceTimerRef.current);
      typingPresenceTimerRef.current = null;
    }
    setLocalChatActivity(cloudMatchId ?? person.id, "online");
    if (replyTimerRef.current) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    if (readReceiptTimerRef.current) {
      window.clearTimeout(readReceiptTimerRef.current);
      readReceiptTimerRef.current = null;
    }
    setTyping(false);
  }, [person.id, cloudMatchId, markChatRead, setLocalChatActivity]);

  // Realtime subscription for Supabase cloud matches & private media capsules
  useEffect(() => {
    if (!isCloudPartner || !cloudUserId) return;
    let unsubMsgs: (() => void) | undefined;
    let unsubCapsules: (() => void) | undefined;
    let cancelled = false;

    const init = async () => {
      let mId = cloudMatchId;
      if (!mId) {
        mId = (await ensureCloudMatch(cloudUserId, person.id, {
          isBlind: match?.isBlind,
          mode: match?.mode,
        })) ?? undefined;
        if (mId && !cancelled) setMatchId(person.id, mId);
      }
      if (!mId || cancelled) return;
      markCloudMessagesRead(mId, cloudUserId).catch(() => {});
      unsubMsgs = subscribeToCloudMessages(
        mId,
        cloudUserId,
        (incoming) => {
          upsertCloudMessage(person.id, incoming, true);
          if (!incoming.mine) {
            markCloudMessagesRead(mId!, cloudUserId).catch(() => {});
          }
        },
        (updated) => {
          upsertCloudMessage(person.id, updated, true);
        },
      );
      unsubCapsules = subscribeToCloudMediaCapsules(
        mId,
        cloudUserId,
        person.id,
        applyCloudMediaCapsuleEvent,
      );
    };
    init();

    return () => {
      cancelled = true;
      unsubMsgs?.();
      unsubCapsules?.();
    };
  }, [
    isCloudPartner,
    cloudUserId,
    cloudMatchId,
    person.id,
    match?.isBlind,
    match?.mode,
    setMatchId,
    upsertCloudMessage,
    applyCloudMediaCapsuleEvent,
  ]);

  const { remainHours, progressPct, isUrgent } = useMemo(() => {
    if (!match) return { remainHours: 24, progressPct: 100, isUrgent: false };
    const totalHours = 24 + (match.extended ? 24 : 0) + (match.capsuleRescued ? 12 : 0);
    const totalMs = totalHours * 3600 * 1000;
    const leftMs = Math.max(0, match.expiresAt - now);
    const hrs = Math.max(0, Math.ceil(leftMs / 3600000));
    const pct = Math.max(4, Math.min(100, Math.round((leftMs / totalMs) * 100)));
    return {
      remainHours: hrs,
      progressPct: pct,
      isUrgent: leftMs < EXPIRING_THRESHOLD_MS,
    };
  }, [match, now]);

  const coachStage: ChatCoachStage = useMemo(
    () => detectChatCoachStage({ messages: msgs, match, now }),
    [msgs, match, now],
  );
  const stageMeta = useMemo(() => getChatStageMeta(coachStage), [coachStage]);

  const warmthInfo = useMemo(
    () =>
      computeDynamicWarmth(person.warmth, msgs, {
        matchedAt: match?.matchedAt,
        capsuleRescued: match?.capsuleRescued,
      }),
    [person.warmth, msgs, match?.matchedAt, match?.capsuleRescued],
  );

  const latestPostText = useMemo(() => {
    const ownPost = posts.find((p) => p.authorId === person.id);
    return ownPost?.text ?? posts[0]?.text;
  }, [posts, person.id]);

  const activeIcebreakerContext = useMemo(
    () => getActiveIcebreakerContext({ match, messages: msgs }),
    [match, msgs],
  );

  useEffect(() => {
    if (!activeIcebreakerContext) {
      setActiveCard(null);
      return;
    }
    let cancelled = false;
    setIcebreakerDismissed(false);
    generateSyncIcebreakerCard({
      person,
      myTags,
      mySoulProfile: soulProfile,
      latestPostText,
      context: activeIcebreakerContext,
      lang,
    }).then((card) => {
      if (!cancelled) {
        setActiveCard((prev) =>
          prev && prev.context === activeIcebreakerContext ? prev : card,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeIcebreakerContext, person, myTags, soulProfile, latestPostText, lang]);

  // Private Channel Broadcast for unrevealed icebreaker choices (zero DB write pre-reveal)
  useEffect(() => {
    if (!isCloudPartner || !cloudUserId || !cloudMatchId) {
      iceChannelRef.current = null;
      return;
    }
    const sub = subscribeToIcebreakerChannel(cloudMatchId, cloudUserId, (event) => {
      if (event.type === "card_offer") {
        setActiveCard((prev) =>
          !prev || prev.context === event.card.context ? event.card : prev,
        );
      } else if (event.type === "choice_locked") {
        setRemotePartnerChoices((prev) => ({ ...prev, [event.cardId]: event.choice }));
      } else if (event.type === "card_revealed") {
        setActiveCard((prev) => (prev?.cardId === event.cardId ? null : prev));
      }
    });
    iceChannelRef.current = sub;
    return () => {
      iceChannelRef.current = null;
      sub.unsubscribe();
    };
  }, [isCloudPartner, cloudUserId, cloudMatchId]);

  const handleIcebreakerChoiceLock = useCallback(
    (cardId: string, choice: IcebreakerChoice) => {
      if (!isCloudPartner || !cloudUserId || !iceChannelRef.current) return;
      if (activeCard && activeCard.cardId === cardId) {
        iceChannelRef.current
          .broadcast({
            type: "card_offer",
            senderId: cloudUserId,
            card: { ...activeCard, revealed: false },
          })
          .catch(() => {});
      }
      iceChannelRef.current
        .broadcast({
          type: "choice_locked",
          senderId: cloudUserId,
          cardId,
          choice,
        })
        .catch(() => {});
    },
    [isCloudPartner, cloudUserId, activeCard],
  );

  const handleIcebreakerReveal = useCallback(
    async (revealedCard: IcebreakerCardPayload) => {
      const prevBlindCount = match?.isBlind ? (match.blindMessagesCount ?? 0) : 0;
      const summaryText = `🃏 ${tx("同步破冰卡")}：${revealedCard.question}`;
      setActiveCard(null);

      if (isCloudPartner && cloudUserId) {
        let mId = matchIdByPerson[person.id];
        if (!mId) {
          const createdId = await ensureCloudMatch(cloudUserId, person.id, {
            isBlind: match?.isBlind,
            mode: match?.mode,
          });
          if (createdId) {
            mId = createdId;
            setMatchId(person.id, createdId);
          }
        }
        const choicesByUser: Record<string, IcebreakerChoice> = {};
        if (revealedCard.myChoice) choicesByUser[cloudUserId] = revealedCard.myChoice;
        if (revealedCard.partnerChoice) choicesByUser[person.id] = revealedCard.partnerChoice;
        const payloadForCloud: IcebreakerCardPayload = {
          ...revealedCard,
          ...(Object.keys(choicesByUser).length > 0 ? { choicesByUser } : {}),
        };
        if (mId) {
          const sent = await sendCloudMessage(mId, cloudUserId, {
            content: summaryText,
            cardPayload: payloadForCloud,
          });
          if (sent) {
            upsertCloudMessage(person.id, sent, true);
          } else {
            addMessage(person.id, {
              text: summaryText,
              mine: true,
              cardPayload: revealedCard,
            });
          }
          iceChannelRef.current
            ?.broadcast({
              type: "card_revealed",
              senderId: cloudUserId,
              cardId: revealedCard.cardId,
            })
            .catch(() => {});
        }
      } else {
        addMessage(person.id, {
          text: summaryText,
          mine: true,
          cardPayload: revealedCard,
        });
      }

      if (match?.isBlind && prevBlindCount === 4) {
        window.setTimeout(() => {
          if (mountedRef.current) setRevealModal(true);
        }, 350);
      }
    },
    [
      match?.isBlind,
      match?.blindMessagesCount,
      match?.mode,
      tx,
      isCloudPartner,
      cloudUserId,
      matchIdByPerson,
      person.id,
      setMatchId,
      upsertCloudMessage,
      addMessage,
    ],
  );

  const showTopicCapsule =
    !!match && !match.capsuleRescued && isUrgent && !capsuleDismissed;
  const topicCapsules = useMemo(
    () =>
      showTopicCapsule
        ? generateTopicCapsules({ person, myTags, soulProfile, lang })
        : [],
    [showTopicCapsule, person, myTags, soulProfile, lang],
  );

  const loadSuggestions = useCallback(async () => {
    setAiLoading(true);
    const state = useApp.getState();
    const currentMsgs = state.messagesByPerson[person.id] ?? [];
    const currentMatch = state.matches.find((m) => m.personId === person.id) ?? null;
    const res = await generateChatSuggestions({
      person,
      myTags,
      messages: currentMsgs,
      lang,
      stage: coachStage,
      soulProfile,
      match: currentMatch,
    });
    if (!mountedRef.current) return;
    setAiItems(res.items);
    setAiSource(res.source);
    setAiLoading(false);
  }, [person, myTags, lang, coachStage, soulProfile]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setAiLoading(true);
      const state = useApp.getState();
      const currentMsgs = state.messagesByPerson[person.id] ?? [];
      const currentMatch = state.matches.find((m) => m.personId === person.id) ?? null;
      const res = await generateChatSuggestions({
        person,
        myTags,
        messages: currentMsgs,
        lang,
        stage: coachStage,
        soulProfile,
        match: currentMatch,
      });
      if (cancelled || !mountedRef.current) return;
      setAiItems(res.items);
      setAiSource(res.source);
      setAiLoading(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [person, myTags, lang, coachStage, soulProfile, msgs.length]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 99999, behavior: "smooth" });
  }, [msgs.length, typing]);

  useEffect(() => {
    recSecRef.current = recSec;
  }, [recSec]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setRecSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const blindCount = match?.blindMessagesCount ?? 0;
  const blindLocked = !!match?.isBlind && blindCount < 5;
  const blurClass = BLUR_STEPS[Math.min(5, blindCount)];

  const send = async (
    content: string,
    extra?: { audioDataUrl?: string; audioSec?: number; imageUrl?: string; fromCapsule?: boolean },
  ) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const prevBlindCount = match?.isBlind ? (match.blindMessagesCount ?? 0) : 0;
    const quoteToSend = activeQuote ?? undefined;

    if (extra?.fromCapsule && match && !match.capsuleRescued) {
      const res = rescueMatchWithCapsule(person.id);
      if (res.rescued) {
        if (isCloudPartner && cloudMatchId && res.newExpiresAt) {
          extendCloudMatch(cloudMatchId, res.newExpiresAt).catch(() => {
            toast.warning(t("雲端延長狀態同步失敗，稍後將重試", "Cloud extend sync failed"));
          });
        }
        toast.success(
          t(
            "✨ 話題膠囊已送出！免費為你們續命 +12 小時",
            "✨ Topic capsule sent! Free +12h added",
          ),
        );
      }
    }

    setText("");
    setActiveQuote(null);
    setShowEmoji(false);
    if (typingPresenceTimerRef.current) {
      window.clearTimeout(typingPresenceTimerRef.current);
      typingPresenceTimerRef.current = null;
    }
    setLocalChatActivity(cloudMatchId ?? person.id, "online");

    if (isCloudPartner && cloudUserId) {
      let mId = matchIdByPerson[person.id];
      if (!mId) {
        const createdId = await ensureCloudMatch(cloudUserId, person.id, {
          isBlind: match?.isBlind,
          mode: match?.mode,
        });
        if (createdId) {
          mId = createdId;
          setMatchId(person.id, createdId);
        }
      }
      if (mId) {
        const sent = await sendCloudMessage(mId, cloudUserId, {
          content: trimmed,
          audioUrl: extra?.audioDataUrl,
          audioSec: extra?.audioSec,
          imageUrl: extra?.imageUrl,
          postQuote: quoteToSend,
        });
        if (sent) {
          upsertCloudMessage(person.id, sent, true);
        } else {
          if (!extra?.audioDataUrl && !extra?.imageUrl) setText(trimmed);
          toast.error(t("雲端訊息傳送失敗，請檢查網路後重試", "Failed to send cloud message"));
          return;
        }
      }
      if (match?.isBlind && prevBlindCount === 4) {
        window.setTimeout(() => {
          if (mountedRef.current) setRevealModal(true);
        }, 350);
      }
      return;
    }

    addMessage(person.id, {
      text: trimmed,
      mine: true,
      read: false,
      audioDataUrl: extra?.audioDataUrl,
      audioSec: extra?.audioSec,
      imageUrl: extra?.imageUrl,
      postQuote: quoteToSend,
    });

    if (match?.isBlind && prevBlindCount === 4) {
      window.setTimeout(() => {
        if (mountedRef.current) setRevealModal(true);
      }, 350);
    }

    if (readReceiptTimerRef.current) window.clearTimeout(readReceiptTimerRef.current);
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
    const currentHistory = [...(useApp.getState().messagesByPerson[person.id] ?? [])];
    const targetPersonId = person.id;
    const prevMutualTurns = computeMutualTurns(currentHistory.slice(0, -1)).mutualTurns;

    readReceiptTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return;
      markMyMessagesRead(targetPersonId);
      setTyping(true);
    }, 450);

    replyTimerRef.current = window.setTimeout(async () => {
      const res = await generatePersonaReply({
        person,
        userText: trimmed,
        messages: currentHistory,
        myTags,
        lang,
      });
      if (!mountedRef.current) return;
      setTyping(false);
      markMyMessagesRead(targetPersonId);
      addMessage(targetPersonId, { text: res.reply, mine: false, markRead: true });

      const updatedState = useApp.getState();
      const afterMutualTurns = computeMutualTurns(updatedState.messagesByPerson[targetPersonId] ?? []).mutualTurns;
      const personCaps = updatedState.capsulesByPerson[targetPersonId] ?? [];
      const newlyUnlocked = personCaps.find(
        (c) =>
          !c.ownerIsMe &&
          !c.unlockedAt &&
          prevMutualTurns < c.requiredTurns &&
          afterMutualTurns >= c.requiredTurns,
      );
      if (newlyUnlocked) {
        toast.success(
          t(
            `🔓 與 ${person.name} 的互聊已達標，可以解鎖私密膠囊了！`,
            `🔓 Mutual turns reached — tap the capsule above to unlock!`,
          ),
        );
      }
    }, 1050);
  };

  const handleSendChatPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      let url: string | null = null;
      if (isCloudPartner && cloudUserId) {
        const ext = file.name.split(".").pop() || "jpg";
        url = await uploadMediaToStorage("photos", cloudUserId, file, ext);
      }
      if (!url) {
        url = await compressImageToDataUrl(file, 560, 0.8);
      }
      await send(t("📷 分享了一張照片", "📷 Shared a photo"), { imageUrl: url });
    } catch {
      toast.error(t("圖片讀取失敗，請換一張試試", "Could not read photo"));
    }
  };

  const doubleTap = (e: React.MouseEvent, m: ChatMsg) => {
    if (e.detail !== 2) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const fid = Date.now();
    setFloats((f) => [...f, { id: fid, x: e.clientX - r.left, y: e.clientY - r.top }]);
    const nextLoved = !m.loved;
    toggleLoveMessage(person.id, m.id);
    if (isCloudPartner && !m.id.startsWith("msg_")) {
      toggleCloudMessageLove(m.id, nextLoved).catch(() => {});
    }
    setTimeout(() => setFloats((f) => f.filter((x) => x.id !== fid)), 900);
  };

  const startRec = async () => {
    if (recording) return;
    setRecSec(0);
    recSecRef.current = 0;
    setRecording(true);
    setLocalChatActivity(cloudMatchId ?? person.id, "recording");
    audioChunksRef.current = [];
    try {
      if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined") {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const recorder = new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
        };
        recorder.start();
      }
    } catch {
      // Graceful demo fallback when mic isn't available or denied
    }
  };

  const stopRec = () => {
    const duration = Math.max(1, recSecRef.current);
    setRecording(false);
    setRecSec(0);
    setLocalChatActivity(cloudMatchId ?? person.id, "online");

    const recorder = mediaRecorderRef.current;
    const stream = mediaStreamRef.current;
    mediaRecorderRef.current = null;
    mediaStreamRef.current = null;

    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = async () => {
        stream?.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (isCloudPartner && cloudUserId && blob.size > 0) {
          const uploadedUrl = await uploadMediaToStorage("voice-notes", cloudUserId, blob, "webm");
          if (uploadedUrl) {
            send(`🎤 ${tx("語音")} ${duration}s`, { audioDataUrl: uploadedUrl, audioSec: duration });
            return;
          }
        }
        if (blob.size > 0 && blob.size <= 300 * 1024) {
          const reader = new FileReader();
          reader.onload = () => {
            const url = typeof reader.result === "string" ? reader.result : undefined;
            send(`🎤 ${tx("語音")} ${duration}s`, { audioDataUrl: url, audioSec: duration });
          };
          reader.onerror = () => send(`🎤 ${tx("語音")} ${duration}s`, { audioSec: duration });
          reader.readAsDataURL(blob);
        } else {
          send(`🎤 ${tx("語音")} ${duration}s`, { audioSec: duration });
        }
      };
      recorder.stop();
      return;
    }

    stream?.getTracks().forEach((tr) => tr.stop());
    send(`🎤 ${tx("語音")} ${duration}s`, { audioSec: duration });
  };

  const toggleVoicePlay = (m: ChatMsg) => {
    if (playingId === m.id) {
      audioElRef.current?.pause();
      if (playTimerRef.current) window.clearTimeout(playTimerRef.current);
      setPlayingId(null);
      return;
    }

    audioElRef.current?.pause();
    if (playTimerRef.current) window.clearTimeout(playTimerRef.current);
    setPlayingId(m.id);

    if (m.audioDataUrl) {
      const audio = new Audio(m.audioDataUrl);
      audioElRef.current = audio;
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      audio.play().catch(() => {
        playTimerRef.current = window.setTimeout(
          () => setPlayingId(null),
          (m.audioSec ?? 2) * 1000,
        );
      });
    } else {
      playTimerRef.current = window.setTimeout(
        () => setPlayingId(null),
        Math.min(6000, Math.max(1500, (m.audioSec ?? 2) * 1000)),
      );
    }
  };

  const handleExtend = () => {
    setShowMenu(false);
    const ok = extendMatch(person.id);
    if (ok) {
      if (isCloudPartner && cloudMatchId) {
        const updated = useApp.getState().matches.find((m) => m.personId === person.id);
        if (updated) {
          extendCloudMatch(cloudMatchId, updated.expiresAt).catch(() => {
            toast.warning(t("延長時間已套用於本機，但雲端同步失敗", "Cloud extend sync failed"));
          });
        }
      }
      toast.success(t("已為你們延長 24 小時配對時間 ✨", "Extended match by 24 hours ✨"));
    } else {
      toast(t("這段配對已經延長過一次囉", "This match was already extended"));
    }
  };

  const handleUnmatch = () => {
    setShowMenu(false);
    unmatch(person.id);
    if (isCloudPartner && cloudMatchId) {
      deleteCloudMatch(cloudMatchId).catch(() => {
        toast.warning(t("雲端解除配對同步失敗", "Cloud unmatch sync failed"));
      });
    }
    toast(t(`已解除與 ${person.name} 的配對`, `Unmatched with ${tx(person.name)}`));
    nav("/matches");
  };

  const handleBlock = () => {
    setShowMenu(false);
    toggleBlock(person.id);
    if (isCloudPartner && cloudUserId) {
      toggleCloudBlock(cloudUserId, person.id, true).catch(() => {
        toast.warning(t("雲端封鎖狀態同步失敗", "Cloud block sync failed"));
      });
    }
    toast(t(`已封鎖並舉報 ${person.name}`, `Blocked and reported ${tx(person.name)}`));
    nav("/matches");
  };

  const handleTextChange = (nextVal: string) => {
    setText(nextVal);
    if (typingPresenceTimerRef.current) {
      window.clearTimeout(typingPresenceTimerRef.current);
      typingPresenceTimerRef.current = null;
    }
    const targetMatchKey = cloudMatchId ?? person.id;
    if (nextVal.trim()) {
      setLocalChatActivity(targetMatchKey, "typing");
      typingPresenceTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setLocalChatActivity(targetMatchKey, "online");
        }
      }, 2500);
    } else {
      setLocalChatActivity(targetMatchKey, "online");
    }
  };

  const isPartnerOnline = isPersonVisibleOnline(
    person.id,
    onlineByUserId,
    privacy,
    authMode,
  );
  const partnerPresence = canBroadcastPresence(privacy)
    ? onlineByUserId[person.id]
    : undefined;
  const partnerInThisRoom =
    !partnerPresence?.activeMatchId ||
    !cloudMatchId ||
    partnerPresence.activeMatchId === cloudMatchId;
  const isPartnerTyping =
    partnerInThisRoom && partnerPresence?.status === "typing";
  const isPartnerRecording =
    partnerInThisRoom && partnerPresence?.status === "recording";

  const personCapsules = capsulesByPerson[person.id] ?? [];
  const turnStats = useMemo(() => computeMutualTurns(msgs), [msgs]);

  const handleUnlockCapsule = async (capsule: MediaCapsule) => {
    if (unlockingCapsuleId) return;
    setUnlockingCapsuleId(capsule.id);
    try {
      if (isCloudPartner && capsule.storagePath) {
        const res = await requestUnlockMediaCapsule(capsule.id);
        markMediaCapsuleUnlocked(person.id, capsule.id, {
          signedUrl: res.signedUrl,
          signedUrlExpiresAt: Date.parse(res.expiresAt) || Date.now() + 120_000,
          unlockedAt: res.unlockedAt ? Date.parse(res.unlockedAt) : Date.now(),
        });
        toast.success(
          t(
            "已透過雙向互動簽發 2 分鐘短效解鎖連結 🔓",
            "Unlocked via mutual turns (120s signed URL) 🔓",
          ),
        );
      } else {
        if (!capsule.ownerIsMe && turnStats.mutualTurns < capsule.requiredTurns) {
          toast.error(
            t(
              `還需要雙方各達 ${capsule.requiredTurns} 句互動才能解鎖`,
              `Reach ${capsule.requiredTurns} mutual turns first`,
            ),
          );
          return;
        }
        markMediaCapsuleUnlocked(person.id, capsule.id, { unlockedAt: Date.now() });
        toast.success(t("已解鎖私密膠囊 🔓", "Private capsule unlocked 🔓"));
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : t("解鎖私密膠囊失敗", "Failed to unlock capsule"),
      );
    } finally {
      setUnlockingCapsuleId(null);
    }
  };

  const handleCreatePhotoCapsule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || capsuleUploading) return;
    setCapsuleUploading(true);
    try {
      const localUrl = await compressImageToDataUrl(file, 640, 0.82).catch(() => undefined);
      if (isCloudPartner && cloudUserId) {
        let mId = cloudMatchId;
        if (!mId) {
          mId = (await ensureCloudMatch(cloudUserId, person.id)) ?? undefined;
          if (mId) setMatchId(person.id, mId);
        }
        if (mId) {
          const ext = file.name.split(".").pop() || "jpg";
          const storagePath = await uploadPrivateMediaCapsule(cloudUserId, file, ext);
          const created = await createCloudMediaCapsule({
            matchId: mId,
            ownerId: cloudUserId,
            mediaType: "photo",
            storagePath,
            caption: capsuleCaption || "等你們深聊後才能看的私密照 🔒",
            requiredTurns: capsuleTurns,
          });
          addMediaCapsule(person.id, { ...created, localMediaUrl: localUrl });
          setShowCapsuleModal(false);
          setCapsuleCaption("");
          toast.success(t("已埋藏私密照片膠囊到 Private Bucket 🔒", "Buried private photo capsule 🔒"));
          return;
        }
      }
      addMediaCapsule(person.id, {
        ownerIsMe: true,
        mediaType: "photo",
        caption: capsuleCaption || "等你們深聊後才能看的私密照 🔒",
        requiredTurns: capsuleTurns,
        localMediaUrl: localUrl ?? person.photo,
      });
      setShowCapsuleModal(false);
      setCapsuleCaption("");
      toast.success(t("已埋藏私密照片膠囊 🔒", "Buried private photo capsule 🔒"));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t("埋藏膠囊失敗", "Failed to create capsule"));
    } finally {
      setCapsuleUploading(false);
    }
  };

  const handleCreateVoiceCapsule = async () => {
    if (capsuleUploading) return;
    setCapsuleUploading(true);
    const cappedSec = Math.max(1, Math.min(15, capsuleDuration));
    try {
      if (isCloudPartner && cloudUserId) {
        let mId = cloudMatchId;
        if (!mId) {
          mId = (await ensureCloudMatch(cloudUserId, person.id)) ?? undefined;
          if (mId) setMatchId(person.id, mId);
        }
        if (mId) {
          const voiceBlob = new Blob([`PURCC_VOICE_CAPSULE_${cappedSec}s`], {
            type: "audio/webm",
          });
          const storagePath = await uploadPrivateMediaCapsule(cloudUserId, voiceBlob, "webm");
          const created = await createCloudMediaCapsule({
            matchId: mId,
            ownerId: cloudUserId,
            mediaType: "voice",
            storagePath,
            caption: capsuleCaption || `給你的 ${cappedSec} 秒私密語音膠囊 🎙️`,
            durationSec: cappedSec,
            requiredTurns: capsuleTurns,
          });
          addMediaCapsule(person.id, created);
          setShowCapsuleModal(false);
          setCapsuleCaption("");
          toast.success(t("已埋藏 15 秒語音膠囊到 Private Bucket 🎙️", "Buried voice capsule 🎙️"));
          return;
        }
      }
      addMediaCapsule(person.id, {
        ownerIsMe: true,
        mediaType: "voice",
        caption: capsuleCaption || `給你的 ${cappedSec} 秒私密語音膠囊 🎙️`,
        durationSec: cappedSec,
        requiredTurns: capsuleTurns,
      });
      setShowCapsuleModal(false);
      setCapsuleCaption("");
      toast.success(t("已埋藏私密語音膠囊 🎙️", "Buried voice capsule 🎙️"));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t("埋藏膠囊失敗", "Failed to create capsule"));
    } finally {
      setCapsuleUploading(false);
    }
  };

  const isMutualVerified = Boolean(verified && person.verified && !blindLocked);

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col">
        <header className="h-16 px-3 flex items-center gap-3 border-b border-border/50 glass-strong shrink-0 z-20">
          <Link to="/matches" className="press p-2 rounded-full hover:bg-primary/10">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <Link
            to={`/people/${person.id}`}
            className={`relative h-10 w-10 rounded-full overflow-hidden bg-gradient-to-br ${person.color} press`}
          >
            <img
              src={person.photo}
              alt={person.name}
              loading="lazy"
              className={`absolute inset-0 w-full h-full object-cover transition-all duration-500 ${
                match?.isBlind ? `${blurClass} ${blindLocked ? "scale-110" : ""}` : ""
              }`}
            />
            {isPartnerOnline && (
              <span
                data-testid="chat-online-dot"
                className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-success border-2 border-background animate-pulse-dot"
              />
            )}
          </Link>
          <div className="flex-1 min-w-0">
            <p className="font-medium text-sm truncate flex items-center gap-1">
              <span>{blindLocked ? tx("神秘人") : tx(person.name)}</span>
              {!blindLocked && person.verified && (
                <BadgeCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />
              )}
            </p>
            <p
              data-testid="chat-presence-status"
              className={`text-[11px] ${
                isPartnerRecording || isPartnerTyping
                  ? "text-emerald-300 font-medium"
                  : isUrgent
                    ? "text-rose"
                    : "text-muted-foreground"
              }`}
            >
              {privacy.incognito
                ? t("隱身中", "Incognito")
                : isPartnerRecording
                  ? t("正在錄音 🎤", "Recording 🎤")
                  : isPartnerTyping
                    ? t("正在輸入…", "Typing…")
                    : isPartnerOnline
                      ? t("線上", "Online")
                      : t("配對中", "Matched")}{" "}
              · {t(`剩餘 ${remainHours}h 倒數`, `${remainHours}h left`)}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {warmthInfo.heated && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-300/30 font-medium whitespace-nowrap">
                🔥 {t("升溫中", "Warming")}
              </span>
            )}
            <WarmthRing
              value={warmthInfo.value}
              heated={warmthInfo.heated}
              delta={warmthInfo.delta}
              size={36}
              stroke={3}
            />
          </div>
          <div className="relative">
            <button
              onClick={() => setShowMenu((v) => !v)}
              className="press p-2 rounded-full hover:bg-primary/10"
              aria-label={tx("更多")}
            >
              <MoreVertical className="h-5 w-5" />
            </button>
            {showMenu && (
              <div
                className="absolute right-0 top-11 w-52 rounded-2xl glass-strong border border-border shadow-card p-1.5 z-40 animate-pop-in"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => {
                    setShowMenu(false);
                    nav(`/people/${person.id}`);
                  }}
                  className="press w-full px-3 py-2.5 rounded-xl text-left text-xs flex items-center gap-2.5 hover:bg-primary/15"
                >
                  <User className="h-4 w-4 text-primary" /> {t("查看個人檔案", "View profile")}
                </button>
                <button
                  onClick={handleExtend}
                  disabled={!!match?.extended}
                  className="press w-full px-3 py-2.5 rounded-xl text-left text-xs flex items-center gap-2.5 hover:bg-primary/15 disabled:opacity-45"
                >
                  <Clock className="h-4 w-4 text-warning" />{" "}
                  {match?.extended
                    ? t("已延長 24h", "Already extended")
                    : t("延長 24h 配對時間", "Extend 24h countdown")}
                </button>
                <button
                  onClick={handleUnmatch}
                  className="press w-full px-3 py-2.5 rounded-xl text-left text-xs flex items-center gap-2.5 hover:bg-primary/15"
                >
                  <UserX className="h-4 w-4 text-muted-foreground" /> {t("解除配對", "Unmatch")}
                </button>
                <button
                  onClick={handleBlock}
                  className="press w-full px-3 py-2.5 rounded-xl text-left text-xs flex items-center gap-2.5 text-rose hover:bg-rose/10"
                >
                  <ShieldAlert className="h-4 w-4" /> {t("封鎖並舉報", "Block & report")}
                </button>
              </div>
            )}
          </div>
        </header>

        {/* 真實 24h 倒數進度條 */}
        <div className="h-1 bg-muted/40 relative shrink-0">
          <div
            className={`h-full transition-all duration-500 ${
              isUrgent ? "bg-rose" : "bg-gradient-to-r from-warning to-rose"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* 雙認證安心標 / 認證引導 */}
        {isMutualVerified ? (
          <div className="px-3 pt-2 animate-slide-down">
            <div
              data-testid="mutual-verified-badge"
              className="rounded-2xl glass border border-sky-400/35 bg-sky-400/10 px-3 py-1.5 flex items-center gap-2 text-[11px] text-sky-200"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />
              <span className="font-semibold">
                {t("雙認證安心標", "Mutual Verified")}
              </span>
              <span className="text-sky-200/80 truncate">
                {t(
                  "雙方皆已通過真人活體手勢認證 · 安心開聊",
                  "Both passed live gesture verification",
                )}
              </span>
            </div>
          </div>
        ) : (
          !blindLocked &&
          person.verified &&
          !verified && (
            <div className="px-3 pt-2">
              <Link
                to="/profile"
                data-testid="verify-nudge-badge"
                className="press rounded-2xl glass border border-border/80 px-3 py-1.5 flex items-center gap-2 text-[11px] text-muted-foreground hover:border-sky-400/40 hover:text-foreground transition"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span className="truncate flex-1">
                  {t(
                    "對方已通過真人認證 · 完成你的驗證解鎖「雙認證安心標」",
                    "Partner is verified · Complete yours to unlock Mutual Verified",
                  )}
                </span>
                <span className="text-sky-400 shrink-0">→</span>
              </Link>
            </div>
          )
        )}

        {/* Blind Date 5 句漸進解鎖條 */}
        {blindLocked && (
          <div className="px-3 pt-2 animate-slide-down">
            <div className="rounded-2xl glass border border-primary/40 px-3.5 py-2.5 flex items-center gap-3">
              <div className="relative h-10 w-10 rounded-xl overflow-hidden shrink-0 border border-primary/30">
                <img
                  src={person.photo}
                  alt="blind-preview"
                  className={`w-full h-full object-cover transition-all duration-500 ${blurClass} scale-110`}
                />
                <span className="absolute inset-0 grid place-items-center bg-black/20">
                  <EyeOff className="h-3.5 w-3.5 text-white/90" />
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-primary-glow">
                    🎭 {t("盲聊解鎖進度", "Blind unlock")} {blindCount}/5
                  </span>
                  <span className="text-muted-foreground">
                    {t(`再聊 ${5 - blindCount} 句看樣貌`, `${5 - blindCount} left to reveal`)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-gradient-primary transition-all duration-500"
                    style={{ width: `${Math.min(100, (blindCount / 5) * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 統一同步破冰卡協議（0 句開聊 / Blind 第 1、3 句） */}
        {activeCard && !icebreakerDismissed && activeIcebreakerContext && (
          <div className="px-3 pt-2 animate-slide-down">
            <SyncIcebreakerCard
              mode="interactive"
              card={activeCard}
              person={person}
              isCloudSync={isCloudPartner}
              partnerChoice={remotePartnerChoices[activeCard.cardId]}
              onChoiceLock={handleIcebreakerChoiceLock}
              onReveal={handleIcebreakerReveal}
              onDismiss={() => setIcebreakerDismissed(true)}
            />
          </div>
        )}

        {/* 情境式 DELULU AI 建議 */}
        {showAi && (
          <div className="px-3 pt-2 animate-slide-down">
            <div className="rounded-2xl glass border border-primary/30 p-3">
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] flex items-center gap-1.5 text-primary-glow flex-wrap">
                  <Sparkles className="h-3 w-3" /> {tx("DELULU AI 建議")}
                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-primary/20 text-primary-glow border border-primary/30">
                    {aiSource === "edge" ? "Live AI" : t("情境引擎", "Context AI")}
                  </span>
                  <span
                    data-testid="coach-stage-badge"
                    className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium border ${
                      coachStage === "expiring_soon"
                        ? "bg-rose/20 text-rose border-rose/30"
                        : coachStage === "stalled_silence"
                          ? "bg-amber-400/20 text-amber-300 border-amber-300/30"
                          : coachStage === "icebreaker"
                            ? "bg-sky-400/20 text-sky-300 border-sky-300/30"
                            : "bg-emerald-400/20 text-emerald-300 border-emerald-300/30"
                    }`}
                  >
                    {lang === "en" ? stageMeta.labelEn : stageMeta.labelZh}
                  </span>
                </p>
                <div className="flex items-center gap-1">
                  <button
                    onClick={loadSuggestions}
                    disabled={aiLoading}
                    aria-label={t("重新生成建議", "Regenerate suggestions")}
                    className="press p-1 rounded-full hover:bg-primary/15"
                  >
                    {aiLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    ) : (
                      <RefreshCw className="h-3 w-3 text-muted-foreground" />
                    )}
                  </button>
                  <button onClick={() => setShowAi(false)} className="press p-1 rounded-full">
                    <X className="h-3 w-3 text-muted-foreground" />
                  </button>
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground mb-2">
                {lang === "en" ? stageMeta.hintEn : stageMeta.hintZh}
              </p>
              <div className="flex flex-col gap-1.5">
                {aiItems.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setText(s.text)}
                    className="ripple press text-left text-xs px-3 py-1.5 rounded-xl bg-primary/15 border border-primary/30 hover:bg-primary/25 flex items-start gap-2"
                  >
                    <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-primary/30 text-primary-glow font-medium">
                      {lang === "en" ? s.labelEn : s.labelZh}
                    </span>
                    <span className="leading-snug">{s.text}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div
          ref={scrollRef}
          onClick={() => showMenu && setShowMenu(false)}
          className="relative flex-1 overflow-y-auto px-4 py-3 space-y-2"
        >
          {personCapsules.length > 0 && (
            <div className="space-y-2 pb-1">
              {personCapsules.map((cap) => (
                <MediaCapsuleCard
                  key={cap.id}
                  capsule={cap}
                  partnerName={blindLocked ? tx("神秘人") : tx(person.name)}
                  myCount={turnStats.myCount}
                  partnerCount={turnStats.partnerCount}
                  mutualTurns={turnStats.mutualTurns}
                  unlocking={unlockingCapsuleId === cap.id}
                  onUnlock={handleUnlockCapsule}
                />
              ))}
            </div>
          )}
          {msgs.length === 0 && (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {t("先打聲招呼，開啟你們的第一段對話吧 💜", "Say hello to start your first conversation 💜")}
            </div>
          )}
          {msgs.map((m) => {
            if (m.cardPayload) {
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.mine ? "items-end" : "items-start"}`}
                >
                  <SyncIcebreakerCard
                    mode="bubble"
                    card={m.cardPayload}
                    partnerName={tx(person.name)}
                    blindLocked={blindLocked}
                  />
                </div>
              );
            }
            const isVoice = m.audioSec !== undefined || !!m.audioDataUrl;
            const isPlaying = playingId === m.id;
            return (
              <div key={m.id} className={`flex flex-col ${m.mine ? "items-end" : "items-start"}`}>
                <div
                  onClick={(e) => doubleTap(e, m)}
                  className={`relative max-w-[78%] px-4 py-2.5 rounded-2xl text-sm shadow-soft cursor-pointer select-none ${
                    m.mine
                      ? "bg-gradient-primary text-primary-foreground rounded-br-md animate-bubble-in-me"
                      : "glass border border-border rounded-bl-md animate-bubble-in"
                  }`}
                >
                  {m.postQuote && (
                    <div className="mb-2 rounded-xl bg-black/20 border border-white/15 px-2.5 py-1.5 text-[11px] leading-snug">
                      <p className="opacity-75 font-medium">
                        {t("回覆動態", "Replying to post")} · {tx(m.postQuote.author)}
                      </p>
                      <p className="line-clamp-2 opacity-90">{tx(m.postQuote.text)}</p>
                    </div>
                  )}

                  {m.imageUrl && (
                    <div className="mb-2 rounded-xl overflow-hidden max-w-[220px] border border-white/15">
                      <img src={m.imageUrl} alt="shared" className="w-full max-h-52 object-cover" />
                    </div>
                  )}

                  {isVoice ? (
                    <div className="flex items-center gap-2.5 min-w-[150px]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleVoicePlay(m);
                        }}
                        className="press h-8 w-8 rounded-full bg-white/20 grid place-items-center shrink-0"
                      >
                        {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <div className="flex-1 flex items-center gap-0.5 h-5">
                        {Array.from({ length: 12 }).map((_, idx) => (
                          <span
                            key={idx}
                            className={`flex-1 rounded-full bg-current/80 transition-all ${
                              isPlaying ? "animate-wave-bar" : ""
                            }`}
                            style={{
                              height: `${35 + ((idx * 17) % 60)}%`,
                              animationDelay: `${idx * 0.06}s`,
                            }}
                          />
                        ))}
                      </div>
                      <span className="text-[11px] font-mono opacity-90">{m.audioSec ?? 2}s</span>
                    </div>
                  ) : (
                    <span>{tx(m.text)}</span>
                  )}

                  {m.loved && <span className="absolute -top-2 -right-1 text-sm">💜</span>}
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5 px-1">
                  <span className="tabular-nums opacity-75">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  {m.mine && (
                    <span>
                      {m.read || plan === "Premium" ? t("已讀 ✓✓", "Read ✓✓") : t("已送出 ✓", "Sent ✓")}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {(typing || isPartnerTyping || isPartnerRecording) && (
            <div className="flex justify-start" data-testid="chat-live-activity-bubble">
              {isPartnerRecording ? (
                <div className="glass border border-primary/30 rounded-2xl rounded-bl-md px-3.5 py-2 text-xs text-primary-glow animate-bubble-in">
                  🎤 {t("正在錄音中…", "Recording voice…")}
                </div>
              ) : (
                <div className="glass border border-border rounded-2xl rounded-bl-md px-4 py-3 flex items-center gap-1.5 animate-bubble-in">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1.5 w-1.5 rounded-full bg-primary/70 animate-typing"
                      style={{ animationDelay: `${i * 0.15}s` }}
                    />
                  ))}
                  {isPartnerTyping && (
                    <span className="text-[10px] text-muted-foreground ml-1">
                      {t("輸入中", "Typing")}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {floats.map((f) => (
            <span
              key={f.id}
              className="absolute pointer-events-none text-2xl animate-like-float"
              style={{ left: f.x, top: f.y }}
            >
              💜
            </span>
          ))}
        </div>

        {/* 回覆動態引用條 */}
        {activeQuote && (
          <div className="px-3 py-2 border-t border-border/50 glass flex items-center gap-2 text-xs animate-slide-up">
            <div className="flex-1 min-w-0 border-l-2 border-primary pl-2">
              <p className="text-[10px] text-primary-glow font-medium">
                {t("回覆動態", "Replying to post")} · {tx(activeQuote.author)}
              </p>
              <p className="truncate text-muted-foreground">{tx(activeQuote.text)}</p>
            </div>
            <button onClick={() => setActiveQuote(null)} className="press p-1 rounded-full">
              <X className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          </div>
        )}

        {/* 倒數 <4h 話題膠囊免費 +12h 續命 */}
        {showTopicCapsule && topicCapsules.length > 0 && (
          <div
            data-testid="topic-capsule-bar"
            className="px-3 py-2 border-t border-amber-400/30 bg-gradient-to-r from-amber-500/15 via-primary/15 to-rose-500/15 backdrop-blur-sm space-y-1.5 animate-slide-up"
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-amber-200 flex items-center gap-1">
                ⏳{" "}
                {t(
                  "話題膠囊 · 送出免費續命 +12h",
                  "Topic Capsule · Free +12h on send",
                )}
              </span>
              <button
                type="button"
                aria-label={t("關閉話題膠囊", "Dismiss topic capsule")}
                onClick={() => setCapsuleDismissed(true)}
                className="press p-1 rounded-full hover:bg-white/10"
              >
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            </div>
            <div className="flex flex-col gap-1.5">
              {topicCapsules.map((cap) => (
                <button
                  key={cap.id}
                  type="button"
                  onClick={() => send(cap.text, { fromCapsule: true })}
                  className="ripple press text-left text-xs px-3 py-1.5 rounded-xl bg-background/60 border border-amber-300/30 hover:border-amber-300/70 flex items-start gap-2"
                >
                  <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-amber-400/20 text-amber-200 font-medium">
                    {lang === "en" ? cap.tagEn : cap.tagZh}
                  </span>
                  <span className="leading-snug flex-1">{cap.text}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 快速表情列 */}
        {showEmoji && (
          <div className="px-3 py-2 border-t border-border/50 glass-strong flex items-center justify-between gap-1 animate-slide-up">
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                onClick={() => setText((cur) => cur + em)}
                className="press text-lg p-1.5 rounded-xl hover:bg-primary/15"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        {!showAi && (
          <div className="px-3 pb-1.5 flex justify-end shrink-0">
            <button
              type="button"
              onClick={() => setShowAi(true)}
              className="press inline-flex items-center gap-1 text-[11px] px-3 py-1 rounded-full glass border border-primary/30 text-primary-glow"
            >
              <Sparkles className="h-3 w-3" /> {t("開啟 DELULU 聊天教練 ✨", "Show AI Coach ✨")}
            </button>
          </div>
        )}

        <div className="p-3 border-t border-border/50 glass-strong shrink-0">
          <input
            ref={chatPhotoInputRef}
            type="file"
            accept="image/*"
            onChange={handleSendChatPhoto}
            className="hidden"
          />
          {recording ? (
            <div className="flex items-center gap-3 h-12">
              <button onClick={stopRec} className="ripple press h-10 w-10 rounded-full bg-rose grid place-items-center text-white">
                ●
              </button>
              <div className="flex-1 flex items-end gap-0.5 h-8">
                {Array.from({ length: 24 }).map((_, i) => (
                  <span
                    key={i}
                    className="flex-1 bg-primary rounded-full animate-wave-bar origin-bottom"
                    style={{ height: `${20 + ((i * 7) % 70)}%`, animationDelay: `${i * 0.04}s` }}
                  />
                ))}
              </div>
              <span className="text-xs text-rose font-mono">
                {String(Math.floor(recSec / 60)).padStart(2, "0")}:{String(recSec % 60).padStart(2, "0")}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowCapsuleModal(true)}
                aria-label={t("埋藏私密膠囊", "Bury private capsule")}
                className="press p-2 rounded-full text-primary-glow hover:bg-primary/15"
                title={t("埋藏雙向解鎖私密膠囊", "Bury mutual-turn private capsule")}
              >
                <Lock className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => chatPhotoInputRef.current?.click()}
                aria-label={t("傳送照片", "Send photo")}
                className="press p-2 rounded-full text-muted-foreground hover:text-primary-glow hover:bg-primary/15"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              <button
                onClick={() => setVoice(!voice)}
                className={`press p-2 rounded-full ${voice ? "bg-primary/20 text-primary-glow" : "text-muted-foreground"}`}
              >
                <Mic className="h-5 w-5" />
              </button>
              {voice ? (
                <button
                  onPointerDown={startRec}
                  onPointerUp={stopRec}
                  className="flex-1 h-11 rounded-full bg-primary/15 border border-primary/30 text-sm text-primary-glow press"
                >
                  {tx("按住說話 🎤")}
                </button>
              ) : (
                <input
                  value={text}
                  onChange={(e) => handleTextChange(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && send(text)}
                  placeholder={tx("說點什麼…")}
                  className="flex-1 h-11 px-4 rounded-full bg-input border border-border text-sm outline-none focus:border-primary"
                />
              )}
              <button
                onClick={() => setShowEmoji((v) => !v)}
                aria-label={t("選擇表情符號", "Pick emoji")}
                className={`press p-2 rounded-full ${showEmoji ? "bg-primary/20 text-primary-glow" : "text-muted-foreground"}`}
              >
                <Smile className="h-5 w-5" />
              </button>
              <button
                onClick={() => send(text)}
                className="ripple press h-10 w-10 rounded-full bg-gradient-primary grid place-items-center shadow-glow"
              >
                <Send className="h-4 w-4 text-primary-foreground" />
              </button>
            </div>
          )}
        </div>

        {showCapsuleModal && (
          <div
            className="absolute inset-0 z-50 bg-background/75 backdrop-blur-sm flex items-end"
            onClick={() => setShowCapsuleModal(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-card border-t border-border p-5 space-y-4 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold text-sm flex items-center gap-2">
                  <Lock className="h-4 w-4 text-primary" />
                  {t("埋藏「雙向對話解鎖」私密膠囊", "Bury Private Media Capsule")}
                </p>
                <button type="button" onClick={() => setShowCapsuleModal(false)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCapsuleType("photo")}
                  className={`press py-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                    capsuleType === "photo"
                      ? "bg-primary/20 border-primary text-primary-glow"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" /> {t("模糊生活照", "Blurred Photo")}
                </button>
                <button
                  type="button"
                  onClick={() => setCapsuleType("voice")}
                  className={`press py-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                    capsuleType === "voice"
                      ? "bg-primary/20 border-primary text-primary-glow"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" /> {t("15 秒語音膠囊", "15s Voice Capsule")}
                </button>
              </div>

              <div>
                <p className="text-[11px] text-muted-foreground mb-1.5">
                  {t("需雙方各自傳送達幾句對話才可解鎖：", "Mutual conversation turns required:")}
                </p>
                <div className="flex gap-2">
                  {[2, 3, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCapsuleTurns(n)}
                      className={`press flex-1 py-1.5 rounded-xl border text-xs font-mono ${
                        capsuleTurns === n
                          ? "bg-primary/20 border-primary text-primary-glow"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {t(`各 ${n} 句`, `${n} turns`)}
                    </button>
                  ))}
                </div>
              </div>

              <input
                value={capsuleCaption}
                maxLength={120}
                onChange={(e) => setCapsuleCaption(e.target.value)}
                placeholder={t("給對方的線索提示（選填）…", "Teaser caption (optional)…")}
                className="w-full h-10 px-3.5 rounded-xl bg-input border border-border text-xs outline-none focus:border-primary"
              />

              {capsuleType === "photo" ? (
                <>
                  <input
                    ref={capsulePhotoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleCreatePhotoCapsule}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={capsuleUploading}
                    onClick={() => capsulePhotoInputRef.current?.click()}
                    className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />
                    {t("選擇私密照片並埋藏膠囊", "Choose Photo & Bury Capsule")}
                  </button>
                </>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{t("語音長度（最長 15 秒）", "Voice length (max 15s)")}</span>
                    <span className="font-mono text-primary-glow font-bold">{capsuleDuration}s</span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={15}
                    value={capsuleDuration}
                    onChange={(e) => setCapsuleDuration(Number(e.target.value))}
                    className="w-full accent-primary"
                  />
                  <button
                    type="button"
                    disabled={capsuleUploading}
                    onClick={handleCreateVoiceCapsule}
                    className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Mic className="h-4 w-4" />
                    {t(`埋藏 ${capsuleDuration}s 私密語音膠囊`, `Bury ${capsuleDuration}s Voice Capsule`)}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {revealModal && (
          <BlindRevealModal
            person={person}
            myTags={myTags}
            messages={msgs}
            soulProfile={soulProfile}
            onApplyDraft={(draft) => {
              setText(draft);
              setRevealModal(false);
            }}
            onClose={() => setRevealModal(false)}
          />
        )}
      </div>
    </PhoneShell>
  );
}

function BlindRevealModal({
  person,
  myTags,
  messages,
  soulProfile,
  onApplyDraft,
  onClose,
}: {
  person: Person;
  myTags: string[];
  messages: { mine: boolean; text: string; createdAt: number; cardPayload?: IcebreakerCardPayload }[];
  soulProfile: SoulProfile;
  onApplyDraft: (draft: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const tx = useTx();
  const lang = useLang((s) => s.lang);
  const [summary, setSummary] = useState<BlindMatchSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cardHistory = messages
      .filter((m) => m.cardPayload?.revealed)
      .map((m) => m.cardPayload!);
    generateBlindRevealSummary({
      person,
      myTags,
      messages: messages.map((m, i) => ({
        id: `sum_${i}`,
        text: m.text,
        mine: m.mine,
        createdAt: m.createdAt,
        cardPayload: m.cardPayload,
      })),
      soulProfile,
      cardHistory,
      lang,
    }).then((res) => {
      if (!cancelled) setSummary(res);
    });
    return () => {
      cancelled = true;
    };
  }, [person, myTags, messages, soulProfile, lang]);

  return (
    <div
      className="absolute inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm animate-pop-in"
      onClick={onClose}
    >
      {Array.from({ length: 24 }).map((_, i) => (
        <span
          key={i}
          className="absolute top-0 w-2 h-3 rounded-sm animate-confetti"
          style={{
            left: `${(i * 4.1) % 100}%`,
            "--tx": `${((i % 7) - 3) * 28}px`,
            background: ["#a78bfa", "#f0abfc", "#fbbf24", "#34d399", "#fb7185"][i % 5],
            animationDelay: `${(i * 0.05).toFixed(2)}s`,
          } as CSSProperties}
        />
      ))}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-[88%] max-h-[90%] overflow-y-auto rounded-3xl glass-strong border border-primary/40 p-5 text-center shadow-card space-y-3"
      >
        <p className="text-xs font-bold text-primary-glow uppercase tracking-wider">
          ✨ {t("盲聊解鎖成功！", "Blind Date Revealed!")}
        </p>
        <div className="mx-auto w-24 h-24 rounded-2xl overflow-hidden border-2 border-primary shadow-glow">
          <img src={person.photo} alt={person.name} className="w-full h-full object-cover" />
        </div>
        <div>
          <h3 className="text-xl font-black flex items-center justify-center gap-1.5">
            {tx(person.name)} · {person.age}
            {person.verified && <BadgeCheck className="h-4 w-4 text-sky-400" />}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {tx(person.city)} · {person.mbti}
          </p>
          <p className="text-xs text-foreground/90 mt-1.5">{tx(person.bio)}</p>
        </div>

        {summary && (
          <div
            data-testid="blind-reveal-summary"
            className="rounded-2xl bg-primary/10 border border-primary/30 p-3 text-left space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-primary-glow">
                ✨ {t("雙人契合小結", "Two-Person Match Summary")}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow font-semibold">
                {summary.compatibilityTag}
              </span>
            </div>
            <p className="text-xs font-medium text-foreground">{summary.headline}</p>
            <ul className="text-[11px] text-muted-foreground space-y-0.5">
              {summary.highlights.map((item, idx) => (
                <li key={`${idx}-${item}`}>💜 {item}</li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => onApplyDraft(summary.nextStep)}
              className="ripple press w-full mt-1 py-2 px-3 rounded-xl bg-background/60 border border-primary/30 hover:border-primary/60 text-left text-[11px] text-primary-glow"
            >
              💬 {t("一鍵帶入下句：", "Use next line: ")}
              {summary.nextStep}
            </button>
          </div>
        )}

        <button
          onClick={onClose}
          className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-sm font-bold shadow-glow"
        >
          {t("太棒了，繼續聊 💜", "Awesome, keep chatting 💜")}
        </button>
      </div>
    </div>
  );
}
