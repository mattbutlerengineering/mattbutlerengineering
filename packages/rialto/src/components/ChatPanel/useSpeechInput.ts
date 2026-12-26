import { useCallback, useEffect, useRef, useState } from "react";

/** The slice of the browser's SpeechRecognition that voice input uses. */
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang?: string;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

type RecognitionCtor = new () => Recognition;

/** Why listening stopped without being asked to: the microphone is blocked, or anything else. */
export type SpeechInputError = "blocked" | "failed";

interface SpeechInput {
  /** The browser can listen. False on browsers without speech recognition. */
  readonly supported: boolean;
  readonly listening: boolean;
  /** Live, unfinalized words currently being recognized. Cleared when finalized or stopped. */
  readonly interimTranscript: string;
  readonly error: SpeechInputError | null;
  readonly toggle: () => void;
}

function recognitionCtor(): RecognitionCtor | undefined {
  const scope = globalThis as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

/** Errors that mean the person has not allowed (or cannot allow) the microphone. */
const BLOCKED = new Set(["not-allowed", "service-not-allowed"]);

/** Not failures: a silence in continuous mode, and our own stop. Listening ends without an alert. */
const QUIET = new Set(["no-speech", "aborted"]);

/**
 * Dictation for the composer. Each settled phrase goes to `onPhrase`; phrases still being
 * recognised are exposed as `interimTranscript` so the composer can preview them without
 * mutating finalized input. Nothing is sent: the person reviews what was heard. Listening
 * stops when the panel unmounts.
 */
export function useSpeechInput(
  enabled: boolean,
  onPhrase: (phrase: string) => void,
  suspended = false,
  lang?: string
): SpeechInput {
  const Ctor = enabled ? recognitionCtor() : undefined;
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<SpeechInputError | null>(null);
  const activeRef = useRef<Recognition | null>(null);
  const onPhraseRef = useRef(onPhrase);
  useEffect(() => {
    onPhraseRef.current = onPhrase;
  });

  useEffect(
    () => () => {
      const recognition = activeRef.current;
      if (!recognition) return;
      // The browser still fires result, error and end after abort; none of them may touch state.
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
      activeRef.current = null;
    },
    []
  );

  // Dictation cannot go on once the conversation moves to a person.
  useEffect(() => {
    if (suspended) activeRef.current?.stop();
  }, [suspended]);

  const toggle = useCallback(() => {
    if (!Ctor) return;
    if (activeRef.current) {
      activeRef.current.stop();
      setInterimTranscript("");
      return;
    }
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    if (lang) recognition.lang = lang;
    recognition.onresult = (event) => {
      const interimParts: string[] = [];
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result || result.isFinal) continue;
        const text = result[0]?.transcript.trim();
        if (text) interimParts.push(text);
      }
      setInterimTranscript(interimParts.join(" "));
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result?.isFinal) continue;
        const phrase = result[0]?.transcript.trim();
        if (phrase) onPhraseRef.current(phrase);
      }
    };
    recognition.onerror = (event) => {
      if (!QUIET.has(event.error)) setError(BLOCKED.has(event.error) ? "blocked" : "failed");
      setListening(false);
      setInterimTranscript("");
      activeRef.current = null;
    };
    recognition.onend = () => {
      setListening(false);
      setInterimTranscript("");
      activeRef.current = null;
    };
    setError(null);
    setInterimTranscript("");
    activeRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch (err) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      activeRef.current = null;
      setListening(false);
      setError(err instanceof Error && err.name === "NotAllowedError" ? "blocked" : "failed");
    }
  }, [Ctor, lang]);

  return {
    supported: Ctor !== undefined,
    listening,
    interimTranscript: listening ? interimTranscript : "",
    error,
    toggle,
  };
}
