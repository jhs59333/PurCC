import { useLang, useT, useTx } from "@/lib/i18n";
import { compressImageToDataUrl, formatRelativeTime } from "@/lib/imageUpload";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PhoneShell } from "@/components/PhoneShell";
import { TabBar } from "@/components/TabBar";
import { AppHeader } from "@/components/AppHeader";
import { useApp } from "@/lib/store";
import {
  addCloudPostComment,
  createCloudPost,
  fetchCloudPosts,
  toggleCloudPostLike,
  uploadMediaToStorage,
} from "@/lib/backend";
import { toast } from "sonner";
import {
  Heart,
  ImagePlus,
  MessageCircle,
  MessageCircleHeart,
  Plus,
  Send,
  X,
} from "lucide-react";

const ACTIVITY_TAGS = ["喝咖啡", "攝影", "旅行", "連線寫 code", "看展", "爬山", "美食"];

export default function Community() {
  const tx = useTx();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const nav = useNavigate();

  const {
    authMode,
    cloudUserId,
    posts,
    blocked,
    addPost,
    toggleLikePost,
    addCommentToPost,
    setPostsFromCloud,
  } = useApp();

  const [filterTag, setFilterTag] = useState<string>("ALL");
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftTag, setDraftTag] = useState<string | undefined>(undefined);
  const [draftImage, setDraftImage] = useState<string | undefined>(undefined);

  const [activeCommentsPostId, setActiveCommentsPostId] = useState<string | null>(null);
  const [commentInput, setCommentInput] = useState("");
  const imgInputRef = useRef<HTMLInputElement>(null);

  const visiblePosts = posts.filter((p) => {
    if (p.authorId && blocked.includes(p.authorId)) return false;
    if (filterTag !== "ALL" && p.activityTag !== filterTag) return false;
    return true;
  });

  const activePost = activeCommentsPostId
    ? posts.find((p) => p.id === activeCommentsPostId) ?? null
    : null;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
        url = await compressImageToDataUrl(file, 560, 0.78);
      }
      setDraftImage(url);
    } catch {
      toast.error(t("圖片讀取失敗，請換一張試試", "Could not load image"));
    }
  };

  const publish = async () => {
    if (!draft.trim() && !draftImage) return;
    const textVal = draft.trim() || (draftTag ? `#${draftTag}` : "📸");
    if (authMode === "supabase" && cloudUserId) {
      try {
        await createCloudPost(cloudUserId, {
          text: textVal,
          activityTag: draftTag,
          imageUrl: draftImage,
        });
        const fresh = await fetchCloudPosts(cloudUserId);
        setPostsFromCloud(fresh);
      } catch {
        addPost({ text: textVal, activityTag: draftTag, imageUrl: draftImage });
      }
    } else {
      addPost({
        text: textVal,
        activityTag: draftTag,
        imageUrl: draftImage,
      });
    }
    setDraft("");
    setDraftTag(undefined);
    setDraftImage(undefined);
    setComposing(false);
    toast.success(t("已發布到廣場 ✨", "Posted to Feed ✨"));
  };

  const handleToggleLike = (p: (typeof posts)[number]) => {
    const nextLiked = !p.liked;
    toggleLikePost(p.id);
    if (
      authMode === "supabase" &&
      cloudUserId &&
      !p.id.startsWith("po") &&
      !p.id.startsWith("post_")
    ) {
      toggleCloudPostLike(p.id, cloudUserId, nextLiked).catch(() => {});
    }
  };

  const submitComment = async () => {
    if (!activePost || !commentInput.trim()) return;
    const val = commentInput.trim();
    addCommentToPost(activePost.id, val);
    setCommentInput("");
    if (
      authMode === "supabase" &&
      cloudUserId &&
      !activePost.id.startsWith("po") &&
      !activePost.id.startsWith("post_")
    ) {
      addCloudPostComment(activePost.id, cloudUserId, val).catch(() => {});
    }
  };

  const startDmFromPost = (p: (typeof posts)[number]) => {
    if (!p.authorId) return;
    const starter =
      lang === "en"
        ? `Hey ${tx(p.author)}! Saw your post — counts me in ✨`
        : `嗨 ${p.author}！看到你的動態好有感覺 ✨`;
    nav(`/chat/${p.authorId}`, {
      state: {
        draft: starter,
        postQuote: { postId: p.id, author: p.author, text: p.text },
      },
    });
  };

  return (
    <PhoneShell>
      <div className="relative h-full flex flex-col">
        <AppHeader title={t("廣場", "Feed")} />

        {/* 活動標籤篩選列 */}
        <div className="px-5 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setFilterTag("ALL")}
            className={`press shrink-0 px-3 py-1 rounded-full text-xs border transition ${
              filterTag === "ALL"
                ? "bg-gradient-primary text-primary-foreground border-transparent shadow-glow"
                : "border-border text-muted-foreground"
            }`}
          >
            {t("全部", "All")}
          </button>
          {ACTIVITY_TAGS.map((tag) => (
            <button
              key={tag}
              onClick={() => setFilterTag(tag === filterTag ? "ALL" : tag)}
              className={`press shrink-0 px-3 py-1 rounded-full text-xs border transition ${
                filterTag === tag
                  ? "bg-primary/25 border-primary text-primary-glow"
                  : "border-border text-muted-foreground"
              }`}
            >
              {tx(tag)}
            </button>
          ))}
        </div>

        {/* 發文區 */}
        <div className="px-5 pb-2">
          {composing ? (
            <div className="rounded-2xl glass-strong p-3.5 animate-slide-down border border-primary/40 space-y-2.5">
              <textarea
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={tx("今天有什麼想分享？")}
                className="w-full bg-transparent outline-none resize-none text-sm min-h-[72px]"
              />
              {draftImage && (
                <div className="relative rounded-xl overflow-hidden max-h-44">
                  <img src={draftImage} alt="preview" className="w-full h-40 object-cover" />
                  <button
                    type="button"
                    onClick={() => setDraftImage(undefined)}
                    className="press absolute top-2 right-2 h-6 w-6 rounded-full bg-black/65 text-white grid place-items-center"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {ACTIVITY_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setDraftTag(draftTag === tag ? undefined : tag)}
                    className={`press shrink-0 text-[11px] px-2.5 py-0.5 rounded-full border ${
                      draftTag === tag
                        ? "bg-primary/25 border-primary text-primary-glow"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    #{tx(tag)}
                  </button>
                ))}
              </div>
              <input
                ref={imgInputRef}
                type="file"
                accept="image/*"
                onChange={handleImagePick}
                className="hidden"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => imgInputRef.current?.click()}
                  className="press text-xs px-3 py-1.5 rounded-full border border-border text-muted-foreground flex items-center gap-1 hover:border-primary/50"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-primary" /> {t("加圖片", "Photo")}
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setComposing(false);
                      setDraftImage(undefined);
                      setDraftTag(undefined);
                    }}
                    className="press text-xs px-3 py-1.5 rounded-full text-muted-foreground"
                  >
                    {tx("取消")}
                  </button>
                  <button
                    onClick={publish}
                    className="ripple press text-xs px-4 py-1.5 rounded-full bg-gradient-primary text-primary-foreground font-medium flex items-center gap-1"
                  >
                    <Send className="h-3 w-3" /> {tx("發布")}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setComposing(true)}
              className="ripple press w-full rounded-full glass border border-primary/30 px-4 py-3 text-sm text-muted-foreground text-left flex items-center gap-2 hover-lift"
            >
              <Plus className="h-4 w-4 text-primary" /> {tx("分享你的此刻…")}
            </button>
          )}
        </div>

        {/* 貼文列表 */}
        <div className="flex-1 overflow-y-auto px-5 pb-[88px] space-y-3">
          {visiblePosts.length === 0 && (
            <div className="py-14 text-center text-xs text-muted-foreground">
              {t("這個話題暫時還沒有貼文，當第一個分享的人吧 💜", "No posts in this tag yet — be the first to share 💜")}
            </div>
          )}
          {visiblePosts.map((p, i) => (
            <article
              key={p.id}
              style={{ animationDelay: `${i * 60}ms` }}
              className="animate-slide-up rounded-3xl glass border border-border p-4 hover:border-primary/40 transition"
            >
              <header className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!p.authorId}
                  onClick={() => p.authorId && nav(`/people/${p.authorId}`)}
                  className="press flex items-center gap-3 text-left flex-1 min-w-0 disabled:cursor-default"
                >
                  <div className="h-10 w-10 rounded-full bg-gradient-warm grid place-items-center text-lg shrink-0">
                    {p.avatar}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{tx(p.author)}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatRelativeTime(p.createdAt, lang)}
                    </p>
                  </div>
                </button>
                {p.activityTag && (
                  <span className="shrink-0 text-[10px] px-2.5 py-0.5 rounded-full bg-primary/15 text-primary-glow border border-primary/30">
                    #{tx(p.activityTag)}
                  </span>
                )}
              </header>

              <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap">{tx(p.text)}</p>

              {p.imageUrl ? (
                <div className="mt-3 rounded-2xl overflow-hidden max-h-60">
                  <img src={p.imageUrl} alt="post" className="w-full h-full object-cover" />
                </div>
              ) : (
                i % 2 === 0 &&
                !p.id.startsWith("post_") && (
                  <div className="mt-3 aspect-[4/3] rounded-2xl bg-gradient-to-br from-primary/30 via-accent/30 to-pink-300/20 grid place-items-center text-4xl">
                    {["🌅", "☕️", "🎨", "🌙"][i % 4]}
                  </div>
                )
              )}

              <footer className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
                <button onClick={() => handleToggleLike(p)} className="press flex items-center gap-1.5 group">
                  <Heart
                    className={`h-4 w-4 transition ${
                      p.liked ? "fill-rose text-rose scale-125 animate-pop-in" : "group-hover:text-rose"
                    }`}
                  />
                  <span className={p.liked ? "text-rose" : ""}>{p.likes}</span>
                </button>
                <button
                  onClick={() => setActiveCommentsPostId(p.id)}
                  className="press flex items-center gap-1.5 hover:text-foreground"
                >
                  <MessageCircle className="h-4 w-4" /> {p.commentsList.length}
                </button>
                {p.authorId && (
                  <button
                    onClick={() => startDmFromPost(p)}
                    className="press ml-auto flex items-center gap-1 text-primary-glow px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 hover:bg-primary/25"
                  >
                    <MessageCircleHeart className="h-3.5 w-3.5" /> {t("私訊搭話", "Reply in DM")}
                  </button>
                )}
              </footer>
            </article>
          ))}
        </div>
        <TabBar />

        {/* 留言抽屜 */}
        {activePost && (
          <div
            className="absolute inset-0 z-50 bg-background/70 backdrop-blur-sm flex items-end"
            onClick={() => setActiveCommentsPostId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[82%] flex flex-col rounded-t-3xl bg-card border-t border-border p-5 space-y-3 animate-slide-up"
            >
              <div className="flex items-center justify-between">
                <p className="font-bold text-sm">
                  {t("留言", "Comments")} ({activePost.commentsList.length})
                </p>
                <button onClick={() => setActiveCommentsPostId(null)} className="press">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {activePost.commentsList.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    {t("還沒有留言，留一句溫暖的話吧 💜", "No comments yet — say something nice 💜")}
                  </p>
                ) : (
                  activePost.commentsList.map((c) => (
                    <div key={c.id} className="flex items-start gap-2.5 rounded-2xl glass border border-border p-3">
                      <div className="h-8 w-8 rounded-full bg-gradient-warm grid place-items-center text-sm shrink-0">
                        {c.avatar}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium">{tx(c.author)}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {formatRelativeTime(c.createdAt, lang)}
                          </span>
                        </div>
                        <p className="text-xs text-foreground/90 mt-0.5">{c.text}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  value={commentInput}
                  onChange={(e) => setCommentInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submitComment()}
                  placeholder={t("寫下你的留言…", "Write a comment…")}
                  className="flex-1 h-10 px-4 rounded-full bg-input border border-border text-xs outline-none focus:border-primary"
                />
                <button
                  onClick={submitComment}
                  className="ripple press h-10 w-10 rounded-full bg-gradient-primary grid place-items-center shadow-glow"
                >
                  <Send className="h-4 w-4 text-primary-foreground" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}
