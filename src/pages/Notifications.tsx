import type { ComponentType } from "react";
import { useLang, useTx } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/imageUpload";
import { Link, useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { useApp, type NotificationItem } from "@/lib/store";
import { ArrowLeft, Heart, MessageCircle, Sparkles, Star, Zap } from "lucide-react";

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  match: Heart,
  message: MessageCircle,
  super: Star,
  topic: Sparkles,
  boost: Zap,
};

export default function Notifications() {
  const tx = useTx();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();
  const notifications = useApp((s) => s.notifications);
  const markNotificationRead = useApp((s) => s.markNotificationRead);
  const markAllNotificationsRead = useApp((s) => s.markAllNotificationsRead);

  const handleItemClick = (n: NotificationItem) => {
    markNotificationRead(n.id);
    if (n.targetPath) nav(n.targetPath);
  };

  return (
    <PhoneShell>
      <div className="h-full flex flex-col">
        <header className="h-14 px-3 flex items-center gap-3 shrink-0">
          <Link to="/discover" className="press p-2 rounded-full hover:bg-primary/10">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="font-bold flex-1">{tx("通知")}</h1>
          <button
            onClick={markAllNotificationsRead}
            className="press text-xs text-primary px-3 py-1.5 rounded-full hover:bg-primary/10"
          >
            {tx("全部已讀")}
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-3 pb-6 space-y-2">
          {notifications.map((n, i) => {
            const Icon = ICONS[n.type] ?? Sparkles;
            return (
              <button
                key={n.id}
                onClick={() => handleItemClick(n)}
                style={{ animationDelay: `${i * 60}ms` }}
                className={`animate-slide-up press w-full text-left rounded-2xl p-4 flex items-center gap-3 ${
                  n.read ? "glass border border-border" : "glass-strong border border-primary/40"
                }`}
              >
                <div className="h-10 w-10 rounded-full bg-gradient-primary grid place-items-center shrink-0">
                  <Icon className="h-5 w-5 text-primary-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm">{tx(n.text)}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {formatRelativeTime(n.createdAt, lang)}
                  </p>
                </div>
                {!n.read && <span className="h-2 w-2 rounded-full bg-rose animate-pulse-dot shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </PhoneShell>
  );
}
