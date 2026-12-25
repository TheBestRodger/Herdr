import { View } from "gpui-kit";
import { props } from "herdr";
import Tabs, { PanelMenu } from "./tabs.js";
import Welcome from "./welcome.js";
import History from "./history.js";
import AgentOptionsPopup from "./agent-options.js";
import Orchestration from "./orchestration.js";
import PipelineRun from "./pipeline-run.js";
import Servers from "./servers.js";
import Spaces from "./spaces.js";
import Agents from "./agents.js";
import Chrome from "./workspace-chrome.js";
import Status from "./workspace-status.js";
import Pane from "./pane.js";
import Files from "./files.js";
import FileEditor from "./file-editor.js";
import Changes from "./changes.js";
import NewMenu from "./new-menu.js";
import Menu from "./menu.js";
import CopyView from "./copy-view.js";
import SubagentView from "./subagent-view.js";
import ContextPanel from "./context-panel.js";

const panels = {
  tabs: Tabs, welcome: Welcome, panelMenu: PanelMenu,
  chrome: Chrome, status: Status, spaces: Spaces, agents: Agents,
  pane: Pane, files: Files, fileEditor: FileEditor, changes: Changes, context: ContextPanel,
  newMenu: NewMenu, menu: Menu, agentOptions: AgentOptionsPopup, servers: Servers,
  orchestration: Orchestration, pipelineRun: PipelineRun, copyView: CopyView, subagentView: SubagentView, history: History,
};

export default class BilingualWorkspace extends View {
  init(initialProps, cx) {
    const options = props() ?? initialProps ?? {};
    // Herdr supplies a tab/target for the terminal menu, and a pane for pane headers.
    const part = options.part ?? (options.target ? "menu" : options.pane ? "pane" : "tabs");
    const Panel = panels[part];
    if (!Panel) throw new Error(`Unknown Herdr RU/EN panel: ${part}`);
    this.panel = new Panel();
    this.panel.init?.(options, cx);
  }

  render(cx) {
    return this.panel.render(cx);
  }

  close(cx) {
    this.panel.close?.(cx);
  }
}
