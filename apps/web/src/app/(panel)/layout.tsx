import type { ReactNode } from "react";
import { LoginPanel } from "../AuthShell";
import { currentFluxIQUser } from "../../lib/auth";
import { PanelShell } from "../../features/panel-shell";
import { effectivePanelPreset } from "../product";
import { visiblePanelPages } from "../product/hosted";

// Every panel page sits in the shell. Signed out, the sign-in panel stands where the page would be.
// The preset in effect (the workspace's `panel.preset` over the settings file's) picks which screens the shell
// lists, and a hosted-only screen needs its feature on. The file's preset also refuses hidden routes (middleware).
export default async function PanelLayout({ children }: Readonly<{ children: ReactNode }>) {
  const auth = await currentFluxIQUser();
  if (!auth) return <LoginPanel />;
  const preset = await effectivePanelPreset();
  return <PanelShell pages={visiblePanelPages(preset.pages, process.env)}>{children}</PanelShell>;
}
