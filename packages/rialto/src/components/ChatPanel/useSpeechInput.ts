import { useCallback, useEffect, useRef, useState } from "react";

interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

function findCtor(): RecognitionCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, RecognitionCtor | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export type SpeechError = "denied" | "no-speech" | "failed" | null;

/**
 * Browser dictation. Audio never leaves the browser's own API; final transcripts go to
 * `onTranscript`, which puts them in the composer for review (never auto-sent).
 */
export function useSpeechInput(onTranscript: (text: string) => void, lang: string) {
  const [supported] = useState(() => findCtor() !== undefined);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<SpeechError>(null);
  const [stoppedOnce, setStoppedOnce] = useState(false);
  const ref = useRef<Recognition | null>(null);
  const cbRef = useRef(onTranscript);
  useEffect(() => {
    cbRef.current = onTranscript;
  });

  const stop = useCallback(() => ref.current?.stop(), []);

  const start = useCallback(() => {
    const Ctor = findCtor();
    if (!Ctor || ref.current) return;
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = lang;
    rec.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r?.isFinal) text += r[0].transcript;
      }
      if (text.trim()) cbRef.current(text.trim());
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setError("denied");
      else if (e.error === "no-speech") setError("no-speech");
      else if (e.error !== "aborted") setError("failed");
    };
    rec.onend = () => {
      ref.current = null;
      setListening(false);
      setStoppedOnce(true);
    };
    ref.current = rec;
    setError(null);
    setListening(true);
    rec.start();
  }, [lang]);

  useEffect(() => () => ref.current?.stop(), []);

  // Escape stops dictation from anywhere in the page while it is listening.
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") ref.current?.stop();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [listening]);

  return { supported, listening, stoppedOnce, error, start, stop };
}
