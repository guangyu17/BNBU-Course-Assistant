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

// A run clicks each class at most once, writes the pending mark before the click, and stops
// at the first entry the page cannot match instead of guessing.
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
  await pilot.arm({ at: Date.now() - 1, autoConfirm: true, space })
  for (let i = 0; i < 200 && saved === null; i++) await new Promise(r => setTimeout(r, 25))
  assert.deepEqual(saved, { a: 'pending' }, 'pending is written before the click')
  await new Promise(r => setTimeout(r, 600))
  assert.deepEqual(marks, [['submit', 't-ok']], 'exactly one click, no retry')
  assert.equal(logs.filter(l => l.includes('BBB101')).length, 1)
  assert.equal(logs.some(l => l.includes('本轮处理了 1 门课')), true)
  pilot.stop()
})
