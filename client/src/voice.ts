// Voice assistant helpers — the browser's own Web Speech API, nothing else.
//
// Speech recognition (microphone → text) powers dictating a task and the
// spoken page commands; speech synthesis reads the final report summary
// aloud. Both are feature-detected: browsers without them (Firefox, some
// in-app webviews) get a clear "voice isn't supported here" message in the
// UI instead of a dead button. The microphone is only ever touched when
// the user taps a mic button — recognition.start() is what triggers the
// browser's permission prompt, and nothing in this module runs on load.

type RecognitionAlternative = { transcript: string };
type RecognitionResult = {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
};
type RecognitionEvent = {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
};
type RecognitionErrorEvent = { error: string };

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function voiceRecognitionSupported(): boolean {
  return recognitionCtor() != null;
}

export function voiceSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export type Recognizer = {
  start: () => void;
  stop: () => void;
};

// NOTE: listening is started directly from the tap — never gated behind a
// getUserMedia "prime". An earlier version awaited getUserMedia before
// starting recognition, and in an app's built-in browser view that promise
// can hang forever (the host never answers the permission request) or the
// just-released mic makes the following recognition start fail: the button
// flipped to "voice on" but the mic never opened and nothing explained why.
// Speech recognition requests the microphone itself, synchronously inside
// the tap, and reports a blocked mic through its own error events.

export function createRecognizer(handlers: {
  // Fired when recognition actually starts capturing — proof the mic is
  // live. The UI uses it to cancel its "mic never started" watchdog.
  onStart: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  // `fatal` is true when retrying in this browser view is pointless
  // (mic blocked, or no microphone at all) so the UI can end the session
  // cleanly instead of leaving a "voice on" state that does nothing.
  onError: (message: string, fatal: boolean) => void;
  onEnd: () => void;
}): Recognizer | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = "";
  let errored = false;
  let heardAnything = false;
  let stoppedOnPurpose = false;
  rec.onstart = () => handlers.onStart();
  rec.onresult = (e) => {
    heardAnything = true;
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i];
      if (!result) continue;
      const alt = result[0];
      if (!alt) continue;
      if (result.isFinal) finalText += alt.transcript;
      else interim += alt.transcript;
    }
    if (interim) handlers.onInterim(interim);
    if (finalText.trim()) {
      const done = finalText;
      finalText = "";
      handlers.onFinal(done);
      try {
        rec.stop();
      } catch {
        // Already stopping — onend still fires.
      }
    }
  };
  rec.onerror = (e) => {
    errored = true;
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      handlers.onError(
        "Microphone is blocked here — allow microphone access for this site in your browser settings (or open this page in Chrome), then tap the mic again.",
        true,
      );
    } else if (e.error === "audio-capture") {
      handlers.onError("No microphone was found on this device.", true);
    } else if (e.error === "no-speech") {
      handlers.onError("I didn't hear anything — tap the mic and speak again.", false);
    } else if (e.error === "network") {
      handlers.onError(
        "Speech recognition needs an internet connection — check your connection, then tap the mic and speak again.",
        false,
      );
    } else if (e.error !== "aborted") {
      handlers.onError("Voice input stopped — tap the mic to try again.", false);
    }
  };
  rec.onend = () => {
    if (!errored && finalText.trim()) {
      const done = finalText;
      finalText = "";
      handlers.onFinal(done);
    } else if (!errored && !heardAnything && !stoppedOnPurpose) {
      // Some browser views end recognition silently — no result, no error
      // (Chrome normally reports this as a "no-speech" error instead).
      // Without this, the button just flips back with no explanation and
      // looks broken.
      handlers.onError("I didn't hear anything — tap the mic and speak again.", false);
    }
    handlers.onEnd();
  };
  return {
    start: () => {
      try {
        rec.start();
      } catch {
        // Starting twice throws in some browsers; the live session wins.
      }
    },
    stop: () => {
      stoppedOnPurpose = true;
      try {
        rec.stop();
      } catch {
        // Nothing to stop.
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Speaking (text-to-speech) with a tiny shared state, so the composer bar,
// the floating controls and the report panel all agree on whether the
// assistant is currently talking — and any Stop button stops it.
// ---------------------------------------------------------------------------

let speakingNow = false;
const speakingListeners = new Set<(v: boolean) => void>();

function setSpeaking(v: boolean) {
  if (speakingNow === v) return;
  speakingNow = v;
  speakingListeners.forEach((cb) => cb(v));
}

export function subscribeSpeaking(cb: (v: boolean) => void): () => void {
  speakingListeners.add(cb);
  return () => {
    speakingListeners.delete(cb);
  };
}

export function isSpeakingNow(): boolean {
  return speakingNow;
}

// Bumped by every speakText / stopSpeaking call, so a stale utterance's
// callbacks (or a watchdog from an older reply) can never advance or end
// a newer one.
let speakGen = 0;
let speakWatchdog: ReturnType<typeof setTimeout> | null = null;

function clearSpeakWatchdog() {
  if (speakWatchdog != null) {
    clearTimeout(speakWatchdog);
    speakWatchdog = null;
  }
}

// Split into sentence-sized chunks: Android Chrome silently truncates or
// drops long single utterances (roughly past 15 seconds of speech), which
// made report read-outs stop mid-way — or never start.
function chunkForSpeech(text: string): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    const piece = s.trim();
    if (!piece) continue;
    if (piece.length > 180) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      for (let i = 0; i < piece.length; i += 180) chunks.push(piece.slice(i, i + 180));
    } else if (current && current.length + 1 + piece.length > 180) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

export function speakText(text: string): boolean {
  if (!voiceSynthesisSupported()) return false;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return false;
  const synth = window.speechSynthesis;
  const gen = ++speakGen;
  clearSpeakWatchdog();
  try {
    synth.cancel();
    // Android Chrome can leave synthesis paused after a cancel; without
    // resume() the next utterance is queued forever and nothing is heard.
    synth.resume();
  } catch {
    // If cancel/resume misbehaves, still try to speak below.
  }
  const chunks = chunkForSpeech(clean.slice(0, 1200));
  setSpeaking(true);
  const speakChunk = (index: number) => {
    if (gen !== speakGen) return;
    const chunk = chunks[index];
    if (chunk == null) {
      clearSpeakWatchdog();
      setSpeaking(false);
      return;
    }
    let advanced = false;
    const advance = () => {
      if (advanced || gen !== speakGen) return;
      advanced = true;
      clearSpeakWatchdog();
      speakChunk(index + 1);
    };
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.rate = 1;
    utterance.onend = advance;
    utterance.onerror = advance;
    // Watchdog: if neither onend nor onerror ever fires (a known stuck
    // state when the browser has no voice ready), move on instead of
    // leaving the assistant "speaking" forever — which also blocked the
    // follow-up listening.
    const estMs = Math.min(30000, Math.max(4000, 2500 + chunk.length * 110));
    speakWatchdog = setTimeout(advance, estMs);
    try {
      synth.resume();
      synth.speak(utterance);
    } catch {
      advance();
    }
  };
  speakChunk(0);
  return true;
}

export function stopSpeaking() {
  speakGen++;
  clearSpeakWatchdog();
  if (voiceSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Nothing playing.
    }
  }
  setSpeaking(false);
}
