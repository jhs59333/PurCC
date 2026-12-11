import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Community from "@/pages/Community";
import { useApp, type PostQuote } from "@/lib/store";

function ChatLocationProbe() {
  const loc = useLocation();
  const state = loc.state as { draft?: string; postQuote?: PostQuote } | null;
  return (
    <div data-testid="chat-probe">
      <span data-testid="chat-path">{loc.pathname}</span>
      <span data-testid="chat-quote">{state?.postQuote?.postId ?? ""}</span>
      <span data-testid="chat-draft">{state?.draft ?? ""}</span>
    </div>
  );
}

describe("Community +1 Post Invites (想同頻 +1)", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
  });

  it("manages sendPostInvite, cancelPostInvite, respondPostInvite, and Realtime cloud events in store", () => {
    const beforeMatches = useApp.getState().matches.length;
    const beforeNotifs = useApp.getState().notifications.length;

    // 1. Send +1 to unmatched author (po4 -> authorId p4)
    const sent = useApp.getState().sendPostInvite("po4", "我也寫 TypeScript + lo-fi！");
    expect(sent).not.toBeNull();
    expect(sent?.postAuthorId).toBe("p4");
    expect(sent?.status).toBe("pending");
    expect(sent?.note).toBe("我也寫 TypeScript + lo-fi！");

    // Reject duplicate invite for same post or already matched author (po1 -> p0)
    expect(useApp.getState().sendPostInvite("po1", "hi")).toBeNull();
    expect(useApp.getState().sendPostInvite("po_me_1", "self")).toBeNull();

    // 2. Cancel invite
    useApp.getState().cancelPostInvite(sent!.id);
    expect(useApp.getState().postInvites.some((i) => i.id === sent!.id)).toBe(false);

    // 3. Re-send and decline: does NOT create a Match
    const second = useApp.getState().sendPostInvite("po4", "+1");
    const declineOutcome = useApp.getState().respondPostInvite(second!.id, "declined");
    expect(declineOutcome.accepted).toBe(false);
    expect(useApp.getState().matches.length).toBe(beforeMatches);

    // 4. Accept incoming demo invite (inv_demo_1 from p5 on po_me_1): creates Match & notification
    const acceptOutcome = useApp.getState().respondPostInvite("inv_demo_1", "accepted");
    expect(acceptOutcome.accepted).toBe(true);
    expect(acceptOutcome.partnerId).toBe("p5");
    expect(acceptOutcome.postQuote?.postId).toBe("po_me_1");
    expect(useApp.getState().matches.length).toBe(beforeMatches + 1);
    expect(useApp.getState().matches.some((m) => m.personId === "p5")).toBe(true);
    expect(useApp.getState().notifications.length).toBe(beforeNotifs + 1);

    // 5. Realtime event notifies requester when author accepts outgoing invite
    useApp.getState().setCloudSession({ id: "cloud-me", email: "me@example.com" });
    useApp.getState().applyCloudPostInviteEvent({
      type: "upsert",
      invite: {
        id: "cloud-inv-9",
        postId: "cloud-post-9",
        postAuthorId: "cloud-author-9",
        requesterId: "cloud-me",
        requesterName: "我",
        requesterAvatar: "💜",
        postText: "週末去看展覽",
        status: "pending",
        createdAt: Date.now(),
      },
    });
    const notifCountBeforeAccept = useApp.getState().notifications.length;
    useApp.getState().applyCloudPostInviteEvent({
      type: "upsert",
      invite: {
        id: "cloud-inv-9",
        postId: "cloud-post-9",
        postAuthorId: "cloud-author-9",
        requesterId: "cloud-me",
        requesterName: "我",
        requesterAvatar: "💜",
        postText: "週末去看展覽",
        status: "accepted",
        matchId: "cloud-match-9",
        createdAt: Date.now(),
        respondedAt: Date.now(),
      },
    });
    expect(useApp.getState().notifications.length).toBe(notifCountBeforeAccept + 1);
    expect(useApp.getState().matchIdByPerson["cloud-author-9"]).toBe("cloud-match-9");
  });

  it("renders Community +1 flow: shows 去聊天 for matched, sends +1 note for unmatched, and accepts incoming invite into Chat", async () => {
    render(
      <MemoryRouter initialEntries={["/community"]}>
        <Routes>
          <Route path="/community" element={<Community />} />
          <Route path="/chat/:id" element={<ChatLocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    // Incoming invite from Luca on po_me_1 is visible
    expect(screen.getByText("想同頻 +1 邀約")).toBeInTheDocument();
    expect(screen.getByText(/我也超愛大稻埕手沖咖啡廳/)).toBeInTheDocument();

    // Unmatched post (po4 by 星野) has "想同頻 +1", matched posts show "去聊天" (no cold DM button)
    expect(screen.queryByText("私訊搭話")).not.toBeInTheDocument();
    expect(screen.getAllByText("去聊天").length).toBeGreaterThanOrEqual(1);
    const syncButtons = screen.getAllByRole("button", { name: /想同頻 \+1/ });
    expect(syncButtons).toHaveLength(1);

    // Open inline note composer on po4 and submit +1
    fireEvent.click(syncButtons[0]);
    fireEvent.click(screen.getByRole("button", { name: "+1 算我一個 ✨" }));
    fireEvent.click(screen.getByRole("button", { name: "送出 +1" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /已 \+1 · 取消/ })).toBeInTheDocument();
    });
    expect(
      useApp.getState().postInvites.some(
        (i) => i.postId === "po4" && i.status === "pending" && i.note === "+1 算我一個 ✨",
      ),
    ).toBe(true);

    // Accept Luca's incoming invite -> creates Match with p5 and navigates to /chat/p5 with postQuote
    fireEvent.click(screen.getByRole("button", { name: /接受並開聊/ }));

    await waitFor(() => {
      expect(screen.getByTestId("chat-probe")).toBeInTheDocument();
    });
    expect(screen.getByTestId("chat-path")).toHaveTextContent("/chat/p5");
    expect(screen.getByTestId("chat-quote")).toHaveTextContent("po_me_1");
    expect(useApp.getState().matches.some((m) => m.personId === "p5")).toBe(true);
  });
});
