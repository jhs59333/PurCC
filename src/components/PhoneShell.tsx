import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

function formatClock() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 旗艦手機外殼 + 大氣極光背景 */
export function PhoneShell({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const [clock, setClock] = useState(formatClock);

  useEffect(() => {
    const id = window.setInterval(() => setClock(formatClock()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="min-h-dvh w-full flex items-center justify-center bg-gradient-bg p-0 md:p-3 relative overflow-hidden">
      {/* Studio ambient aurora */}
      <div className="pointer-events-none absolute -top-44 -left-36 w-[540px] h-[540px] rounded-full bg-primary/15 blur-[110px] animate-breathe" />
      <div
        className="pointer-events-none absolute -bottom-44 -right-36 w-[520px] h-[520px] rounded-full bg-accent/15 blur-[110px] animate-breathe"
        style={{ animationDelay: "1.6s" }}
      />
      <div className="pointer-events-none hidden md:block absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_40%,rgba(6,4,14,0.55)_100%)]" />

      <div
        className={cn(
          "relative w-full max-w-[430px] h-dvh md:h-[min(856px,calc(100dvh-1.5rem))] md:rounded-[44px] overflow-hidden glass-strong flex flex-col md:border md:border-white/15 md:ring-1 md:ring-primary/25 md:shadow-[0_32px_96px_-18px_rgba(0,0,0,0.88)]",
          className,
        )}
      >
        {/* Native status bar & Dynamic Island on desktop preview */}
        <div className="hidden md:flex h-7 px-6 items-center justify-between text-[11px] font-semibold tracking-tight text-foreground/85 shrink-0 select-none z-30">
          <span className="font-mono tabular-nums">{clock}</span>
          <span
            aria-hidden="true"
            className="h-4 w-24 rounded-full bg-black/85 border border-white/10 shadow-inner flex items-center justify-end pr-2"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/75" />
          </span>
          <span className="flex items-center gap-1.5 text-foreground/80">
            <svg width="14" height="10" viewBox="0 0 14 10" fill="currentColor" aria-hidden="true">
              <rect x="0" y="6.5" width="2.5" height="3.5" rx="0.8" />
              <rect x="3.8" y="4.5" width="2.5" height="5.5" rx="0.8" />
              <rect x="7.6" y="2.2" width="2.5" height="7.8" rx="0.8" />
              <rect x="11.4" y="0" width="2.5" height="10" rx="0.8" />
            </svg>
            <svg width="18" height="10" viewBox="0 0 18 10" fill="none" aria-hidden="true">
              <rect x="0.6" y="0.6" width="14.4" height="8.8" rx="2.2" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" />
              <rect x="2" y="2" width="11.6" height="6" rx="1" fill="currentColor" />
              <path d="M16.2 3.3v3.4a1.2 1.2 0 0 0 0-3.4z" fill="currentColor" fillOpacity="0.6" />
            </svg>
          </span>
        </div>

        <div className="relative flex-1 min-h-0 w-full">{children}</div>
      </div>
    </div>
  );
}

export function StatusBar({ title }: { title?: string }) {
  return (
    <div className="h-11 px-5 flex items-center justify-between text-xs text-foreground/70 shrink-0">
      <span>9:41</span>
      <span className="font-medium">{title}</span>
      <span className="flex items-center gap-1">
        <span className="i">●●●</span>
      </span>
    </div>
  );
}
