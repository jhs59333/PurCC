import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { getAddress } from "ethers";
import { useApp } from "@/lib/store";
import { ME, PEOPLE } from "@/lib/mock";
import { getChainId, getProvider, hasWallet } from "@/lib/contract";
import {
  fetchCloudProfile,
  isCloudConfigured,
  requestSiweNonce,
  signInWithEmail,
  signUpWithEmail,
  verifySiweAndAuth,
} from "@/lib/backend";
import { buildSiweMessage, createLocalNonce } from "@/lib/siwe";
import { PhoneShell } from "@/components/PhoneShell";
import { PurccLogo } from "@/components/PurccLogo";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Download,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";

type Step = 0 | 1 | 2 | 3;
type WalletKind = "meta" | "trust";
type FailKind = "not_installed" | "wrong_network" | "user_rejected" | "sign_failed" | "timeout";

interface FailInfo {
  kind: FailKind;
  title: string;
  message: string;
  primaryLabel: string;
  primaryAction: "retry" | "install" | "switch";
}

const FAIL_TEMPLATES: Record<FailKind, Omit<FailInfo, "kind">> = {
  not_installed: {
    title: "找不到錢包擴充功能",
    message: "請先安裝錢包，然後重新整理頁面再試一次。",
    primaryLabel: "前往安裝",
    primaryAction: "install",
  },
  wrong_network: {
    title: "目前不在 Ethereum 主網",
    message: "請在錢包中切換到 Ethereum Mainnet（Chain ID: 1）後重試。",
    primaryLabel: "切換網路並重試",
    primaryAction: "switch",
  },
  user_rejected: {
    title: "你取消了簽名請求",
    message: "我們僅使用簽名驗證身份，不會動到任何資產。",
    primaryLabel: "再試一次",
    primaryAction: "retry",
  },
  sign_failed: {
    title: "簽名驗證失敗",
    message: "可能是網路不穩或錢包回應異常，請再試一次。",
    primaryLabel: "再試一次",
    primaryAction: "retry",
  },
  timeout: {
    title: "錢包未回應",
    message: "等候錢包回應逾時，請確認錢包視窗已開啟後重試。",
    primaryLabel: "再試一次",
    primaryAction: "retry",
  },
};

const INSTALL_URL: Record<WalletKind, string> = {
  meta: "https://metamask.io/download/",
  trust: "https://trustwallet.com/download",
};

function shortenAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}···${addr.slice(-4)}`;
}

export default function WalletLogin() {
  const nav = useNavigate();
  const nickname = useApp((s) => s.nickname);
  const tags = useApp((s) => s.tags);
  const setWallet = useApp((s) => s.setWallet);
  const setNickname = useApp((s) => s.setNickname);
  const setTags = useApp((s) => s.setTags);
  const setStage = useApp((s) => s.setStage);
  const setCloudSession = useApp((s) => s.setCloudSession);
  const [step, setStep] = useState<Step>(0);
  const [chosen, setChosen] = useState<WalletKind | null>(null);
  const [fail, setFail] = useState<FailInfo | null>(null);

  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailMode, setEmailMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupNick, setSignupNick] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authMsg, setAuthMsg] = useState("");

  const walletAvailable = hasWallet();
  const cloudReady = isCloudConfigured();

  const reset = () => {
    setStep(0);
    setChosen(null);
  };

  const triggerFail = (kind: FailKind) => {
    setFail({ kind, ...FAIL_TEMPLATES[kind] });
    reset();
  };

  const connect = async (kind: WalletKind) => {
    setChosen(kind);
    setFail(null);
    setStep(1);

    const label = kind === "meta" ? "MetaMask" : "Trust Wallet";

    if (walletAvailable) {
      try {
        const provider = await getProvider();
        const accounts = (await provider.send("eth_requestAccounts", [])) as string[];
        const rawAddr = accounts?.[0];
        if (!rawAddr) {
          triggerFail("sign_failed");
          return;
        }
        const checksumAddr = getAddress(rawAddr);
        const chainId = await getChainId().catch(() => 1);
        const signer = await provider.getSigner();

        setStep(2);
        let cloudSiweActive = false;
        let siweNonce = createLocalNonce();
        let siweIssuedAt = new Date().toISOString();
        let siweExpiration: string | undefined;

        if (cloudReady) {
          try {
            const serverNonce = await requestSiweNonce({
              address: checksumAddr,
              purpose: "login",
            });
            siweNonce = serverNonce.nonce;
            siweIssuedAt = serverNonce.issuedAt;
            siweExpiration = serverNonce.expiresAt;
            cloudSiweActive = true;
          } catch {
            cloudSiweActive = false;
            toast.warning("雲端 SIWE 暫時無法連線，改以本地錢包簽名進入");
          }
        }

        const siweMessage = buildSiweMessage({
          domain: window.location.host || "purcc.app",
          address: checksumAddr,
          statement: "Sign in to PurCC — Verify your Ethereum wallet identity.",
          uri: window.location.origin,
          version: "1",
          chainId,
          nonce: siweNonce,
          issuedAt: siweIssuedAt,
          expirationTime: siweExpiration,
        });

        const signature = await signer.signMessage(siweMessage);

        if (cloudSiweActive) {
          const verified = await verifySiweAndAuth({
            message: siweMessage,
            signature,
          });
          setStep(3);
          setWallet({ name: label, address: verified.walletAddress });
          const profile = await fetchCloudProfile(verified.userId).catch(() => null);
          const hasSetup = Boolean(
            profile?.nickname && (profile.tags?.length ?? 0) >= 3,
          );
          toast.success(`SIWE 驗證成功：${shortenAddress(verified.walletAddress)}`);
          setStage(hasSetup ? "app" : "onboarding");
          nav(hasSetup ? "/discover" : "/onboarding");
          return;
        }

        setStep(3);
        await new Promise((r) => setTimeout(r, 420));
        setWallet({ name: label, address: checksumAddr });
        setStage("onboarding");
        nav("/onboarding");
        return;
      } catch (err: unknown) {
        const e = err as { code?: number | string };
        if (e?.code === 4001 || e?.code === "ACTION_REJECTED") {
          triggerFail("user_rejected");
          return;
        }
        triggerFail("sign_failed");
        return;
      }
    }

    await new Promise((r) => setTimeout(r, 550));
    setStep(2);
    await new Promise((r) => setTimeout(r, 550));
    setStep(3);
    await new Promise((r) => setTimeout(r, 450));
    setWallet({ name: label, address: "0x71C9···4E2A" });
    setStage("onboarding");
    nav("/onboarding");
  };

  const handleFailPrimary = () => {
    if (!fail || !chosen) {
      setFail(null);
      return;
    }
    if (fail.primaryAction === "install") {
      window.open(INSTALL_URL[chosen], "_blank", "noopener,noreferrer");
      return;
    }
    setFail(null);
    connect(chosen);
  };

  const enterExperience = () => {
    setCloudSession(null);
    setStage("onboarding");
    nav("/onboarding");
  };

  const enterDiscoverDirectly = () => {
    setCloudSession(null);
    if (!nickname.trim()) setNickname("Alex");
    if (tags.length < 3) setTags(ME.tags);
    setStage("app");
    nav("/discover");
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg("");
    if (!cloudReady) {
      enterExperience();
      return;
    }
    const cleanEmail = email.trim();
    if (!cleanEmail || password.length < 6) {
      setAuthMsg("請輸入有效 Email 與至少 6 碼密碼");
      return;
    }
    setAuthLoading(true);
    try {
      if (emailMode === "signup") {
        const res = await signUpWithEmail(cleanEmail, password, signupNick.trim() || undefined);
        if (res.needsEmailConfirm) {
          setAuthMsg("註冊成功！請至信箱點擊驗證信後再登入。");
          toast.success("已寄出驗證信 ✉️");
          setEmailMode("signin");
        } else if (res.user) {
          setCloudSession({ id: res.user.id, email: res.user.email ?? cleanEmail });
          setStage("onboarding");
          toast.success("註冊並登入成功 💜");
          nav("/onboarding");
        }
      } else {
        const res = await signInWithEmail(cleanEmail, password);
        if (res.user) {
          setCloudSession({ id: res.user.id, email: res.user.email ?? cleanEmail });
          toast.success("歡迎回到 PurCC 💜");
          setStage("app");
          nav("/discover");
        }
      }
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || "登入失敗，請確認帳號密碼";
      setAuthMsg(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const collage = PEOPLE.slice(0, 3);

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col justify-between overflow-hidden">
        {/* Atmospheric portrait collage */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[48%] overflow-hidden">
          <div className="grid grid-cols-3 gap-2 px-3 pt-4 opacity-55">
            {collage.map((p, idx) => (
              <div
                key={p.id}
                className={`aspect-[3/4] rounded-2xl overflow-hidden border border-white/10 shadow-card ${
                  idx === 1 ? "translate-y-4" : idx === 2 ? "-translate-y-1" : "translate-y-1"
                }`}
              >
                <img src={p.photo} alt="" className="w-full h-full object-cover" />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-b from-background/40 via-background/75 to-background" />
          <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background to-transparent" />
        </div>

        {/* Main Content */}
        <div className="relative z-10 flex-1 flex flex-col justify-between px-6 pt-12 pb-7 overflow-y-auto">
          <div className="text-center animate-slide-down">
            <div className="inline-flex rounded-[22px] p-1 bg-white/5 border border-white/15 shadow-glow animate-logo-pulse">
              <PurccLogo size={64} />
            </div>
            <h1 className="mt-4 text-4xl font-black tracking-tight text-gradient">PurCC</h1>
            <p className="mt-2 text-sm text-foreground/85 leading-relaxed">
              遇見同頻的靈魂，從一場有溫度的對話開始
            </p>
            <span className="inline-flex items-center gap-1.5 mt-3 text-[11px] px-3 py-1 rounded-full glass border border-primary/30 text-primary-glow">
              <Sparkles className="h-3 w-3" /> 1,280+ 真人認證成員 · AI 同頻配對
            </span>
          </div>

          {step === 0 && !showEmailForm && (
            <div className="w-full space-y-3 animate-slide-up mt-6">
              {fail && (
                <div
                  role="alert"
                  className="relative rounded-2xl border border-rose/30 bg-rose/10 p-4 pr-10 animate-pop-in"
                >
                  <button
                    onClick={() => setFail(null)}
                    aria-label="關閉錯誤訊息"
                    className="absolute top-2 right-2 p-1 rounded-md text-rose/80 hover:bg-rose/10"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 mt-0.5 text-rose shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-rose">{fail.title}</p>
                      <p className="text-xs text-foreground/75 mt-1 leading-relaxed">{fail.message}</p>
                      <div className="mt-3 flex gap-2">
                        <button
                          onClick={handleFailPrimary}
                          className="press inline-flex items-center gap-1.5 rounded-lg bg-rose px-3 py-1.5 text-xs font-medium text-white"
                        >
                          {fail.primaryAction === "install" ? (
                            <Download className="h-3.5 w-3.5" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          {fail.primaryLabel}
                        </button>
                        <button
                          onClick={() => setShowEmailForm(true)}
                          className="press inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-foreground/80"
                        >
                          改用 Email
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <button
                onClick={enterExperience}
                className="ripple press w-full py-4 rounded-2xl bg-gradient-primary text-primary-foreground font-bold shadow-glow flex items-center justify-center gap-2 hover-lift"
              >
                立即開始體驗 <ArrowRight className="h-4 w-4" />
              </button>

              <button
                onClick={enterDiscoverDirectly}
                className="press w-full py-2 text-xs text-primary-glow/90 hover:text-primary-glow flex items-center justify-center gap-1"
              >
                直接進入探索介面 <ArrowRight className="h-3 w-3" />
              </button>

              <div className="flex items-center gap-3 py-1">
                <span className="flex-1 h-px bg-border" />
                <span className="text-[11px] text-muted-foreground">或使用帳號 / 錢包登入</span>
                <span className="flex-1 h-px bg-border" />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => setShowEmailForm(true)}
                  className="ripple press rounded-2xl py-3 px-2 glass border border-white/10 hover:border-primary/40 flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium"
                >
                  <Mail className="h-4 w-4 text-primary-glow" />
                  <span>Email 帳號</span>
                </button>
                <button
                  onClick={() => connect("meta")}
                  className="ripple press rounded-2xl py-3 px-2 glass border border-white/10 hover:border-amber-400/50 flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium"
                >
                  <Wallet className="h-4 w-4 text-amber-300" />
                  <span>MetaMask</span>
                </button>
                <button
                  onClick={() => connect("trust")}
                  className="ripple press rounded-2xl py-3 px-2 glass border border-white/10 hover:border-sky-400/50 flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium"
                >
                  <Wallet className="h-4 w-4 text-sky-300" />
                  <span>Trust Wallet</span>
                </button>
              </div>

              <p className="text-[11px] text-muted-foreground text-center pt-1 leading-relaxed flex items-center justify-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>錢包僅用於 SIWE 簽名驗證身份，絕不存取或轉移資產</span>
              </p>
            </div>
          )}

          {step === 0 && showEmailForm && (
            <form onSubmit={handleEmailSubmit} className="w-full space-y-3 animate-slide-up mt-6">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmailForm(false);
                    setAuthMsg("");
                  }}
                  className="press text-xs text-muted-foreground flex items-center gap-1"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> 返回
                </button>
                <div className="inline-flex p-0.5 rounded-full bg-muted text-xs">
                  <button
                    type="button"
                    onClick={() => setEmailMode("signin")}
                    className={`px-3 py-1 rounded-full ${emailMode === "signin" ? "bg-gradient-primary text-primary-foreground font-medium" : "text-muted-foreground"}`}
                  >
                    登入
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailMode("signup")}
                    className={`px-3 py-1 rounded-full ${emailMode === "signup" ? "bg-gradient-primary text-primary-foreground font-medium" : "text-muted-foreground"}`}
                  >
                    註冊
                  </button>
                </div>
              </div>

              {emailMode === "signup" && (
                <input
                  value={signupNick}
                  onChange={(e) => setSignupNick(e.target.value)}
                  placeholder="你的暱稱"
                  maxLength={20}
                  className="w-full bg-input border border-border rounded-2xl px-4 py-3 text-sm outline-none focus:border-primary"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email 信箱"
                className="w-full bg-input border border-border rounded-2xl px-4 py-3 text-sm outline-none focus:border-primary"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="密碼（至少 6 碼）"
                className="w-full bg-input border border-border rounded-2xl px-4 py-3 text-sm outline-none focus:border-primary"
              />

              {authMsg && <p className="text-xs text-rose leading-relaxed">{authMsg}</p>}

              <button
                type="submit"
                disabled={authLoading}
                className="ripple press w-full py-3.5 rounded-2xl bg-gradient-primary text-primary-foreground font-bold shadow-glow flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                {emailMode === "signin" ? "登入 PurCC 帳號" : "註冊並加入 PurCC"}
              </button>
            </form>
          )}

          {step > 0 && (
            <div className="w-full space-y-5 animate-pop-in my-auto">
              {[
                { n: 1, label: "連接錢包" },
                { n: 2, label: "SIWE 簽名驗證" },
                { n: 3, label: "載入個人身份" },
              ].map((s) => {
                const done = step > s.n;
                const active = step === s.n;
                return (
                  <div key={s.n} className="flex items-center gap-4">
                    <div
                      className={`h-10 w-10 rounded-full grid place-items-center font-bold transition-all ${
                        done
                          ? "bg-success text-white scale-100"
                          : active
                            ? "bg-gradient-primary text-white animate-glow scale-110"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {active ? <Loader2 className="h-5 w-5 animate-spin" /> : done ? "✓" : s.n}
                    </div>
                    <div className="flex-1">
                      <p className={`font-medium ${active ? "text-primary-glow" : done ? "text-foreground" : "text-muted-foreground"}`}>
                        {s.label}
                      </p>
                      <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden">
                        <div className={`h-full bg-gradient-primary transition-all duration-700 ${done ? "w-full" : active ? "w-2/3" : "w-0"}`} />
                      </div>
                    </div>
                  </div>
                );
              })}
              <p className="text-center text-xs text-muted-foreground flex items-center justify-center gap-1">
                <Sparkles className="h-3 w-3" /> 正在透過 {chosen === "meta" ? "MetaMask" : "Trust Wallet"} 安全登入…
              </p>
              <button
                onClick={reset}
                className="mx-auto block text-[11px] text-muted-foreground/80 underline-offset-2 hover:underline"
              >
                取消並返回
              </button>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground/75 text-center pt-3">
            繼續即同意服務條款與隱私權政策 · PurCC
          </p>
        </div>
      </div>
    </PhoneShell>
  );
}
