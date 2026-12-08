import { PublishPanelPage } from "../../../../features/panel-shell";
import { BrandingPage } from "../../../../features/settings-page/branding";
import { currentFluxIQUser } from "../../../../lib/auth";
import { LoginPanel } from "../../../AuthShell";

/** `/settings/branding`: the panel's product name, logo, accent colour and screens. Who may read or change them is decided by the settings route this page calls. */
export default async function BrandingRoute() {
  const auth = await currentFluxIQUser();
  if (!auth) return <LoginPanel />;
  return (
    <>
      <PublishPanelPage page="settings" />
      <BrandingPage />
    </>
  );
}
