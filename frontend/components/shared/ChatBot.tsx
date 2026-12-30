"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useAuth } from "@/lib/auth-context";
import { MessageCircle, X, Send, Loader2 } from "lucide-react";
import { authFetch } from "@/lib/auth-fetch";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  /** Not sent back to Aria as part of the conversation. */
  failed?: boolean;
};

/** An error whose message is written for the person reading it. */
class ReplyError extends Error {}

// ─── Markdown renderer ─────────────────────────────────────────────────────

function renderMarkdown(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let items: string[] = [];
  let ordered = false;

  const flushList = () => {
    if (items.length === 0) return;
    const List = ordered ? "ol" : "ul";
    nodes.push(
      <List
        key={nodes.length}
        className={`my-1.5 space-y-1 pl-5 first:mt-0 last:mb-0 ${ordered ? "list-decimal" : "list-disc"}`}
      >
        {items.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </List>
    );
    items = [];
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^#{1,6}\s+/, "");
    const bullet = line.match(/^[-•*]\s+(.*)/);
    const numbered = line.match(/^\d+[.)]\s+(.*)/);
    const item = bullet ?? numbered;
    if (item) {
      if (items.length > 0 && ordered !== Boolean(numbered)) flushList();
      ordered = Boolean(numbered);
      items.push(item[1]);
    } else {
      // A blank line between items doesn't end the list.
      if (!line) continue;
      flushList();
      nodes.push(
        <p key={nodes.length} className="my-1.5 first:mt-0 last:mb-0">
          {renderInline(line)}
        </p>
      );
    }
  }
  flushList();
  return nodes;
}

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <span key={i}>{part}</span>;
  });
}

// ─── Typing indicator ───────────────────────────────────────────────────────

function TypingIndicator({ status }: { status: string }) {
  return (
    <div className="flex items-end gap-2">
      <div
        className="rounded-lg rounded-bl-sm px-4 py-3 text-sm max-w-[85%]"
        style={{
          background: "hsl(var(--card))",
          color: "hsl(var(--foreground))",
        }}
      >
        <div className="flex gap-1 items-center h-4">
          {[0, 150, 300].map((delay) => (
            <span
              key={delay}
              className="inline-block w-2 h-2 rounded-full animate-bounce"
              style={{
                background: "hsl(var(--theme-accent))",
                animationDelay: `${delay}ms`,
                animationDuration: "0.8s",
              }}
            />
          ))}
          {status && <span className="ml-2 text-xs text-muted-foreground">{status}</span>}
        </div>
      </div>
    </div>
  );
}

// ─── Suggested chips ────────────────────────────────────────────────────────

const SUGGESTED: Record<string, string[]> = {
  sales: ["My day today", "Who still owes me money?", "Proposals waiting for a reply"],
  shoot: ["My shoots this week", "Which shoots need footage uploaded?", "My attendance this month"],
  editor: ["What should I edit first?", "My overdue edits", "My attendance this month"],
  marketing: ["My open tasks", "My attendance this month", "My leave balance"],
  default: ["Summary for today", "Today's shoots", "Who still owes us money?"],
};

// ─── Main component ─────────────────────────────────────────────────────────

export default function ChatBot() {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [hasGreeted, setHasGreeted] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, isLoading]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen]);

  // Greeting on first open
  useEffect(() => {
    if (isOpen && !hasGreeted && user) {
      const firstName = user.name?.split(" ")[0] || "there";
      const greetingMsg: Message = {
        id: `greeting-${Date.now()}`,
        role: "assistant",
        content: `Hi ${firstName}! I'm Aria, your CRM assistant for Hogwarts Media.\n\nAsk me about anything you can see in the CRM. I look up the live records each time.`,
        timestamp: new Date(),
      };
      setMessages([greetingMsg]);
      setHasGreeted(true);
    }
  }, [isOpen, hasGreeted, user]);

  const sendMessage = useCallback(
    async (text: string) => {
      if (!text.trim() || isLoading) return;

      const userMsg: Message = {
        id: `user-${Date.now()}`,
        role: "user",
        content: text.trim(),
        timestamp: new Date(),
      };

      const newMessages = [...messages, userMsg];
      setMessages(newMessages);
      setInput("");
      setIsLoading(true);

      const replyId = `assistant-${Date.now()}`;
      const show = (content: string) =>
        setMessages((prev) => {
          const rest = prev.filter((m) => m.id !== replyId);
          return content ? [...rest, { id: replyId, role: "assistant", content, timestamp: new Date() }] : rest;
        });
      const failed = "Aria couldn't be reached. Check your connection and try again.";

      try {
        const res = await authFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: newMessages
              .filter((m) => !m.failed)
              .slice(-9)
              .map((m) => ({ role: m.role, content: m.content })),
          }),
        });

        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => null);
          throw new ReplyError(data?.error || failed);
        }

        // The answer arrives as one JSON event per line.
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let answer = "";
        let finished = false;
        for (;;) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line);
            if (event.type === "text") answer += event.text;
            else if (event.type === "reset") answer = "";
            else if (event.type === "status") setStatus(event.text);
            else if (event.type === "error") throw new ReplyError(event.text);
            else if (event.type === "done") finished = true;
          }
          show(answer);
          if (done) break;
        }
        if (!finished) throw new ReplyError("The answer was cut off. Try again.");
      } catch (error) {
        const content = error instanceof ReplyError ? error.message : failed;
        setMessages((prev) => [
          // Leave the unanswered question out of later requests too.
          ...prev.filter((m) => m.id !== replyId).map((m) => (m.id === userMsg.id ? { ...m, failed: true } : m)),
          { id: `error-${Date.now()}`, role: "assistant", content, timestamp: new Date(), failed: true },
        ]);
      } finally {
        setIsLoading(false);
        setStatus("");
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    },
    [messages, isLoading]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const formatTime = (d: Date) =>
    d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  if (!user) return null;

  return (
    <>
      {/* ── Floating trigger button ─────────────────────────────────── */}
      <button
        id="aria-chatbot-trigger"
        aria-label="Open Aria AI assistant"
        onClick={() => setIsOpen((o) => !o)}
        className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 flex items-center justify-center rounded-full transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring h-12 w-12 border bg-popover text-foreground shadow-lg"
      >
        {isOpen ? (
          <X size={20} />
        ) : (
          <MessageCircle size={20} />
        )}
      </button>

      {/* ── Chat window ────────────────────────────────────────────── */}
      {isOpen && (
        <div
          id="aria-chat-window"
          className="fixed z-40 flex flex-col"
          style={{
            // Mobile: full screen; Desktop: fixed position near button
            bottom: "var(--chat-bottom, 96px)",
            right: "var(--chat-right, 24px)",
            width: "min(384px, calc(100vw - 16px))",
            height: "min(520px, calc(100vh - 112px))",
            background: "hsl(var(--popover))",
            border: "1px solid hsl(var(--border))",
            borderRadius: 12,
            boxShadow: "0 16px 40px rgb(0 0 0 / 0.25)",
            animation: "aria-slide-up 0.15s cubic-bezier(0.16,1,0.3,1)",
          }}
        >
          {/* Header */}
          <div
            className="flex items-center justify-between px-4 py-3 shrink-0"
            style={{ borderBottom: "1px solid hsl(var(--border))" }}
          >
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground text-sm">Aria</span>
              <span className="text-xs text-muted-foreground">Studio assistant</span>
            </div>
            <button
              id="aria-chat-close"
              aria-label="Close Aria assistant"
              onClick={() => setIsOpen(false)}
              className="rounded-lg p-1 transition-colors hover:bg-accent"
            >
              <X size={16} />
            </button>
          </div>

          {/* Messages */}
          <div
            role="log"
            aria-live="polite"
            className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3 scrollbar-thin"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                <div
                  className="px-4 py-2.5 text-sm leading-relaxed break-words"
                  style={
                    msg.role === "user"
                      ? {
                          background: "hsl(var(--primary))",
                          color: "hsl(var(--primary-foreground))",
                          borderRadius: "16px 16px 4px 16px",
                          maxWidth: "80%",
                        }
                      : {
                          background: "hsl(var(--muted))",
                          color: "hsl(var(--foreground))",
                          borderRadius: "16px 16px 16px 4px",
                          border: "1px solid hsl(var(--border))",
                          maxWidth: "85%",
                        }
                  }
                >
                  {msg.role === "assistant" ? (
                    renderMarkdown(msg.content)
                  ) : (
                    <span>{msg.content}</span>
                  )}
                </div>
                <span
                  className="text-xs mt-1 px-1"
                  style={{ color: "hsl(var(--muted-foreground))" }}
                >
                  {formatTime(msg.timestamp)}
                </span>
              </div>
            ))}

            {isLoading && messages[messages.length - 1]?.role === "user" && <TypingIndicator status={status} />}
            <div ref={messagesEndRef} />
          </div>

          {/* Suggested chips — only when conversation is empty/greeting only */}
          {messages.length <= 1 && (
            <div className="px-4 pb-2 flex flex-wrap gap-2 shrink-0">
              {(SUGGESTED[user.role] ?? SUGGESTED.default).map((chip) => (
                <button
                  key={chip}
                  onClick={() => sendMessage(chip)}
                  disabled={isLoading}
                  className="text-xs px-3 py-1.5 rounded-md border border-input transition-colors hover:bg-accent disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {/* Input area */}
          <div
            className="flex items-center gap-2 px-3 py-3 shrink-0"
            style={{ borderTop: "1px solid hsl(var(--border))" }}
          >
            <input
              ref={inputRef}
              id="aria-chat-input"
              type="text"
              maxLength={1000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isLoading}
              placeholder="Ask about a client, shoot or payment"
              className="flex-1 bg-transparent text-sm text-foreground placeholder-muted-foreground outline-none rounded-lg px-3 py-2.5 disabled:opacity-50"
              style={{
                background: "transparent",
                border: "1px solid hsl(var(--input))",
              }}
            />
            <button
              id="aria-chat-send"
              onClick={() => sendMessage(input)}
              disabled={isLoading || !input.trim()}
              aria-label="Send message to Aria"
              className="flex items-center justify-center rounded-lg transition-opacity disabled:opacity-40"
              style={{
                background: "hsl(var(--primary))",
                color: "hsl(var(--primary-foreground))",
                padding: 10,
                minWidth: 40,
                minHeight: 40,
              }}
            >
              {isLoading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Send size={16} />
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── Keyframe animation ──────────────────────────────────────── */}
      <style>{`
        @keyframes aria-slide-up {
          from { opacity: 0; transform: translateY(16px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0)    scale(1);    }
        }
        @media (max-width: 639px) {
          #aria-chat-window {
            --chat-bottom: 0;
            --chat-right: 0;
            width: 100vw !important;
            height: 100dvh !important;
            border-radius: 0 !important;
          }
        }
      `}</style>
    </>
  );
}
