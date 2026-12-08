"use client";

import { useEffect, useState } from "react";
import { PageSection } from "../../panel-kit";
import { applyTheme } from "./apply-theme";
import { readTheme } from "./read-theme";
import { type ThemeChoice, themeChoices } from "./theme";

/** Dark, Light or System, kept in this browser and applied to the whole panel at once. */
export function AppearanceSection() {
  const [choice, setChoice] = useState<ThemeChoice>("dark");
  useEffect(() => setChoice(readTheme()), []);
  return (
    <PageSection title="Appearance" description="System follows your device and is the default. The choice stays in this browser.">
      <fieldset className="settings-appearance" aria-label="Appearance">
        {themeChoices.map((option) => (
          <label key={option.value} className="settings-appearance-choice" data-checked={choice === option.value}>
            <input
              type="radio"
              name="settings-theme"
              value={option.value}
              checked={choice === option.value}
              onChange={() => {
                setChoice(option.value);
                applyTheme(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
    </PageSection>
  );
}
