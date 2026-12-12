# 数据与隐私声明 / Data & Privacy

这个插件会读写本机文件，所以在安装前把边界说清楚。

## 它读什么

- 记忆根目录（默认 `~/.dsh/memory-layers`）下的 Markdown 文件。
- 当前会话的工作目录路径，只用来定位项目桶，不扫描目录内容。

## 它写什么

- 记忆根目录内的 Markdown 文件：全局 `MEMORY.md`、项目 `MEMORY.md`、日期日志。
- 每个项目目录下的 `.workspace.json`，记录原始工作区路径，方便人工核对目录归属。

写入前先写同目录临时文件再 rename，避免中途崩溃留下半截文件。

## 它不做什么

- **不发起任何网络请求。** 没有遥测、没有更新检查、没有远程同步、没有第三方 SDK。
- **不上传任何内容。** 所有数据留在本机。
- **不启动子进程**，不安装依赖，不修改记忆根目录以外的文件。
- **不读凭据。** 不访问环境变量里的密钥、SSH 配置、git 凭据或浏览器数据。

## 数据归属

记忆文件就是普通 Markdown，归你所有。可以直接编辑、删除、用 git 版本管理，或者换一个工具来读。

删除整个记忆根目录即可彻底清除，插件不会在其他位置留副本、缓存或索引。

## 路径边界

所有写入路径都由记忆根目录拼接而成，目标层是固定枚举（`global` / `project` / `daily`），不接受外部传入的任意路径。项目目录名会过滤掉路径分隔符等非法字符，不存在 `..` 越界写入的入口。

`rootDir` 可以在配置里改成任意位置，这是显式配置行为，不属于越界。

## 许可

代码以 MIT 许可发布，详见 [LICENSE](LICENSE)。

---

# Data & Privacy (English)

This plugin reads and writes local files, so here is the boundary up front.

**Reads**: Markdown files under the memory root (default `~/.dsh/memory-layers`), and the current session's working directory path, used only to pick the project bucket.

**Writes**: Markdown files under the memory root, plus a `.workspace.json` per project directory recording the original path. Writes go through a temp file and rename, so a crash cannot leave a half-written file.

**Does not**: make network requests, upload anything, spawn subprocesses, install dependencies, modify files outside the memory root, or read credentials. There is no telemetry, no update check, no third-party SDK.

**Ownership**: the memory files are plain Markdown and belong to you. Delete the memory root to erase everything; the plugin keeps no copy, cache or index elsewhere.

**Path boundary**: every write path is built from the memory root and a fixed scope enum (`global` / `project` / `daily`). Project directory names are sanitized, so there is no `..` traversal entry point. `rootDir` can be pointed anywhere by explicit configuration.

Licensed under MIT, see [LICENSE](LICENSE).
