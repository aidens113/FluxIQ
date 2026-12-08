"use client";

import { Field } from "../../panel-kit";
import { BRANDING_PRESET_CHOICES } from "./branding-fields";
import type { BrandingRow } from "./shape-branding-rows";

/** One branding setting: its control, what it is for, and what is in use now and where that came from. */
export function BrandingFieldControl(props: { row: BrandingRow; value: string; onChange: (value: string) => void }) {
  const { row } = props;
  const inUse = row.effective === "" ? `Nothing is set here, so ${row.fallback ?? "the default"} stands` : `In use: ${row.effective}, ${row.source}`;
  return (
    <Field label={row.field.label} hint={`${row.field.hint} ${inUse}.`}>
      {row.field.control === "choice" ? (
        <select value={props.value === "" ? row.effective : props.value} onChange={(event) => props.onChange(event.target.value)}>
          {BRANDING_PRESET_CHOICES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select>
      ) : (
        <input autoComplete="off" onChange={(event) => props.onChange(event.target.value)} placeholder={row.field.control === "colour" ? "#0b5cad" : undefined} spellCheck={false} type="text" value={props.value} />
      )}
    </Field>
  );
}
