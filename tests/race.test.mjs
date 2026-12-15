import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutopilot, schedule } from '../desktop/autopilot.cjs'

// Minimal fake selection. Every class resolves to a ready ticket, so the run always reaches the
// submission path. `answer` decides what the page's own click reports, `lane` what a replay
// reports, and `when` lets a test change the page between reloads.
function harness({ answer = () => 'full', lane = () => 'full', marks = {}, when = { loads: 0 }, spare = 0, button = '', mainOnly = '' } = {}) {
  const clicks = []
  const replays = []
  const logs = []
  const navigations = []
  let saved = marks
  // One page's worth of controller. A parallel run asks for extras and gets a fresh one each,
  // all reporting into the same arrays, so the test can see which page did what.
  const page = (name = 'main') => ({
    async account() { return { status: 'signed-in' } },
    async inspect(value) {
      if (value === null) { when.loads++; return { status: 'list', rows: [] } }
      when.reads = (when.reads ?? 0) + 1
      if (mainOnly && name !== 'main' && mainOnly === value.code) return {status:'missing'}
      return { status: 'ready', ticket: 't-' + value.code + value.section, canPost: button !== value.code }
    },
    async submit(ticket, autoConfirm, direct, posted) {
      clicks.push([ticket, autoConfirm, name])
      if (direct && (!button || !ticket.startsWith('t-' + button))) posted?.()
      return answer(ticket)
    },
    async replay(ticket, autoConfirm) {
      replays.push([ticket, autoConfirm, name])
      return lane(ticket)
    },
    async signIn() { return { status: 'signed-in' } },
  })
  const selection = page('main')
  const workers = Array.from({ length: spare }, (_, i) => {
    const pages = page('spare' + (i + 1))
    return { selection: pages, open: async () => { when.opened = (when.opened ?? 0) + 1; return true } }
  })
  const pilot = createAutopilot({
    portal: {
      focus() {}, open() {}, navigate: url => navigations.push(url),
      spares: count => workers.slice(0, count),
    },
    selection,
    vault: { peek: () => null, reveal: () => null },
    send: e => { if (e.kind === 'log') logs.push(e.line) },
    onMark: () => {},
    onMarkValue: next => { saved = next; return true },
    now: () => 5_000_000_000,
  })
  return { pilot, clicks, replays, logs, navigations, marks: () => saved, when }
}

const course = (id, code, section) => ({ id, code, section, title: code + ' ' + section, misId: '' })
const tick = ms => new Promise(r => setTimeout(r, ms))
const until = async (check, tries = 400) => { for (let i = 0; i < tries; i++) { if (check()) return true; await tick(25) } return false }

test('wave: a category opened only on the main page is located there before submission', async () => {
  const {pilot,clicks,when} = harness({spare:1,mainOnly:'B',answer:()=> 'chosen'})
  const plan = [['A1'],['B1','B2']]
  const space = {plan,courses:plan.flat().map(id=>course(id,id[0],id[1]))}
  await pilot.arm({at:5_000_000_000-1,space,pages:2})
  assert.ok(await until(()=>!pilot.running,40))
  assert.equal(when.reads,3)
  assert.deepEqual(clicks.map(([t,,page])=>[t,page]),[['t-A1','main'],['t-B1','main']])
})

test('wave: direct forms start before a leading page dialog, even on one page', async () => {
  const slow = Promise.withResolvers()
  const {pilot,clicks} = harness({button:'A',answer:t=>t==='t-B1'?slow.promise:'chosen'})
  const plan = [['A1'],['B1'],['C1']]
  const space = {plan,courses:plan.flat().map(id=>course(id,id[0],id[1]))}
  await pilot.arm({at:5_000_000_000-1,space})
  try {
    assert.ok(await until(()=>clicks.length===3,40))
    assert.deepEqual(clicks.map(([t])=>t),['t-B1','t-C1','t-A1'])
  } finally {
    slow.resolve('chosen')
    pilot.stop()
  }
})

for (const pages of [1,2,4]) test('wave: five direct primaries overlap on '+pages+' page(s); backups wait for the slowest reply', async () => {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const {pilot,clicks,marks} = harness({spare:pages-1,answer: ticket=>{
    if (ticket === 't-B1') return first.promise
    if (ticket === 't-B2') return second.promise
    return ticket==='t-A1' || ticket==='t-A2' ? 'full' : 'chosen'
  }})
  const plan = [['A1','A2','A3'],['B1','B2'],['C1'],['D1'],['E1']]
  const space = {plan,courses:plan.flat().map(id=>course(id,id[0],id[1]))}
  await pilot.arm({at:5_000_000_000-1,space,pages})
  try {
    assert.ok(await until(()=>clicks.length>=5,40))
    assert.deepEqual(clicks.map(([t])=>t).sort(), ['t-A1','t-B1','t-C1','t-D1','t-E1'])
    first.resolve('full')
    assert.ok(await until(()=>clicks.length>=7,40))
    assert.deepEqual(clicks.slice(5).map(([t])=>t).sort(), ['t-A2','t-B2'])
    second.resolve('chosen')
    assert.ok(await until(()=>!pilot.running,40))
    assert.equal(clicks[7][0],'t-A3')
    assert.equal(marks().A2,'full')
    assert.equal(marks().B2,'pending')
  } finally {
    pilot.stop()
    first.resolve('pending')
    second.resolve('pending')
  }
})

test('wave: prior full stays in the backup round and a mixed result never promotes', async () => {
  let n = 0
  const {pilot,clicks,marks} = harness({answer:t=>t==='t-A2'?'chosen':'full',lane:()=>++n===1?'full':'pending'})
  const plan = [['A1','A2'],['B1','B2'],['C1','C2']]
  const space = {plan,courses:plan.flat().map(id=>course(id,id[0],id[1]))}
  await pilot.arm({at:5_000_000_000-1,space,marks:{A1:'full',C1:'pending'},race:{enabled:true,rounds:2,lanes:2}})
  assert.ok(await until(()=>!pilot.running,40))
  assert.deepEqual(clicks.map(([t])=>t),['t-B1','t-A2'])
  assert.equal(marks().B1,'pending')
})

test('schedule: groups without both code and section take the direct path', () => {
  const space = {
    courses: [course('a', 'AAA101', '01'), course('b', '', ''), course('c', 'CCC101', '')],
    plan: [['a'], ['b'], ['c']],
  }
  const entries = schedule(space)
  assert.deepEqual(entries.map(e => e.course.id), ['a', 'b', 'c'])
  assert.equal(entries[0].direct, false, 'a full code and section can still be raced')
  assert.equal(entries[1].direct, true)
  assert.equal(entries[2].direct, true, 'a missing section cannot be posted directly')
})

test('unconfirmed first response is not submitted again or passed to a backup', async () => {
  const {pilot,clicks,replays,marks,logs} = harness({answer:()=>'pending'})
  const space = {courses:[course('a','AAA101','01'),course('b','AAA101','02')],plan:[['a','b']]}
  await pilot.arm({at:5_000_000_000 - 1,space,race:{enabled:true,rounds:100,lanes:3}})
  await until(()=>logs.some(l=>l.includes('本轮')))
  assert.equal(clicks.length,1)
  assert.equal(replays.length,0)
  assert.deepEqual(marks(),{a:'pending'})
  pilot.stop()
})

test('race: primary rounds alone until full, then one pass turns to the backup', async () => {
  const { pilot, clicks, replays, logs, marks, navigations } = harness()
  const space = {
    courses: [course('a', 'AAA101', '01'), course('b', 'AAA101', '02')],
    plan: [['a', 'b']],
  }
  await pilot.arm({
    at: 5_000_000_000 - 1, autoConfirm: true, space, retries: 1,
    race: { enabled: true, rounds: 3, lanes: 2 },
  })
  await until(() => logs.some(l => l.includes('本轮处理了')))
  await tick(1200)
  pilot.stop()
  // The first round of the primary is the page's own click; rounds two and three replay the
  // form two lanes each, so a round costs two requests instead of a list reload.
  assert.deepEqual(clicks.map(([t]) => t), ['t-AAA10101', 't-AAA10102'])
  assert.equal(replays.length, 8, 'two replayed rounds × two lanes, for the primary and again for the backup')
  assert.equal(replays.filter(([t]) => t === 't-AAA10101').length, 4, 'the primary ran its whole plan first')
  assert.deepEqual(marks(), { a: 'full', b: 'full' })
  assert.equal(logs.some(l => l.includes('第 3/3 轮')), true)
  assert.equal(logs.some(l => l.includes('第 1 备选')), true)
  assert.equal(navigations.filter(u => String(u).includes('elective.do')).length, 1, 'replays never reload')
})

test('race: a dialog is confirmed exactly when the run itself confirms', async () => {
  // There is one switch, not two: `autoConfirm` decides for the first click and every replay.
  // A race payload carries no confirm of its own, so this must hold both ways.
  for (const autoConfirm of [true, false]) {
    const { pilot, clicks, replays, logs } = harness()
    const space = { courses: [course('a', 'AAA101', '01')], plan: [['a']] }
    await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm, space, retries: 1,
      race: { enabled: true, rounds: 3, lanes: 1 } })
    await until(() => logs.some(l => l.includes('本轮处理了')))
    await tick(900)
    pilot.stop()
    assert.equal(clicks.length, 1)
    assert.equal(clicks[0][1], autoConfirm, `first click follows autoConfirm=${autoConfirm}`)
    assert.equal(replays.length, 2, 'two replayed rounds')
    assert.equal(replays.every(([, c]) => c === autoConfirm), true,
      `every replay follows autoConfirm=${autoConfirm}`)
  }
})

test('race: an accepted replay stops the loop without a backup', async () => {  const { pilot, clicks, replays, logs } = harness({ lane: () => 'chosen' })
  const space = { courses: [course('a', 'AAA101', '01'), course('b', 'AAA101', '02')], plan: [['a', 'b']] }
  await pilot.arm({
    at: 5_000_000_000 - 1, autoConfirm: true, space, retries: 1,
    race: { enabled: true, rounds: 5, lanes: 3 },
  })
  await until(() => logs.some(l => l.includes('本轮处理了')))
  await tick(900)
  pilot.stop()
  // One click (back "full"), then exactly one replayed round of three lanes that succeeds.
  assert.deepEqual(clicks.map(([t]) => t), ['t-AAA10101'], 'the backup is never reached')
  assert.equal(replays.length, 3)
})

test('race: rounds are capped by the configured limit', async () => {
  const { pilot, clicks, replays, logs } = harness()
  const space = { courses: [course('a', 'AAA101', '01')], plan: [['a']] }
  await pilot.arm({
    at: 5_000_000_000 - 1, autoConfirm: true, space, retries: 1,
    race: { enabled: true, rounds: 4, lanes: 1 },
  })
  await until(() => logs.some(l => l.includes('本轮处理了')))
  await tick(900)
  pilot.stop()
  assert.equal(clicks.length, 1, 'round one is the click')
  assert.equal(replays.length, 3, 'the remaining rounds replay, no more')
})

test('race: a class without a section falls back to single clicks', async () => {
  const { pilot, clicks, replays, logs } = harness()
  const space = { courses: [course('b', '', '')], plan: [['b']] }
  await pilot.arm({
    at: 5_000_000_000 - 1, autoConfirm: true, space, retries: 1,
    race: { enabled: true, rounds: 10, lanes: 3 },
  })
  await until(() => logs.some(l => l.includes('本轮')))
  await tick(900)
  pilot.stop()
  assert.equal(clicks.length, 1, 'one click; the page said full and there is no form to replay')
  assert.equal(replays.length, 0, 'nothing to replay without a form that names the class')
})

test('retry: a located class is clicked again after the list reloads', async () => {
  let n = 0
  const when = { loads: 0 }
  const { pilot, clicks, logs, marks } = harness({ answer: () => (++n === 1 ? 'full' : 'clicked'), when })
  const space = { courses: [course('a', 'AAA101', '01')], plan: [['a']] }
  await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: false, space, retries: 3, race: { enabled: false } })
  await until(() => logs.some(l => l.includes('本轮')))
  await tick(400)
  pilot.stop()
  // First answer is "full", so the reload route loads the list again, reads the row again and
  // clicks once more. The second answer is "clicked": the click went through and nothing said
  // how it ended, so the class stays pending and is never submitted a third time.
  assert.deepEqual(clicks.map(([t, c]) => [t, c]), [['t-AAA10101', false], ['t-AAA10101', false]])
  assert.equal(marks().a, 'pending')
  assert.equal(when.reads >= 2, true, 'the row was read again before the second click')
})

test('retry: an unknown answer ends the class without a retry storm', async () => {
  const { pilot, clicks, logs } = harness({ answer: () => 'manual' })
  const space = { courses: [course('b', '', '')], plan: [['b']] }
  await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: false, space, retries: 100, race: { enabled: false } })
  await until(() => logs.some(l => l.includes('本轮')))
  await tick(400)
  pilot.stop()
  assert.equal(clicks.length, 1, 'one submission, then the class is handed back')
  assert.equal(clicks[0][1], false)
})

test('retry: full on every attempt ends as full, not unknown', async () => {
  const { pilot, clicks, logs, marks } = harness({ answer: () => 'full' })
  const space = { courses: [course('a', 'AAA101', '01')], plan: [['a']] }
  await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: false, space, retries: 3, race: { enabled: false } })
  await until(() => logs.some(l => l.includes('本轮')))
  await tick(1400)
  pilot.stop()
  assert.equal(clicks.length, 3, 'each attempt clicks once')
  assert.equal(marks().a, 'full')
  assert.equal(logs.filter(l => l.includes('提示已满员')).length >= 3, true)
})

test('parallel: two groups run at once on two pages, and one click never waits for the other', async () => {
  // Both groups stay full, so each page walks its own group to the end without help. The spare
  // page must be opened once, and the two clicks must land on different pages.
  const { pilot, clicks, logs, when } = harness({ spare: 1 })
  const space = {
    courses: [course('a', 'AAA101', '01'), course('b', 'BBB101', '01')],
    plan: [['a'], ['b']],
  }
  await pilot.arm({
    at: 5_000_000_000 - 1, autoConfirm: true, space, retries: 1, pages: 2,
    race: { enabled: false },
  })
  await until(() => logs.some(l => l.includes('本轮处理了')))
  await tick(600)
  pilot.stop()
  assert.equal(when.opened, 1, 'the spare page was opened for the run')
  assert.equal(logs.some(l => l.includes('并行处理')), true)
  assert.equal(clicks.length, 2, 'one click per group, no extra passes')
  const pages = new Set(clicks.map(([, , name]) => name))
  assert.equal(pages.size, 2, 'the two groups were handled on different pages')
  assert.deepEqual(pages, new Set(['main', 'spare1']))
  assert.equal(clicks.every(([, confirm]) => confirm === true), true, 'each page confirmed its own click')
})

test('parallel: a single page is used when the plan asks for one', async () => {
  const { pilot, clicks, logs, when } = harness({ spare: 1 })
  const space = { courses: [course('a', 'AAA101', '01'), course('b', 'BBB101', '01')], plan: [['a'], ['b']] }
  await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: false, space, retries: 1, pages: 1, race: { enabled: false } })
  await until(() => logs.some(l => l.includes('本轮处理了')))
  await tick(400)
  pilot.stop()
  assert.equal(when.opened ?? 0, 0, 'no spare page for a one-page run')
  assert.equal(clicks.every(([, , name]) => name === 'main'), true)
})
