import type { ComponentType } from "react";
import { useLang, useT, useTx } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/imageUpload";
import { useNavigate } from "react-router-dom";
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
  const t = useT();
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
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? nav(-1) : nav("/discover"))}
            aria-label={t("返回", "Back")}
            className="press p-2 rounded-full hover:bg-primary/10"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="font-bold flex-1">{tx("通知")}</h1>
          {notifications.length > 0 && (
            <button
              onClick={markAllNotificationsRead}
              className="press text-xs text-primary px-3 py-1.5 rounded-full hover:bg-primary/10"
            >
              {tx("全部已讀")}
            </button>
          )}
        </header>
        <div className="flex-1 overflow-y-auto px-3 pb-6 space-y-2">
          {notifications.length === 0 ? (
            <div className="rounded-2xl glass border border-border p-8 text-center mt-4 space-y-1.5">
              <p className="text-sm font-medium">{t("目前沒有任何通知 ✨", "No notifications yet ✨")}</p>
              <p className="text-xs text-muted-foreground">
                {t("有新配對、喜歡或聊天訊息時會第一時間通知你", "You'll see new matches, likes, and messages here")}
              </p>
            </div>
          ) : (
            notifications.map((n, i) => {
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
            })
          )}
        </div>
      </div>
    </PhoneShell>
  );
}
