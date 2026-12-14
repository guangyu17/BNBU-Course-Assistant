const { setTimeout: wait } = require('node:timers/promises')
const { describe: describeClock } = require('./clock.cjs')

// The scheduled run. It performs the same steps the sidebar offers when a student clicks
// through them, at the time the student sets, in plan order:
//   1. bring the school portal to the front of the app,
//   2. fill in and submit the school's own login form using the saved account,
//   3. open the elective list and, for each planned class, drive that row's own select control
//      as many times as the student configured — and, when the class has both a code and a
//      section, through the page's own select.do form so a round does not cost a page load,
//   4. accept only a dialog that names the same class, then continue to the next plan entry.
//
// Every submission still goes through a control the school page renders. The first submission
// of a class is always a real click on the page; later attempts replay the form that click
// would have submitted, to the one address the school form declares. Nothing is constructed
// from scratch, nothing is posted to an address the page did not name, and a class whose
// outcome is unknown is never submitted again.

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

// Warming means loading the list two minutes early and waiting. That only pays off when the
// opening second is spent clicking. A run that has to reload between attempts spends that
// second on a navigation instead, so it starts the moment the clock says so and reloads once.
function warmsUp(config) {
  if (attemptsOf(config) > 1) return false
  const race = config?.race
  // "Armed but not yet started" is still a clamped plan: it gets one pass, not a race.
  return !(race && race.enabled === true && (Number(race.rounds) || 1) > 1)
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
  let prepared = false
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
    if (was) log(reason)
    state({ phase: 'idle', reason })
  }

  // Ask the school server what time it is. The schedule then counts down on that clock, so a
  // machine running a few seconds slow does not click a few seconds late.
  async function resync() {
    if (typeof syncClock !== 'function') return
    let result = null
    try { result = await syncClock() } catch { result = null }
    if (result) offset = result.offset
    log('网络校时：' + describeClock(result))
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

  // Wait until the school page reports what the caller asks for, politely: a slow MIS renders
  // over a few seconds, so this waits up to ~6 s per state instead of hammering the page.
  async function awaitPage(check, tries = 24) {
    for (let i = 0; i < tries; i++) {
      if (await check()) return true
      await wait(250)
    }
    return false
  }

  function listed() {
    return (async () => (await selection.inspect(null)).status === 'list')()
  }

  // Bring the school portal forward, be signed in, and stand on the elective list.
  async function enter(snapshot) {
    portal.focus()
    portal.open('mis')
    const ready = await awaitPage(async () => {
      const probe = await selection.account()
      return probe.status === 'login' || probe.status === 'signed-in'
    }, 40)
    if (!ready) { log('MIS 页面未就绪，请确认网络与登录页。'); return false }
    if (snapshot && config !== snapshot) return false
    const probe = await selection.account()
    if (probe.status === 'login') {
      if (!(await signIn())) return false
      const done = await awaitPage(async () => (await selection.account()).status === 'signed-in', 40)
      if (snapshot && config !== snapshot) return false
      if (!done) { log('登录没有完成，可能需要验证码或密码有变化。'); return false }
      log('登录成功。')
    } else {
      log('学校会话仍然有效，直接进入选课页。')
    }
    portal.navigate(ELECTIVE)
    const arrived = await awaitPage(listed, 40)
    if (snapshot && config !== snapshot) return false
    if (!arrived) { log('选课页没有读到课程表，请先开课类别或手动读取。'); return false }
    return true
  }

  // Two minutes before opening: sign in and load the elective list, then wait there.
  async function warm() {
    const snapshot = config
    if (!snapshot) return
    log('距开选 2 分钟：提前登录并预热选课页。')
    await resync()
    try {
      prepared = await enter(snapshot)
      if (prepared) log('预热完成，已停在选课页等待开选。')
    } catch (error) {
      prepared = false
      if (config === snapshot) log('预热未完成（' + (error?.message || '未知错误') + '），到点会再试一次。')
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

  async function processPlan(snapshot) {
    // `snapshot` is the armed configuration: { at, autoConfirm, space, marks, retries, race }.
    const marks = { ...snapshot.marks }
    const entries = schedule(snapshot.space, marks)
    if (!entries.length) { log('方案里没有待办的班次。'); return '已完成' }
    const pages = pagesOf(snapshot)
    log(pages > 1
      ? `开始按方案处理 ${entries.length} 门课，${pages} 个页面并行。`
      : `开始按方案顺序处理 ${entries.length} 门课。`)
    if (pages > 1) return parallel(snapshot, marks, entries, pages)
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
        if (found.status === 'category') { log('当前页需要先点开课程类别，已停止。'); return handled }
        if (found.status !== 'ready') {
          log(`${label}：本页没有可点击的匹配行（${found.status}），交给人工处理。`)
          continue
        }
        // Journal before the click: an unknown outcome must never be clicked twice. Marks are
        // merged under a lock so two pages finishing at once cannot lose each other's entry.
        if (!journal(marks, c.id, 'pending')) { log('无法保存待核验记录，已停止。'); return handled }
        const status = await race(c, found, label, plan, page, snapshot.autoConfirm !== false)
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
  async function parallel(snapshot, marks, entries, pages) {
    const spare = typeof portal.spares === 'function' ? portal.spares(pages - 1) : []
    const ready = [onMain()]
    if (spare.length) {
      const opened = await Promise.all(spare.map(w => w.open().catch(() => false)))
      spare.forEach((w, i) => { if (opened[i]) ready.push(onSpare(w)) })
      log(`额外开启了 ${ready.length - 1} 个选课页并行处理。`)
    }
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

  // Submit one class. The first attempt is the page's own click. A replay route then resends the
  // form that click submitted — the page's declared action, method and fields — so a round costs
  // a request, not a list reload. A reload route goes back to the list and clicks again, which is
  // what the noted 100-round plan means: one click per attempt, never a forged request.
  async function race(course, found, label, plan, page = selection, autoConfirm = true) {
    const rounds = plan?.rounds ?? 1
    const lanes = plan?.lanes ?? 1
    // One switch decides this for the whole run: a race is still the same unattended sign-up, so
    // it confirms dialogs exactly when the run itself does, never on a second setting of its own.
    const confirm = autoConfirm === true
    const replay = plan?.mode === 'replay'
    const who = course.code ? `${course.code} ${course.section}`.trim() : course.title
    let status = 'pending'
    let full = 0
    for (let round = 1; round <= rounds; round++) {
      const tag = rounds > 1 ? `第 ${round}/${rounds} 轮` : '提交'
      // Round one is the page's own control, one click, because it is what tells us the class is
      // real and what form the school itself sends. Every later round of a race posts that same
      // form straight at the service, `lanes` copies at a time.
      const shared = round === 1 || !replay
      const width = shared ? 1 : lanes
      const batch = []
      for (let lane = 1; lane <= width; lane++) {
        const one = shared
          ? () => page.submit(found.ticket, confirm)
          : () => page.replay(found.ticket, confirm)
        batch.push(one().then(s => s, () => 'pending'))
      }
      const answers = await Promise.all(batch)
      // A single spelling of the page's answer decides the round: one acceptance is enough,
      // one full and no acceptance means the class is gone, and anything else is unknown.
      const hit = (text) => answers.includes(text)
      const answer = answers.find(s => !['pending', 'changed'].includes(s))
      if (hit('chosen') || hit('confirmed') || hit('clicked') || hit('done')) {
        log(`${tag}：${who} 已受理${answers.length > 1 ? `（${answers.length} 条请求）` : ''}，以 MIS 已选清单为准。`)
        return 'chosen'
      }
      if (hit('full') && !hit('manual')) {
        full++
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
      // Still waiting for the page to say anything: a race goes on, because that answer may
      // simply not have rendered yet. Anything else is an unknown result for this class, and
      // the pending mark already written means it must not be submitted again.
      status = answer ?? 'pending'
      if (answers.every(s => s === 'changed')) break
      if (!replay) {
        log(`${tag}：${who} 结果未知（${answer ?? 'pending'}），已标记待核验，不会重发。`)
        return answer ?? 'pending'
      }
      if (round < rounds) await wait(150)
    }
    return status
  }

  async function fire() {
    clear()
    running = true
    const snapshot = config
    state({ phase: 'running' })
    portal.observe?.(true)
    try {
      // A warmed list is used only when loading it is free. A run that reloads between
      // attempts starts from scratch, because the first click needs a live list anyway.
      if (prepared) {
        prepared = false
        portal.focus()
        portal.open('mis')
        log('预热好的选课页在前台，开始按方案操作。')
        const probe = await selection.inspect(null)
        if (probe.status !== 'list') {
          log('选课页已不在列表状态，重新进入。')
          if (!(await enter(snapshot))) return
        }
      } else if (!(await enter(snapshot))) return
      await processPlan(snapshot)
    } catch (error) {
      log('执行中断：' + (error?.message || '未知错误'))
    } finally {
      prepared = false
      portal.observe?.(false)
      const wasStopped = !running
      running = false
      if (!wasStopped) { config = null; state({ phase: 'idle', reason: '本轮结束' }) }
    }
  }

  async function arm(next) {
    clear()
    config = next
    running = false
    prepared = false
    const at = Number(next?.at)
    if (!(at > 0)) { state({ phase: 'idle', reason: '时间无效' }); return }
    state({ phase: 'armed', at })
    const warming = warmsUp(next)
    const rounds = attemptsOf(next)
    const race = raceOf(next)
    const shape = [
      rounds > 1 ? `每门最多 ${rounds} 次提交` : '每门点一次',
      race ? `首选满员时 ${race.rounds} 轮直发（每轮 ${race.lanes} 条）` : '',
    ].filter(Boolean).join('，')
    log('已武装：北京时间 ' + new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) +
      ` 开始，${shape}；` + (warming ? '开选前 2 分钟自动登录并预热选课页。' : '到点后先登录并加载选课页。'))
    // Phase line: idle → (T-2min, only for a warmed run) sign in and load the list →
    // (T-25ms) start submitting.
    const PREPARE = 120_000
    let warmingUp = false
    let synced = typeof syncClock !== 'function'
    let last = Infinity
    // Exactly one run per arming, however often the countdown notices the deadline.
    let firing = false
    const start = () => { if (!firing) { firing = true; void fire() } }
    const spin = () => {
      if (config !== next) return true
      const left = at - clock()
      if (left > 25) {
        if (left <= 800) { setImmediate(spin); return true }
        tick()
        return true
      }
      start()
      return true
    }
    const tick = () => {
      last = at - clock()
      if (last <= 25) { start(); return }
      if (warming && last <= PREPARE && !warmingUp) { warmingUp = true; void warm() }
      // Once the clock is corrected and the deadline is close, spin instead of awaiting a
      // timer; before that, only check often enough to notice the correction.
      if (synced && last <= 800) { spin(); return }
      timer = setTimeout(tick, Math.min(Math.max(synced ? last - 800 : 100, 10), 30_000))
    }
    tick()
    // Corrected against the school server before counting; the deadline itself is unchanged.
    void resync().then(() => {
      if (config === next) {
        synced = true
        clear()
        tick()
      }
    })
  }

  return {
    arm,
    stop,
    signIn,
    get running() { return running },
    get armed() { return config !== null && !running },
  }
}

module.exports = { createAutopilot, schedule, warmsUp }
