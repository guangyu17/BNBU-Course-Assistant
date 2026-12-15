import { normalize, type Course, type Workspace } from '../../src/model.ts'
import { queue } from '../../src/plan.ts'
import type { Run } from './Run.tsx'

const BATCH_SIZE = 6
type Job = { course: Course; retryOf?: string }

// One visible MIS page can only locate one row at a time. A direct POST frees
// the highlight immediately; a button click owns it until its dialog is settled.
export async function processPlan(run: Run, snapshot: Workspace, active: () => boolean,
  mark: (marks: Workspace['marks']) => boolean, progress: (text: string) => void) {
  const desktop = window.desktop!
  const marks = {...snapshot.marks}
  let groups = queue(snapshot.personal, marks).filter(({next})=>next).map(({group})=>group)
  const unanswered: Job[] = []
  let completed = 0, skipped = 0, retries = 0
  let stopReason = ''
  const save = () => {
    if (!mark({...marks})) stopReason = '无法保存本机记录，已停止。'
  }

  async function dispatch(waiting: Job[]) {
    const pending: Promise<void>[] = []
    const buttons: Job[] = []
    for (const pass of [waiting,buttons]) for (const {course,retryOf} of pass) {
      if (pending.length === BATCH_SIZE) {
        await Promise.all(pending)
        pending.length = 0
      }
      if (!active() || stopReason) break
      const {code,section,title,misId} = course
      const name = (code || title) + ' ' + section
      progress((retryOf ? '核对补交 ' : '正在定位 ') + name)
      const target = {code,section,title,misId,retryOf}
      const result = await desktop.inspect(target)
      if (!active() || stopReason) break
      if (result.status !== 'ready') {
        if (result.status === 'inactive' || result.status === 'category') stopReason = '选课页未就绪，请检查登录和课程类别。'
        else skipped++
        continue
      }
      if (!retryOf && pass === waiting && !result.canPost) {
        buttons.push({course})
        continue
      }
      if (!retryOf) {
        marks[course.id] = 'pending'
        save()
        if (stopReason) break
      }

      const ticket = result.ticket
      let started: (event: Event) => void
      const posted = new Promise<void>(resolve=>{
        started = event=>{
          if ((event as CustomEvent).detail !== ticket) return
          if (retryOf) retries++
          resolve()
        }
        window.addEventListener('android-posted',started)
      })
      progress((retryOf ? '正在补交 ' : '正在提交 ') + name + ' · 本批第 ' + (pending.length + 1) + ' 门')
      const task = desktop.submit(ticket,run.confirm,true).then((answer: string)=>{
        if (!active()) return
        if (answer === 'unavailable') {
          stopReason = 'MIS 暂不可用、限流或登录失效，已停止后续提交。'
        } else if (answer === 'chosen') {
          completed++
        } else if (answer === 'full' && !retryOf) {
          marks[course.id] = 'full'
          save()
        } else if (answer === 'no-receipt' && !retryOf) {
          unanswered.push({course,retryOf:ticket})
        } else if (!retryOf && ['changed','ambiguous','blocked','inactive','missing','invalid','held','busy'].includes(answer)) {
          delete marks[course.id]
          save()
          skipped++
        }
      },()=>{ stopReason = '与学校页面通信中断，请核对已选清单。' })
      pending.push(task)
      await Promise.race([posted,task])
      window.removeEventListener('android-posted',started!)
    }
    await Promise.all(pending)
  }

  async function checkReceipts() {
    // One fresh timetable per rank; a late receipt may already be reflected there.
    progress('有 ' + unanswered.length + ' 门未收到回执，正在核对个人课表')
    await new Promise(resolve=>setTimeout(resolve,2000))
    if (!active()) return
    const actual = await desktop.readTimetable()
    if (!active()) return
    if (actual.status === 'ok') {
      const remaining = unanswered.filter(({course})=>!actual.courses.some(row=>
        (row.code && course.code && normalize(row.code) === normalize(course.code)) ||
        (row.title && course.title && normalize(row.title) === normalize(course.title))))
      await dispatch(remaining)
    } else stopReason = '未能核对最新课表，无回执班次保留待核验。'
  }
  // Advance the whole plan together. A previously full primary still keeps
  // its backup in rank 1, even when the user resumes with unfinished primaries.
  for (let rank = 0; groups.length && active() && !stopReason; rank++) {
    const jobs = groups.map(group=>group[rank]).filter(course=>!marks[course.id]).map(course=>({course}))
    if (jobs.length) {
      progress((rank ? '第 ' + rank + ' 备选' : '首选') + ' · ' + jobs.length + ' 门')
      unanswered.length = 0
      await dispatch(jobs)
      if (active() && !stopReason && unanswered.length) await checkReceipts()
    }
    groups = groups.filter(group=>group[rank+1] && marks[group[rank].id] === 'full')
  }
  return (stopReason || '本轮结束。') + completed + ' 门收到成功提示，' + retries + ' 门补交，' +
    skipped + ' 门未能定位。请核对 MIS 已选清单。'
}
