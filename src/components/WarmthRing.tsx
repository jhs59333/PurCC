import { useId } from "react";

/** 暖度分數環 SVG */
export function WarmthRing({
  value,
  size = 48,
  stroke = 4,
  heated = false,
  delta,
}: {
  value: number;
  size?: number;
  stroke?: number;
  heated?: boolean;
  delta?: number;
}) {
  const gradId = useId();
  const safeVal = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (safeVal / 100) * c;
  return (
    <div
      className={`relative inline-flex rounded-full bg-background/80 backdrop-blur-sm shadow-sm transition-all ${
        heated ? "ring-1 ring-amber-300/50" : ""
      }`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="hsl(var(--muted))"
          strokeWidth={stroke}
          fill="none"
          opacity={0.45}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={`url(#${gradId})`}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{
            transition: "stroke-dashoffset 1s ease-out",
            filter: heated
              ? "drop-shadow(0 0 8px rgba(251, 146, 60, 0.75))"
              : "drop-shadow(0 0 4px hsl(var(--primary)))",
          }}
        />
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            {heated ? (
              <>
                <stop offset="0%" stopColor="#f472b6" />
                <stop offset="50%" stopColor="#fb923c" />
                <stop offset="100%" stopColor="#a78bfa" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="hsl(var(--primary))" />
                <stop offset="100%" stopColor="hsl(var(--primary-glow))" />
              </>
            )}
          </linearGradient>
        </defs>
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[10px] font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
        {safeVal}
      </span>
      {heated && delta !== undefined && delta > 0 && (
        <span
          aria-label={`Warmth +${delta}`}
          title={`Warmth +${delta}`}
          className="absolute -top-1.5 -right-1.5 px-1 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-rose-400 text-[8px] leading-none font-black text-black shadow"
        >
          +{delta}
        </span>
      )}
    </div>
  );
}
