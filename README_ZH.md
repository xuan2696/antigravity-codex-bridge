<div align="center">

<img src="docs/banner.svg" alt="Codex Bridge：Antigravity 异步协同插件" width="100%" />

<br />

**让 Antigravity 掌舵方案、交互与验收，把编码、跑测与审查交给本地 Codex CLI 后台异步执行。**

零 npm 依赖 · 零轮询自动唤醒 · 实时监控面板 · 双模型协同规则 · 可选免 TUN / Clash 代理分流

<p>
  <img src="https://img.shields.io/badge/version-v1.1.0-38BDF8?style=flat-square" alt="版本 v1.1.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-34D399?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 20" />
  <a href="https://github.com/xuan2696/antigravity-codex-bridge/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/xuan2696/antigravity-codex-bridge/ci.yml?branch=main&style=flat-square&label=CI" alt="CI 状态" /></a>
  <img src="https://img.shields.io/badge/dependencies-0-818CF8?style=flat-square" alt="零依赖" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748B?style=flat-square" alt="支持三平台" />
  <img src="https://img.shields.io/badge/license-MIT-F59E0B?style=flat-square" alt="MIT 许可证" />
</p>

<p>
  <a href="README.md">English</a> ·
  <a href="#-一键让-antigravity-自动安装推荐">一键 AI 安装</a> ·
  <a href="#-为什么用-codex-bridge">核心亮点</a> ·
  <a href="#-协同流程">协同流程</a> ·
  <a href="#-双模型规则与任务分工">双模型规则与分工</a> ·
  <a href="#-工具与参数">工具与参数</a> ·
  <a href="#-可选免-tun-与-clash-分流工具">代理分流</a> ·
  <a href="#-核心贡献者">核心贡献者</a>
</p>

</div>

---

## ⚡ 一键让 Antigravity 自动安装（推荐）

零手工折腾：直接复制下面任意一段 Prompt 发给你本机的 **Antigravity** 对话，它会自动检查环境、拉取仓库、跑通全部测试、预演确认并完成安装。

**中文 Prompt（复制直接发给 Antigravity）**

```text
请帮我部署并验证开源插件 antigravity-codex-bridge（https://github.com/xuan2696/antigravity-codex-bridge）：
1. 检查前置环境：确认 Node.js >= 20 以及本机已安装可用的 Codex CLI。
2. 克隆 https://github.com/xuan2696/antigravity-codex-bridge（如果本机没有 git，则下载 main 分支压缩包解压到本地目录）。
3. 在仓库根目录运行 `node --test`，确认全部自动化测试通过。
4. 先运行安装脚本预演（Windows 用 `.\install.ps1`，macOS/Linux 用 `sh ./install.sh`），询问我是否一并合并可选的 Codex 侧协同规则（`-WithCodexRules` / `--with-codex-rules`），获我确认后再带 `-Apply` / `--apply` 正式安装。
5. 提醒我在 Antigravity 里启用 Codex Bridge 插件和 `codex-bridge/codex_worker` 后台执行器，并帮我确认面板在线。
```

**English Prompt (Copy & paste into Antigravity)**

```text
Please install and verify antigravity-codex-bridge (https://github.com/xuan2696/antigravity-codex-bridge):
1. Check prerequisites: confirm Node.js >= 20 and a local Codex CLI are available.
2. Clone https://github.com/xuan2696/antigravity-codex-bridge (or download and extract its main branch zip if git is unavailable) into a local folder.
3. Run `node --test` in the repository root and confirm all tests pass.
4. Preview the installation first (`.\install.ps1` on Windows or `sh ./install.sh` on macOS/Linux), then ask whether I also want to merge the optional Codex rules (`-WithCodexRules` / `--with-codex-rules`) before running with `-Apply` / `--apply`.
5. Remind me to enable Codex Bridge and its `codex-bridge/codex_worker` sidecar in Antigravity, then check that the live panel shows the worker online.
```

<details>
<summary><b>展开：手动安装命令（一键脚本 / agy CLI / 手动复制）</b></summary>

### 前置要求

需要[支持 Sidecar 的 Antigravity 桌面版](https://antigravity.google/docs/sidecars/)、应用 `PATH` 上的 Node.js 20 或更高版本，以及已登录的 [Codex CLI](https://developers.openai.com/codex/cli/)。Codex 可执行文件需支持 CLI 0.174 使用的 `exec` 和 `exec resume` 参数布局。`agy` 命令行可选，可以安装插件，但不能代替桌面后台执行器。

### 一键脚本

下载或克隆 `antigravity-codex-bridge`，从仓库根目录执行。第一条命令只预演，不写入；第二条把运行文件安装到 `~/.gemini/config/plugins/codex-bridge`；第三条还会合并可选的 Codex 规则。

**Windows（PowerShell 5.1 及以上）**

```powershell
.\install.ps1
.\install.ps1 -Apply
.\install.ps1 -Apply -WithCodexRules
```

若 PowerShell 拒绝执行脚本，先核对下载内容。确认可信后，可用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`，仅对本次 PowerShell 进程调整策略，仍默认预演；无需改系统级策略。

**macOS / Linux**

```sh
sh ./install.sh
sh ./install.sh --apply
sh ./install.sh --apply --with-codex-rules
```

可选规则安装遵从 `CODEX_HOME`，默认 `~/.codex`。修改前会备份已有 `AGENTS.md`，仅追加或替换 `codex-bridge` 标记块，重复执行不会添加重复规则。若有优先级更高的 `AGENTS.override.md`，脚本只提醒，不改动。若脚本拒绝目标路径中的符号链接，请改用真实目录。

### Antigravity CLI

在仓库的父目录执行：

```sh
agy plugin install ./antigravity-codex-bridge
```

`agy plugin install` 会直接写入安装文件，也接受 GitHub 仓库 URL。它不会合并可选的 Codex 规则。可先用 `agy plugin validate ./antigravity-codex-bridge` 检查插件目录结构。详见 [Antigravity 插件安装说明](https://antigravity.google/docs/plugins/?tab=cli)。

### 手动复制安装

1. 创建 `~/.gemini/config/plugins/codex-bridge`，将 `plugin.json`、`mcp_config.json` 及 `assets/`、`lib/`、`mcp/`、`rules/`、`sidecars/`、`skills/` 放入。`plugin.json` 必须位于目标目录根部，不要再套一层仓库名目录。
2. 打开或重启 Antigravity 桌面版，在 **Customizations → Installed** 中启用 **Codex Bridge**。如 `codex-bridge/codex_worker` 尚未启动，在 Sidecar / Automations 设置中启用。
3. 新建会话，从侧栏打开 **Codex Bridge**，确认执行器在线且已找到 `codex`。脚本或 `agy` 安装完成后也按此启用和验证。

</details>

---

## ✨ 为什么用 Codex Bridge

| 核心能力 | 实际体验 |
| --- | --- |
| **零 npm 依赖** | 纯 Node.js 内置模块 + Antigravity 自带 Sidecar SDK。无需 `npm install` 和构建，下载即装，Windows / macOS / Linux 三平台通用。 |
| **零轮询自动唤醒** | Antigravity 派完任务即结束本轮，不空等、不烧 Token；Codex 跑完后由后台 Sidecar 自动通过 `agentapi send-message` 唤起原会话并汇报结果。 |
| **实时监控面板** | 支持侧边栏常驻 Sidecar 面板与对话内 `open_codex_bridge` 面板双入口，实时查看排队/运行状态、日志、取消任务或手动唤醒。 |
| **双模型协同规则** | 内置[Antigravity 主控规则](rules/AGENTS.md)（随插件开关生效）与可选[Codex 侧规则](codex/AGENTS.md)：Antigravity 专注方案与验收，Codex 动手前核对事实、跑测并输出精简中文回执。 |
| **可选免 TUN / 分流工具** | 附带独立的[免 TUN 代理启动脚本与 Clash Verge 分流脚本](extras/proxy/README.md)，让 OpenAI/Codex 与 Google/Gemini/Antigravity 各走各的节点，同时保持本地回环直连。 |

---

## 🔄 协同流程

<p align="center">
  <img src="docs/workflow_zh.svg" alt="Codex Bridge 双模型异步协同流程" width="100%" />
</p>

Antigravity 主导方案取舍、任务派发与最终验收；Codex 专职实施、跑测并据实回执，需要代码审查时显式使用 `sandbox: "read-only"`。任务入队后 Antigravity 直接结束本轮，等待 Sidecar 完成时发回结果。

---

## 📜 双模型规则与任务分工

Codex Bridge 不只是一个调用工具，更内置了一套**针对两个模型各自“性格”量身定制的 Markdown 规则文件**，做到扬长避短：

- **[`rules/AGENTS.md`](rules/AGENTS.md) — Antigravity 主控规则** *（随插件启用自动生效，不覆盖用户原有全局 `GEMINI.md`）*：
  - 确立 Antigravity 为**主控、方案架构师与验收官**，划清「**先问清单**」红线（删数据、改生产配置、花钱、对外发消息/公开推送、动密钥权限、改全局配置必须先获批准，常规开发一路推到底）。
  - 写入**防粗心铁律**：禁止凭记忆下结论、动手前全仓检索同类一次改全、交付前按用户路径亲测、踩过的坑优先固化为类型检查或守卫测试而非堆砌文字规则。
  - 明确主动派活边界与异步纪律：命中正式编码任务直接通过 `codex_dispatch` 派发，不轮询空等，交回后亲自查 diff 与跑测验收。
- **[`codex/AGENTS.md`](codex/AGENTS.md) — Codex 专职编码规则** *（可选安装；运行 `-WithCodexRules` / `--with-codex-rules` 时自动备份并幂等合并到 `~/.codex/AGENTS.md`）*：
  - 专治 GPT“太听话”：写入**前提核查铁律**——动手前必须对照真实代码库核实任务前提，发现事实冲突或架构隐患必须先停下指出，绝不盲目照错执行。
  - 专治“夹带私货”与“汇报像天书”：严格按契约实施、实事求是汇报每条验证命令结果，采用固定 4 段精简中文回执。
  - 规范按需只读审查：强制区分为**阻断级**（必须给具体触发路径）与**建议级**，最多审 2 轮，避免无限吹毛求疵。

### 什么任务交给 Antigravity，什么任务交给 Codex？

| 任务类型 | 负责方 | 原因与边界 |
| --- | --- | --- |
| 需求澄清、代码现状调研、架构选型、接口契约与实验设计 | **Antigravity** | 沟通最自然、大局观和方案整合能力强，由它直接和人对齐拍板。 |
| 前端页面、视觉动效、UI 交互文案、内置浏览器亲测联调 | **Antigravity** | 审美与人话文案明显更稳，且可直接调用内置浏览器边看边调。 |
| 单文件小改动（约 50 行以内）、配置微调、文档撰写、装依赖 | **Antigravity** | 顺手就能改完，避免派活写任务单的沟通成本大于任务本身。 |
| 方案敲定后的正式功能实现与多文件改动（≥ 2 文件或 ~50+ 行） | **Codex** | 工程执行最严谨，后台异步执行不阻塞主控，不烧 Antigravity 轮次。 |
| 后端模块、核心算法、数据处理、科研实验脚本与跑批 | **Codex** | 擅长严密逻辑、边界条件处理与长时间迭代运行。 |
| 自动化测试编写、多文件重构、性能优化、复杂测试驱动排错 | **Codex** | 反复“改代码 → 跑测试 → 定位修复”直到全绿的能力最稳。 |
| 高风险大改合并前的只读代码审查 *（按需，`sandbox: "read-only"`）* | **Codex** | 抓安全漏洞与并发隐患极准；分层拦截、最多 2 轮。 |
| 核查 `git diff`、跑关键测试、最终交付验收与人话汇报 | **Antigravity** | 主控把最后一道关，把执行结果翻译成简洁的人话向你汇报。 |

---

## 🛠 工具与参数

MCP 服务名为 `codex-bridge_runner`。

| 工具 | 参数 | 结果 |
| --- | --- | --- |
| `codex_dispatch` | 必填：`title`、`prompt`、`cwd`、`conversation_id`。可选：`model`、`reasoning_effort`、`sandbox`、`resume_session_id`、`wake_on_complete`。 | 立即入队，返回 `task_id` 和 Worker 在线状态。 |
| `codex_status` | `task_id`；可选 `tail_lines`（默认 40，最多 200）。 | 状态、会话 ID、推理强度、最终输出、日志尾部和唤醒结果。 |
| `codex_list` | 可选 `limit`（默认 15，最多 50）和 `status`（`queued`、`running`、`completed`、`failed`、`cancelled`）。 | 近期任务列表，不带完整输出或日志。 |
| `codex_cancel` | `task_id`。 | 请求取消排队或运行中的任务；最终状态可用 `codex_status` 查看。 |
| `open_codex_bridge` | 无。 | 打开 MCP 任务监控面板。 |

<details>
<summary><b>展开：派发参数详细说明</b></summary>

| 派发参数 | 取值与说明 |
| --- | --- |
| `title`、`prompt` | 非空任务名和自包含任务单，写明预期行为与验收命令。 |
| `cwd` | 已存在的工作区目录的绝对路径。 |
| `conversation_id` | 当前 Antigravity 会话 ID，8–128 个 ASCII 字母、数字、下划线或连字符。 |
| `model` | Codex 已配置提供方支持的模型 ID；省略用配置默认值。 |
| `reasoning_effort` | `low`、`medium`、`high`、`xhigh` 或 `ultra`；省略用配置默认值，模型本身须支持所选值。 |
| `sandbox` | `read-only`、`workspace-write`（**默认**）或 `danger-full-access`。最后一项关闭 Codex 沙箱，仅在明确授权且确有需要时指定。 |
| `resume_session_id` | 同一真实 `cwd` 下历史任务的 `codex_session_id` UUID。清除唯一匹配的桥接历史后，不能再通过本插件续接该会话。 |
| `wake_on_complete` | 布尔值，默认 `true`。设为 `false` 时只保留任务结果，不发送自动唤醒消息。 |

面板的「清理历史」只删除已结束的桥接任务和关联文件，不删除 Codex 自己的会话历史。

**从 1.1 以前的版本升级：** 请保留最初创建会话的任务；只有旧版续聊记录时，无法核验会话所属的工作区。

</details>

---

## 🌐 可选：免 TUN 与 Clash 分流工具

同时使用 Antigravity（Google/Gemini）和 Codex（OpenAI）时，常见痛点是“同一个节点无法同时支持两家模型”或“开全局 TUN 导致本地服务回环异常”。

仓库附带可选的 [`extras/proxy/`](extras/proxy/README.md) 工具包（安装脚本默认不复制、不启用）：
- **免 TUN 进程级代理启动脚本**：支持 Windows（`Antigravity-Proxy-Launch.vbs`）与 macOS/Linux（`launch-antigravity-proxy.sh`），自动放行 `localhost` / `127.0.0.1` / `::1` 直连；
- **Clash Verge / Rev 全局扩展分流脚本**（`clash-verge-ai-split.js`）：将 `OpenAI / Codex` 与 `Gemini / Antigravity` 拆成两个独立节点组，互不干扰。

---

## 🔧 配置与排查

| 环境变量 | 用途 |
| --- | --- |
| `CODEX_CLI_PATH` | 指定原生 `codex` 可执行文件的绝对路径（Windows 上须为 `.exe`），供自动发现失败时使用。 |
| `CODEX_BRIDGE_DATA_DIR` | 为 MCP Server 和 Worker 指定同一个数据目录，默认 `~/.gemini/antigravity/scratch/codex-bridge-data/`。 |
| `CODEX_BRIDGE_MAX_CONCURRENCY` | Worker 并发上限，默认 `2`。 |
| `CODEX_BRIDGE_WINDOWS_SANDBOX` | `inherit`（默认）、`unelevated` 或 `elevated`；覆写只用于 Windows 上运行在沙箱内的任务。 |

**Windows 弹 UAC 提权窗（`codex-windows-sandbox-setup.exe`）：** 若后台执行器卡在 Windows 沙箱提权弹窗，先彻底退出 Antigravity，再在 PowerShell 中设置本进程环境变量并启动应用：

```powershell
$env:CODEX_BRIDGE_WINDOWS_SANDBOX = 'unelevated'
& 'C:\path\to\Antigravity.exe'
```

新任务与续聊都会使用 Windows 非提权沙箱，无需改 `config.toml`，也不必放开到 `danger-full-access`。把变量改回 `inherit` 或移除即可恢复原配置。

**唤醒失败：** 在面板或 `codex_status` 查看 `wake_status` 和 `wake_detail`，任务输出仍然保留。Windows 下桥接器只调用原生可执行文件；能从 Antigravity 官方 `agentapi` 包装脚本解析时直连 `language_server.exe`，无法识别的 `.bat` / `.cmd` 不会执行。

---

## 🔒 安全设计

- **默认最小沙箱**：派发默认 `workspace-write`，不隐式继承本机全权限设置；拒绝可写工作区与队列目录重叠；续聊在入队和启动前均核验历史记录与真实 `cwd`。
- **加固本地存储**：任务文件名严格由合法 ID 与任务目录推导，拒绝符号链接和硬链接记录；独占任务锁避免多进程重复执行，取消使用独立标记文件防止被状态刷新覆盖。
- **鉴权面板与零 Shell 调用**：Sidecar 任务接口全部走宿主 SDK 鉴权的 `POST`（接入 `/preload.js`），MCP 面板只接受父窗口消息；Codex 与唤醒命令均不经过 shell 执行。
- **数据私有化**：任务提示词、日志与结果仅保存在本机数据目录的 `tasks/` 下，请勿提交到版本库。

---

## 🧪 开发验证

使用 Node.js 20 或 22 执行 `node --test`。CI 在 Ubuntu、macOS、Windows 上分别运行两种 Node 版本的测试，并检查 `.mjs`、shell 语法和隐私脱敏守卫。自动测试不需要登录 Antigravity，也不调用 Codex 模型。

## 👥 核心贡献者

核心贡献者：[@xuan2696](https://github.com/xuan2696)、[@YangNexus](https://github.com/YangNexus)。

## 📄 开源协议

[MIT 许可证](LICENSE)
