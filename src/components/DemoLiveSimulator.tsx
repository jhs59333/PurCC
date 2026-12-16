import { useEffect } from "react";
import { canBroadcastPresence, useApp, type UserPresence } from "@/lib/store";

const DEMO_ACTIVE_IDS = ["p0", "p1", "p3", "p4", "p6", "p8"];

function buildDemoPresenceMap(tick: number): Record<string, UserPresence> {
  const now = Date.now();
  const map: Record<string, UserPresence> = {};
  for (let i = 0; i < DEMO_ACTIVE_IDS.length; i++) {
    const id = DEMO_ACTIVE_IDS[i];
    // Gently rotate one extra online status while keeping top matched partners mostly online
    if (i < 4 || (tick + i) % 2 === 0) {
      map[id] = {
        userId: id,
        status: "online",
        updatedAt: now,
      };
    }
  }
  return map;
}

/** Demo 模式下模擬自然的即時在線脈動，並嚴格遵守隱私設定 */
export function DemoLiveSimulator() {
  const authMode = useApp((s) => s.authMode);
  const stage = useApp((s) => s.stage);
  const privacy = useApp((s) => s.privacy);

  useEffect(() => {
    if (authMode !== "demo" || stage !== "app") return;
    if (!canBroadcastPresence(privacy)) {
      useApp.getState().setOnlineByUserId({});
      return;
    }

    let tick = 0;
    useApp.getState().setOnlineByUserId(buildDemoPresenceMap(tick));

    const timer = window.setInterval(() => {
      if (useApp.getState().authMode !== "demo") return;
      tick += 1;
      useApp.getState().setOnlineByUserId(buildDemoPresenceMap(tick));
    }, 22_000);

    return () => window.clearInterval(timer);
  }, [authMode, stage, privacy]);

  return null;
}
