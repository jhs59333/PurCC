import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { TabBar } from "@/components/TabBar";
import { AppHeader } from "@/components/AppHeader";
import { ME, ALL_MBTI, ALL_TAGS, CITIES, PRESET_AVATARS } from "@/lib/mock";
import { mergePeople, useApp } from "@/lib/store";
import { compressImageToDataUrl } from "@/lib/imageUpload";
import { getAddress } from "ethers";
import { getChainId, getProvider, hasWallet } from "@/lib/contract";
import { buildSiweMessage } from "@/lib/siwe";
import {
  isCloudConfigured,
  requestLivenessChallenge,
  requestSiweNonce,
  signOutCloud,
  submitLivenessVerification,
  toggleCloudBlock,
  uploadMediaToStorage,
  uploadPrivateLivenessSelfie,
  upsertCloudProfile,
  verifySiweAndAuth,
  type LivenessChallenge,
} from "@/lib/backend";
import { WarmthRing } from "@/components/WarmthRing";
import {
  BadgeCheck,
  Camera,
  Check,
  Cloud,
  Crown,
  Edit3,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanFace,
  Settings,
  ShieldBan,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { AIIntroSheet } from "@/components/AIIntroSheet";
import { useT, useTx } from "@/lib/i18n";
import { toast } from "sonner";

const GESTURES = [
  { emoji: "✌️", zh: "比出 V 手勢", en: "Show a Peace sign ✌️" },
  { emoji: "🫶", zh: "比愛心手勢", en: "Make a heart hand sign 🫶" },
  { emoji: "👍", zh: "比出讚手勢", en: "Give a thumbs-up 👍" },
];

function randomSecurityCode(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

function shortWalletAddress(addr: string): string {
  return addr.length > 14 ? `${addr.slice(0, 6)}···${addr.slice(-4)}` : addr;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(",");
    if (parts.length < 2) return null;
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch?.[1] || "image/jpeg";
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export default function Profile() {
  const nav = useNavigate();
  const t = useT();
  const tx = useTx();
  const {
    authMode,
    cloudUserId,
    cloudEmail,
    cloudPeople,
    wallet,
    nickname,
    mbti,
    city,
    tags: myTags,
    bio,
    avatarDataUrl,
    photoUrls,
    matches,
    blocked,
    privacy,
    plan,
    verified,
    verifiedAt,
    trust,
    setNickname,
    setMbti,
    setCity,
    setTags,
    setBio,
    setAvatarDataUrl,
    addPhotoUrl,
    removePhotoUrl,
    setVerified,
    setWallet,
    pushNotification,
    toggleBlock,
    updatePrivacy,
    resetDemoData,
    setCloudSession,
    setStage,
  } = useApp();

  const allPeople = mergePeople(cloudPeople);
  const tags = myTags.length ? myTags : ME.tags;
  const effectiveMbti = mbti?.trim().toUpperCase() || ME.mbti;
  const effectiveCity = city?.trim() || ME.city;
  const mbtiOptions = ALL_MBTI.includes(effectiveMbti) ? ALL_MBTI : [effectiveMbti, ...ALL_MBTI];
  const cityOptions = CITIES.includes(effectiveCity) ? CITIES : [effectiveCity, ...CITIES];
  const [editing, setEditing] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [verifyStep, setVerifyStep] = useState<"ready" | "checking" | "done">("ready");
  const [verifyPreview, setVerifyPreview] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [serverChallenge, setServerChallenge] = useState<LivenessChallenge | null>(null);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [bindingWallet, setBindingWallet] = useState(false);
  const [gestureIdx, setGestureIdx] = useState(() => Math.floor(Math.random() * GESTURES.length));
  const [localChallengeCode, setLocalChallengeCode] = useState(randomSecurityCode);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const verifyInputRef = useRef<HTMLInputElement>(null);

  const syncProfilePatch = (patch: Parameters<typeof upsertCloudProfile>[1]) => {
    if (authMode === "supabase" && cloudUserId) {
      upsertCloudProfile(cloudUserId, patch).catch(() => {});
    }
  };

  const removeTag = (tag: string) => {
    const next = tags.filter((x) => x !== tag);
    setTags(next);
    syncProfilePatch({ tags: next });
  };

  const addTag = (tag: string) => {
    if (!tags.includes(tag)) {
      const next = [...tags, tag];
      setTags(next);
      syncProfilePatch({ tags: next });
    }
  };

  const handleToggleEdit = () => {
    if (editing) {
      syncProfilePatch({
        nickname: nickname.trim() || "PurCCer",
        bio,
        tags,
        mbti: effectiveMbti,
        city: effectiveCity,
      });
    }
    setEditing(!editing);
  };

  const logout = async () => {
    if (authMode === "supabase") {
      try {
        await signOutCloud();
      } catch {
        // ignore
      }
      setCloudSession(null);
    }
    setStage("wallet");
    nav("/");
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
        url = await compressImageToDataUrl(file, 320, 0.8);
      }
      setAvatarDataUrl(url);
      syncProfilePatch({ avatar_url: url });
      toast.success(t("頭像已更新", "Avatar updated"));
    } catch {
      toast.error(t("圖片讀取失敗，請換一張試試", "Could not read image"));
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
      addPhotoUrl(url);
      syncProfilePatch({ photo_urls: [...photoUrls, url].slice(0, 6) });
      toast.success(t("照片已上傳", "Photo uploaded"));
    } catch {
      toast.error(t("圖片讀取失敗，請換一張試試", "Could not read image"));
    }
  };

  const handleDeletePhoto = (idx: number) => {
    const next = photoUrls.filter((_, i) => i !== idx);
    removePhotoUrl(idx);
    syncProfilePatch({ photo_urls: next });
  };

  const runVerification = () => {
    setVerifyError(null);
    setVerifyStep("checking");
    window.setTimeout(() => {
      setVerified(true);
      setVerifyStep("done");
      pushNotification({
        type: "topic",
        text: "🛡️ 你已通過真人手勢驗證，信任分數 +7！",
        targetPath: "/profile",
      });
      toast.success(t("🎉 真人驗證通過！信任分數 +7", "🎉 Verified! Trust score +7"));
    }, 1250);
  };

  const loadLivenessChallenge = async (): Promise<LivenessChallenge | null> => {
    if (authMode !== "supabase" || !isCloudConfigured()) return null;
    setChallengeLoading(true);
    setVerifyError(null);
    try {
      const challenge = await requestLivenessChallenge();
      setServerChallenge(challenge);
      return challenge;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : t("無法取得活體手勢挑戰", "Could not load liveness challenge");
      setVerifyError(msg);
      return null;
    } finally {
      setChallengeLoading(false);
    }
  };

  const bindWalletWithSiwe = async () => {
    if (authMode !== "supabase" || !isCloudConfigured()) {
      setBindingWallet(true);
      window.setTimeout(() => {
        const nextAddr = wallet?.address === "0x71C9···4E2A" ? "0x94F2···8B1C" : "0x71C9···4E2A";
        setWallet({ name: "MetaMask", address: nextAddr });
        setBindingWallet(false);
        toast.success(t(`已連接 Web3 錢包 ${nextAddr}`, `Connected wallet ${nextAddr}`));
      }, 360);
      return;
    }
    if (!hasWallet()) {
      toast.error(t("未偵測到瀏覽器錢包擴充（例如 MetaMask）", "No browser wallet detected"));
      return;
    }
    setBindingWallet(true);
    try {
      const provider = await getProvider();
      const accounts = (await provider.send("eth_requestAccounts", [])) as string[];
      if (!accounts?.[0]) throw new Error("未取得錢包地址");
      const checksumAddr = getAddress(accounts[0]);
      const chainId = await getChainId().catch(() => 1);
      const nonceRes = await requestSiweNonce({ address: checksumAddr, purpose: "bind" });
      const msg = buildSiweMessage({
        domain: window.location.host || "purcc.app",
        address: checksumAddr,
        statement: "Bind this Ethereum wallet to your PurCC cloud account.",
        uri: window.location.origin,
        version: "1",
        chainId,
        nonce: nonceRes.nonce,
        issuedAt: nonceRes.issuedAt,
        expirationTime: nonceRes.expiresAt,
      });
      const signer = await provider.getSigner();
      const sig = await signer.signMessage(msg);
      const res = await verifySiweAndAuth({ message: msg, signature: sig });
      setWallet({ name: "SIWE Wallet", address: res.walletAddress });
      toast.success(t(`已綁定錢包 ${shortWalletAddress(res.walletAddress)}`, `Bound ${shortWalletAddress(res.walletAddress)}`));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t("錢包綁定失敗", "Wallet bind failed"));
    } finally {
      setBindingWallet(false);
    }
  };

  const handleVerifySelfie = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const cloudVerifyActive = authMode === "supabase" && isCloudConfigured();
    let compressedUrl: string | null = null;
    try {
      compressedUrl = await compressImageToDataUrl(file, 640, 0.84);
      setVerifyPreview(compressedUrl);
    } catch {
      if (!cloudVerifyActive) {
        toast.error(t("照片讀取失敗，請改用快速驗證", "Could not read photo, try quick demo verify"));
        return;
      }
    }

    if (!cloudVerifyActive) {
      runVerification();
      return;
    }

    setVerifyError(null);
    setVerifyStep("checking");
    try {
      const challenge = serverChallenge ?? (await loadLivenessChallenge());
      if (!challenge) {
        throw new Error(t("尚未取得活體手勢挑戰，請稍後重試", "Challenge not ready"));
      }
      const uploadBlob = (compressedUrl ? dataUrlToBlob(compressedUrl) : null) ?? file;
      await uploadPrivateLivenessSelfie(challenge.uploadPath, uploadBlob);
      const res = await submitLivenessVerification(challenge.challengeId, challenge.uploadPath);

      setVerified(true, {
        verifiedAt: Date.parse(res.verifiedAt) || Date.now(),
        trust: res.trust,
      });
      setVerifyStep("done");
      pushNotification({
        type: "topic",
        text: `🛡️ 已通過伺服器 AI 活體手勢認證（原始自拍照已立即銷毀），信任分數提升至 ${res.trust}！`,
        targetPath: "/profile",
      });
      toast.success(
        t(
          `🎉 伺服器認證通過！原始自拍已即時銷毀 · 信任分數 ${res.trust}`,
          `🎉 Server verified! Original selfie destroyed · Trust ${res.trust}`,
        ),
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : t("手勢認證失敗，請依指定手勢重試", "Liveness verification failed");
      setVerifyError(msg);
      setVerifyStep("ready");
      toast.error(msg);
    }
  };

  const activeMatchCount = matches.filter((m) => !blocked.includes(m.personId)).length;
  const trustScore = trust ?? (verified ? Math.min(99, ME.trust + 7) : ME.trust);
  const cloudVerifyMode = authMode === "supabase" && isCloudConfigured();
  const gesture = GESTURES[gestureIdx];
  const completionItems = [
    Boolean((nickname || "").trim()),
    Boolean((bio || "").trim()),
    tags.length >= 3,
    Boolean(avatarDataUrl),
    photoUrls.length > 0,
    Boolean(verified),
  ];
  const profileCompletionPct = Math.round(
    (completionItems.filter(Boolean).length / completionItems.length) * 100,
  );

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col">
        <AppHeader title={t("我的", "Me")} />
        <div className="flex-1 overflow-y-auto px-5 pb-[88px] space-y-4">
          {/* 雲端 / 隱私連線狀態列 */}
          <div className="rounded-2xl glass border border-border px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
            {authMode === "supabase" ? (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <Cloud className="h-4 w-4 text-success shrink-0" />
                  <span className="truncate">
                    {t("雲端即時同步中", "Cloud synced")} ·{" "}
                    <span className="text-muted-foreground">{cloudEmail}</span>
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="h-4 w-4 text-primary-glow shrink-0" />
                  <span className="text-foreground/90 truncate">
                    {t("本機隱私空間已啟用", "Private Space Active")}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => nav("/login")}
                  className="press shrink-0 px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-[11px] font-medium text-primary-glow"
                >
                  {t("登入雲端同步", "Cloud Sync")}
                </button>
              </>
            )}
          </div>

          {/* 個人資訊 */}
          <div className="relative rounded-3xl bg-gradient-to-br from-primary/30 via-accent/20 to-rose/20 p-5 animate-slide-up">
            <button
              onClick={handleToggleEdit}
              className="absolute top-3 right-3 press text-xs px-3 py-1 rounded-full bg-white/15 backdrop-blur flex items-center gap-1"
            >
              {editing ? (
                <>
                  <X className="h-3 w-3" /> {t("完成", "Done")}
                </>
              ) : (
                <>
                  <Edit3 className="h-3 w-3" /> {t("編輯", "Edit")}
                </>
              )}
            </button>
            <div className="flex items-center gap-4">
              <div className="relative h-20 w-20 rounded-full bg-gradient-warm grid place-items-center text-4xl overflow-visible shrink-0">
                {avatarDataUrl ? (
                  <img
                    src={avatarDataUrl}
                    alt={nickname || tx(ME.name)}
                    className="h-20 w-20 rounded-full object-cover border-2 border-white/20"
                  />
                ) : (
                  <span className="text-2xl font-black text-white">
                    {(nickname || tx(ME.name)).slice(0, 1)}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={t("更換頭像", "Change avatar")}
                  onClick={() => avatarInputRef.current?.click()}
                  className="press absolute bottom-0 right-0 h-7 w-7 rounded-full bg-primary grid place-items-center shadow-soft"
                >
                  <Camera className="h-3.5 w-3.5 text-white" />
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xl font-bold truncate flex items-center gap-1.5">
                  <span className="truncate">{nickname || tx(ME.name)}</span>
                  {verified && <BadgeCheck className="h-5 w-5 text-sky-400 shrink-0" />}
                  <span className="text-base text-muted-foreground">· {ME.age}</span>
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {effectiveMbti}
                  {privacy.showCity ? ` · ${tx(effectiveCity)}` : ""} · {t("信任", "Trust")} {trustScore}
                </p>
              </div>
              <WarmthRing value={ME.warmth} size={56} stroke={5} />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px]">
              {[
                [t("配對", "Matches"), activeMatchCount],
                [t("回覆率", "Reply rate"), `${ME.replyRate}%`],
                [t("評分", "Rating"), ME.rating],
              ].map(([k, v]) => (
                <div key={k as string} className="rounded-xl bg-white/15 backdrop-blur py-2">
                  <p className="text-base font-bold">{v}</p>
                  <p className="text-white/70">{k}</p>
                </div>
              ))}
            </div>
          </div>

          {/* 檔案完整度 + 快速頭像選擇 */}
          <div className="rounded-2xl glass border border-border p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-primary-glow" />
                {t(`檔案完整度 ${profileCompletionPct}%`, `Profile strength ${profileCompletionPct}%`)}
              </span>
              <button
                type="button"
                onClick={() => setShowAvatarPicker((v) => !v)}
                className="press text-[11px] text-primary-glow hover:underline"
              >
                {showAvatarPicker ? t("收起頭像庫", "Hide presets") : t("快速挑選頭像", "Preset avatars")}
              </button>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-gradient-primary transition-all duration-500"
                style={{ width: `${profileCompletionPct}%` }}
              />
            </div>
            {showAvatarPicker && (
              <div className="flex gap-2 overflow-x-auto no-scrollbar pt-1 animate-slide-down">
                {PRESET_AVATARS.map((url, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setAvatarDataUrl(url);
                      syncProfilePatch({ avatar_url: url });
                      toast.success(t("頭像已更新 ✨", "Avatar updated ✨"));
                    }}
                    className={`press h-12 w-12 rounded-xl overflow-hidden shrink-0 border-2 transition ${
                      avatarDataUrl === url ? "border-primary shadow-glow scale-105" : "border-white/10"
                    }`}
                  >
                    <img src={url} alt={`avatar-preset-${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 真人驗證卡片 */}
          <button
            type="button"
            onClick={() => {
              setVerifyError(null);
              setVerifyStep(verified ? "done" : "ready");
              setLocalChallengeCode(randomSecurityCode());
              setShowVerify(true);
              if (!verified && cloudVerifyMode) {
                void loadLivenessChallenge();
              }
            }}
            className={`press w-full rounded-2xl p-3.5 flex items-center gap-3 text-left border transition ${
              verified
                ? "glass border-sky-400/40"
                : "glass-strong border-primary/40 hover:border-primary"
            }`}
          >
            <div
              className={`h-10 w-10 rounded-xl grid place-items-center shrink-0 ${
                verified ? "bg-sky-400/20 text-sky-400" : "bg-primary/20 text-primary-glow"
              }`}
            >
              {verified ? <BadgeCheck className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold">
                {verified ? t("✓ 已通過真人驗證", "✓ Identity Verified") : t("真人手勢驗證", "Get Verified")}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {verified && verifiedAt
                  ? `${t("驗證於", "Verified on")} ${new Date(verifiedAt).toLocaleDateString()}`
                  : t("完成真人驗證 · 信任分 +7 並解鎖徽章", "Verify your selfie gesture · Trust +7 & badge")}
              </p>
            </div>
            <span className="text-xs text-primary-glow">→</span>
          </button>

          {/* 自介 + 標籤 */}
          <div className="rounded-2xl glass border border-border p-4 space-y-3">
            {editing && (
              <div>
                <label className="text-xs text-muted-foreground block mb-1">
                  {t("暱稱", "Nickname")}
                </label>
                <input
                  type="text"
                  aria-label={t("暱稱", "Nickname")}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t("輸入你的暱稱", "Enter your nickname")}
                  maxLength={20}
                  className="w-full bg-input rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>
            )}
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs text-muted-foreground">{t("自我介紹", "About me")}</p>
                <button
                  onClick={() => setShowAI(true)}
                  className="press text-[11px] px-2.5 py-1 rounded-full bg-primary/20 text-primary-glow border border-primary/30 flex items-center gap-1"
                >
                  <Sparkles className="h-3 w-3" /> {t("AI 幫我寫", "Write with AI")}
                </button>
              </div>
              {editing ? (
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full bg-input rounded-xl p-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  rows={3}
                />
              ) : (
                <p className="text-sm whitespace-pre-wrap">{tx(bio)}</p>
              )}
            </div>
            {editing && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs text-muted-foreground block mb-1">MBTI</label>
                  <select
                    aria-label="MBTI"
                    value={effectiveMbti}
                    onChange={(e) => {
                      setMbti(e.target.value);
                      syncProfilePatch({ mbti: e.target.value });
                    }}
                    className="w-full bg-input rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    {mbtiOptions.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground block mb-1">
                    {t("所在城市", "City")}
                  </label>
                  <select
                    aria-label={t("所在城市", "City")}
                    value={effectiveCity}
                    onChange={(e) => {
                      setCity(e.target.value);
                      syncProfilePatch({ city: e.target.value });
                    }}
                    className="w-full bg-input rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    {cityOptions.map((c) => (
                      <option key={c} value={c}>
                        {tx(c)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div>
              <p className="text-xs text-muted-foreground mb-2">{t("喜好", "Interests")}</p>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs px-3 py-1 rounded-full bg-primary/15 text-primary-glow border border-primary/30 flex items-center gap-1"
                  >
                    {tx(tag)}
                    {editing && (
                      <button onClick={() => removeTag(tag)}>
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))}
                {editing && (
                  <button
                    onClick={() => setShowAdd(!showAdd)}
                    className="press text-xs px-3 py-1 rounded-full border border-dashed border-primary/50 text-primary flex items-center gap-1"
                  >
                    <Plus className="h-3 w-3" /> {t("新增", "Add")}
                  </button>
                )}
              </div>
              {showAdd && editing && (
                <div className="mt-3 flex flex-wrap gap-1.5 animate-slide-down">
                  {ALL_TAGS.filter((tag) => !tags.includes(tag)).map((tag) => (
                    <button
                      key={tag}
                      onClick={() => addTag(tag)}
                      className="press text-xs px-2 py-1 rounded-full border border-border hover:border-primary"
                    >
                      {tx(tag)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 照片 */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs text-muted-foreground">{t("照片", "Photos")}</p>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="press text-[11px] text-primary flex items-center gap-1"
              >
                <Plus className="h-3 w-3" /> {t("上傳照片", "Upload photo")}
              </button>
            </div>
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 6 }).map((_, i) => {
                const uploaded = photoUrls[i];
                return uploaded ? (
                  <div key={i} className="relative aspect-square rounded-xl overflow-hidden group">
                    <img src={uploaded} alt={`photo-${i + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      aria-label={t("刪除照片", "Delete photo")}
                      onClick={() => handleDeletePhoto(i)}
                      className="press absolute top-1 right-1 h-6 w-6 rounded-full bg-black/60 text-white grid place-items-center"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    key={i}
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="aspect-square rounded-2xl glass border border-dashed border-white/15 hover:border-primary/50 flex flex-col items-center justify-center gap-1 text-muted-foreground press hover-lift"
                  >
                    <Camera className="h-4 w-4 text-primary-glow/80" />
                    <span className="text-[10px]">{t("新增照片", "Add photo")}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 會員卡片 */}
          <Link
            to="/membership"
            className="press block rounded-3xl p-5 bg-gradient-to-r from-amber-400/30 via-primary/30 to-accent/30 border border-amber-300/40 animate-slide-up"
          >
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-gradient-warm grid place-items-center">
                <Crown className="h-6 w-6 text-white" />
              </div>
              <div className="flex-1">
                <p className="font-bold">
                  {plan} ·{" "}
                  {plan === "Free"
                    ? t("升級解鎖更多", "Upgrade to unlock more")
                    : t("會員權益生效中", "Membership active")}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t("無限滑動 · Boost · 看誰喜歡你", "Unlimited swipes · Boost · See who likes you")}
                </p>
              </div>
              <span className="text-primary-glow">→</span>
            </div>
          </Link>

          {/* 錢包 */}
          <div className="rounded-2xl glass border border-border p-4 flex items-center gap-3">
            <Wallet className="h-5 w-5 text-primary" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium flex items-center gap-2">
                {wallet?.name ?? ME.wallet.name}
                <span className="h-2 w-2 rounded-full bg-success animate-pulse-dot" />
              </p>
              <p className="text-[11px] text-muted-foreground font-mono truncate">
                {shortWalletAddress(wallet?.address ?? ME.wallet.address)}
              </p>
            </div>
            <button
              type="button"
              disabled={bindingWallet}
              onClick={bindWalletWithSiwe}
              className="press shrink-0 px-2.5 py-1.5 rounded-xl bg-primary/15 border border-primary/30 text-[11px] font-semibold text-primary-glow disabled:opacity-50"
            >
              {bindingWallet
                ? t("簽名中…", "Signing…")
                : wallet?.address
                  ? t("換綁錢包", "Switch")
                  : t("連接錢包", "Connect")}
            </button>
          </div>

          {/* 設定 */}
          <div className="rounded-2xl glass border border-border divide-y divide-border">
            <button
              onClick={() => setShowSettings(true)}
              className="press w-full p-4 flex items-center gap-3 text-sm"
            >
              <Settings className="h-4 w-4 text-muted-foreground" /> {t("設定與隱私", "Settings & privacy")}
            </button>
            <button onClick={logout} className="press w-full p-4 flex items-center gap-3 text-sm text-rose">
              <LogOut className="h-4 w-4" />{" "}
              {authMode === "supabase"
                ? t("登出雲端帳號", "Sign out")
                : t("斷開錢包 / 登出", "Disconnect wallet / Log out")}
            </button>
          </div>
        </div>
        <TabBar />
        <AIIntroSheet
          open={showAI}
          onClose={() => setShowAI(false)}
          nickname={nickname || ME.name}
          tags={tags}
          onApply={(nextBio) => {
            setBio(nextBio);
            syncProfilePatch({ bio: nextBio });
          }}
        />

        {/* 真人驗證 Modal */}
        {showVerify && (
          <div
            className="absolute inset-0 z-50 bg-background/75 backdrop-blur-sm flex items-end"
            onClick={() => setShowVerify(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-card border-t border-border p-5 space-y-4 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-sky-400" /> {t("真人手勢驗證", "Selfie Gesture Verification")}
                </p>
                <button onClick={() => setShowVerify(false)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>

              {verifyStep === "done" ? (
                <div className="text-center py-6 space-y-3 animate-pop-in">
                  <BadgeCheck className="h-14 w-14 text-sky-400 mx-auto" />
                  <h3 className="text-lg font-bold">{t("你已取得真人認證徽章！", "You are verified!")}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t("其他使用者將在你的個人卡片看到藍色認證標記，配對信任度大幅提升。", "Your blue verification badge is now visible across PurCC.")}
                  </p>
                  <button
                    onClick={() => setShowVerify(false)}
                    className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-sm font-bold"
                  >
                    {t("完成", "Done")}
                  </button>
                </div>
              ) : verifyStep === "checking" ? (
                <div className="py-6 space-y-4">
                  <div className="relative mx-auto h-28 w-28 rounded-3xl overflow-hidden border-2 border-primary/60 shadow-glow bg-black/40 grid place-items-center">
                    {verifyPreview || avatarDataUrl ? (
                      <img
                        src={verifyPreview ?? avatarDataUrl!}
                        alt="scanning"
                        className="w-full h-full object-cover opacity-80"
                      />
                    ) : (
                      <ScanFace className="h-12 w-12 text-primary-glow/85" />
                    )}
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_12px_#38bdf8] scan-line"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {[
                      t("活體五官與光影偵測", "Facial liveness check"),
                      t("手勢動作精準比對", "Gesture match verification"),
                      t("驗證後即時銷毀原始影像", "Immediate photo disposal"),
                    ].map((stepLabel) => (
                      <div key={stepLabel} className="flex items-center justify-center gap-1.5 text-muted-foreground">
                        <Check className="h-3.5 w-3.5 text-success" />
                        <span>{stepLabel}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div className="rounded-2xl glass border border-primary/30 p-4 text-center space-y-2">
                    <div className="text-5xl">
                      {cloudVerifyMode ? serverChallenge?.emoji ?? "🛡️" : gesture.emoji}
                    </div>
                    <p className="font-bold text-sm">
                      {cloudVerifyMode
                        ? challengeLoading
                          ? t("正在向伺服器領取隨機手勢挑戰…", "Fetching liveness challenge…")
                          : serverChallenge
                            ? t(serverChallenge.labelZh, serverChallenge.labelEn)
                            : t("請點擊下方重新領取手勢", "Tap below to load challenge")
                        : t(gesture.zh, gesture.en)}
                    </p>
                    <div className="flex items-center justify-center gap-2">
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-primary/15 text-primary-glow border border-primary/30">
                        {t("挑戰碼", "Code")} #
                        {cloudVerifyMode ? serverChallenge?.challengeCode ?? "----" : localChallengeCode}
                      </span>
                      <button
                        type="button"
                        disabled={cloudVerifyMode && challengeLoading}
                        onClick={() => {
                          if (cloudVerifyMode) {
                            void loadLivenessChallenge();
                          } else {
                            setGestureIdx((cur) => (cur + 1) % GESTURES.length);
                            setLocalChallengeCode(randomSecurityCode());
                          }
                        }}
                        className="press text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-1"
                      >
                        <RefreshCw className={`h-3 w-3 ${cloudVerifyMode && challengeLoading ? "animate-spin" : ""}`} />
                        {t("換一個手勢", "New gesture")}
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {cloudVerifyMode
                        ? t(
                            "🔒 私密自拍僅上傳至私有儲存空間供伺服器端 AI 比對，驗證後立即自動銷毀，絕不公開",
                            "🔒 Private selfie is verified by server AI and immediately destroyed afterward",
                          )
                        : t(
                            "請上傳一張比出指定手勢的自拍（僅用於即時比對，不會公開顯示）",
                            "Upload a quick selfie matching the gesture above (never shown publicly)",
                          )}
                    </p>
                    {verifyPreview && (
                      <img src={verifyPreview} alt="selfie" className="mx-auto h-24 w-24 rounded-2xl object-cover mt-2" />
                    )}
                  </div>
                  {verifyError && (
                    <div
                      role="alert"
                      className="rounded-2xl bg-rose/10 border border-rose/30 px-3 py-2 text-xs text-rose"
                    >
                      {verifyError}
                    </div>
                  )}
                  <input
                    ref={verifyInputRef}
                    type="file"
                    accept="image/*"
                    capture="user"
                    onChange={handleVerifySelfie}
                    className="hidden"
                  />
                  <button
                    disabled={cloudVerifyMode && challengeLoading}
                    onClick={() => verifyInputRef.current?.click()}
                    className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-sm font-bold shadow-glow flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />{" "}
                    {cloudVerifyMode
                      ? t("上傳私密自拍並由伺服器 AI 驗證", "Upload Private Selfie for Server AI Verify")
                      : t("上傳自拍進行驗證", "Upload Selfie to Verify")}
                  </button>
                  {!cloudVerifyMode && (
                    <button
                      onClick={runVerification}
                      className="press w-full py-2.5 rounded-2xl border border-border text-xs text-muted-foreground hover:text-foreground"
                    >
                      {t("開啟即時活體快速掃描", "Quick Liveness Scan")}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* 設定與隱私抽屜 */}
        {showSettings && (
          <div
            className="absolute inset-0 z-50 bg-background/70 backdrop-blur-sm flex items-end"
            onClick={() => setShowSettings(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[85%] overflow-y-auto rounded-t-3xl bg-card border-t border-border p-5 space-y-5 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-2">
                  <Settings className="h-4 w-4 text-primary" /> {t("設定與隱私", "Settings & privacy")}
                </p>
                <button onClick={() => setShowSettings(false)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-2.5">
                {[
                  { key: "showCity" as const, label: t("顯示目前城市", "Show my city") },
                  { key: "showOnline" as const, label: t("顯示在線狀態", "Show online status") },
                  { key: "incognito" as const, label: t("隱身探索模式", "Incognito discovery") },
                ].map(({ key, label }) => {
                  const enabled = privacy[key];
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between rounded-2xl glass border border-border px-4 py-3"
                    >
                      <span className="text-sm">{label}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = { ...privacy, [key]: !enabled };
                          updatePrivacy({ [key]: !enabled });
                          syncProfilePatch({ privacy: next });
                        }}
                        className={`relative w-11 h-6 rounded-full transition press ${
                          enabled ? "bg-gradient-primary" : "bg-muted"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                            enabled ? "left-[22px]" : "left-0.5"
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <ShieldBan className="h-3.5 w-3.5" /> {t("封鎖名單", "Blocked users")} ({blocked.length})
                </p>
                {blocked.length === 0 ? (
                  <p className="text-xs text-muted-foreground/80 rounded-2xl glass border border-border p-3">
                    {t("目前沒有封鎖任何人", "No blocked users")}
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {blocked.map((id) => {
                      const p = allPeople.find((x) => x.id === id);
                      return (
                        <div
                          key={id}
                          className="flex items-center justify-between rounded-2xl glass border border-border px-4 py-2.5 text-sm"
                        >
                          <span>{tx(p?.name ?? id)}</span>
                          <button
                            onClick={() => {
                              toggleBlock(id);
                              if (authMode === "supabase" && cloudUserId) {
                                toggleCloudBlock(cloudUserId, id, false).catch(() => {});
                              }
                              toast.success(t("已解除封鎖", "Unblocked"));
                            }}
                            className="press text-xs px-3 py-1 rounded-full border border-primary/40 text-primary-glow"
                          >
                            {t("解除封鎖", "Unblock")}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                onClick={() => {
                  resetDemoData();
                  toast.success(t("體驗互動資料已重置 ✨", "Interaction data reset ✨"));
                  setShowSettings(false);
                }}
                className="press w-full py-3 rounded-2xl border border-border text-sm flex items-center justify-center gap-2 hover:border-primary/50"
              >
                <RotateCcw className="h-4 w-4 text-primary" /> {t("重置體驗資料", "Reset experience data")}
              </button>
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}
