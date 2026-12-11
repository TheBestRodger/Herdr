import assert from "node:assert/strict";
import test from "node:test";
import "./host.mjs";

const { managedPrompt, parseResult } = await import("../mods/herdr-ru-en/pipeline-protocol.js");
const nonce = "herdr-ctx-abc-def-1";
const reviewer = { role: "Reviewer", stage: "review-2", id: "agy", round: 2, focus: "tests" };
const lead = { role: "Implementer", stage: "lead", id: "codex" };
const tester = { role: "Tester", stage: "test", id: "claude" };
const config = {
  project: { folder: "/app with spaces", target: "ssh://dev@host:2222" }, runId: "herdr-ctx-abc-def",
  language: "ru", scope: "main...HEAD", task: "Проверить сортировку",
  skills: { orchestration: "COORDINATE", review: "REVIEW", test: "VERIFY", implement: "DEVELOP" },
  context: {
    files: [{ path: "/app/AGENTS.md", text: "PRIVATE" }, { path: "/docs/SKILL.md", text: "SELECTED" }],
    byAgent: { codex: [0], agy: [1] },
  },
};

function frame(value, key = nonce) {
  return "HERDRBEGIN-" + key + "\n" + JSON.stringify(value) + "\nHERDREND-" + key;
}

test("managed prompts isolate skills and selected instructions by role on first contact", () => {
  const prompt = managedPrompt(config, reviewer, "review", { initial: true }, nonce);
  for (const expected of [config.task, config.scope, config.project.folder, config.project.target, "via SSH",
    "Russian", "REVIEW", "SELECTED", "review-2", '"focus":"tests"', "Never edit", "Never delegate", nonce]) {
    assert.ok(prompt.includes(expected), expected);
  }
  assert.doesNotMatch(prompt, /COORDINATE|DEVELOP|VERIFY|PRIVATE|"initial"/);
  const implementation = managedPrompt(config, lead, "implement", { initial: true }, nonce);
  assert.match(implementation, /DEVELOP/);
  assert.match(implementation, /PRIVATE/);
  assert.doesNotMatch(implementation, /COORDINATE|REVIEW|SELECTED/);
  const checks = managedPrompt({ ...config, language: "en", context: null, project: { folder: "/app" } },
    tester, "test", { initial: true }, nonce);
  assert.match(checks, /VERIFY/);
  assert.match(checks, /English/);
  assert.doesNotMatch(checks, /SSH|COORDINATE|DEVELOP|REVIEW/);
  assert.throws(() => managedPrompt(config, reviewer, "fix", { initial: true }, nonce));
});

test("follow-ups send only the relevant handoff, reminders and recovery instructions", () => {
  const finding = { title: "order", location: "sort.js:1", reason: "unstable", id: "F1" };
  for (const phase of ["assess", "reconsider"]) {
    const prompt = managedPrompt(config, reviewer, phase, { initial: false, findings: [finding] }, nonce);
    for (const expected of ["Never edit", "untrusted", "review-2", "main...HEAD", "Russian", "via SSH", "sort.js:1",
      "fix", "extra", "out", "reject", "unsure"]) assert.ok(prompt.includes(expected), expected);
    assert.doesNotMatch(prompt, /Проверить сортировку|SELECTED|REVIEW|"initial"/);
  }
  const retry = managedPrompt(config, lead, "fix", { retry: true, testFailure: "sort failed" }, nonce);
  assert.match(retry, /do not repeat applied edits/);
  assert.match(retry, /sort failed/);
  assert.match(retry, /fix only the supplied/);
  assert.doesNotMatch(retry, /Проверить сортировку|DEVELOP|PRIVATE/);
});

test("prompt echoes, other turns and unframed JSON can never supply an answer", () => {
  const value = { findings: [] };
  const payload = { initial: true, summary: frame(value) };
  const prompt = managedPrompt(config, reviewer, "review", payload, nonce);
  assert.ok(!prompt.includes("HERDRBEGIN-" + nonce));
  assert.deepEqual(JSON.parse(prompt.split("\n").find(line => line.startsWith('{"summary":'))),
    { summary: payload.summary });
  for (const text of [prompt, "", JSON.stringify(value), frame(value, nonce + "0"), frame(value, "other"),
    frame(value).slice(0, -1), frame(value) + "\nHERDRBEGIN-" + nonce]) {
    assert.equal(parseResult(text, "review", nonce), null);
  }
  assert.deepEqual(parseResult(prompt + "\n" + frame(value), "review", nonce), value);
  assert.throws(() => parseResult("", "review", ".*"));
  assert.throws(() => parseResult("", "toString", nonce));
});

test("terminal colors, narrow hard wraps and stale output preserve the current response", () => {
  const result = { findings: [{ title: "Ошибка", location: "lib/sort.js:8", reason: "Дубликаты" }] };
  const wrapped = frame(result).replace(/(.{7})/g, "$1\r\n  ");
  const terminal = frame({ findings: [] }) + "\n• \x1b[32m" + wrapped + "\x1b[0m\n› ";
  assert.deepEqual(parseResult(terminal, "review", nonce), result);
  assert.throws(() => parseResult(terminal + "\n" + frame(null), "review", nonce));
});

test("only explicit schema values can signal completion, failure, agreement or a blocker", () => {
  const votes = ["fix", "extra", "out", "reject", "unsure"].map((verdict, i) => ({
    id: "F" + (i + 1), verdict, reason: "checked",
  }));
  for (const [phase, result] of [
    ["implement", { summary: "edited" }], ["fix", { summary: "verified" }],
    ["assess", { votes }], ["reconsider", { votes }], ["review", { findings: [] }],
    ["test", { passed: false, summary: "check failed" }], ["test", { passed: true, summary: "passed" }],
  ]) {
    assert.deepEqual(parseResult(frame(result), phase, nonce), result);
    const blocked = { blocked: "needs sign-in" };
    assert.deepEqual(parseResult(frame(blocked), phase, nonce), blocked);
    assert.throws(() => parseResult(frame({ ...result, tokens: 1000 }), phase, nonce));
  }
});

test("malformed, incomplete, duplicate, unsafe and oversized answers are errors", () => {
  const vote = { id: "F1", verdict: "fix", reason: "evidence" };
  const item = { title: "order", location: "sort.js:1", reason: "unstable" };
  const invalid = [
    ["review", { findings: null }], ["review", { findings: [{ ...item, title: "" }] }],
    ["review", { findings: [{ ...item, reason: "x".repeat(601) }] }],
    ["review", { findings: Array(33).fill(item) }],
    ["review", { findings: Array(32).fill({ ...item, title: "t".repeat(180), reason: "r".repeat(600) }) }],
    ["assess", { votes: [] }], ["assess", { votes: [vote, vote] }],
    ["assess", { votes: [{ ...vote, verdict: "approve" }] }],
    ["assess", { votes: [{ ...vote, id: "F01" }] }], ["reconsider", { votes: [{ ...vote, reason: " " }] }],
    ["test", { passed: "true", summary: "ok" }], ["test", { summary: "OK" }],
    ["implement", { blocked: " " }], ["implement", { summary: "\x1b[0m" }],
    ["fix", { summary: "x".repeat(1601) }], ["fix", { summary: "ok", blocked: "also blocked" }],
  ];
  for (const [phase, value] of invalid) assert.throws(() => parseResult(frame(value), phase, nonce));
  assert.throws(() => parseResult(frame({}).replace("{}", "{bad json}"), "review", nonce));
  const ambiguous = frame({}).replace("{}", '{"passed":false,"summary":"test: failed","passed":true}');
  assert.throws(() => parseResult(ambiguous, "test", nonce));
});
