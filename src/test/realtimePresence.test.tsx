import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { CloudSyncProvider } from "@/components/CloudSyncProvider";
import Chat from "@/pages/Chat";
import Discover from "@/pages/Discover";
import Matches from "@/pages/Matches";
import { supabase } from "@/integrations/supabase/client";
import { PEOPLE, type Person } from "@/lib/mock";
import { useApp } from "@/lib/store";

describe("Realtime Presence & Incremental Sync Privacy/UI", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollTo) {
      HTMLElement.prototype.scrollTo = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("CloudSyncProvider untracks Presence when incognito or showOnline=false, and tracks when enabled", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-key");

    const trackMock = vi.fn().mockResolvedValue("ok");
    const untrackMock = vi.fn().mockResolvedValue("ok");
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { user: { id: "me-uuid", email: "me@purcc.app" } } },
      error: null,
    } as never);
    vi.spyOn(supabase.auth, "onAuthStateChange").mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as never);
    vi.spyOn(supabase, "channel").mockImplementation(() => {
      const ch = {
        on: vi.fn(() => ch),
        subscribe: vi.fn(() => ch),
        unsubscribe: vi.fn().mockResolvedValue("ok"),
        track: trackMock,
        untrack: untrackMock,
        presenceState: vi.fn(() => ({})),
      };
      return ch as never;
    });
    vi.spyOn(supabase, "removeChannel").mockResolvedValue("ok" as never);

    useApp.getState().setCloudSession({ id: "me-uuid", email: "me@purcc.app" });
    useApp.getState().updatePrivacy({ showOnline: true, incognito: true });

    const { unmount } = render(<CloudSyncProvider />);

    await waitFor(() => expect(untrackMock).toHaveBeenCalled());
    expect(trackMock).not.toHaveBeenCalled();

    // Disable incognito -> track() broadcasts online status
    act(() => {
      useApp.getState().updatePrivacy({ incognito: false });
    });
    await waitFor(() => expect(trackMock).toHaveBeenCalledTimes(1));

    // Toggle showOnline off -> untrack() is called again
    act(() => {
      useApp.getState().updatePrivacy({ showOnline: false });
    });
    await waitFor(() => expect(untrackMock).toHaveBeenCalledTimes(2));
    unmount();
  });

  it("Chat displays partner typing/recording indicators & read receipts, and hides presence under incognito", async () => {
    const now = Date.now();
    const cloudPartner: Person = {
      ...PEOPLE[0],
      id: "partner-uuid-live",
      name: "LunaLive",
    };

    useApp.getState().setCloudSession({ id: "me-uuid", email: "me@purcc.app" });
    useApp.getState().hydrateFromCloud({
      people: [cloudPartner],
      matchIdByPerson: { "partner-uuid-live": "match-live-1" },
      matches: [
        {
          personId: "partner-uuid-live",
          matchedAt: now - 3600_000,
          expiresAt: now + 20 * 3600_000,
          unread: 0,
        },
      ],
      messagesByPerson: {
        "partner-uuid-live": [
          { id: "m-read-1", text: "哈囉", mine: true, read: true, createdAt: now - 5000 },
        ],
      },
    });
    useApp.getState().setOnlineByUserId({
      "partner-uuid-live": {
        userId: "partner-uuid-live",
        status: "typing",
        activeMatchId: "match-live-1",
        updatedAt: now,
      },
    });

    render(
      <MemoryRouter initialEntries={["/chat/partner-uuid-live"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("chat-online-dot")).toBeInTheDocument();
      expect(screen.getByTestId("chat-presence-status").textContent).toContain("正在輸入…");
      expect(screen.getByTestId("chat-live-activity-bubble")).toBeInTheDocument();
      expect(screen.getByText("已讀 ✓✓")).toBeInTheDocument();
    });

    // Switch partner to recording
    act(() => {
      useApp.getState().setOnlineByUserId({
        "partner-uuid-live": {
          userId: "partner-uuid-live",
          status: "recording",
          activeMatchId: "match-live-1",
          updatedAt: now + 1000,
        },
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("chat-presence-status").textContent).toContain("正在錄音 🎤");
      expect(screen.getByText(/正在錄音中/)).toBeInTheDocument();
    });

    // Enable incognito -> hides both online dot and partner live typing/recording
    act(() => {
      useApp.getState().updatePrivacy({ incognito: true });
    });
    await waitFor(() => {
      expect(screen.queryByTestId("chat-online-dot")).not.toBeInTheDocument();
      expect(screen.getByTestId("chat-presence-status").textContent).toContain("隱身中");
      expect(screen.queryByTestId("chat-live-activity-bubble")).not.toBeInTheDocument();
    });
  });

  it("Discover and Matches show live online/typing cues and respect privacy settings", async () => {
    const now = Date.now();
    const onlineCloud: Person = {
      ...PEOPLE[0],
      id: "uuid-online-top",
      name: "SkyOnline",
      tags: ["咖啡控", "攝影"],
      warmth: 96,
      trust: 98,
    };

    useApp.getState().setCloudSession({ id: "me-uuid", email: "me@purcc.app" });
    useApp.getState().hydrateFromCloud({
      people: [onlineCloud],
      matchIdByPerson: { "uuid-online-top": "m-top" },
      matches: [
        {
          personId: "uuid-online-top",
          matchedAt: now - 3600_000,
          expiresAt: now + 18 * 3600_000,
          unread: 0,
        },
      ],
    });
    for (const p of PEOPLE) {
      useApp.getState().recordSwipe(p.id, "pass");
    }
    useApp.getState().setOnlineByUserId({
      "uuid-online-top": {
        userId: "uuid-online-top",
        status: "typing",
        activeMatchId: "m-top",
        updatedAt: now,
      },
    });

    const { unmount } = render(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("discover-online-badge")).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter>
        <Matches />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("matches-online-dot-uuid-online-top")).toBeInTheDocument();
    expect(screen.getByText(/正在輸入中/)).toBeInTheDocument();

    act(() => {
      useApp.getState().updatePrivacy({ showOnline: false });
    });
    await waitFor(() => {
      expect(screen.queryByTestId("matches-online-dot-uuid-online-top")).not.toBeInTheDocument();
      expect(screen.queryByText(/正在輸入中/)).not.toBeInTheDocument();
    });
  });
});
