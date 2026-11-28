import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAIA_HISTORY,
  MAIA_TOKEN_DIM,
  MAIA_VOCAB_SIZE,
  decodeMaiaMove,
  encodeMaiaInput,
  firstPlayableUci,
  getAllPossibleMoves,
  mirrorMoveUci,
  mirrorSquareUci,
  tokenizeBoard,
} from "../src/engines/maia_encode.ts";

const FIXTURES = join(process.cwd(), "tests", "fixtures");

interface FixturePosition {
  label: string;
  fen: string;
  elo: number;
  tokens12_b64: string;
  tokens97_b64: string;
  legal_mask: number[];
  top_moves: { uci: string; index: number; prob: number }[];
  argmax_uci: string;
  argmax_index: number;
  prob_sum: number;
}

function loadVectors(): FixturePosition[] {
  const raw = readFileSync(join(FIXTURES, "maia3_vectors.json"), "utf8");
  return (JSON.parse(raw) as { positions: FixturePosition[] }).positions;
}

function f32(b64: string): Float32Array {
  const buf = Buffer.from(b64, "base64");
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

function officialVocab(): string[] {
  const raw = readFileSync(join(FIXTURES, "all_moves_maia3.json"), "utf8");
  return Object.keys(JSON.parse(raw) as Record<string, number>);
}

// REQ: maia_engine
describe("maia move vocabulary", () => {
  it("matches the official 4352-entry order exactly", () => {
    const moves = getAllPossibleMoves();
    assert.equal(moves.length, MAIA_VOCAB_SIZE);
    assert.deepEqual(moves, officialVocab());
    assert.equal(moves[0], "a1a1");
    assert.equal(moves[4095], "h8h8");
    assert.equal(moves[4096], "a7a8q");
    assert.equal(moves[MAIA_VOCAB_SIZE - 1], "h7h8n");
  });

  it("mirrors squares and moves vertically", () => {
    assert.equal(mirrorSquareUci("e2"), "e7");
    assert.equal(mirrorSquareUci("a1"), "a8");
    assert.equal(mirrorMoveUci("e2e4"), "e7e5");
    assert.equal(mirrorMoveUci("e7e8q"), "e2e1q");
  });
});

// REQ: maia_engine
describe("maia board encoding", () => {
  it("reproduces the official single-frame tokens on reference positions", () => {
    for (const pos of loadVectors()) {
      const expected = f32(pos.tokens12_b64);
      assert.equal(expected.length, 64 * 12);
      assert.deepEqual(Array.from(tokenizeBoard(pos.fen)), Array.from(expected));
    }
  });

  it("reproduces the official 8-frame history input", () => {
    for (const pos of loadVectors()) {
      const expected = f32(pos.tokens97_b64);
      assert.equal(expected.length, 64 * MAIA_TOKEN_DIM);
      const { tokens } = encodeMaiaInput(pos.fen);
      assert.deepEqual(Array.from(tokens), Array.from(expected));
    }
  });

  it("reproduces the official legal-move mask, promotions included", () => {
    for (const pos of loadVectors()) {
      const { legalMask } = encodeMaiaInput(pos.fen);
      assert.deepEqual([...legalMask].sort((a, b) => a - b), pos.legal_mask);
    }
  });

  it("encodes black-to-move as the mirrored white position", () => {
    const black = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const mirroredWhite = "rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    assert.deepEqual(Array.from(tokenizeBoard(black)), Array.from(tokenizeBoard(mirroredWhite)));
  });

  it("uses eight identical history frames plus a zero ponder column", () => {
    const { tokens } = encodeMaiaInput("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    const frame = tokenizeBoard("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    for (let sq = 0; sq < 64; sq++) {
      for (let h = 0; h < MAIA_HISTORY; h++) {
        for (let c = 0; c < 12; c++) {
          assert.equal(tokens[sq * MAIA_TOKEN_DIM + h * 12 + c], frame[sq * 12 + c]);
        }
      }
      assert.equal(tokens[sq * MAIA_TOKEN_DIM + 96], 0);
    }
  });

  it("rejects invalid FEN", () => {
    assert.throws(() => tokenizeBoard("not-a-fen"));
    assert.throws(() => encodeMaiaInput("8/8/8/8/8/8/8/8 w - - 0 1 extra"));
  });
});

// REQ: maia_engine
describe("maia move decoding", () => {
  it("decodes indices back to UCI, mirrored for black", () => {
    const moves = getAllPossibleMoves();
    const indexOf = new Map(moves.map((m, i) => [m, i] as const));
    // White: h5f7 is the scholar's mate.
    assert.equal(decodeMaiaMove(indexOf.get("h5f7")!, false, moves), "h5f7");
    // Black sees the mirrored board: e7e5 becomes e2e4.
    assert.equal(decodeMaiaMove(indexOf.get("e2e4")!, true, moves), "e7e5");
    // Promotions survive the round-trip.
    assert.equal(decodeMaiaMove(indexOf.get("c7b8q")!, false, moves), "c7b8q");
  });

  it("maps unplayable underpromotions to the queen promotion", () => {
    const legal = new Set(["c7c8q", "c7b8q"]);
    assert.equal(firstPlayableUci([{ uci: "c7b8r", prob: 0.5 }], legal), "c7b8q");
    assert.equal(firstPlayableUci([{ uci: "c7c8n", prob: 0.5 }], legal), "c7c8q");
    assert.equal(firstPlayableUci([{ uci: "e2e4", prob: 0.5 }], legal), null);
  });
});
