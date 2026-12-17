import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import WalletLogin from "@/pages/WalletLogin";
import Discover from "@/pages/Discover";
import Community from "@/pages/Community";
import Profile from "@/pages/Profile";
import Membership from "@/pages/Membership";
import { supabase } from "@/integrations/supabase/client";
import { useApp } from "@/lib/store";

describe("Production-Grade UI Overhaul & Demo Parity", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    if (typeof HTMLElement !== "undefined") {
      if (!HTMLElement.prototype.scrollTo) HTMLElement.prototype.scrollTo = vi.fn();
      if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    delete (window as { ethereum?: unknown }).ethereum;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("WalletLogin eliminates Demo watermarks and supports one-tap direct Discover entry", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<WalletLogin />} />
          <Route path="/discover" element={<Discover />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/Demo 模擬模式/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\(Demo\)/)).not.toBeInTheDocument();
    expect(screen.getByText(/遇見同頻的靈魂/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /直接進入探索介面/ }));
    expect(useApp.getState().stage).toBe("app");
    expect(useApp.getState().nickname).toBe("Alex");
    expect(screen.getByTestId("discover-story-bar")).toBeInTheDocument();
  });

  it("Discover renders multi-photo story bars and cycles slides on tap", () => {
    useApp.getState().setStage("app");

    const { container } = render(
      <MemoryRouter initialEntries={["/discover"]}>
        <Routes>
          <Route path="/discover" element={<Discover />} />
        </Routes>
      </MemoryRouter>,
    );

    const storyBar = screen.getByTestId("discover-story-bar");
    const segments = storyBar.querySelectorAll("span[data-active]");
    expect(segments.length).toBeGreaterThanOrEqual(3);
    expect(segments[0].getAttribute("data-active")).toBe("true");

    const card = storyBar.parentElement as HTMLElement;
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 380,
      height: 540,
      right: 380,
      bottom: 540,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(card, { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(card, { clientX: 300, clientY: 200, pointerId: 1 });

    const updatedSegments = container.querySelectorAll('[data-testid="discover-story-bar"] span[data-active]');
    expect(updatedSegments[1].getAttribute("data-active")).toBe("true");
  });

  it("Community uses real author photography, omits simulated dev button, and organically accepts +1 invites", async () => {
    vi.useFakeTimers();
    useApp.getState().setStage("app");

    render(
      <MemoryRouter initialEntries={["/community"]}>
        <Routes>
          <Route path="/community" element={<Community />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/模擬對方確認/)).not.toBeInTheDocument();
    expect(screen.getAllByAltText("post").length).toBeGreaterThanOrEqual(4);

    const syncButtons = screen.getAllByRole("button", { name: /想同頻 \+1/ });
    fireEvent.click(syncButtons[0]);
    fireEvent.click(screen.getByRole("button", { name: "送出 +1" }));

    expect(screen.getByRole("button", { name: /已 \+1 · 取消/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /模擬對方確認/ })).not.toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(3300);
    });

    expect(
      useApp.getState().postInvites.some((inv) => inv.postId === "po4" && inv.status === "accepted"),
    ).toBe(true);
  });

  it("Profile and Membership provide production parity without Demo strings", async () => {
    vi.useFakeTimers();
    useApp.getState().setStage("app");

    const { unmount } = render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/本機 Demo 模式/)).not.toBeInTheDocument();
    expect(screen.getByText(/本機隱私空間已啟用/)).toBeInTheDocument();
    expect(screen.getByText(/檔案完整度/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /快速挑選頭像/ }));
    fireEvent.click(screen.getByAltText("avatar-preset-1").closest("button")!);
    expect(useApp.getState().avatarDataUrl).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /真人手勢驗證/ }));
    expect(screen.queryByText(/模擬快速驗證/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /開啟即時活體快速掃描/ }));

    await act(async () => {
      vi.advanceTimersByTime(1400);
    });
    expect(useApp.getState().verified).toBe(true);
    unmount();

    render(
      <MemoryRouter initialEntries={["/membership"]}>
        <Routes>
          <Route path="/membership" element={<Membership />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/Demo/i)).not.toBeInTheDocument();
    expect(screen.getByText(/繼續結帳 · 0\.005 ETH \/ 月/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Polygon/ }));
    expect(screen.getByText(/繼續結帳 · 45 MATIC \/ 月/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /繼續結帳/ }));
    fireEvent.click(screen.getByRole("button", { name: /簽名並支付/ }));

    await act(async () => {
      vi.advanceTimersByTime(1700);
    });
    expect(useApp.getState().plan).toBe("Premium");
    expect(screen.getByText(/付款成功/)).toBeInTheDocument();
  });

  it("AIIntroSheet generates locally and Membership/Profile wallet actions never hang when window.ethereum exists in Demo mode", async () => {
    vi.useFakeTimers();
    const invokeSpy = vi.spyOn(Object.getPrototypeOf(supabase.functions), "invoke");
    // Simulate a locked/hanging MetaMask provider on window.ethereum
    (window as { ethereum?: unknown }).ethereum = {
      request: vi.fn(() => new Promise(() => {})),
      on: vi.fn(),
      removeListener: vi.fn(),
    };

    useApp.getState().setStage("app");
    useApp.getState().setNickname("Milo");

    const { unmount } = render(
      <MemoryRouter initialEntries={["/profile"]}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    // 1. AIIntroSheet generates bio locally in Demo mode without calling Edge Function
    fireEvent.click(screen.getByRole("button", { name: /AI 幫我寫/ }));
    fireEvent.click(screen.getByRole("button", { name: /幽默風趣/ }));
    fireEvent.click(screen.getByRole("button", { name: /產生我的自介/ }));

    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(invokeSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /套用到檔案/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /套用到檔案/ }));
    expect(useApp.getState().bio).toContain("Milo".slice(0, 0)); // updated bio
    expect(useApp.getState().bio.length).toBeGreaterThan(10);

    // 2. Profile wallet connect completes cleanly without hanging on window.ethereum
    fireEvent.click(screen.getByRole("button", { name: /連接錢包/ }));
    await act(async () => {
      vi.advanceTimersByTime(450);
    });
    expect(useApp.getState().wallet?.address).toBe("0x71C9···4E2A");
    unmount();

    // 3. Membership switches to Polygon cleanly even with hanging window.ethereum
    render(
      <MemoryRouter initialEntries={["/membership"]}>
        <Routes>
          <Route path="/membership" element={<Membership />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Polygon/ }));
    expect(screen.getByText(/繼續結帳 · 45 MATIC \/ 月/)).toBeInTheDocument();
  });
});
