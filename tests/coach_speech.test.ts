// REQ: coach_speech - the coach reads its texts aloud through the
// browser's built-in speech synthesis: Swedish voice, automatic while
// the setting is on, silent by default, stopped on toggle-off and pause.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  COACH_SPEECH_LANG,
  COACH_SPEECH_PITCH,
  COACH_SPEECH_RATE,
  createCoachSpeaker,
  pickSwedishVoice,
  stripDemoMark,
} from "../src/speech.ts";
import type { SpeechSynth, SpeechUtterance } from "../src/speech.ts";
import { startClientGame } from "../src/client_game.ts";
import type { ThinSender } from "../src/client_game.ts";
import type { ServerAction, ServerSession } from "../src/session_client.ts";
import type { DocumentLike, ElementLike } from "../src/view.ts";
import { createStore } from "../server/sessions.js";
import type { SessionStore } from "../server/sessions.js";
import type { StorageLike } from "../src/controller.ts";
import { loadViewPrefs, saveViewPrefs } from "../src/view_prefs.ts";
import { createGame } from "../src/controller.ts";

interface FakeUtterance extends SpeechUtterance {
  voice: unknown;
  onend?: (() => void) | null;
  onerror?: (() => void) | null;
}

function makeSynth(voices: readonly { lang: string }[] = []): SpeechSynth & {
  readonly cancels: number;
  readonly spoken: FakeUtterance[];
} {
  let cancels = 0;
  const spoken: FakeUtterance[] = [];
  return {
    get cancels() {
      return cancels;
    },
    spoken,
    cancel: () => {
      cancels += 1;
    },
    speak: (utterance: SpeechUtterance) => {
      spoken.push(utterance as FakeUtterance);
    },
    getVoices: () => voices,
  };
}

function makeUtterance(text: string): FakeUtterance {
  return { text, lang: "", rate: 0, pitch: 0, voice: null };
}

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const store: Record<string, string> = { ...initial };
  return {
    getItem: (key: string) => (key in store ? store[key] : null),
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
  };
}

describe("coach speech module", () => {
  // REQ: coach_speech
  it("strips the demo suffix so it is never read aloud", () => {
    assert.equal(stripDemoMark("Bra spelat! (demo – no AI key)"), "Bra spelat!");
    assert.equal(stripDemoMark("Bra spelat!"), "Bra spelat!");
  });

  // REQ: coach_speech
  it("prefers a Swedish voice and falls back to the default", () => {
    assert.equal(pickSwedishVoice([{ lang: "en-US" }, { lang: "sv-SE" }])?.lang, "sv-SE");
    assert.equal(pickSwedishVoice([{ lang: "en-US" }]), null);
    assert.equal(pickSwedishVoice([]), null);
  });

  // REQ: coach_speech
  it("speaks Swedish at a neutral rate and pitch, cancelling first", () => {
    const synth = makeSynth([{ lang: "en-US" }]);
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speak("Bra spelat!");
    assert.equal(synth.cancels, 1);
    assert.equal(synth.spoken.length, 1);
    assert.equal(synth.spoken[0].text, "Bra spelat!");
    assert.equal(synth.spoken[0].lang, COACH_SPEECH_LANG);
    assert.equal(synth.spoken[0].rate, COACH_SPEECH_RATE);
    assert.equal(synth.spoken[0].pitch, COACH_SPEECH_PITCH);
    // No Swedish voice: the browser default stays.
    assert.equal(synth.spoken[0].voice, null);
    speaker.speak("Mer tips.");
    assert.equal(synth.cancels, 2);
    assert.equal(synth.spoken.length, 2);
  });

  // REQ: coach_speech
  it("uses the Swedish voice when one exists", () => {
    const swedish = { lang: "sv-SE" };
    const synth = makeSynth([{ lang: "en-US" }, swedish]);
    createCoachSpeaker(synth, makeUtterance).speak("Hej!");
    assert.equal(synth.spoken[0].voice, swedish);
  });

  // REQ: coach_speech
  it("never reads the demo suffix and stays silent without text", () => {
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speak("Bra spelat! (demo – no AI key)");
    assert.equal(synth.spoken[0].text, "Bra spelat!");
    speaker.speak(null);
    speaker.speak("   ");
    assert.equal(synth.spoken.length, 1);
  });

  // REQ: coach_speech
  it("is a no-op without speech synthesis and stops the voice", () => {
    const silent = createCoachSpeaker(null, makeUtterance);
    assert.equal(silent.available, false);
    silent.speak("Hej!");
    silent.stop();
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    assert.equal(speaker.available, true);
    speaker.speak("Hej!");
    speaker.stop();
    assert.equal(synth.cancels, 2);
  });

  // REQ: coach_speech
  it("queues a follow-up behind the ongoing reading instead of cutting it off", () => {
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speak("Första.");
    speaker.speakAfter("Andra.");
    assert.equal(synth.spoken.length, 1);
    synth.spoken[0].onend?.();
    assert.equal(synth.spoken.length, 2);
    assert.equal(synth.spoken[1].text, "Andra.");
    assert.equal(synth.spoken[1].lang, COACH_SPEECH_LANG);
  });

  // REQ: coach_speech
  it("speaks a follow-up at once when nothing is being read", () => {
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speakAfter("Hej!");
    assert.equal(synth.spoken.length, 1);
    assert.equal(synth.spoken[0].text, "Hej!");
  });

  // REQ: coach_speech
  it("drops a queued follow-up on stop and on a new interrupting text", () => {
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speak("Första.");
    speaker.speakAfter("Andra.");
    speaker.stop();
    synth.spoken[0].onend?.();
    assert.equal(synth.spoken.length, 1);
    speaker.speak("Tredje.");
    speaker.speakAfter("Fjärde.");
    speaker.speak("Femte.");
    assert.deepEqual(
      synth.spoken.map((utterance) => utterance.text),
      ["Första.", "Tredje.", "Femte."],
    );
    synth.spoken[2].onend?.();
    assert.equal(synth.spoken.length, 3);
  });

  // REQ: coach_speech
  it("never queues empty or demo-only follow-ups", () => {
    const synth = makeSynth();
    const speaker = createCoachSpeaker(synth, makeUtterance);
    speaker.speak("Första.");
    speaker.speakAfter(null);
    speaker.speakAfter("   ");
    speaker.speakAfter(" (demo – no AI key)");
    synth.spoken[0].onend?.();
    assert.equal(synth.spoken.length, 1);
  });

  // REQ: coach_speech
  it("speech stays off for old saves and round-trips when set", () => {
    const storage = memoryStorage();
    saveViewPrefs(storage, { ...createGame(), coachSpeech: true });
    assert.equal(loadViewPrefs(storage)?.coachSpeech, true);
    const raw = JSON.parse(storage.getItem("chess-view-prefs-v1") as string);
    delete raw.coachSpeech;
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage)?.coachSpeech, false);
    raw.coachSpeech = "yes";
    storage.setItem("chess-view-prefs-v1", JSON.stringify(raw));
    assert.equal(loadViewPrefs(storage), null);
  });
});

interface FakeSquare extends ElementLike {
  children: FakeSquare[];
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  styles: Record<string, string>;
  value: string;
  checked: boolean;
  click(): void;
}

function makeSquare(): FakeSquare {
  const listeners: Record<string, (() => void)[]> = {};
  const children: FakeSquare[] = [];
  const attrs: Record<string, string> = {};
  const styles: Record<string, string> = {};
  let html = "";
  return {
    className: "",
    textContent: null,
    value: "",
    checked: false,
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      children.length = 0;
    },
    children,
    attrs,
    listeners,
    styles,
    style: { setProperty: (name: string, value: string) => void (styles[name] = value) },
    appendChild: (child: ElementLike) => void children.push(child as FakeSquare),
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    addEventListener: (type: string, listener: () => void) => void (listeners[type] ??= []).push(listener),
    click: () => void (listeners["click"] ?? []).forEach((listener) => listener()),
  };
}

function makeContainer(): FakeSquare {
  return makeSquare();
}

function makeDoc(): DocumentLike {
  return { createElement: () => makeSquare() as unknown as ElementLike };
}

function makeCheckbox(): FakeSquare & { setChecked(v: boolean): void } {
  const el = makeSquare() as FakeSquare & { setChecked(v: boolean): void };
  el.setChecked = (value: boolean) => {
    el.checked = value;
    for (const listener of el.listeners["change"] ?? []) listener();
  };
  return el;
}

function squareByName(container: FakeSquare, name: string): FakeSquare {
  const found = container.children.find((sq) => sq.attrs["data-square"] === name);
  assert.ok(found, `missing square ${name}`);
  return found;
}

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 20));
};

function fakeSpeaker(): {
  readonly spoken: string[];
  readonly queued: string[];
  stops: number;
  readonly speaker: {
    speak(text: string | null): void;
    speakAfter(text: string | null): void;
    stop(): void;
    readonly available: boolean;
  };
} {
  const spoken: string[] = [];
  const queued: string[] = [];
  let stops = 0;
  return {
    spoken,
    queued,
    get stops() {
      return stops;
    },
    set stops(value: number) {
      stops = value;
    },
    speaker: {
      speak: (text: string | null) => {
        if (text !== null) spoken.push(text);
      },
      speakAfter: (text: string | null) => {
        if (text !== null) {
          queued.push(text);
          spoken.push(text);
        }
      },
      stop: () => {
        stops += 1;
      },
      available: true,
    },
  };
}

describe("coach speech in the game", () => {
  let dir: string;
  let store: SessionStore;
  let id: string;
  let savedDelay: string | undefined;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-speech-"));
    savedDelay = process.env.COACH_MOVE_DELAY_MS;
    process.env.COACH_MOVE_DELAY_MS = "0";
    store = createStore(path.join(dir, "sessions.db"), {
      engines: {
        stockfish: {
          async analyse() {
            return {
              score: { cp: 20, mate: null },
              best: { from: "e7", to: "e5" },
              lines: [],
            };
          },
          async play() {
            return { move: { from: "e7", to: "e5" }, score: null };
          },
        },
        maia: {
          async analyse() {
            return { probs: [] };
          },
          async play() {
            return null;
          },
        },
      },
      coach: {
        async setup() {
          return { humanColor: "white", lineKey: null, focus: "Se matt", fake: true, debug: null };
        },
        async chooseMove() {
          return {
            from: "e7",
            to: "e5",
            comment: "Jag tar plats i centrum.",
            watch: "Se upp för vad e5-bonden hotar.",
            layers: [],
            fake: true,
            debug: null,
          };
        },
        async feedback() {
          return { text: "Bra tänkt med e4.", fake: true, debug: null };
        },
        async hint() {
          return { text: "Titta på centrum.", fake: true, debug: null };
        },
      },
    });
    id = (await store.create()).id;
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedDelay === undefined) delete process.env.COACH_MOVE_DELAY_MS;
    else process.env.COACH_MOVE_DELAY_MS = savedDelay;
  });

  function sender(): ThinSender {
    return async (action: ServerAction): Promise<ServerSession | null> => {
      try {
        const session = await store.applyAction(id, action);
        return { id, state: session.state, analysis: session.analysis };
      } catch {
        return null;
      }
    };
  }

  // REQ: coach_speech - automatic reading of feedback and both hint
  // levels while the setting is on, silent by default, demo suffix
  // never read, thinking text never read.
  it("reads feedback and hints aloud only while the setting is on", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const initial: ServerSession = { id, state: record.state, analysis: record.analysis };
    const container = makeContainer();
    const engineHints = makeSquare();
    const feedbackHints = makeCheckbox();
    const speechToggle = makeCheckbox();
    const tip = makeSquare();
    const fake = fakeSpeaker();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown) => ({
      ok: true,
      json: async () =>
        String(url).endsWith("/hint")
          ? { text: "Titta på centrum.", fake: true }
          : { text: "Bra spelat med e4.", fake: true },
    })) as unknown as typeof fetch;
    try {
      const stop = startClientGame(container, makeDoc(), {
        sender: sender(),
        initial,
        fetchAnalysis: async () => null,
        engineHintsElement: engineHints,
        feedbackHintsElement: feedbackHints,
        speechToggleElement: speechToggle,
        tipElement: tip,
        speaker: fake.speaker,
      });
      try {
        feedbackHints.setChecked(true);
        squareByName(container, "e2").click();
        squareByName(container, "e4").click();
        await tick();
        squareByName(container, "e7").click();
        squareByName(container, "e5").click();
        await tick();
        await tick();
        await tick();
        assert.ok(fake.spoken.length === 0, `silent by default: ${JSON.stringify(fake.spoken)}`);
        speechToggle.setChecked(true);
        tip.click();
        await tick();
        await tick();
        assert.ok(
          fake.spoken.some((text) => text.includes("Titta på centrum.")),
          JSON.stringify(fake.spoken),
        );
        assert.ok(
          fake.spoken.every((text) => !text.includes("demo")),
          JSON.stringify(fake.spoken),
        );
      } finally {
        stop();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // REQ: coach_speech - turning the setting off stops the voice at once.
  it("stops the voice when the setting is turned off", async () => {
    const record = await store.get(id);
    assert.ok(record !== null && record.analysis);
    const initial: ServerSession = { id, state: record.state, analysis: record.analysis };
    const container = makeContainer();
    const speechToggle = makeCheckbox();
    const fake = fakeSpeaker();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis: async () => null,
      speechToggleElement: speechToggle,
      speaker: fake.speaker,
    });
    try {
      speechToggle.setChecked(true);
      const stopsBefore = fake.stops;
      speechToggle.setChecked(false);
      assert.equal(fake.stops, stopsBefore + 1);
    } finally {
      stop();
    }
  });

  // REQ: coach_speech - the two coach-game texts are read as separate
  // utterances in order, and pausing stops the voice at once.
  it("reads both coach-game parts in order and stops on pause", async () => {
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const initial: ServerSession = { id, state: started.state, analysis: started.analysis };
    const container = makeContainer();
    const engineHints = makeSquare();
    const speechToggle = makeCheckbox();
    const pause = makeSquare();
    const fake = fakeSpeaker();
    const storage = memoryStorage();
    const stop = startClientGame(container, makeDoc(), {
      sender: sender(),
      initial,
      fetchAnalysis: async () => null,
      engineHintsElement: engineHints,
      speechToggleElement: speechToggle,
      coachPauseElement: pause,
      speaker: fake.speaker,
      viewStorage: storage,
    });
    try {
      speechToggle.setChecked(true);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      const deadline = Date.now() + 15000;
      while (fake.spoken.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.ok(fake.spoken.length > 0, "coach reply is read aloud");
      assert.ok(
        fake.spoken.every((text) => !text.includes("Coachen tänker")),
        JSON.stringify(fake.spoken),
      );
      const spokenBefore = fake.spoken.length;
      const stopsBefore = fake.stops;
      pause.click();
      assert.equal(fake.stops, stopsBefore + 1);
      await tick();
      await tick();
      assert.equal(fake.spoken.length, spokenBefore, "pause adds no new reading");
    } finally {
      stop();
    }
  });

  // REQ: coach_speech - the move comment starts reading as soon as it
  // arrives, before the coach's reply has landed; the reply follows as a
  // second, queued utterance instead of restarting or cutting off the
  // first one.
  it("reads the move comment first and queues the coach reply behind it", async () => {
    const started = await store.applyAction(id, {
      type: "newGame",
      mode: "vs-computer",
      humanColor: "white",
      aiLevel: 3,
      maiaRating: 1500,
      coach: true,
    });
    assert.ok(started.analysis);
    const initial: ServerSession = { id, state: started.state, analysis: started.analysis };
    const container = makeContainer();
    const speechToggle = makeCheckbox();
    const fake = fakeSpeaker();
    const real = sender();
    let allowComment = false;
    let allowMove = false;
    const gated: ThinSender = async (action: ServerAction): Promise<ServerSession | null> => {
      if (action.type === "coachComment") {
        while (!allowComment) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (action.type === "computerMove") {
        while (!allowMove) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return real(action);
    };
    const stop = startClientGame(container, makeDoc(), {
      sender: gated,
      initial,
      fetchAnalysis: async () => null,
      speechToggleElement: speechToggle,
      speaker: fake.speaker,
      viewStorage: memoryStorage(),
    });
    try {
      speechToggle.setChecked(true);
      squareByName(container, "e2").click();
      squareByName(container, "e4").click();
      await tick();
      await tick();
      allowComment = true;
      const first = Date.now() + 15000;
      while (fake.spoken.length === 0 && Date.now() < first) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(fake.spoken.length, 1);
      assert.ok(fake.spoken[0].includes("Bra tänkt"), JSON.stringify(fake.spoken));
      await tick();
      await tick();
      assert.equal(fake.spoken.length, 1, "the reply is still gated");
      allowMove = true;
      const second = Date.now() + 15000;
      while (fake.spoken.length < 2 && Date.now() < second) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(fake.spoken.length, 2);
      assert.ok(
        fake.spoken[1].includes("centrum") || fake.spoken[1].includes("Se upp"),
        JSON.stringify(fake.spoken),
      );
      assert.deepEqual(fake.queued, [fake.spoken[1]]);
      assert.ok(
        fake.spoken.every((text) => !text.includes("Coachen tänker")),
        JSON.stringify(fake.spoken),
      );
    } finally {
      stop();
    }
  });
});
