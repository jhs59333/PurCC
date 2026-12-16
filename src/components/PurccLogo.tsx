import { useId } from "react";
import { cn } from "@/lib/utils";

/** PurCC 雙同頻光環品牌標誌 */
export function PurccLogo({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `purcc-grad-${uid}`;
  const glowId = `purcc-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="8" x2="58" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="52%" stopColor="#e879f9" />
          <stop offset="100%" stopColor="#fb7185" />
        </linearGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#e879f9" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="19" fill="#120c24" />
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="18"
        stroke="white"
        strokeOpacity="0.12"
        strokeWidth="1.5"
      />
      <circle cx="32" cy="32" r="24" fill={`url(#${glowId})`} />
      <circle
        cx="25.5"
        cy="32"
        r="13.5"
        stroke={`url(#${gradId})`}
        strokeWidth="4.2"
      />
      <circle
        cx="38.5"
        cy="32"
        r="13.5"
        stroke={`url(#${gradId})`}
        strokeOpacity="0.82"
        strokeWidth="4.2"
      />
      <path
        d="M32 22.5L34.3 29.7L41.5 32L34.3 34.3L32 41.5L29.7 34.3L22.5 32L29.7 29.7L32 22.5Z"
        fill="#fdf4ff"
      />
    </svg>
  );
}
