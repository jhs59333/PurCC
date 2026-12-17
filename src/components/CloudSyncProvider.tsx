import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchCloudDiscoverData,
  fetchCloudMatchesAndMessages,
  fetchCloudMediaCapsules,
  fetchCloudPostInvites,
  fetchCloudPosts,
  fetchCloudProfile,
  fetchCloudReplyPaceSignals,
  isCloudConfigured,
  profileRowToPerson,
  subscribeToCloudFeed,
  subscribeToCloudMatches,
  subscribeToCloudPostInvites,
  subscribeToPresenceChannel,
} from "@/lib/backend";
import {
  canBroadcastPresence,
  useApp,
  type PlanTier,
  type PrivacySettings,
} from "@/lib/store";
import type { SoulProfile } from "@/lib/aiEngine";

async function syncAllForUser(userId: string, email: string) {
  const store = useApp.getState();
  store.setCloudSession({ id: userId, email });

  const [profile, discover, matchesBundle, posts, postInvites] = await Promise.all([
    fetchCloudProfile(userId),
    fetchCloudDiscoverData(userId),
    fetchCloudMatchesAndMessages(userId),
    fetchCloudPosts(userId),
    fetchCloudPostInvites(userId),
  ]);
  const capsulesByPerson = await fetchCloudMediaCapsules(
    userId,
    matchesBundle.matchIdByPerson,
  ).catch(() => ({}));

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
    trust: typeof profile?.trust === "number" ? profile.trust : undefined,
    walletAddress: profile?.wallet_address ?? undefined,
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
    postInvites,
    capsulesByPerson,
  });

  if (useApp.getState().stage === "wallet") {
    const hasProfileSetup = Boolean(profile?.nickname && (profile.tags?.length ?? 0) >= 3);
    useApp.getState().setStage(hasProfileSetup ? "app" : "onboarding");
  }
}

export function CloudSyncProvider() {
  const authMode = useApp((s) => s.authMode);
  const cloudUserId = useApp((s) => s.cloudUserId);
  const privacy = useApp((s) => s.privacy);
  const localChatActivity = useApp((s) => s.localChatActivity);
  const presenceRef = useRef<ReturnType<typeof subscribeToPresenceChannel> | null>(null);
  const inFlightSyncRef = useRef<string | null>(null);
  const lastSyncedRef = useRef<{ userId: string; at: number } | null>(null);

  useEffect(() => {
    if (!isCloudConfigured()) return;

    let mounted = true;
    const triggerSync = (userId: string, email: string) => {
      const now = Date.now();
      if (inFlightSyncRef.current === userId) return;
      if (
        lastSyncedRef.current &&
        lastSyncedRef.current.userId === userId &&
        now - lastSyncedRef.current.at < 2000
      ) {
        return;
      }
      inFlightSyncRef.current = userId;
      syncAllForUser(userId, email)
        .then(() => {
          lastSyncedRef.current = { userId, at: Date.now() };
        })
        .catch((e) => console.warn("Initial cloud sync warning:", e))
        .finally(() => {
          if (inFlightSyncRef.current === userId) {
            inFlightSyncRef.current = null;
          }
        });
    };

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const user = data.session?.user;
      if (user) {
        triggerSync(user.id, user.email ?? "");
      } else if (useApp.getState().authMode === "supabase") {
        lastSyncedRef.current = null;
        useApp.getState().setCloudSession(null);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      if (user) {
        triggerSync(user.id, user.email ?? "");
      } else if (useApp.getState().authMode === "supabase") {
        lastSyncedRef.current = null;
        useApp.getState().setCloudSession(null);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Incremental subscriptions for Community feed, Matches lifecycle, and Global Presence
  useEffect(() => {
    if (authMode !== "supabase" || !cloudUserId) {
      presenceRef.current = null;
      return;
    }

    const unsubFeed = subscribeToCloudFeed(cloudUserId, (delta) => {
      useApp.getState().applyCloudFeedDelta(delta);
    });

    const unsubMatches = subscribeToCloudMatches(cloudUserId, (ev) => {
      useApp.getState().applyCloudMatchEvent(ev);
      if (
        ev.type === "upsert" &&
        !useApp.getState().cloudPeople.some((p) => p.id === ev.partnerId)
      ) {
        fetchCloudProfile(ev.partnerId)
          .then((row) => {
            if (row) useApp.getState().mergeCloudProfile(profileRowToPerson(row));
          })
          .catch(() => {});
      }
    });

    const unsubPostInvites = subscribeToCloudPostInvites(cloudUserId, (ev) => {
      useApp.getState().applyCloudPostInviteEvent(ev);
      if (ev.type === "upsert") {
        const partnerId =
          ev.invite.requesterId === cloudUserId
            ? ev.invite.postAuthorId
            : ev.invite.requesterId;
        if (
          partnerId &&
          !useApp.getState().cloudPeople.some((p) => p.id === partnerId)
        ) {
          fetchCloudProfile(partnerId)
            .then((row) => {
              if (row) useApp.getState().mergeCloudProfile(profileRowToPerson(row));
            })
            .catch(() => {});
        }
      }
    });

    const presence = subscribeToPresenceChannel(cloudUserId, (onlineMap) => {
      useApp.getState().setOnlineByUserId(onlineMap);
    });
    presenceRef.current = presence;

    return () => {
      presenceRef.current = null;
      unsubFeed();
      unsubMatches();
      unsubPostInvites();
      presence.unsubscribe();
    };
  }, [authMode, cloudUserId]);

  // Privacy-guarded Presence broadcast: strictly honor privacy.showOnline & privacy.incognito
  useEffect(() => {
    if (authMode !== "supabase" || !cloudUserId || !presenceRef.current) return;
    if (!canBroadcastPresence(privacy)) {
      presenceRef.current.untrack();
      return;
    }
    presenceRef.current.track({
      status: localChatActivity.status,
      activeMatchId: localChatActivity.matchId,
      updatedAt: Date.now(),
    });
  }, [
    authMode,
    cloudUserId,
    privacy,
    localChatActivity.matchId,
    localChatActivity.status,
  ]);

  return null;
}
