# dsh-layered-memory

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)
[![Release](https://img.shields.io/github/v/release/hayes-hz/dsh-layered-memory)](https://github.com/hayes-hz/dsh-layered-memory/releases)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4d6bfe.svg)](https://github.com/hayes-hz/dsh-layered-memory)

**DeepSeek Harness 的双层记忆插件：全局 `MEMORY.md` 跨项目共享，项目 `MEMORY.md` 按工作区隔离，日志只追加，会话开始自动注入。零运行时依赖，只用 Node 内置模块。**

**Layered long-term memory for DeepSeek Harness: a global `MEMORY.md`, a per-workspace `MEMORY.md`, and append-only daily logs, injected at session start. Zero runtime dependencies, Node built-ins only.**

## Quick start / 快速开始

DSH 桌面应用 → 插件 → 添加第三方插件 → 安装第三方插件，粘贴仓库地址即可，无需凭据：

```text
https://github.com/hayes-hz/dsh-layered-memory
```

装完完全退出 DSH 再重开，新开会话让模型调用 `memory_read` 即验证完成。命令行 profile（`web` / `tui`）：

```bash
git clone https://github.com/hayes-hz/dsh-layered-memory
cd dsh-layered-memory && node scripts/install.mjs --profile web
```

```mermaid
flowchart TD
    A["会话启动 systemPrompt.context"] --> B["全局 MEMORY.md：跨项目偏好与环境"]
    A --> C["项目 MEMORY.md：当前工作区决策与踩坑"]
    A --> D["日期日志 YYYY-MM-DD.md：只追加"]
    B --> E["渲染成一段快照注入；文本不变时不重复追加，保持 prompt 缓存"]
    C --> E
    D --> E
    E --> F["memory_read / memory_write / memory_search"]
```

> 没有 WebUI 也没有截图，因为记忆全部是本地 Markdown 文件，可以直接 `cat`、`git diff` 和备份。下面保留原有中英双语详细说明。


Layered long-term memory for DeepSeek Harness: a global `MEMORY.md`, a per-workspace `MEMORY.md`, and append-only daily logs, injected at session start so the model does not have to go looking for them.

DeepSeek Harness 的双层记忆插件。全局记忆跨项目共享，项目记忆按工作区隔离，会话一开始就自动注入，不用模型自己去翻文件。

Zero runtime dependencies, Node built-ins only.
零运行时依赖，只用 Node 内置模块。

> **Why this exists / 设计出发点**：the plugin was written after looking at two things together, the author's own preferences from daily agent use and how an agent actually consumes context. Scope is deliberately limited to memory, with no skills, todos or UI. See [Why this exists](#why-this-exists--设计出发点) for the reasoning. / 这个插件是作者把自己日常使用 agent 时总结的偏好，和 agent 自身记忆模式的特点放在一起考虑后写的。功能上刻意只做记忆一件事，不做技能、待办、界面这些周边。展开说明见下方「[设计出发点](#why-this-exists--设计出发点)」。

## What it does / 它做什么

| Layer | Location | Content | Written by |
|---|---|---|---|
| Global | `<root>/MEMORY.md` | User preferences, machine environment, cross-project conventions | `memory_write scope=global` |
| Project | `<root>/projects/<key>/MEMORY.md` | Architecture decisions, pitfalls, project rules | `memory_write scope=project` |
| Daily | `<root>/projects/<key>/YYYY-MM-DD.md` | What was done today, verification results | `memory_write scope=daily` |

| 层 | 位置 | 内容 | 写入方式 |
|---|---|---|---|
| 全局 | `<root>/MEMORY.md` | 用户偏好、机器环境、跨项目约定 | `memory_write scope=global` |
| 项目 | `<root>/projects/<key>/MEMORY.md` | 架构决策、踩坑结论、项目规矩 | `memory_write scope=project` |
| 日志 | `<root>/projects/<key>/YYYY-MM-DD.md` | 当天做了什么、验证结果 | `memory_write scope=daily` |

`<root>` defaults to `~/.dsh/memory-layers` and follows `DSH_HOME`.
`<root>` 默认 `~/.dsh/memory-layers`（跟随 `DSH_HOME`）。

At session start the three layers are rendered into one snapshot through `systemPrompt.context`. DSH re-appends only when the rendered text changes, so the stable prefix stays cacheable.
三层内容在会话开始时由 `systemPrompt.context` 拼成一段快照注入。DSH 只在渲染文本变化时重新追加，所以稳定前缀的 prompt 缓存不会被打断。

## Why this exists / 设计出发点

The shape of this plugin comes from two observations: one about personal preferences when working with agents, one about how an agent holds memory.

这个插件的形状来自两个观察，一个是使用 agent 的个人偏好，一个是 agent 自身的记忆模式。

**Personal preference: three kinds of information belong apart.**
**个人偏好：三种信息该分开。**

Cross-project material (machine environment, general conventions, personal habits) and single-project material (this project's architecture decisions, the pitfalls already hit) contaminate each other when mixed. The first should be visible everywhere, the second should follow the workspace and disappear when you switch projects. The day's activity is a third kind: useful for a few days, then it should sink instead of occupying long-term space.

跨项目的东西（机器环境、通用约定、个人习惯）和单个项目的东西（这个项目的架构决策、踩过的坑）混在一起会互相污染。前者应该全局可见，后者应该跟着工作区走，换项目就看不见。当天的流水是第三种东西，它只对最近几天有用，过期就该沉底，不该占长期记忆的位置。

**Agent memory: context is a limited resource.**
**agent 的记忆模式：上下文是有限资源。**

Injecting the whole history every session is expensive and dilutes attention. Bounding each layer, truncating with a pointer to `memory_read` for the full text, fits real use better than one large dump. Separately, `systemPrompt.context` re-appends only when the rendered text changes, which keeps the stable prefix cached, and that directly rules out per-turn timestamps in the injected block.

每次会话都全量注入全部历史，既贵又稀释注意力。所以按层限长、超长时截断并提示模型去调 `memory_read` 读全文，比一次性灌进去更符合实际使用。另外 DSH 的 `systemPrompt.context` 只在渲染文本变化时重新追加，稳定前缀可以保持缓存，这一点直接决定了注入内容不该带时间戳之类每轮都变的东西。

The three-layer structure, the per-layer character caps, the append-only log and the path-hash workspace identity all follow from these two points.

三层结构、每层的字符上限、日志只追加不覆盖、工作区用路径 hash 区分，都是这两点的直接结果。

The functional boundary is the same trade-off: memory only, no skill management, no todos, no WebUI. If you need those, use a fuller solution. This one is for the case where you want file-level memory you can `cat` and `git diff`.

功能边界也是同一种取舍：只做记忆，不做技能管理、待办、WebUI。需要这些的人应该用更完整的方案，这个插件是给「只想要文件级记忆、能自己 cat 和 git diff」的场景准备的。

## Installation / 安装

### Option 1: desktop plugin page (the only way for the `desktop` profile) / 方式一：桌面端插件页

DSH desktop app → Plugins → Add plugin → Install third-party plugin, then paste the repository address:
DSH 桌面应用 → 插件 → 添加插件 → 安装第三方插件，粘贴仓库地址：

```
https://github.com/hayes-hz/dsh-layered-memory
```

The repository is public, so no credentials are needed. If the install fails anyway, use the local-directory option below.
仓库是公开的，不需要凭据。如果仍然装不上，改用下面的本地目录方式。

### Option 2: local directory (most reliable, skips network auth) / 方式二：本地目录

Same "Install third-party plugin" entry, choose the local directory and point it at your clone:
同一条「安装第三方插件」入口，选择本地目录，指向你克隆下来的目录：

```
<path to your clone>
```

For example, the author's own working copy sits at `D:\Projects\dsh-layered-memory`.
例如作者本机的工作副本放在 `D:\Projects\dsh-layered-memory`。

### Option 3: command line (only for CLI-managed profiles such as `web` / `tui`) / 方式三：命令行

The `desktop` profile is owned by the Electron app and the CLI refuses to touch it, so use option 1 or 2 there. For other profiles:
`desktop` profile 由 Electron 独占，CLI 会拒绝操作，必须用方式一或二。其它 profile：

```bash
git clone https://github.com/hayes-hz/dsh-layered-memory
cd dsh-layered-memory
node scripts/install.mjs --profile web
```

The script runs `dsh plugin --profile web add file:<this repo>`, then registers `dsh-layered-memory` in that profile's `dsh.profile.bundles`. To remove:
脚本会执行 `dsh plugin --profile web add file:<本仓库>`，再把 `dsh-layered-memory` 登记进该 profile 的 `dsh.profile.bundles`。卸载：

```bash
node scripts/install.mjs --profile web --remove
```

After installing, quit DSH completely and reopen it. Start a new session and ask the model to call `memory_read` to confirm the tools are registered.
安装完成后完全退出 DSH 再重开，新开一个会话让模型调用 `memory_read` 确认工具已注册。

## Tools / 工具

### `memory_read`

| Parameter | Description |
|---|---|
| `scope` | `all` (default) / `global` / `project` / `daily` |
| `days` | How many recent log days to read, default 3 |

| 参数 | 说明 |
|---|---|
| `scope` | `all`（默认）/ `global` / `project` / `daily` |
| `days` | 读最近几天日志，默认 3 |

### `memory_write`

| Parameter | Description |
|---|---|
| `scope` | `global` / `project` / `daily`, required |
| `content` | Body text, required |
| `mode` | `append` (default) / `replace` |

| 参数 | 说明 |
|---|---|
| `scope` | `global` / `project` / `daily`，必填 |
| `content` | 正文，必填 |
| `mode` | `append`（默认）/ `replace` |

The daily layer prefixes every line with `- HH:MM`. Appending skips content that already exists verbatim in the file, controlled by `dedupeAppend`.
日志层会自动给每行加 `- HH:MM` 时间戳。追加时若正文已完整存在于文件中，会跳过（`dedupeAppend` 控制）。

### `memory_search`

| Parameter | Description |
|---|---|
| `query` | Keyword, case-insensitive, required |
| `scope` | `all` (default) / `global` / `project` / `daily` |
| `limit` | Maximum hits, default 20 |

| 参数 | 说明 |
|---|---|
| `query` | 关键词，大小写不敏感，必填 |
| `scope` | `all`（默认）/ `global` / `project` / `daily` |
| `limit` | 最多返回条数，默认 20 |

Returns hits with file name and line number.
返回带文件名和行号的命中列表。

## Workspace identity / 工作区识别

The project bucket is named `<workspace dir name>-<first 8 hex of the absolute path sha1>`, for example `workbuddy-test-f58042a8`.

项目桶的目录名是 `<工作区目录名>-<绝对路径 sha1 前 8 位>`，例如 `workbuddy-test-f58042a8`。

Why not the bare directory name: `D:\a\app` and `D:\b\app` would land in the same bucket. With the hash they stay separate, while `D:\` and `d:/` spellings of the same path normalize to one bucket, since Windows paths are lowercased as a whole.

为什么不用纯目录名：`D:\a\app` 和 `D:\b\app` 会撞进同一个桶。加 hash 后互不可见，同一路径的 `D:\` 与 `d:/` 写法归一化后仍指向同一桶（Windows 路径整体小写归一）。

**Side effect**: cloning the same project in two places yields two workspaces that do not share project memory. Keep the project at a fixed path when you need sharing.

**副作用**：同一个项目在两处 clone，会被当成两个工作区，项目记忆不共享。需要共享时把项目放在固定路径。

Each project directory holds a `.workspace.json` recording the original path, so you can tell buckets apart by hand.

每个项目目录里有 `.workspace.json` 记录原始路径，方便人工核对。

## Configuration / 配置

Write it into the profile's `cordis.patch.yml`, overriding the plugin entry's `config`:
写进 profile 的 `cordis.patch.yml`，覆盖插件条目的 `config`：

```yaml
- id: dsh-layered-memory
  config:
    dailyDays: 3
    maxGlobalChars: 6000
```

| Key | Default | Description |
|---|---|---|
| `rootDir` | `null` | Memory root, null means `<DSH_HOME>/memory-layers` |
| `inject` | `true` | Inject into the system prompt |
| `injectOrder` | `20` | Injection order, larger sits closer to the conversation tail |
| `maxGlobalChars` | `4000` | Character cap for the global layer |
| `maxProjectChars` | `3000` | Character cap for the project layer |
| `maxDailyChars` | `1200` | Character cap per log day |
| `dailyDays` | `2` | How many recent log days to inject |
| `toolPrefix` | `''` | Tool name prefix, non-empty turns them into `ml_memory_read` |
| `dedupeAppend` | `true` | Skip appending content already present |
| `guidance` | `true` | Append the usage rules to the injected block |

| 键 | 默认 | 说明 |
|---|---|---|
| `rootDir` | `null` | 记忆根目录，null 用 `<DSH_HOME>/memory-layers` |
| `inject` | `true` | 是否注入 system prompt |
| `injectOrder` | `20` | 注入顺序，数字越大越靠近对话尾部 |
| `maxGlobalChars` | `4000` | 全局记忆注入上限 |
| `maxProjectChars` | `3000` | 项目记忆注入上限 |
| `maxDailyChars` | `1200` | 单日日志注入上限 |
| `dailyDays` | `2` | 注入最近几天日志 |
| `toolPrefix` | `''` | 工具名前缀，非空则变成 `ml_memory_read` |
| `dedupeAppend` | `true` | 追加时对相同内容去重 |
| `guidance` | `true` | 注入块是否附带行为准则 |

Content over the cap keeps its head and notes the remaining character count, pointing the model at `memory_read` for the full text.
超过上限的内容会保留开头并注明剩余字数，引导模型调 `memory_read` 取全文。

## Compatibility / 兼容性

| DSH version | Status |
|---|---|
| 0.2.x (including rc) | Supported |
| 0.3.x (including rc) | Supported |
| 0.4.x | Unverified, `engines.dsh` blocks it |

| DSH 版本 | 状态 |
|---|---|
| 0.2.x（含 rc） | 支持 |
| 0.3.x（含 rc） | 支持 |
| 0.4.x | 未验证，`engines.dsh` 会拦住 |

`engines.dsh` uses an explicit prerelease branch, `>=0.2.0-0 <0.3.0 || >=0.3.0-0 <0.4.0`, not a plain `>=0.2.0`.

`engines.dsh` 写的是显式预发布分支 `>=0.2.0-0 <0.3.0 || >=0.3.0-0 <0.4.0`，不是简单的 `>=0.2.0`。

The reason is node-semver: a range only admits a prerelease version when some comparator in it shares the exact `major.minor.patch` tuple and carries a prerelease tag itself. `>=0.2.0` has no such comparator, so versions like `0.3.0-rc.1` are silently excluded and the DSH 0.3 plugin compatibility check rejects the plugin.

原因是 node-semver 的规则：一个范围只有在某个比较符与该版本的 `major.minor.patch` 元组完全一致、且自身带预发布标签时，才放行预发布版本。`>=0.2.0` 没有任何预发布比较符，于是 `0.3.0-rc.1` 这类版本被静默排除，DSH 0.3 的插件兼容性校验会直接判定不兼容。

The other compatibility point is injection. `systemPrompt.context` treats text as a template and interpolates `{{variables}}` by default, throwing on unregistered names. Memory bodies are hand-written Markdown, so the plugin registers with `interpolate: false` and injects them literally.

另一个兼容点是注入方式：`systemPrompt.context` 默认会把文本当模板做 `{{变量}}` 插值，未注册的变量直接抛错。记忆正文是用户手写的 Markdown，所以插件注册时显式声明 `interpolate: false`，按字面量注入。

## Relation to memory-evolve / 和 memory-evolve 的关系

They can coexist. Tool names differ (`memory_*` here, `memory` there) and so do the memory directories. If both are enabled, let only one of them inject into the system prompt to avoid paying twice for tokens:
可以共存。两者工具名不同（本插件是 `memory_*`，memory-evolve 是 `memory`），记忆目录也不同。如果同时启用，建议只让其中一个注入 system prompt，避免重复占 token：

```yaml
- id: dsh-layered-memory
  config:
    inject: false
```

The three tools stay available for manual reads and writes.
此时仍可用三个工具手动读写。

## Development / 开发

```bash
node tests/smoke.mjs
```

The smoke test drives a fake ctx to cover storage, snapshot rendering, tool contracts and config validation. It needs no DSH runtime.
冒烟测试用假 ctx 验证存储、注入渲染、工具契约和配置校验，不需要 DSH 运行时。

## License and data / 许可与数据

Code is released under the MITNC-1.0 license, see [LICENSE](LICENSE).
代码以 MITNC-1.0 许可发布，详见 [LICENSE](LICENSE)。

The plugin makes no network requests, uploads nothing and collects nothing. All memory lives in Markdown files on your machine. Read scope, write scope and path boundaries are documented in [PRIVACY.md](PRIVACY.md).
插件不联网、不上传、不收集任何数据，所有记忆都是你本机的 Markdown 文件。读取范围、写入范围与路径边界写在 [PRIVACY.md](PRIVACY.md) 里。
