import { useEffect, useState } from "react";
import { useLang, useT, useTx } from "@/lib/i18n";
import { computeQuizResonance, computeVibeBreakdown } from "@/lib/matching";
import { useNavigate, useParams } from "react-router-dom";
import { ensureCloudMatch, recordCloudSwipe } from "@/lib/backend";
import { toast } from "sonner";
import { PhoneShell } from "@/components/PhoneShell";
import { ME, PEOPLE } from "@/lib/mock";
import { mergePeople, useApp } from "@/lib/store";
import { WarmthRing } from "@/components/WarmthRing";
import {
  ArrowLeft,
  BadgeCheck,
  Briefcase,
  Heart,
  MapPin,
  MessageCircle,
  Mic,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export default function PersonProfile() {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const { id } = useParams();
  const nav = useNavigate();
  const {
    authMode,
    cloudUserId,
    mbti,
    city,
    tags: myTags,
    preferenceWeights,
    replyPaceByPerson,
    matches,
    cloudPeople,
    quizAnswers,
    recordSwipe,
    setMatchId,
  } = useApp();

  const person = mergePeople(cloudPeople).find((p) => p.id === id) ?? PEOPLE[0];
  const match = matches.find((m) => m.personId === person.id);
  const blindLocked = !!match?.isBlind && (match.blindMessagesCount ?? 0) < 5;

  const photos = person.photos && person.photos.length > 0 ? person.photos : [person.photo];
  const [photoIdx, setPhotoIdx] = useState(0);
  const [playingVoice, setPlayingVoice] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);

  useEffect(() => {
    setPhotoIdx(0);
    setPlayingVoice(false);
  }, [person.id]);

  useEffect(() => {
    if (!playingVoice) return;
    const durationMs = Math.min(8000, (person.voiceIntroSec ?? 10) * 600);
    const tid = window.setTimeout(() => setPlayingVoice(false), durationMs);
    return () => window.clearTimeout(tid);
  }, [playingVoice, person.voiceIntroSec]);

  const breakdown = computeVibeBreakdown(person, {
    myTags: myTags.length ? myTags : ME.tags,
    myMbti: mbti?.trim() || ME.mbti,
    myCity: city?.trim() || ME.city,
    weights: preferenceWeights,
    quizResonance: quizAnswers.length === 3 ? computeQuizResonance(person, quizAnswers) : undefined,
    replyPace: replyPaceByPerson[person.id],
  });

  const safeIdx = Math.min(photoIdx, photos.length - 1);
  const activePhoto = photos[safeIdx] ?? person.photo;
  const activeCaption = person.photoCaptions?.[safeIdx];

  const handlePhotoTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (blindLocked || photos.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.7;
    if (relX < 0.35) {
      setPhotoIdx((cur) => (cur - 1 + photos.length) % photos.length);
    } else {
      setPhotoIdx((cur) => (cur + 1) % photos.length);
    }
  };

  const handleOpenChat = async () => {
    if (!match) {
      if (authMode === "supabase" && cloudUserId && !person.id.startsWith("p")) {
        setOpeningChat(true);
        try {
          await recordCloudSwipe(cloudUserId, person.id, "like", "normal");
          const cloudMatchId = await ensureCloudMatch(cloudUserId, person.id, { mode: "normal" });
          recordSwipe(person.id, "like", { forceMatch: true });
          if (cloudMatchId) {
            setMatchId(person.id, cloudMatchId);
          }
        } catch {
          toast.error(t("建立配對失敗，請稍後再試", "Could not create match"));
          return;
        } finally {
          setOpeningChat(false);
        }
      } else {
        recordSwipe(person.id, "like", { forceMatch: true });
      }
    }
    nav(`/chat/${person.id}`);
  };

  return (
    <PhoneShell>
      <div className="h-full flex flex-col">
        <div
          onClick={handlePhotoTap}
          className="relative h-[52%] shrink-0 overflow-hidden cursor-pointer select-none"
        >
          <img
            src={activePhoto}
            alt={person.name}
            className={`absolute inset-0 w-full h-full object-cover transition ${
              blindLocked ? "blur-xl scale-110" : ""
            }`}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/35 to-black/25" />

          {!blindLocked && photos.length > 1 && (
            <div className="absolute top-2.5 inset-x-4 flex gap-1.5 z-10 pointer-events-none">
              {photos.map((_, idx) => (
                <span key={idx} className="h-1 flex-1 rounded-full bg-white/25 overflow-hidden">
                  <span
                    className={`block h-full rounded-full transition-all duration-300 ${
                      idx === safeIdx ? "w-full bg-white" : idx < safeIdx ? "w-full bg-white/75" : "w-0"
                    }`}
                  />
                </span>
              ))}
            </div>
          )}

          <button
            onClick={(e) => {
              e.stopPropagation();
              nav(-1);
            }}
            className="absolute top-5 left-4 press h-10 w-10 rounded-full glass-strong grid place-items-center z-10"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <div className="absolute top-5 right-4 flex items-center gap-2 z-10">
            <WarmthRing value={breakdown.score} size={48} stroke={4} />
          </div>

          <div className="absolute bottom-4 left-5 right-5 z-10">
            {!blindLocked && activeCaption && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full bg-black/50 backdrop-blur border border-white/15 text-white/90 mb-2">
                📸 {activeCaption}
              </span>
            )}
            <p className="text-3xl font-bold flex items-center gap-2">
              <span>{blindLocked ? tx("神秘人") : tx(person.name)}</span>
              {!blindLocked && person.verified && (
                <BadgeCheck className="h-6 w-6 text-sky-400 shrink-0" />
              )}
              <span className="text-xl text-muted-foreground">· {person.age}</span>
            </p>
            <div className="text-xs text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-foreground/85">
                <MapPin className="h-3 w-3 text-primary-glow" />
                {tx(person.city)}
                {person.distanceKm ? ` · ${person.distanceKm} km` : ""}
              </span>
              <span>· {person.mbti}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow font-semibold">
                <Sparkles className="h-3 w-3" /> Vibe {breakdown.score}%
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-400/15 text-sky-300">
                <ShieldCheck className="h-3 w-3" /> {t("信任", "Trust")} {person.trust}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300">
                {breakdown.replyPaceTier === "fast" || breakdown.replyPaceTier === "active"
                  ? t("⚡ 回覆活躍", "⚡ Fast Replies")
                  : breakdown.replyPaceTier === "new"
                    ? t("🌱 新朋友", "🌱 New Member")
                    : t("💬 穩定回覆", "💬 Steady Replies")}
              </span>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pt-4 pb-6 space-y-4">
          {!blindLocked && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              {person.role && (
                <div className="rounded-2xl glass border border-border p-3 flex items-center gap-2">
                  <Briefcase className="h-3.5 w-3.5 text-primary-glow shrink-0" />
                  <span className="truncate">{person.role}</span>
                </div>
              )}
              {person.lookingFor && (
                <div className="rounded-2xl glass border border-border p-3 flex items-center gap-2">
                  <Heart className="h-3.5 w-3.5 text-accent shrink-0" />
                  <span className="truncate">{person.lookingFor}</span>
                </div>
              )}
              {person.zodiac && (
                <div className="rounded-2xl glass border border-border p-3 flex items-center gap-2">
                  <span>✨</span>
                  <span>{person.zodiac}</span>
                </div>
              )}
              {person.replyRate && (
                <div className="rounded-2xl glass border border-border p-3 flex items-center gap-2">
                  <span>💬</span>
                  <span>{t(`回覆率 ${person.replyRate}%`, `${person.replyRate}% reply rate`)}</span>
                </div>
              )}
            </div>
          )}

          {!blindLocked && (
            <div className="rounded-2xl glass border border-primary/30 p-3.5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPlayingVoice((v) => !v)}
                aria-label={playingVoice ? t("暫停語音自介", "Pause voice intro") : t("播放語音自介", "Play voice intro")}
                className="press h-10 w-10 rounded-full bg-gradient-primary text-primary-foreground grid place-items-center shadow-glow shrink-0"
              >
                {playingVoice ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
              </button>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <Mic className="h-3 w-3 text-primary-glow" />
                  {t("語音自我介紹", "Voice Intro")}
                </p>
                <div className="flex items-center gap-0.5 h-5 mt-1">
                  {Array.from({ length: 18 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`flex-1 rounded-full bg-primary-glow/75 ${playingVoice ? "animate-wave-bar" : ""}`}
                      style={{ height: `${30 + ((idx * 17) % 65)}%`, animationDelay: `${idx * 0.05}s` }}
                    />
                  ))}
                </div>
              </div>
              <span className="text-xs font-mono text-primary-glow shrink-0">
                {person.voiceIntroSec ?? 10}s
              </span>
            </div>
          )}

          <div className="rounded-2xl glass border border-border p-4">
            <p className="text-xs text-muted-foreground mb-1">{tx("關於我")}</p>
            <p className="text-sm leading-relaxed">
              {blindLocked ? tx("傳 5 則訊息後解鎖真實樣貌") : tx(person.bio)}
            </p>
          </div>

          {!blindLocked && (
            <div className="space-y-2.5">
              <div className="rounded-2xl glass border border-primary/30 p-4">
                <p className="text-xs flex items-center gap-1 text-primary-glow mb-1.5">
                  <Sparkles className="h-3 w-3" /> {tx(person.prompt.q)}
                </p>
                <p className="text-sm">「{tx(person.prompt.a)}」</p>
              </div>
              {person.secondPrompt && (
                <div className="rounded-2xl glass border border-border p-4">
                  <p className="text-xs text-muted-foreground mb-1.5">{tx(person.secondPrompt.q)}</p>
                  <p className="text-sm">「{tx(person.secondPrompt.a)}」</p>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl glass border border-border p-4 space-y-2">
            <p className="text-xs font-semibold text-primary-glow flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" /> {t("5 維度契合分析", "5-Dimension Compatibility")}
            </p>
            {breakdown.dimensions.map((d) => (
              <div key={d.key} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">{lang === "en" ? d.labelEn : d.labelZh}</span>
                  <span className="font-mono text-primary-glow">{d.value}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div className="h-full bg-gradient-primary" style={{ width: `${d.value}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div>
            <p className="text-xs text-muted-foreground mb-2">{tx("喜好")}</p>
            <div className="flex flex-wrap gap-1.5">
              {person.tags.map((tag) => {
                const isCommon = breakdown.commonTags.includes(tag);
                return (
                  <span
                    key={tag}
                    className={`text-xs px-3 py-1 rounded-full border ${
                      isCommon
                        ? "bg-primary/30 text-white border-primary"
                        : "bg-primary/15 text-primary-glow border-primary/30"
                    }`}
                  >
                    {tx(tag)}
                  </span>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={openingChat}
            onClick={() => void handleOpenChat()}
            className="press w-full flex items-center justify-center gap-2 h-12 rounded-full bg-gradient-primary text-primary-foreground font-medium shadow-glow disabled:opacity-60"
          >
            <MessageCircle className="h-4 w-4" />{" "}
            {match ? tx("傳送訊息") : t("喜歡並傳送訊息", "Like & Message")}
          </button>
        </div>
      </div>
    </PhoneShell>
  );
}
