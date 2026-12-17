import { appHome, checking, exec, knownAgents, nextCommand, notify, openOverlay, readTextFile, window } from "herdr";
import { checkLaunchProject, contextProject, contextPrompt, contextSelection, newContextRun, recordContext, resolveContext } from "./context-files.js";
import { openFileSearch } from "./file-search.js";
import { openHistory } from "./project-history.js";
import { language, tr } from "./language.js";
import { chooseServer } from "./servers.js";
import {
  agentPresets, chooseProject, inProject, openAgentTab,
  requireSshAgentAccess,
  sshAgentWorkspace, sshProject, sshProjectInstructions,
} from "./projects.js";
import { openOrchestration } from "./orchestration.js";
import { agentLaunchId } from "./agent-catalog.js";
import { openCopyView } from "./terminal-copy.js";
import {
  CONFIGURABLE_AGENTS,
  buildAgentArgs,
  getAgentOptions,
} from "./agent-options.js";

export function openOptions(agentId, source = {}) {
  openOverlay({
    mod: "herdr-ru-en",
    kind: "popup",
    width: 400,
    height: 500,
    props: { ...source, part: "agentOptions", agent: agentId },
  });
}

export function localDeepSeekArgs(opts, replaceKey = false) {
  const dir = appHome() + "/mods/herdr-ru-en";
  const model = opts.model || "deepseek-flash[1m]";
  const effort = opts.effort && opts.effort !== "default" ? opts.effort : "";
  const permission = opts.permission && opts.permission !== "default" ? opts.permission : "";
  return window()?.platform === "windows"
    ? [
        "powershell.exe", "-NoLogo", "-NoProfile", "-File", dir + "/deepseek.ps1",
        "-UiLanguage", language(),
        "-Model", model,
        ...(effort ? ["-Effort", effort] : []),
        ...(permission === "full" ? ["-SkipPermissions"] : permission ? ["-PermissionMode", permission] : []),
        ...(replaceKey ? ["-ReplaceKey"] : []),
      ]
    : ["bash", dir + "/deepseek.sh", language(), "", model, effort, permission];
}

async function scriptDeepSeekLauncher() {
  const dir = appHome() + "/mods/herdr-ru-en";
  const [script, config] = await Promise.all([
    readTextFile(dir + "/deepseek.sh"),
    readTextFile(dir + "/deepseek-settings.json"),
  ]);
  if (!script || !config) throw new Error("DeepSeek launcher files");
  return {
    prefix: ["bash", "-c", script.replace(/\r\n/g, "\n"), "deepseek", language(), JSON.stringify(JSON.parse(config))],
    argsFor: opts => [
      opts.model || "deepseek-flash[1m]",
      opts.effort === "default" ? "" : opts.effort ?? "",
      opts.permission === "default" ? "" : opts.permission ?? "",
    ],
  };
}

export async function remoteDeepSeekArgs(opts) {
  const launcher = await scriptDeepSeekLauncher();
  return launcher.prefix.concat(launcher.argsFor(opts));
}

export async function resolveMachineDeepSeekLauncher(machine, { notifyOnError = true } = {}) {
  try {
    const choices = await knownAgents({ on: machine });
    const launcher = choices.find(item => item.key === "deepseek" && item.installed && Array.isArray(item.run) && item.run.length);
    if (launcher) return { prefix: [], argsFor: () => launcher.run };
    const claude = choices.some(item => item.key === "claude" && item.installed);
    const bash = claude && await exec("bash", ["--version"], { on: machine }).catch(() => null);
    if (bash?.code === 0) return await scriptDeepSeekLauncher();
    const message = tr("DeepSeek needs Claude Code and Bash or a DeepSeek launcher on this server.");
    if (notifyOnError) notify({ title: "DeepSeek · " + machine, body: message });
    else throw new Error(message);
  } catch (error) {
    if (!notifyOnError) throw error;
    notify({ title: "DeepSeek", body: tr("Could not check the remote agents.") });
  }
  return null;
}

export async function machineDeepSeekArgs(opts, machine, options) {
  const launcher = await resolveMachineDeepSeekLauncher(machine, options);
  return launcher && launcher.prefix.concat(launcher.argsFor(opts));
}

export function startAgent(agentOrId, replaceKey, cx, dismiss) {
  const agent = typeof agentOrId === "string"
    ? agentPresets.find(item => item.id === agentOrId)
    : agentOrId;
  if (!agent) return;
  // The host program table calls the AGY launcher "antigravity".
  const id = agentLaunchId(agent);

  inProject(cx, async project => {
    const ssh = sshProject(project.space);
    if (!requireSshAgentAccess(ssh, agent.name)) return;
    try {
      const location = contextProject(project.space ?? null, project.folder);
      const selection = location && CONFIGURABLE_AGENTS.has(id) ? contextSelection(location, [id]) : {};
      let argv = agent.run ?? agent.argv;
      if (id === "deepseek") {
        const opts = getAgentOptions(id);
        const machine = project.space?.machine;
        argv = agent.run ?? (machine ? await machineDeepSeekArgs(opts, machine) : localDeepSeekArgs(opts, replaceKey));
      } else if (CONFIGURABLE_AGENTS.has(id)) {
        argv = buildAgentArgs(id, getAgentOptions(id), { ssh: Boolean(ssh), run: agent.run });
      }
      if (!argv) return;
      const folder = ssh ? await sshAgentWorkspace(project.space.id) : project.folder;
      if (location) checkLaunchProject(location, project.space?.id);
      const context = await resolveContext(location, selection);
      const runId = context ? newContextRun() : null;
      const receipt = runId && runId + ".agent";
      const prompt = (ssh || context) && [receipt && "Herdr: " + receipt, ssh && sshProjectInstructions(ssh),
        context && contextPrompt(context.files), "Wait for the user's task before running project commands."]
        .filter(Boolean).join("\n\n");
      await openAgentTab({ ...project, folder }, { id, name: agent.name, argv, prompt, local: !project.space?.machine, receipt }, () => {
        if (location) checkLaunchProject(location, project.space?.id);
        return true;
      });
      if (selection[id]) recordContext(location, id, [{ role: "Agent launch", stage: "agent", files: selection[id] }], runId);
    } catch (error) {
      notify({ title: agent.name, body: String(error) });
    }
  }, dismiss);
}

export function watchWorkspaceCommands(cx) {
  if (!cx?.spawn || checking()) return;
  cx.spawn(async task => {
    for (;;) {
      const command = await nextCommand();
      if (command === "open-project") chooseProject(task);
      if (command === "history") openHistory();
      if (command === "search-files") openFileSearch();
      if (command === "choose-server") chooseServer();
      if (command === "orchestration") openOrchestration(task);
      if (command === "copy-view") openCopyView();
    }
  });
}
