import { useMutation } from '@tanstack/react-query';
import { askMatchSchema, type AskMatchResponse } from '@krikbuzz/shared';
import { Mic, MicOff, Send } from 'lucide-react';
import { Fragment, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function FormattedAiText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: Array<{ type: 'p'; text: string } | { type: 'ul'; items: string[] }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('* ') || line.startsWith('- ')) {
      const itemText = line.slice(2).trim();
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'ul') {
        last.items.push(itemText);
      } else {
        blocks.push({ type: 'ul', items: [itemText] });
      }
    } else {
      blocks.push({ type: 'p', text: line });
    }
  }

  return (
    <div className="space-y-2 text-slate-800 leading-relaxed text-sm">
      {blocks.map((block, idx) =>
        block.type === 'ul' ? (
          <ul key={idx} className="list-disc list-inside space-y-1 pl-1 text-slate-700">
            {block.items.map((item, i) => (
              <li key={i}>{renderInlineBold(item)}</li>
            ))}
          </ul>
        ) : (
          <p key={idx}>{renderInlineBold(block.text)}</p>
        ),
      )}
    </div>
  );
}

interface AskMatchPanelProps {
  matchId: string;
}

const QUICK_QUESTIONS = [
  'Who is currently batting?',
  'What is the current run rate?',
  'How did the previous over go?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const user = useAuthStore((s) => s.user);
  const [question, setQuestion] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AskMatchResponse | null>(null);
  const speechSupported = Boolean(getSpeechRecognition());

  const askMutation = useMutation({
    mutationFn: (q: string) => api.askMatch(matchId, { question: q }),
    onSuccess: (data) => {
      setErrorMsg(null);
      setResult(data);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to reach match assistant');
    },
  });

  const submitQuestion = (q: string) => {
    setErrorMsg(null);
    const parsed = askMatchSchema.safeParse({ question: q });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid question');
      return;
    }
    setQuestion(parsed.data.question);
    askMutation.mutate(parsed.data.question);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitQuestion(question);
  };

  const handleVoiceAsk = () => {
    const SpeechCtor = getSpeechRecognition();
    if (!SpeechCtor) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setErrorMsg('Voice input requires HTTPS or localhost.');
      return;
    }
    setErrorMsg(null);
    try {
      const recognition = new SpeechCtor();
      recognitionRef.current = recognition;
      recognition.lang = 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      setListening(true);
      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          submitQuestion(transcript);
        }
      };
      recognition.onerror = (event) => {
        const code = event?.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setErrorMsg(
            'Microphone or browser speech service was blocked. Enable mic permission (or use Chrome/Edge if Brave blocks Web Speech) or type your question.',
          );
        } else if (code === 'network') {
          setErrorMsg(
            'Browser speech service is unreachable (Brave blocks Google Speech API by default). Try Chrome/Edge or type your question.',
          );
        } else if (code === 'no-speech') {
          setErrorMsg('No speech detected. Please speak clearly and try again.');
        } else if (code === 'audio-capture') {
          setErrorMsg('No microphone found. Check your audio input device and try again.');
        } else {
          setErrorMsg('Voice recognition failed. Please try typing your question.');
        }
        setListening(false);
      };
      recognition.onend = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setErrorMsg('Voice recognition requires HTTPS or a supported browser.');
      setListening(false);
    }
  };

  return (
    <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
      <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
          Ask the Match
        </h2>
        <span className="text-[11px] font-medium text-slate-500">Match Stats Q&amp;A</span>
      </div>

      <div className="p-4 space-y-3">
        {!user ? (
          <div className="rounded bg-paper-100 border border-paper-200 p-3 text-xs sm:text-sm text-slate-700">
            <Link to="/login" className="text-turf-600 font-semibold hover:underline">
              Sign in
            </Link>{' '}
            to ask questions about this match.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={askMutation.isPending}
                  onClick={() => submitQuestion(q)}
                  className="text-xs px-2.5 py-1 rounded bg-paper-100 hover:bg-paper-200 text-slate-700 border border-paper-200 font-medium transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={askMutation.isPending}
                maxLength={300}
                placeholder="Ask about batters, run rate, target..."
                aria-label="Ask the Match question"
                className="flex-1 rounded bg-white border border-paper-300 px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={handleVoiceAsk}
                  disabled={askMutation.isPending || listening}
                  aria-label="Ask using voice"
                  title="Ask using voice"
                  className="inline-flex items-center justify-center px-2.5 py-1.5 rounded bg-paper-100 hover:bg-paper-200 disabled:opacity-50 text-slate-700 border border-paper-300 transition-colors"
                >
                  {listening ? (
                    <MicOff className="w-4 h-4 text-red-600" aria-hidden="true" />
                  ) : (
                    <Mic className="w-4 h-4 text-turf-600" aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="submit"
                disabled={askMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-sm font-semibold bg-turf-500 hover:bg-turf-600 disabled:opacity-50 text-white transition-colors"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {askMutation.isPending ? 'Checking...' : 'Ask'}
              </button>
            </form>

            {errorMsg && (
              <div
                role="alert"
                className="rounded bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium"
              >
                {errorMsg}
              </div>
            )}

            {result && (
              <div className="rounded bg-paper-50 border border-paper-200 p-3.5 space-y-2">
                <FormattedAiText text={result.answer} />
                <div className="text-[11px] text-slate-500 border-t border-paper-200 pt-2">
                  {result.disclaimer} (Ball #{result.groundedAtSeq})
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
