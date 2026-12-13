/**
 * 冒烟测试：不依赖 DSH 运行时，用假 ctx 验证插件契约。
 * 运行：node tests/smoke.mjs
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, renderSnapshot, resolveConfig, DEFAULTS } from '../lib/index.js'
import { MemoryStore, normalizePath, todayStamp, workspaceKey } from '../lib/store.js'

let passed = 0
function check(label, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ok  ${label}`)
  } catch (error) {
    console.error(`  FAIL ${label}\n       ${error.message}`)
    process.exitCode = 1
  }
}

const root = mkdtempSync(join(tmpdir(), 'memlayers-'))
const wsA = join(root, 'work', 'alpha')
const wsB = join(root, 'other', 'alpha')

console.log('== 路径与工作区标识 ==')
check('反斜杠与正斜杠归一化到同一 key', () => {
  const a = workspaceKey('D:\\ChatFiles\\Workbuddy-test')
  const b = workspaceKey('d:/chatfiles/workbuddy-test/')
  assert.equal(a, b)
})
check('同名目录不同路径不撞车', () => {
  assert.notEqual(workspaceKey(wsA), workspaceKey(wsB))
})
check('normalizePath 统一盘符、大小写与尾斜杠', () => {
  assert.equal(normalizePath('C:\\Foo\\Bar\\'), 'c:/foo/bar')
})

console.log('== 存储层 ==')
const store = new MemoryStore(join(root, 'mem'))
check('全局追加与读取', () => {
  store.append(store.globalFile, '- 用户偏好中文回答')
  assert.match(store.read(store.globalFile), /用户偏好中文回答/)
})
check('重复内容去重', () => {
  const before = store.read(store.globalFile)
  const r = store.append(store.globalFile, '- 用户偏好中文回答')
  assert.equal(r.deduped, true)
  assert.equal(store.read(store.globalFile), before)
})
check('replace 整体覆盖', () => {
  store.replace(store.globalFile, '- 只剩这一条')
  assert.equal(store.read(store.globalFile).trim(), '- 只剩这一条')
})
check('项目日志按日期落盘', () => {
  const f = store.dailyFile(wsA)
  assert.ok(f.endsWith(`${todayStamp()}.md`))
  store.append(f, '- 09:30 跑通冒烟测试')
  assert.match(store.read(f), /跑通冒烟测试/)
})
check('recentDailies 返回倒序', () => {
  store.append(store.dailyFile(wsA, '2020-01-01'), '- 旧日志')
  const list = store.recentDailies(wsA, 2)
  assert.equal(list[0].date, todayStamp())
  assert.equal(list.length, 2)
})
check('项目隔离：B 工作区看不到 A 的项目记忆', () => {
  store.append(store.projectFile(wsA), '- A 的架构决策')
  assert.equal(store.read(store.projectFile(wsB)), '')
})
check('search 命中带行号', () => {
  const hits = store.search('冒烟', { cwd: wsA })
  assert.ok(hits.length >= 1)
  assert.equal(hits[0].scope, 'daily')
  assert.ok(hits[0].line >= 1)
})
check('stats 统计正确', () => {
  const s = store.stats(wsA)
  assert.ok(s.globalChars > 0)
  assert.equal(s.dailyCount, 2)
})

console.log('== 注入渲染 ==')
const config = resolveConfig({ rootDir: join(root, 'mem'), dailyDays: 2 })
check('快照含三层标题与工作区', () => {
  const text = renderSnapshot(store, config, wsA)
  assert.match(text, /全局记忆（跨项目）/)
  assert.match(text, /## 项目记忆/)
  assert.match(text, /## 最近日志/)
  assert.match(text, new RegExp(wsA.replace(/\\/g, '\\\\')))
})
check('空记忆给出（空）占位', () => {
  const text = renderSnapshot(store, config, wsB)
  assert.match(text, /（空）/)
})
check('超长内容被截断并提示', () => {
  const longStore = new MemoryStore(join(root, 'mem-long'))
  longStore.replace(longStore.globalFile, 'x'.repeat(5000))
  const text = renderSnapshot(longStore, resolveConfig({ rootDir: join(root, 'mem-long') }), wsB)
  assert.match(text, /已截断/)
})
check('guidance 可关闭', () => {
  const off = resolveConfig({ rootDir: join(root, 'mem'), guidance: false })
  assert.doesNotMatch(renderSnapshot(store, off, wsA), /记忆使用规则/)
})

console.log('== 插件装配 ==')
const tools = []
let snapshot = null
const fakeCtx = {
  tools: { register: (tool) => { tools.push(tool); return () => {} } },
  systemPrompt: { context: (entry) => { snapshot = entry; return () => {} } },
  effect: (fn) => fn(),
  get: () => undefined,
}
apply(fakeCtx, { rootDir: join(root, 'mem') })

check('注册三个工具', () => {
  assert.deepEqual(tools.map((t) => t.name).sort(), ['memory_read', 'memory_search', 'memory_write'])
})
// 复刻 DSH 的校验条件：output 必须是对象、render 必须是函数
// （缺了会抛 `tool "x" must declare output { schema, render, presentationMeta? }`）
check('每个工具都声明了合法的 output 契约', () => {
  for (const tool of tools) {
    assert.equal(typeof tool.output, 'object', `${tool.name} 缺 output`)
    assert.notEqual(tool.output, null, `${tool.name} output 为 null`)
    assert.equal(typeof tool.output.render, 'function', `${tool.name} 的 output.render 不是函数`)
    assert.equal(typeof tool.output.schema, 'object', `${tool.name} 的 output.schema 缺失`)
    if (tool.output.presentationMeta !== undefined) {
      assert.equal(typeof tool.output.presentationMeta, 'function')
    }
    const rendered = tool.output.render({}, { ok: true, message: 'm', text: 't' })
    assert.ok(Array.isArray(rendered), `${tool.name} 的 render 必须返回数组`)
    assert.equal(rendered[0].type, 'text')
    assert.equal(rendered[0].text, 't')
  }
})
check('output.schema 锁死三个字段且全部必填', () => {
  for (const tool of tools) {
    const schema = tool.output.schema
    assert.equal(schema.additionalProperties, false)
    assert.deepEqual(Object.keys(schema.properties).sort(), ['message', 'ok', 'text'])
    assert.deepEqual([...schema.required].sort(), ['message', 'ok', 'text'])
  }
})
check('render 在 text 为空时回退到 message', () => {
  const rendered = tools[0].output.render({}, { ok: false, message: '失败了', text: '' })
  assert.equal(rendered[0].text, '失败了')
})
check('快照注册名为 memory-layers:snapshot', () => {
  assert.equal(snapshot.name, 'memory-layers:snapshot')
})
// DSH 的 systemPrompt.context 会校验 order 必须是有限数（0.2.0 与 0.3.0 一致）
check('快照 order 是有限数', () => {
  assert.ok(Number.isFinite(snapshot.order), 'order 必须是有限数')
})
// 宿主默认把 context 文本当模板做 {{变量}} 插值，未注册变量直接抛错，
// 记忆正文必须声明 interpolate:false 才能按字面量注入
check('快照声明 interpolate:false', () => {
  assert.equal(snapshot.interpolate, false)
})
check('记忆含 {{...}} 时输出保持字面量', () => {
  const tricky = new MemoryStore(join(root, 'mem-tricky'))
  tricky.replace(tricky.globalFile, '- 模板写法 {{projectName}} 不应被替换')
  const cfg = resolveConfig({ rootDir: join(root, 'mem-tricky') })
  const text = renderSnapshot(tricky, cfg, wsB)
  assert.match(text, /\{\{projectName\}\}/)
})
check('快照 text() 能拿到工作区内容', () => {
  const text = snapshot.text({ agent: { session: { header: { cwd: wsA } } } })
  assert.match(text, /A 的架构决策/)
})

const writeTool = tools.find((t) => t.name === 'memory_write')
const readTool = tools.find((t) => t.name === 'memory_read')
const searchTool = tools.find((t) => t.name === 'memory_search')
const execA = { agent: { session: { header: { cwd: wsA } } } }

await (async () => {
  check('memory_write 写项目记忆', async () => {
    const r = await writeTool.execute({ scope: 'project', content: '- 端口 9471 已被占用' }, execA)
    assert.equal(r.ok, true)
    assert.match(r.message, /已写入 project/)
    assert.match(store.read(store.projectFile(wsA)), /9471 已被占用/)
  })
  check('memory_write 写日志带时间戳', async () => {
    await writeTool.execute({ scope: 'daily', content: '完成插件骨架' }, execA)
    const today = store.read(store.dailyFile(wsA))
    assert.match(today, /- \d{2}:\d{2} 完成插件骨架/)
  })
  check('memory_write 拒绝空内容', async () => {
    const r = await writeTool.execute({ scope: 'project', content: '   ' }, execA)
    assert.equal(r.ok, false)
  })
  check('memory_write 拒绝非法 scope', async () => {
    const r = await writeTool.execute({ scope: 'nope', content: 'x' }, execA)
    assert.equal(r.ok, false)
  })
  check('memory_read 返回三层内容', async () => {
    const r = await readTool.execute({ scope: 'all', days: 2 }, execA)
    assert.match(r.text, /全局记忆/)
    assert.match(r.message, /日志 \d+ 天/)
  })
  check('memory_search 无命中时给空结果', async () => {
    const r = await searchTool.execute({ query: '绝对不存在的词zzz' }, execA)
    assert.equal(r.ok, true)
    assert.match(r.message, /没有命中/)
    assert.equal(r.text, '')
  })
  check('memory_search 有命中时列出行号', async () => {
    const r = await searchTool.execute({ query: '9471' }, execA)
    assert.match(r.message, /命中 \d+ 条/)
    assert.match(r.text, /project\/MEMORY\.md:/)
  })
  check('所有返回值都能通过 output.schema 的形状检查', async () => {
    const results = [
      await readTool.execute({ scope: 'all' }, execA),
      await writeTool.execute({ scope: 'project', content: '- 形状校验' }, execA),
      await writeTool.execute({ scope: 'project', content: '  ' }, execA),
      await searchTool.execute({ query: '9471' }, execA),
      await searchTool.execute({ query: '' }, execA),
    ]
    for (const r of results) {
      assert.deepEqual(Object.keys(r).sort(), ['message', 'ok', 'text'], `多余或缺失字段: ${Object.keys(r)}`)
      assert.equal(typeof r.ok, 'boolean')
      assert.equal(typeof r.message, 'string')
      assert.equal(typeof r.text, 'string')
    }
  })
})()

console.log('== 配置校验 ==')
check('默认配置可解析', () => {
  const c = resolveConfig({})
  assert.equal(c.dailyDays, DEFAULTS.dailyDays)
  assert.ok(c.rootDir.endsWith('memory-layers'))
})
check('非法 dailyDays 抛错', () => {
  assert.throws(() => resolveConfig({ dailyDays: 0 }), /正整数/)
})
check('非法 inject 抛错', () => {
  assert.throws(() => resolveConfig({ inject: 'yes' }), /布尔值/)
})
check('未知键被忽略而非崩溃', () => {
  const c = resolveConfig({ somethingNew: 1 })
  assert.equal(c.dailyDays, DEFAULTS.dailyDays)
})
check('toolPrefix 生效', () => {
  const t = []
  apply(
    { ...fakeCtx, tools: { register: (tool) => { t.push(tool); return () => {} } } },
    { rootDir: join(root, 'mem'), toolPrefix: 'ml' },
  )
  assert.deepEqual(t.map((x) => x.name).sort(), ['ml_memory_read', 'ml_memory_search', 'ml_memory_write'])
})

rmSync(root, { recursive: true, force: true })
console.log(`\n${passed} 项通过${process.exitCode ? '，存在失败' : '，全部通过'}`)
