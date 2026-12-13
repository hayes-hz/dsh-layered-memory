/**
 * dsh-layered-memory — DeepSeek Harness 双层记忆插件。
 *
 * 设计目标：像成熟宿主那样把「全局记忆 + 项目记忆」做成默认能力，
 * 而不是让模型每轮自己去翻文件。
 *
 *   全局层  <root>/MEMORY.md                跨项目长期事实（用户偏好、环境约定）
 *   项目层  <root>/projects/<key>/MEMORY.md 本项目的架构决策、踩坑结论
 *   日志层  <root>/projects/<key>/YYYY-MM-DD.md  只追加的流水
 *
 * 两条注入路径：
 *   1. systemPrompt.context —— 会话开始时把三层内容拼成一段上下文，
 *      DSH 只在渲染结果变化时重新追加，因此稳定前缀的缓存不会被打断。
 *   2. memory_* 三个工具 —— 读、写、搜，由模型按需调用。
 *
 * 零运行时依赖，只用 node: 内置模块。
 *
 * @module dsh-layered-memory
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { MemoryStore, normalizePath, timeStamp, todayStamp } from './store.js'

export const name = 'dsh-layered-memory'

/** 声明依赖的宿主服务；未声明的服务在 cordis 4 上直接读会抛错。 */
export const inject = ['tools', 'systemPrompt']

export const DEFAULTS = {
  /** 记忆根目录。null → <DSH_HOME>/memory-layers */
  rootDir: null,
  /** 是否把记忆注入 system prompt。 */
  inject: true,
  /** 注入顺序，数字越大越靠近对话尾部。 */
  injectOrder: 20,
  /** 全局记忆注入上限（字符）。 */
  maxGlobalChars: 4000,
  /** 项目记忆注入上限（字符）。 */
  maxProjectChars: 3000,
  /** 单日日志注入上限（字符）。 */
  maxDailyChars: 1200,
  /** 注入最近几天的日志。 */
  dailyDays: 2,
  /** 工具名前缀，空则直接叫 memory_read / memory_write / memory_search。 */
  toolPrefix: '',
  /** 追加时对完全相同的内容去重。 */
  dedupeAppend: true,
  /** 注入块里附带的行为准则；置空则只注入数据。 */
  guidance: true,
}

const BOOLEAN_KEYS = ['inject', 'dedupeAppend', 'guidance']
const POSITIVE_INT_KEYS = ['injectOrder', 'maxGlobalChars', 'maxProjectChars', 'maxDailyChars', 'dailyDays']

/** 归一化配置：宽松接受未知键（便于前后版本共存），但校验已知键的类型。 */
export function resolveConfig(raw) {
  if (raw === null || raw === undefined) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-layered-memory: config 必须是对象')
  }
  const config = { ...DEFAULTS }
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || !(key in DEFAULTS)) continue
    config[key] = value
  }
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  config.rootDir = resolve(config.rootDir ?? join(home, 'memory-layers'))
  for (const key of BOOLEAN_KEYS) {
    if (typeof config[key] !== 'boolean') throw new Error(`dsh-layered-memory: ${key} 必须是布尔值`)
  }
  for (const key of POSITIVE_INT_KEYS) {
    const value = config[key]
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`dsh-layered-memory: ${key} 必须是正整数`)
    }
  }
  if (typeof config.toolPrefix !== 'string') {
    throw new Error('dsh-layered-memory: toolPrefix 必须是字符串')
  }
  return config
}

/** 截断时保留开头，并在尾部标明还剩多少字，引导模型去读全文。 */
function clamp(text, limit) {
  const body = String(text ?? '').trim()
  if (body.length <= limit) return body
  const rest = body.length - limit
  return `${body.slice(0, limit)}\n…（已截断 ${rest} 字，需要全文请调用 memory_read）`
}

/**
 * 解析当前会话的工作目录。
 * 优先宿主 workingDirectory 服务（子代理 / 钉住的工作区会与 header 不同），
 * 再退到 session.header.cwd，最后退到进程 cwd。
 */
export function createCwdResolver(ctx) {
  let service
  try {
    service = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  } catch {
    service = undefined
  }
  return function resolveCwd(agent) {
    if (service && typeof service.get === 'function' && agent?.session) {
      try {
        const dir = service.get(agent.session)
        if (typeof dir === 'string' && dir.trim() !== '') return normalizePath(dir)
      } catch {
        /* 服务不可用则回退 */
      }
    }
    const fromHeader = agent?.session?.header?.cwd
    if (typeof fromHeader === 'string' && fromHeader.trim() !== '') return normalizePath(fromHeader)
    return normalizePath(process.cwd())
  }
}

/** 拼装注入到 system prompt 的记忆快照。 */
export function renderSnapshot(store, config, cwd) {
  const globalText = store.read(store.globalFile)
  const projectText = store.read(store.projectFile(cwd))
  const dailies = store.recentDailies(cwd, config.dailyDays)
  const parts = []

  parts.push('# 记忆（dsh-layered-memory）')
  parts.push(`工作区：${cwd}`)
  parts.push(`记忆目录：${store.projectDir(cwd)}`)

  parts.push(
    globalText.trim()
      ? `## 全局记忆（跨项目）\n${clamp(globalText, config.maxGlobalChars)}`
      : '## 全局记忆（跨项目）\n（空）',
  )

  parts.push(
    projectText.trim()
      ? `## 项目记忆\n${clamp(projectText, config.maxProjectChars)}`
      : '## 项目记忆\n（空）',
  )

  const useful = dailies.filter((d) => d.text.trim() !== '')
  if (useful.length > 0) {
    const blocks = useful.map((d) => `### ${d.date}\n${clamp(d.text, config.maxDailyChars)}`)
    parts.push(`## 最近日志\n${blocks.join('\n\n')}`)
  }

  if (config.guidance) {
    parts.push(
      [
        '## 记忆使用规则',
        '- 以上内容已自动加载，无需再读一遍。',
        '- 用户明确要求记住、或出现跨会话有价值的偏好/环境坑/决策结论时，调用 memory_write 写入：',
        '  - scope=global：跨项目的长期事实（用户偏好、机器环境、通用约定）',
        '  - scope=project：本项目的架构决策、踩坑结论、必须遵守的规矩',
        '  - scope=daily：本轮做了什么、验证结果（只追加，带时间戳）',
        '- 不要写入临时信息（一次性的搜索路径、临时调试输出）。',
        '- 写入前先判断是否已有同义条目，有则用 mode=replace 整理，避免堆积重复。',
      ].join('\n'),
    )
  }

  return parts.join('\n\n')
}

/**
 * 三个工具共用的输出契约。
 *
 * DSH 的 tools.register 会校验 output.render 必须是函数（缺了直接抛
 * `must declare output { schema, render, presentationMeta? }`），
 * render 返回 content block 数组。返回值统一成 {ok, message, text} 三个
 * 字段，schema 用 additionalProperties:false 锁死，任何分支都不会漏字段。
 */
const OUTPUT_CONTRACT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      message: { type: 'string' },
      text: { type: 'string' },
    },
    required: ['ok', 'message', 'text'],
  },
  render: (_args, value) => [{ type: 'text', text: value?.text || value?.message || '' }],
}

/** 组装工具定义。 */
function buildTools(store, config, resolveCwd) {
  const prefix = config.toolPrefix ? `${config.toolPrefix}_` : ''

  const readTool = {
    name: `${prefix}memory_read`,
    description:
      '读取分层记忆。scope=global 读跨项目记忆，project 读本项目长期记忆，daily 读本项目日志，all 一次读全部并附体量统计。会话开始时记忆已自动注入，只有需要全文或核对细节时才调用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'global', 'project', 'daily'],
          description: '读取范围，默认 all。',
        },
        days: {
          type: 'integer',
          description: 'scope=daily/all 时读取最近几天日志，默认 3。',
        },
      },
    },
    output: OUTPUT_CONTRACT,
    async execute(args, exec) {
      const scope = args?.scope ?? 'all'
      const days = Number.isInteger(args?.days) && args.days > 0 ? args.days : 3
      const cwd = resolveCwd(exec?.agent)
      const stats = store.stats(cwd)
      const out = []

      if (scope === 'all' || scope === 'global') {
        out.push(`## 全局记忆 ${store.globalFile}`)
        out.push(store.read(store.globalFile).trim() || '（空）')
      }
      if (scope === 'all' || scope === 'project') {
        out.push(`## 项目记忆 ${store.projectFile(cwd)}`)
        out.push(store.read(store.projectFile(cwd)).trim() || '（空）')
      }
      if (scope === 'all' || scope === 'daily') {
        const dailies = store.recentDailies(cwd, days)
        out.push(`## 最近 ${days} 天日志`)
        if (dailies.length === 0) out.push('（暂无日志）')
        for (const item of dailies) {
          out.push(`### ${item.date}`)
          out.push(item.text.trim() || '（空）')
        }
      }
      return {
        ok: true,
        message: `读取 ${scope}：全局 ${stats.globalChars} 字 / 项目 ${stats.projectChars} 字 / 日志 ${stats.dailyCount} 天`,
        text: out.join('\n\n'),
      }
    },
  }

  const writeTool = {
    name: `${prefix}memory_write`,
    description:
      '写入分层记忆。scope=global 写跨项目长期事实，project 写本项目决策与结论，daily 追加带时间戳的当日流水。默认 mode=append 追加；mode=replace 整体覆盖（用于整理压缩已有记忆）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['global', 'project', 'daily'],
          description: '写入目标层。',
        },
        content: {
          type: 'string',
          description: '要写入的正文。建议一条一个要点，用 Markdown 列表。',
        },
        mode: {
          type: 'string',
          enum: ['append', 'replace'],
          description: 'append 追加（默认）；replace 覆盖整份文件。',
        },
      },
      required: ['scope', 'content'],
    },
    output: OUTPUT_CONTRACT,
    async execute(args, exec) {
      const scope = args?.scope
      const content = String(args?.content ?? '')
      const mode = args?.mode === 'replace' ? 'replace' : 'append'
      if (!['global', 'project', 'daily'].includes(scope)) {
        return { ok: false, message: 'scope 必须是 global / project / daily', text: '' }
      }
      if (content.trim() === '') {
        return { ok: false, message: 'content 不能为空', text: '' }
      }
      const cwd = resolveCwd(exec?.agent)
      store.ensureProject(cwd)

      const file =
        scope === 'global'
          ? store.globalFile
          : scope === 'project'
            ? store.projectFile(cwd)
            : store.dailyFile(cwd, todayStamp())

      // 日志层每行带时间戳，便于回溯当天节奏；长期层保持纯列表。
      const body =
        scope === 'daily'
          ? content
              .split('\n')
              .map((line) => (line.trim() === '' ? '' : `- ${timeStamp()} ${line.trim()}`))
              .join('\n')
          : content

      const result =
        mode === 'replace'
          ? store.replace(file, body)
          : store.append(file, body, { dedupe: config.dedupeAppend })

      if (result.deduped) {
        return { ok: true, message: '内容已存在，跳过重复写入。', text: '' }
      }
      return { ok: true, message: `已写入 ${scope}（${result.chars} 字）：${file}`, text: '' }
    },
  }

  const searchTool = {
    name: `${prefix}memory_search`,
    description:
      '在所有记忆文件中按关键词检索，返回命中的文件、行号与原文片段。用于「之前是不是记过这件事」这类回溯。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '关键词，大小写不敏感。' },
        scope: {
          type: 'string',
          enum: ['all', 'global', 'project', 'daily'],
          description: '检索范围，默认 all。',
        },
        limit: { type: 'integer', description: '最多返回多少条，默认 20。' },
      },
      required: ['query'],
    },
    output: OUTPUT_CONTRACT,
    async execute(args, exec) {
      const query = String(args?.query ?? '').trim()
      if (!query) return { ok: false, message: 'query 不能为空', text: '' }
      const cwd = resolveCwd(exec?.agent)
      const limit = Number.isInteger(args?.limit) && args.limit > 0 ? Math.min(args.limit, 100) : 20
      const hits = store.search(query, { cwd, scope: args?.scope ?? 'all', limit })
      if (hits.length === 0) {
        return { ok: true, message: `没有命中「${query}」`, text: '' }
      }
      const lines = hits.map((h) => {
        const where = h.scope === 'global' ? 'global/MEMORY.md' : `${h.scope}/${h.file}`
        return `- [${where}:${h.line}] ${h.text}`
      })
      return { ok: true, message: `命中 ${hits.length} 条`, text: lines.join('\n') }
    },
  }

  return [readTool, writeTool, searchTool]
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  const store = new MemoryStore(config.rootDir)
  const resolveCwd = createCwdResolver(ctx)

  // 记忆根目录只建一次；失败不影响工具注册（写的时候还会再建）。
  try {
    if (!existsSync(config.rootDir)) mkdirSync(config.rootDir, { recursive: true })
  } catch (error) {
    console.warn(`[memory-layers] 无法创建记忆目录 ${config.rootDir}: ${error?.message ?? error}`)
  }

  const register = (fn, label) => {
    if (typeof ctx.effect === 'function') return ctx.effect(fn, label)
    return fn()
  }

  for (const tool of buildTools(store, config, resolveCwd)) {
    register(() => ctx.tools.register(tool), `dsh-layered-memory: ${tool.name}`)
  }

  if (config.inject) {
    register(
      () =>
        ctx.systemPrompt.context({
          name: 'memory-layers:snapshot',
          order: config.injectOrder,
          // 记忆正文是用户手写的 Markdown，必须按字面量注入。
          // 默认会走 DSH 的 prompt 变量插值，正文里出现 {{...}} 时
          // 未注册的变量会抛 unknown prompt variable，整个会话渲染失败。
          interpolate: false,
          text: (context) => {
            const cwd = resolveCwd(context?.agent)
            try {
              const text = renderSnapshot(store, config, cwd)
              return typeof text === 'string' ? text : ''
            } catch (error) {
              console.warn(`[memory-layers] 渲染记忆快照失败: ${error?.message ?? error}`)
              return ''
            }
          },
        }),
      'dsh-layered-memory: snapshot',
    )
  }

  console.log(`[memory-layers] 已加载，记忆目录 ${config.rootDir}`)
}

export { MemoryStore, normalizePath, todayStamp, timeStamp }
