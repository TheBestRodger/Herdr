import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host } from "./host.mjs";

const { createTransport } = await import("../mods/herdr-ru-en/pipeline-transport.js");
const runId = "herdr-ctx-mxnjyalh-3v53ad0w";
const lead = { id: "codex", stage: "lead", argv: ["codex", "--no-daemon"] };
const prompt = "-- Задача & $(вывод) '🎯'\n\"Вторая строка\"";
const valid = () => {};
const cancelled = () => { throw Error("cancelled"); };
const ok = value => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });

function fixture(t, machine) {
  const cwd = mkdtempSync(join(tmpdir(), "herdr-transport-"));
  const previous = { hc: host.hc, appHomeDir: host.appHomeDir };
  const commands = host.commands.length;
  const calls = [], responses = [];
  host.appHomeDir = cwd;
  host.hc = async args => {
    calls.push(args);
    const response = responses.shift();
    assert.ok(response, "Unexpected hc command " + args[0]);
    return response;
  };
  t.after(() => {
    Object.assign(host, previous);
    host.commands.length = commands;
    rmSync(cwd, { recursive: true, force: true });
  });
  return { cwd, calls, responses, transport: createTransport({ project: { machine }, cwd, runId }) };
}

test("managed launches use the normal client arguments and clean up cancelled launch files", async t => {
  const { cwd, calls, responses, transport } = fixture(t);
  await assert.rejects(transport.launch(lead, prompt, cancelled), /cancelled/);
  assert.deepEqual(calls, []);
  assert.deepEqual(readdirSync(cwd), []);
  responses.push(ok({ address: "t6m", state: "live", turn: 0 }));
  assert.deepEqual(await transport.launch(lead, prompt, valid), { address: "t6m", turn: 0 });
  const [args] = calls;
  const name = args[5];
  assert.match(name, /^[a-z0-9_-]{1,32}$/);
  assert.deepEqual(args.slice(0, 9), ["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", cwd, "--"]);
  if (process.platform === "win32") {
    const file = cwd + "/.herdr-launch-" + runId + ".lead.json";
    assert.deepEqual(args.slice(-2), ["-LaunchFile", file]);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { command: "codex", args: ["--no-daemon", "--", prompt] });
  } else {
    assert.deepEqual(args.slice(9), [...lead.argv, "--", prompt]);
  }
});

test("remote launch keeps DeepSeek and AGY arguments literal on the requested machine", async t => {
  const { cwd, calls, responses, transport } = fixture(t, "vm");
  const argv = ["bash", "/path to/deepseek", "--model", "v4"];
  responses.push(ok({ address: "vm/t1" }), ok({ address: "vm/t2" }));
  await transport.launch({ id: "deepseek", stage: "review-1", argv }, prompt, valid);
  await transport.launch({ id: "agy", stage: "review-2", argv: ["agy"] }, prompt, valid);
  assert.notEqual(calls[0][5], calls[1][5]);
  assert.deepEqual(calls[0].slice(6), ["--cwd", cwd, "--on", "vm", "--", ...argv, prompt]);
  assert.deepEqual(calls[1].slice(11), ["agy", "--prompt-interactive", prompt]);
  await assert.rejects(transport.launch(lead, "я".repeat(33_000), valid));
  assert.equal(calls.length, 2);
  assert.deepEqual(readdirSync(cwd), []);
});

test("an ambiguous launch is resolved once by its name without repeating the command", async t => {
  const { calls, responses, transport } = fixture(t, "vm");
  const lost = { code: 0, stdout: "{", stderr: "" };
  // The actual name is only known once Core receives the run.
  responses.push(lost, { code: 0, get stdout() { return JSON.stringify({ name: calls[0][5], address: "vm/t3" }); } });
  assert.deepEqual(await transport.launch(lead, prompt, valid), { address: "vm/t3", turn: 0 });
  assert.deepEqual(calls[1], ["get", "--json", "--", "vm/" + calls[0][5]]);
  responses.push(lost, ok({ name: "unrelated", address: "vm/t4" }));
  await assert.rejects(transport.launch({ ...lead, stage: "test" }, prompt, valid), error =>
    error.uncertain === true && error.address === "vm/" + calls[2][5]);
  assert.deepEqual(calls.map(args => args[0]), ["run", "get", "run", "get"]);
});

test("launch payloads are removed only after a failed launch is confirmed", async t => {
  const { cwd, calls, responses, transport } = fixture(t);
  const missing = { code: 3, stderr: "not_found" };
  const lost = { code: 1, stderr: "connection lost" };
  responses.push(lost, missing);
  await assert.rejects(transport.launch(lead, prompt, valid), { closed: true });
  assert.deepEqual(readdirSync(cwd), []);
  responses.push(lost, lost, missing);
  await assert.rejects(transport.launch(lead, prompt, valid), { uncertain: true });
  if (process.platform === "win32") assert.equal(readdirSync(cwd).length, 1);
  await assert.rejects(transport.inspect(calls[2][5]), { closed: true });
  assert.deepEqual(readdirSync(cwd), []);
  assert.deepEqual(calls.map(args => args[0]), ["run", "get", "run", "get", "get"]);
  // Core started the terminal, but PowerShell exited before reading the payload.
  responses.push(ok({ address: "t5" }), ok({ state: "finished" }));
  await transport.launch(lead, prompt, valid);
  assert.equal((await transport.inspect("t5")).status, "finished");
  assert.deepEqual(readdirSync(cwd), []);
});

test("Core status, history, stop and peek use only the addressed terminal", async t => {
  const { calls, responses, transport } = fixture(t, "vm");
  responses.push(
    ok({ state: "live", status: { state: "working", progress: 0, msg: "Читаю проект" }, turn: 2 }),
    ok({ state: "live", status: { state: "blocked", kind: "auth" }, turn: 3, usage: { total_tokens: 123 } }),
    ok({ state: "finished", status: { state: "done" } }),
    ok({ state: "live", status: null }),
    ok({ text: prompt, complete: true, how: "history" }),
    ok({ outcome: "stopped", key: "Escape" }),
  );
  const address = "vm/t3";
  assert.deepEqual(await transport.inspect(address), { status: "working", progress: 0, turn: 2, message: "Читаю проект" });
  assert.deepEqual(await transport.inspect(address), { status: "blocked", message: "auth", turn: 3, tokens: 123 });
  assert.deepEqual(await transport.inspect(address), { status: "finished", turn: 0 });
  assert.deepEqual(await transport.inspect(address), { status: "unknown", turn: 0 });
  assert.equal(await transport.read(address), prompt);
  await transport.interrupt(address);
  transport.show(address);
  assert.deepEqual(calls[4], ["read", "--json", "--lines", "1000", "--", address]);
  assert.deepEqual(calls[5], ["interrupt", "--json", "--", address]);
  assert.deepEqual(host.commands.at(-1), { command: "terminal.peek", args: { terminal: address } });
});

test("the monitor can verify the current task reached the foreground client without exposing argv", async t => {
  const { calls, responses, transport } = fixture(t);
  const nonce = "herdr-ctx-test-1";
  const record = { foreground: { argv: ["dummy", "Herdr: run.review-1\nPrivate task\nTurn key: " + nonce] } };
  responses.push(ok(record), ok(record), ok({ foreground: { argv: ["powershell.exe", "-LaunchFile", "task.json"] } }),
    ok({ text: "progress" }));
  assert.deepEqual(await transport.inspect("t2", nonce), { status: "unknown", turn: 0, delivered: true });
  assert.deepEqual(await transport.inspect("t2", nonce + "0"), { status: "unknown", turn: 0 });
  assert.deepEqual(await transport.inspect("t2", nonce), { status: "unknown", turn: 0 });
  assert.equal(await transport.read("t2", 40), "progress");
  assert.deepEqual(calls.at(-1), ["read", "--json", "--lines", "40", "--", "t2"]);
});

test("follow-ups revalidate after the readiness check and never force or repeat delivery", async t => {
  const { calls, responses, transport } = fixture(t);
  const state = state => ok({ status: { state } });
  responses.push(ok({ state: "live", status: null }));
  await assert.rejects(transport.send("t1", prompt, valid), /OSC 7501/);
  for (const status of ["unknown", "working", "blocked", "error"]) {
    responses.push(state(status));
    await assert.rejects(transport.send("t1", prompt, valid));
  }
  responses.push(state("idle"), state("idle"));
  await assert.rejects(transport.send("t1", prompt, cancelled), /cancelled/);
  await assert.rejects(transport.send("t1", "x".repeat(33_000), valid));
  assert.ok(calls.every(args => args[0] === "get"));
  responses.push(state("idle"), ok({ turn: 1, started: false }), state("done"), ok({ turn: 2, started: true }));
  assert.deepEqual(await transport.send("t1", prompt, valid), { turn: 1 });
  assert.deepEqual(await transport.send("t1", prompt, valid), { turn: 2 });
  assert.deepEqual(calls.at(-3), ["send", "--json", "--if", "idle", "--", "t1", prompt]);
  assert.deepEqual(calls.at(-1), ["send", "--json", "--", "t1", prompt]);
  responses.push(state("idle"), { code: 10, stderr: JSON.stringify({ error: { message: "mismatch" } }) },
    state("idle"), ok({}));
  await assert.rejects(transport.send("t1", prompt, valid), { uncertain: false, message: "mismatch" });
  await assert.rejects(transport.send("t1", prompt, valid), { uncertain: true, address: "t1" });
  assert.equal(calls.filter(args => args[0] === "send").length, 4);
});

test("a removed or exited terminal requires an explicit restart", async t => {
  const { calls, responses, transport } = fixture(t);
  responses.push({ code: 3, stderr: "not_found" }, ok({ state: "finished" }),
    ok({ status: { state: "idle" } }), { code: 11, stderr: "finished" });
  await assert.rejects(transport.inspect("t1"), { closed: true });
  await assert.rejects(transport.send("t1", prompt, valid), { closed: true });
  await assert.rejects(transport.send("t2", prompt, valid), { closed: true });
  assert.deepEqual(calls.map(args => args[0]), ["get", "get", "get", "send"]);
});
