import test from 'node:test'
import assert from 'node:assert/strict'
import { processPlan } from '../ui/schedule.ts'

// Local bridge only. A posted event releases the DOM before the result arrives.
function scenario(answers, actual, plan = [['A1','A2'],['B1'],['C1']], initial = {}) {
  const courses = plan.flat().map(id=>({id,code:id[0],section:id[1],title:'class '+id[0]}))
  const sent = [], lookups = [], events = []
  let active = true, live = 0, peak = 0, reads = 0, marks = initial
  const page = new EventTarget()
  globalThis.window = page
  page.desktop = {
    async inspect(target) {
      lookups.push(target)
      return {status:'ready',canPost:!answers[target.code+target.section][0].button,ticket:target.code+target.section+'-'+lookups.length}
    },
    async submit(ticket) {
      const id = ticket.split('-')[0]
      assert.equal(marks[id],'pending')
      sent.push(id)
      events.push('start '+id)
      peak = Math.max(peak,++live)
      const {result,delay=0,button=false} = answers[id].shift()
      if (!button) page.dispatchEvent(new CustomEvent('android-posted',{detail:ticket}))
      await new Promise(resolve=>setTimeout(resolve,delay))
      live--
      events.push('end '+id)
      return result
    },
    async readTimetable() { reads++; return actual }
  }
  const result = processPlan({confirm:true},{personal:{courses,plan},marks},()=>active,
    next=>{ marks=next;return true },()=>{})
  return {result,sent,lookups,events,stop:()=>{active=false},stats:()=>({peak,reads,marks})}
}

test('only a full primary promotes its backup',async()=>{
  const run = scenario({A1:[{result:'full',delay:20}],B1:[{result:'chosen'}],C1:[{result:'pending'}],A2:[{result:'chosen'}]})
  await run.result
  assert.deepEqual(run.sent,['A1','B1','C1','A2'])
  assert.deepEqual(run.stats(),{peak:3,reads:0,marks:{A1:'full',A2:'pending',B1:'pending',C1:'pending'}})
})

test('even an immediate full reply queues the backup behind all five first choices',async()=>{
  const run = scenario({
    A1:[{result:'full'}], A2:[{result:'chosen'}], B1:[{result:'chosen',delay:60}],
    C1:[{result:'chosen'}], D1:[{result:'chosen'}], E1:[{result:'chosen'}],
  },undefined,[['A1','A2'],['B1'],['C1'],['D1'],['E1']])
  await run.result
  assert.deepEqual(run.sent,['A1','B1','C1','D1','E1','A2'])
  assert.equal(run.stats().peak,5)
  assert.ok(run.events.indexOf('end B1')<run.events.indexOf('start A2'))
})

test('resuming a full primary keeps both backup ranks behind slower courses',async()=>{
  const run = scenario({
    A2:[{result:'full'}],A3:[{result:'chosen'}],B1:[{result:'full'}],B2:[{result:'chosen',delay:15}],
  },undefined,[['A1','A2','A3'],['B1','B2'],['C1','C2']],{A1:'full',C1:'pending'})
  await run.result
  assert.deepEqual(run.sent,['B1','A2','B2','A3'])
  assert.ok(run.events.indexOf('end B2')<run.events.indexOf('start A3'))
})

test('large plans keep a bounded first batch and complete all primaries before backups',async()=>{
  const ids = [...'ABCDEFG'].map(c=>c+'1')
  const answers = Object.fromEntries(ids.map(id=>[id,[{result:id==='A1'?'full':'chosen'}]]))
  const run = scenario({...answers,A2:[{result:'chosen'}]},undefined,[['A1','A2'],...ids.slice(1).map(id=>[id])])
  await run.result
  assert.equal(run.stats().peak,6)
  assert.deepEqual(run.sent,[...ids,'A2'])
  assert.ok(run.events.indexOf('end G1')<run.events.indexOf('start A2'))
})

test('one fresh timetable for missing receipts; skip a course already listed, only retry the other once',async()=>{
  const run = scenario({A1:[{result:'no-receipt'},{result:'full'}],B1:[{result:'no-receipt'}],C1:[{result:'pending'}]},
    {status:'ok',courses:[{code:'B',section:'1',title:'Other'}]})
  await run.result
  assert.deepEqual(run.sent,['A1','B1','C1','A1'])
  assert.equal(run.lookups.at(-1).retryOf,'A1-1')
  assert.equal(run.stats().reads,1)
  assert.equal(run.stats().marks.A1,'pending')
})

test('a failed timetable check never authorizes a second submission',async()=>{
  const run = scenario({A1:[{result:'no-receipt'}]},{status:'network'},[['A1','A2']])
  await run.result
  assert.deepEqual(run.sent,['A1'])
  assert.equal(run.stats().reads,1)
})

test('throttling stops further work, including a queued retry',async()=>{
  const run = scenario({A1:[{result:'unavailable'}],B1:[{result:'no-receipt',delay:10}],C1:[{result:'full'}]},
    undefined,[['A1'],['B1'],['C1','C2']])
  await run.result
  assert.deepEqual(run.sent,['A1','B1','C1'])
  assert.equal(run.stats().reads,0)
})

test('a leading dialog cannot delay unrelated direct forms',async()=>{
  const run = scenario({A1:[{result:'pending',button:true}],B1:[{result:'chosen',delay:20}],C1:[{result:'pending'}]})
  await run.result
  assert.deepEqual(run.sent,['B1','C1','A1'])
  assert.ok(run.events.indexOf('start A1')<run.events.indexOf('end B1'))
})

test('a web dialog retains the only highlight; stopping cancels unsent groups',async()=>{
  const run = scenario({A1:[{result:'full',button:true,delay:20}],B1:[{result:'chosen',button:true}]},undefined,[['A1'],['B1']])
  await new Promise(resolve=>setTimeout(resolve,5))
  run.stop()
  await run.result
  assert.deepEqual(run.sent,['A1'])
  assert.equal(run.stats().marks.A1,'pending')
})
