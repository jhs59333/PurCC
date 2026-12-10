import { useCallback, useEffect, useRef, useState } from "react";
import { Lock, Sparkles, X, Zap } from "lucide-react";
import { useLang, useT } from "@/lib/i18n";
import type { Person } from "@/lib/mock";
import {
  buildIcebreakerCommentary,
  simulatePartnerIcebreakerPick,
  type IcebreakerCardPayload,
  type IcebreakerChoice,
  type IcebreakerContext,
} from "@/lib/aiEngine";

type BubbleProps = {
  mode: "bubble";
  card: IcebreakerCardPayload;
  partnerName: string;
  blindLocked?: boolean;
};

type InteractiveProps = {
  mode: "interactive";
  card: IcebreakerCardPayload;
  person: Person;
  partnerChoice?: IcebreakerChoice;
  isCloudSync?: boolean;
  compact?: boolean;
  demoRevealDelayMs?: number;
  onChoiceLock?: (cardId: string, choice: IcebreakerChoice) => void;
  onReveal: (revealedCard: IcebreakerCardPayload) => void;
  onDismiss?: () => void;
};

export type SyncIcebreakerCardProps = BubbleProps | InteractiveProps;

function contextBadgeLabel(
  context: IcebreakerContext,
  t: (zh: string, en: string) => string,
): string {
  switch (context) {
    case "match_modal":
      return t("✨ 配對同頻破冰卡", "✨ Match Sync Card");
    case "blind_1":
      return t("🎭 盲盒第 1 關破冰卡", "🎭 Blind Card #1");
    case "blind_3":
      return t("🎭 盲盒第 3 關破冰卡", "🎭 Blind Card #3");
    case "zero_msg":
    default:
      return t("✨ 同步破冰卡", "✨ Sync Icebreaker");
  }
}

export function SyncIcebreakerCard(props: SyncIcebreakerCardProps) {
  if (props.mode === "bubble") {
    return <RevealedCardBubble {...props} />;
  }
  return <InteractiveCard {...props} />;
}

function RevealedCardBubble({
  card,
  partnerName,
  blindLocked,
}: BubbleProps) {
  const t = useT();
  const isMatch =
    !!card.myChoice && !!card.partnerChoice && card.myChoice === card.partnerChoice;
  const bothAnswered = !!card.myChoice && !!card.partnerChoice;

  return (
    <div
      data-testid={`icebreaker-bubble-${card.context}`}
      className="w-full max-w-[290px] rounded-2xl glass-strong border border-primary/40 p-3 text-left space-y-2 shadow-soft"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow">
          {contextBadgeLabel(card.context, t)}
        </span>
        {bothAnswered ? (
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
              isMatch
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-amber-500/20 text-amber-300"
            }`}
          >
            {isMatch ? (
              <>
                <Sparkles className="h-2.5 w-2.5" /> {t("默契同頻", "In Sync")}
              </>
            ) : (
              <>
                <Zap className="h-2.5 w-2.5" /> {t("反差火花", "Contrast Spark")}
              </>
            )}
          </span>
        ) : (
          <span className="text-[10px] text-muted-foreground">
            {t("已送出破冰題", "Card Sent")}
          </span>
        )}
      </div>

      <p className="text-xs font-semibold leading-snug text-foreground">
        {card.question}
      </p>

      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        {(["A", "B"] as const).map((opt) => {
          const text = opt === "A" ? card.optionA : card.optionB;
          const pickedByMe = card.myChoice === opt;
          const pickedByPartner = card.partnerChoice === opt;
          return (
            <div
              key={opt}
              className={`rounded-xl p-2 border space-y-1 ${
                pickedByMe || pickedByPartner
                  ? "bg-primary/15 border-primary/45"
                  : "bg-background/40 border-border/60 opacity-75"
              }`}
            >
              <p className="font-bold text-[10px] text-primary-glow">
                {opt}. {text}
              </p>
              <div className="flex flex-wrap gap-1">
                {pickedByMe && (
                  <span className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[9px] font-semibold">
                    {t("我", "Me")}
                  </span>
                )}
                {pickedByPartner && (
                  <span className="px-1.5 py-0.5 rounded bg-accent/80 text-white text-[9px] font-semibold">
                    {blindLocked ? t("神秘人", "Mystery") : partnerName}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {card.aiCommentary && (
        <p className="text-[11px] text-primary-glow/95 bg-primary/10 rounded-xl px-2.5 py-1.5 leading-snug">
          🤖 {card.aiCommentary}
        </p>
      )}
    </div>
  );
}

function InteractiveCard({
  card,
  person,
  partnerChoice,
  isCloudSync = false,
  compact = false,
  demoRevealDelayMs = 320,
  onChoiceLock,
  onReveal,
  onDismiss,
}: InteractiveProps) {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const [lockedChoice, setLockedChoice] = useState<IcebreakerChoice | null>(null);
  const revealedRef = useRef(false);
  const revealTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLockedChoice(null);
    revealedRef.current = false;
    if (revealTimerRef.current) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    return () => {
      if (revealTimerRef.current) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [card.cardId]);

  const finishReveal = useCallback(
    (myPick: IcebreakerChoice, theirPick?: IcebreakerChoice) => {
      if (revealedRef.current) return;
      revealedRef.current = true;
      const commentary = theirPick
        ? buildIcebreakerCommentary({
            person,
            card,
            myChoice: myPick,
            partnerChoice: theirPick,
            lang,
          })
        : lang === "en"
          ? `DELULU: Locked your pick "${(myPick === "A" ? card.optionA : card.optionB).slice(0, 22)}" — waiting for their flip ✨`
          : `DELULU 點評：已送出你的選擇「${(myPick === "A" ? card.optionA : card.optionB).slice(0, 22)}」，等對方上線一起解鎖默契 ✨`;

      onReveal({
        ...card,
        myChoice: myPick,
        partnerChoice: theirPick,
        revealed: true,
        aiCommentary: commentary,
      });
    },
    [card, lang, onReveal, person],
  );

  // Auto-reveal in live Realtime cloud sync when partnerChoice arrives after user locked
  useEffect(() => {
    if (isCloudSync && lockedChoice && partnerChoice && !revealedRef.current) {
      finishReveal(lockedChoice, partnerChoice);
    }
  }, [isCloudSync, lockedChoice, partnerChoice, finishReveal]);

  const handleSelect = (choice: IcebreakerChoice) => {
    if (lockedChoice || revealedRef.current) return;
    setLockedChoice(choice);
    onChoiceLock?.(card.cardId, choice);

    if (isCloudSync) {
      if (partnerChoice) {
        finishReveal(choice, partnerChoice);
      }
      return;
    }

    const simulated = simulatePartnerIcebreakerPick(person, card.cardId);
    if (demoRevealDelayMs <= 0) {
      finishReveal(choice, simulated);
    } else {
      revealTimerRef.current = window.setTimeout(() => {
        finishReveal(choice, simulated);
      }, demoRevealDelayMs);
    }
  };

  return (
    <div
      data-testid={`sync-icebreaker-card-${card.context}`}
      className={`rounded-2xl glass-strong border border-primary/40 shadow-soft text-left ${
        compact ? "p-3 space-y-2" : "p-3.5 space-y-2.5"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/20 text-primary-glow">
          {contextBadgeLabel(card.context, t)}
        </span>
        <div className="flex items-center gap-1.5">
          {partnerChoice && !lockedChoice && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-medium">
              🔒 {t("對方已選好", "Partner locked")}
            </span>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t("收起破冰卡", "Dismiss icebreaker card")}
              className="press p-1 rounded-full hover:bg-primary/15 text-muted-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <p className={`font-semibold leading-snug ${compact ? "text-xs" : "text-sm"}`}>
        {card.question}
      </p>

      <div className="grid grid-cols-2 gap-2">
        {(["A", "B"] as const).map((opt) => {
          const label = opt === "A" ? card.optionA : card.optionB;
          const isLocked = lockedChoice === opt;
          return (
            <button
              key={opt}
              type="button"
              disabled={!!lockedChoice}
              onClick={() => handleSelect(opt)}
              className={`ripple press rounded-xl border p-2.5 text-left text-xs transition ${
                isLocked
                  ? "bg-gradient-primary text-primary-foreground border-primary shadow-glow"
                  : lockedChoice
                    ? "bg-muted/40 border-border/50 opacity-50"
                    : "bg-primary/10 border-primary/30 hover:bg-primary/20 hover:border-primary/60"
              }`}
            >
              <span className="font-bold mr-1">{opt}.</span>
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {lockedChoice && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-primary-glow pt-0.5">
          <span className="inline-flex items-center gap-1">
            <Lock className="h-3 w-3" />
            {isCloudSync && !partnerChoice
              ? t(
                  "已鎖定你的選擇 · 即時等待對方翻牌",
                  "Locked your pick · waiting for partner",
                )
              : t("同步翻牌揭曉中…", "Flipping together…")}
          </span>
          {isCloudSync && !partnerChoice && (
            <button
              type="button"
              onClick={() => finishReveal(lockedChoice, undefined)}
              className="press px-2.5 py-1 rounded-full bg-primary/25 hover:bg-primary/35 text-[10px] font-semibold"
            >
              {t("立即送出破冰卡", "Send card now")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
