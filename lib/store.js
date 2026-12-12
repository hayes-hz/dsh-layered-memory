/**
 * 双层记忆的文件存储层。
 *
 * 目录布局（rootDir 默认 <DSH_HOME>/memory-layers）：
 *   MEMORY.md                        全局记忆，跨项目共享
 *   projects/<目录名>-<hash8>/
 *     MEMORY.md                      项目长期记忆
 *     .workspace.json                记录原始工作区路径，便于人工辨认
 *     YYYY-MM-DD.md                  项目日志，只追加
 *
 * 工作区身份用「目录名 + 绝对路径 sha1 前 8 位」：
 * 只取目录名会让 D:\a\app 和 D:\b\app 撞车，加 hash 后互不可见；
 * 同一路径在 Windows 反斜杠 / WSL 斜杠写法下归一化后仍指向同一目录。
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * 统一路径写法：斜杠、去尾斜杠、Windows 盘符路径整体小写。
 *
 * 盘符路径一律小写是必须的：Windows 文件系统大小写不敏感，
 * `D:\Proj` 和 `d:\proj` 是同一个目录，若不归一化会分裂成两个记忆桶。
 * 无盘符的 POSIX 路径保持原样，避免破坏大小写敏感的挂载点。
 */
export function normalizePath(input) {
  let s = String(input ?? '').trim()
  if (!s) return ''
  s = s.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:/.test(s)) s = s.toLowerCase()
  return s
}

/** 工作区稳定标识：<目录名>-<路径 hash8>。 */
export function workspaceKey(cwd) {
  const norm = normalizePath(cwd)
  if (!norm) return 'unknown-00000000'
  const raw = basename(norm) || 'root'
  const safe = raw.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 40) || 'ws'
  const hash = createHash('sha1').update(norm).digest('hex').slice(0, 8)
  return `${safe}-${hash}`
}

/** 本地日期 YYYY-MM-DD。 */
export function todayStamp(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 本地时间 HH:MM。 */
export function timeStamp(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function ensureDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

/** 原子写：先写临时文件再 rename，避免中途崩溃留下半截文件。 */
function atomicWrite(file, text) {
  ensureDir(dirname(file))
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, text, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 清理失败不影响主流程 */
    }
    throw error
  }
}

export class MemoryStore {
  constructor(rootDir) {
    this.rootDir = rootDir
    this.globalFile = join(rootDir, 'MEMORY.md')
    this.projectsDir = join(rootDir, 'projects')
  }

  projectDir(cwd) {
    return join(this.projectsDir, workspaceKey(cwd))
  }

  projectFile(cwd) {
    return join(this.projectDir(cwd), 'MEMORY.md')
  }

  dailyFile(cwd, date = todayStamp()) {
    return join(this.projectDir(cwd), `${date}.md`)
  }

  /** 首次触碰某工作区时落一个身份文件，方便人工核对目录归属。 */
  ensureProject(cwd) {
    const dir = this.projectDir(cwd)
    ensureDir(dir)
    const metaFile = join(dir, '.workspace.json')
    if (!existsSync(metaFile)) {
      const meta = { cwd: normalizePath(cwd), createdAt: new Date().toISOString() }
      atomicWrite(metaFile, `${JSON.stringify(meta, null, 2)}\n`)
    }
    return dir
  }

  read(file) {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return ''
    }
  }

  /** 追加。dedupe=true 时若正文已包含该段内容则跳过，防止模型重复写同一条。 */
  append(file, text, { dedupe = true } = {}) {
    const body = String(text ?? '').replace(/\r\n/g, '\n').trim()
    if (!body) return { ok: false, reason: 'empty' }
    ensureDir(dirname(file))
    const current = this.read(file)
    if (dedupe && current.includes(body)) {
      return { ok: true, deduped: true, file, chars: current.length }
    }
    const needsBreak = current.length > 0 && !current.endsWith('\n')
    const next = `${current}${needsBreak ? '\n' : ''}${body}\n`
    atomicWrite(file, next)
    return { ok: true, deduped: false, file, chars: next.length }
  }

  /** 整体覆盖。 */
  replace(file, text) {
    const body = String(text ?? '').replace(/\r\n/g, '\n')
    ensureDir(dirname(file))
    atomicWrite(file, body.endsWith('\n') || body === '' ? body : `${body}\n`)
    return { ok: true, file, chars: body.length }
  }

  /** 最近 n 天日志，按日期倒序。 */
  recentDailies(cwd, days = 2) {
    const dir = this.projectDir(cwd)
    if (!existsSync(dir)) return []
    const stamps = readdirSync(dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort()
      .reverse()
      .slice(0, Math.max(1, days))
    return stamps.map((date) => ({ date, text: this.read(join(dir, `${date}.md`)) }))
  }

  /** 某工作区全部文件清单（global 除外）。 */
  projectFiles(cwd) {
    const dir = this.projectDir(cwd)
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .sort()
      .map((name) => ({ name, file: join(dir, name), mtime: safeMtime(join(dir, name)) }))
  }

  /**
   * 关键词检索。scope: all | global | project | daily
   * 返回 [{ scope, file, date?, line, text }]，按文件与行号顺序。
   */
  search(query, { cwd, scope = 'all', limit = 20 } = {}) {
    const needle = String(query ?? '').trim().toLowerCase()
    if (!needle) return []
    const targets = []
    if (scope === 'all' || scope === 'global') {
      targets.push({ scope: 'global', file: this.globalFile, label: 'MEMORY.md' })
    }
    if (scope === 'all' || scope === 'project' || scope === 'daily') {
      for (const item of this.projectFiles(cwd)) {
        const isDaily = /^\d{4}-\d{2}-\d{2}\.md$/.test(item.name)
        if (scope === 'project' && isDaily) continue
        if (scope === 'daily' && !isDaily) continue
        targets.push({
          scope: isDaily ? 'daily' : 'project',
          file: item.file,
          label: item.name,
          date: isDaily ? item.name.slice(0, 10) : undefined,
          mtime: item.mtime,
        })
      }
      // 日志新文件优先
      targets.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))
    }
    const hits = []
    for (const target of targets) {
      const text = this.read(target.file)
      if (!text) continue
      const lines = text.split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].toLowerCase().includes(needle)) {
          hits.push({
            scope: target.scope,
            file: target.label,
            date: target.date,
            line: i + 1,
            text: lines[i].trim().slice(0, 300),
          })
          if (hits.length >= limit) return hits
        }
      }
    }
    return hits
  }

  /** 体量统计，供 status 展示。 */
  stats(cwd) {
    const globalText = this.read(this.globalFile)
    const projectText = this.read(this.projectFile(cwd))
    const dailies = this.projectFiles(cwd).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f.name))
    return {
      rootDir: this.rootDir,
      projectDir: this.projectDir(cwd),
      globalChars: globalText.length,
      projectChars: projectText.length,
      dailyCount: dailies.length,
      latestDaily: dailies.length ? dailies[dailies.length - 1].name.slice(0, 10) : null,
    }
  }
}

function safeMtime(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}
