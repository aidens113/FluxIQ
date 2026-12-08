"use client";

import { PageLayout } from "../../panel-kit";
import { PublishPanelPage } from "../../panel-shell";
import type { CurrentUser } from "../../engine-requests";
import { TechnicalDetails } from "../../panel-kit";
import { SecretKeysLive } from "../keys/manager";
import "../security.css";

/** `/settings/saved-logins` (Settings > Advanced): the logins and keys Flows use on other sites and services. AI keys are on `/settings#ai-keys`. */
export function SecurityKeysPage(props: { user: CurrentUser }) {
  return (
    <div className="security">
      <PublishPanelPage page="settings" selection={{}} />
      <PageLayout
        title="Saved logins and keys for Flows"
        description={<>The logins and keys your Flows use on other sites and services. FluxIQ keeps each one and never shows it again. Your AI key is added in Settings, under <a href="/settings#ai-keys">AI keys</a>.</>}
        back={{ href: "/settings", label: "Settings" }}
      >
        <TechnicalDetails toolId="secret-keys" title="Saved logins and keys for Flows" />
        <SecretKeysLive currentUser={props.user} />
      </PageLayout>
    </div>
  );
}
