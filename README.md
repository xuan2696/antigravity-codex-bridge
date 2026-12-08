<div align="center">

<img src="docs/banner.svg" alt="Codex Bridge for Antigravity" width="100%" />

<br />

**Let Antigravity plan, design, and verify — while your local Codex CLI implements, tests, and reviews asynchronously in the background.**

Zero npm Dependencies · Zero-Polling Auto Wake-Up · Live Monitor Panel · Dual-Model Rules · Optional Proxy Helpers

<p>
  <img src="https://img.shields.io/badge/version-v1.1.0-38BDF8?style=flat-square" alt="Version v1.1.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-34D399?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 20" />
  <a href="https://github.com/xuan2696/antigravity-codex-bridge/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/xuan2696/antigravity-codex-bridge/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <img src="https://img.shields.io/badge/dependencies-0-818CF8?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748B?style=flat-square" alt="Windows | macOS | Linux" />
  <img src="https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square" alt="MIT License" />
</p>

<p>
  <a href="README_ZH.md">简体中文</a> ·
  <a href="#-one-prompt-agent-install-recommended">One-Prompt Install</a> ·
  <a href="#-why-codex-bridge">Why Codex Bridge</a> ·
  <a href="#-how-it-works">Workflow</a> ·
  <a href="#-dual-model-rules--task-routing">Dual-Model Rules</a> ·
  <a href="#-tools">Tools</a> ·
  <a href="#-optional-proxy--split-routing-helpers">Proxy Helpers</a> ·
  <a href="#-contributors">Contributors</a>
</p>

</div>

---

## ⚡ One-Prompt Agent Install (Recommended)

No manual copy-pasting of commands: copy either prompt below and send it straight to your **Antigravity** session. It will verify your environment, fetch the repo, run the test suite, preview the install, and guide you to enable the plugin.

**English Prompt (Copy & paste into Antigravity)**

```text
Please install and verify antigravity-codex-bridge (https://github.com/xuan2696/antigravity-codex-bridge):
1. Check prerequisites: confirm Node.js >= 20 and a local Codex CLI are available.
2. Clone https://github.com/xuan2696/antigravity-codex-bridge (or download and extract its main branch zip if git is unavailable) into a local folder.
3. Run `node --test` in the repository root and confirm all tests pass.
4. Preview the installation first (`.\install.ps1` on Windows or `sh ./install.sh` on macOS/Linux), then ask whether I also want to merge the optional Codex rules (`-WithCodexRules` / `--with-codex-rules`) before running with `-Apply` / `--apply`.
5. Remind me to enable Codex Bridge and its `codex-bridge/codex_worker` sidecar in Antigravity, then check that the live panel shows the worker online.
```

**中文 Prompt（复制直接发给 Antigravity）**

```text
请帮我部署并验证开源插件 antigravity-codex-bridge（https://github.com/xuan2696/antigravity-codex-bridge）：
1. 检查前置环境：确认 Node.js >= 20 以及本机已安装可用的 Codex CLI。
2. 克隆 https://github.com/xuan2696/antigravity-codex-bridge（如果本机没有 git，则下载 main 分支压缩包解压到本地目录）。
3. 在仓库根目录运行 `node --test`，确认全部自动化测试通过。
4. 先运行安装脚本预演（Windows 用 `.\install.ps1`，macOS/Linux 用 `sh ./install.sh`），询问我是否一并合并可选的 Codex 侧协同规则（`-WithCodexRules` / `--with-codex-rules`），获我确认后再带 `-Apply` / `--apply` 正式安装。
5. 提醒我在 Antigravity 里启用 Codex Bridge 插件和 `codex-bridge/codex_worker` 后台执行器，并帮我确认面板在线。
```

<details>
<summary><b>Manual Install Commands (Installer Scripts / agy CLI / Manual Copy)</b></summary>

### Prerequisites

You need the [Antigravity desktop app with sidecar support](https://antigravity.google/docs/sidecars/), Node.js 20 or newer on the app's `PATH`, and an authenticated [Codex CLI](https://developers.openai.com/codex/cli/). The executable must support the `exec` and `exec resume` argument layout used in Codex CLI 0.174. The `agy` CLI is optional; it can install the plugin but does not replace the desktop worker.

### Installer Scripts

Download or clone `antigravity-codex-bridge` and run one of the following from its root. The first command is a dry run and writes nothing. The second copies runtime files to `~/.gemini/config/plugins/codex-bridge`. The third also merges the optional Codex rules.

**Windows (PowerShell 5.1+)**

```powershell
.\install.ps1
.\install.ps1 -Apply
.\install.ps1 -Apply -WithCodexRules
```

If PowerShell blocks scripts, first review the files. For a trusted checkout, `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1` runs only that process with the override and still previews by default. Do not change system-wide execution policy.

**macOS / Linux**

```sh
sh ./install.sh
sh ./install.sh --apply
sh ./install.sh --apply --with-codex-rules
```

The optional rules install uses `CODEX_HOME` if set (otherwise `~/.codex`). It backs up an existing `AGENTS.md` before changing it and appends or replaces only the `codex-bridge` marker block. Re-running does not duplicate that block. An existing `AGENTS.override.md` takes precedence and is not modified. If the installer refuses a symlink in a destination path, use a real directory.

### Antigravity CLI

From the directory containing the checkout:

```sh
agy plugin install ./antigravity-codex-bridge
```

`agy plugin install` writes the installation immediately and can also take a GitHub repository URL. It does not merge the optional Codex rules. To check the checkout's plugin structure first, use `agy plugin validate ./antigravity-codex-bridge`. See [Antigravity's plugin installation guide](https://antigravity.google/docs/plugins/?tab=cli).

### Manual Copy

1. Create `~/.gemini/config/plugins/codex-bridge` and copy `plugin.json`, `mcp_config.json`, and the `assets/`, `lib/`, `mcp/`, `rules/`, `sidecars/`, and `skills/` directories into it. The manifest must be directly inside that directory, not one level deeper.
2. Open or restart the Antigravity desktop app and enable **Codex Bridge** in **Customizations → Installed**. Enable the `codex-bridge/codex_worker` sidecar in the app's sidecar/automation settings if it is off.
3. Start a new conversation and open **Codex Bridge** from the side panel. A live worker and a detected `codex` executable should appear. These activation steps also apply after using the installer or `agy`.

</details>

---

## ✨ Why Codex Bridge

| Pillar | What you get |
| --- | --- |
| **Zero npm Dependencies** | Pure Node.js built-ins + Antigravity's bundled sidecar SDK. No `npm install`, no build step, instant install across Windows / macOS / Linux. |
| **Zero-Polling Auto Wake-Up** | Antigravity dispatches a task and immediately ends its turn (zero idle token burn). When Codex finishes, the background sidecar wakes the exact originating conversation via `agentapi send-message`. |
| **Live Monitor Panel** | Inspect queued, running, and finished tasks, stream recent logs, cancel jobs, or trigger manual wake-ups from either the sidebar Sidecar panel or the `open_codex_bridge` MCP panel. |
| **Bundled Dual-Model Rules** | Ships battle-tested [Antigravity rules](rules/AGENTS.md) (auto-active while plugin is on) and optional [Codex rules](codex/AGENTS.md): Antigravity plans & verifies; Codex checks facts before editing, runs tests, and returns concise reports. |
| **Optional Proxy Helpers** | Includes standalone [no-TUN proxy launchers and Clash Verge AI split-routing](extras/proxy/README.md) so OpenAI/Codex and Google/Gemini/Antigravity can use different nodes without breaking localhost services. |

---

## 🔄 How It Works

<p align="center">
  <img src="docs/workflow_en.svg" alt="Codex Bridge Async Dual-Model Workflow" width="100%" />
</p>

Antigravity owns design choices, delegation, and final acceptance. Codex handles the implementation and reports factual verification results. Use `sandbox: "read-only"` when delegating a code review or audit. Once a job is queued, Antigravity can end its turn; the sidecar sends the result when it finishes.

---

## 📜 Dual-Model Rules & Task Routing

The core idea behind Codex Bridge is pairing two complementary models via **two dedicated Markdown rule files** tailored to each model's strengths and blind spots:

- **[`rules/AGENTS.md`](rules/AGENTS.md) — Antigravity Coordinator Rule** *(loads automatically while the plugin is enabled, without touching your global `GEMINI.md`)*:
  - Establishes Antigravity as **Lead Architect & Verifier** with a strict **Ask-First Guardrail** (must ask before deleting data, changing production config, spending money, sending public messages/pushes, changing keys/permissions, or editing global configs).
  - Enforces **fact-checking before conclusions**, full-repo consistency checks, user-path verification, and **turning repeated mistakes into automated checks/tests** instead of bloated text rules.
  - Defines proactive async routing so approved coding tasks are dispatched to Codex cleanly without polling.
- **[`codex/AGENTS.md`](codex/AGENTS.md) — Codex Coding Engine Rule** *(optional; safely merged into `~/.codex/AGENTS.md` with backup via `-WithCodexRules` / `--with-codex-rules`)*:
  - Counteracts over-literal execution: **must verify task assumptions against real code before editing** and stop to flag contradictions rather than blindly implementing flawed specs.
  - Enforces focused edits (no drive-by refactors), real command verification, **two-tier read-only code review** (only reproducible Blockers halt a release; max 2 rounds), and **concise structured reports** instead of walls of text.

### What Goes to Antigravity vs. Codex?

| Task Type | Owner | Why |
| --- | --- | --- |
| Requirement clarification, architecture design, API contracts, experiment plans | **Antigravity** | Strongest human communication, synthesis, and high-level planning. |
| Frontend UI, visual polish, copywriting, live browser verification | **Antigravity** | Superior UI aesthetics, natural copy, and direct built-in browser inspection. |
| Quick single-file tweaks (≤ ~50 lines), config edits, docs, dependency installs | **Antigravity** | Faster to do directly than writing a dispatch brief and reviewing a round trip. |
| Formal feature coding & multi-file changes (≥ 2 files or ~50+ lines) | **Codex** | High engineering rigor; runs asynchronously in the background without burning Antigravity turns. |
| Backend modules, core algorithms, data pipelines, research scripts / batch runs | **Codex** | Excels at careful logic, edge cases, and long-running iterative execution. |
| Automated test suites, multi-file refactoring, performance tuning, complex test-driven debugging | **Codex** | Thoroughly iterates edit → run tests → fix until green. |
| Pre-merge code review on high-risk changes *(on demand, `sandbox: "read-only"`)* | **Codex** | Catches subtle security/concurrency bugs; tiered Blocker vs. Suggestion (max 2 rounds). |
| Final `git diff` review, smoke tests, and human-friendly summary | **Antigravity** | Independently verifies deliverables and reports only what changed and what passed. |

---

## 🛠 Tools

The MCP server is `codex-bridge_runner`.

| Tool | Parameters | Result |
| --- | --- | --- |
| `codex_dispatch` | Required: `title`, `prompt`, `cwd`, `conversation_id`. Optional: `model`, `reasoning_effort`, `sandbox`, `resume_session_id`, `wake_on_complete`. | Queues immediately; returns the `task_id` and worker availability. |
| `codex_status` | `task_id`; optional `tail_lines` (default 40, max 200). | State, session ID, reasoning effort, final output, log tail, and wake-up result. |
| `codex_list` | Optional `limit` (default 15, max 50) and `status` (`queued`, `running`, `completed`, `failed`, `cancelled`). | Recent task metadata, without full output or logs. |
| `codex_cancel` | `task_id`. | Requests cancellation of a queued or running task. Check status for outcome. |
| `open_codex_bridge` | None. | Opens the MCP task monitor panel. |

<details>
<summary><b>Dispatch Argument Reference</b></summary>

| Dispatch argument | Accepted values and behavior |
| --- | --- |
| `title`, `prompt` | Non-empty task title and self-contained instructions, including expected behavior and verification commands. |
| `cwd` | Absolute path to an existing workspace directory. |
| `conversation_id` | Exact ID of the originating Antigravity conversation, 8–128 ASCII letters, digits, underscores, or hyphens. |
| `model` | Model identifier supported by the configured Codex provider. Omit to use the Codex configuration. |
| `reasoning_effort` | `low`, `medium`, `high`, `xhigh`, or `ultra`. Omit to use the Codex configuration. The configured model must support the selected value. |
| `sandbox` | `read-only`, `workspace-write` (**default**), or `danger-full-access`. The last option disables the Codex sandbox; only specify it with deliberate approval. |
| `resume_session_id` | A prior `codex_session_id` UUID from bridge history in the same resolved `cwd`. Clearing the only matching history record prevents resuming it through the bridge. |
| `wake_on_complete` | Boolean, default `true`. Use `false` to keep the result in the panel without sending a wake-up message. |

The panel also offers **Clear history**, which removes finished task records and their associated bridge files, not Codex's own session history.

**Upgrading from before 1.1:** Keep the task that originally created a session. Older resume records alone do not prove its workspace binding.

</details>

---

## 🌐 Optional Proxy & Split-Routing Helpers

Using Antigravity (Google/Gemini) and Codex (OpenAI) side by side often hits proxy conflicts when a single node does not support both providers, or when system-wide TUN breaks local loopback services.

The optional [`extras/proxy/`](extras/proxy/README.md) kit (not copied or enabled by the installer) provides:
- **No-TUN process launchers** for Windows (`Antigravity-Proxy-Launch.vbs`) and macOS/Linux (`launch-antigravity-proxy.sh`), keeping `localhost` / `127.0.0.1` / `::1` direct;
- **Clash Verge / Rev global split script** (`clash-verge-ai-split.js`) separating `OpenAI / Codex` and `Gemini / Antigravity` into independent node groups.

---

## 🔧 Configuration and Troubleshooting

| Environment variable | Purpose |
| --- | --- |
| `CODEX_CLI_PATH` | Absolute path to the native `codex` executable (`.exe` on Windows). Set it if discovery fails. |
| `CODEX_BRIDGE_DATA_DIR` | Override the local data directory for both the MCP server and the sidecar. Default: `~/.gemini/antigravity/scratch/codex-bridge-data/`. |
| `CODEX_BRIDGE_MAX_CONCURRENCY` | Worker concurrency limit, default `2`. |
| `CODEX_BRIDGE_WINDOWS_SANDBOX` | `inherit` (default), `unelevated`, or `elevated`. An override applies to sandboxed Windows tasks only. |

**Windows UAC prompt (`codex-windows-sandbox-setup.exe`):** If the desktop app's background worker pauses on a Windows elevation prompt, fully quit Antigravity and launch it from PowerShell with:

```powershell
$env:CODEX_BRIDGE_WINDOWS_SANDBOX = 'unelevated'
& 'C:\path\to\Antigravity.exe'
```

This runs sandboxed Windows tasks in the restricted-token sandbox without UAC popups, without editing `config.toml` or lowering tasks to `danger-full-access`. Remove the variable or set `inherit` to restore default behavior.

**Wake-up failed:** Check `wake_status` and `wake_detail` in the panel or with `codex_status`. The task output is still saved. On Windows the bridge calls an executable directly, resolving Antigravity's `language_server.exe` from the official `agentapi` wrapper and refusing unresolved `.bat` / `.cmd` wrappers.

---

## 🔒 Security

- **Safe-by-default isolation:** Dispatches default to `workspace-write` (never silently inheriting `danger-full-access`). Writable tasks cannot overlap the queue directory. Resumed sessions must match both bridge history and the same canonical `cwd` at dispatch and before launch.
- **Hardened local storage:** Task filenames are derived strictly from validated IDs under the local task directory. Symlinks and hard-linked records are rejected, per-task exclusive locks prevent duplicate runs, and cancellation uses a dedicated marker so progress writes cannot overwrite it.
- **Authenticated UI & zero shell execution:** Sidecar task APIs use `POST` authenticated by Antigravity's host SDK (`preload.js`); the MCP panel accepts messages only from `window.parent`. Neither Codex nor wake-up commands run through a shell.
- **Private local queue:** Prompts, logs, and results live locally under `tasks/` in the data directory. Keep that directory private and out of version control.

---

## 🧪 Development

Run `node --test` with Node.js 20 or 22. GitHub Actions CI verifies both Node versions on Ubuntu, macOS, and Windows, including `.mjs` and shell syntax checks plus a privacy guard. Tests do not require a signed-in Antigravity host or live model calls.

## 👥 Contributors

Core contributors: [@xuan2696](https://github.com/xuan2696), [@YangNexus](https://github.com/YangNexus).

## 📄 License

[MIT License](LICENSE)
