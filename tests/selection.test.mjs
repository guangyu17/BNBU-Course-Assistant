import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCourses, planCsv } from '../src/import.ts'
import { emptySpace, exampleSpace, expand, freshWorkspace } from '../src/model.ts'
import { include, queue } from '../src/plan.ts'
import { simulate, stats } from '../src/simulation.ts'
import driver from '../desktop/selection.cjs'

const legacy = 'courseId,electiveTypeId,courseName\n007,007_type,Seminar (0001)\n008,008_type,Seminar (0002)\n009,009_type,Music (1001)\n010,wrong,Invalid'
test('legacy import: internal id is never substituted for a visible course code',()=>{
  const {courses, skipped}=parseCourses(legacy)
  assert.equal(skipped,1)
  const space = include(emptySpace(),courses)
  assert.equal(space.plan.length,2)
  assert.equal(courses[0].misId,'007')
  assert.equal(courses[0].code,'')
  assert.equal(courses[0].section,'0001')
  assert.equal(courses[0].title,'Seminar')
  assert.deepEqual(include(space,parseCourses(legacy).courses).plan,space.plan)
  assert.throws(()=>parseCourses('username,password\nbad,bad'),/账号/)
})
test('legacy rows survive CSV round trip, and a visible row cannot duplicate a pending class',()=>{
  const {courses}=parseCourses(legacy)
  const space = include(emptySpace(),courses)
  const exported = parseCourses(planCsv(expand(space))).courses
  assert.deepEqual(exported.map(c=>c.misId),['007','008','009'])
  const page = courses.map(c=>({...c,id:crypto.randomUUID(),code:c.title==='Seminar'?'LAB101':'MUS101'}))
  const merged = include(space,page)
  assert.equal(merged.courses.length,3)
  assert.equal(merged.plan.length,2)
  assert.equal(merged.courses[0].code,'LAB101')
  const marks = {[courses[0].id]:'pending'}
  const locked = include(space,page,marks)
  assert.equal(locked.plan.length,2)
  assert.equal(locked.courses.length,3)
  assert.equal(queue(locked,marks)[0].next,undefined)
})
test('pending blocks all alternatives; full unlocks next; simulation never changes personal queue',()=>{
  const w = freshWorkspace()
  const data = parseCourses('课程名称,课程代码,班次\n课一,AAA101,01\n课二,BBB101,10\n课一,AAA101,02').courses
  const space = include(w.personal,data)
  const first = data[0].id
  for (const status of ['done','pending']) {
    assert.equal(queue(space,{[first]:status})[0].next,undefined)
    assert.equal(queue(space,{[first]:status})[1].next.id,data[1].id)
  }
  assert.equal(queue(space,{[first]:'full'})[0].next.id,data[2].id)
  const updated = include(space,[{...data[0],title:'replacement'}],{[first]:'pending'})
  assert.equal(updated.courses[0].title,'课一')
  assert.equal(w.example.history.length,0)
})
test('offline batch: all primaries before first verification, then backups; only one acceptance per course',()=>{
  const demo = exampleSpace()
  const frames = [...simulate({groups:expand(demo),settings:demo.settings})]
  const verify = frames.find(r=>r.phase==='verifying')
  assert.deepEqual(verify.receipts.map(r=>[r.status,r.count]),[['pending',100],['pending',100],['pending',100]])
  assert.deepEqual(stats(frames.at(-1)),{chosen:3,backups:1,attempts:400,duplicates:297})
  const lost = [...simulate({groups:expand(demo),settings:{...demo.settings,scenario:'offline'}})].at(-1)
  assert.ok(lost.receipts.every(r=>r.status==='unknown'))
  assert.equal(lost.receipts.length,3)
})
test('one-use review is bound to same page, and cannot be replayed after navigation or failure',async()=>{
  let count=0
  const wc = { async executeJavaScriptInIsolatedWorld(world,[script]) {
    assert.equal(world,1008)
    if(script.code.includes(')("locate",')) return {status:'ready',info:{code:'ABC101',section:'01'}}
    count++
    throw Error('navigation')
  }}
  const controller = driver.selectionController(()=>wc)
  const course={code:'ABC101',section:'01'}
  assert.equal((await controller.inspect({code:'ABC101'})).status,'invalid')
  const a = await controller.inspect(course)
  controller.invalidate()
  assert.equal(await controller.submit(a.ticket,false),'changed')
  const b = await controller.inspect(course)
  assert.deepEqual(await Promise.all([controller.submit(b.ticket,false),controller.submit(b.ticket,false)]),['pending','changed'])
  assert.equal(count,1)
  assert.equal((await controller.inspect(course)).status,'held')
  controller.release(course)
  assert.equal((await controller.inspect(course)).status,'ready')
})
test('same-page direct replies and retries remain bound to their original class',async()=>{
  const slow = Promise.withResolvers()
  const bodies = []
  const wc = {
    async executeJavaScriptInIsolatedWorld(world,[{code}]) {
      const [op,args] = JSON.parse('['+code.slice(code.lastIndexOf(')("')+2,-1)+']')
      if (op==='locate') return {status:'ready',info:args.course}
      assert.equal(op,'direct')
      return {status:'form',body:'id='+args.course.code+'&electiveTypeId=X'}
    },
    session:{async fetch(url,{body}) {
      bodies.push(body.toString())
      if (bodies.length===1) return slow.promise
      return new Response('选课成功')
    }},
  }
  const controller = driver.selectionController(()=>wc)
  const a = await controller.inspect({code:'A',section:'01'})
  const posted = Promise.withResolvers()
  const first = controller.submit(a.ticket,true,true,posted.resolve)
  await posted.promise
  const b = await controller.inspect({code:'B',section:'02'})
  assert.equal(await controller.submit(b.ticket,true,true,()=>{}),'chosen')
  slow.resolve(new Response('名额已满'))
  assert.equal(await first,'full')
  assert.equal(await controller.replay(a.ticket,true),'chosen')
  assert.deepEqual(bodies,['id=A&electiveTypeId=X','id=B&electiveTypeId=X','id=A&electiveTypeId=X'])
  controller.finishWave()
  assert.equal(await controller.replay(a.ticket,true),'changed')
  assert.equal(await controller.replay(b.ticket,true),'changed')
})
