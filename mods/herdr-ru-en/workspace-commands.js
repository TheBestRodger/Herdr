import { checking, nextCommand } from "herdr";
import { openLaunchMenu } from "./launch-menu-entry.js";
import { chooseProject } from "./projects.js";
import { openFileSearch } from "./file-search.js";
import { openHistory } from "./project-history.js";
import { chooseServer } from "./servers.js";
import { openOrchestration } from "./orchestration.js";
import { openCopyView } from "./terminal-copy.js";

// The tabs instance owns the single subscription for the lifetime of the layout.
export function watchWorkspaceCommands(cx) {
  if (!cx?.spawn || checking()) return;
  cx.spawn(async task => {
    for (;;) {
      const command = await nextCommand();
      if (!command) return;
      if (command === "launch") openLaunchMenu();
      if (command === "open-project") chooseProject(task);
      if (command === "history") openHistory();
      if (command === "search-files") openFileSearch();
      if (command === "choose-server") chooseServer();
      if (command === "orchestration") openOrchestration(task);
      if (command === "copy-view") openCopyView();
    }
  });
}
