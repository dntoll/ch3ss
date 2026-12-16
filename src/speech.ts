// REQ: coach_speech - the coach reads its texts aloud through the
// browser's built-in speech synthesis. The game logic never touches
// the voice API directly: it calls this small module with the plain
// coach text, and the module owns language, rate, pitch, voice choice
// and interrupting earlier readings. Importing this module pulls in
// no game logic, so both clients can use it.
export const COACH_SPEECH_LANG = "sv-SE";
export const COACH_SPEECH_RATE = 1.0;
export const COACH_SPEECH_PITCH = 1.0;

// REQ: coach_speech - the visible demo marker is presentation only: it
// is never part of what is read aloud.
export const DEMO_SPEECH_SUFFIX = " (demo – no AI key)";

export function stripDemoMark(text: string): string {
  return text.endsWith(DEMO_SPEECH_SUFFIX) ? text.slice(0, -DEMO_SPEECH_SUFFIX.length) : text;
}

export interface SpeechVoice {
  readonly lang: string;
}

// REQ: coach_speech - the smallest shape the browser voice needs. The
// real SpeechSynthesisUtterance satisfies it structurally, so the
// production factory can pass the native objects straight through.
export interface SpeechUtterance {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice: unknown;
}

// REQ: coach_speech - the end handlers the queued follow-up reading
// waits on. The real utterance carries them; plain test doubles simply
// leave them unset and never advance the queue on their own.
interface EndableUtterance extends SpeechUtterance {
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynth {
  cancel(): void;
  speak(utterance: SpeechUtterance): void;
  getVoices(): readonly SpeechVoice[];
}

// REQ: coach_speech - prefer a Swedish voice, otherwise leave the
// voice unset so the browser falls back to its default voice.
export function pickSwedishVoice(voices: readonly SpeechVoice[]): SpeechVoice | null {
  return voices.find((voice) => voice.lang.toLowerCase().startsWith("sv")) ?? null;
}

export interface CoachSpeaker {
  readonly available: boolean;
  speak(text: string | null): void;
  speakAfter(text: string | null): void;
  stop(): void;
}

// REQ: coach_speech - one utterance per text in Swedish at a neutral
// rate and pitch. Every new text cancels the ongoing reading first so
// quick moves never queue audio; empty texts and the thinking spinner
// are never spoken because callers only pass finished coach texts. The
// one exception is a queued follow-up: it waits behind the ongoing
// reading and starts when it ends, so the coach-game reply never cuts
// off the move comment read just before it.
export function createCoachSpeaker(
  synth: SpeechSynth | null,
  makeUtterance: (text: string) => SpeechUtterance,
): CoachSpeaker {
  if (synth === null) {
    return {
      available: false,
      speak: () => {},
      speakAfter: () => {},
      stop: () => {},
    };
  }
  const device: SpeechSynth = synth;
  let speaking = false;
  const queued: string[] = [];
  let epoch = 0;
  const voice: CoachSpeaker = {
    available: true,
    speak: (text: string | null) => {
      const clean = stripDemoMark(text ?? "").trim();
      if (clean === "") return;
      epoch += 1;
      queued.length = 0;
      try {
        device.cancel();
      } catch {
        // Speech must never break the game: a denied or missing voice
        // simply leaves the text on screen.
      }
      speaking = false;
      sayNow(clean);
    },
    speakAfter: (text: string | null) => {
      const clean = stripDemoMark(text ?? "").trim();
      if (clean === "") return;
      if (speaking) queued.push(clean);
      else sayNow(clean);
    },
    stop: () => {
      epoch += 1;
      queued.length = 0;
      speaking = false;
      try {
        device.cancel();
      } catch {
        // Same as above: stopping a missing voice is a no-op.
      }
    },
  };
  function sayNow(clean: string): void {
    const turn = ++epoch;
    const finish = (): void => {
      // A cancelled reading ends late: only the latest turn advances.
      if (turn !== epoch) return;
      const next = queued.shift();
      if (next === undefined) {
        speaking = false;
        return;
      }
      sayNow(next);
    };
    try {
      const utterance = makeUtterance(clean);
      utterance.lang = COACH_SPEECH_LANG;
      utterance.rate = COACH_SPEECH_RATE;
      utterance.pitch = COACH_SPEECH_PITCH;
      const swedish = pickSwedishVoice(device.getVoices());
      if (swedish !== null) utterance.voice = swedish;
      const endable = utterance as EndableUtterance;
      endable.onend = finish;
      endable.onerror = finish;
      speaking = true;
      device.speak(utterance);
    } catch {
      // Speech must never break the game: a denied or missing voice
      // simply leaves the text on screen.
      speaking = false;
      queued.length = 0;
    }
  }
  return voice;
}

// REQ: coach_speech - the production voice: the browser's own
// speechSynthesis when it exists, otherwise a silent no-op so the
// game works unchanged where speech is unavailable.
export function browserCoachSpeaker(): CoachSpeaker {
  const synth =
    (globalThis as { readonly speechSynthesis?: SpeechSynth }).speechSynthesis ?? null;
  return createCoachSpeaker(synth, (text) => new SpeechSynthesisUtterance(text));
}
