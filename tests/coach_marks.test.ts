// REQ: coach_game - clickable square/move marks in the coach text: every
// named square gets its own palette color, a named move lights its from
// and to squares in the move color, piece+square lights only that square,
// and a bare piece with no square gets no mark.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCoachMarks, COACH_MARK_PALETTE } from "../src/coach_marks.ts";

describe("parseCoachMarks", () => {
  it("gives each named square its own palette color", () => {
    const parsed = parseCoachMarks("Bra tänkt med e4, men se upp för d5.");
    const squares = new Map(parsed.marks.map((mark) => [mark.squares.join("+"), mark.color]));
    assert.equal(parsed.marks.length, 2);
    assert.ok(squares.has("e4"));
    assert.ok(squares.has("d5"));
    assert.notEqual(squares.get("e4"), squares.get("d5"));
    for (const mark of parsed.marks) {
      assert.ok(COACH_MARK_PALETTE.includes(mark.color));
    }
  });

  it("lights both from and to squares of a named move in one color", () => {
    const parsed = parseCoachMarks("Jag spelade Dh7 (dam d3→h7).");
    const move = parsed.marks.find((mark) => mark.squares.includes("d3"));
    assert.ok(move, "move mark exists");
    assert.deepEqual([...move.squares].sort(), ["d3", "h7"]);
    const other = parsed.marks.find((mark) => mark.squares.includes("h7") && mark !== move);
    assert.equal(other, undefined);
  });

  it("lights only the named square for piece plus square", () => {
    const parsed = parseCoachMarks("Se upp för löparen på c4.");
    assert.equal(parsed.marks.length, 1);
    assert.deepEqual(parsed.marks[0].squares, ["c4"]);
  });

  it("marks no square for a bare piece without a square", () => {
    const parsed = parseCoachMarks("Springaren står bra.");
    assert.equal(parsed.marks.length, 0);
  });

  it("keeps the same color for a repeated square", () => {
    const parsed = parseCoachMarks("e4 är bra. Spela e4 igen.");
    assert.equal(parsed.marks.length, 1);
    assert.deepEqual(parsed.marks[0].squares, ["e4"]);
  });

  it("lights only the to square of a piece move like Sf3", () => {
    const parsed = parseCoachMarks("Spela Sf3 nästa gång.");
    assert.equal(parsed.marks.length, 1);
    assert.deepEqual(parsed.marks[0].squares, ["f3"]);
  });

  it("lights only the to square of captures and mating moves", () => {
    const captured = parseCoachMarks("Sxf3 vinner bonden.");
    assert.equal(captured.marks.length, 1);
    assert.deepEqual(captured.marks[0].squares, ["f3"]);
    const mate = parseCoachMarks("Och Dh7# är matt.");
    assert.equal(mate.marks.length, 1);
    assert.deepEqual(mate.marks[0].squares, ["h7"]);
  });

  it("shares one mark between Dh7 and its d3→h7 explanation", () => {
    const parsed = parseCoachMarks("Jag spelade Dh7 (dam d3→h7).");
    assert.equal(parsed.marks.length, 1);
    assert.deepEqual([...parsed.marks[0].squares].sort(), ["d3", "h7"]);
    const marked = parsed.segments.filter((segment) => segment.mark !== null);
    assert.equal(marked.length, 2);
    assert.ok(marked.every((segment) => segment.mark === parsed.marks[0]));
  });

  it("ignores ECO codes and other letter-digit text", () => {
    const parsed = parseCoachMarks("Öppning: C50 · Italian Game.");
    assert.equal(parsed.marks.length, 0);
  });
});
