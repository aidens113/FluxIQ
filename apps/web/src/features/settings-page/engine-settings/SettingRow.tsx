"use client";

import { useEffect, useState } from "react";
import { formatControlDraft, parseControlDraft, settingControlSpec } from "./control-spec";
import { settingFileNote, settingLayerLabel, settingValueText } from "./format-setting";
import type { EngineSettingItem } from "./types";

type Props = {
  readonly item: EngineSettingItem;
  readonly activeLayer: "workspace" | "project";
  readonly onSave: (key: string, value: unknown) => Promise<void>;
  readonly onProblem: (message: string) => void;
};

/** One row in the Engine settings section: effective value, source layer, file note, and edit/clear control. */
export function SettingRow({ item, activeLayer, onSave, onProblem }: Props) {
  const editable = item.record === undefined && item.layers.includes(activeLayer);
  const spec = settingControlSpec(item.key);
  const ownValue = activeLayer === "workspace" ? item.workspaceValue : item.projectValue;
  const hasOwnOverride = ownValue !== undefined;
  const effectiveForDraft = ownValue !== undefined ? ownValue : item.value;
  const [draft, setDraft] = useState(() => formatControlDraft(spec, effectiveForDraft));

  useEffect(() => {
    setDraft(formatControlDraft(spec, effectiveForDraft));
  }, [spec.kind, effectiveForDraft]);

  const fileNote = settingFileNote(item);
  const layerText = settingLayerLabel(item.setBy, item.from);
  const valueText = settingValueText(item.value, item.derivedDefault);
  const inputId = `engine-setting-${activeLayer}-${item.key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

  async function submitDraft() {
    const parsed = parseControlDraft(spec, draft);
    if (!parsed.ok) {
      onProblem(`${item.key}: ${parsed.error}`);
      return;
    }
    await onSave(item.key, parsed.value);
  }

  return (
    <li className="engine-setting-row" data-setting-key={item.key} data-setting-kind={item.kind}>
      <div className="engine-setting-main">
        <div className="engine-setting-head">
          <code className="engine-setting-key">{item.key}</code>
          <span className="engine-setting-effective" data-set-by={item.setBy}>
            {item.record !== undefined ? `Managed in ${item.record}` : `${valueText} — from ${layerText}`}
          </span>
        </div>
        <p className="settings-muted">{item.description}</p>
        {fileNote ? <p className="engine-setting-file-note">{fileNote}</p> : null}
        {item.record === undefined && !editable ? (
          <p className="settings-muted">
            {item.layers.includes("workspace") ? "Set at the workspace level." : "Read-only: set in the server's settings file."}
          </p>
        ) : null}
      </div>
      {editable ? (
        <div className="engine-setting-control">
          {spec.kind === "boolean" ? (
            <label className="engine-setting-toggle" htmlFor={inputId}>
              <input
                id={inputId}
                type="checkbox"
                checked={item.value === true}
                aria-label={item.key}
                onChange={(event) => void onSave(item.key, event.target.checked)}
              />
              <span>{item.value === true ? "On" : "Off"}</span>
            </label>
          ) : spec.kind === "choice" ? (
            <select
              id={inputId}
              aria-label={item.key}
              value={typeof item.value === "string" ? item.value : spec.options[0] ?? ""}
              onChange={(event) => void onSave(item.key, event.target.value)}
            >
              {spec.options.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          ) : (
            <div className="engine-setting-input-row">
              {spec.kind === "json" ? (
                <textarea
                  id={inputId}
                  aria-label={item.key}
                  rows={2}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
              ) : (
                <input
                  id={inputId}
                  aria-label={item.key}
                  type={spec.kind === "number" ? "number" : "text"}
                  step={spec.kind === "number" ? spec.step : undefined}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
              )}
              <button type="button" className="button" onClick={() => void submitDraft()}>Save</button>
            </div>
          )}
          {hasOwnOverride ? (
            <button type="button" className="button" onClick={() => void onSave(item.key, null)}>
              {activeLayer === "project" ? "Clear project override" : "Clear override"}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
