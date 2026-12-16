import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "@/lib/store";
import { compressImageToDataUrl } from "@/lib/imageUpload";
import { uploadMediaToStorage, upsertCloudProfile } from "@/lib/backend";
import { PhoneShell } from "@/components/PhoneShell";
import { PurccLogo } from "@/components/PurccLogo";
import { ALL_MBTI, ALL_TAGS, CITIES, PEOPLE, PRESET_AVATARS } from "@/lib/mock";
import { ArrowRight, Check, Lock, Plus, Sparkles } from "lucide-react";
import { toast } from "sonner";

export default function Onboarding() {
  const nav = useNavigate();
  const {
    authMode,
    cloudUserId,
    nickname,
    setNickname,
    mbti,
    setMbti,
    city,
    setCity,
    tags,
    setTags,
    avatarDataUrl,
    setAvatarDataUrl,
    photoUrls,
    addPhotoUrl,
    setPhotos,
    setStage,
  } = useApp();
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const finish = async () => {
    setStage("app");
    if (authMode === "supabase" && cloudUserId) {
      await upsertCloudProfile(cloudUserId, {
        nickname: nickname.trim() || "PurCCer",
        mbti,
        city,
        tags,
        photo_urls: photoUrls,
        avatar_url: avatarDataUrl ?? photoUrls[0] ?? null,
      });
    }
    nav("/discover");
  };

  const next = () => {
    if (step === 1 && nickname.trim().length < 1) {
      setError("請輸入暱稱");
      return;
    }
    if (step === 2 && (tags.length < 3 || tags.length > 8)) {
      setError("請選 3 ~ 8 個標籤");
      return;
    }
    setError("");
    if (step === 3) {
      finish();
      return;
    }
    setStep(step + 1);
  };

  const toggleTag = (t: string) => {
    setTags(tags.includes(t) ? tags.filter((x) => x !== t) : tags.length < 8 ? [...tags, t] : tags);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      let url: string | null = null;
      if (authMode === "supabase" && cloudUserId) {
        const ext = file.name.split(".").pop() || "jpg";
        url = await uploadMediaToStorage("photos", cloudUserId, file, ext);
      }
      if (!url) {
        url = await compressImageToDataUrl(file, 480, 0.78);
      }
      if (!avatarDataUrl) setAvatarDataUrl(url);
      addPhotoUrl(url);
      setPhotos(Math.min(4, photoUrls.length + 1));
    } catch {
      toast.error("圖片讀取失敗，請換一張試試");
    }
  };

  const applyPresetAvatar = (url: string) => {
    setAvatarDataUrl(url);
    if (!photoUrls.includes(url)) {
      addPhotoUrl(url);
      setPhotos(Math.min(4, photoUrls.length + 1));
    }
    toast.success("已套用精選生活風格頭像 ✨");
  };

  const matchedCount = Math.max(
    4,
    PEOPLE.filter((p) => p.tags.some((t) => tags.includes(t))).length,
  );
  const progress = step === 0 ? 0 : (step / 3) * 100;

  return (
    <PhoneShell>
      <div className="h-full flex flex-col p-6">
        {step > 0 && (
          <div className="mb-5 animate-slide-down">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
              <span>步驟 {step} / 3</span>
              <button onClick={finish} className="story-link text-primary-glow">
                略過設定
              </button>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-gradient-primary transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto no-scrollbar" key={step}>
          {step === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center animate-pop-in space-y-5">
              <div className="p-1.5 rounded-[26px] bg-white/5 border border-white/15 shadow-glow animate-float-up">
                <PurccLogo size={72} />
              </div>
              <div>
                <h2 className="text-3xl font-black text-gradient">歡迎來到 PurCC</h2>
                <p className="mt-2.5 text-sm text-muted-foreground leading-relaxed">
                  讓每一場相遇都從真誠共鳴開始
                </p>
              </div>
              <div className="w-full space-y-2 text-left pt-2">
                {[
                  { icon: Sparkles, title: "AI 雙向同頻演算", desc: "結合 Vibe 分數與 Bayesian 互動學習精準排序" },
                  { icon: Check, title: "5 句盲聊破冰解鎖", desc: "先靠靈魂話題對話 5 句，再揭曉彼此真實模樣" },
                  { icon: Lock, title: "私密語音與照片膠囊", desc: "雙向對話達標才可解鎖，單方面洗頻無效" },
                ].map(({ icon: Icon, title, desc }) => (
                  <div key={title} className="rounded-2xl glass border border-white/10 p-3 flex items-center gap-3">
                    <span className="h-9 w-9 rounded-xl bg-primary/15 text-primary-glow grid place-items-center shrink-0">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold">{title}</p>
                      <p className="text-[11px] text-muted-foreground truncate">{desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="animate-slide-right space-y-5 pt-2">
              <div>
                <h2 className="text-2xl font-bold">怎麼稱呼你？</h2>
                <p className="text-sm text-muted-foreground mt-1">這會出現在你的個人檔案與聊天室</p>
              </div>
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="輸入你的暱稱"
                className="w-full bg-input border border-border rounded-2xl px-5 py-3.5 text-base outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/30 transition"
                maxLength={20}
              />

              <div>
                <p className="text-xs text-muted-foreground mb-2">目前城市</p>
                <div className="flex flex-wrap gap-1.5">
                  {CITIES.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCity(c)}
                      className={`press px-3 py-1.5 rounded-full text-xs border transition ${
                        city === c
                          ? "bg-gradient-primary text-primary-foreground border-transparent font-medium"
                          : "border-border text-muted-foreground hover:border-primary/40"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs text-muted-foreground mb-2">你的 MBTI</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {ALL_MBTI.slice(0, 8).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setMbti(type)}
                      className={`press py-1.5 rounded-xl text-xs font-mono border transition ${
                        mbti === type
                          ? "bg-primary/25 border-primary text-primary-glow font-bold"
                          : "border-border text-muted-foreground hover:border-primary/40"
                      }`}
                    >
                      {type}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="animate-slide-right space-y-4 pt-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-2xl font-bold">你喜歡什麼？</h2>
                  <p className="text-sm text-muted-foreground mt-1">選 3–8 個 · 已選 {tags.length}</p>
                </div>
                {tags.length > 0 && (
                  <span className="shrink-0 text-[11px] px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-primary-glow font-medium">
                    已找到 {matchedCount} 位同頻對象 ✨
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_TAGS.map((t, i) => {
                  const on = tags.includes(t);
                  return (
                    <button
                      key={t}
                      onClick={() => toggleTag(t)}
                      style={{ animationDelay: `${i * 25}ms` }}
                      className={`animate-tag-bounce press rounded-full px-4 py-2 text-sm border transition-all ${
                        on
                          ? "bg-gradient-primary text-primary-foreground border-transparent shadow-glow scale-105"
                          : "border-border text-foreground/80 hover:border-primary/50"
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="animate-slide-right space-y-4 pt-2">
              <div>
                <h2 className="text-2xl font-bold">展現你的生活風格</h2>
                <p className="text-sm text-muted-foreground mt-1">上傳最多 4 張照片，或直接套用精選頭像</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUpload}
                className="hidden"
              />
              <div className="grid grid-cols-2 gap-3">
                {Array.from({ length: 4 }).map((_, i) => {
                  const preview = photoUrls[i];
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`aspect-[3/4] rounded-2xl border-2 border-dashed overflow-hidden grid place-items-center transition-all hover-lift ${
                        preview ? "border-primary/60" : "border-border hover:border-primary/40 bg-white/[0.02]"
                      }`}
                    >
                      {preview ? (
                        <img src={preview} alt={`upload-${i + 1}`} className="w-full h-full object-cover" />
                      ) : (
                        <div className="text-center space-y-1">
                          <Plus className="h-6 w-6 text-muted-foreground mx-auto" />
                          <span className="text-[11px] text-muted-foreground block">新增照片</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl glass border border-white/10 p-3 space-y-2">
                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-primary-glow" /> 快速套用精選生活風格頭像
                </p>
                <div className="flex gap-2 overflow-x-auto no-scrollbar">
                  {PRESET_AVATARS.map((url, idx) => {
                    const selected = avatarDataUrl === url;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => applyPresetAvatar(url)}
                        className={`press relative h-12 w-12 rounded-xl overflow-hidden shrink-0 border-2 transition ${
                          selected ? "border-primary shadow-glow scale-105" : "border-white/10 opacity-80 hover:opacity-100"
                        }`}
                      >
                        <img src={url} alt={`preset-${idx + 1}`} className="w-full h-full object-cover" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {error && <p className="mt-3 text-sm text-rose animate-pop-in">{error}</p>}
        </div>

        <button
          onClick={next}
          className="ripple press mt-4 w-full rounded-2xl bg-gradient-primary text-primary-foreground font-bold py-4 flex items-center justify-center gap-2 shadow-glow hover-lift"
        >
          {step === 0 ? "加入 PurCC" : step === 3 ? "開始探索" : "下一步"} <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </PhoneShell>
  );
}
