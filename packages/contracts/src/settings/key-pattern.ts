// What a setting key looks like: dotted camelCase words, such as `deadlines.modelSilence.baseMs`.

export const SETTING_KEY_PATTERN = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){0,4}$/u;
