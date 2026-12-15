const { setTimeout: wait } = require('node:timers/promises')
const { describe: describeClock } = require('./clock.cjs')

// Prepare the signed-in course page ahead of the deadline. Only the timed
// execution path can submit; manual submissions stay with the page control.
const PREPARE = 60_000
const RECHECK = 3_000
const BATCH_SIZE = 6
const base = 'https://mis.bnbu.edu.cn'
const ELECTIVE = base + '/mis/student/es/elective.do'

// Ordered plan: one entry per subject group, primary first. A class is skipped once it has any
// mark, and a group is skipped once a member has been accepted or is awaiting verification —
// a "full" mark on the primary is exactly what promotes the next backup.
//
// `direct` is true when the class cannot be replayed through its select.do form because the
// page never showed a code or a section we could bind to. Such a class only gets visited again
// under the same no-resubmit rule as everything else.
function schedule(space, marks = {}) {
  const byId = new Map(space.courses.map(c => [c.id, c]))
  const out = []
  for (const [index, group] of space.plan.entries()) {
    const decided = group.some(id => marks[id] === 'done' || marks[id] === 'pending')
    if (decided) continue
    const courses = group.map(id => byId.get(id)).filter(c => c && !marks[c.id])
    if (courses.length) {
      out.push({
        index,
        course: courses[0],
        backups: courses.slice(1),
        direct: !(String(courses[0].code || '').trim() && String(courses[0].section || '').trim()),
      })
    }
  }
  return out
}

function attemptsOf(config) {
  const n = Math.trunc(Number(config?.retries))
  return Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 1
}

function raceOf(config) {
  const race = config?.race
  if (race?.enabled !== true) return null
  const rounds = Math.min(Math.max(Math.trunc(Number(race.rounds)) || 1, 1), 500)
  const lanes = Math.min(Math.max(Math.trunc(Number(race.lanes)) || 1, 1), 6)
  // Only an explicit opt-out leaves the form post alone. Anything else that is armed races.
  return { rounds, lanes, direct: race.mode !== 'reload' }
}

function createAutopilot({ portal, selection, vault, send, onMark, onMarkValue, now = () => Date.now(), syncClock = null }) {
  let timer = null
  let running = false
  let config = null
  let stopping = false
  let offset = 0
  let preparation = null
  const log = line => { if (!stopping) send({ kind: 'log', line }) }
  const state = patch => send({ kind: 'state', ...patch })
  const clock = () => now() + offset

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
    preparation = null
    if (was) log(reason)
    state({ phase: 'idle', reason })
  }

  // Ask the school server what time it is. The schedule then counts down on that clock, so a
  // machine running a few seconds slow does not click a few seconds late.
  async function resync(snapshot) {
    if (typeof syncClock !== 'function') return
    let result = null
    try { result = await syncClock() } catch { result = null }
    if (config !== snapshot || running) return
    if (result) offset = result.offset
    log('网络校时：' + describeClock(result))
  }

  async function signIn() {
    let saved
    try { saved = vault.reveal() } catch { log('无法读取已保存的账号，需要你亲自登录。'); return false }
    if (!saved?.account) { log('还没有保存账号，需要你亲自登录。'); return false }
    log('正在使用已保存的账号登录 MIS。')
    const result = await selection.signIn(saved.account, saved.secret)
    if (result.status === 'submitted') { log('已提交登录表单，等待 MIS 载入。'); return true }
    if (result.status === 'signed-in') { log('已有有效会话，跳过登录。'); return true }
    log(result.status === 'manual' ? '登录页出现弹窗或结构不同，需要你亲自登录。'
      : '未能填写登录表单（' + result.status + '），需要你亲自登录。')
    return false
  }

  // Wait until the school page reports what the caller asks for, politely: a slow MIS renders
  // over a few seconds, so this waits up to ~6 s per state instead of hammering the page.
  async function awaitPage(check, tries = 24) {
    const snapshot = config
    for (let i = 0; i < tries && config === snapshot; i++) {
      if (await check()) return true
      await wait(250)
    }
    return false
  }

  async function listed() {
    const result = await selection.inspect(null)
    if (result.status !== 'list') return false
    if (config && !running && result.hints) {
      log(`已预读 ${result.rows.length} 个班次：${result.hints.forms} 个 select.do 表单，${result.hints.fields} 个行内选课标识。`)
    }
    return true
  }

  // A cached home page can still redirect to login on the first protected request.
  // Allow at most one login submission per preparation.
  async function enter(snapshot) {
    portal.focus()
    portal.open('mis')
    let attempted = false
    for (;;) {
      let probe
      const ready = await awaitPage(async () => {
        probe = await selection.account()
        return probe.status === 'login' || probe.status === 'signed-in'
      }, 40)
      if (config !== snapshot) return false
      if (!ready) { log('MIS 页面未就绪，请确认网络与登录页。'); return false }
      if (probe.status === 'login') {
        if (attempted || snapshot.login === false) { log('请在学校 MIS 手动完成登录。'); return false }
        attempted = true
        if (!(await signIn()) || config !== snapshot) return false
        const done = await awaitPage(async () => (await selection.account()).status === 'signed-in', 40)
        if (config !== snapshot) return false
        if (!done) { log('登录没有完成，请在学校 MIS 核对。'); return false }
        log('登录成功。')
      } else if (portal.atElective?.() && await listed()) {
        return true
      }
      if (config !== snapshot) return false
      portal.navigate(ELECTIVE)
      const arrived = await awaitPage(async () => portal.atLogin?.() || await listed(), 40)
      if (config !== snapshot) return false
      if (portal.atLogin?.()) {
        if (attempted || (await selection.account()).status !== 'login') {
          log('学校会话已失效，请在 MIS 核对登录结果。')
          return false
        }
        continue
      }
      if (!arrived) log('请在学校 MIS 展开要选的课程类别，开选时会核对当前列表。')
      return arrived
    }
  }

  async function warm(snapshot, pages) {
    try {
      const ready = await enter(snapshot)
      if (config !== snapshot || !ready) return false
      // Start loading any additional views now. A slow spare must not delay the main list.
      if (pagesOf(snapshot) > 1) {
        for (const worker of portal.spares(pagesOf(snapshot) - 1)) {
          void worker.open().then(ok => {
            if (ok && config === snapshot && !running) pages.push(onSpare(worker))
          })
        }
      }
      log('选课页准备完成，等待开选。')
      return true
    } catch (error) {
      if (config === snapshot) log('准备选课页失败：' + error.message)
      return false
    }
  }

  // Which route this class takes. A class whose code and section the page showed can be replayed
  // through its own select.do form; anything else has to be clicked again, so it is not raced.
  function route(shot, entry) {
    const attempts = attemptsOf(shot)
    const race = raceOf(shot)
    // A class with no section cannot be named by a form post, so there is nothing to repeat: the
    // page's own control is the only thing that knows what to send, and it may only be pressed
    // once. A plain reload would only re-read the same list to find the same row.
    if (entry.direct) return null
    if (race && race.rounds > 1) return { ...race, mode: race.direct ? 'replay' : 'reload' }
    return attempts > 1
      ? { rounds: attempts, lanes: 1, mode: 'reload' }
      : null
  }

  // Pages can locate rows independently. Direct submissions can also overlap on one page.
  function pagesOf(config) {
    const want = Math.trunc(Number(config?.pages)) || 1
    return Math.min(Math.max(want, 1), 4)
  }

  // Writes one mark and persists the whole map. Two pages may finish at once, so the caller's
  // view is merged rather than written wholesale: a mark another page just set is never lost.
  function journal(marks, id, value) {
    const next = { ...marks, [id]: value }
    if (!onMarkValue(next)) return false
    marks[id] = value
    return true
  }

  async function processPlan(snapshot, preparedPages) {
    const marks = { ...snapshot.marks }
    const entries = schedule(snapshot.space, marks)
    if (!entries.length) { log('方案里没有待办的班次。'); return }
    const pages = [onMain()]
    const count = pagesOf(snapshot)
    if (preparedPages) pages.push(...preparedPages)
    else if (count > 1) {
      const spare = portal.spares(count - 1)
      const opened = await Promise.all(spare.map(w => w.open().catch(() => false)))
      spare.forEach((w, i) => { if (opened[i]) pages.push(onSpare(w)) })
    }
    if (config !== snapshot) return
    log(`开始处理 ${entries.length} 门课，${pages.length} 个页面并行处理，首选全部结束后再处理备选。`)
    const depth = Math.max(...entries.map(e => snapshot.space.plan[e.index].length))
    let handled = 0
    for (let rank = 0; rank < depth && config === snapshot; rank++) {
      // Keep the original priority, including before a restart where an
      // earlier choice is already marked full. A failed lookup never promotes.
      const wave = schedule(snapshot.space, marks).filter(e => snapshot.space.plan[e.index][rank] === e.course.id)
      if (!wave.length) continue
      log((rank ? `第 ${rank} 备选` : '首选') + `：${wave.length} 门，同一顺位处理完再进入下一顺位。`)
      try {
        const results = await startWave(snapshot, marks, wave, pages)
        if (config !== snapshot) return
        // Only after every first attempt has settled may retries use the page.
        // A page still owns its own confirmation controls and retry tickets.
        await Promise.all(pages.map(async page => {
          for (const job of results) {
            if (config !== snapshot) return
            if (job.page !== page) continue
            const { entry, found, first } = job
            const c = entry.course
            const status = await race(c, found, route(snapshot, entry), page, snapshot, first)
            if (config !== snapshot) return
            if (status === 'full' && !journal(marks, c.id, 'full')) throw Error('无法保存满员记录。')
            if (status === 'full' || status === 'chosen') handled++
          }
        }))
      } finally {
        for (const page of pages) page.finishWave?.()
      }
    }
    if (config !== snapshot) return
    onMark()
    log(handled ? `本轮处理了 ${handled} 门课。请打开 MIS 已选清单逐门核对。`
      : '本轮未收到明确结果。请打开 MIS 已选清单核对。')
  }

  // Limit outstanding first attempts even if a whole catalog was imported.
  // A direct form frees the page after dispatch, not after the network reply.
  async function startWave(snapshot, marks, entries, pages) {
    const results = []
    for (let offset = 0; offset < entries.length && config === snapshot; offset += BATCH_SIZE) {
      const batch = entries.slice(offset, offset + BATCH_SIZE)
      const mainOnly = []
      const buttons = new Map(pages.map(page => [page, []]))
      const issued = []
      async function dispatch(page, waiting) {
        while (waiting.length && config === snapshot) {
          const entry = waiting.shift()
          const c = entry.course
          const found = await page.inspect({ code:c.code, section:c.section, title:c.title, misId:c.misId })
          if (config !== snapshot) return
          if (found.status !== 'ready') {
            // A spare can show a different category. Recheck on the visible
            // page only if the row was never found and no request was started.
            if (page !== pages[0] && waiting === batch && ['missing','category','inactive'].includes(found.status)) {
              mainOnly.push(entry)
              continue
            }
            log(`${c.code || c.title} ${c.section || ''}：无法定位（${found.status}），跳过该组。`)
            continue
          }
          // A click may own the page for an entire confirmation dialog. Send
          // all independent forms first, then re-locate on the original page.
          if (waiting !== buttons.get(page) && found.canPost === false) {
            buttons.get(page).push(entry)
            continue
          }
          if (!journal(marks, c.id, 'pending')) throw Error('无法保存待核验记录。')
          let release
          const posted = new Promise(resolve => { release = resolve })
          const response = page.submit(found.ticket, snapshot.autoConfirm !== false, true, release).catch(() => 'pending')
          issued.push(response.then(first => ({ entry, found, page, first })))
          await Promise.race([posted, response])
        }
      }
      await Promise.all(pages.map(page => dispatch(page, batch)))
      if (mainOnly.length) await dispatch(pages[0], mainOnly)
      await Promise.all(pages.map(page => dispatch(page, buttons.get(page))))
      results.push(...await Promise.all(issued))
    }
    return results
  }

  // A page a group can run on: the controller plus the one thing that differs between the main
  // list and a spare — how the list is loaded again.
  function onMain() {
    return { ...selection, reload: async () => {
      portal.navigate(ELECTIVE)
      const arrived = await awaitPage(listed, 60)
      if (config !== null && !arrived) log('重新加载选课页失败，可以手动刷新后继续。')
      return arrived
    } }
  }
  function onSpare(worker) {
    return { ...worker.selection, reload: async () => worker.open().catch(() => false) }
  }

  // The first request has already settled alongside the other classes of this rank.
  // Only unanimous "full" permits a retry or promotion to the next rank.
  async function race(course, found, plan, page, snapshot, first) {
    const rounds = plan?.rounds ?? 1
    const confirm = snapshot.autoConfirm !== false
    const who = course.code ? `${course.code} ${course.section}`.trim() : course.title
    let answers = [first]
    for (let round = 1; round <= rounds; round++) {
      if (config !== snapshot) return 'pending'
      const tag = rounds > 1 ? `第 ${round}/${rounds} 轮` : '提交'
      if (answers.some(s => ['chosen', 'confirmed', 'clicked', 'done'].includes(s))) {
        log(`${tag}：${who} 已提交，请核对 MIS 已选清单。`)
        return 'chosen'
      }
      if (!answers.every(s => s === 'full')) {
        log(`${tag}：${who} 结果未知，已标记待核验，跳过该组备选。`)
        return 'pending'
      }
      log(`${tag}：${who} 学校页面提示已满员（第 ${round}/${rounds} 次）。`)
      if (round === rounds) return 'full'
      if (plan.mode === 'replay') {
        await wait(120)
        if (config !== snapshot) return 'pending'
        answers = await Promise.all(Array.from({ length: plan.lanes },
          () => page.replay(found.ticket, confirm).catch(() => 'pending')))
      } else {
        if (!await page.reload() || config !== snapshot) return 'pending'
        page.release?.(course)
        const again = await page.inspect({ code:course.code, section:course.section, title:course.title, misId:course.misId })
        if (config !== snapshot) return 'pending'
        if (again.status !== 'ready') {
          log(`${tag}：${who} 刷新后无法重新定位，跳过该组备选。`)
          return 'pending'
        }
        await wait(snapshot.slow === true ? 800 : 250)
        if (config !== snapshot) return 'pending'
        answers = [await page.submit(again.ticket, confirm, false).catch(() => 'pending')]
      }
    }
  }

  async function fire(snapshot, pages) {
    clear()
    running = true
    state({ phase: 'running' })
    portal.observe?.(true)
    try {
      if (preparation) {
        // If the user armed inside the last minute, join the in-flight login
        // rather than submitting the login form a second time.
        const ready = await preparation
        if (config !== snapshot) return
        portal.focus()
        portal.open('mis')
        if (!(await listed())) {
          if (!ready) { log('选课列表仍未就绪，未提交申请。'); return }
          if (config !== snapshot || !(await enter(snapshot))) return
        }
      } else if (!(await enter(snapshot))) return
      if (config === snapshot) await processPlan(snapshot, preparation ? pages : null)
    } catch (error) {
      log('执行中断：' + (error?.message || '未知错误'))
    } finally {
      if (config === snapshot || !config) portal.observe?.(false)
      if (config === snapshot) {
        running = false
        config = null
        preparation = null
        state({ phase: 'idle', reason: '本轮结束' })
      }
    }
  }

  async function arm(next) {
    clear()
    config = next
    running = false
    preparation = null
    const at = Number(next?.at)
    if (!(at > 0)) { stop('时间无效'); return }
    state({ phase: 'armed', at })
    log('已武装：北京时间 ' + new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) +
      ' 开始，开选前 1 分钟准备 MIS 选课页。')
    const pages = []
    let syncing = false
    let checked = false
    const calibrate = () => {
      if (syncing || !syncClock) return
      syncing = true
      void resync(next).then(() => {
        syncing = false
        if (config === next && !running) { clear(); tick() }
      })
    }
    const tick = () => {
      if (config !== next || running) return
      const left = at - clock()
      if (left <= 0) { void fire(next, pages); return }
      if (left <= PREPARE && !preparation) {
        state({ phase: 'armed', at, preparing: true })
        log('正在检查登录状态并准备选课页。')
        preparation = warm(next, pages)
        calibrate()
      } else if (preparation && !checked && left <= RECHECK) {
        // A category may have been expanded since login. Only inspect the
        // existing document; the deadline never waits on another navigation.
        checked = true
        if (portal.atElective?.()) void listed()
      }
      const boundary = left > PREPARE ? PREPARE : left > RECHECK ? RECHECK : 0
      timer = setTimeout(tick, Math.min(left - boundary, 30_000))
    }
    calibrate()
    tick()
  }

  return {
    arm,
    stop,
    signIn,
    get running() { return running },
    get preparing() { return !!preparation && !running },
    get armed() { return config !== null && !running },
  }
}

module.exports = { createAutopilot, schedule }
