# dsh-memory-layers

DeepSeek Harness 的双层记忆插件。全局记忆跨项目共享，项目记忆按工作区隔离，会话一开始就自动注入，不用模型自己去翻文件。

零运行时依赖，只用 Node 内置模块。

> **设计出发点 / Why this exists**：这个插件是作者把自己日常使用 agent 时总结的偏好，和 agent 自身记忆模式的特点放在一起考虑后写的。功能上刻意只做记忆一件事，不做技能、待办、界面这些周边。展开说明见下方「[设计出发点](#设计出发点)」。

## 它做什么

| 层 | 位置 | 内容 | 写入方式 |
|---|---|---|---|
| 全局 | `<root>/MEMORY.md` | 用户偏好、机器环境、跨项目约定 | `memory_write scope=global` |
| 项目 | `<root>/projects/<key>/MEMORY.md` | 架构决策、踩坑结论、项目规矩 | `memory_write scope=project` |
| 日志 | `<root>/projects/<key>/YYYY-MM-DD.md` | 当天做了什么、验证结果 | `memory_write scope=daily` |

`<root>` 默认 `~/.dsh/memory-layers`（跟随 `DSH_HOME`）。

三层内容在会话开始时由 `systemPrompt.context` 拼成一段快照注入。DSH 只在渲染文本变化时重新追加，所以稳定前缀的 prompt 缓存不会被打断。

## 设计出发点

这个插件的形状来自两个观察，一个是使用 agent 的个人偏好，一个是 agent 自身的记忆模式。

**个人偏好：三种信息该分开。**

跨项目的东西（机器环境、通用约定、个人习惯）和单个项目的东西（这个项目的架构决策、踩过的坑）混在一起会互相污染。前者应该全局可见，后者应该跟着工作区走，换项目就看不见。当天的流水是第三种东西，它只对最近几天有用，过期就该沉底，不该占长期记忆的位置。

**agent 的记忆模式：上下文是有限资源。**

每次会话都全量注入全部历史，既贵又稀释注意力。所以按层限长、超长时截断并提示模型去调 `memory_read` 读全文，比一次性灌进去更符合实际使用。另外 DSH 的 `systemPrompt.context` 只在渲染文本变化时重新追加，稳定前缀可以保持缓存，这一点直接决定了注入内容不该带时间戳之类每轮都变的东西。

三层结构、每层的字符上限、日志只追加不覆盖、工作区用路径 hash 区分，都是这两点的直接结果。

功能边界也是同一种取舍：只做记忆，不做技能管理、待办、WebUI。需要这些的人应该用更完整的方案，这个插件是给「只想要文件级记忆、能自己 cat 和 git diff」的场景准备的。

## 安装

### 方式一：桌面端插件页（desktop profile 只能这样装）

DSH 桌面应用 → 插件 → 添加插件 → 安装第三方插件，粘贴仓库地址：

```
https://github.com/huerz/dsh-memory-layers
```

私有仓库需要本机已有 GitHub 凭据（Git Credential Manager 里存过即可）。装不上时改用下面的本地目录方式。

### 方式二：本地目录（最稳，绕开认证）

同一条「安装第三方插件」入口，选择本地目录，填：

```
D:\Projects\dsh-memory-layers
```

### 方式三：命令行（仅限 web / tui 等 CLI 管理的 profile）

`desktop` profile 由 Electron 独占，CLI 会拒绝操作，必须用方式一或二。其它 profile：

```bash
git clone https://github.com/huerz/dsh-memory-layers
cd dsh-memory-layers
node scripts/install.mjs --profile web
```

脚本会执行 `dsh plugin --profile web add file:<本仓库>`，再把 `dsh-memory-layers` 登记进该 profile 的 `dsh.profile.bundles`。卸载：

```bash
node scripts/install.mjs --profile web --remove
```

安装完成后完全退出 DSH 再重开，新开一个会话让模型调用 `memory_read` 确认工具已注册。

## 工具

### `memory_read`

| 参数 | 说明 |
|---|---|
| `scope` | `all`（默认）/ `global` / `project` / `daily` |
| `days` | 读最近几天日志，默认 3 |

### `memory_write`

| 参数 | 说明 |
|---|---|
| `scope` | `global` / `project` / `daily`，必填 |
| `content` | 正文，必填 |
| `mode` | `append`（默认）/ `replace` |

日志层会自动给每行加 `- HH:MM` 时间戳。追加时若正文已完整存在于文件中，会跳过（`dedupeAppend` 控制）。

### `memory_search`

| 参数 | 说明 |
|---|---|
| `query` | 关键词，大小写不敏感，必填 |
| `scope` | `all`（默认）/ `global` / `project` / `daily` |
| `limit` | 最多返回条数，默认 20 |

返回带文件名和行号的命中列表。

## 工作区识别

项目桶的目录名是 `<工作区目录名>-<绝对路径 sha1 前 8 位>`，例如 `workbuddy-test-f58042a8`。

为什么不用纯目录名：`D:\a\app` 和 `D:\b\app` 会撞进同一个桶。加 hash 后互不可见，同一路径的 `D:\` 与 `d:/` 写法归一化后仍指向同一桶（Windows 路径整体小写归一）。

**副作用**：同一个项目在两处 clone，会被当成两个工作区，项目记忆不共享。需要共享时把项目放在固定路径。

每个项目目录里有 `.workspace.json` 记录原始路径，方便人工核对。

## 配置

写进 profile 的 `cordis.patch.yml`，覆盖插件条目的 `config`：

```yaml
- id: dsh-memory-layers
  config:
    dailyDays: 3
    maxGlobalChars: 6000
```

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

超过上限的内容会保留开头并注明剩余字数，引导模型调 `memory_read` 取全文。

## 兼容性

| DSH 版本 | 状态 |
|---|---|
| 0.2.x（含 rc） | 支持 |
| 0.3.x（含 rc） | 支持 |
| 0.4.x | 未验证，`engines.dsh` 会拦住 |

`engines.dsh` 写的是显式预发布分支 `>=0.2.0-0 <0.3.0 || >=0.3.0-0 <0.4.0`，不是简单的 `>=0.2.0`。

原因是 node-semver 的规则：一个范围只有在某个比较符与该版本的 `major.minor.patch` 元组完全一致、且自身带预发布标签时，才放行预发布版本。`>=0.2.0` 没有任何预发布比较符，于是 `0.3.0-rc.1` 这类版本被静默排除，DSH 0.3 的插件兼容性校验会直接判定不兼容。

另一个兼容点是注入方式：`systemPrompt.context` 默认会把文本当模板做 `{{变量}}` 插值，未注册的变量直接抛错。记忆正文是用户手写的 Markdown，所以插件注册时显式声明 `interpolate: false`，按字面量注入。

## 和 memory-evolve 的关系

可以共存。两者工具名不同（本插件是 `memory_*`，memory-evolve 是 `memory`），记忆目录也不同。如果同时启用，建议只让其中一个注入 system prompt，避免重复占 token：

```yaml
- id: dsh-memory-layers
  config:
    inject: false
```

此时仍可用三个工具手动读写。

## 开发

```bash
node tests/smoke.mjs
```

冒烟测试用假 ctx 验证存储、注入渲染、工具契约和配置校验，不需要 DSH 运行时。

## 许可与数据

代码以 MIT 许可发布，详见 [LICENSE](LICENSE)。

插件不联网、不上传、不收集任何数据，所有记忆都是你本机的 Markdown 文件。读取范围、写入范围与路径边界写在 [PRIVACY.md](PRIVACY.md) 里。
