// Settings file entry point (`fluxiq/settings-file`), Node only. Importing it registers the loader that reads the
// file `FLUXIQ_SETTINGS_FILE` names, so the `fluxiq/settings` resolvers (`serverPanelSettings`) see the
// self-hoster's values in a module graph that never opens a framework instance, such as the panel's request
// middleware. Clients and browser code import `fluxiq/settings`, never this.
export { loadServerSettingsFile, serverSettingsFileNamed, type ServerSettingsFileNamed } from "./platform/server-settings/file/index.ts";
