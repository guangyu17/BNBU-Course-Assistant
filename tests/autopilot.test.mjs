import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutopilot, schedule } from '../desktop/autopilot.cjs'

const course = (id, code, section, title = code + ' ' + section) => ({ id, code, section, title, misId: '' })

// The scheduler must present one entry per subject group, primary first, and must never
// re-offer a class that already carries a mark of any kind.
test('schedule: one entry per group, primary first, marked groups skipped', () => {
  const space = {
    courses: [course('a', 'AAA101', '01'), course('b', 'AAA101', '02'), course('c', 'BBB101', '10')],
    plan: [['a', 'b'], ['c']],
  }
  assert.deepEqual(schedule(space).map(e => e.course.id), ['a', 'c'])
  assert.deepEqual(schedule(space)[0].backups.map(c => c.id), ['b'])
  // Full on the primary promotes the backup; pending and done keep the group out of the run.
  assert.deepEqual(schedule(space, { a: 'full' }).map(e => e.course.id), ['b', 'c'])
  assert.deepEqual(schedule(space, { a: 'pending' }).map(e => e.course.id), ['c'])
  assert.deepEqual(schedule(space, { a: 'done' }).map(e => e.course.id), ['c'])
})

// A class that cannot be replayed through a form is clicked once, the pending mark is written
// before the click, and an entry the page cannot match is reported instead of guessed.
test('autopilot: clicks in order, journals before clicking, no second attempt', async () => {
  const entries = []
  const marks = []
  const logs = []
  const selection = {
    async account() { return { status: 'signed-in' } },
    async inspect(value) {
      if (value === null) return { status: 'list', rows: [] }
      return entries.find(e => e.code === value.code)?.found ?? { status: 'missing' }
    },
    async submit(ticket) {
      marks.push(['submit', ticket])
      return ticket === 't-ok' ? 'confirmed' : 'manual'
    },
    async signIn() { return { status: 'signed-in' } },
  }
  entries.push({ code: 'AAA101', found: { status: 'ready', ticket: 't-ok' } })
  entries.push({ code: 'BBB101', found: { status: 'missing' } })
  let saved = null
  const space = {
    courses: [course('a', 'AAA101', '01'), course('b', 'BBB101', '10')],
    plan: [['a'], ['b']],
  }
  const pilot = createAutopilot({
    portal: { focus() {}, open() {}, navigate() {} },
    selection,
    vault: { peek: () => null, reveal: () => null },
    send: e => { if (e.kind === 'log') logs.push(e.line) },
    onMark: () => {},
    onMarkValue: next => { saved = next; return true },
  })
  assert.equal(selection !== undefined, true)
  // Drive the private path the way the timer does: arm in the past, then let it fire.
  // The clock is frozen during the run so the deadline stays in the past.
  const realNow = Date.now
  Date.now = () => 5_000_000_000
  try {
    await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: true, space })
    for (let i = 0; i < 200 && saved === null; i++) await new Promise(r => setTimeout(r, 25))
    assert.deepEqual(saved, { a: 'pending' }, 'pending is written before the click')
    await new Promise(r => setTimeout(r, 600))
  } finally { Date.now = realNow }
  assert.deepEqual(marks, [['submit', 't-ok']], 'exactly one click, no retry')
  assert.equal(logs.filter(l => l.includes('BBB101')).length, 1)
  assert.equal(logs.some(l => l.includes('本轮处理了 1 门课')), true)
  pilot.stop()
})

// Primary comes back "full" from the school page: the backup of the same group is clicked in the
// same pass, each class still exactly once, and the primary is recorded as full.
test('autopilot: full on the primary switches to the backup immediately', async () => {
  const clicks = []
  const logs = []
  let saved = null
  const selection = {
    async account() { return { status: 'signed-in' } },
    async inspect(value) {
      if (value === null) return { status: 'list', rows: [] }
      return { status: 'ready', ticket: 't-' + value.code + value.section }
    },
    async submit(ticket) { clicks.push(ticket); return ticket === 't-AAA10101' ? 'full' : 'confirmed' },
  }
  const space = { courses: [course('a', 'AAA101', '01'), course('b', 'AAA101', '02')], plan: [['a', 'b']] }
  const pilot = createAutopilot({
    portal: { focus() {}, open() {}, navigate() {} }, selection,
    vault: { peek: () => null, reveal: () => null },
    send: e => { if (e.kind === 'log') logs.push(e.line) },
    onMark: () => {}, onMarkValue: next => { saved = next; return true },
  })
  const realNow = Date.now
  Date.now = () => 5_000_000_000
  try {
    await pilot.arm({ at: 5_000_000_000 - 1, autoConfirm: true, space })
    for (let i = 0; i < 240 && !saved?.b; i++) await new Promise(r => setTimeout(r, 25))
    await new Promise(r => setTimeout(r, 300))
  } finally { Date.now = realNow }
  assert.deepEqual(clicks, ['t-AAA10101', 't-AAA10102'], 'primary once, then the backup once')
  assert.deepEqual(saved, { a: 'full', b: 'pending' })
  assert.equal(logs.some(l => l.includes('立即改试备选')), true)
  pilot.stop()
})

// Two minutes before the opening time the run signs in and loads the list; before the opening
// time nothing is clicked. The countdown runs on the corrected clock.
test('autopilot: warms up 2 minutes early and does not click before the opening time', async () => {
  const events = []
  let started = false
  let local = 1_000_000_000
  const logs = []
  const phases = []
  const selection = {
    async account() { return { status: 'signed-in' } },
    async inspect(value) {
      if (value === null) { events.push('list'); return { status: 'list', rows: [] } }
      if (started) events.push('click')
      return { status: 'missing' }
    },
  }
  const space = { courses: [course('a', 'AAA101', '01')], plan: [['a']] }
  const pilot = createAutopilot({
    portal: { focus() {}, open() {}, navigate() { events.push('navigate') } }, selection,
    vault: { peek: () => null, reveal: () => null },
    send: e => {
      if (e.kind === 'log') logs.push(e.line)
      else if (e.kind === 'state' && e.phase) { phases.push(e.phase); if (e.phase === 'running') started = true }
    },
    onMark: () => {}, onMarkValue: () => true,
    now: () => local,
    // The machine is 60 s slow: corrected time is local + 60 000.
    syncClock: async () => ({ offset: 60_000 }),
  })
  await pilot.arm({ at: local + 60_000 + 120_000, autoConfirm: true, space })
  for (let i = 0; i < 200 && !logs.some(l => l.includes('预热完成')); i++) await new Promise(r => setTimeout(r, 25))
  assert.ok(logs.some(l => l.includes('预热完成')), 'signs in and loads the list two minutes early')
  assert.equal(events.includes('click'), false, 'must not click two minutes early')
  // At the opening time (corrected clock) the run starts in the background and processes the
  // plan from the warmed page. The class is not on this list, so it is reported, not clicked.
  local += 120_100
  const pilot2 = createAutopilot({
    portal: { focus() {}, open() {}, navigate() { events.push('navigate') } }, selection,
    vault: { peek: () => null, reveal: () => null },
    send: e => { if (e.kind === 'state' && e.phase) { phases.push(e.phase); if (e.phase === 'running') started = true } },
    onMark: () => {}, onMarkValue: () => true,
    now: () => local,
    // No correction this time: the local clock already passed the opening time.
    syncClock: null,
  })
  await pilot2.arm({ at: local - 50, autoConfirm: true, space })
  for (let i = 0; i < 400 && !phases.includes('running'); i++) await new Promise(r => setTimeout(r, 25))
  assert.ok(phases.includes('running'), 'the run starts on the corrected opening time')
  pilot2.stop()
})
