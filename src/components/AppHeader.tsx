import type { ReactNode } from "react";
import { Bell, Languages } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useLang, useT } from "@/lib/i18n";
import { canBroadcastPresence, useApp } from "@/lib/store";
import { PurccLogo } from "@/components/PurccLogo";

export function AppHeader({
  title,
  unread,
  rightSlot,
}: {
  title: string;
  unread?: number;
  rightSlot?: ReactNode;
}) {
  const nav = useNavigate();
  const { lang, toggle } = useLang();
  const t = useT();
  const liveUnread = useApp((s) => s.notifications.filter((n) => !n.read).length);
  const privacy = useApp((s) => s.privacy);
  const badgeCount = unread ?? liveUnread;
  const activeCommunity = canBroadcastPresence(privacy);

  return (
    <header className="h-14 px-5 flex items-center justify-between shrink-0 animate-slide-down">
      <div className="flex items-center gap-2.5 min-w-0">
        <PurccLogo size={26} className="shadow-soft" />
        <h1 className="text-xl font-extrabold tracking-tight text-gradient truncate">{title}</h1>
        {activeCommunity && (
          <span
            title={t("附近活躍社交中", "Live nearby")}
            className="hidden sm:inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 font-medium shrink-0"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse-dot" />
            Live
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {rightSlot}
        <button
          onClick={toggle}
          aria-label="Switch language"
          className="press flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full glass border border-white/10 hover:border-primary/40"
        >
          <Languages className="h-3.5 w-3.5 text-primary-glow" /> {lang === "zh" ? "EN" : "中文"}
        </button>
        <button
          onClick={() => nav("/notifications")}
          aria-label={t("通知", "Notifications")}
          className="relative ripple press p-2 rounded-full hover:bg-primary/10"
        >
          <Bell className="h-5 w-5 text-foreground/85" />
          {badgeCount > 0 && (
            <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose text-[10px] font-bold text-white grid place-items-center animate-pop-in">
              {badgeCount > 99 ? "99+" : badgeCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
