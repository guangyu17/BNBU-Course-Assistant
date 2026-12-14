const { setTimeout: wait } = require('node:timers/promises')

// The scheduled run. It performs the same steps the sidebar offers when a student clicks
// through them, at the time the student sets, in plan order:
//   1. bring the school portal to the front of the app,
//   2. fill in and submit the school's own login form using the saved account,
//   3. open the elective list and, for each planned class, scroll to the real row and click
//      that row's own select control once,
//   4. accept only a dialog that names the same class, then continue to the next plan entry.
//
// Deliberately absent: replaying a request, posting to select.do directly, retry storms,
// polling seat counts, or acting on anything the page did not render. Each class is clicked
// at most once per run, and the pending mark is written before the click so an interrupted
// run cannot leave the app offering an automatic retry of an unknown outcome.

const base = 'https://mis.bnbu.edu.cn'
const ELECTIVE = base + '/mis/student/es/elective.do'

// Ordered plan: one entry per subject group, primary first. A class is skipped once it has any
// mark, and a group is skipped once a member has been accepted or is awaiting verification —
// a "full" mark on the primary is exactly what promotes the next backup.
function schedule(space, marks = {}) {
  const byId = new Map(space.courses.map(c => [c.id, c]))
  const out = []
  for (const [index, group] of space.plan.entries()) {
    const decided = group.some(id => marks[id] === 'done' || marks[id] === 'pending')
    if (decided) continue
    const courses = group.map(id => byId.get(id)).filter(c => c && !marks[c.id])
    if (courses.length) out.push({ index, course: courses[0], backups: courses.slice(1) })
  }
  return out
}

function createAutopilot({ portal, selection, vault, send, onMark, onMarkValue }) {
  let timer = null
  let running = false
  let config = null
  let stopping = false
  const log = line => { if (!stopping) send({ kind: 'log', line }) }
  const state = patch => send({ kind: 'state', ...patch })

  function clear() {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function stop(reason = '已停止') {
    clear()
    const was = running
    running = false
    stopping = false
    config = null
    if (was) log(reason)
    state({ phase: 'idle', reason })
  }

  async function signIn() {
    let saved
    try { saved = vault.reveal() } catch { log('无法读取已保存的账号，需要你亲自登录。'); return false }
    if (!saved?.account) { log('还没有保存账号，需要你亲自登录。'); return false }
    log('使用已保存的账号登录 MIS：' + saved.account)
    const result = await selection.signIn(saved.account, saved.secret)
    if (result.status === 'submitted') { log('已提交登录表单，等待 MIS 载入。'); return true }
    if (result.status === 'signed-in') { log('已有有效会话，跳过登录。'); return true }
    log(result.status === 'manual' ? '登录页出现弹窗或结构不同，需要你亲自登录。'
      : '未能填写登录表单（' + result.status + '），需要你亲自登录。')
    return false
  }

  // Wait until the school page reports a login form or an established session.
  async function awaitPage(check, tries = 120) {
    for (let i = 0; i < tries; i++) {
      if (await check()) return true
      await wait(250)
    }
    return false
  }

  async function processPlan(snapshot) {
    // `snapshot` is the armed configuration: { at, autoConfirm, space, marks }.
    const marks = { ...snapshot.marks }
    const entries = schedule(snapshot.space, marks)
    if (!entries.length) { log('方案里没有待办的班次。'); return '已完成' }
    log(`开始按方案顺序处理 ${entries.length} 门课。`)
    let handled = 0
    for (const [i, entry] of entries.entries()) {
      const c = entry.course
      const label = `${i + 1}. ${c.title} ${c.code || c.misId || ''} ${c.section || ''}`.replace(/\s+/g, ' ').trim()
      const found = await selection.inspect({ code: c.code, section: c.section, title: c.title, misId: c.misId })
      if (found.status === 'category') { log('当前页需要先点开课程类别，已停止。'); break }
      if (found.status !== 'ready') {
        log(`${label}：本页没有可点击的匹配行（${found.status}），交给人工处理。`)
        continue
      }
      // Journal before the click: an unknown outcome must never be clicked twice.
      marks[c.id] = 'pending'
      if (!onMarkValue({ ...marks })) { log('无法保存待核验记录，已停止。'); break }
      log(`${label}：已在页面上定位并高亮，点击学校选课按钮。`)
      const status = await selection.submit(found.ticket, config.autoConfirm !== false)
      if (status === 'clicked' || status === 'confirmed') {
        handled++
        log(`${label}：${status === 'confirmed' ? '已点击并确认同班次弹窗' : '已点击一次，请留意是否需要确认'}。以 MIS 已选清单为准。`)
      } else if (status === 'manual') {
        log(`${label}：弹窗不是本班次的确认框，已交还给你。`)
      } else {
        log(`${label}：结果未知（${status}），已标记待核验，不会重发。`)
      }
      await wait(400)
    }
    onMark()
    log(handled ? `本轮处理了 ${handled} 门课。请打开 MIS 已选清单逐门核对。`
      : '本轮没有完成任何点击。请打开 MIS 已选清单核对。')
    return handled ? '已完成' : '未处理'
  }

  async function fire() {
    clear()
    running = true
    const snapshot = config
    state({ phase: 'running' })
    portal.focus()
    portal.open('mis')
    try {
      const ready = await awaitPage(async () => {
        const probe = await selection.account()
        return probe.status === 'login' || probe.status === 'signed-in'
      })
      if (!ready) { log('MIS 页面未就绪，请确认网络与登录页。'); return }
      const probe = await selection.account()
      if (probe.status === 'login') {
        if (!(await signIn())) { return }
        const done = await awaitPage(async () => (await selection.account()).status === 'signed-in')
        if (!done) { log('登录没有完成，可能需要验证码或密码有变化。'); return }
        log('登录成功。')
      } else {
        log('学校会话仍然有效，直接进入选课页。')
      }
      portal.navigate(ELECTIVE)
      const listed = await awaitPage(async () => (await selection.inspect(null)).status === 'list')
      if (!listed) { log('选课页没有读到课程表，请先开课类别或手动读取。'); return }
      await processPlan(snapshot)
    } catch (error) {
      log('执行中断：' + (error?.message || '未知错误'))
    } finally {
      const wasStopped = !running
      running = false
      if (!wasStopped) { config = null; state({ phase: 'idle', reason: '本轮结束' }) }
    }
  }

  async function arm(next) {
    clear()
    config = next
    running = false
    const at = Number(next?.at)
    if (!(at > 0)) { state({ phase: 'idle', reason: '时间无效' }); return }
    state({ phase: 'armed', at })
    const tick = () => {
      const left = at - Date.now()
      if (left <= 25) { void fire(); return }
      timer = setTimeout(tick, Math.min(left - 25, 30_000))
    }
    log('已武装：北京时间 ' + new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + ' 开始。')
    tick()
  }

  return {
    arm,
    stop,
    signIn,
    get running() { return running },
  }
}

module.exports = { createAutopilot, schedule }
