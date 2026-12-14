import { addToPlan, expand, identity, normalize, subject, type Course, type Space, type Workspace } from './model.ts'
import { mergeCourses } from './import.ts'

// The course library and the plan are updated together. A batch may contain several classes per subject.
export function include(space: Space, input: Course[], marks: Workspace['marks'] = {}) {
  const unique = new Map(input.map(c => [identity(c), c]))
  const { courses, added } = mergeCourses(space.courses, [...unique.values()], marks)
  const byId = new Map(courses.map(c => [c.id,c]))
  // Keep legacy rows without a displayed code alongside a known class of the same subject.
  const titles = new Map<string,string>()
  for (const c of courses) {
    if (!c.code) continue
    const title = normalize(c.title)
    const code = subject(c)
    titles.set(title, titles.has(title) && titles.get(title) !== code ? '' : code)
  }
  const grouped = new Map<string,string[]>()
  for (const id of [...space.plan.flat(), ...added.map(c=>c.id)]) {
    const c = byId.get(id)!
    const key = (!c.code && titles.get(normalize(c.title))) || subject(c)
    const group = grouped.get(key)
    if (group) group.push(id)
    else grouped.set(key,[id])
  }
  return { ...space, courses, plan:[...grouped.values()] }
}

export function queue(space: Space, marks: Workspace['marks']) {
  return expand(space).map(group => {
    const decided = group.find(c => marks[c.id] === 'done' || marks[c.id] === 'pending')
    return { group, next: decided ? undefined : group.find(c => !marks[c.id]) }
  })
}

export function editCourse(space: Space, c: Course) {
  const original = space.courses.find(item => item.id === c.id)!
  const courses = space.courses.map(item => item.id === c.id ? c : item)
  if (subject(original) === subject(c)) return { ...space, courses }
  const plan = space.plan.map(group => group.filter(id => id !== c.id)).filter(g => g.length)
  return { ...space, courses, plan: addToPlan({ ...space, plan, courses }, c) }
}
