import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchCloudDiscoverData,
  fetchCloudMatchesAndMessages,
  fetchCloudPosts,
  fetchCloudProfile,
  fetchCloudReplyPaceSignals,
  isCloudConfigured,
  subscribeToCloudFeed,
} from "@/lib/backend";
import { useApp, type PlanTier, type PrivacySettings } from "@/lib/store";
import type { SoulProfile } from "@/lib/aiEngine";

async function syncAllForUser(userId: string, email: string) {
  const store = useApp.getState();
  store.setCloudSession({ id: userId, email });

  const [profile, discover, matchesBundle, posts] = await Promise.all([
    fetchCloudProfile(userId),
    fetchCloudDiscoverData(userId),
    fetchCloudMatchesAndMessages(userId),
    fetchCloudPosts(userId),
  ]);

  const mergedPeopleMap = new Map(discover.people.map((p) => [p.id, p]));
  for (const p of matchesBundle.partnerProfiles) {
    if (!mergedPeopleMap.has(p.id)) mergedPeopleMap.set(p.id, p);
  }
  const replyPaceByPerson = await fetchCloudReplyPaceSignals(
    Array.from(mergedPeopleMap.keys()),
  ).catch(() => ({}));

  const soulObj =
    profile?.soul_profile &&
    typeof profile.soul_profile === "object" &&
    !Array.isArray(profile.soul_profile) &&
    Object.keys(profile.soul_profile).length >= 5
      ? (profile.soul_profile as unknown as SoulProfile)
      : undefined;

  const privacyObj =
    profile?.privacy &&
    typeof profile.privacy === "object" &&
    !Array.isArray(profile.privacy)
      ? ({
          showCity: true,
          showOnline: true,
          incognito: false,
          ...(profile.privacy as Record<string, boolean>),
        } as PrivacySettings)
      : undefined;

  useApp.getState().hydrateFromCloud({
    nickname: profile?.nickname || undefined,
    mbti: profile?.mbti?.trim() || undefined,
    city: profile?.city?.trim() || undefined,
    bio: profile?.bio || undefined,
    tags: profile?.tags?.length ? profile.tags : undefined,
    avatarDataUrl: profile?.avatar_url ?? undefined,
    photoUrls: profile?.photo_urls ?? undefined,
    verified: profile?.verified,
    verifiedAt: profile?.verified_at ? new Date(profile.verified_at).getTime() : null,
    plan: (profile?.plan as PlanTier) ?? undefined,
    planExpiresAt: profile?.plan_expires_at
      ? Math.floor(new Date(profile.plan_expires_at).getTime() / 1000)
      : null,
    soulProfile: soulObj,
    privacy: privacyObj,
    people: Array.from(mergedPeopleMap.values()),
    swiped: discover.swipedMap,
    blocked: discover.blockedIds,
    admirerIds: discover.admirerIds,
    matches: matchesBundle.matches,
    matchIdByPerson: matchesBundle.matchIdByPerson,
    messagesByPerson: matchesBundle.messagesByPerson,
    replyPaceByPerson,
    posts,
  });

  if (useApp.getState().stage === "wallet") {
    const hasProfileSetup = Boolean(profile?.nickname && (profile.tags?.length ?? 0) >= 3);
    useApp.getState().setStage(hasProfileSetup ? "app" : "onboarding");
  }
}

export function CloudSyncProvider() {
  const authMode = useApp((s) => s.authMode);
  const cloudUserId = useApp((s) => s.cloudUserId);

  useEffect(() => {
    if (!isCloudConfigured()) return;

    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const user = data.session?.user;
      if (user) {
        syncAllForUser(user.id, user.email ?? "").catch((e) =>
          console.warn("Initial cloud sync warning:", e),
        );
      } else if (useApp.getState().authMode === "supabase") {
        useApp.getState().setCloudSession(null);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      if (user) {
        syncAllForUser(user.id, user.email ?? "").catch((e) =>
          console.warn("Auth cloud sync warning:", e),
        );
      } else if (useApp.getState().authMode === "supabase") {
        useApp.getState().setCloudSession(null);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (authMode !== "supabase" || !cloudUserId) return;
    return subscribeToCloudFeed(() => {
      fetchCloudPosts(cloudUserId)
        .then((posts) => useApp.getState().setPostsFromCloud(posts))
        .catch(() => {});
    });
  }, [authMode, cloudUserId]);

  return null;
}
