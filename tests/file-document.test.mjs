import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { host } from "./host.mjs";

const { loadDocument, recoverDocument, saveDocument } = await import("../mods/herdr-ru-en/file-document.js");
const { tr } = await import("../mods/herdr-ru-en/language.js");

function fixture(t, raw = "") {
  const parent = realpathSync(tmpdir());
  const cwd = mkdtempSync(join(parent, "herdr-document-"));
  t.after(() => {
    assert.equal(dirname(realpathSync(cwd)), parent);
    rmSync(cwd, { recursive: true, force: true });
  });
  const path = "Пример ' &.txt", file = join(cwd, path);
  writeFileSync(file, raw);
  return { location: { cwd, path }, file };
}

test("the editor separates LF text from the exact UTF-8 snapshot and round-trips BOM and CRLF", async t => {
  const raw = "\uFEFFодин\r\nдва 🐈\r\n";
  const { location, file } = fixture(t, raw);
  const original = await loadDocument(location);
  assert.equal(original.readOnly, false);
  assert.equal(original.raw, raw);
  assert.equal(original.text, "один\nдва 🐈\n");
  assert.equal(original.bom, true);
  assert.equal(original.eol, "\r\n");
  const next = await saveDocument(location, original, "строка\r\nещё\nконец");
  assert.equal(next.text, "строка\nещё\nконец");
  assert.equal(next.raw, "\uFEFFстрока\r\nещё\r\nконец");
  assert.equal(readFileSync(file, "utf8"), next.raw);
  assert.deepEqual(await loadDocument(location), next);
  const blank = await saveDocument(location, next, "");
  assert.equal(blank.raw, "\uFEFF");
  assert.equal((await saveDocument(location, blank, "a\nb")).raw, "\uFEFFa\r\nb");
  assert.equal(original.raw, raw);
});

test("line endings remain intact in mixed text and empty files can be edited", async t => {
  const { location, file } = fixture(t);
  const blank = await loadDocument(location);
  const first = await saveDocument(location, blank, "a\nb");
  assert.equal(first.raw, "a\nb");
  writeFileSync(file, "a\rb\r\nc\n");
  const mixed = await loadDocument(location);
  assert.equal(mixed.text, "a\nb\nc\n");
  assert.equal((await saveDocument(location, mixed, "1\n2\n3\n")).raw, "1\r2\r\n3\n");
});

test("a stale or deleted document is never overwritten or recreated", async t => {
  const { location, file } = fixture(t, "a\r\n");
  const document = await loadDocument(location);
  writeFileSync(file, "a\n");
  await assert.rejects(saveDocument(location, document, "edited"), { conflict: true });
  assert.equal(readFileSync(file, "utf8"), "a\n");
  unlinkSync(file);
  await assert.rejects(saveDocument(location, document, "edited"), { conflict: true });
  await assert.rejects(loadDocument(location));
});

test("reopening during a save recognizes only the exact pending write", async t => {
  const { location, file } = fixture(t, "original\r\n");
  const original = await loadDocument(location);
  const draft = { document: original, pending: "updated\n", text: "original\n" };
  writeFileSync(file, "updated\n");
  assert.equal(await recoverDocument(location, draft), original);
  writeFileSync(file, "updated\r\n");
  const recovered = await recoverDocument(location, draft);
  assert.equal(recovered.text, "updated\n");
  await saveDocument(location, recovered, draft.text);
  assert.equal(readFileSync(file, "utf8"), original.raw);
});

test("saving requires the original project and relative file path", async t => {
  const { location } = fixture(t, "same");
  const other = fixture(t, "same");
  const document = await loadDocument(location);
  await assert.rejects(saveDocument(other.location, document, "wrong project"));
  assert.equal(readFileSync(other.file, "utf8"), "same");
  for (const path of ["", "/tmp/file", "../file", "dir/../file", "./file", "bad\0path", "dir//file", "C:\\file", "..\\file"]) {
    await assert.rejects(loadDocument({ cwd: "C:\\project", path }), { message: tr("Invalid file path") });
  }
});

test("binary input, invalid UTF-8 and writes exceeding 1 MiB are rejected before writing", async t => {
  const { location, file } = fixture(t);
  const limit = 1 << 20;
  for (const raw of ["abc\0def", Buffer.from([255, 254, 1]), "x".repeat(limit + 1)]) {
    writeFileSync(file, raw);
    await assert.rejects(loadDocument(location));
  }
  writeFileSync(file, "\uFEFF\r\n");
  const document = await loadDocument(location);
  const text = "🐈".repeat(limit / 4 - 2) + "abc\n";
  await assert.rejects(saveDocument(location, document, text + "я"));
  await assert.rejects(saveDocument(location, document, "bad\0text"));
  await assert.rejects(saveDocument(location, document, "\uD800"));
  assert.equal(readFileSync(file, "utf8"), document.raw);
  const exact = await saveDocument(location, document, text);
  assert.equal(Buffer.byteLength(exact.raw), limit);
  assert.equal((await loadDocument(location)).text, text);
});

test("machine and SSH documents only read from their own target and never write locally", async t => {
  const { location, file } = fixture(t, "local");
  const { readOnMachine, execSsh } = host;
  t.after(() => Object.assign(host, { readOnMachine, execSsh }));
  const from = [];
  host.readOnMachine = (machine, path) => {
    from.push(machine);
    assert.ok(path.endsWith(location.path));
    return "machine\r\n";
  };
  host.execSsh = args => {
    from.push(args.at(-2));
    return { code: 0, stdout: "herdr-ssh-output\0ssh\n", stderr: "" };
  };
  for (const [on, expected] of [["dev", "machine\n"], ["ssh:user@example.test", "ssh\n"]]) {
    const remote = { ...location, on };
    const document = await loadDocument(remote);
    assert.equal(document.text, expected);
    assert.equal(document.readOnly, true);
    await assert.rejects(saveDocument(remote, document, "changed"));
    await assert.rejects(saveDocument(location, document, "changed"));
  }
  assert.deepEqual(from, ["dev", "user@example.test"]);
  assert.equal(readFileSync(file, "utf8"), "local");
});
