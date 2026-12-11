import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exec, host } from "./host.mjs";

const { prepareAgentLaunchArgs } = await import("../mods/herdr-ru-en/projects.js");

if (process.platform === "win32") {
  test("Windows counts escaped arguments and cleans up the large prompt even when the native agent fails", async t => {
    const root = mkdtempSync(join(tmpdir(), "herdr-launch-"));
    const previous = host.appHomeDir;
    host.appHomeDir = root;
    t.after(() => {
      host.appHomeDir = previous;
      rmSync(root, { recursive: true, force: true });
    });
    const script = join(process.cwd(), "mods", "herdr-ru-en", "start-orchestration.ps1");
    const capture = join(root, "agent stub.cjs");
    writeFileSync(capture, `
      const path = process.env.HERDR_INITIAL_PROMPT_FILE;
      const text = require("node:fs").readFileSync(path, "utf8");
      process.stdout.write(JSON.stringify({ path, text, args: process.argv.slice(2) }));
      process.exitCode = 23;
    `);
    const args = ["-c", 'model_reasoning_effort="high"', "", "C:\\folder name\\"];
    // The raw prompt fits. Escaping embedded quotes pushes it past the Win32 limit.
    const quoted = 'План 🚀 & | %PATH%\n' + '\\"'.repeat(12_000) + "\\";
    assert.ok(quoted.length < 32767);
    for (const prompt of [quoted, "Задача\n".repeat(12_000), "a\0b"]) {
      const argv = await prepareAgentLaunchArgs("codex", [process.execPath, capture, ...args], prompt);
      const file = argv.at(-1);
      const result = await exec("powershell.exe", ["-NoLogo", "-NoProfile", "-File", script, "-LaunchFile", file], { cwd: root });
      assert.equal(result.code, 23, result.stderr);
      const received = JSON.parse(result.stdout);
      assert.deepEqual(received.args.slice(0, -1), [...args, "--"]);
      assert.ok(received.args.at(-1).includes(received.path));
      assert.equal(received.text, prompt);
      assert.equal(existsSync(received.path), false);
      assert.equal(existsSync(file), false);
    }
  });

  test("Windows rejects an oversized Base64 fallback if the launch file cannot be written", async t => {
    const previous = host.appHomeDir;
    host.appHomeDir = process.execPath; // A file cannot contain a temporary launch file.
    t.after(() => { host.appHomeDir = previous; });
    await assert.rejects(prepareAgentLaunchArgs("codex", ["codex"], "я".repeat(15_000)),
      /temporary file|временный файл/);
    const argv = await prepareAgentLaunchArgs("codex", ["codex"], "short");
    assert.equal(argv.at(-2), "-LaunchData");
  });
}
