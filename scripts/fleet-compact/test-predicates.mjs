// Unit tests for the #41 predicates exported from pi-extensions/fleet-compact.ts.
// The extension imports @earendil-works/pi-coding-agent, so run this where pi is installed (the
// typecheck scratch: `NODE_PATH` is not used by ESM, so run with the scratch as the cwd and the
// file linked in, see the PR's gate recipe). Run: node scripts/fleet-compact/test-predicates.mjs
import assert from "node:assert/strict";
import {
  hasUsageSinceCompaction,
  isRealCrossing,
  shouldSkipCompaction,
  trustworthyTokens,
  usageContextTokens,
} from "../../pi-extensions/fleet-compact.ts";

const COMPACT_AT = 150000;
const u = (input, cacheRead, cacheWrite = 0, output = 0) => ({ input, output, cacheRead, cacheWrite });
const asst = (usage, stopReason = "stop") => ({ type: "message", message: { role: "assistant", stopReason, usage } });
const user = { type: "message", message: { role: "user" } };
const compaction = { type: "compaction" };

const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t("usageContextTokens sums the four fields when totalTokens is absent", () => {
  assert.equal(usageContextTokens(u(2, 16100, 0, 4)), 16106);
});
t("usageContextTokens prefers totalTokens", () => {
  assert.equal(usageContextTokens({ input: 1, output: 1, cacheRead: 1, cacheWrite: 1, totalTokens: 50 }), 50);
});

t("projection-only: no assistant usage at all -> not backed (#41)", () => {
  assert.equal(hasUsageSinceCompaction([user]), false);
});
t("only an empty/aborted assistant turn -> not backed (the probe's zero-usage first turn)", () => {
  assert.equal(hasUsageSinceCompaction([user, asst(u(0, 0), "stop")]), false);
  assert.equal(hasUsageSinceCompaction([user, asst(u(5, 5), "aborted")]), false);
  assert.equal(hasUsageSinceCompaction([user, asst(u(5, 5), "error")]), false);
});
t("a real assistant usage entry backs the reading", () => {
  assert.equal(hasUsageSinceCompaction([user, asst(u(2, 16100))]), true);
});
t("usage BEFORE the latest compaction does not back a post-compaction reading", () => {
  assert.equal(hasUsageSinceCompaction([asst(u(2, 90000)), compaction, user]), false);
});
t("usage AFTER the latest compaction backs the reading", () => {
  assert.equal(hasUsageSinceCompaction([asst(u(2, 90000)), compaction, user, asst(u(2, 40000))]), true);
});

t("trustworthyTokens: projection-only reading -> null (unknown)", () => {
  assert.equal(trustworthyTokens(10168, [user]), null);
});
t("trustworthyTokens: a backed reading is returned", () => {
  assert.equal(trustworthyTokens(16117, [user, asst(u(2, 16100))]), 16117);
});
t("trustworthyTokens: a null reading is null", () => {
  assert.equal(trustworthyTokens(null, [user, asst(u(2, 16100))]), null);
});

t("first MEASURED over-line reading (no previous) still fires (R65)", () => {
  assert.equal(isRealCrossing(undefined, 200000, COMPACT_AT), true);
  assert.equal(isRealCrossing(null, 200000, COMPACT_AT), true);
});
t("a projection-only over-line reading never reaches a crossing (#41 core)", () => {
  assert.equal(isRealCrossing(undefined, trustworthyTokens(200000, [user]), COMPACT_AT), false);
});
t("below -> above, both measured -> a crossing", () => {
  assert.equal(isRealCrossing(140000, 160000, COMPACT_AT), true);
});
t("above -> above is not a new crossing (R66)", () => {
  assert.equal(isRealCrossing(160000, 165000, COMPACT_AT), false);
});
t("at or below the line is never a crossing", () => {
  assert.equal(isRealCrossing(140000, COMPACT_AT, COMPACT_AT), false);
  assert.equal(isRealCrossing(140000, 100000, COMPACT_AT), false);
});
t("null current is never a crossing", () => {
  assert.equal(isRealCrossing(140000, null, COMPACT_AT), false);
});

// CONTROL (#41): the same projection-only state, OLD trigger vs NEW. OLD trusted any non-null number:
// fire iff reading > COMPACT_AT and the previous reading was absent or below the line. NEW gates the
// reading through trustworthyTokens first.
const oldFires = (reading, prev) => reading !== null && reading > COMPACT_AT && (prev == null || prev <= COMPACT_AT);
const newFires = (reading, prev, entries) => isRealCrossing(prev, trustworthyTokens(reading, entries), COMPACT_AT);
t("CONTROL: projection-only over-line state FIRES on OLD code (the bug)", () => {
  assert.equal(oldFires(200000, undefined), true);
});
t("CONTROL: the same projection-only state does NOT fire on NEW code", () => {
  assert.equal(newFires(200000, undefined, [user]), false);
  assert.equal(newFires(200000, null, [asst(u(0, 0), "aborted")]), false);
});
t("CONTROL: a real usage-backed crossing of 150k still fires on NEW code", () => {
  assert.equal(newFires(160000, 140000, [user, asst(u(2, 140000))]), true);
  assert.equal(newFires(160000, undefined, [user, asst(u(2, 150000))]), true);
});
t("skip: below-line real context (no ctx.compact)", () => {
  assert.equal(shouldSkipCompaction(71000, COMPACT_AT, false), true);
});
t("skip: nothing compactable even above the line (too-small guard)", () => {
  assert.equal(shouldSkipCompaction(200000, COMPACT_AT, true), true);
});
t("no skip: above the line with something to compact", () => {
  assert.equal(shouldSkipCompaction(200000, COMPACT_AT, false), false);
});
t("no skip: unknown real context with something to compact (R70 pin still catches)", () => {
  assert.equal(shouldSkipCompaction(null, COMPACT_AT, false), false);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${err.message.split("\n")[0]}`);
  }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
