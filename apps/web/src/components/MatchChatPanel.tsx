import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sendChatSchema, type ChatMessageDto } from '@krikbuzz/shared';
import { Send, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';

interface MatchChatPanelProps {
  matchId: string;
}

export function MatchChatPanel({ matchId }: MatchChatPanelProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [olderMessages, setOlderMessages] = useState<ChatMessageDto[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const chatQuery = useQuery({
    queryKey: ['match', matchId, 'chat'],
    queryFn: () => api.getChatHistory(matchId, undefined, 30),
  });

  const sendMutation = useMutation({
    mutationFn: (msgText: string) => api.sendChatMessage(matchId, { text: msgText }),
    onSuccess: (res) => {
      setText('');
      setErrorMsg(null);
      queryClient.setQueryData(['match', matchId, 'chat'], (prev: typeof chatQuery.data) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, messages: [...prev.messages, res.message] };
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to send message');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (messageId: string) => api.deleteChatMessage(matchId, messageId),
    onSuccess: (_res, messageId) => {
      setOlderMessages((prev) => prev.filter((m) => m.id !== messageId));
      queryClient.setQueryData(['match', matchId, 'chat'], (prev: typeof chatQuery.data) => {
        if (!prev) return prev;
        return { ...prev, messages: prev.messages.filter((m) => m.id !== messageId) };
      });
    },
  });

  const handleLoadOlder = async () => {
    const cursor = olderCursor === undefined ? chatQuery.data?.nextCursor : olderCursor;
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.getChatHistory(matchId, cursor, 30);
      setOlderMessages((prev) => [...res.messages, ...prev]);
      setOlderCursor(res.nextCursor);
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = sendChatSchema.safeParse({ text });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid message');
      return;
    }
    sendMutation.mutate(parsed.data.text);
  };

  const allMessages = [...olderMessages, ...(chatQuery.data?.messages ?? [])];
  const nextCursor = olderCursor === undefined ? chatQuery.data?.nextCursor : olderCursor;
  const chatEnabled = chatQuery.data?.chatEnabled ?? true;

  return (
    <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
      <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
          Live Fan Chat
        </h2>
        {!chatEnabled && (
          <span className="text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
            Chat Paused
          </span>
        )}
      </div>

      <div className="p-4 space-y-3">
        {nextCursor && (
          <button
            type="button"
            onClick={() => void handleLoadOlder()}
            disabled={loadingOlder}
            className="w-full py-1.5 rounded text-xs font-semibold bg-paper-100 hover:bg-paper-200 text-slate-700 border border-paper-200"
          >
            {loadingOlder ? 'Loading older messages...' : 'Load older messages'}
          </button>
        )}

        <div className="divide-y divide-paper-100 max-h-64 overflow-y-auto border border-paper-200 rounded bg-paper-50">
          {chatQuery.isLoading ? (
            <p className="p-3 text-xs text-slate-500">Loading chat...</p>
          ) : chatQuery.isError ? (
            <p className="p-3 text-xs text-red-600">Chat is temporarily unavailable.</p>
          ) : allMessages.length === 0 ? (
            <p className="p-3 text-xs text-slate-500">No messages yet. Start the conversation!</p>
          ) : (
            allMessages.map((msg) => (
              <div
                key={msg.id}
                className="px-3 py-2 text-xs sm:text-sm flex items-start justify-between gap-2 bg-white"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="font-bold text-slate-900">{msg.userName}</span>
                    {msg.userRole === 'admin' && (
                      <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-800 font-bold text-[10px] uppercase">
                        Admin
                      </span>
                    )}
                    <span className="text-slate-400 score-nums">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-slate-800 mt-0.5 break-words">{msg.text}</p>
                </div>

                {user?.role === 'admin' && (
                  <button
                    type="button"
                    aria-label={`Delete message from ${msg.userName}`}
                    onClick={() => deleteMutation.mutate(msg.id)}
                    className="text-slate-400 hover:text-red-600 p-1 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        {!user ? (
          <div className="rounded bg-paper-100 border border-paper-200 p-3 text-xs sm:text-sm text-slate-700">
            <Link to="/login" className="text-turf-600 font-semibold hover:underline">
              Sign in
            </Link>{' '}
            to join the fan chat.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2">
            {errorMsg && (
              <div
                role="alert"
                className="rounded bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium"
              >
                {errorMsg}
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={!chatEnabled || sendMutation.isPending}
                maxLength={300}
                placeholder={chatEnabled ? 'Say something about the match...' : 'Chat is disabled'}
                aria-label="Chat message"
                className="flex-1 rounded bg-white border border-paper-300 px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!chatEnabled || sendMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-sm font-semibold bg-turf-500 hover:bg-turf-600 disabled:opacity-50 text-white transition-colors"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Send
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
