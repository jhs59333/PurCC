import { useLang, useT, useTx } from "@/lib/i18n";
import {
  buildResonanceMap,
  computeQuizResonance,
  DEFAULT_EXPLORATION_RATE,
  rankPeopleByVibe,
  type VibeBreakdown,
} from "@/lib/matching";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { TabBar } from "@/components/TabBar";
import { AppHeader } from "@/components/AppHeader";
import { ALL_TAGS, CITIES, ME, PEOPLE, type Person } from "@/lib/mock";
import { isPersonVisibleOnline, mergePeople, useApp } from "@/lib/store";
import {
  generateSyncIcebreakerCard,
  type IcebreakerCardPayload,
  type SoulProfile,
} from "@/lib/aiEngine";
import { SyncIcebreakerCard } from "@/components/SyncIcebreakerCard";
import {
  ensureCloudMatch,
  fetchCloudMatchesAndMessages,
  recordCloudSwipe,
  sendCloudMessage,
} from "@/lib/backend";
import { WarmthRing } from "@/components/WarmthRing";
import { toast } from "sonner";
import {
  BadgeCheck,
  Crown,
  EyeOff,
  Globe2,
  Heart,
  Info,
  Lock,
  MapPin,
  MessageCircleQuestion,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
  Zap,
} from "lucide-react";
import { useDiscoverTuning } from "@/lib/tuning";
import { TuningPanel } from "@/components/TuningPanel";

type Mode = "normal" | "blind" | "passport" | "quiz";

const MBTI_LIST = ["INFJ", "ENFP", "INTP", "INFP", "ENTJ", "ISFP", "ESFJ", "ESTP"];

const QUIZ_QUESTIONS = [
  {
    q: "你週末最想做的事？",
    opts: ["睡到自然醒", "出門探險", "在家看劇", "找朋友吃飯"],
  },
  {
    q: "理想的約會場景？",
    opts: ["咖啡廳聊天", "看一場電影", "市集散步", "開車兜風"],
  },
  {
    q: "你是？",
    opts: ["夜貓子", "晨型人", "看心情", "永遠很累"],
  },
];

const PERSONAS = [
  { key: "深夜咖啡哲學家", en: "Late-night Coffee Philosopher", emoji: "☕️", desc: "喜歡安靜有深度的對話，慢熱但真誠", descEn: "Loves calm, deep conversations — slow to warm up, deeply sincere" },
  { key: "城市探險冒險家", en: "City Explorer", emoji: "🧭", desc: "好奇心滿點，隨時準備好出發去沒去過的地方", descEn: "Full of curiosity, always ready to explore somewhere new" },
  { key: "溫柔氛圍收集者", en: "Cozy Vibe Collector", emoji: "🌙", desc: "重視相處的感覺與默契，喜歡把日常過得像電影", descEn: "Values chemistry and calm moments, turning everyday life into cinema" },
  { key: "反差萌快樂夥伴", en: "Playful Soulmate", emoji: "✨", desc: "外表冷靜內心有趣，跟你在一起總有很多笑聲", descEn: "Calm on the outside, playful inside — endless laughs together" },
];

function computeQuizPersona(answers: number[]): (typeof PERSONAS)[number] {
  const sum = answers.reduce((a, b) => a + b, 0);
  return PERSONAS[sum % PERSONAS.length];
}

export default function Discover() {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();

  const {
    authMode,
    cloudUserId,
    cloudPeople,
    mbti: myMbti,
    city: myCity,
    tags: myTags,
    blocked,
    swiped,
    matches,
    boostUntil,
    quizAnswers,
    quizPersona,
    preferenceWeights,
    replyPaceByPerson,
    onlineByUserId,
    privacy,
    soulProfile,
    posts,
    matchIdByPerson,
    plan,
    dailySwipes,
    recordSwipe,
    undoSwipe,
    resetSwipes,
    addMessage,
    setMatchId,
    activateBoost,
    pushNotification,
    setQuizResult,
    clearQuiz,
    hydrateFromCloud,
  } = useApp();

  const allPeople = useMemo(() => mergePeople(cloudPeople), [cloudPeople]);
  const effectiveTags = myTags.length ? myTags : ME.tags;
  const [history, setHistory] = useState<Person[]>([]);
  const [pinnedTopId, setPinnedTopId] = useState<string | null>(null);
  const [sessionSeed, setSessionSeed] = useState(() => (Date.now() & 0xffffffff) >>> 0);
  const [drag, setDrag] = useState({ x: 0, y: 0, dragging: false });
  const [match, setMatch] = useState<{ person: Person; isBlind: boolean } | null>(null);
  const [mode, setMode] = useState<Mode>("normal");
  const [city, setCity] = useState(() => myCity?.trim() || ME.city);
  const [draftAnswers, setDraftAnswers] = useState<number[]>(() =>
    quizAnswers.length === 3 ? quizAnswers : [],
  );
  const [prioritizeQuiz, setPrioritizeQuiz] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Filter sheet state
  const [showFilters, setShowFilters] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [filterMbti, setFilterMbti] = useState<string | null>(null);
  const [photoIdx, setPhotoIdx] = useState(0);

  const startRef = useRef({ x: 0, y: 0 });
  const boostTimerRef = useRef<number | null>(null);
  const flyTimerRef = useRef<number | null>(null);

  const { tuning, update, reset } = useDiscoverTuning();
  const SWIPE_THRESHOLD = tuning.swipeThreshold;
  const STAMP_FULL = tuning.stampFull;
  const [flying, setFlying] = useState<{ dir: 1 | -1 | 0; up?: boolean } | null>(null);

  const boostActive = boostUntil !== null && boostUntil > now;
  const boostRemainSec = boostActive ? Math.max(0, Math.ceil((boostUntil! - now) / 1000)) : 0;

  const todayKey = new Date().toISOString().slice(0, 10);
  const todayUsed = dailySwipes.date === todayKey ? dailySwipes.count : 0;
  const dailyLimit = plan === "Premium" ? Infinity : plan === "Basic" ? 50 : 20;
  const dailyRemain = dailyLimit === Infinity ? Infinity : Math.max(0, dailyLimit - todayUsed);

  useEffect(() => {
    if (!boostUntil || boostUntil <= Date.now()) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [boostUntil]);

  useEffect(() => {
    return () => {
      if (boostTimerRef.current) window.clearTimeout(boostTimerRef.current);
      if (flyTimerRef.current) window.clearTimeout(flyTimerRef.current);
    };
  }, []);

  const resonanceMap = useMemo(
    () => buildResonanceMap(allPeople, quizAnswers),
    [quizAnswers, allPeople],
  );

  const rankedItems = useMemo(() => {
    const available = allPeople.filter((p) => {
      if (blocked.includes(p.id) || swiped[p.id]) return false;
      if (mode === "blind" && matches.some((m) => m.personId === p.id)) return false;
      if (verifiedOnly && !p.verified) return false;
      if (filterTag && !p.tags.includes(filterTag)) return false;
      if (plan === "Premium" && filterMbti && p.mbti !== filterMbti) return false;
      return true;
    });

    const matchOpts = {
      myTags: effectiveTags,
      myMbti: myMbti?.trim() || ME.mbti,
      myCity: mode === "passport" ? city : (myCity?.trim() || ME.city),
      weights: preferenceWeights,
      resonanceMap,
      replyPaceMap: replyPaceByPerson,
    };

    let sorted: { person: Person; breakdown: VibeBreakdown }[];
    if (mode === "passport") {
      sorted = rankPeopleByVibe(available, matchOpts).sort((a, b) => {
        const aLocal = a.person.city === city ? 1 : 0;
        const bLocal = b.person.city === city ? 1 : 0;
        if (bLocal !== aLocal) return bLocal - aLocal;
        return (
          b.breakdown.twoSidedScore - a.breakdown.twoSidedScore ||
          b.breakdown.score - a.breakdown.score
        );
      });
    } else if (prioritizeQuiz && quizAnswers.length === 3) {
      sorted = rankPeopleByVibe(available, matchOpts).sort((a, b) => {
        const rDiff = (resonanceMap[b.person.id] ?? 0) - (resonanceMap[a.person.id] ?? 0);
        return rDiff !== 0
          ? rDiff
          : b.breakdown.twoSidedScore - a.breakdown.twoSidedScore ||
              b.breakdown.score - a.breakdown.score;
      });
    } else {
      sorted = rankPeopleByVibe(available, {
        ...matchOpts,
        thompsonSampling: mode === "normal" || mode === "blind",
        explorationRate: DEFAULT_EXPLORATION_RATE,
        seed: sessionSeed,
      });
    }

    if (pinnedTopId) {
      const idx = sorted.findIndex((item) => item.person.id === pinnedTopId);
      if (idx > 0) {
        const [pinned] = sorted.splice(idx, 1);
        sorted.unshift(pinned);
      }
    }

    return sorted;
  }, [
    allPeople,
    blocked,
    swiped,
    matches,
    pinnedTopId,
    verifiedOnly,
    filterTag,
    filterMbti,
    plan,
    effectiveTags,
    myMbti,
    myCity,
    mode,
    city,
    preferenceWeights,
    resonanceMap,
    replyPaceByPerson,
    sessionSeed,
    prioritizeQuiz,
    quizAnswers.length,
  ]);

  const stack = rankedItems.map((x) => x.person);
  const topItem = rankedItems[0];
  const top = topItem?.person;
  const topBreakdown = topItem?.breakdown;
  const next2 = stack.slice(1, 3);
  const topPhotos = useMemo(() => {
    if (!top) return [];
    return top.photos && top.photos.length > 0 ? top.photos : [top.photo];
  }, [top]);
  const safePhotoIdx = topPhotos.length ? Math.min(photoIdx, topPhotos.length - 1) : 0;
  const activePhoto = topPhotos[safePhotoIdx] ?? top?.photo;
  const activeCaption = top?.photoCaptions?.[safePhotoIdx];

  useEffect(() => {
    setPhotoIdx(0);
  }, [top?.id]);
  const topOnline =
    !!top &&
    mode !== "blind" &&
    isPersonVisibleOnline(top.id, onlineByUserId, privacy, authMode);

  const localCount = useMemo(
    () => stack.filter((p) => p.city === city).length,
    [stack, city],
  );

  const latestMatchPostText = useMemo(() => {
    if (!match) return undefined;
    const ownPost = posts.find((p) => p.authorId === match.person.id);
    return ownPost?.text ?? posts[0]?.text;
  }, [match, posts]);

  const activeFilterCount =
    (verifiedOnly ? 1 : 0) + (filterTag ? 1 : 0) + (plan === "Premium" && filterMbti ? 1 : 0);

  const absX = Math.abs(drag.x);
  const intensity = Math.min(1, absX / SWIPE_THRESHOLD);
  const eased = 1 - Math.pow(1 - intensity, 2.2);

  const rotate = (drag.x / SWIPE_THRESHOLD) * tuning.maxRotate * (1 - intensity * 0.25);
  const liftY = drag.y < 0 ? Math.max(drag.y, -tuning.liftMax) : drag.y * 0.35;
  const scale = 1 + eased * 0.02;

  const likeOpacity = Math.max(0, Math.min(1, drag.x / STAMP_FULL));
  const passOpacity = Math.max(0, Math.min(1, -drag.x / STAMP_FULL));
  const superOpacity = Math.max(0, Math.min(1, -liftY / 90)) * (Math.abs(drag.x) < 60 ? 1 : 0);
  const stampActive = intensity >= 1;

  const handleAction = (kind: "like" | "pass" | "super") => {
    if (!top || flying) return;
    if (dailyRemain === 0) {
      toast(t("今日免費滑卡額度已用完，升級方案可享更多額度 ✨", "Daily swipe limit reached — upgrade for more ✨"));
    }
    const currentTop = top;
    const isBlindSwipe = mode === "blind";
    setPinnedTopId(null);
    setFlying({ dir: kind === "pass" ? -1 : 1, up: kind === "super" });
    flyTimerRef.current = window.setTimeout(async () => {
      const isCloudTarget = authMode === "supabase" && !!cloudUserId && !currentTop.id.startsWith("p");
      if (isCloudTarget && cloudUserId) {
        recordSwipe(currentTop.id, kind, {
          isBlind: isBlindSwipe,
          mode,
          forceMatch: false,
        });
        await recordCloudSwipe(cloudUserId, currentTop.id, kind, mode);
        if (kind !== "pass") {
          const bundle = await fetchCloudMatchesAndMessages(cloudUserId);
          hydrateFromCloud({
            matches: bundle.matches,
            matchIdByPerson: bundle.matchIdByPerson,
            messagesByPerson: bundle.messagesByPerson,
          });
          if (bundle.matchIdByPerson[currentTop.id]) {
            setMatch({ person: currentTop, isBlind: isBlindSwipe });
          }
        }
      } else {
        const res = recordSwipe(currentTop.id, kind, {
          isBlind: isBlindSwipe,
          mode,
        });
        if (res.matched) setMatch({ person: currentTop, isBlind: isBlindSwipe });
      }
      setHistory((h) => [currentTop, ...h].slice(0, 8));
      setDrag({ x: 0, y: 0, dragging: false });
      setFlying(null);
    }, 280);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (flying) return;
    startRef.current = { x: e.clientX, y: e.clientY };
    setDrag({ x: 0, y: 0, dragging: true });
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.dragging) return;
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;
    setDrag({ x: dx, y: dy, dragging: true });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.dragging) return;
    const movedDist = Math.hypot(drag.x, drag.y);
    if (movedDist < 8 && !flying && mode !== "blind" && topPhotos.length > 1) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.7;
      setDrag({ x: 0, y: 0, dragging: false });
      if (relX < 0.35) {
        setPhotoIdx((cur) => (cur - 1 + topPhotos.length) % topPhotos.length);
      } else {
        setPhotoIdx((cur) => (cur + 1) % topPhotos.length);
      }
      return;
    }
    if (drag.y < -90 && Math.abs(drag.x) < 80) handleAction("super");
    else if (Math.abs(drag.x) > SWIPE_THRESHOLD) handleAction(drag.x > 0 ? "like" : "pass");
    else setDrag({ x: 0, y: 0, dragging: false });
  };

  const undo = () => {
    if (!history.length || flying) return;
    const [last, ...rest] = history;
    undoSwipe(last.id);
    setPinnedTopId(last.id);
    setHistory(rest);
    toast(t(`已收回對 ${last.name} 的操作`, `Undid swipe on ${tx(last.name)}`));
  };

  const reload = () => {
    resetSwipes();
    setPinnedTopId(null);
    setSessionSeed((Date.now() & 0xffffffff) >>> 0);
    setVerifiedOnly(false);
    setFilterTag(null);
    setFilterMbti(null);
    setHistory([]);
    setDrag({ x: 0, y: 0, dragging: false });
  };

  const handleBoost = () => {
    activateBoost();
    setNow(Date.now());
    toast.success(t("⚡ Boost 已啟動！曝光度提升 3 倍", "⚡ Boost activated! 3x visibility for 30 min"));
    if (boostTimerRef.current) window.clearTimeout(boostTimerRef.current);
    boostTimerRef.current = window.setTimeout(() => {
      const candidates = allPeople.filter((p) => !blocked.includes(p.id));
      const admirer = candidates[Math.floor(Math.random() * candidates.length)] ?? allPeople[0] ?? PEOPLE[0];
      if (!admirer) return;
      pushNotification({
        type: "super",
        text: `${admirer.name} 在 Boost 期間對你送出了 Super Like ⭐`,
        targetPath: `/people/${admirer.id}`,
      });
      toast(t(`💜 ${admirer.name} 剛剛對你送出了 Super Like！`, `💜 ${tx(admirer.name)} just sent you a Super Like!`));
    }, 1800);
  };

  const switchMode = (k: Mode) => {
    setMode(k);
    if (k === "quiz") {
      setDraftAnswers(quizAnswers.length === 3 ? quizAnswers : []);
    }
  };

  const answerQuiz = (optIdx: number) => {
    const next = [...draftAnswers, optIdx].slice(0, 3);
    setDraftAnswers(next);
    if (next.length === 3) {
      const persona = computeQuizPersona(next);
      setQuizResult(next, persona.key);
    }
  };

  const resetQuiz = () => {
    clearQuiz();
    setDraftAnswers([]);
    setPrioritizeQuiz(false);
  };

  const exploreResonated = () => {
    setPrioritizeQuiz(true);
    setMode("normal");
    toast.success(t("已為你優先排序共鳴對象 ✨", "Sorted matches by quiz resonance ✨"));
  };

  const commonTags = topBreakdown?.commonTags ?? [];
  const topResonance = top ? resonanceMap[top.id] ?? 0 : 0;

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col">
        <AppHeader title={t("探索", "Discover")} />

        {/* 模式切換 + 篩選鈕 */}
        <div className="px-4 pb-2 flex items-center gap-1.5">
          <div className="flex-1 flex gap-1.5 overflow-x-auto no-scrollbar">
            {[
              { k: "normal", label: tx("一般"), icon: Heart },
              { k: "blind", label: "Blind Date", icon: EyeOff },
              { k: "passport", label: "Passport", icon: Globe2 },
              { k: "quiz", label: tx("今日話題"), icon: MessageCircleQuestion },
            ].map(({ k, label, icon: Icon }) => (
              <button
                key={k}
                onClick={() => switchMode(k as Mode)}
                className={`ripple press shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] border transition ${
                  mode === k ? "bg-gradient-primary text-primary-foreground border-transparent shadow-glow" : "border-border text-muted-foreground"
                }`}
              >
                <Icon className="h-3 w-3" /> {label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowFilters(true)}
            aria-label={t("篩選條件", "Filters")}
            className={`relative press shrink-0 p-2 rounded-full border transition ${
              activeFilterCount > 0 ? "border-primary bg-primary/20 text-primary-glow" : "border-border text-muted-foreground"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {activeFilterCount > 0 && (
              <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-primary text-[9px] font-bold text-primary-foreground grid place-items-center">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* 今日額度 + Boost 狀態列 */}
        <div className="px-5 pb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            {plan === "Premium" ? (
              <span className="text-primary-glow flex items-center gap-1">
                <Crown className="h-3 w-3 text-amber-300" /> {t("Premium 無限滑卡 ∞", "Premium Unlimited ∞")}
              </span>
            ) : (
              <span>
                {t("今日剩餘滑卡", "Swipes left today")}:{" "}
                <strong className="text-foreground">
                  {dailyRemain}/{dailyLimit}
                </strong>
              </span>
            )}
          </span>
          {boostActive && (
            <span className="text-primary-glow flex items-center gap-1">
              <Zap className="h-3 w-3 text-amber-300 animate-pulse" />
              <strong className="font-mono">
                {String(Math.floor(boostRemainSec / 60)).padStart(2, "0")}:
                {String(boostRemainSec % 60).padStart(2, "0")}
              </strong>
            </span>
          )}
        </div>

        {mode === "passport" && (
          <div className="px-5 pb-2 space-y-1.5 animate-slide-down">
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {CITIES.map((c) => (
                <button
                  key={c}
                  onClick={() => setCity(c)}
                  className={`shrink-0 px-3 py-1 rounded-full text-xs border transition ${
                    city === c ? "bg-primary/20 border-primary text-primary-glow" : "border-border text-muted-foreground"
                  }`}
                >
                  {tx(c)}
                </button>
              ))}
            </div>
            {localCount < 3 && (
              <p className="text-[11px] text-muted-foreground flex items-center justify-between">
                <span>
                  📍 {tx(city)} {t("本地", "locals")} {localCount} {t("位", "available")}
                </span>
                {localCount === 0 && (
                  <button onClick={reload} className="text-primary underline">
                    {tx("重新整理推薦")}
                  </button>
                )}
              </p>
            )}
          </div>
        )}

        {/* 卡片堆 */}
        <div className={`relative flex-1 mx-5 mt-1 ${mode === "quiz" ? "mb-[86px]" : "mb-2"}`} style={{ perspective: "1200px" }}>
          {!top && mode !== "quiz" && (
            <div className="h-full grid place-items-center text-center animate-pop-in">
              <div>
                <div className="text-5xl mb-3">🌙</div>
                <p className="text-muted-foreground">
                  {tx("今天先到這裡")}
                  <br />
                  {tx("明天再為你帶來新朋友")}
                </p>
                <button
                  onClick={reload}
                  className="ripple press mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> {tx("重新整理推薦")}
                </button>
              </div>
            </div>
          )}
          {mode !== "quiz" &&
            next2.map((p, i) => (
              <div
                key={p.id + i}
                className="absolute inset-0 rounded-3xl overflow-hidden glass shadow-card"
                style={{
                  transform: `translateY(${(i + 1) * 10 - eased * (i === 0 ? 8 : 4)}px) scale(${1 - (i + 1) * 0.05 + eased * (i === 0 ? 0.04 : 0.02)}) rotateX(${4 - eased * 3}deg)`,
                  opacity: 0.78 - i * 0.22 + eased * 0.16,
                  transition: drag.dragging ? "none" : "transform .35s cubic-bezier(.2,.9,.3,1.2), opacity .35s",
                  transformOrigin: "center bottom",
                  zIndex: 1,
                }}
              >
                <img
                  src={p.photo}
                  alt=""
                  aria-hidden="true"
                  className={`w-full h-full object-cover ${mode === "blind" ? "blur-2xl scale-110 opacity-45" : "brightness-75"}`}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/15" />
              </div>
            ))}

          {mode === "quiz" ? (
            <QuizCard
              people={allPeople.filter((p) => !blocked.includes(p.id))}
              answers={draftAnswers}
              personaKey={quizPersona}
              onAnswer={answerQuiz}
              onReset={resetQuiz}
              onExplore={exploreResonated}
            />
          ) : (
            top && (
              <div
                key={top.id}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                className="absolute inset-0 rounded-3xl overflow-hidden cursor-grab active:cursor-grabbing animate-card-entry shadow-card touch-none select-none"
                style={{
                  transform: flying
                    ? `translate(${flying.dir * 600}px, ${flying.up ? -800 : 200}px) rotate(${flying.dir * 35}deg) scale(0.9)`
                    : `translate3d(${drag.x}px, ${liftY}px, 0) rotate(${rotate}deg) rotateY(${drag.x / tuning.perspective}deg) rotateX(${-liftY / tuning.perspective}deg) scale(${scale})`,
                  transition: drag.dragging
                    ? "none"
                    : flying
                      ? "transform .28s cubic-bezier(.4,0,.7,.3), opacity .28s"
                      : "transform .4s cubic-bezier(.2,.9,.3,1.2)",
                  opacity: flying ? 0 : 1,
                  zIndex: 10,
                  transformStyle: "preserve-3d",
                  willChange: "transform",
                  boxShadow: `0 ${20 + eased * 30}px ${50 + eased * 40}px -15px hsl(258 60% 4% / ${0.6 + eased * 0.2})`,
                }}
              >
                {/* 背景漸層 */}
                <div className={`absolute inset-0 bg-gradient-to-br ${top.color} opacity-90`} />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />

                {/* 拖拽方向色暈 */}
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    opacity: eased * 0.55,
                    background:
                      drag.x > 0
                        ? "radial-gradient(circle at 25% 50%, hsl(var(--success) / .55), transparent 60%)"
                        : drag.x < 0
                          ? "radial-gradient(circle at 75% 50%, hsl(var(--rose) / .55), transparent 60%)"
                          : "radial-gradient(circle at 50% 25%, hsl(200 90% 60% / .55), transparent 60%)",
                  }}
                />

                {/* 照片 / Blind — 微視差 */}
                {mode === "blind" ? (
                  <div
                    className="absolute inset-0 flex items-center justify-center text-[140px] drop-shadow-2xl pointer-events-none"
                    style={{ transform: `translate(${drag.x * tuning.parallax}px, ${liftY * tuning.parallax}px)` }}
                  >
                    🎭
                  </div>
                ) : (
                  <div
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                    style={{
                      transform: `translate(${drag.x * tuning.parallax * 0.6}px, ${liftY * tuning.parallax * 0.6}px) scale(1.08)`,
                    }}
                  >
                    <img
                      src={activePhoto}
                      alt={`${tx(top.name)}${tx("的照片")}`}
                      width={768}
                      height={1024}
                      loading="lazy"
                      draggable={false}
                      className="w-full h-full object-cover transition-opacity duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/15" />
                  </div>
                )}

                {/* 頂部故事進度條 */}
                {mode !== "blind" && topPhotos.length > 1 && (
                  <div
                    data-testid="discover-story-bar"
                    className="absolute top-2.5 inset-x-4 z-20 flex gap-1.5 pointer-events-none"
                  >
                    {topPhotos.map((_, idx) => (
                      <span
                        key={idx}
                        data-active={idx === safePhotoIdx ? "true" : "false"}
                        className="h-1 flex-1 rounded-full bg-white/25 overflow-hidden backdrop-blur-sm"
                      >
                        <span
                          className={`block h-full rounded-full transition-all duration-300 ${
                            idx === safePhotoIdx
                              ? "w-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
                              : idx < safePhotoIdx
                                ? "w-full bg-white/75"
                                : "w-0"
                          }`}
                        />
                      </span>
                    ))}
                  </div>
                )}

                {/* LIKE / PASS / SUPER 戳記 */}
                <div
                  className="absolute top-12 left-6 px-4 py-1.5 border-4 border-success rounded-xl text-success font-black text-3xl tracking-widest pointer-events-none"
                  style={{
                    opacity: likeOpacity,
                    transform: `rotate(-15deg) scale(${0.7 + likeOpacity * 0.4})`,
                    textShadow: `0 0 ${likeOpacity * 20}px hsl(var(--success) / .8)`,
                    filter: stampActive && drag.x > 0 ? "drop-shadow(0 0 14px hsl(var(--success)))" : "none",
                  }}
                >
                  LIKE
                </div>
                <div
                  className="absolute top-12 right-6 px-4 py-1.5 border-4 border-rose rounded-xl text-rose font-black text-3xl tracking-widest pointer-events-none"
                  style={{
                    opacity: passOpacity,
                    transform: `rotate(15deg) scale(${0.7 + passOpacity * 0.4})`,
                    textShadow: `0 0 ${passOpacity * 20}px hsl(var(--rose) / .8)`,
                    filter: stampActive && drag.x < 0 ? "drop-shadow(0 0 14px hsl(var(--rose)))" : "none",
                  }}
                >
                  PASS
                </div>
                <div
                  className="absolute top-1/4 left-1/2 px-4 py-1.5 border-4 border-sky-400 rounded-xl text-sky-300 font-black text-3xl tracking-widest pointer-events-none"
                  style={{
                    opacity: superOpacity,
                    transform: `translateX(-50%) scale(${0.7 + superOpacity * 0.4})`,
                    textShadow: `0 0 ${superOpacity * 20}px hsl(200 90% 60% / .9)`,
                  }}
                >
                  SUPER
                </div>

                {/* 左上角徽章 */}
                <div className="absolute top-5 left-4 flex flex-col gap-1.5 z-10">
                  {mode !== "blind" && activeCaption && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full bg-black/50 text-white/95 backdrop-blur border border-white/15">
                      📸 {activeCaption}
                    </span>
                  )}
                  {mode === "passport" && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-black/55 text-white backdrop-blur border border-white/15">
                      <MapPin className="h-3 w-3 text-primary-glow" /> {tx(top.city)}
                    </span>
                  )}
                  {topOnline && (
                    <span
                      data-testid="discover-online-badge"
                      className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/80 text-white backdrop-blur font-medium"
                    >
                      <span className="h-2 w-2 rounded-full bg-white animate-pulse-dot" />
                      {t("在線中", "Online")}
                    </span>
                  )}
                  {topBreakdown?.explored && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-500/80 text-white backdrop-blur font-medium shadow-glow">
                      <Sparkles className="h-3 w-3" /> {t("新鮮探索", "Explore Pick")}
                    </span>
                  )}
                  {mode !== "blind" &&
                    (topBreakdown?.replyPaceTier === "fast" ||
                      topBreakdown?.replyPaceTier === "active") && (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/75 text-white backdrop-blur font-medium">
                        <Zap className="h-3 w-3" /> {t("回覆活躍", "Fast Replies")}
                      </span>
                    )}
                  {mode !== "blind" && topBreakdown?.replyPaceTier === "new" && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-amber-500/80 text-white backdrop-blur font-medium">
                      🌱 {t("新朋友", "New Member")}
                    </span>
                  )}
                  {prioritizeQuiz && topResonance > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-primary/80 text-white backdrop-blur font-medium shadow-glow">
                      <Sparkles className="h-3 w-3" /> {t("共鳴", "Resonance")} {topResonance}/3
                    </span>
                  )}
                </div>

                {/* Vibe 分數 + 檔案詳情鈕 */}
                <div className="absolute top-5 right-4 flex items-center gap-2 z-10">
                  {mode !== "blind" && (
                    <button
                      type="button"
                      aria-label={t("查看檔案", "View profile")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        nav(`/people/${top.id}`);
                      }}
                      className="press h-9 w-9 rounded-full bg-black/45 backdrop-blur grid place-items-center text-white/90 hover:bg-black/65"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  )}
                  <div className="bg-black/40 backdrop-blur rounded-full p-1" title="Vibe Score">
                    <WarmthRing value={topBreakdown?.score ?? top.warmth} size={44} />
                  </div>
                </div>

                {/* 內容 */}
                <div className="absolute inset-x-0 bottom-0 p-5 text-white space-y-2.5 z-10">
                  <div>
                    <div className="flex items-end gap-2">
                      <h2 className="text-3xl font-black flex items-center gap-1.5">
                        <span>{mode === "blind" ? tx("神秘人") : tx(top.name)}</span>
                        {mode !== "blind" && top.verified && (
                          <BadgeCheck className="h-5 w-5 text-sky-400 shrink-0" />
                        )}
                      </h2>
                      <span className="text-xl mb-0.5">{top.age}</span>
                      {mode !== "blind" && (
                        <span className="text-xs text-white/80 mb-1 flex items-center gap-0.5">
                          <MapPin className="h-3 w-3" /> {tx(top.city)}
                          {top.distanceKm ? ` · ${top.distanceKm} km` : ""}
                        </span>
                      )}
                      <span className="ml-auto text-xs px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur font-medium">
                        {top.mbti}
                      </span>
                    </div>
                    {mode !== "blind" && top.role && (
                      <p className="text-xs text-white/75 mt-0.5">{top.role}</p>
                    )}
                  </div>

                  {mode === "blind" ? (
                    <p className="text-sm text-white/90">{tx("傳 5 則訊息後解鎖真實樣貌")}</p>
                  ) : safePhotoIdx === 1 ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {top.zodiac && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur">
                            ✨ {top.zodiac}
                          </span>
                        )}
                        {top.lookingFor && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-primary/45 backdrop-blur">
                            💜 {top.lookingFor}
                          </span>
                        )}
                        {top.replyRate && (
                          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/35 backdrop-blur">
                            💬 回覆率 {top.replyRate}%
                          </span>
                        )}
                      </div>
                      <div className="rounded-xl bg-white/15 backdrop-blur-md border border-white/10 p-3">
                        <p className="text-[11px] text-white/70">{tx((top.secondPrompt ?? top.prompt).q)}</p>
                        <p className="text-sm font-medium mt-0.5">「{tx((top.secondPrompt ?? top.prompt).a)}」</p>
                      </div>
                    </div>
                  ) : safePhotoIdx === 2 && topBreakdown ? (
                    <div className="rounded-xl bg-black/45 backdrop-blur-md border border-white/15 p-3 space-y-1.5">
                      <p className="text-[11px] font-semibold text-primary-glow flex items-center gap-1">
                        <Sparkles className="h-3 w-3" /> {t("Vibe 共鳴速覽", "Vibe Resonance Preview")}
                      </p>
                      {topBreakdown.dimensions.slice(0, 3).map((d) => (
                        <div key={d.key} className="space-y-0.5">
                          <div className="flex justify-between text-[10px] text-white/80">
                            <span>{lang === "en" ? d.labelEn : d.labelZh}</span>
                            <span className="font-mono text-primary-glow">{d.value}%</span>
                          </div>
                          <div className="h-1 rounded-full bg-white/15 overflow-hidden">
                            <div className="h-full bg-gradient-primary" style={{ width: `${d.value}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <p className="text-sm text-white/90 line-clamp-2">{tx(top.bio)}</p>
                      <div className="rounded-xl bg-white/15 backdrop-blur-md border border-white/10 p-3">
                        <p className="text-[11px] text-white/70">{tx(top.prompt.q)}</p>
                        <p className="text-sm font-medium mt-0.5">「{tx(top.prompt.a)}」</p>
                      </div>
                    </>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {top.tags.slice(0, 4).map((tag) => (
                      <span
                        key={tag}
                        className={`text-[11px] px-2 py-0.5 rounded-full ${commonTags.includes(tag) ? "bg-primary/80 text-white" : "bg-white/20"}`}
                      >
                        {tx(tag)}
                      </span>
                    ))}
                    {commonTags.length > 0 && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary text-white font-bold">
                        {tx("共同")} {commonTags.length}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )
          )}
        </div>

        {/* 5 個操作鈕 */}
        {mode !== "quiz" && (
          <div className="px-5 pb-[88px] flex items-center justify-between">
            {[
              { kind: "undo", icon: RotateCcw, color: "text-amber-400", onClick: undo, disabled: history.length === 0 },
              { kind: "pass", icon: X, color: "text-rose", onClick: () => handleAction("pass"), disabled: !top },
              { kind: "super", icon: Star, color: "text-sky-400", onClick: () => handleAction("super"), big: true, disabled: !top },
              { kind: "like", icon: Heart, color: "text-success", onClick: () => handleAction("like"), disabled: !top },
              { kind: "boost", icon: Zap, color: boostActive ? "text-amber-300" : "text-purple-300", onClick: handleBoost, active: boostActive },
            ].map(({ kind, icon: Icon, color, onClick, big, disabled, active }) => (
              <button
                key={kind}
                onClick={onClick}
                disabled={disabled}
                className={`ripple press grid place-items-center rounded-full glass-strong border transition group disabled:opacity-40 ${
                  active ? "border-primary shadow-glow" : "border-primary/20 hover:border-primary/60"
                } ${big ? "h-16 w-16" : "h-14 w-14"}`}
              >
                <Icon className={`${color} ${big ? "h-7 w-7" : "h-6 w-6"} transition-transform group-hover:scale-125 group-hover:rotate-12`} />
              </button>
            ))}
          </div>
        )}

        <TuningPanel tuning={tuning} onChange={update} onReset={reset} />
        {match && (
          <MatchModal
            person={match.person}
            isBlind={match.isBlind}
            myTags={effectiveTags}
            soulProfile={soulProfile}
            latestPostText={latestMatchPostText}
            onClose={() => setMatch(null)}
            onCompleteCard={async (revealedCard) => {
              const target = match.person;
              const summaryText = `🃏 ${tx("同步破冰卡")}：${revealedCard.question}`;
              const isCloudTarget =
                authMode === "supabase" && !!cloudUserId && !target.id.startsWith("p");
              if (isCloudTarget && cloudUserId) {
                let mId = matchIdByPerson[target.id];
                if (!mId) {
                  const createdId = await ensureCloudMatch(cloudUserId, target.id, {
                    isBlind: match.isBlind,
                  });
                  if (createdId) {
                    mId = createdId;
                    setMatchId(target.id, createdId);
                  }
                }
                const payloadWithUser: IcebreakerCardPayload = {
                  ...revealedCard,
                  ...(revealedCard.myChoice
                    ? { choicesByUser: { [cloudUserId]: revealedCard.myChoice } }
                    : {}),
                };
                if (mId) {
                  const sent = await sendCloudMessage(mId, cloudUserId, {
                    content: summaryText,
                    cardPayload: payloadWithUser,
                  });
                  if (sent) {
                    useApp.getState().upsertCloudMessage(target.id, sent, true);
                  } else {
                    addMessage(target.id, {
                      text: summaryText,
                      mine: true,
                      cardPayload: revealedCard,
                    });
                  }
                } else {
                  addMessage(target.id, {
                    text: summaryText,
                    mine: true,
                    cardPayload: revealedCard,
                  });
                }
              } else {
                addMessage(target.id, {
                  text: summaryText,
                  mine: true,
                  cardPayload: revealedCard,
                });
              }
              setMatch(null);
              nav(`/chat/${target.id}`);
            }}
            onChat={() => {
              const id = match.person.id;
              setMatch(null);
              nav(`/chat/${id}`);
            }}
          />
        )}
        <TabBar />

        {/* 進階篩選抽屜 */}
        {showFilters && (
          <div
            className="absolute inset-0 z-50 bg-background/70 backdrop-blur-sm flex items-end"
            onClick={() => setShowFilters(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[85%] overflow-y-auto rounded-t-3xl bg-card border-t border-border p-5 space-y-5 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-primary" /> {t("探索篩選", "Discovery Filters")}
                </p>
                <button onClick={() => setShowFilters(false)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex items-center justify-between rounded-2xl glass border border-border px-4 py-3">
                <div className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-sky-400" />
                  <span className="text-sm">{t("僅看已驗證真人", "Verified profiles only")}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setVerifiedOnly((v) => !v)}
                  className={`relative w-11 h-6 rounded-full transition press ${
                    verifiedOnly ? "bg-gradient-primary" : "bg-muted"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                      verifiedOnly ? "left-[22px]" : "left-0.5"
                    }`}
                  />
                </button>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-2">{t("興趣標籤篩選", "Filter by interest")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_TAGS.map((tag) => (
                    <button
                      key={tag}
                      onClick={() => setFilterTag(filterTag === tag ? null : tag)}
                      className={`press text-xs px-3 py-1 rounded-full border ${
                        filterTag === tag
                          ? "bg-primary/25 border-primary text-primary-glow"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {tx(tag)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                    MBTI {t("進階篩選", "Filter")}
                    {plan !== "Premium" && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300">
                        <Lock className="h-3 w-3" /> Premium
                      </span>
                    )}
                  </p>
                  {plan !== "Premium" && (
                    <Link to="/membership" className="text-[11px] text-primary underline">
                      {t("升級 Premium 解鎖", "Upgrade to unlock")}
                    </Link>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MBTI_LIST.map((m) => (
                    <button
                      key={m}
                      disabled={plan !== "Premium"}
                      onClick={() => setFilterMbti(filterMbti === m ? null : m)}
                      className={`press text-xs px-3 py-1 rounded-full border disabled:opacity-45 ${
                        plan === "Premium" && filterMbti === m
                          ? "bg-primary/25 border-primary text-primary-glow"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setVerifiedOnly(false);
                    setFilterTag(null);
                    setFilterMbti(null);
                  }}
                  className="press flex-1 py-2.5 rounded-2xl border border-border text-xs text-muted-foreground"
                >
                  {t("清除條件", "Clear")}
                </button>
                <button
                  onClick={() => setShowFilters(false)}
                  className="ripple press flex-1 py-2.5 rounded-2xl bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow"
                >
                  {t(`套用（${stack.length} 位）`, `Apply (${stack.length})`)}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}

function QuizCard({
  people,
  answers,
  personaKey,
  onAnswer,
  onReset,
  onExplore,
}: {
  people: Person[];
  answers: number[];
  personaKey: string | null;
  onAnswer: (idx: number) => void;
  onReset: () => void;
  onExplore: () => void;
}) {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const done = answers.length >= 3;

  if (done) {
    const persona = PERSONAS.find((p) => p.key === personaKey) ?? computeQuizPersona(answers);
    const pool = people.length ? people : PEOPLE;
    const topMatches = [...pool]
      .map((p) => ({ person: p, score: computeQuizResonance(p, answers) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return (
      <div className="absolute inset-0 rounded-3xl glass-strong p-5 flex flex-col justify-between animate-pop-in overflow-y-auto">
        <div className="text-center">
          <div className="text-5xl mb-2 animate-heart-beat">{persona.emoji}</div>
          <p className="text-[11px] text-primary-glow uppercase tracking-wider">{t("你的今日靈魂頻率", "Today's Vibe Persona")}</p>
          <h3 className="text-xl font-black text-gradient mt-0.5">{lang === "en" ? persona.en : persona.key}</h3>
          <p className="text-xs text-muted-foreground mt-1">{lang === "en" ? persona.descEn : persona.desc}</p>
        </div>

        <div className="space-y-2 my-3">
          <p className="text-xs font-medium text-muted-foreground">{tx("為你找到最有共鳴的朋友")}</p>
          {topMatches.map(({ person, score }) => (
            <div key={person.id} className="flex items-center gap-3 rounded-2xl glass border border-border p-2.5">
              <img src={person.photo} alt={person.name} className="h-10 w-10 rounded-full object-cover" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">
                  {tx(person.name)} · {person.age}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {person.tags.slice(0, 2).map((tag) => tx(tag)).join(" / ")}
                </p>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow font-semibold">
                ✨ {score}/3
              </span>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <button
            onClick={onExplore}
            className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-sm font-bold shadow-glow"
          >
            {t("立即探索共鳴對象", "Explore resonated friends")}
          </button>
          <button onClick={onReset} className="press w-full py-2 text-xs text-muted-foreground hover:text-foreground">
            {t("重新測驗", "Retake quiz")}
          </button>
        </div>
      </div>
    );
  }

  const step = answers.length;
  const cur = QUIZ_QUESTIONS[step];
  return (
    <div className="absolute inset-0 rounded-3xl glass-strong p-6 flex flex-col animate-card-entry">
      <p className="text-xs text-muted-foreground">
        {tx("今日話題")} {step + 1} / 3
      </p>
      <h3 className="mt-2 text-2xl font-bold leading-snug">{tx(cur.q)}</h3>
      <div className="mt-6 space-y-3 flex-1">
        {cur.opts.map((o, i) => (
          <button
            key={o}
            onClick={() => onAnswer(i)}
            style={{ animationDelay: `${i * 60}ms` }}
            className="ripple press w-full text-left rounded-2xl border border-border p-4 hover:border-primary hover:bg-primary/10 transition animate-slide-right"
          >
            {tx(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function MatchModal({
  person,
  isBlind,
  myTags,
  soulProfile,
  latestPostText,
  onCompleteCard,
  onClose,
  onChat,
}: {
  person: Person;
  isBlind?: boolean;
  myTags: string[];
  soulProfile: SoulProfile;
  latestPostText?: string;
  onCompleteCard: (revealedCard: IcebreakerCardPayload) => void;
  onClose: () => void;
  onChat: () => void;
}) {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const [modalCard, setModalCard] = useState<IcebreakerCardPayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    generateSyncIcebreakerCard({
      person,
      myTags,
      mySoulProfile: soulProfile,
      latestPostText,
      context: "match_modal",
      lang,
    }).then((card) => {
      if (!cancelled) setModalCard(card);
    });
    return () => {
      cancelled = true;
    };
  }, [person, myTags, soulProfile, latestPostText, lang]);

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/60 backdrop-blur-sm animate-pop-in" onClick={onClose}>
      {Array.from({ length: 28 }).map((_, i) => (
        <span
          key={i}
          className="absolute top-0 w-2 h-3 rounded-sm animate-confetti"
          style={{
            left: `${(i * 3.7) % 100}%`,
            "--tx": `${((i % 7) - 3) * 32}px`,
            background: ["#a78bfa", "#f0abfc", "#fbbf24", "#34d399", "#fb7185"][i % 5],
            animationDelay: `${(i * 0.05).toFixed(2)}s`,
          } as CSSProperties}
        />
      ))}
      <div
        className="relative w-[88%] max-h-[90%] overflow-y-auto glass-strong rounded-3xl p-6 text-center shadow-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-5xl animate-heart-beat">{isBlind ? "🎭" : "💜"}</div>
        <h2 className="mt-2 text-2xl font-black text-gradient">{tx("配對成功！")}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {isBlind
            ? t("盲聊配對成功！傳 5 則訊息解鎖真實樣貌", "Matched in Blind Date! Send 5 messages to reveal")
            : `${tx("你和")} ${tx(person.name)} ${tx("互相喜歡了")}`}
        </p>
        <div className="mt-3 flex items-center justify-center gap-3">
          <div className={`h-16 w-16 rounded-2xl overflow-hidden border-2 border-primary/50 shadow-soft ${isBlind ? "bg-primary/20 grid place-items-center text-2xl" : ""}`}>
            {isBlind ? (
              <span>🎭</span>
            ) : (
              <img src={person.photo} alt={person.name} className="w-full h-full object-cover" />
            )}
          </div>
          <span className="text-2xl text-primary animate-heart-beat">💞</span>
          <div className="h-16 w-16 rounded-2xl overflow-hidden border-2 border-accent/50 bg-gradient-warm grid place-items-center text-xl font-bold text-white shadow-soft">
            {useApp.getState().avatarDataUrl ? (
              <img src={useApp.getState().avatarDataUrl!} alt="Me" className="w-full h-full object-cover" />
            ) : (
              <span>{(useApp.getState().nickname || "我").slice(0, 1)}</span>
            )}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
          {isBlind ? (
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-primary/20 text-primary-glow">
              🎭 Blind Date · {tx("神秘人")}
            </span>
          ) : (
            person.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="text-[11px] px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow">
                {tx(tag)}
              </span>
            ))
          )}
        </div>
        {modalCard && (
          <div className="mt-4">
            <SyncIcebreakerCard
              mode="interactive"
              card={modalCard}
              person={person}
              compact
              demoRevealDelayMs={180}
              onReveal={onCompleteCard}
            />
          </div>
        )}
        <div className="mt-4 space-y-2">
          <button onClick={onChat} className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground font-bold shadow-glow">
            {tx("直接開聊")}
          </button>
          <button onClick={onClose} className="ripple press w-full py-3 rounded-2xl border border-border text-muted-foreground">
            {tx("稍後再說")}
          </button>
        </div>
      </div>
    </div>
  );
}
