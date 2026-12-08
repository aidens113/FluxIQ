"use client";

import { Field } from "../../../../features/panel-kit";

/** Picks the month the page shows. The empty value (a cleared field) keeps the month in view. */
export function UsageMonthPicker(props: { month: string; max: string; onChange(month: string): void }) {
  return (
    <Field label="Month">
      <input max={props.max} type="month" value={props.month} onChange={(event) => { if (event.target.value !== "") props.onChange(event.target.value); }} />
    </Field>
  );
}
