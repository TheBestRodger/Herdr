import { exec, readTextFile, window } from "herdr";

export function sshTarget(value) {
  if (typeof value !== "string") return null;
  const address = value.replace(/^ssh:\/\//i, "");
  const match = /^(?:([a-z0-9_][a-z0-9_.-]*)@)?([a-z0-9_][a-z0-9_.-]*|\[[a-f0-9:]+\])(?::([0-9]{1,5}))?$/i.exec(address);
  if (!match || (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65535))) return null;
  return match[3] || match[2].startsWith("[") ? "ssh://" + address : address;
}

function quote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function command(argv) {
  return argv.map(quote).join(" ");
}

function sshProgram() {
  return window()?.platform === "windows" ? "ssh.exe" : "ssh";
}

export function sshShell(target, folder) {
  const remote = folder
    ? command(["sh", "-c", 'cd "$1" && exec "${SHELL:-/bin/sh}" -i', "sh", folder])
    : null;
  return [sshProgram(), "-t", "--", sshTarget(target), ...(remote ? [remote] : [])];
}

// For programmatic reads, SSH uses the user's normal config and known hosts.
export async function sshExec(target, argv, { cwd, timeout = 15000 } = {}) {
  const destination = sshTarget(target);
  if (!destination) throw new Error("Invalid SSH address");
  const marker = "herdr-ssh-output\0";
  const remote = ["sh", "-c",
    'if [ -n "$1" ]; then cd "$1" || exit; fi; shift; printf "herdr-ssh-output\\0"; exec "$@"', "sh", cwd ?? "", ...argv];
  const mux = window()?.platform === "windows"
    ? []
    : ["-o", "ControlMaster=auto", "-o", "ControlPath=/tmp/herdr-ssh-%u-%C", "-o", "ControlPersist=60"];
  const result = await exec(sshProgram(), ["-n", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=8", ...mux, "--", destination, command(remote)], { timeout });
  if (result.code === 255) throw new Error(result.stderr.trim() || "SSH connection failed");
  const start = result.stdout.indexOf(marker);
  if (start < 0 && result.code === 0) throw new Error("Missing SSH command output");
  return { ...result, stdout: start < 0 ? "" : result.stdout.slice(start + marker.length) };
}

export const sshLocation = target => "ssh:" + target;
export const sshHost = on => on?.startsWith("ssh:") ? on.slice(4) : null;

// Leave space for the command, quoting and SSH wrapper on Windows.
export function* pathBatches(paths, maxCount = 128) {
  let batch = [], length = 0;
  for (const path of paths) {
    if (batch.length && (batch.length >= maxCount || length + path.length > 5000)) {
      yield batch;
      batch = [];
      length = 0;
    }
    batch.push(path);
    length += path.length + 1;
  }
  if (batch.length) yield batch;
}

export function projectExec(program, args, { cwd, on, timeout } = {}) {
  const target = sshHost(on);
  return target ? sshExec(target, [program, ...args], { cwd, timeout }) : exec(program, args, { cwd, on, timeout });
}

export async function projectRead(path, { on } = {}) {
  const target = sshHost(on);
  if (!target) return readTextFile(path, { on });
  const result = await sshExec(target, [
    "sh", "-c",
    'test -f "$1" && size=$(wc -c < "$1") && [ $((size + 0)) -le 1048576 ] && cat "$1"',
    "sh", path,
  ]);
  return result.code === 0 ? result.stdout : null;
}
