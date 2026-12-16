import { useLang, useT, useTx } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/imageUpload";
import {
  buildResonanceMap,
  DEFAULT_EXPLORATION_RATE,
  rankPeopleByVibe,
} from "@/lib/matching";
import {
  generateAgentSimulation,
  refreshSoulProfile,
  type AgentSimulationResult,
  type SoulProfile,
} from "@/lib/aiEngine";
import { ME, type Person } from "@/lib/mock";
import { mergePeople, useApp } from "@/lib/store";
import { ensureCloudMatch, sendCloudMessage, upsertCloudProfile } from "@/lib/backend";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { TabBar } from "@/components/TabBar";
import { AppHeader } from "@/components/AppHeader";
import { PurccLogo } from "@/components/PurccLogo";
import { toast } from "sonner";
import {
  BadgeCheck,
  Bot,
  Check,
  ChevronDown,
  Loader2,
  MessageCircle,
  Play,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";

export default function Agent() {
  const t = useT();
  const tx = useTx();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();

  const {
    authMode,
    cloudUserId,
    cloudPeople,
    avatarDataUrl,
    nickname,
    mbti,
    city,
    tags: myTags,
    bio,
    blocked,
    matches,
    messagesByPerson,
    posts,
    preferenceWeights,
    replyPaceByPerson,
    soulProfile,
    agentEnabled,
    agentGreetedIds,
    quizAnswers,
    setAgentEnabled,
    setSoulProfile,
    setMatchId,
    agentGreetPerson,
  } = useApp();

  const allPeople = useMemo(() => mergePeople(cloudPeople), [cloudPeople]);
  const effectiveTags = myTags.length ? myTags : ME.tags;
  const effectiveMbti = mbti?.trim() || ME.mbti;
  const effectiveCity = city?.trim() || ME.city;
  const [logs, setLogs] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [openSoul, setOpenSoul] = useState(true);
  const [openRec, setOpenRec] = useState<string | null>(null);
  const [scanSeed, setScanSeed] = useState(1);
  const [editingSoul, setEditingSoul] = useState(false);
  const [soulDraft, setSoulDraft] = useState<SoulProfile>(soulProfile);

  const [simTarget, setSimTarget] = useState<Person | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<AgentSimulationResult | null>(null);
  const [simVisibleCount, setSimVisibleCount] = useState(0);

  const mountedRef = useRef(true);
  const simTimersRef = useRef<number[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      simTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const activeMatchesCount = matches.filter((m) => !blocked.includes(m.personId)).length;
  const mySentCount = useMemo(
    () =>
      Object.values(messagesByPerson).reduce(
        (sum, arr) => sum + arr.filter((m) => m.mine).length,
        0,
      ),
    [messagesByPerson],
  );
  const myPostsCount = useMemo(
    () => posts.filter((p) => !p.authorId).length,
    [posts],
  );

  const resonanceMap = useMemo(
    () => buildResonanceMap(allPeople, quizAnswers),
    [quizAnswers, allPeople],
  );

  const rankedRecs = useMemo(() => {
    const candidates = allPeople.filter((p) => !blocked.includes(p.id));
    return rankPeopleByVibe(candidates, {
      myTags: effectiveTags,
      myMbti: effectiveMbti,
      myCity: effectiveCity,
      weights: preferenceWeights,
      resonanceMap,
      replyPaceMap: replyPaceByPerson,
      thompsonSampling: true,
      explorationRate: DEFAULT_EXPLORATION_RATE,
      seed: scanSeed,
      reserveTopSlot: true,
    }).slice(0, 3);
  }, [
    allPeople,
    blocked,
    effectiveTags,
    effectiveMbti,
    effectiveCity,
    preferenceWeights,
    resonanceMap,
    replyPaceByPerson,
    scanSeed,
  ]);

  const run = () => {
    setScanSeed((Date.now() & 0xffffffff) >>> 0);
    setRunning(true);
    setLogs([]);
    const steps =
      lang === "en"
        ? [
            "🔍 Scanning 1,287 active profiles…",
            "💜 Computing two-sided P(Like) × P(Reply) & cold-start Beta(3,2) prior…",
            `🧠 Beta Thompson Sampling (15% explore · ${preferenceWeights.totalSwipes} swipes · ${preferenceWeights.conversationSignals} chat signals)…`,
            "🛡 Filtering 17-dimension Trust Score…",
            `✨ Found ${rankedRecs.length} top resonated matches!`,
          ]
        : [
            "🔍 掃描全平台 1,287 位使用者…",
            "💜 計算雙向 P(喜歡) × P(回覆) 與冷啟動 Beta(3,2) 先驗…",
            `🧠 Beta Thompson Sampling（15% 探索 · ${preferenceWeights.totalSwipes} 次滑動 · ${preferenceWeights.conversationSignals} 次對話轉換）…`,
            "🛡 過濾 17 維度 Trust Score…",
            `✨ 找到 ${rankedRecs.length} 位高契合度朋友！`,
          ];
    steps.forEach((s, i) =>
      setTimeout(() => {
        if (mountedRef.current) {
          setLogs((l) => [...l, `[${new Date().toLocaleTimeString()}] ${s}`]);
        }
      }, (i + 1) * 450),
    );
    setTimeout(() => {
      if (mountedRef.current) setRunning(false);
    }, steps.length * 450 + 250);
  };

  useEffect(() => {
    if (agentEnabled) run();
  }, []); // eslint-disable-line

  const topLearnedTags = useMemo(() => {
    const entries = Object.entries(preferenceWeights.tagAffinity)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([k]) => tx(k));
    return entries.length ? entries.join(" · ") : effectiveTags.slice(0, 2).map(tx).join(" · ");
  }, [preferenceWeights.tagAffinity, effectiveTags, tx]);

  const topLearnedMbti = useMemo(() => {
    const best = Object.entries(preferenceWeights.mbtiAffinity)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    return best ?? "NF / NT";
  }, [preferenceWeights.mbtiAffinity]);

  const topLearnedCity = useMemo(() => {
    const best = Object.entries(preferenceWeights.cityAffinity)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    return best ? tx(best) : tx(effectiveCity);
  }, [preferenceWeights.cityAffinity, effectiveCity, tx]);

  const openSoulEditor = () => {
    setSoulDraft(soulProfile);
    setEditingSoul(true);
  };

  const regenerateSoul = () => {
    const next = refreshSoulProfile({
      tags: effectiveTags,
      bio,
      weights: preferenceWeights,
      lang,
    });
    setSoulDraft(next);
    toast.success(t("已依你的興趣與滑動偏好生成 ✨", "Regenerated from your interests & swipes ✨"));
  };

  const saveSoul = () => {
    setSoulProfile(soulDraft);
    if (authMode === "supabase" && cloudUserId) {
      upsertCloudProfile(cloudUserId, { soul_profile: soulDraft }).catch(() => {});
    }
    setEditingSoul(false);
    toast.success(t("Soul 靈魂畫像已更新", "Soul profile updated"));
  };

  const startSimulation = async (person: Person) => {
    simTimersRef.current.forEach((id) => window.clearTimeout(id));
    simTimersRef.current = [];
    setSimTarget(person);
    setSimResult(null);
    setSimVisibleCount(0);
    setSimLoading(true);

    const res = await generateAgentSimulation({
      person,
      myNickname: nickname || (lang === "en" ? "Me" : "我"),
      myTags: effectiveTags,
      myBio: bio,
      soulProfile,
      lang,
    });
    if (!mountedRef.current) return;
    setSimResult(res);
    setSimLoading(false);

    res.turns.forEach((_, idx) => {
      const tid = window.setTimeout(() => {
        if (mountedRef.current) setSimVisibleCount(idx + 1);
      }, (idx + 1) * 420);
      simTimersRef.current.push(tid);
    });
  };

  const handleGreet = async (person: Person) => {
    if (agentGreetedIds.includes(person.id)) {
      nav(`/chat/${person.id}`);
      return;
    }
    const common = person.tags.filter((tag) => effectiveTags.includes(tag));
    const shared = tx(common[0] ?? person.tags[0] ?? "生活");
    const opener =
      lang === "en"
        ? `Hi ${tx(person.name)}! My DELULU noticed we both love ${shared} — "${tx(person.prompt.a)}" made me smile 💜`
        : `嗨 ${person.name}！DELULU 發現我們都喜歡${shared}，而且你寫「${person.prompt.a}」超可愛 💜`;
    agentGreetPerson(person.id, opener);
    if (authMode === "supabase" && cloudUserId && !person.id.startsWith("p")) {
      const mId = await ensureCloudMatch(cloudUserId, person.id);
      if (mId) {
        setMatchId(person.id, mId);
        await sendCloudMessage(mId, cloudUserId, { content: opener });
      }
    }
    toast.success(t(`🤖 DELULU 已替你向 ${person.name} 送出問候！`, `🤖 DELULU greeted ${tx(person.name)}!`));
  };

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col">
        <AppHeader title={t("AI 助手", "AI Assistant")} />
        <div className="flex-1 overflow-y-auto px-5 pb-[88px] space-y-5">
          {/* Agent 開關 */}
          <div
            className={`rounded-3xl p-5 glass-strong border ${
              agentEnabled ? "border-primary/50 animate-glow" : "border-border"
            } animate-slide-up`}
          >
            <div className="flex items-center gap-3">
              <div className="relative h-12 w-12 shrink-0 grid place-items-center">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-2xl bg-[conic-gradient(from_0deg,#a78bfa,#e879f9,#fb7185,#a78bfa)] opacity-85"
                  style={{ animation: agentEnabled ? "orbSpin 6s linear infinite" : "none" }}
                />
                <span className="relative h-10 w-10 rounded-[14px] bg-card grid place-items-center border border-white/15">
                  <PurccLogo size={26} />
                </span>
              </div>
              <div className="flex-1">
                <p className="font-bold flex items-center gap-1.5">
                  DELULU Agent <Sparkles className="h-3.5 w-3.5 text-primary" />
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("AI 雙向同頻推薦 · 雙分身試聊 · 主動破冰", "Smart matching / Vibe Check / Icebreakers")}
                </p>
              </div>
              <button
                onClick={() => setAgentEnabled(!agentEnabled)}
                aria-label={t("切換 DELULU Agent", "Toggle DELULU Agent")}
                className={`relative w-12 h-7 rounded-full transition press ${
                  agentEnabled ? "bg-gradient-primary" : "bg-muted"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${
                    agentEnabled ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px]">
              {[
                { k: t("配對", "Matches"), v: activeMatchesCount },
                { k: t("已發訊息", "Sent"), v: mySentCount },
                { k: t("貼文", "Posts"), v: myPostsCount },
              ].map((s) => (
                <div key={s.k} className="rounded-xl bg-primary/10 py-2">
                  <p className="text-lg font-bold text-primary-glow">{s.v}</p>
                  <p className="text-muted-foreground">{s.k}</p>
                </div>
              ))}
            </div>
            <button
              onClick={run}
              disabled={running}
              className="ripple press mt-4 w-full py-2.5 rounded-2xl bg-primary/20 border border-primary/40 text-sm flex items-center justify-center gap-2"
            >
              <Play className="h-4 w-4" />{" "}
              {running ? t("演算掃描中…", "Running Vibe engine…") : t("立即執行 Vibe 演算", "Run Vibe Engine")}
            </button>
          </div>

          {/* AI 即時演算管線進度 */}
          {logs.length > 0 && (
            <div className="rounded-3xl glass border border-primary/25 p-4 space-y-2 animate-slide-up">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-semibold text-primary-glow flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" />
                  {running ? t("AI 同頻引擎運算中", "Vibe Engine Running") : t("AI 同頻運算完成", "Vibe Scan Complete")}
                </span>
                <span className="text-[10px] text-muted-foreground font-mono">{logs.length}/5</span>
              </div>
              <div className="space-y-1.5">
                {logs.map((l, i) => {
                  const cleanText = l.replace(/^\[[^\]]+\]\s*/, "");
                  const isCurrent = running && i === logs.length - 1;
                  return (
                    <div
                      key={i}
                      className="flex items-center gap-2 rounded-xl bg-white/[0.04] border border-white/5 px-3 py-1.5 text-[11px] animate-slide-right"
                    >
                      <span
                        className={`h-4 w-4 rounded-full grid place-items-center shrink-0 ${
                          isCurrent ? "bg-primary/25 text-primary-glow" : "bg-success/20 text-success"
                        }`}
                      >
                        {isCurrent ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Check className="h-2.5 w-2.5" />}
                      </span>
                      <span className="text-foreground/90 leading-snug">{cleanText}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Soul 畫像 */}
          <div className="rounded-3xl glass border border-border overflow-hidden animate-slide-up">
            <button onClick={() => setOpenSoul(!openSoul)} className="press w-full p-4 flex items-center gap-2">
              <span className="text-xl">🪞</span>
              <div className="flex-1 text-left">
                <p className="font-bold text-sm">{t("Soul 靈魂畫像", "Soul Profile")}</p>
                <p className="text-[11px] text-muted-foreground">{t("5 個維度 · 可自訂與 AI 生成", "5 dimensions · Editable & AI synced")}</p>
              </div>
              <ChevronDown className={`h-4 w-4 transition ${openSoul ? "rotate-180" : ""}`} />
            </button>
            {openSoul && (
              <div className="px-4 pb-4 space-y-2 animate-slide-down">
                {[
                  [t("個性", "Personality"), soulProfile.personality],
                  [t("理想相處", "Ideal vibe"), soulProfile.idealVibe],
                  [t("最愛話題", "Top topics"), soulProfile.favoriteTopics],
                  [t("生活節奏", "Rhythm"), soulProfile.rhythm],
                  [t("相處期待", "Looking for"), soulProfile.expectation],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-start gap-3 text-sm">
                    <span className="text-muted-foreground w-20 shrink-0 text-xs pt-0.5">{k}</span>
                    <span className="text-foreground/90 flex-1">{tx(v)}</span>
                  </div>
                ))}
                <button
                  onClick={openSoulEditor}
                  className="ripple press w-full mt-2 py-2 rounded-xl bg-primary/15 text-primary-glow text-xs font-medium"
                >
                  {t("更新 Soul 畫像", "Update Soul Profile")}
                </button>
              </div>
            )}
          </div>

          {/* 配對偏好 */}
          <div className="rounded-3xl glass border border-border p-4 animate-slide-up">
            <p className="font-bold text-sm mb-2">
              {t("配對偏好（Bayesian 自動學習）", "Match Preferences (Bayesian Learning)")}
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                [t("偏好城市", "Top city"), topLearnedCity],
                [t("偏好標籤", "Top interests"), topLearnedTags],
                [t("契合 MBTI", "Best MBTI"), topLearnedMbti],
                [t("學習樣本", "Swipe samples"), `${preferenceWeights.totalSwipes} ${t("次", "swipes")}`],
                [t("對話轉換", "Chat signals"), `${preferenceWeights.conversationSignals} ${t("次", "signals")}`],
                [t("探索比例", "Exploration"), "15% Thompson"],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-muted/50 p-2">
                  <p className="text-muted-foreground">{k}</p>
                  <p className="font-medium truncate">{v}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground">
              {preferenceWeights.lastLearnedAt
                ? `${t("最後 AI 學習：", "Last learned: ")}${formatRelativeTime(preferenceWeights.lastLearnedAt, lang)}`
                : t("尚未學習 — 去探索滑幾張卡吧 ✨", "Not learned yet — swipe a few cards in Discover ✨")}
            </p>
          </div>

          {/* 今日推薦 */}
          <div>
            <p className="font-bold text-sm mb-2">{t("✨ 今日為你推薦（即時 Vibe 排序）", "✨ Top Picks for You (Live Vibe Rank)")}</p>
            <div className="space-y-2">
              {rankedRecs.map(({ person: p, breakdown }) => {
                const open = openRec === p.id;
                const greeted = agentGreetedIds.includes(p.id);
                return (
                  <div key={p.id} className="rounded-2xl glass border border-border overflow-hidden">
                    <button
                      onClick={() => setOpenRec(open ? null : p.id)}
                      className="press w-full p-3 flex items-center gap-3"
                    >
                      <img
                        src={p.photo}
                        alt={p.name}
                        className="h-12 w-12 rounded-full object-cover border border-primary/30"
                      />
                      <div className="flex-1 text-left min-w-0">
                        <p className="font-medium text-sm truncate flex items-center gap-1">
                          <span className="truncate">{tx(p.name)} · {p.age} · {tx(p.city)}</span>
                          {p.verified && <BadgeCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
                        </p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {p.role ? `${p.role} · ` : ""}{p.mbti} · {p.tags.slice(0, 2).map(tx).join(" / ")}
                        </p>
                      </div>
                      <span className="text-xs px-2 py-1 rounded-full bg-primary/20 text-primary-glow font-bold">
                        {breakdown.score}%
                      </span>
                      <ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && (
                      <div className="px-4 pb-4 space-y-2.5 animate-slide-down">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary-glow font-mono">
                            {t("P(喜歡)", "P(Like)")} {Math.round(breakdown.pLike * 100)}% ×{" "}
                            {t("P(回覆)", "P(Reply)")} {Math.round(breakdown.pReply * 100)}%
                          </span>
                          {breakdown.explored && (
                            <span className="px-2 py-0.5 rounded-full bg-fuchsia-500/20 text-fuchsia-300 font-medium">
                              ✨ {t("探索推薦", "Explore Pick")}
                            </span>
                          )}
                        </div>
                        {breakdown.dimensions.map((d) => (
                          <div key={d.key}>
                            <div className="flex justify-between text-[11px] mb-0.5">
                              <span className="text-muted-foreground">
                                {lang === "en" ? d.labelEn : d.labelZh}
                              </span>
                              <span className="text-primary-glow font-mono">{d.value}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className="h-full bg-gradient-primary" style={{ width: `${d.value}%` }} />
                            </div>
                          </div>
                        ))}
                        <button
                          onClick={() => startSimulation(p)}
                          className="ripple press w-full py-2.5 rounded-xl bg-primary/20 border border-primary/40 text-primary-glow text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <Bot className="h-3.5 w-3.5" /> {t("模擬試聊 (Vibe Check)", "Simulate Chat (Vibe Check)")}
                        </button>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleGreet(p)}
                            className={`ripple press flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 ${
                              greeted
                                ? "bg-success/20 text-success border border-success/40"
                                : "bg-gradient-primary text-primary-foreground"
                            }`}
                          >
                            {greeted ? (
                              <>
                                <Check className="h-3.5 w-3.5" /> {t("AI 已問候", "AI greeted")}
                              </>
                            ) : (
                              t("AI 幫我問候", "Let AI say hi")
                            )}
                          </button>
                          <button
                            onClick={() => nav(`/chat/${p.id}`)}
                            className="ripple press flex-1 py-2 rounded-xl border border-border text-xs flex items-center justify-center gap-1"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> {t("查看對話", "Open chat")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <TabBar />

        {/* Soul Profile Editor Sheet */}
        {editingSoul && (
          <div
            className="absolute inset-0 z-50 bg-background/70 backdrop-blur-sm flex items-end"
            onClick={() => setEditingSoul(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[88%] overflow-y-auto rounded-t-3xl bg-card border-t border-border p-5 space-y-3 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-2">
                  🪞 {t("編輯 Soul 靈魂畫像", "Edit Soul Profile")}
                </p>
                <button onClick={() => setEditingSoul(false)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <button
                onClick={regenerateSoul}
                className="press w-full py-2.5 rounded-xl bg-primary/15 border border-primary/30 text-primary-glow text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <Wand2 className="h-3.5 w-3.5" /> {t("✨ AI 依興趣與滑動偏好重新生成", "✨ Auto-generate from interests & swipes")}
              </button>
              {(
                [
                  ["personality", t("個性", "Personality")],
                  ["idealVibe", t("理想相處", "Ideal vibe")],
                  ["favoriteTopics", t("最愛話題", "Top topics")],
                  ["rhythm", t("生活節奏", "Rhythm")],
                  ["expectation", t("相處期待", "Looking for")],
                ] as const
              ).map(([fieldKey, label]) => (
                <div key={fieldKey}>
                  <label className="text-[11px] text-muted-foreground block mb-1">{label}</label>
                  <input
                    value={soulDraft[fieldKey]}
                    onChange={(e) => setSoulDraft((d) => ({ ...d, [fieldKey]: e.target.value }))}
                    className="w-full bg-input rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </div>
              ))}
              <button
                onClick={saveSoul}
                className="ripple press w-full py-3 rounded-2xl bg-gradient-primary text-primary-foreground text-sm font-bold shadow-glow"
              >
                {t("儲存畫像", "Save Soul Profile")}
              </button>
            </div>
          </div>
        )}

        {/* Agent-to-Agent Simulation Modal */}
        {simTarget && (
          <div
            className="absolute inset-0 z-50 bg-background/75 backdrop-blur-sm flex items-end"
            onClick={() => setSimTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[90%] overflow-y-auto rounded-t-3xl bg-card border-t border-border p-5 space-y-4 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex -space-x-2">
                    <div className="h-9 w-9 rounded-full overflow-hidden border-2 border-primary/50 bg-card grid place-items-center">
                      {avatarDataUrl ? (
                        <img src={avatarDataUrl} alt="Me" className="w-full h-full object-cover" />
                      ) : (
                        <PurccLogo size={24} />
                      )}
                    </div>
                    <img
                      src={simTarget.photo}
                      alt={simTarget.name}
                      className="h-9 w-9 rounded-full object-cover border-2 border-accent/60"
                    />
                  </div>
                  <div>
                    <p className="font-bold text-sm">
                      DELULU × {tx(simTarget.name)} {t("模擬試聊", "Vibe Check")}
                    </p>
                    {simResult && (
                      <p className="text-[10px] text-muted-foreground">
                        {simResult.source === "edge" ? "Live Edge AI" : t("DELULU 雙分身默契演練", "Persona Twin Dialogue")}
                      </p>
                    )}
                  </div>
                </div>
                <button onClick={() => setSimTarget(null)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>

              {simLoading && (
                <div className="py-10 text-center space-y-2">
                  <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto" />
                  <p className="text-xs text-muted-foreground">
                    {t("正在讓雙方分身先聊 3 輪測試默契…", "Simulating 3 rounds between your twins…")}
                  </p>
                </div>
              )}

              {simResult && (
                <>
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {simResult.turns.slice(0, simVisibleCount).map((turn, idx) => (
                      <div
                        key={idx}
                        className={`flex ${turn.speaker === "me" ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed animate-slide-up ${
                            turn.speaker === "me"
                              ? "bg-gradient-primary text-primary-foreground rounded-br-sm"
                              : "glass border border-border rounded-bl-sm"
                          }`}
                        >
                          <p className="text-[10px] opacity-75 mb-0.5">
                            {turn.speaker === "me" ? "DELULU" : `${tx(simTarget.name)} Twin`}
                          </p>
                          {turn.text}
                        </div>
                      </div>
                    ))}
                    {simVisibleCount < simResult.turns.length && (
                      <p className="text-[11px] text-muted-foreground animate-pulse">
                        {t("分身思考回覆中…", "Twins typing…")}
                      </p>
                    )}
                  </div>

                  {simVisibleCount >= simResult.turns.length && (
                    <div className="rounded-2xl border border-primary/30 bg-primary/10 p-4 space-y-2.5 animate-pop-in">
                      <p className="text-xs font-bold text-primary-glow">
                        ✨ {t("Vibe Check 共鳴報告", "Vibe Check Report")}
                      </p>
                      <ul className="text-xs space-y-1">
                        {simResult.sparks.map((sp, idx) => (
                          <li key={`${idx}-${sp}`}>💜 {sp}</li>
                        ))}
                      </ul>
                      {simResult.watchOut && (
                        <p className="text-[11px] text-muted-foreground">
                          💡 {simResult.watchOut}
                        </p>
                      )}
                      <div className="rounded-xl bg-black/25 p-2.5 text-xs">
                        <p className="text-[10px] text-muted-foreground mb-0.5">
                          {t("推薦開場白", "Suggested opener")}
                        </p>
                        <p>{simResult.opener}</p>
                      </div>
                      <button
                        onClick={() => {
                          const targetId = simTarget.id;
                          const opener = simResult.opener;
                          setSimTarget(null);
                          nav(`/chat/${targetId}`, { state: { draft: opener } });
                        }}
                        className="ripple press w-full py-3 rounded-xl bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow"
                      >
                        {t("一鍵帶入聊天室 🚀", "Send in Chat 🚀")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}
