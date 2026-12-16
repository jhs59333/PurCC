import { useLang, useT, useTx } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/imageUpload";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { TabBar } from "@/components/TabBar";
import { AppHeader } from "@/components/AppHeader";
import {
  canBroadcastPresence,
  isPersonVisibleOnline,
  mergePeople,
  useApp,
} from "@/lib/store";
import { computeDynamicWarmth, computeVibeBreakdown } from "@/lib/matching";
import { ensureCloudMatch, recordCloudSwipe } from "@/lib/backend";
import { WarmthRing } from "@/components/WarmthRing";
import { toast } from "sonner";
import { BadgeCheck, Clock, Compass, Crown, Heart, Lock, Search, Sparkles, X } from "lucide-react";

export default function Matches() {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();

  const {
    authMode,
    cloudUserId,
    cloudPeople,
    mbti,
    city,
    tags: myTags,
    matches,
    matchIdByPerson,
    messagesByPerson,
    blocked,
    privacy,
    onlineByUserId,
    admirerIds,
    plan,
    preferenceWeights,
    acceptAdmirer,
    dismissAdmirer,
    setMatchId,
  } = useApp();

  const allPeople = mergePeople(cloudPeople);
  const [tab, setTab] = useState<"chats" | "likes">("chats");
  const [searchQuery, setSearchQuery] = useState("");
  const [chatFilter, setChatFilter] = useState<"all" | "unread" | "online" | "blind">("all");
  const now = Date.now();

  const visibleMatches = matches
    .filter((m) => !blocked.includes(m.personId))
    .map((m) => {
      const person = allPeople.find((p) => p.id === m.personId);
      const msgs = messagesByPerson[m.personId] ?? [];
      const lastMsg = msgs[msgs.length - 1];
      const latestAt = lastMsg?.createdAt ?? m.matchedAt;
      const remainHours = Math.max(0, Math.ceil((m.expiresAt - now) / 3600000));
      const blindLocked = !!m.isBlind && (m.blindMessagesCount ?? 0) < 5;
      const warmthInfo = computeDynamicWarmth(person?.warmth ?? 75, msgs, {
        matchedAt: m.matchedAt,
        capsuleRescued: m.capsuleRescued,
      });
      return { m, person, lastMsg, latestAt, remainHours, blindLocked, warmthInfo };
    })
    .filter((item): item is typeof item & { person: NonNullable<typeof item.person> } => !!item.person)
    .sort((a, b) => b.latestAt - a.latestAt);

  const visibleAdmirers = admirerIds
    .filter((id) => !blocked.includes(id) && !matches.some((m) => m.personId === id))
    .map((id) => allPeople.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => !!p);

  const filteredMatches = visibleMatches.filter(({ m, person, lastMsg, blindLocked }) => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const displayName = blindLocked ? "神秘人" : `${person.name} ${tx(person.name)}`;
      const msgText = lastMsg ? `${lastMsg.text} ${tx(lastMsg.text)}` : "";
      if (!displayName.toLowerCase().includes(q) && !msgText.toLowerCase().includes(q)) {
        return false;
      }
    }
    if (chatFilter === "unread" && !(m.unread > 0)) return false;
    if (chatFilter === "blind" && !m.isBlind) return false;
    if (chatFilter === "online" && !isPersonVisibleOnline(person.id, onlineByUserId, privacy, authMode)) {
      return false;
    }
    return true;
  });

  const revealLimit = plan === "Premium" ? Infinity : plan === "Basic" ? 5 : 0;

  return (
    <PhoneShell>
      <div className="h-full flex flex-col">
        <AppHeader title={t("朋友", "Friends")} />

        {/* 雙分頁切換 */}
        <div className="px-5 pb-2">
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-muted/60 border border-border">
            <button
              onClick={() => setTab("chats")}
              className={`press py-1.5 rounded-xl text-xs font-medium transition ${
                tab === "chats" ? "bg-gradient-primary text-primary-foreground shadow-glow" : "text-muted-foreground"
              }`}
            >
              {t("配對與訊息", "Matches & Chats")} ({visibleMatches.length})
            </button>
            <button
              onClick={() => setTab("likes")}
              className={`press py-1.5 rounded-xl text-xs font-medium transition flex items-center justify-center gap-1 ${
                tab === "likes" ? "bg-gradient-primary text-primary-foreground shadow-glow" : "text-muted-foreground"
              }`}
            >
              <Heart className="h-3 w-3" /> {t("誰喜歡了我", "Likes You")} ({visibleAdmirers.length})
            </button>
          </div>
        </div>

        {tab === "likes" ? (
          <div className="flex-1 overflow-y-auto px-5 pt-2 pb-[88px] space-y-4">
            {plan === "Free" && visibleAdmirers.length > 0 && (
              <div className="rounded-2xl bg-gradient-to-r from-amber-400/20 via-primary/20 to-accent/20 border border-amber-300/40 p-4 flex items-center gap-3 animate-slide-down">
                <Crown className="h-6 w-6 text-amber-300 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold">
                    {t(`有 ${visibleAdmirers.length} 位朋友偷偷喜歡了你`, `${visibleAdmirers.length} people already liked you`)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {t("升級 Basic 看前 5 位，Premium 全部解鎖", "Upgrade to Basic (5) or Premium (all)")}
                  </p>
                </div>
                <Link
                  to="/membership"
                  className="ripple press shrink-0 px-3 py-1.5 rounded-full bg-gradient-primary text-primary-foreground text-[11px] font-bold"
                >
                  {t("升級解鎖", "Unlock")}
                </Link>
              </div>
            )}

            {visibleAdmirers.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <div className="text-4xl">✨</div>
                <p className="text-sm font-medium">{t("目前沒有新的喜歡通知", "No pending likes right now")}</p>
                <p className="text-xs text-muted-foreground">
                  {t("去探索滑卡或啟動 Boost 吸引更多人吧", "Swipe in Discover or activate Boost to attract more")}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {visibleAdmirers.map((p, idx) => {
                  const unlocked = idx < revealLimit;
                  const vibeScore = computeVibeBreakdown(p, {
                    myTags,
                    myMbti: mbti,
                    myCity: city,
                    weights: preferenceWeights,
                  }).score;
                  return (
                    <div
                      key={p.id}
                      className="relative rounded-3xl overflow-hidden glass border border-border shadow-card animate-slide-up"
                    >
                      <div className="relative aspect-[3/4]">
                        <img
                          src={p.photo}
                          alt={p.name}
                          className={`w-full h-full object-cover transition ${
                            unlocked ? "" : "blur-lg scale-110 brightness-75"
                          }`}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                        <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-black/55 backdrop-blur border border-white/15 text-primary-glow font-semibold">
                          <Sparkles className="h-2.5 w-2.5" /> {vibeScore}% {t("同頻", "Match")}
                        </span>
                        {!unlocked && (
                          <Link
                            to="/membership"
                            className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-white p-3 text-center"
                          >
                            <span className="h-10 w-10 rounded-full bg-black/50 backdrop-blur grid place-items-center border border-white/20">
                              <Lock className="h-4 w-4 text-amber-300" />
                            </span>
                            <span className="text-[11px] font-semibold">
                              {t("升級查看", "Upgrade to view")}
                            </span>
                          </Link>
                        )}
                        <div className="absolute bottom-2.5 inset-x-3 text-white">
                          <p className="text-sm font-bold flex items-center gap-1 truncate">
                            <span>{unlocked ? `${tx(p.name)} · ${p.age}` : "??? · ??"}</span>
                            {unlocked && p.verified && <BadgeCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
                          </p>
                          <p className="text-[10px] text-white/75 truncate">
                            {unlocked ? `${tx(p.city)} · ${p.mbti}` : t("喜歡了你 💜", "Liked you 💜")}
                          </p>
                        </div>
                      </div>
                      {unlocked && (
                        <div className="p-2 flex gap-1.5">
                          <button
                            onClick={() => {
                              dismissAdmirer(p.id);
                              if (authMode === "supabase" && cloudUserId && !p.id.startsWith("p")) {
                                recordCloudSwipe(cloudUserId, p.id, "pass", "normal").catch(() => {});
                              }
                            }}
                            aria-label={t("略過", "Pass")}
                            className="press h-9 w-9 rounded-xl border border-border grid place-items-center text-rose hover:bg-rose/10"
                          >
                            <X className="h-4 w-4" />
                          </button>
                          <button
                            onClick={async () => {
                              acceptAdmirer(p.id);
                              if (authMode === "supabase" && cloudUserId && !p.id.startsWith("p")) {
                                await recordCloudSwipe(cloudUserId, p.id, "like", "normal");
                                const mId = await ensureCloudMatch(cloudUserId, p.id);
                                if (mId) setMatchId(p.id, mId);
                              }
                              toast.success(t(`💞 已與 ${p.name} 配對成功！`, `💞 Matched with ${tx(p.name)}!`));
                              nav(`/chat/${p.id}`);
                            }}
                            className="ripple press flex-1 h-9 rounded-xl bg-gradient-primary text-primary-foreground text-xs font-bold flex items-center justify-center gap-1"
                          >
                            <Heart className="h-3.5 w-3.5" /> {t("立即配對", "Match")}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : visibleMatches.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center px-8 text-center pb-[88px] animate-pop-in">
            <div className="text-5xl mb-3">💜</div>
            <p className="font-bold text-base">{t("還沒有配對中的朋友", "No active matches yet")}</p>
            <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
              {t("去探索滑卡認識新朋友，或調整隱私與封鎖設定", "Swipe in Discover to meet new friends, or check your privacy settings")}
            </p>
            <Link
              to="/discover"
              className="ripple press mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-primary text-primary-foreground text-xs font-bold shadow-glow"
            >
              <Compass className="h-4 w-4" /> {t("前往探索", "Go to Discover")}
            </Link>
          </div>
        ) : (
          <>
            <section className="px-5 pt-1 animate-slide-up">
              <h2 className="text-sm font-medium text-muted-foreground mb-2">{tx("最新配對")}</h2>
              <div className="flex gap-3 overflow-x-auto no-scrollbar py-2 -mx-5 px-5">
                {visibleMatches.slice(0, 8).map(({ person, blindLocked, warmthInfo }, i) => {
                  const railOnline =
                    !blindLocked &&
                    isPersonVisibleOnline(person.id, onlineByUserId, privacy, authMode);
                  return (
                    <div key={person.id} style={{ animationDelay: `${i * 60}ms` }} className="shrink-0 w-20 text-center animate-tag-bounce">
                      <Link to={`/people/${person.id}`} className="press block">
                        <div className="relative aspect-square">
                          <div
                            className={`relative h-full w-full rounded-2xl overflow-hidden bg-gradient-to-br ${person.color} shadow-soft hover-lift ${
                              railOnline ? "ring-2 ring-success/80 ring-offset-2 ring-offset-background" : ""
                            }`}
                          >
                            <img
                              src={person.photo}
                              alt={person.name}
                              loading="lazy"
                              className={`absolute inset-0 w-full h-full object-cover transition ${blindLocked ? "blur-md scale-110" : ""}`}
                            />
                            {blindLocked && (
                              <span className="absolute inset-0 grid place-items-center text-2xl bg-black/25">🎭</span>
                            )}
                          </div>
                          <div className="absolute -bottom-1 -right-1 z-10">
                            <WarmthRing
                              value={warmthInfo.value}
                              heated={warmthInfo.heated}
                              size={28}
                              stroke={3}
                            />
                          </div>
                        </div>
                        <p className="mt-2 text-xs truncate flex items-center justify-center gap-0.5">
                          <span className="truncate">{blindLocked ? tx("神秘人") : tx(person.name)}</span>
                          {!blindLocked && person.verified && (
                            <BadgeCheck className="h-3 w-3 text-sky-400 shrink-0" />
                          )}
                        </p>
                      </Link>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="flex-1 overflow-y-auto px-5 mt-3 pb-[88px]">
              <div className="space-y-2 mb-3">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("搜尋配對或對話…", "Search matches or messages…")}
                    className="w-full h-9 pl-9 pr-8 rounded-full bg-input/90 border border-border text-xs outline-none focus:border-primary"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={t("清除搜尋", "Clear search")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-muted-foreground shrink-0">{tx("訊息")}</h2>
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                    {(
                      [
                        ["all", t("全部", "All")],
                        ["unread", t("未讀", "Unread")],
                        ["online", t("線上中", "Online")],
                        ["blind", t("盲聊", "Blind")],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setChatFilter(k)}
                        className={`press px-2.5 py-0.5 rounded-full text-[11px] border transition ${
                          chatFilter === k
                            ? "bg-primary/20 border-primary text-primary-glow font-medium"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {filteredMatches.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  {t("找不到符合條件的對話 ✨", "No matching conversations ✨")}
                </div>
              ) : (
                <ul className="space-y-1">
                  {filteredMatches.map(({ m, person, lastMsg, latestAt, remainHours, blindLocked }, i) => {
                  const preview = lastMsg ? tx(lastMsg.text) : t("配對成功，打聲招呼吧 👋", "Matched! Say hello 👋");
                  const isOnline = isPersonVisibleOnline(
                    person.id,
                    onlineByUserId,
                    privacy,
                    authMode,
                  );
                  const partnerPresence = canBroadcastPresence(privacy)
                    ? onlineByUserId[person.id]
                    : undefined;
                  const partnerMatchId = matchIdByPerson[person.id];
                  const activeHere =
                    !partnerPresence?.activeMatchId ||
                    !partnerMatchId ||
                    partnerPresence.activeMatchId === partnerMatchId;
                  const isTypingNow = activeHere && partnerPresence?.status === "typing";
                  const isRecordingNow =
                    activeHere && partnerPresence?.status === "recording";

                  return (
                    <li key={person.id} style={{ animationDelay: `${i * 50}ms` }} className="animate-slide-up">
                      <div
                        onClick={() => nav(`/chat/${person.id}`)}
                        className="cursor-pointer press flex items-center gap-3 p-3 rounded-2xl hover:bg-primary/10 transition"
                      >
                        <Link
                          to={`/people/${person.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="relative h-12 w-12 press shrink-0"
                        >
                          <div className={`relative h-full w-full rounded-full overflow-hidden bg-gradient-to-br ${person.color}`}>
                            <img
                              src={person.photo}
                              alt={person.name}
                              loading="lazy"
                              className={`absolute inset-0 w-full h-full object-cover ${blindLocked ? "blur-sm scale-110" : ""}`}
                            />
                            {blindLocked && <span className="absolute inset-0 grid place-items-center text-base">🎭</span>}
                          </div>
                          {isOnline && (
                            <span
                              data-testid={`matches-online-dot-${person.id}`}
                              className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-success border-2 border-background animate-pulse-dot z-10"
                            />
                          )}
                        </Link>
                        <Link to={`/chat/${person.id}`} className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-medium truncate flex items-center gap-1.5">
                              <span>{blindLocked ? tx("神秘人") : tx(person.name)}</span>
                              {!blindLocked && person.verified && (
                                <BadgeCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                              )}
                              {blindLocked && <span className="text-xs">🎭</span>}
                              {m.extended && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/20 text-primary-glow">
                                  {t("已延長", "Extended")}
                                </span>
                              )}
                              {m.capsuleRescued && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300">
                                  ⏳ +12h
                                </span>
                              )}
                            </p>
                            <span className="text-[11px] text-muted-foreground shrink-0">
                              {formatRelativeTime(latestAt, lang)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                isRecordingNow || isTypingNow
                                  ? "text-emerald-400 font-medium"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {isRecordingNow
                                ? t("🎤 正在錄音中…", "🎤 Recording…")
                                : isTypingNow
                                  ? t("✍️ 正在輸入中…", "✍️ Typing…")
                                  : preview}
                            </p>
                            <span
                              className={`shrink-0 text-[10px] flex items-center gap-0.5 ${
                                remainHours < 4 ? "text-rose font-semibold" : "text-warning"
                              }`}
                            >
                              <Clock className="h-3 w-3" />{" "}
                              {remainHours < 4 && !m.capsuleRescued
                                ? t(`${remainHours}h · 膠囊可救`, `${remainHours}h · Rescue`)
                                : `${remainHours}h`}
                            </span>
                          </div>
                        </Link>
                        {m.unread > 0 && (
                          <span className="h-5 min-w-[20px] px-1 rounded-full bg-primary text-[10px] font-bold text-primary-foreground grid place-items-center animate-pop-in">
                            {m.unread}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
                </ul>
              )}
            </section>
          </>
        )}

        <TabBar />
      </div>
    </PhoneShell>
  );
}
