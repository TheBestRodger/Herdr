import { appHome, window } from "herdr";
import { projectExec } from "./ssh.js";
import { tr } from "./language.js";

// Each directory ends with "." (success), "-" (gone) or "!message".
// NUL-framed names keep spaces, line breaks and punctuation intact.
const posixList = `for folder do
  if [ ! -d "$folder" ]; then printf '%s\\0' '-'; continue; fi
  if [ ! -r "$folder" ] || [ ! -x "$folder" ]; then printf '!\\0'; continue; fi
  n=0
  for path in "$folder"/* "$folder"/.[!.]* "$folder"/..?*; do
    [ -e "$path" ] || [ -L "$path" ] || continue
    name=\${path##*/}; [ "$name" != .git ] || continue
    if [ -d "$path" ]; then kind=d; else kind=f; fi
    printf '%s%s\\0' "$kind" "$name"
    n=$((n+1)); [ "$n" -lt 501 ] || break
  done
  printf '.\\0'
done`;

const windowsList = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
foreach ($folder in $folders) {
  try {
    if (-not (Get-Item -LiteralPath $folder -Force).PSIsContainer) {
      [Console]::Write('-' + [char]0)
      continue
    }
    Get-ChildItem -LiteralPath $folder -Force | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object {
      $directory = $_.PSIsContainer
      if ($directory -and ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $_.LinkType) {
        $directory = $_.Target -and [IO.Directory]::Exists([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0]))
      }
      $kind = if ($directory) { 'd' } else { 'f' }
      [Console]::Write($kind + $_.Name + [char]0)
    }
    [Console]::Write('.' + [char]0)
  } catch [System.Management.Automation.ItemNotFoundException] {
    [Console]::Write('-' + [char]0)
  } catch {
    [Console]::Write('!' + $_.Exception.Message + [char]0)
  }
}`;

export async function listDirectories(paths, { cwd, on }) {
  const folders = paths.map(path => path ? "./" + path : ".");
  const listWindows = () => {
    // PowerShell recognizes typographic single quotes as delimiters too.
    const literals = folders.map(path => "'" + path.replace(/['‘’‚‛]/g, "$&$&") + "'");
    return projectExec("powershell", ["-NoProfile", "-Command", "$folders = @(" + literals.join(",") + ")\n" + windowsList], { cwd, on });
  };
  let result;
  if (!on && window()?.platform === "windows") {
    const homeDir = appHome();
    if (homeDir) {
      const fast = await projectExec("node", [homeDir + "/mods/herdr-ru-en/node-helper.cjs", "list", ...folders], { cwd, on }).catch(() => null);
      if (fast?.code === 0) result = fast;
    }
    if (!result) result = await listWindows();
  } else {
    try { result = await projectExec("sh", ["-c", posixList, "files", ...folders], { cwd, on }); }
    catch (error) {
      if (!on || !String(error).includes("cannot start sh: program not found")) throw error;
      result = await listWindows();
    }
  }
  const failed = tr("Cannot list this folder");
  if (result.code !== 0) throw new Error(result.stderr || failed);
  const records = result.stdout.split("\0"), groups = [];
  if (records.pop() !== "") throw new Error(failed);
  let entries = [];
  for (const record of records) {
    const kind = record[0];
    if (kind === "d" || kind === "f") entries.push({ name: record.slice(1), dir: kind === "d" });
    else {
      if (record === ".") groups.push({ entries });
      else if (record === "-") groups.push({ missing: true });
      else if (kind === "!") groups.push({ error: record.slice(1) || failed });
      else throw new Error(failed);
      entries = [];
    }
  }
  if (groups.length !== paths.length || entries.length) throw new Error(failed);
  return groups;
}
