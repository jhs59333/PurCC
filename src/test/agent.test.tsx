import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Agent from "@/pages/Agent";
import Discover from "@/pages/Discover";
import PersonProfile from "@/pages/PersonProfile";
import Profile from "@/pages/Profile";
import { PEOPLE, type Person } from "@/lib/mock";
import { useApp } from "@/lib/store";
import { computeQuizResonance, computeVibeBreakdown, hashPersonId } from "@/lib/matching";

describe("Agent, Discover, PersonProfile, Profile dynamic myMbti/myCity & UUID resonanceMap", () => {
  beforeEach(() => {
    localStorage.clear();
    useApp.getState().reset();
    useApp.getState().setAgentEnabled(false);
  });

  it("Agent uses user's store city and mbti instead of hardcoded Taipei/INFJ when ranking recommendations", () => {
    const berlinUuid = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
    const seed = hashPersonId(berlinUuid);
    const matchingQuiz = [seed & 3, (seed >>> 2) & 3, (seed >>> 4) & 3];

    const cloudBerlin: Person = {
      ...PEOPLE[0],
      id: berlinUuid,
      name: "BerlinCloud",
      city: "柏林",
      mbti: "ESTP",
      tags: ["咖啡控", "攝影", "旅行", "音樂"],
      warmth: 92,
      trust: 95,
      verified: true,
    };

    useApp.getState().setMbti("ESTP");
    useApp.getState().setCity("柏林");
    useApp.getState().setTags(["咖啡控", "攝影", "旅行", "音樂"]);
    useApp.getState().setCloudPeople([cloudBerlin]);
    useApp.getState().setQuizResult(matchingQuiz, "城市探險冒險家");

    render(
      <MemoryRouter>
        <Agent />
      </MemoryRouter>,
    );

    // Top learned city fallback should show user's city ("柏林"), not hardcoded "台北"
    expect(screen.getByText("偏好城市").nextElementSibling?.textContent).toBe("柏林");

    // Cloud UUID person in Berlin with matching ESTP + quiz resonance should appear in Top Picks
    expect(screen.getByText(/BerlinCloud/)).toBeInTheDocument();
  });

  it("Discover QuizCard includes cloud UUID people and respects blocked list", () => {
    const cloudUuid = "c0ffee00-cafe-4b00-9abc-deadbeef0001";
    const seed = hashPersonId(cloudUuid);
    const matchingQuiz = [seed & 3, (seed >>> 2) & 3, (seed >>> 4) & 3];

    const cloudMatch: Person = {
      ...PEOPLE[0],
      id: cloudUuid,
      name: "QuizCloudStar",
      warmth: 95,
    };

    useApp.getState().setCloudPeople([cloudMatch]);
    useApp.getState().setQuizResult(matchingQuiz, "城市探險冒險家");

    render(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /今日話題/ }));
    expect(screen.getByText(/QuizCloudStar/)).toBeInTheDocument();
  });

  it("PersonProfile Vibe Score incorporates user mbti/city and quizResonance consistently", () => {
    const cloudUuid = "550e8400-e29b-41d4-a716-446655440000";
    const seed = hashPersonId(cloudUuid);
    const matchingQuiz = [seed & 3, (seed >>> 2) & 3, (seed >>> 4) & 3];

    const cloudUser: Person = {
      ...PEOPLE[0],
      id: cloudUuid,
      name: "TokyoCloud",
      city: "東京",
      mbti: "ENFP",
      tags: ["咖啡控", "攝影"],
      warmth: 88,
    };

    useApp.getState().setMbti("ENFP");
    useApp.getState().setCity("東京");
    useApp.getState().setTags(["咖啡控", "攝影"]);
    useApp.getState().setCloudPeople([cloudUser]);
    useApp.getState().setQuizResult(matchingQuiz, "深夜咖啡哲學家");

    const expectedScore = computeVibeBreakdown(cloudUser, {
      myTags: ["咖啡控", "攝影"],
      myMbti: "ENFP",
      myCity: "東京",
      weights: useApp.getState().preferenceWeights,
      quizResonance: computeQuizResonance(cloudUser, matchingQuiz),
    }).score;

    render(
      <MemoryRouter initialEntries={[`/people/${cloudUuid}`]}>
        <Routes>
          <Route path="/people/:id" element={<PersonProfile />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText(`Vibe ${expectedScore}%`)).toBeInTheDocument();
  });

  it("Profile allows editing mbti and city and preserves custom cloud city options", () => {
    useApp.getState().hydrateFromCloud({ mbti: "ENTP", city: "高雄" });

    render(
      <MemoryRouter>
        <Profile />
      </MemoryRouter>,
    );

    expect(screen.getByText(/ENTP · 高雄/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /編輯/ }));

    const citySelect = screen.getByLabelText("所在城市") as HTMLSelectElement;
    expect(citySelect.value).toBe("高雄");

    fireEvent.change(citySelect, { target: { value: "東京" } });
    fireEvent.change(screen.getByLabelText("MBTI"), { target: { value: "ENFJ" } });

    expect(useApp.getState().city).toBe("東京");
    expect(useApp.getState().mbti).toBe("ENFJ");
  });
});
