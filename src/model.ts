import type { Report, Settings } from './simulation.ts'

export type Slot = { day: number; start: string; end: string; place: string }
export type Course = {
  id: string
  misId?: string
  code: string
  title: string
  section: string
  teacher: string
  credits: number | null
  slots: Slot[]
}
export type Plan = string[][]
export type Space = {
  courses: Course[]
  plan: Plan
  settings: Settings
  history: Report[]
}
export type Scope = 'personal' | 'example'
export type Reminder = { at: number; minutes: number; open: boolean; warned: boolean; fired: boolean }
export type Workspace = {
  personal: Space
  example: Space
  scope: Scope
  reminder: Reminder | null
  marks: Record<string, 'done' | 'full' | 'pending'>
}
export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const blankSlot = (): Slot => ({ day: 0, start: '09:00', end: '10:50', place: '' })
export const blankCourse = (): Course => ({
  id: crypto.randomUUID(), code: '', title: '', section: '', teacher: '', credits: null, slots: [],
})

export const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
export const subject = (c: Course) => normalize(c.code || c.title)
export const identity = (c: Course) => JSON.stringify([subject(c), normalize(c.section) || c.misId || ''])
export const className = (c: Course) => [c.code, c.section && `${c.section} 班`].filter(Boolean).join(' · ')
export const copyText = (c: Course) => [c.code || c.title, c.section].filter(Boolean).join(' ')
export const slotText = (s: Slot) => `${weekdays[s.day]} ${s.start}–${s.end}`
export const scheduleText = (c: Course) => c.slots.map(slotText).join(' / ') || '时间待补'
export const overlaps = (a: Slot, b: Slot) => a.day === b.day && a.start < b.end && b.start < a.end
export const clash = (a: Course, b: Course) =>
  a.slots.some(s => b.slots.some(t => overlaps(s, t)))

export function conflicts(courses: Course[]) {
  return courses.flatMap((c, i) => courses.slice(i + 1)
    .filter(other => clash(c, other))
    .map(other => ({ first: c, second: other })))
}

export function expand({ courses, plan }: Pick<Space, 'courses' | 'plan'>) {
  const byId = new Map(courses.map(c => [c.id, c]))
  return plan.map(group => group.map(id => byId.get(id)!))
}

export function move<T>(items: T[], from: number, to: number) {
  const next = items.slice()
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}
export const without = (plan: Plan, id: string) =>
  plan.map(group => group.filter(x => x !== id)).filter(group => group.length)

export function addToPlan(space: Space, course: Course) {
  const matching = expand(space).findIndex(group => group.some(c => subject(c) === subject(course)))
  return matching < 0
    ? [...space.plan, [course.id]]
    : space.plan.map((group, i) => i === matching ? [...group, course.id] : group)
}

export function attachTo(plan: Plan, id: string, target: string) {
  const next = without(plan, id)
  if (!target) return [...next, [id]]
  return next.map(group => group.includes(target) ? [...group, id] : group)
}

export function emptySpace(): Space {
  return { courses: [], plan: [], settings: { scenario: 'standard', attempts: 1, mode: 'batch' }, history: [] }
}

export function exampleSpace(): Space {
  const data: [string, string, string, string, number, string, string, string][] = [
    ['COMP2013', '数据结构与算法', '1001', '陈老师', 0, '09:00', '10:50', 'T4-201'],
    ['COMP2013', '数据结构与算法', '1002', '陈老师', 1, '10:00', '11:50', 'T4-203'],
    ['COMM1023', '影像叙事', '1001', '苏老师', 2, '14:00', '16:50', 'T8-101'],
    ['GEAI1013', '人工智能导论', '1003', '杨老师', 3, '10:00', '11:50', 'T6-302'],
    ['ENG1033', '英语演讲与沟通', '1002', '林老师', 0, '09:30', '11:20', 'T3-102'],
    ['MUS1013', '音乐与电影', '1001', '叶老师', 4, '13:00', '15:50', 'T2-401'],
    ['MATH1013', '线性代数', '1001', '刘老师', 1, '14:00', '15:50', 'T5-305'],
    ['COMM1023', '影像叙事', '1002', '苏老师', 4, '09:00', '11:50', 'T8-102'],
    ['STAT2003', '概率与统计', '1001', '周老师', 2, '10:00', '11:50', 'T4-104'],
  ]
  return {
    courses: data.map(([code, title, section, teacher, day, start, end, place], i) => ({
      id: 'demo-' + i, code, title, section, teacher, credits: 3, slots: [{ day, start, end, place }],
    })),
    plan: [['demo-0', 'demo-1'], ['demo-2'], ['demo-3']],
    settings: { scenario: 'firstFull', attempts: 100, mode: 'batch' },
    history: [],
  }
}
export function freshWorkspace(): Workspace {
  return { scope: 'personal', personal: emptySpace(), example: exampleSpace(), reminder: null, marks: {} }
}

const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
export const beijing = (ms: number) => formatter.format(ms)
export const dateInput = (ms: number) => beijing(ms).replace(' ', 'T')
export const timestamp = (date: string) => date ? Date.parse(date + '+08:00') : NaN

export function countdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(seconds / 86400)
  const time = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
  return (days ? days + ' 天 ' : '') + time
}
