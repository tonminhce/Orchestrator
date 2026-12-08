import React, { createRef } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { confirmationCaption } from "../src/api.js";
import MessageHistory from "../src/MessageHistory.jsx";
import TurnNavigator from "../src/TurnNavigator.jsx";
import {
  extractConversationTurns,
  findActiveTurnIndex,
  stripMarkdownForPreview,
  tickProximity,
} from "../src/turn-navigator.js";

describe("turn-navigator model", () => {
  test("extracts user turns, skips internal confirmation receipts, and summarizes assistant replies", () => {
    const messages = [
      { role: "user", content: "https://doc.weixin.qq.com/sheet/e3_ATAATA" },
      {
        role: "assistant",
        content: JSON.stringify({
          message: "## Sheet progress\n\nUpdated **4 rows** and tagged [PR #12](https://example.com/12) [[knowledge:doc-1]].",
          drafts: [],
        }),
      },
      {
        role: "user",
        content:
          "Confirmed and executed agents_save.",
      },
      {
        role: "assistant",
        content: JSON.stringify({
          message: "Saved; continued updating row 12.03.",
          drafts: [],
        }),
      },
      {
        role: "assistant",
        content: JSON.stringify({
          message: "",
          drafts: [{ tool: "issues_dispatch", proposal: { reason: "Run LOOP" }, decision: "expired" }],
        }),
      },
      {
        role: "user",
        trigger: "proposal_timeout",
        content: "The LOOP suggestion timed out without confirmation. You finish this directly.",
      },
      { role: "user", content: "Check the current PR status and update the sheet" },
      {
        role: "assistant",
        content: "Checked the latest PR status and updated 4 rows in the sheet.",
      },
    ];
    // Simulate a saved receipt before the internal confirmation message so confirmationCaption matches.
    messages[1] = {
      role: "assistant",
      content: JSON.stringify({
        message: "Ready to save role.",
        drafts: [{ tool: "agents_save", saved: true }],
      }),
    };

    const turns = extractConversationTurns(messages);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({
      turnNumber: 1,
      localIndex: 0,
      promptText: "https://doc.weixin.qq.com/sheet/e3_ATAATA",
      promptFallback: false,
      replyPreview: "Saved; continued updating row 12.03.",
    });
    expect(turns[1]).toMatchObject({
      turnNumber: 2,
      localIndex: 6,
      promptText: "Check the current PR status and update the sheet",
      replyPreview: "Checked the latest PR status and updated 4 rows in the sheet.",
    });
  });

  test("strips markdown syntax cleanly and handles attachments, references, and live streaming", () => {
    expect(
      stripMarkdownForPreview(
        "# Heading\n> Quote\n- First item `foo_bar` with **bold** and [link](https://a.b) [[knowledge:k1]]",
      ),
    ).toBe("Heading Quote First item foo_bar with bold and link");

    const turns = extractConversationTurns(
      [
        { role: "user", content: "", attachments: [{ id: "a1", name: "report.png" }] },
        { role: "assistant", content: "" },
        { role: "user", content: "", references: [{ type: "issue", id: "i1", name: "Fix login" }] },
        { role: "user", content: "New question being asked" },
      ],
      { busy: true, live: { answer: "", thinking: "Thinking", activity: [] } },
    );

    expect(turns[0].promptText).toBe("report.png");
    expect(turns[0].promptFallback).toBe(false);
    expect(turns[1].promptText).toBe("@Fix login");
    expect(turns[2].replyPreview).toBe("");
    expect(turns[2].replyPending).toBe(true);

    const streamingTurns = extractConversationTurns(
      [{ role: "user", content: "Live reply test" }],
      { busy: true, live: { answer: "Output **half** of content", activity: [] } },
    );
    expect(streamingTurns[0].replyPending).toBe(false);
    expect(streamingTurns[0].replyPreview).toBe("Output half of content");
  });

  test("never leaks raw JSON without a message field and marks pending when last turn is still running without text", () => {
    const messages = [
      { role: "user", content: "Turn A: normal reply" },
      { role: "assistant", content: "Login error fixed." },
      { role: "user", content: "Turn B: draft-only reply" },
      {
        role: "assistant",
        content: JSON.stringify({
          drafts: [{ tool: "update_issue", content: "draft body" }],
        }),
      },
      { role: "user", content: "Turn C: empty JSON and plan only" },
      {
        role: "assistant",
        content: JSON.stringify({
          drafts: [{ content: "draft body" }],
          plan: "x",
        }),
      },
      { role: "user", content: "Turn D: empty assistant placeholder still generating" },
      {
        role: "assistant",
        content: JSON.stringify({ drafts: [] }),
        activity: [{ kind: "tool", tool: "Read", detail: "app.js" }],
      },
    ];

    const turns = extractConversationTurns(messages, {
      busy: true,
      live: { answer: "", activity: [{ kind: "tool", tool: "Read" }] },
    });

    expect(turns).toHaveLength(4);
    expect(turns[0].replyPreview).toBe("Login error fixed.");
    expect(turns[1].replyPreview).toBe("Run update_issue");
    expect(turns[1].replyPreview).not.toContain("{");
    expect(turns[2].replyPreview).toBe("");
    expect(turns[2].replyPending).toBe(false);
    expect(turns[3].replyPreview).toBe("");
    expect(turns[3].replyPending).toBe(true);

    // Also treats generation.status === "running" as streaming when busy is false.
    const refreshedTurns = extractConversationTurns(
      [
        { role: "user", content: "Still running after refresh" },
        { role: "assistant", content: JSON.stringify({ drafts: [] }) },
      ],
      { busy: false, generation: { status: "running" } },
    );
    expect(refreshedTurns[0].replyPending).toBe(true);
  });

  test("computes graduated tick proximity and viewport active turn", () => {
    expect([0, 1, 2, 3, 4].map((i) => tickProximity(i, 3))).toEqual([3, 2, 1, 0, 1]);

    const turns = [
      { localIndex: 0 },
      { localIndex: 2 },
      { localIndex: 4 },
    ];
    const positions = new Map([
      [0, { top: -320 }],
      [2, { top: 80 }],
      [4, { top: 420 }],
    ]);
    expect(
      findActiveTurnIndex(turns, positions, {
        scrollTop: 320,
        scrollHeight: 1500,
        clientHeight: 600,
      }),
    ).toBe(1);

    // At the bottom of the scroll viewport, the bottom turn becomes active.
    expect(
      findActiveTurnIndex(turns, positions, {
        scrollTop: 900,
        scrollHeight: 1500,
        clientHeight: 600,
      }),
    ).toBe(2);
  });
});

describe("TurnNavigator component", () => {
  const sampleTurns = [
    {
      id: "turn-0",
      turnNumber: 1,
      localIndex: 0,
      promptText: "Turn 1 prompt: check spreadsheet",
      promptFallback: false,
      replyPreview: "Turn 1 reply: inspection complete, found 3 anomalies.",
      replyFallback: false,
      replyPending: false,
    },
    {
      id: "turn-2",
      turnNumber: 2,
      localIndex: 2,
      promptText: "Turn 2 prompt: update PR status",
      promptFallback: false,
      replyPreview: "Turn 2 reply: compared latest PR status, updated 4 rows.",
      replyFallback: false,
      replyPending: false,
    },
  ];

  test("renders nothing when there are no turns", () => {
    const { container } = render(<TurnNavigator turns={[]} activeIndex={-1} />);
    expect(container.querySelector(".turn-nav")).toBeNull();
  });

  test("opens on hover, previews hovered turns, and jumps on click", async () => {
    vi.useFakeTimers();
    const onJump = vi.fn();
    const { container } = render(
      <TurnNavigator turns={sampleTurns} activeIndex={1} onJump={onJump} />,
    );

    const railBtn = screen.getByRole("button", { name: "Conversation outline" });
    expect(container.querySelectorAll(".turn-nav-tick")).toHaveLength(2);
    expect(container.querySelector(".turn-nav-popover")).toBeNull();

    fireEvent.pointerEnter(railBtn, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(60);
    });

    const popover = container.querySelector(".turn-nav-popover");
    expect(popover).not.toBeNull();
    expect(within(popover).getByText("Turn 2 reply: compared latest PR status, updated 4 rows.")).toBeInTheDocument();

    const firstRow = within(popover).getByRole("button", { name: "Turn 1 prompt: check spreadsheet" });
    const secondRow = within(popover).getByRole("button", { name: "Turn 2 prompt: update PR status" });
    expect(secondRow).toHaveAttribute("aria-current", "true");
    expect(firstRow).not.toHaveAttribute("aria-current");

    fireEvent.pointerEnter(firstRow);
    expect(within(popover).getByText("Turn 1 reply: inspection complete, found 3 anomalies.")).toBeInTheDocument();
    // Current turn keeps aria-current="true" while hovering another row.
    expect(secondRow).toHaveAttribute("aria-current", "true");

    fireEvent.click(firstRow, { detail: 1 });
    expect(onJump).toHaveBeenCalledWith(sampleTurns[0], 0, { fromKeyboard: false });
    expect(railBtn).toHaveAttribute("aria-expanded", "false");
    vi.useRealTimers();
  });

  test("supports keyboard navigation with arrows, Enter, and Escape", async () => {
    const onJump = vi.fn();
    render(<TurnNavigator turns={sampleTurns} activeIndex={1} onJump={onJump} />);

    const railBtn = screen.getByRole("button", { name: "Conversation outline" });
    railBtn.focus();
    fireEvent.keyDown(railBtn, { key: "ArrowDown" });

    const secondRow = await screen.findByRole("button", { name: "Turn 2 prompt: update PR status" });
    await waitFor(() => expect(secondRow).toHaveFocus());

    fireEvent.keyDown(secondRow, { key: "ArrowUp" });
    const firstRow = screen.getByRole("button", { name: "Turn 1 prompt: check spreadsheet" });
    expect(firstRow).toHaveFocus();
    expect(screen.getByText("Turn 1 reply: inspection complete, found 3 anomalies.")).toBeInTheDocument();

    fireEvent.keyDown(firstRow, { key: "Escape" });
    expect(railBtn).toHaveAttribute("aria-expanded", "false");
    expect(railBtn).toHaveFocus();

    fireEvent.keyDown(railBtn, { key: "Home" });
    const homeRow = await screen.findByRole("button", { name: "Turn 1 prompt: check spreadsheet" });
    await waitFor(() => expect(homeRow).toHaveFocus());
    fireEvent.click(homeRow, { detail: 0 });
    expect(onJump).toHaveBeenCalledWith(sampleTurns[0], 0, { fromKeyboard: true });
  });
});

describe("MessageHistory integration", () => {
  test("reveals and scrolls to an earlier turn beyond the initial 40-message tail", async () => {
    const messages = [];
    for (let i = 0; i < 30; i += 1) {
      messages.push({ role: "user", content: `Question ${i + 1}` });
      messages.push({ role: "assistant", content: `Reply ${i + 1}` });
    }
    const scrollRef = createRef();
    const followRef = { current: true };
    const { container } = render(
      <MessageHistory
        messages={messages}
        scroll={scrollRef}
        follow={followRef}
        renderMessage={(message, index) => (
          <article key={index} className={`message ${message.role}`} data-message-index={index}>
            <div className="user-bubble" data-i18n-skip="">{message.content}</div>
          </article>
        )}
      />,
    );

    // Initially only the tail 40 messages (indices 20..59) are mounted.
    expect(container.querySelector('[data-message-index="0"]')).toBeNull();
    expect(container.querySelectorAll(".turn-nav-tick")).toHaveLength(30);

    const scrollToSpy = vi.fn();
    Object.defineProperty(scrollRef.current, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(scrollRef.current, "clientHeight", { configurable: true, value: 600 });
    scrollRef.current.scrollTop = 1200;
    scrollRef.current.getBoundingClientRect = () => ({ top: 100, height: 600 });
    scrollRef.current.scrollTo = scrollToSpy;

    const railBtn = screen.getByRole("button", { name: "Conversation outline" });
    fireEvent.click(railBtn, { detail: 0 });

    const firstTurnBtn = await screen.findByRole("button", { name: "Question 1" });
    fireEvent.click(firstTurnBtn, { detail: 1 });

    await waitFor(() => {
      expect(container.querySelector('[data-message-index="0"]')).not.toBeNull();
    });
    const renderedIndexes = [...container.querySelectorAll("[data-message-index]")].map(
      (node) => node.dataset.messageIndex,
    );
    expect(new Set(renderedIndexes).size).toBe(renderedIndexes.length);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1076, behavior: "auto" });
    expect(followRef.current).toBe(false);
  });

  test("keeps follow=false when scrolling up from bottom or mid-smooth-jump", async () => {
    const messages = [
      { role: "user", content: "First turn" },
      { role: "assistant", content: "First reply" },
      { role: "user", content: "Second turn" },
      { role: "assistant", content: "Second reply" },
    ];
    const scrollRef = createRef();
    const followRef = { current: true };
    const { container } = render(
      <MessageHistory
        messages={messages}
        scroll={scrollRef}
        follow={followRef}
        renderMessage={(message, index) => (
          <article key={index} className={`message ${message.role}`} data-message-index={index}>
            <div className="user-bubble" data-i18n-skip="">{message.content}</div>
          </article>
        )}
      />,
    );

    const scroller = scrollRef.current;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1800 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
    scroller.getBoundingClientRect = () => ({ top: 60, height: 600 });
    scroller.scrollTo = vi.fn();

    // Start settled at the bottom, then wheel up by 40px (still within 110px of bottom).
    scroller.scrollTop = 1200;
    fireEvent.scroll(scroller);
    expect(followRef.current).toBe(true);

    fireEvent.wheel(scroller, { deltaY: -80 });
    scroller.scrollTop = 1160;
    fireEvent.scroll(scroller);
    expect(followRef.current).toBe(false);

    // Return to bottom and jump smoothly to turn 0; intermediate scroll frames near
    // the bottom 110px zone must not flip follow back to true.
    scroller.scrollTop = 1200;
    fireEvent.scroll(scroller);
    expect(followRef.current).toBe(true);

    const firstArticle = container.querySelector('[data-message-index="0"]');
    firstArticle.getBoundingClientRect = () => ({ top: -1000, height: 48 });

    fireEvent.click(screen.getByRole("button", { name: "Conversation outline" }), { detail: 0 });
    fireEvent.click(await screen.findByRole("button", { name: "First turn" }), { detail: 1 });
    expect(followRef.current).toBe(false);

    scroller.scrollTop = 1150;
    fireEvent.scroll(scroller);
    expect(followRef.current).toBe(false);
  });

  test("scrolls smoothly to an already-mounted turn using relative viewport offsets", async () => {
    const messages = [
      { role: "user", content: "First turn" },
      { role: "assistant", content: "First reply" },
      { role: "user", content: "Second turn" },
      { role: "assistant", content: "Second reply" },
    ];
    const scrollRef = createRef();
    const followRef = { current: true };
    const { container } = render(
      <MessageHistory
        messages={messages}
        scroll={scrollRef}
        follow={followRef}
        renderMessage={(message, index) => (
          <article key={index} className={`message ${message.role}`} data-message-index={index}>
            <div className="user-bubble" data-i18n-skip="">{message.content}</div>
          </article>
        )}
      />,
    );

    const scrollToSpy = vi.fn();
    Object.defineProperty(scrollRef.current, "scrollHeight", { configurable: true, value: 1800 });
    Object.defineProperty(scrollRef.current, "clientHeight", { configurable: true, value: 600 });
    scrollRef.current.scrollTop = 900;
    scrollRef.current.scrollTo = scrollToSpy;
    scrollRef.current.getBoundingClientRect = () => ({ top: 60, height: 600 });
    const firstArticle = container.querySelector('[data-message-index="0"]');
    firstArticle.getBoundingClientRect = () => ({ top: -720, height: 48 });

    fireEvent.click(screen.getByRole("button", { name: "Conversation outline" }), { detail: 0 });
    fireEvent.click(await screen.findByRole("button", { name: "First turn" }), { detail: 1 });

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 96, behavior: "smooth" });
    expect(followRef.current).toBe(false);
    expect(firstArticle.classList.contains("is-turn-nav-target")).toBe(true);
  });

  test("English i18n translates outline controls while preserving user and assistant text", async () => {
    const prevLang = document.documentElement.dataset.lang;
    document.documentElement.dataset.lang = "en";
    for (const file of ["i18n-en.js", "i18n.js"]) {
      window.eval(readFileSync(path.resolve(process.cwd(), "../web", file), "utf8"));
    }
    try {
      const turns = [
        {
          id: "turn-0",
          turnNumber: 1,
          localIndex: 0,
          promptText: "Cancel",
          promptFallback: false,
          replyPreview: "Save",
          replyFallback: false,
          replyPending: false,
        },
        {
          id: "turn-2",
          turnNumber: 2,
          localIndex: 2,
          promptText: "Second question",
          promptFallback: false,
          replyPreview: "",
          replyFallback: false,
          replyPending: false,
        },
      ];
      const { container } = render(
        <TurnNavigator turns={turns} activeIndex={0} />,
      );
      const railBtn = container.querySelector(".turn-nav-rail-btn");
      fireEvent.click(railBtn, { detail: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(container.querySelector(".turn-nav").getAttribute("aria-label")).toBe("Conversation outline");
      expect(container.querySelector(".turn-nav-item-text").textContent).toBe("Cancel");
      expect(container.querySelector(".turn-nav-preview-text").textContent).toBe("Save");

      fireEvent.pointerEnter(container.querySelector('[data-turn-nav-item="1"]'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(container.querySelector(".turn-nav-preview-text").textContent).toBe("No reply yet");
    } finally {
      document.documentElement.dataset.lang = prevLang || "";
    }
  });
});

test("the confirmation receipt caption is English in English mode", async () => {
  const previousLang = document.documentElement.dataset.lang;
  document.documentElement.dataset.lang = "en";
  window.eval(readFileSync(path.resolve(process.cwd(), "../web/i18n-en.js"), "utf8"));
  window.eval(readFileSync(path.resolve(process.cwd(), "../web/i18n.js"), "utf8"));
  try {
    const previous = {
      role: "assistant",
      content: JSON.stringify({
        message: "Ready to approve.",
        drafts: [{ tool: "runs_approve", saved: true }],
      }),
    };
    const message = {
      role: "user",
      content:
        "Confirmed and executed runs_approve.",
    };
    expect(confirmationCaption(message, previous)).toBe(
      'Confirmed “Approve step”. Continuing.',
    );
    const savePrevious = {
      role: "assistant",
      content: JSON.stringify({
        message: "Draft ready.",
        drafts: [{ tool: "issues_save", saved: true }],
      }),
    };
    const saveMessage = {
      role: "user",
      content:
        "Confirmed and executed issues_save.",
    };
    expect(confirmationCaption(saveMessage, savePrevious)).toBe(
      'Confirmed “Save requirement”. Continuing.',
    );
  } finally {
    document.documentElement.dataset.lang = previousLang || "";
  }
});
