const { setTimeout: wait } = require('node:timers/promises')
const { describe: describeClock } = require('./clock.cjs')

// Prepare the signed-in course page ahead of the deadline. Only the timed
// execution path can submit; manual submissions stay with the page control.
const PREPARE = 60_000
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

  function listed() {
    return (async () => (await selection.inspect(null)).status === 'list')()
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

  // How many MIS pages a run may use. One is the plain route; more splits the plan's groups
  // across pages so two groups are never waiting on each other.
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
    // `snapshot` is the armed configuration: { at, autoConfirm, space, marks, retries, race }.
    const marks = { ...snapshot.marks }
    const entries = schedule(snapshot.space, marks)
    if (!entries.length) { log('方案里没有待办的班次。'); return '已完成' }
    const pages = pagesOf(snapshot)
    log(pages > 1
      ? `开始按方案处理 ${entries.length} 门课，${pages} 个页面并行。`
      : `开始按方案顺序处理 ${entries.length} 门课。`)
    if (pages > 1) return parallel(snapshot, marks, entries, pages, preparedPages)
    const handled = await runGroups(snapshot, marks, entries, selection)
    onMark()
    log(handled ? `本轮处理了 ${handled} 门课。请打开 MIS 已选清单逐门核对。`
      : '本轮没有完成任何点击。请打开 MIS 已选清单核对。')
    return handled ? '已完成' : '未处理'
  }

  // Runs the entries one after another on the given controller. Returns how many classes were
  // actually handled, so the caller can report a whole pass.
  async function runGroups(snapshot, marks, entries, page, firstIndex = 0) {
    let handled = 0
    let reloaded = false
    for (const [i, entry] of entries.entries()) {
      const index = firstIndex + i
      // Primary first. If the school page answers "full" for it, the backup of the same group is
      // tried at once, in this same pass, instead of waiting for another round.
      const queue = [entry.course, ...entry.backups]
      const plan = route(snapshot, entry)
      const reloadMode = plan?.mode === 'reload'
      for (const [rank, c] of queue.entries()) {
        if (config !== snapshot) return handled
        const label = `${index + 1}. ${c.title} ${c.code || c.misId || ''} ${c.section || ''}`.replace(/\s+/g, ' ').trim()
        // A reload route leaves the list behind after its first submission: load it again before
        // the next entry, because the buttons on the old page no longer belong to a live list.
        if (reloaded) {
          reloaded = false
          const back = typeof page.reload === 'function'
            ? await page.reload()
            : await reenter(snapshot, page)
          if (!back) { log('选课页未能重新加载，本轮到为止。'); return handled }
        }
        const found = await page.inspect({ code: c.code, section: c.section, title: c.title, misId: c.misId })
        if (config !== snapshot) return handled
        if (found.status === 'category') { log('当前页需要先点开课程类别，已停止。'); return handled }
        if (found.status !== 'ready') {
          log(`${label}：本页没有可点击的匹配行（${found.status}），交给人工处理。`)
          continue
        }
        // Journal before the click: an unknown outcome must never be clicked twice. Marks are
        // merged under a lock so two pages finishing at once cannot lose each other's entry.
        if (!journal(marks, c.id, 'pending')) { log('无法保存待核验记录，已停止。'); return handled }
        const status = await race(c, found, label, plan, page, snapshot)
        if (status === 'reload') {
          if (!journal(marks, c.id, 'full')) { log('无法保存满员记录，已停止。'); return handled }
          handled++
          log(`${label}：每次点击都被告知满员，已记满员。`)
          const next = queue[rank + 1]
          if (next) {
            log(`立即改试备选：${next.title} ${next.code || ''} ${next.section || ''}`.replace(/\s+/g, ' '))
            reloaded = reloadMode
            await wait(150)
            continue
          }
          log('这一组没有更多备选，下一组。')
          reloaded = reloadMode
          break
        }
        if (status === 'full') {
          if (!journal(marks, c.id, 'full')) { log('无法保存满员记录，已停止。'); return handled }
          handled++
          log(`${label}：学校页面提示已满员。`)
          const next = queue[rank + 1]
          if (next) {
            log(`立即改试备选：${next.title} ${next.code || ''} ${next.section || ''}`.replace(/\s+/g, ' '))
            await wait(150)
            continue
          }
          log('这一组没有更多备选，下一组。')
          break
        }
        if (status === 'pending' || status === 'missing' || status === 'changed') {
          log(`${label}：结果未知（${status}），已标记待核验，不会重发。`)
          break
        }
        handled++
        log(`${label}：${status}`)
        break
      }
      await wait(150)
    }
    return handled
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

  // The parallel route: one group per page, the pages working at the same time. Each page keeps
  // its own controller, so a click on one never invalidates a prepared action on another.
  async function parallel(snapshot, marks, entries, pages, preparedPages) {
    const ready = [onMain()]
    if (preparedPages) ready.push(...preparedPages)
    else {
      const spare = portal.spares(pages - 1)
      const opened = await Promise.all(spare.map(w => w.open().catch(() => false)))
      spare.forEach((w, i) => { if (opened[i]) ready.push(onSpare(w)) })
    }
    log('额外就绪 ' + (ready.length - 1) + ' 个选课页并行处理。')
    const lanes = Math.min(ready.length, entries.length)
    const buckets = Array.from({ length: lanes }, () => [])
    entries.forEach((entry, i) => buckets[i % lanes].push({ entry, i }))
    const counts = await Promise.all(buckets.map((bucket, lane) =>
      runGroups(snapshot, marks, bucket.map(b => b.entry), ready[lane], 0).catch(() => 0)))
    onMark()
    const handled = counts.reduce((a, b) => a + b, 0)
    log(handled ? `本轮处理了 ${handled} 门课。请打开 MIS 已选清单逐门核对。`
      : '本轮没有完成任何点击。请打开 MIS 已选清单核对。')
    return handled ? '已完成' : '未处理'
  }

  // Reload the elective list between attempts of a reload route. The page, not the harness,
  // decides whether the class is still on it.
  async function reenter(snapshot, page = selection) {
    portal.navigate(ELECTIVE)
    const arrived = await awaitPage(listed, 60)
    if (snapshot && config !== snapshot) return false
    if (!arrived) log('重新加载选课页失败，可以手动刷新后继续。')
    return arrived
  }

  // A subsequent round requires an explicit full response for the same class.
  async function race(course, found, label, plan, page, snapshot) {
    const rounds = plan?.rounds ?? 1
    const lanes = plan?.lanes ?? 1
    // One switch decides this for the whole run: a race is still the same unattended sign-up, so
    // it confirms dialogs exactly when the run itself does, never on a second setting of its own.
    const confirm = snapshot.autoConfirm !== false
    const replay = plan?.mode === 'replay'
    const who = course.code ? `${course.code} ${course.section}`.trim() : course.title
    let status = 'pending'
    for (let round = 1; round <= rounds; round++) {
      if (config !== snapshot) return 'pending'
      const tag = rounds > 1 ? `第 ${round}/${rounds} 轮` : '提交'
      // The first attempt prefers the row's select.do form; reload mode keeps
      // subsequent attempts on the newly rendered page control.
      const shared = round === 1 || !replay
      const width = shared ? 1 : lanes
      const batch = []
      for (let lane = 1; lane <= width; lane++) {
        const one = shared
          ? () => page.submit(found.ticket, confirm, round === 1)
          : () => page.replay(found.ticket, confirm)
        batch.push(one().then(s => s, () => 'pending'))
      }
      const answers = await Promise.all(batch)
      // All replies must agree that the class is full before retrying.
      const hit = (text) => answers.includes(text)
      const answer = answers.find(s => !['pending', 'changed'].includes(s))
      if (hit('chosen') || hit('confirmed') || hit('clicked') || hit('done')) {
        log(`${tag}：${who} 已受理${answers.length > 1 ? `（${answers.length} 条请求）` : ''}，以 MIS 已选清单为准。`)
        return 'chosen'
      }
      if (answers.every(s => s === 'full')) {
        log(`${tag}：${who} 学校页面提示已满员（第 ${round}/${rounds} 次）。`)
        status = 'full'
        if (round >= rounds) return 'full'
        if (replay) {
          // The class is still there and the page still answers: fire again straight at the
          // service, no reload, no second click target.
          await wait(plan?.gap === true ? 400 : 120)
          continue
        }
        if (!(await (typeof page.reload === 'function' ? page.reload() : reenter(config, page)))) return 'full'
        const again = await page.inspect({ code: course.code, section: course.section, title: course.title, misId: course.misId })
        if (again.status !== 'ready') { log(`${tag}：${who} 重新加载后已找不到该班次，记为满员。`); return 'full' }
        found = again
        await wait(config?.slow === true ? 800 : 250)
        continue
      }
      if (hit('manual')) {
        log(`${tag}：${who} 弹窗不是本班次的确认框，已交还给你。`)
        return 'manual'
      }
      if (answer && ['missing', 'ambiguous', 'blocked', 'invalid', 'category'].includes(answer)) {
        log(`${tag}：${who} 本页没有可点击的匹配行（${answer}），交给人工处理。`)
        return answer
      }
      status = answer ?? 'pending'
      log(tag + '：' + who + ' 结果未知，已标记待核验，不会重发。')
      return status
    }
    return status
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
      }
      // Wake at both boundaries, even for schedules that aren't a multiple of 30 seconds.
      timer = setTimeout(tick, Math.min(left > PREPARE ? left - PREPARE : left, 30_000))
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
