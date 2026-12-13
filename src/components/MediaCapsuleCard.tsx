import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Lock, Mic, Pause, Play, Sparkles, Unlock } from "lucide-react";
import { useT } from "@/lib/i18n";
import type { MediaCapsule } from "@/lib/store";

type MediaCapsuleCardProps = {
  capsule: MediaCapsule;
  partnerName: string;
  myCount: number;
  partnerCount: number;
  mutualTurns: number;
  unlocking?: boolean;
  onUnlock: (capsule: MediaCapsule) => void;
};

export function MediaCapsuleCard({
  capsule,
  partnerName,
  myCount,
  partnerCount,
  mutualTurns,
  unlocking = false,
  onUnlock,
}: MediaCapsuleCardProps) {
  const t = useT();
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const mediaUrl = capsule.signedUrl || capsule.localMediaUrl;
  const urlValid = Boolean(
    mediaUrl &&
      (!capsule.signedUrlExpiresAt || capsule.signedUrlExpiresAt > Date.now()),
  );
  const isLocallyUnlocked = Boolean(capsule.unlockedAt) && (capsule.mediaType === "voice" || urlValid);
  const needsSignedRefresh = Boolean(capsule.storagePath) && !urlValid;
  const canUnlock = capsule.ownerIsMe || mutualTurns >= capsule.requiredTurns;
  const progressPct = Math.min(
    100,
    Math.round((Math.min(mutualTurns, capsule.requiredTurns) / capsule.requiredTurns) * 100),
  );

  const togglePlayVoice = () => {
    if (playing) {
      audioRef.current?.pause();
      if (timerRef.current) window.clearTimeout(timerRef.current);
      setPlaying(false);
      return;
    }

    audioRef.current?.pause();
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setPlaying(true);

    if (mediaUrl) {
      const audio = new Audio(mediaUrl);
      audioRef.current = audio;
      audio.onended = () => setPlaying(false);
      audio.onerror = () => setPlaying(false);
      audio.play().catch(() => {
        timerRef.current = window.setTimeout(
          () => setPlaying(false),
          Math.min(15_000, Math.max(1500, (capsule.durationSec ?? 5) * 1000)),
        );
      });
    } else {
      timerRef.current = window.setTimeout(
        () => setPlaying(false),
        Math.min(4000, Math.max(1500, (capsule.durationSec ?? 3) * 400)),
      );
    }
  };

  const titleLabel = capsule.ownerIsMe
    ? t("你埋藏的私密膠囊", "Your Private Capsule")
    : t(`${partnerName} 埋藏的私密膠囊`, `${partnerName}'s Private Capsule`);

  return (
    <div
      data-testid="media-capsule-card"
      className="rounded-2xl glass-strong border border-primary/35 p-3 space-y-2.5 animate-slide-down"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-7 w-7 rounded-xl bg-primary/20 text-primary-glow grid place-items-center shrink-0">
            {capsule.mediaType === "photo" ? (
              <Camera className="h-3.5 w-3.5" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold truncate flex items-center gap-1">
              {titleLabel}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {capsule.mediaType === "photo"
                ? t("私密影像膠囊", "Blurred Photo Capsule")
                : t(`私密語音膠囊 · ${capsule.durationSec ?? 12}s`, `Voice Capsule · ${capsule.durationSec ?? 12}s`)}
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full border font-mono ${
            canUnlock
              ? "bg-success/15 border-success/40 text-success"
              : "bg-primary/10 border-primary/30 text-primary-glow"
          }`}
        >
          {t(
            `我 ${Math.min(myCount, capsule.requiredTurns)}/${capsule.requiredTurns} · 對方 ${Math.min(partnerCount, capsule.requiredTurns)}/${capsule.requiredTurns}`,
            `You ${Math.min(myCount, capsule.requiredTurns)}/${capsule.requiredTurns} · Them ${Math.min(partnerCount, capsule.requiredTurns)}/${capsule.requiredTurns}`,
          )}
        </span>
      </div>

      {capsule.caption && (
        <p className="text-xs text-foreground/90 leading-snug">「{capsule.caption}」</p>
      )}

      {!isLocallyUnlocked || needsSignedRefresh ? (
        <div className="space-y-2">
          {capsule.mediaType === "photo" && (
            <div className="relative h-24 rounded-xl overflow-hidden bg-gradient-to-br from-primary/25 via-accent/20 to-rose/20 border border-border/60">
              {capsule.localMediaUrl && (
                <img
                  src={capsule.localMediaUrl}
                  alt="locked-capsule"
                  className="w-full h-full object-cover blur-xl scale-110 opacity-75"
                />
              )}
              <div className="absolute inset-0 bg-black/35 backdrop-blur-md flex flex-col items-center justify-center gap-1 text-white">
                <Lock className="h-4 w-4 text-primary-glow" />
                <span className="text-[11px] font-medium">
                  {canUnlock
                    ? t("雙向互動達標 · 點擊簽發限時解鎖", "Mutual turns reached · Tap to unlock")
                    : t(
                        `雙方各聊滿 ${capsule.requiredTurns} 句解鎖高清照片`,
                        `Chat ${capsule.requiredTurns} turns each to unlock photo`,
                      )}
                </span>
              </div>
            </div>
          )}

          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
            <div
              className="h-full bg-gradient-primary transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {canUnlock ? (
            <button
              type="button"
              disabled={unlocking}
              onClick={() => onUnlock(capsule)}
              className="ripple press w-full py-2 rounded-xl bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {unlocking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
              {needsSignedRefresh && capsule.unlockedAt
                ? t("取得限時 2 分鐘觀看連結", "Refresh Signed Link (2m)")
                : t("雙向達標 · 點此解鎖", "Mutual Turns Met · Unlock")}
            </button>
          ) : (
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {t(
                  `目前最低互聊 ${mutualTurns}/${capsule.requiredTurns} 句（單方面洗頻無效）`,
                  `Mutual progress ${mutualTurns}/${capsule.requiredTurns} turns`,
                )}
              </span>
              <Sparkles className="h-3.5 w-3.5 text-primary-glow shrink-0" />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2 animate-pop-in">
          {capsule.mediaType === "photo" && mediaUrl ? (
            <div className="rounded-xl overflow-hidden max-h-48 border border-primary/30">
              <img src={mediaUrl} alt={capsule.caption || "capsule"} className="w-full h-44 object-cover" />
            </div>
          ) : (
            <div className="rounded-xl glass border border-primary/30 px-3 py-2.5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={togglePlayVoice}
                aria-label={playing ? t("暫停語音膠囊", "Pause voice capsule") : t("播放語音膠囊", "Play voice capsule")}
                className="press h-8 w-8 rounded-full bg-gradient-primary text-primary-foreground grid place-items-center shrink-0"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <div className="flex-1 flex items-center gap-0.5 h-5">
                {Array.from({ length: 14 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`flex-1 rounded-full bg-primary-glow/80 ${playing ? "animate-wave-bar" : ""}`}
                    style={{ height: `${30 + ((idx * 19) % 65)}%`, animationDelay: `${idx * 0.05}s` }}
                  />
                ))}
              </div>
              <span className="text-[11px] font-mono text-primary-glow">
                {capsule.durationSec ?? 12}s
              </span>
            </div>
          )}
          <div className="flex items-center justify-between text-[10px] text-success">
            <span>{t("🔓 已透過雙向互動安全解鎖", "🔓 Unlocked via mutual conversation")}</span>
            {capsule.signedUrlExpiresAt && (
              <span className="font-mono text-muted-foreground">
                {t("短效連結 120s", "Signed URL 120s")}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
