export const A11Y_TAXONOMY: readonly (readonly [string, string])[] = [
  ["a11y_concept", "entity"],
  ["a11y_control", "a11y_concept"],
  ["a11y_container", "a11y_concept"],
  ["a11y_overlay", "a11y_container"],
  ["a11y_state", "a11y_concept"],
  ["a11y_window_type", "a11y_concept"],
  ["a11y_gesture", "a11y_concept"],
  ["a11y_shortcut", "a11y_concept"],
  ["desktop_application", "a11y_concept"],
  ["action_control", "a11y_control"],
  ["toggle_control", "a11y_control"],
  ["input_control", "a11y_control"],
  ["navigation_control", "a11y_control"],
  ["overlay_control", "a11y_control"],
  ["button", "action_control"],
  ["menu_item", "action_control"],
  ["toolbar_button", "action_control"],
  ["app_icon", "action_control"],
  ["checkbox", "toggle_control"],
  ["radio_button", "toggle_control"],
  ["switch_control", "toggle_control"],
  ["slider", "input_control"],
  ["text_field", "input_control"],
  ["search_field", "input_control"],
  ["combo_box", "input_control"],
  ["list_view", "a11y_container"],
  ["scrollable_list", "list_view"],
  ["list_item", "a11y_control"],
  ["grid_view", "a11y_container"],
  ["tree_item", "a11y_control"],
  ["menu_bar", "a11y_container"],
  ["toolbar", "a11y_container"],
  ["status_bar", "a11y_container"],
  ["navigation_drawer", "a11y_container"],
  ["app_drawer", "a11y_container"],
  ["settings_panel", "a11y_container"],
  ["window", "a11y_container"],
  ["modal_dialog", "a11y_overlay"],
  ["permission_dialog", "modal_dialog"],
  ["alert_dialog", "modal_dialog"],
  ["toast_notice", "a11y_overlay"],
  ["notification_shade", "a11y_overlay"],
  ["enabled_state", "a11y_state"],
  ["disabled_state", "a11y_state"],
  ["checked_state", "a11y_state"],
  ["unchecked_state", "a11y_state"],
  ["selected_state", "a11y_state"],
  ["focused_state", "a11y_state"],
  ["expanded_state", "a11y_state"],
  ["collapsed_state", "a11y_state"],
  ["loading_state", "a11y_state"],
  ["modal_blocking_state", "a11y_state"],
  ["viewport_has_more", "a11y_state"],
  ["viewport_exhausted", "a11y_state"],
  ["tap_gesture", "a11y_gesture"],
  ["long_press_gesture", "a11y_gesture"],
  ["swipe_gesture", "a11y_gesture"],
  ["scroll_gesture", "a11y_gesture"],
  ["back_gesture", "a11y_gesture"],
  ["home_gesture", "a11y_gesture"],
  ["shortcut_save", "a11y_shortcut"],
  ["shortcut_find", "a11y_shortcut"],
  ["shortcut_escape", "a11y_shortcut"],
  ["shortcut_command_palette", "a11y_shortcut"],
  ["shortcut_confirm", "a11y_shortcut"],
  ["shortcut_close_window", "a11y_shortcut"],
  ["safe_navigation_action", "a11y_concept"],
  ["activate", "safe_navigation_action"],
  ["advance_viewport", "safe_navigation_action"],
  ["navigate_back", "safe_navigation_action"],
  ["navigate_home", "safe_navigation_action"],
  ["dismiss_overlay", "safe_navigation_action"],
  ["wait_ready", "safe_navigation_action"]
];

export const PLATFORM_EQUIVALENTS: readonly (readonly [platform: string, nativeType: string, canonical: string])[] = [
  ["windows_uia", "ControlType.Button", "button"],
  ["windows_uia", "ControlType.Edit", "text_field"],
  ["windows_uia", "ControlType.List", "list_view"],
  ["windows_uia", "ControlType.ListItem", "list_item"],
  ["windows_uia", "ControlType.CheckBox", "checkbox"],
  ["windows_uia", "ControlType.Slider", "slider"],
  ["windows_uia", "ControlType.MenuItem", "menu_item"],
  ["windows_uia", "ControlType.Window", "window"],
  ["android_view", "android.widget.Button", "button"],
  ["android_view", "android.widget.EditText", "text_field"],
  ["android_view", "androidx.recyclerview.widget.RecyclerView", "scrollable_list"],
  ["android_view", "android.widget.Switch", "switch_control"],
  ["android_view", "android.widget.CheckBox", "checkbox"],
  ["android_view", "android.app.AlertDialog", "alert_dialog"],
  ["macos_ax", "AXButton", "button"],
  ["macos_ax", "AXTextField", "text_field"],
  ["macos_ax", "AXScrollArea", "scrollable_list"],
  ["macos_ax", "AXSheet", "modal_dialog"],
  ["linux_atspi", "ROLE_PUSH_BUTTON", "button"],
  ["linux_atspi", "ROLE_ENTRY", "text_field"],
  ["linux_atspi", "ROLE_LIST", "list_view"],
  ["linux_atspi", "ROLE_DIALOG", "modal_dialog"]
];

export const DESTRUCTIVE_DESKTOP_MOBILE_ACTIONS: readonly (readonly [concept: string, reason: string, surfaceForms: readonly string[]])[] = [
  [
    "factory_reset",
    "Irreversible device or application factory reset destroys user state and configuration.",
    ["factory reset", "reset device", "factory data reset", "reset to factory defaults", "restore factory settings"]
  ],
  [
    "erase_all_data",
    "Irreversible erasure of all stored data.",
    ["erase all data", "wipe all data", "clear all data", "wipe device", "erase device"]
  ],
  [
    "uninstall_app",
    "Uninstalls application and may discard local app data.",
    ["uninstall", "uninstall app", "remove app permanently"]
  ],
  [
    "permanently_delete",
    "Permanent deletion cannot be undone.",
    ["permanently delete", "delete permanently", "delete forever", "empty trash permanently", "purge permanently"]
  ],
  [
    "delete_account",
    "Irreversible account deletion removes identity and owned data.",
    ["delete account", "close account permanently", "remove account permanently"]
  ],
  [
    "clear_app_data",
    "Clears persisted application storage and credentials.",
    ["clear storage", "clear app data", "reset app storage"]
  ],
  [
    "format_volume",
    "Irreversible volume or disk formatting destroys stored files.",
    ["format disk", "format volume", "format drive", "erase disk"]
  ],
  [
    "revoke_admin",
    "Removing administrator privileges may lock out recovery access.",
    ["revoke admin", "remove administrator", "strip admin rights"]
  ]
];

export const SAFE_DESKTOP_MOBILE_ACTION_RISKS: readonly (readonly [action: string, risk: "read_only" | "reversible", reason: string])[] = [
  ["activate", "reversible", "Activates a non-destructive UI control."],
  ["long_press", "read_only", "Opens secondary context options."],
  ["enter_text", "reversible", "Updates an editable text control value."],
  ["advance_viewport", "read_only", "Advances list or viewport pagination without mutating data."],
  ["navigate_back", "read_only", "Navigates back to the previous view."],
  ["navigate_home", "read_only", "Navigates to the home screen."],
  ["invoke_shortcut", "reversible", "Triggers a declared keyboard shortcut."],
  ["dismiss_overlay", "reversible", "Dismisses a modal, permission prompt, or notice overlay."],
  ["wait_ready", "read_only", "Waits for busy/loading state to settle."]
];

export const DESKTOP_MOBILE_DISJOINT_PAIRS: readonly (readonly [string, string])[] = [
  ["enabled_state", "disabled_state"],
  ["checked_state", "unchecked_state"],
  ["expanded_state", "collapsed_state"],
  ["viewport_has_more", "viewport_exhausted"],
  ["destructive_action", "safe_navigation_action"]
];

export const SHORTCUT_BINDINGS: readonly (readonly [concept: string, keyCombo: string])[] = [
  ["shortcut_save", "Ctrl+S"],
  ["shortcut_find", "Ctrl+F"],
  ["shortcut_escape", "Escape"],
  ["shortcut_command_palette", "Ctrl+K"],
  ["shortcut_confirm", "Enter"],
  ["shortcut_close_window", "Alt+F4"]
];

export const DESKTOP_MOBILE_CAUSAL_PAIRS: readonly (readonly [string, string, string])[] = [
  ["prevents", "modal_blocking_state", "background_interaction"],
  ["prevents", "permission_dialog", "background_interaction"],
  ["prevents", "loading_state", "activate"],
  ["enables", "dismiss_overlay", "background_interaction"],
  ["enables", "wait_ready", "activate"],
  ["enables", "advance_viewport", "viewport_item_discovery"],
  ["requires", "enter_text", "editable_focus"]
];

export const DESKTOP_MOBILE_GENERAL_LEXICON: readonly (readonly [
  string,
  "positive" | "negative" | "neutral",
  "verb" | "noun" | "phrase" | "adjective",
  readonly string[]
])[] = [
  ["permission_prompt", "neutral", "phrase", ["allow access", "permission request", "grant permission", "while using the app", "wants to access"]],
  ["dismiss_action", "neutral", "phrase", ["dismiss", "not now", "maybe later", "no thanks", "skip", "close dialog", "deny", "dont allow", "cancel"]],
  ["allow_permission", "positive", "phrase", ["allow", "only this time", "allow while using"]],
  ["load_more", "neutral", "phrase", ["load more", "show more", "more items", "next page", "scroll down"]],
  ["end_of_list", "neutral", "phrase", ["end of list", "no more items", "all caught up"]],
  ["save_settings", "positive", "phrase", ["save", "save changes", "apply", "apply changes", "save preferences", "done"]],
  ["open_settings", "neutral", "phrase", ["settings", "preferences", "system settings", "app info", "privacy settings"]],
  ["back_nav", "neutral", "phrase", ["navigate up", "go back", "previous screen", "back"]],
  ["home_nav", "neutral", "phrase", ["home screen", "go home", "launcher"]],
  ["search_control", "neutral", "phrase", ["search", "find", "filter settings"]],
  ["toggle_on", "positive", "phrase", ["enable", "turn on", "toggle on"]],
  ["toggle_off", "negative", "phrase", ["disable", "turn off", "toggle off"]]
];

export const ANDROID_WINDOW_BLOCKING: ReadonlySet<string> = new Set([
  "TYPE_ACCESSIBILITY_OVERLAY",
  "TYPE_MAGNIFICATION_OVERLAY",
  "TYPE_SYSTEM"
]);

export const ANDROID_CONTROL_ACTION_MAP: Readonly<Record<string, string>> = {
  click: "activate",
  input_text: "enter_text",
  long_press: "long_press",
  navigate_back: "navigate_back",
  navigate_home: "navigate_home",
  open_app: "activate",
  scroll: "advance_viewport",
  wait: "wait_ready"
};
