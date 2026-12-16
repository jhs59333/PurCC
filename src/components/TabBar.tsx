import { NavLink, useLocation } from "react-router-dom";
import { Compass, Heart, Sparkles, MessageSquareHeart, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";

const tabs = [
  { to: "/discover", label: "探索", en: "Discover", icon: Compass },
  { to: "/matches", label: "朋友", en: "Friends", icon: Heart },
  { to: "/agent", label: "AI", en: "AI", icon: Sparkles },
  { to: "/community", label: "廣場", en: "Feed", icon: MessageSquareHeart },
  { to: "/profile", label: "我的", en: "Me", icon: User },
];

export function TabBar() {
  const { pathname } = useLocation();
  const t = useT();
  const totalUnread = useApp((s) =>
    s.matches
      .filter((m) => !s.blocked.includes(m.personId))
      .reduce((sum, m) => sum + (m.unread || 0), 0),
  );
  const pendingInvitesCount = useApp((s) => {
    const myActorId = s.authMode === "supabase" && s.cloudUserId ? s.cloudUserId : "me";
    return s.postInvites.filter(
      (inv) => inv.status === "pending" && inv.postAuthorId === myActorId,
    ).length;
  });
  const agentEnabled = useApp((s) => s.agentEnabled);

  const activeIdx = Math.max(
    0,
    tabs.findIndex((tab) => pathname.startsWith(tab.to)),
  );

  return (
    <nav className="absolute bottom-0 inset-x-0 h-[78px] glass-strong border-t border-white/10 px-2.5 pt-2 pb-3.5 z-30">
      <div className="relative grid grid-cols-5 h-full">
        {/* Top illuminated indicator */}
        <span
          className="absolute -top-2 h-0.5 w-9 rounded-full bg-gradient-primary shadow-glow transition-all duration-500"
          style={{ left: `calc(${activeIdx * 20}% + 10%)`, transform: "translateX(-50%)" }}
        />
        {tabs.map(({ to, label, en, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className="ripple press relative flex flex-col items-center justify-center gap-0.5 rounded-2xl"
          >
            {({ isActive }) => (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-x-2 inset-y-0.5 rounded-2xl transition-all duration-300",
                    isActive ? "bg-primary/15 border border-primary/25" : "bg-transparent border border-transparent",
                  )}
                />
                <div className="relative z-10">
                  <Icon
                    className={cn(
                      "h-5 w-5 transition-all duration-300",
                      isActive
                        ? "text-primary-glow scale-110 drop-shadow-[0_0_8px_hsl(var(--primary))]"
                        : "text-muted-foreground",
                    )}
                  />
                  {to === "/matches" && totalUnread > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose text-[9px] font-bold text-white grid place-items-center animate-pop-in">
                      {totalUnread > 99 ? "99+" : totalUnread}
                    </span>
                  )}
                  {to === "/community" && pendingInvitesCount > 0 && (
                    <span className="absolute -top-1 -right-2 h-2.5 w-2.5 rounded-full bg-primary-glow border border-background animate-pulse-dot" />
                  )}
                  {to === "/agent" && agentEnabled && !isActive && (
                    <span className="absolute -top-0.5 -right-1.5 h-2 w-2 rounded-full bg-emerald-400 border border-background" />
                  )}
                </div>
                <span
                  className={cn(
                    "relative z-10 text-[10px]",
                    isActive ? "text-primary-glow font-semibold" : "text-muted-foreground",
                  )}
                >
                  {t(label, en)}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
