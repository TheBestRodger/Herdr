import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { tally } from "../mods/herdr-ru-en/review-consensus.cjs";

test("consensus requires unanimity, keeps each reason and never counts uncertainty as approval", () => {
  const votes = "F1=fix,F2=extra,F3=out,F4=reject,F5=unsure,F6=fix";
  assert.deepEqual(tally("3", "F1,F2,F3,F4,F5,F6", "R2:" + votes, "R1:" + votes,
    "R3:F6=out,F1=fix,F2=extra,F3=out,F4=reject,F5=unsure"),
    { F1: "fix", F2: "extra", F3: "out", F4: "reject", F5: "disputed", F6: "disputed" });
  const all = Array.from({ length: 10 }, (_, index) => "R" + (index + 1) + ":F12=fix");
  assert.deepEqual(tally("10", "F12", ...all), { F12: "fix" });
});

test("missing reviewers and individual votes keep only the affected findings incomplete", () => {
  assert.deepEqual(tally("2", "F1"), { F1: "incomplete" });
  assert.deepEqual(tally("3", "F1", "R1:F1=fix", "R3:F1=out"), { F1: "incomplete" });
  assert.deepEqual(tally("2", "F1,F2,F3", "R1:F1=fix,F2=fix", "R2:F1=fix"),
    { F1: "fix", F2: "incomplete", F3: "incomplete" });
});

test("consensus rejects malformed, repeated or unexpected inputs", () => {
  for (const count of ["1", "11", "2.0", "03", "-1"]) assert.throws(() => tally(count, "F1"));
  for (const ids of ["", "F0", "F01", "F1,", "F1,F1", "__proto__"]) assert.throws(() => tally("2", ids));
  for (const bad of ["R1:F1=fix", "R2:F1=fix,F1=fix", "R0:F1=fix", "R3:F1=fix", "R2:F2=fix",
    "R2:", "R2:F1=yes", "R2:F1=fix,", "R2:F1=fix\n", "R2:F1=fix;echo", "R2:F1=fix=fix"]) {
    assert.throws(() => tally("2", "F1", "R1:F1=fix", bad), undefined, bad);
  }
});

test("consensus CLI emits only JSON on success and no partial decisions on error", () => {
  const script = fileURLToPath(new URL("../mods/herdr-ru-en/review-consensus.cjs", import.meta.url));
  const run = ballot => spawnSync(process.execPath, [script, "2", "F1,F2", "R1:F1=fix,F2=extra", ballot],
    { encoding: "utf8", windowsHide: true });
  const valid = run("R2:F1=fix,F2=out");
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), { F1: "fix", F2: "disputed" });
  const invalid = run("R2:F1=fix,F2=invalid");
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /Invalid vote/);
});
