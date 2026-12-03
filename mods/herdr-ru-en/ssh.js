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

export function sshTerminalCommand(target, argv) {
  const destination = sshTarget(target);
  if (!destination) throw new Error("Invalid SSH address");
  let remote = command(argv);
  if (window()?.platform === "windows") {
    // PowerShell 5 drops embedded double quotes when launching native programs.
    // Decode on the server and give the program the SSH terminal as stdin.
    const bytes = encodeURIComponent(remote + " </dev/tty\n")
      .replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    remote = "printf %s " + btoa(bytes) + " | base64 -d | sh";
  }
  return [sshProgram(), "-t", "--", destination, remote];
}

// For programmatic reads, SSH uses the user's normal config and known hosts.
export async function sshExec(target, argv, { cwd, timeout = 15000 } = {}) {
  const destination = sshTarget(target);
  if (!destination) throw new Error("Invalid SSH address");
  const marker = "herdr-ssh-output\0";
  const remote = ["sh", "-c",
    'if [ -n "$1" ]; then cd "$1" || exit; fi; shift; printf "herdr-ssh-output\\0"; exec "$@"', "sh", cwd ?? "", ...argv];
  const result = await exec(sshProgram(), ["-n", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=8", "--", destination, command(remote)], { timeout });
  if (result.code === 255) throw new Error(result.stderr.trim() || "SSH connection failed");
  const start = result.stdout.indexOf(marker);
  if (start < 0 && result.code === 0) throw new Error("Missing SSH command output");
  return { ...result, stdout: start < 0 ? "" : result.stdout.slice(start + marker.length) };
}

export const sshLocation = target => "ssh:" + target;
export const sshHost = on => on?.startsWith("ssh:") ? on.slice(4) : null;

export function projectExec(program, args, { cwd, on, timeout } = {}) {
  const target = sshHost(on);
  return target ? sshExec(target, [program, ...args], { cwd, timeout }) : exec(program, args, { cwd, on, timeout });
}

export async function projectRead(path, { on } = {}) {
  const target = sshHost(on);
  if (!target) return readTextFile(path, { on });
  const result = await sshExec(target, ["sh", "-c", 'test -f "$1" && head -c 1048577 "$1"', "sh", path]);
  return result.code === 0 && result.stdout.length <= 1048576 ? result.stdout : null;
}
