import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MessageCircle,
  Play,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { sanitizeUrlForHref } from '../lib/validators';

interface RepairedChannelInfo {
  id: string;
  name: string;
  liveCount: number;
  bestQuality: string;
  corsAllowed: boolean;
  officialWebsiteUrl: string;
  message: string;
}

interface AltChannelInfo {
  id: string;
  name: string;
  note: string;
}

interface QuickActionInfo {
  label: string;
  to: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  repairedChannel?: RepairedChannelInfo | null;
  alternatives?: AltChannelInfo[];
  quickActions?: QuickActionInfo[];
  isError?: boolean;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'আসসালামু আলাইকুম! আমি SSM TV স্মার্ট হেল্প। কোনো চ্যানেল না চললে তার নাম লিখে পাঠান—আমি সাথে সাথে সার্ভার চেক করে ঠিক করার চেষ্টা করব। বা নিচের যেকোনো সমস্যা বেছে নিন:',
};

function renderFormattedText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const QUICK_PROMPTS = [
  'চ্যানেল চলছে না, ঠিক করে দাও',
  'ভিডিও আটকে যাচ্ছে বা লোড হতে সময় লাগে',
  'সাউন্ড আসছে না',
  'টিভিতে বা ফোনে কীভাবে ডাউনলোড করব?',
];

export const SupportChatWidget: React.FC = () => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [channelContext, setChannelContext] = useState<{
    id?: string;
    name?: string;
    countryCode?: string;
    categoryId?: string;
  } | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  const sendMessage = async (
    rawText: string,
    overrideChannel?: { id?: string; name?: string; countryCode?: string; categoryId?: string } | null,
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    const activeCtx = overrideChannel !== undefined ? overrideChannel : channelContext;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/api/ai/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          ...(activeCtx?.name ? { currentChannel: activeCtx } : {}),
          history: nextHistory
            .filter((m) => m.id !== 'welcome' && !m.isError)
            .slice(-6)
            .map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        repairedChannel?: RepairedChannelInfo | null;
        alternatives?: AltChannelInfo[];
        quickActions?: QuickActionInfo[];
      };

      if (!res.ok || data.error) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: data.error || 'দুঃখিত, এই মুহূর্তে উত্তর দেওয়া যাচ্ছে না। একটু পর আবার চেষ্টা করুন।',
            isError: true,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: data.reply || 'সাহায্য করতে পেরে ভালো লাগল!',
            repairedChannel: data.repairedChannel ?? null,
            alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
            quickActions: Array.isArray(data.quickActions) ? data.quickActions : [],
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: 'ইন্টারনেট বা সার্ভার সংযোগে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    const onOpenChat = (evt: Event) => {
      const custom = evt as CustomEvent<{
        prompt?: string;
        currentChannel?: { id?: string; name?: string; countryCode?: string; categoryId?: string };
      }>;
      const detail = custom.detail || {};
      if (detail.currentChannel) {
        setChannelContext(detail.currentChannel);
      }
      setOpen(true);
      if (detail.prompt && detail.prompt.trim()) {
        void sendMessage(detail.prompt, detail.currentChannel || null);
      }
    };
    window.addEventListener('ssm-open-ai-chat', onOpenChat);
    return () => window.removeEventListener('ssm-open-ai-chat', onOpenChat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, sending]);

  return (
    <>
      {/* Floating Support Launcher Button (positioned cleanly above mobile bottom nav pill) */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="Open SSM TV Smart Support Chat"
          title="Smart Help & Auto-Fix"
          className="fixed bottom-24 md:bottom-6 right-4 z-50 h-12 px-4 rounded-full bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] font-bold text-xs sm:text-sm shadow-xl shadow-black/50 flex items-center gap-2 transition-transform active:scale-95 cursor-pointer"
        >
          <MessageCircle className="w-5 h-5 shrink-0" />
          <span className="hidden sm:inline">হেল্প / AI</span>
        </button>
      )}

      {/* Slide-up Support Chat Drawer */}
      {open && (
        <div
          role="dialog"
          aria-label="SSM TV Smart Support Assistant"
          className="fixed bottom-20 md:bottom-5 right-3 sm:right-5 z-50 w-[calc(100vw-1.5rem)] max-w-sm h-[68vh] max-h-[520px] rounded-2xl bg-[#081022] border border-cyan-500/40 shadow-2xl shadow-black/80 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#0b1833] border-b border-[#182c56] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0 leading-tight">
                <p className="text-sm font-semibold text-white truncate">SSM TV Smart Help</p>
                <p className="text-[11px] text-emerald-300 truncate">Auto-Fix &amp; Support</p>
              </div>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close help chat"
              className="w-8 h-8 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>

          {/* Messages List */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const safeOfficial = msg.repairedChannel
                ? sanitizeUrlForHref(msg.repairedChannel.officialWebsiteUrl)
                : '';

              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-line ${
                      isUser
                        ? 'bg-[#06b6d4] text-[#040711] font-medium rounded-br-sm'
                        : msg.isError
                          ? 'bg-rose-500/15 border border-rose-500/35 text-rose-200 rounded-bl-sm'
                          : 'bg-[#0d1933] border border-[#1a2e58] text-slate-100 rounded-bl-sm'
                    }`}
                  >
                    {msg.isError && <AlertCircle className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />}
                    {isUser ? msg.text : renderFormattedText(msg.text)}
                  </div>

                  {/* Real Auto-Repair Channel Card */}
                  {msg.repairedChannel && msg.repairedChannel.liveCount > 0 && (
                    <div className="mt-2 w-full max-w-[92%] rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-2.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          {msg.repairedChannel.name}: {msg.repairedChannel.liveCount}টি লাইভ সার্ভার পাওয়া গেছে
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => {
                            setOpen(false);
                            navigate(`/channel/${encodeURIComponent(msg.repairedChannel!.id)}`);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#040711] text-xs font-bold cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          এখনই চালু করুন
                        </button>
                        {!msg.repairedChannel.corsAllowed && (
                          <button
                            onClick={() => {
                              setOpen(false);
                              navigate('/download');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1d3d] border border-cyan-500/35 text-cyan-200 text-[11px] font-semibold cursor-pointer"
                          >
                            TV M3U লিংক
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Official Site fallback when no free public stream */}
                  {msg.repairedChannel && msg.repairedChannel.liveCount === 0 && safeOfficial && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <a
                        href={safeOfficial}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-medium"
                      >
                        {msg.repairedChannel.name} Official Site
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}

                  {/* Verified Working Alternatives */}
                  {msg.alternatives && msg.alternatives.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.alternatives.map((alt) => (
                        <button
                          key={alt.id}
                          onClick={() => {
                            setOpen(false);
                            navigate(`/channel/${encodeURIComponent(alt.id)}`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-emerald-500/35 text-emerald-200 text-[11px] font-semibold cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          {alt.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Contextual Quick Navigation Buttons */}
                  {msg.quickActions && msg.quickActions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.quickActions.map((qa) => (
                        <button
                          key={qa.to + qa.label}
                          onClick={() => {
                            setOpen(false);
                            navigate(qa.to);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-[11px] font-semibold cursor-pointer"
                        >
                          {qa.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Quick Help Chips on first open */}
            {messages.length === 1 && !sending && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp}
                    onClick={() => void sendMessage(qp)}
                    className="px-2.5 py-1.5 rounded-full bg-[#0d1d3d] hover:bg-[#142b57] border border-[#1d396d] text-cyan-200 text-[11px] font-medium cursor-pointer text-left"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            )}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-cyan-300 px-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>সার্ভার চেক ও সমাধান তৈরি হচ্ছে...</span>
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          {/* Input Box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="p-2.5 bg-[#0b152b] border-t border-[#182c56] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="আপনার সমস্যা বা চ্যানেলের নাম লিখুন..."
              className="flex-1 px-3 py-2 rounded-xl bg-[#040711] border border-[#1e3360] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              aria-label="Send message"
              className="w-9 h-9 rounded-xl bg-[#06b6d4] hover:bg-[#22d3ee] disabled:opacity-40 text-[#040711] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
