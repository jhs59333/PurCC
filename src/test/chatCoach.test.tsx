import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Chat from "@/pages/Chat";
import { WarmthRing } from "@/components/WarmthRing";
import { PEOPLE } from "@/lib/mock";
import { useApp } from "@/lib/store";
import { computeDynamicWarmth } from "@/lib/matching";

describe("Stage-aware Chat Coach, <4h Topic Capsule +12h Rescue & Dynamic WarmthRing", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollTo) {
      HTMLElement.prototype.scrollTo = vi.fn();
    }
  });

  it("renders '0 句破冰' stage badge when the user has not sent a message yet", async () => {
    useApp.getState().recordSwipe("p8", "like", { forceMatch: true });

    render(
      <MemoryRouter initialEntries={["/chat/p8"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    const badge = await screen.findByTestId("coach-stage-badge");
    expect(badge.textContent).toBe("0 句破冰");
  });

  it("renders '破除沉默' stage badge after dry incoming reply", async () => {
    // p2 in seeded demo data ends with mine: true then "❤️" (dry reply)
    render(
      <MemoryRouter initialEntries={["/chat/p2"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    const badge = await screen.findByTestId("coach-stage-badge");
    expect(badge.textContent).toBe("破除沉默");
  });

  it("shows floating SoulProfile Topic Capsule when <4h left and auto-extends +12h on send", async () => {
    const now = Date.now();
    const soonExpiry = now + 2 * 3600 * 1000;
    useApp.getState().setSoulProfile({
      favoriteTopics: "底片街拍",
      idealVibe: "輕鬆無壓",
      rhythm: "夜貓散步",
    });
    useApp.setState((s) => ({
      matches: s.matches.map((m) =>
        m.personId === "p3" ? { ...m, expiresAt: soonExpiry, capsuleRescued: false } : m,
      ),
    }));

    render(
      <MemoryRouter initialEntries={["/chat/p3"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    const bar = await screen.findByTestId("topic-capsule-bar");
    expect(bar).toBeInTheDocument();
    expect(screen.getByText(/送出免費續命 \+12h/)).toBeInTheDocument();

    const capsuleBtn = within(bar).getByRole("button", { name: /底片街拍/ });
    fireEvent.click(capsuleBtn);

    await waitFor(() => {
      const updated = useApp.getState().matches.find((m) => m.personId === "p3")!;
      expect(updated.capsuleRescued).toBe(true);
      expect(updated.expiresAt).toBeGreaterThanOrEqual(soonExpiry + 12 * 3600 * 1000 - 1000);
      expect(screen.queryByTestId("topic-capsule-bar")).not.toBeInTheDocument();
    });
  });

  it("WarmthRing renders heated value and +delta pill after mutual conversation rounds", () => {
    const person = PEOPLE[0];
    const now = Date.now();
    const warmth = computeDynamicWarmth(
      person.warmth,
      [
        { mine: false, createdAt: now - 5000 },
        { mine: true, createdAt: now - 4000 },
        { mine: false, createdAt: now - 3000 },
        { mine: true, createdAt: now - 2000 },
      ],
      { matchedAt: now - 6000 },
    );
    expect(warmth.heated).toBe(true);
    expect(warmth.delta).toBeGreaterThan(0);

    render(<WarmthRing value={warmth.value} heated={warmth.heated} delta={warmth.delta} />);
    expect(screen.getByText(String(warmth.value))).toBeInTheDocument();
    expect(screen.getByLabelText(`Warmth +${warmth.delta}`)).toBeInTheDocument();
  });
});
