import { useT, useTx } from "@/lib/i18n";
import { computeQuizResonance, computeVibeBreakdown } from "@/lib/matching";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { ME, PEOPLE } from "@/lib/mock";
import { mergePeople, useApp } from "@/lib/store";
import { WarmthRing } from "@/components/WarmthRing";
import { ArrowLeft, BadgeCheck, MapPin, MessageCircle, ShieldCheck, Sparkles } from "lucide-react";

export default function PersonProfile() {
  const tx = useTx();
  const t = useT();
  const { id } = useParams();
  const nav = useNavigate();
  const {
    mbti,
    city,
    tags: myTags,
    preferenceWeights,
    replyPaceByPerson,
    matches,
    cloudPeople,
    quizAnswers,
  } = useApp();
  const person = mergePeople(cloudPeople).find((p) => p.id === id) ?? PEOPLE[0];
  const match = matches.find((m) => m.personId === person.id);
  const blindLocked = !!match?.isBlind && (match.blindMessagesCount ?? 0) < 5;

  const breakdown = computeVibeBreakdown(person, {
    myTags: myTags.length ? myTags : ME.tags,
    myMbti: mbti?.trim() || ME.mbti,
    myCity: city?.trim() || ME.city,
    weights: preferenceWeights,
    quizResonance: quizAnswers.length === 3 ? computeQuizResonance(person, quizAnswers) : undefined,
    replyPace: replyPaceByPerson[person.id],
  });

  return (
    <PhoneShell>
      <div className="h-full flex flex-col">
        <div className="relative h-[55%] shrink-0 overflow-hidden">
          <img
            src={person.photo}
            alt={person.name}
            className={`absolute inset-0 w-full h-full object-cover transition ${
              blindLocked ? "blur-xl scale-110" : ""
            }`}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
          <button
            onClick={() => nav(-1)}
            className="absolute top-4 left-4 press h-10 w-10 rounded-full glass-strong grid place-items-center"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="absolute top-4 right-4 flex items-center gap-2">
            <WarmthRing value={breakdown.score} size={48} stroke={4} />
          </div>
          <div className="absolute bottom-4 left-5 right-5">
            <p className="text-3xl font-bold flex items-center gap-2">
              <span>{blindLocked ? tx("神秘人") : tx(person.name)}</span>
              {!blindLocked && person.verified && (
                <BadgeCheck className="h-6 w-6 text-sky-400 shrink-0" />
              )}
              <span className="text-xl text-muted-foreground">· {person.age}</span>
            </p>
            <div className="text-xs text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1">
                <MapPin className="h-3 w-3" />
                {tx(person.city)}
              </span>
              <span>· {person.mbti}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow">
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
          <div className="rounded-2xl glass border border-border p-4">
            <p className="text-xs text-muted-foreground mb-1">{tx("關於我")}</p>
            <p className="text-sm">
              {blindLocked ? tx("傳 5 則訊息後解鎖真實樣貌") : tx(person.bio)}
            </p>
          </div>

          {!blindLocked && (
            <div className="rounded-2xl glass border border-primary/30 p-4">
              <p className="text-xs flex items-center gap-1 text-primary-glow mb-2">
                <Sparkles className="h-3 w-3" /> {tx(person.prompt.q)}
              </p>
              <p className="text-sm">{tx(person.prompt.a)}</p>
            </div>
          )}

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

          <Link
            to={`/chat/${person.id}`}
            className="press flex items-center justify-center gap-2 h-12 rounded-full bg-gradient-primary text-primary-foreground font-medium shadow-glow"
          >
            <MessageCircle className="h-4 w-4" /> {tx("傳送訊息")}
          </Link>
        </div>
      </div>
    </PhoneShell>
  );
}
