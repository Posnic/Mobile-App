import test from "node:test";
import assert from "node:assert/strict";
import { detailLabel, itemGlyph } from "../src/domain/display";

test("replacement prices and receipt dates have no empty separators", () => {
  assert.equal(detailLabel("Tea / Small", "", "₹12"), "Tea / Small · ₹12");
  assert.equal(detailLabel("Tea", "00001", "₹15"), "Tea · 00001 · ₹15");
  assert.equal(detailLabel("10:00", "  "), "10:00");
  assert.equal(detailLabel("10:00", undefined), "10:00");
  assert.equal(detailLabel("10:00", "Guest"), "10:00 · Guest");
});

test("use the package icon for the server placeholder, keeping real icons", () => {
  assert.equal(itemGlyph("■"), "");
  assert.equal(itemGlyph("  "), "");
  assert.equal(itemGlyph("🍵"), "🍵");
});
