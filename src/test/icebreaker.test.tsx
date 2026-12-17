import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Chat from "@/pages/Chat";
import { SyncIcebreakerCard } from "@/components/SyncIcebreakerCard";
import { PEOPLE } from "@/lib/mock";
import { useApp } from "@/lib/store";
import { simulatePartnerIcebreakerPick, type IcebreakerCardPayload } from "@/lib/aiEngine";

describe("Unified Sync Icebreaker Card Protocol (Zero-Msg, Blind 1/3, Blind 5 Reveal Summary)", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollTo) {
      HTMLElement.prototype.scrollTo = vi.fn();
    }
  });

  it("SyncIcebreakerCard flips in interactive mode and renders revealed side-by-side bubble mode", () => {
    const person = PEOPLE[0];
    const card: IcebreakerCardPayload = {
      version: 1,
      cardId: "card_unit_1",
      context: "zero_msg",
      question: "週末散步選哪邊？",
      optionA: "巷口手沖咖啡",
      optionB: "書店看展覽",
      revealed: false,
      source: "local",
      createdAt: Date.now(),
    };
    const expectedPartnerPick = simulatePartnerIcebreakerPick(person, card.cardId);
    const onReveal = vi.fn();

    const { rerender } = render(
      <SyncIcebreakerCard
        mode="interactive"
        card={card}
        person={person}
        demoRevealDelayMs={0}
        onReveal={onReveal}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /巷口手沖咖啡/ }));
    expect(onReveal).toHaveBeenCalledTimes(1);
    const revealed = onReveal.mock.calls[0][0] as IcebreakerCardPayload;
    expect(revealed.revealed).toBe(true);
    expect(revealed.myChoice).toBe("A");
    expect(revealed.partnerChoice).toBe(expectedPartnerPick);
    expect(revealed.aiCommentary).toContain("DELULU 點評");

    rerender(<SyncIcebreakerCard mode="bubble" card={revealed} partnerName={person.name} />);
    expect(screen.getByTestId("icebreaker-bubble-zero_msg")).toBeInTheDocument();
    expect(screen.getByText(/DELULU 點評/)).toBeInTheDocument();
  });

  it("Chat renders zero_msg Sync Icebreaker Card and persists revealed card bubble on flip", async () => {
    useApp.getState().recordSwipe("p8", "like", { forceMatch: true });

    render(
      <MemoryRouter initialEntries={["/chat/p8"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    const cardBox = await screen.findByTestId("sync-icebreaker-card-zero_msg");
    fireEvent.click(within(cardBox).getByRole("button", { name: /^A\./ }));

    await waitFor(
      () => {
        const msgs = useApp.getState().messagesByPerson["p8"] ?? [];
        const cardMsg = msgs.find((m) => m.cardPayload?.revealed);
        expect(cardMsg).toBeDefined();
        expect(cardMsg?.cardPayload?.myChoice).toBe("A");
        expect(screen.getByTestId("icebreaker-bubble-zero_msg")).toBeInTheDocument();
      },
      { timeout: 2000 },
    );
  });

  it("Chat triggers blind_1 at 0 msgs, blind_3 at 2 msgs, and renders BlindRevealModal summary on 5th Blind msg", async () => {
    useApp.getState().recordSwipe("p9", "like", {
      isBlind: true,
      mode: "blind",
      forceMatch: true,
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={["/chat/p9"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    // Blind #1 card appears at blindMessagesCount === 0
    const blind1 = await screen.findByTestId("sync-icebreaker-card-blind_1");
    expect(blind1).toBeInTheDocument();
    fireEvent.click(within(blind1).getByRole("button", { name: /^A\./ }));

    await waitFor(
      () => {
        const m = useApp.getState().matches.find((x) => x.personId === "p9")!;
        expect(m.blindMessagesCount).toBe(1);
        expect(screen.getByTestId("icebreaker-bubble-blind_1")).toBeInTheDocument();
      },
      { timeout: 2000 },
    );

    // Send 2nd Blind message -> blindMessagesCount === 2 -> triggers blind_3 card
    act(() => {
      useApp.getState().addMessage("p9", { text: "第 2 句 Blind", mine: true });
    });
    rerender(
      <MemoryRouter initialEntries={["/chat/p9"]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    );

    const blind3 = await screen.findByTestId("sync-icebreaker-card-blind_3");
    expect(blind3).toBeInTheDocument();

    // Send messages 3, 4 via store, then send 5th through Chat UI input to open BlindRevealModal
    act(() => {
      useApp.getState().addMessage("p9", { text: "第 3 句", mine: true });
      useApp.getState().addMessage("p9", { text: "第 4 句", mine: true });
    });

    const input = screen.getByPlaceholderText("說點什麼…");
    fireEvent.change(input, { target: { value: "第 5 句解鎖！✨" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    const summary = await screen.findByTestId("blind-reveal-summary", {}, { timeout: 2000 });
    expect(summary).toBeInTheDocument();
    expect(screen.getByText(/雙人契合小結/)).toBeInTheDocument();
  });
});
