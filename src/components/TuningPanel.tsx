import { useState } from "react";
import { Sliders, X, RotateCcw } from "lucide-react";
import type { DiscoverTuning } from "@/lib/tuning";
import { DEFAULT_TUNING } from "@/lib/tuning";
import { useT } from "@/lib/i18n";

type Props = {
  tuning: DiscoverTuning;
  onChange: <K extends keyof DiscoverTuning>(k: K, v: DiscoverTuning[K]) => void;
  onReset: () => void;
};

const FIELDS: {
  key: keyof DiscoverTuning;
  labelZh: string;
  labelEn: string;
  min: number;
  max: number;
  step: number;
  hintZh: string;
  hintEn: string;
}[] = [
  { key: "swipeThreshold", labelZh: "觸發門檻", labelEn: "Swipe threshold", min: 60, max: 240, step: 5, hintZh: "拖多遠會送出", hintEn: "Drag distance to trigger swipe" },
  { key: "stampFull", labelZh: "戳記滿格距離", labelEn: "Stamp full distance", min: 30, max: 200, step: 5, hintZh: "LIKE/PASS 完全顯示", hintEn: "Distance for full LIKE/PASS stamp" },
  { key: "maxRotate", labelZh: "最大旋轉", labelEn: "Max rotation", min: 0, max: 35, step: 1, hintZh: "卡片傾斜角度", hintEn: "Card tilt angle" },
  { key: "perspective", labelZh: "3D 透視強度", labelEn: "3D perspective", min: 15, max: 90, step: 1, hintZh: "數字越小越立體（反向）", hintEn: "Lower value means stronger depth" },
  { key: "parallax", labelZh: "視差強度", labelEn: "Parallax strength", min: 0, max: 0.3, step: 0.01, hintZh: "頭像跟隨偏移", hintEn: "Photo offset while dragging" },
  { key: "liftMax", labelZh: "上拖距離", labelEn: "Max lift distance", min: 40, max: 200, step: 5, hintZh: "Super Like 最大上拉", hintEn: "Max upward drag for Super Like" },
];

export function TuningPanel({ tuning, onChange, onReset }: Props) {
  const [open, setOpen] = useState(false);
  const t = useT();

  return (
    <>
      {/* 浮動觸發鈕 */}
      <button
        onClick={() => setOpen(true)}
        className="absolute bottom-[156px] right-4 z-30 grid place-items-center h-11 w-11 rounded-full glass-strong border border-primary/40 shadow-glow press"
        aria-label={t("調參面板", "Tuning panel")}
      >
        <Sliders className="h-5 w-5 text-primary-glow" />
      </button>

      {open && (
        <div className="absolute inset-0 z-40 flex items-end" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in" />
          <div
            className="relative w-full glass-strong rounded-t-3xl p-5 max-h-[80%] overflow-y-auto border-t border-primary/30"
            style={{ animation: "sheetUp .3s cubic-bezier(.2,.9,.3,1.1)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <div>
                <h3 className="text-lg font-bold text-gradient">{t("滑卡調參", "Swipe tuning")}</h3>
                <p className="text-[11px] text-muted-foreground">{t("即時生效・自動保存", "Live preview · Auto-saved")}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={onReset}
                  className="press flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full border border-border text-muted-foreground hover:border-primary/60 hover:text-primary-glow"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> {t("重設", "Reset")}
                </button>
                <button
                  onClick={() => setOpen(false)}
                  aria-label={t("關閉", "Close")}
                  className="press grid place-items-center h-8 w-8 rounded-full bg-secondary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              {FIELDS.map((f) => {
                const val = tuning[f.key] as number;
                const isDefault = val === (DEFAULT_TUNING[f.key] as number);
                return (
                  <div key={f.key}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{t(f.labelZh, f.labelEn)}</span>
                      <span className={`tabular-nums font-mono ${isDefault ? "text-muted-foreground" : "text-primary-glow"}`}>
                        {f.step < 1 ? val.toFixed(2) : Math.round(val)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      value={val}
                      onChange={(e) => onChange(f.key, Number(e.target.value) as never)}
                      className="w-full mt-1 accent-primary"
                    />
                    <p className="text-[10px] text-muted-foreground mt-0.5">{t(f.hintZh, f.hintEn)}</p>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 p-3 rounded-xl bg-primary/10 border border-primary/20 text-[11px] text-muted-foreground leading-relaxed">
              💡 {t(
                "試試在卡片上拖拽，所有變化都會即時反映。設定保存於本機，不影響其他裝置。",
                "Drag a card to feel changes immediately. Settings are saved locally on this device.",
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
