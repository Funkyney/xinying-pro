import { useState, type ReactNode } from "react";
import { Tabs, TabsIndicator, TabsList, TabsTab } from "./liqui/ui/tabs";
import { GenerationModelSettings } from "./GenerationModelSettings";
import "./settings-workspace.css";

/** Keep the original API/connection forms mounted while changing sections. */
export function SettingsWorkspace({ children, appearance }: { children: ReactNode; appearance(active: boolean): ReactNode }) {
  const [section, setSection] = useState("connections");
  return <div className="settings-workspace"><Tabs value={section} onValueChange={value => setSection(String(value))} className="settings-workspace-tabs"><TabsList aria-label="设置分类" activateOnFocus>
    <TabsTab type="button" value="connections" id="settings-connections-tab" aria-controls="settings-connections-panel">连接与 API</TabsTab>
    <TabsTab type="button" value="models" id="settings-models-tab" aria-controls="settings-models-panel">生成模型管理</TabsTab>
    <TabsTab type="button" value="appearance" id="settings-appearance-tab" aria-controls="settings-appearance-panel">外观</TabsTab><TabsIndicator />
  </TabsList></Tabs>
    <div role="tabpanel" id="settings-connections-panel" aria-labelledby="settings-connections-tab" hidden={section !== "connections"}>{children}</div>
    <div role="tabpanel" id="settings-models-panel" aria-labelledby="settings-models-tab" hidden={section !== "models"}><GenerationModelSettings /></div>
    <div role="tabpanel" id="settings-appearance-panel" aria-labelledby="settings-appearance-tab" hidden={section !== "appearance"}>{appearance(section === "appearance")}</div>
  </div>;
}
