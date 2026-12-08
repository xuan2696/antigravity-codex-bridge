---
name: codex-delegate
description: Antigravity's default async coding-execution skill via the local Codex CLI (codex-bridge MCP server and background sidecar). Proactively use whenever a plan or requirement is ready for coding implementation and involves >=2 files or ~50+ lines of code, feature/backend/algorithm coding, experiment scripts, automated tests, multi-file refactoring, or complex test-driven debugging—even if the user does not explicitly mention Codex. Also use when the user asks to hand off coding or code review to Codex ("交给 Codex 做", "让 Codex 干活", "用 Codex 实现/修改/审查") or asks to check/cancel/resume Codex background tasks.
---

# Codex Delegate (Antigravity 出方案 × Codex 主攻编码)

This skill connects **Antigravity (Architect / Planner / Verifier)** with the local **Codex CLI (Dedicated Coding Engine)** asynchronously: Antigravity designs the plan and verifies the final diff, while Codex handles heavy coding, experiment scripts, multi-file edits, builds, and debugging in the background.

## When to Dispatch Proactively

- **Dispatch to Codex directly** (do not hand-code the full implementation yourself and do not ask "should I send this to Codex?"):
  - Approved plans entering formal coding implementation (`>=2` files or `~50+` lines of code).
  - Backend modules, algorithms, data processing, and research experiment scripts / batch runs.
  - Automated test suites, multi-file refactoring, performance optimization, and complex test-driven bug fixes.
  - On-demand read-only code review before high-risk merges (or when explicitly requested).
- **Keep in Antigravity**: planning & design, literature/tech research, docs & copywriting, visual/UI tweaks requiring live browser iteration, small single-file edits (`<= ~50` lines), dependency setup, and final verification (`git diff` + key tests).

## Core Workflow

### 1. Plan & Scope Before Dispatching
Before calling Codex:
- Produce the design, interface contract, and acceptance criteria yourself (clarifying ambiguous product trade-offs with the user directly).
- Keep your own exploration lightweight—read only the key files needed to lock down the plan; let Codex read and edit the rest of the repository.
- Formulate a **clear, self-contained task brief** covering:
  1. Concrete goal, plan summary, and expected behavior.
  2. Interface contract and relevant file paths / constraints.
  3. Related call sites, types, configs, or tests to update together.
  4. Verification commands Codex must run (build, tests, lint) and a concise report requirement (changed files, verification results, remaining risks—no full-file dumps).

### 2. Dispatch Asynchronously via MCP
Call the `codex_dispatch` tool on the `codex-bridge_runner` MCP server:

- `title`: Short, descriptive task title (shown in the side panel and wake-up notification).
- `prompt`: The self-contained instructions for Codex.
- `cwd`: Absolute path of the target workspace / directory where Codex should operate.
- `conversation_id`: **Required.** Pass the exact `Conversation ID` of the current Antigravity session (from `<user_information>`). This is how the background sidecar knows which conversation to wake up when Codex finishes.
- `model` (optional): Omit to use the model configured in Codex.
- `reasoning_effort` (optional): Choose `"low"`, `"medium"`, `"high"`, `"xhigh"`, or `"ultra"`; omit to use the Codex configuration. The selected model must support the requested level.
- `sandbox` (optional, defaults to `"workspace-write"`):
  - `"workspace-write"` for standard in-repo coding tasks.
  - `"read-only"` for on-demand code review / audit tasks.
  - `"danger-full-access"` only when the user explicitly approves unrestricted access for a task that requires it.
- `resume_session_id` (optional): To iterate on a previous Codex task, pass the `codex_session_id` from its bridge history. The previous task and the new task must have the same resolved working directory.
- `wake_on_complete` (optional, default `true`): Keep `true` so the sidecar automatically calls `agentapi send-message <conversation_id> ...` on completion.

### 3. Stop & Wait Reactively (Save Tokens!)
- Immediately after `codex_dispatch` returns `{ task_id, status: "queued" }`, confirm the dispatch to the user in 2–3 sentences, include the `task_id`, and offer the live panel link `[Codex Bridge](sidecar://codex-bridge/codex_worker/)` (only if `worker_alive` is `true`; if `worker_alive` is `false`, remind the user to enable the `Codex Bridge` sidecar in the Automations / Customizations UI).
- **Do NOT poll `codex_status` in a loop or set timers.** End your turn so Antigravity does not spend tokens waiting or polling while Codex works.

### 4. Verify Upon Wake-Up
When Codex finishes, the background sidecar wakes this conversation with a `[Codex Bridge 通知]` message containing:
- Task status, elapsed duration, and `codex_session_id`.
- Codex's final concise summary and the path to the full output / log file.

When awakened:
1. Inspect `git diff` and run key tests / user-path verification yourself to confirm the implementation matches the plan.
2. Present a clear, friendly, human-readable report to the user (lead with what changed and verification status).
3. If the task failed or needs follow-up adjustments, dispatch again with the previous `codex_session_id` as `resume_session_id` if available. Otherwise start a new task and include the relevant context.

## Other Available Tools
- `codex_list`: List recent tasks and their compact statuses (`queued`, `running`, `completed`, `failed`, `cancelled`).
- `codex_status`: Inspect a specific task's status, `codex_session_id`, final output, and recent log lines.
- `codex_cancel`: Cancel a queued or currently running Codex task.

## Windows Sandbox Prompts

The bridge honors the user's Codex Windows sandbox configuration by default. If a background task stalls at a Windows UAC prompt, ask the user to set the process environment variable `CODEX_BRIDGE_WINDOWS_SANDBOX=unelevated` before launching Antigravity, then restart Antigravity and retry. Do not switch a task to `danger-full-access` to avoid the prompt.
