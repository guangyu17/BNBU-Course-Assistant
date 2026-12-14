import { expand, normalize, overlaps, type Course, type Space, type Workspace } from './model.ts'
import type { TimetableCourse } from './desktop.d.ts'

export type Snapshot = { at: number; term: string; courses: TimetableCourse[] }
export type Result = 'success' | 'failed' | 'pending'
export type Entry = {
  course: Pick<Course, 'id' | 'title' | 'section' | 'code'>
  at: number
  active: boolean
  result: Result
  detail: string
}
export type Book = { entries: Entry[]; snapshot: Snapshot | null }
type Marks = Workspace['marks']

// Only a newly read personal timetable can confirm a pending attempt. A missing
// class is inconclusive: the timetable may lag or belong to a different term.
function matches(course: Entry['course'] | TimetableCourse, actual: TimetableCourse) {
  if (!course.section || normalize(course.section) !== normalize(actual.section)) return false
  if (course.code && actual.code) return normalize(course.code) === normalize(actual.code)
  return !!course.title && normalize(course.title) === normalize(actual.title)
}

export function observeMarks(entries: Entry[], courses: Course[], marks: Marks, previous: Marks, at: number, running: boolean) {
  const next = entries.map(e => e.active && !marks[e.course.id] ? {...e, active:false} : e)
  for (const {id, title, code, section} of courses) {
    const mark = marks[id]
    if (!mark || mark === previous[id]) continue
    const index = next.findIndex(e => e.active && e.course.id === id)
    if (index >= 0 && !at && mark === 'pending') continue
    const result = mark === 'done' ? 'success' : mark === 'full' ? 'failed' : 'pending'
    const detail = mark === 'done' ? '本机核验 · 已选上' :
      mark === 'full' ? (running ? 'MIS 提示满员' : '本机核验 · 已满员') : '等待 MIS 课表或人工核验'
    if (index >= 0) {
      if (next[index].result !== result) next[index] = {...next[index], result, detail}
    } else next.unshift({course:{id, title, code, section}, at, active:true, result, detail})
  }
  return next
}

export function receipt(entries: Entry[], id: string, status: string) {
  const index = entries.findIndex(e => e.active && e.course.id === id)
  if (index < 0) return entries
  // A rejected ticket never reached the submit button.
  if (['changed','invalid','inactive','ambiguous','missing','blocked','held','category','busy'].includes(status)) {
    return entries.filter((_,i) => i !== index)
  }
  if (status !== 'chosen' && status !== 'full') return entries
  const next = entries.slice()
  next[index] = status === 'chosen' ? {...next[index], result:'success', detail:'MIS 提示已选上'} :
    {...next[index], result:'failed', detail:'MIS 提示满员'}
  return next
}

export function verify(entries: Entry[], snapshot: Snapshot, pending: Set<Entry>) {
  return entries.map(e => {
    if (!e.active || e.result !== 'pending' || !pending.has(e)) return e
    const found = snapshot.courses.filter(c => matches(e.course, c))
    if (found.length !== 1) return e
    if (entries.some(other => other !== e && other.active && matches(other.course, found[0]))) return e
    return {...e, result:'success' as const, detail:'MIS 个人课表已收录'}
  })
}

export type DisplayCourse = TimetableCourse & { planned?: boolean }
export function forecast(space: Space, marks: Marks, actual: TimetableCourse[], choices: Record<string,string>) {
  const courses: DisplayCourse[] = [...actual]
  const groups = expand(space).map(group => {
    const key = group[0].id
    const enrolled = group.find(c => actual.some(a => matches(c,a)))
    const preferred = enrolled || group.find(c => marks[c.id] === 'done') ||
      group.find(c => marks[c.id] === 'pending') || group.find(c => marks[c.id] !== 'full')
    const selected = enrolled?.id ?? choices[key] ?? preferred?.id ?? ''
    const course = group.find(c => c.id === selected)
    if (course && !enrolled) courses.push({...course, planned:true})
    return {key, group, selected, enrolled}
  })
  return {groups, courses}
}

export function timetableConflicts(courses: DisplayCourse[]) {
  const conflicts = new Set<DisplayCourse>()
  for (const [i,course] of courses.entries()) {
    for (const other of courses.slice(i+1)) {
      if (course.slots.some(a => other.slots.some(b => overlaps(a,b)))) {
        conflicts.add(course)
        conflicts.add(other)
      }
    }
  }
  return conflicts
}
