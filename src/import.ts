import Papa from 'papaparse'
import { blankCourse, identity, normalize, scheduleText, type Course, type Slot } from './model.ts'
import type { Report } from './simulation.ts'

const columns = {
  code: ['coursecode', 'subjectcode', 'courseid', 'code', '课程编号', '课程代码', '科目编号', '课程号', '课号'],
  title: ['coursename', 'coursetitle', 'course', 'title', 'name', '课程名称', '课程名', '科目名称', '课名', '课程'],
  section: ['class', 'section', 'classno', 'classcode', 'sectionno', 'group', '班级', '班别', '班次', '班号', '教学班', '组别'],
  teacher: ['instructor', 'lecturer', 'teacher', '任课教师', '讲师', '教师', '老师', '授课教师'],
  credits: ['unit', 'units', 'credit', 'credits', '学分'],
  time: ['time', 'schedule', 'timeslot', 'daytime', 'meetingtime', '上课时间', '时间', '时段'],
  day: ['day', 'weekday', '星期', '周几'],
  start: ['start', 'starttime', '开始', '开始时间'],
  end: ['end', 'endtime', '结束', '结束时间'],
  place: ['location', 'room', 'classroom', 'venue', '地点', '课室', '教室', '上课地点'],
}
export type Parsed = { courses: Course[]; notes: string[]; skipped: number }
const clean = (text: string) => text.trim().replace(/^'(?=[=+\-@\t\r])/, '')
const digits = (n: string) => n.padStart(2, '0')
const englishDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

export function parseSlots(value: string, place: string): Slot[] {
  const slots: Slot[] = []
  const source = value.normalize('NFKC').toLowerCase().replace(/[–—~至]/g, '-')
  const re = /(?:(?:周|星期|礼拜)\s*([一二三四五六日天])|(mon|tue|wed|thu|fri|sat|sun)[a-z.]*|([1-7])(?=\s))[\s,，:]*([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-3]):([0-5]\d)/g
  for (const [, zh, en, num, h1, m1, h2, m2] of source.matchAll(re)) {
    const day = zh ? Math.min('一二三四五六日天'.indexOf(zh), 6) : en ? englishDays.indexOf(en) : Number(num) - 1
    const start = digits(h1) + ':' + m1
    const end = digits(h2) + ':' + m2
    if (end > start) slots.push({ day, start, end, place })
  }
  return slots
}

export function parseCourses(raw: string): Parsed {
  const source = raw.replace(/^\uFEFF/, '').trim()
  if (!source) return { courses: [], notes: ['请粘贴课程名称或表格。'], skipped: 0 }
  if (source.length > 2_000_000) throw new Error('课程表超过 2 MB，请拆分后导入。')
  const first = source.split(/\r?\n/, 1)[0]
  const sep = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ','
  const parsed = Papa.parse<string[]>(source, { delimiter: sep, skipEmptyLines: 'greedy', preview: 3002 })
  const rows = parsed.data
  if (rows.length > 3001) throw new Error('一次最多导入 3000 行课程。')
  if (parsed.errors.some(e => e.type === 'Quotes')) throw new Error('表格中的引号不成对，请检查后重试。')
  const headers = rows[0].map(v => normalize(v).replace(/[._/&#()\-]/g, ''))
  if (headers.some(h => /^(password|passwd|username|studentid|cookie|token|密码|学号|口令)$/.test(h)) ||
      /^\s*[[{]/.test(source)) throw new Error('这里只接收课程表，请勿粘贴账号信息或配置文件。')
  const index = Object.fromEntries(Object.entries(columns).map(([key, aliases]) =>
    [key, headers.findIndex(h => aliases.includes(h))])) as Record<keyof typeof columns, number>
  const hasHeader = index.title >= 0
  const legacy = headers.includes('electivetypeid') && headers.includes('courseid')
  const notes: string[] = []
  if (!hasHeader && Object.values(index).filter(i => i >= 0).length >= 2) {
    throw new Error('未找到课程名称列，请使用“课程名称”或 Course Name 作为表头。')
  }
  const seen = new Map<string, Course>()
  let skipped = 0
  const input = hasHeader ? rows.slice(1) : rows
  for (const row of input) {
    const read = (key: keyof typeof columns) => clean(row[index[key]] ?? '')
    const maybeCode = !hasHeader && row.length > 1 && /^[a-z]{2,10}\s?-?\d[\w-]*$/i.test(clean(row[0]))
    const misId = clean(row[headers.indexOf(legacy ? 'courseid' : 'misid')] ?? '')
    if (((legacy || misId) && !/^[\w-]{1,72}$/.test(misId)) ||
        (legacy && clean(row[headers.indexOf('electivetypeid')] ?? '') !== misId + '_type')) {
      skipped++
      continue
    }
    const code = legacy ? '' : hasHeader ? read('code') : maybeCode ? clean(row[0]) : ''
    let title = hasHeader ? read('title') : maybeCode ? clean(row[1]) : clean(row.join(sep))
    let section = hasHeader ? read('section') : maybeCode ? clean(row[2] ?? '') : ''
    const suffix = title.match(/\s*[(（]([A-Za-z]?\d{2,6}[A-Za-z]?)[）)]\s*$/)
    if (suffix && !section) {
      section = suffix[1]
      title = title.slice(0, suffix.index).trim()
    }
    if (!title || title.length > 180 || code.length > 72 || section.length > 60) {
      skipped++
      continue
    }
    const teacher = hasHeader ? read('teacher').slice(0, 100) : ''
    const credits = hasHeader && read('credits') ? Number(read('credits')) : null
    const rawTime = hasHeader
      ? [read('day'), read('time') || (read('start') && read('start') + '-' + read('end'))].join(' ').trim()
      : maybeCode ? row.slice(3).join(' ') : ''
    const slots = parseSlots(rawTime, hasHeader ? read('place').slice(0, 120) : '')
    if (rawTime && !slots.length && notes.length < 5) notes.push(`${title}：没有读懂上课时间，请在课程库补充。`)
    const course = { ...blankCourse(), misId, code, title, section, teacher, slots,
      credits: credits !== null && credits >= 0 && credits <= 50 ? credits : null }
    const key = identity(course)
    const prev = seen.get(key)
    if (!prev) seen.set(key, course)
    else {
      if (prev.title !== title || (prev.teacher && teacher && teacher !== prev.teacher)) {
        if (notes.length < 5) notes.push(`${title}：相同课号和班次有不同信息，保留第一条。`)
        skipped++
        continue
      }
      const extra = slots.filter(s => !prev.slots.some(p => p.day === s.day && p.start === s.start && p.end === s.end))
      prev.slots.push(...extra)
      if (!extra.length) skipped++
    }
  }
  if (!seen.size) notes.push('没有可导入的课程。请检查表头或尝试逐行粘贴课程名称。')
  return { courses: [...seen.values()], notes, skipped }
}

export function mergeCourses(original: Course[], incoming: Course[], marks: Record<string,string> = {}) {
  const byKey = new Map(original.map(c => [identity(c), c]))
  const byId = new Map(original.filter(c => c.misId).map(c => [c.misId, c]))
  const label = (c: Course) => JSON.stringify([normalize(c.title),normalize(c.section)])
  const byLabel = new Map(original.map(c => [label(c),c]))
  const updates: Course[] = []
  const added: Course[] = []
  for (const c of incoming) {
    const sameLabel = c.section ? byLabel.get(label(c)) : undefined
    const legacyMatch = sameLabel && (!c.code || !sameLabel.code) && (c.misId || sameLabel.misId)
    const previous = (c.misId && byId.get(c.misId)) || byKey.get(identity(c)) || (legacyMatch && sameLabel)
    if (!previous) added.push(c)
    else if (!marks[previous.id]) updates.push({ ...c, id: previous.id, code: c.code || previous.code,
      misId: c.misId || previous.misId, slots: c.slots.length ? c.slots : previous.slots,
      teacher: c.teacher || previous.teacher, credits: c.credits ?? previous.credits })
  }
  const replacements = new Map(updates.map(c => [c.id, c]))
  return { courses: [...original.map(c => replacements.get(c.id) ?? c), ...added], updates, added }
}

export const planCsv = (groups: Course[][]) => '\uFEFF' + Papa.unparse(
  groups.flatMap((g, i) => g.map((c, j) => ({
    优先级: i + 1, 顺位: j ? '备选 ' + j : '首选', 课程代码: c.code, 课程名称: c.title,
    班次: c.section, misId: c.misId || '', 教师: c.teacher, 学分: c.credits, 上课时间: c.slots.length ? scheduleText(c) : '',
    教室: [...new Set(c.slots.map(s => s.place))].join(' / '),
  }))), { escapeFormulae: true })

export function download(name: string, content: string) {
  if (window.desktop?.saveFile) {
    void window.desktop.saveFile(name, content)
    return
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}
export function exportReport(report: Report) {
  download('BNBU-simulation-' + report.started + '.json',
    JSON.stringify({ source: 'offline-simulation', ...report }, null, 2))
}
