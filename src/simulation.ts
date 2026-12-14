import { clash, subject, type Course } from './model.ts'

export const scenarios = {
  standard: ['正常选课', '所有班次都有模拟名额，按上课时间检查冲突。'],
  firstFull: ['首选满员', '第一个志愿的首选班没有名额，核验后尝试备选。'],
  late: ['中途放出名额', '第一个首选班的第 3 次模拟提交才有名额。'],
  lost: ['回执超时', '首个请求已被受理，但回执丢失。最终以模拟已选清单为准。'],
  expired: ['登录过期', '本机模拟会话失效，收到过期结果后停止。'],
  early: ['尚未开放', '模拟选课时间未到，不继续尝试其他班次。'],
  allFull: ['全部满员', '每个班次都没有名额，用来检查备选耗尽后的提示。'],
  offline: ['核验中断', '模拟提交后失去连接，无法核验时保留“待核验”。'],
} as const
export type Scenario = keyof typeof scenarios
export type Settings = { mode: 'batch' | 'once'; attempts: number; scenario: Scenario }
export type Job = { groups: Course[][]; settings: Settings }
export type Status = 'pending' | 'chosen' | 'full' | 'conflict' | 'expired' | 'early' | 'unknown' | 'duplicate'
export const statusText: Record<Status, string> = {
  pending: '等待核验', chosen: '模拟已选', full: '已满员', conflict: '时间冲突',
  expired: '登录过期', early: '尚未开放', unknown: '待核验', duplicate: '已有同课',
}
export type Receipt = {
  title: string; code: string; section: string; rank: number; option: number
  count: number; duplicates: number; acceptedAt: number | null; status: Status; detail: string
}
export type Report = {
  id: string; started: number; ended: number; settings: Settings
  total: number; receipts: Receipt[]; phase: 'submitting' | 'verifying' | 'done' | 'stopped'
}
export function stats(report: Report) {
  const selected = report.receipts.filter(r => r.status === 'chosen')
  return {
    chosen: selected.length,
    backups: selected.filter(r => r.option > 0).length,
    attempts: report.receipts.reduce((sum, r) => sum + r.count, 0),
    duplicates: report.receipts.reduce((sum, r) => sum + r.duplicates, 0),
  }
}

// Discrete local model: each course group represents one intent, not N independent seats.
// The ledger, not the transport receipt, is authoritative. There is no network transport.
export function* simulate({ groups, settings }: Job): Generator<Report> {
  const report: Report = {
    id: crypto.randomUUID(), started: Date.now(), ended: 0, settings,
    total: groups.length, receipts: [], phase: 'submitting',
  }
  const { scenario, mode, attempts } = settings
  const enrolled: Course[] = []
  let active = groups.map((_, rank) => rank)
  let option = 0
  let halted = false
  while (active.length && !halted) {
    const pending: { course: Course; receipt: Receipt; reason: Status; note: string }[] = []
    for (const rank of active) {
      const course = groups[rank][option]
      const first = rank === 0 && option === 0
      const { title, code, section } = course
      const conflict = enrolled.find(c => clash(course, c))
      const same = enrolled.find(c => subject(course) === subject(c))
      const full = scenario === 'allFull' || (first && scenario === 'firstFull')
      const opensAt = first && scenario === 'late' ? 3 : 1
      let reason: Status = 'full'
      let note = '本次没有可用名额'
      const row: Receipt = {
        title, code, section, rank, option, count: 0, duplicates: 0, acceptedAt: null,
        status: 'pending', detail: '等待比对模拟已选清单',
      }
      // Count local events only. A second acceptance of one class cannot consume another seat.
      for (let n = 1; n <= attempts; n++) {
        row.count = n
        if (scenario === 'expired' || scenario === 'early') {
          reason = scenario
          note = scenario === 'expired' ? '模拟会话失效，演练已中止' : '模拟时段未开放，演练已中止'
          halted = true
          break
        }
        if (row.acceptedAt !== null) {
          row.duplicates++
        } else if (same) {
          reason = 'duplicate'
          note = '模拟清单已有同一门课'
        } else if (conflict) {
          reason = 'conflict'
          note = `与「${conflict.title}」的上课时间重叠`
        } else if (!full && n >= opensAt) {
          enrolled.push(course)
          row.acceptedAt = n
          reason = 'chosen'
          note = first && scenario === 'lost'
            ? '首次回执超时，已在模拟清单中查到该班'
            : `第 ${n} 次受理，模拟清单仅记录 1 次`
        }
        if (mode === 'once' && (reason !== 'full' || full)) break
      }
      report.phase = 'submitting'
      report.receipts.push(row)
      pending.push({ course, receipt: row, reason, note })
      yield structuredClone(report)
      if (halted) break
    }

    report.phase = 'verifying'
    yield structuredClone(report)
    active = []
    for (const { course, receipt, reason, note } of pending) {
      if (scenario === 'offline') {
        receipt.status = 'unknown'
        receipt.detail = '未能取得模拟清单，不能判定结果'
        receipt.acceptedAt = null
        continue
      }
      receipt.status = enrolled.some(c => c.id === course.id) ? 'chosen' : reason
      receipt.detail = note
      if (receipt.status !== 'chosen' && groups[receipt.rank][option + 1]) active.push(receipt.rank)
    }
    option++
    if (active.length && !halted) yield structuredClone(report)
  }
  report.phase = 'done'
  report.ended = Date.now()
  yield report
}

export function stopReport(report: Report): Report {
  return {
    ...report, phase: 'stopped', ended: Date.now(),
    receipts: report.receipts.map(r => r.status === 'pending'
      ? { ...r, status: 'unknown', acceptedAt: null, detail: '核验前已停止' } : r),
  }
}
