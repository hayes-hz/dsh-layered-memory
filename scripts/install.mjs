#!/usr/bin/env node
/**
 * CLI 安装辅助：dsh plugin add 只透传 pnpm，不会维护 dsh.profile.bundles，
 * 所以这里补上「装依赖 + 登记 bundle」两步，并做幂等检查。
 *
 * 用法：
 *   node scripts/install.mjs                    # 装进 desktop profile
 *   node scripts/install.mjs --profile web
 *   node scripts/install.mjs --source <git-url|path>
 *   node scripts/install.mjs --remove
 */

import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = 'dsh-layered-memory'
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const HERE = dirname(fileURLToPath(import.meta.url))

function parseArgs(argv) {
  const out = { profile: 'web', source: null, remove: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--profile') out.profile = argv[++i]
    else if (arg === '--source') out.source = argv[++i]
    else if (arg === '--remove') out.remove = true
    else if (arg === '--help' || arg === '-h') out.help = true
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(`用法:
  node scripts/install.mjs [--profile web] [--source <git-url|path>] [--remove]

注意：desktop profile 由 DSH 桌面应用独占管理，CLI 无法操作，
请改用「插件 → 添加插件 → 安装第三方插件 → 本地目录」。`)
  process.exit(0)
}

if (args.profile === 'desktop') {
  console.error(`desktop profile 由 DSH 桌面应用独占管理，CLI 会被拒绝。`)
  console.error(`请改用桌面端：插件 → 添加插件 → 安装第三方插件 → 本地目录，填 ${resolve(HERE, '..')}`)
  process.exit(1)
}

const profileDir = join(DSH_HOME, 'profiles', args.profile)
const pkgFile = join(profileDir, 'package.json')

if (!existsSync(pkgFile)) {
  console.error(`找不到 profile: ${profileDir}`)
  console.error(`可用 profile: ${listProfiles().join(', ') || '（无）'}`)
  process.exit(1)
}

function listProfiles() {
  const dir = join(DSH_HOME, 'profiles')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

/** 拼一条 shell 命令；含空格或引号的参数单独加引号，避免 cmd.exe 拆词。 */
function run(cmd, cmdArgs) {
  const quote = (value) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value)
  const line = [cmd, ...cmdArgs].map(quote).join(' ')
  console.log(`> ${line}`)
  execSync(line, { cwd: profileDir, stdio: 'inherit' })
}

/** 读写 profile package.json 的 dsh.profile.bundles。 */
function updateBundles(action) {
  const raw = readFileSync(pkgFile, 'utf8')
  const pkg = JSON.parse(raw)
  pkg.dsh ??= {}
  pkg.dsh.profile ??= {}
  pkg.dsh.profile.bundles ??= []
  const bundles = pkg.dsh.profile.bundles
  const has = bundles.includes(PKG)

  if (action === 'add' && !has) {
    bundles.push(PKG)
    writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
    console.log(`已登记 ${PKG} 到 dsh.profile.bundles`)
  } else if (action === 'remove' && has) {
    pkg.dsh.profile.bundles = bundles.filter((name) => name !== PKG)
    writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
    console.log(`已从 dsh.profile.bundles 移除 ${PKG}`)
  } else {
    console.log(`bundles 状态无需变更（当前${has ? '已' : '未'}登记）`)
  }
}

if (args.remove) {
  run('dsh', ['plugin', '--profile', args.profile, 'remove', PKG])
  updateBundles('remove')
  console.log('\n卸载完成，重启 DSH 生效。')
  process.exit(0)
}

// 默认装当前仓库；也可传 --source 指定 git 地址或其它路径
const source = args.source ?? `file:${resolve(HERE, '..')}`
run('dsh', ['plugin', '--profile', args.profile, 'add', source])
updateBundles('add')

console.log(`
完成。下一步：
  1. 重启 DSH（desktop 应用需完全退出后重开）
  2. 新开一个会话，让模型报一下 memory_read 的结果，确认工具已注册
  3. 记忆目录：${join(DSH_HOME, 'memory-layers')}
`)
