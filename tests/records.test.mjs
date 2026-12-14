import test from 'node:test'
import assert from 'node:assert/strict'
import {exampleSpace} from '../src/model.ts'
import {forecast,observeMarks,receipt,timetableConflicts,verify} from '../src/records.ts'

test('forecast overlays actual classes, includes one choice per group, and leaves the plan intact',()=>{
  const space = exampleSpace()
  const [first,second,other,,clashing] = space.courses
  const original = structuredClone(space)
  const {courses} = forecast(space,{},[clashing,other],{})
  assert.equal(courses.length,4)
  assert.equal(timetableConflicts(courses).size,2)
  const switched = forecast(space,{},[clashing,other],{[first.id]:second.id})
  assert.equal(timetableConflicts(switched.courses).size,0)
  assert.equal(forecast(space,{[first.id]:'full'},[],{}).groups[0].selected,second.id)
  assert.equal(forecast(space,{},[],{[first.id]:''}).courses.length,2)
  assert.equal(forecast(space,{},[second],{}).courses.length,3)
  assert.deepEqual(space,original)
})

test('only definitive outcomes or unambiguous matches in a new timetable confirm a class',()=>{
  const {courses} = exampleSpace()
  const [a,b] = courses
  const marks = {[a.id]:'pending'}
  const entries = observeMarks([],courses,marks,{},12,true)
  const before = new Set(entries)
  for (const status of ['clicked','confirmed','manual','pending']) assert.equal(receipt(entries,a.id,status)[0].result,'pending')
  assert.equal(receipt(entries,a.id,'changed').length,0)
  assert.equal(receipt(entries,a.id,'full')[0].result,'failed')
  assert.equal(receipt(entries,a.id,'chosen')[0].result,'success')
  for (const actual of [[],[b],[{...a,section:''}],[{...a,code:'OTHER'}],[a,a]]) {
    assert.equal(verify(entries,{courses:actual},before)[0].result,'pending')
  }
  assert.equal(verify(entries,{courses:[a]},before)[0].result,'success')
  const released = observeMarks(entries,courses,{},marks,13,false)
  const retried = observeMarks(released,courses,marks,{},14,false)
  assert.deepEqual(retried.map(e=>[e.at,e.active]),[[14,true],[12,false]])
  assert.deepEqual(verify(retried,{courses:[a]},before).map(e=>e.result),['pending','pending'])
  const full = observeMarks(retried,courses,{[a.id]:'full'},marks,15,true)
  assert.equal(full[0].result,'failed')
  assert.equal(full[0].at,14)
  assert.equal(verify(full,{courses:[a]},new Set(full))[0].result,'failed')
})

test('restarting or releasing marks cannot erase real history or reclassify older attempts',()=>{
  const {courses} = exampleSpace()
  const first = courses[0]
  const marks = {[first.id]:'pending'}
  const old = observeMarks([],courses,marks,{},0,false)
  assert.equal(old[0].at,0)
  const verified = verify(old,{courses:[first]},new Set(old))
  const restored = observeMarks(verified,courses,marks,{},0,false)
  assert.deepEqual(restored,verified)
  const released = observeMarks(restored,courses,{},marks,200,false)
  first.title = 'renamed'
  assert.equal(released[0].result,'success')
  assert.notEqual(released[0].course.title,first.title)
})
