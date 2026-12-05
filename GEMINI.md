# FluxIQ Core: Gemini (Antigravity) specifics

Read [AGENTS.md](AGENTS.md) for project rules, repository boundaries, validation
commands, and the `pnpm task` git workflow. Project rules take precedence over
global policy. Because `AGENTS.md` exceeds Antigravity's 24,000-byte per-file
rule limit, read the truncated lower sections (validation, `pnpm task` branches,
and committing/pushing) with `read_file` when relevant.

Read the [MeritPrompts Gemini runtime guide](C:/Users/osrs_/MeritClaude/GEMINI.md)
and the [FluxIQ family lesson index](C:/Users/osrs_/MeritClaude/lessons/fluxiq/INDEX.md).
Open the relevant lesson files explicitly; Antigravity does not expand Claude
Code's `@file` imports. Keep project handoffs and working documents in
`docs/working/` and preserve runtime-provided local memory.

Install or refresh global shared policy, the Gemini adapter, the global lesson
index, and Antigravity subagents (`~/.gemini/config/AGENTS.md`,
`~/.gemini/config/GEMINI.md`, and `~/.gemini/config/agents/*.md`) with
`node C:/Users/osrs_/MeritClaude/install.mjs --gemini --apply` before starting a
new conversation. MeritPrompts installs no Claude enforcement hooks, Claude
skills, or usage telemetry into Antigravity.

Do not use Orchestrator mode. Follow the [MeritPrompts Gemini runtime guide](C:/Users/osrs_/MeritClaude/GEMINI.md)
for routing and escalation without duplicating the full tables here:

- **Gemini track:** **Gemini 4 Neon (High)** for lead and `supervisor`;
  `worker-heavy` (High), `worker` (Medium), and `worker-light` / `research` (Low)
  by difficulty. Do not use `xhigh` (Extra) or Gemini 4 Carbon unless asked.
- **Claude track (when running Claude models in Antigravity):** **Claude Opus 5.5
  (`xhigh`)** for lead and `supervisor`; **Opus 5.5 (`high`)** for `worker-heavy`,
  **Sonnet 5.5 (`medium`)** for `worker`, and **Haiku 5.5** (or **Sonnet 5.5
  `low`**) for `worker-light` / `research`. Never use Fable for any role,
  fallback, or review.

Honor explicit user model selections and runtime availability. Use Antigravity's
installed subagents (`supervisor`, `worker-light`, `worker`, `worker-heavy`) and
built-in `research` / `browser` via `invoke_subagent`; never load Claude Code's
agent definitions. Project branch, validation, and push rules in
[AGENTS.md](AGENTS.md) override MeritPrompts's `branch.mjs`.
