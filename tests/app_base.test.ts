// REQ: trumpet_preview - the client derives its server base from the page.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { APP_BASE, appBase } from "../src/app_base.ts";
import { pieceImageFor } from "../src/view.ts";

describe("app base", () => {
  it("is the page's directory without the trailing slash", () => {
    assert.equal(appBase("/"), "");
    assert.equal(appBase("/index.html"), "");
    assert.equal(appBase("/preview/"), "/preview");
    assert.equal(appBase("/preview/index.html"), "/preview");
    assert.equal(appBase("/a/b/"), "/a/b");
  });

  it("is empty outside a browser, so production URLs stay unchanged", () => {
    assert.equal(APP_BASE, "");
    assert.equal(pieceImageFor({ color: "white", type: "rook" }), "/images/pieces/white-rook.png");
  });
});
