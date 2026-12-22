import { agentPresets } from "./projects.js";

export function agentLaunchId(agent) {
  const id = agent.id ?? agent.key;
  return id === "antigravity" ? "agy" : id;
}

// Window and raw SSH projects start programs on this computer. A Herdr
// machine starts them on that machine, so never guess its executables.
export function agentLaunchCatalog(discovered, { machine, failed = false } = {}) {
  const installed = new Map(), missing = new Map();
  for (const agent of discovered) {
    const id = agentLaunchId(agent);
    if (!id) continue;
    const target = agent.installed ? installed : missing;
    if (!target.has(id)) target.set(id, agent);
  }
  if (!machine) {
    for (const agent of agentPresets) {
      if (!installed.has(agent.id)) installed.set(agent.id, agent);
    }
  }
  // Keep the four local digit shortcuts stable while discovery is running.
  const launchable = machine ? [...installed.values()] : [
    ...agentPresets.map(agent => installed.get(agent.id)),
    ...[...installed].filter(([id]) => !agentPresets.some(agent => agent.id === id)).map(([, agent]) => agent),
  ];
  return {
    launchable,
    unavailable: failed ? [] : [...missing].filter(([id]) => !installed.has(id)).map(([, agent]) => agent),
  };
}
