import { useState } from 'react'
import { ArrowRight, CalendarDays, CheckCircle2, CircleX, Clock3, History, RefreshCw, TriangleAlert } from 'lucide-react'
import { beijing, weekdays, type Workspace } from './model.ts'
import { forecast, timetableConflicts, type DisplayCourse, type Entry, type Result } from './records.ts'
import type { RecordsState } from './useRecords.ts'
import './records.css'

const tabs = [['history','选课历史'],['preview','选后预览'],['actual','实际课表']] as const
const states = {
  success: ['成功', CheckCircle2], failed: ['失败', CircleX], pending: ['待核验', Clock3],
} as const
const labels = Object.keys(states) as Result[]
const code = (c: Pick<DisplayCourse,'section'|'code'>) => [c.code,c.section && c.section+' 班'].filter(Boolean).join(' · ')

function SelectionHistory({entries,portal}:{entries:Entry[]; portal:()=>void}) {
  const [filter, set] = useState<Result|'all'>('all')
  const visible = entries.filter(e=>filter==='all' || filter===e.result)
  return <section className="panel">
    <div className="section-head row between wrap">
      <h2><History/>本机选课历史</h2>
      <div className="row filters">{(['all',...labels] as const).map(key=>
        <button key={key} aria-pressed={filter===key} className={'chip '+(filter===key?'active-chip':'')} onClick={()=>set(key)}>
          {key==='all'?'全部':states[key][0]} {key==='all'?entries.length:entries.filter(e=>e.result===key).length}
        </button>)}</div>
    </div>
    {!visible.length && <div className="empty"><History/><h3>{entries.length?'没有符合筛选的记录':'还没有选课记录'}</h3>
      <p>{entries.length?'选择其他状态查看记录。':'在本机操作选课后，可在这里查看每个班次的结果。'}</p>
      {!entries.length && <button onClick={portal}>前往学校 MIS<ArrowRight/></button>}</div>}
    {visible.map(({course,at,detail,result},i)=>{
      const [label,Icon] = states[result]
      return <div key={i} className="history-row">
        <span className={'outcome '+result}><Icon/>{label}</span>
        <div><strong>{course.title}</strong><small>{code(course)}</small></div>
        <small>{detail}</small><time>{at ? beijing(at) : '已有标记 · 时间未知'}</time>
      </div>
    })}
  </section>
}

function Week({courses}:{courses:DisplayCourse[]}) {
  const clashes = timetableConflicts(courses)
  const meetings = courses.flatMap(course=>course.slots.map(slot=>({course,slot}))).sort((a,b)=>a.slot.start.localeCompare(b.slot.start))
  const starts = [...new Set(meetings.map(m=>m.slot.start))]
  const missing = courses.filter(c=>!c.slots.length)
  function lesson({course,slot}:typeof meetings[number], i:number) {
    return <div key={i} className={'lesson '+(course.planned?'planned':'enrolled')+(clashes.has(course)?' conflict':'')}>
      <time>{slot.start}–{slot.end}</time>
      <strong>{course.title}</strong>
      {code(course) && <small>{code(course)}</small>}
      {slot.place && <small>{slot.place}</small>}
      {course.teacher && <small>{course.teacher}</small>}
      {clashes.has(course) && <small className="warning">时间重叠</small>}
    </div>
  }
  return <section className="panel schedule">
    <div className="section-head row wrap">
      <h2><CalendarDays/>每周课表</h2><span className="muted">{courses.length} 门课程 · {meetings.length} 个时段</span>
      <div className="row right key">
        {courses.some(c=>!c.planned) && <span>MIS 已选</span>}
        {courses.some(c=>c.planned) && <span className="projected">方案预览</span>}
      </div>
    </div>
    {!!clashes.size && <div className="conflict-note warning"><TriangleAlert/> {clashes.size} 门课程时间重叠：{[...clashes].map(c=>c.title).join('、')}</div>}
    {!!meetings.length && <>
      <table className="week-board"><thead><tr><th>开始</th>{weekdays.map(d=><th key={d}>{d}</th>)}</tr></thead>
        <tbody>{starts.map(start=><tr key={start}><th>{start}</th>{weekdays.map((d,day)=>
          <td key={d}>{meetings.filter(m=>m.slot.day===day && m.slot.start===start).map(lesson)}</td>)}</tr>)}</tbody>
      </table>
      <div className="day-list">{weekdays.map((name,day)=>{
        const items = meetings.filter(m=>m.slot.day===day)
        return items.length>0 && <div key={day}><b>{name}</b><div>{items.map(lesson)}</div></div>
      })}</div>
    </>}
    {missing.length>0 && <div className="unknown"><b>时间待补 · {missing.length} 门</b>
      <p>以下课程未参与时间冲突检查。</p>
      {missing.map((c,i)=><div key={i}><strong>{c.title}</strong><small>{[code(c),c.teacher,c.planned?'方案预览':'MIS 已选'].filter(Boolean).join(' · ')}</small></div>)}
    </div>}
  </section>
}

type Props = {ws:Workspace;records:RecordsState;plan:()=>void;portal:()=>void}
export function Records({ws,records,plan,portal}:Props) {
  const {tab,select,book:{entries,snapshot},reading,error,storageError} = records
  const [choices,choose] = useState<Record<string,string>>({})
  const example = tab==='preview' && ws.scope==='example'
  const actual = snapshot?.courses ?? []
  const {groups,courses} = forecast(ws[ws.scope],example?{}:ws.marks,example?[]:actual,choices)
  const preview = tab==='preview'
  const displayed = preview ? courses : actual
  const stamp = snapshot && [snapshot.term, '读取于 '+beijing(snapshot.at)].filter(Boolean).join(' · ')
  return <main className="page records">
    <div className="heading">
      <div><h1>课表与选课记录</h1><p>{example?'正在预览示例方案，个人课表和选课记录保持独立。':
        tab==='history'?'按班次记录结果。仅点击或确认的班次会保留为待核验。':
        preview?'预览中切换班次不会更改方案或向 MIS 提交。':'这里只显示从 MIS 个人课表读取的课程。'}</p></div>
      <div className="row">
        <button onClick={portal}>打开学校 MIS</button>
        <button className="primary" disabled={records.disabled} onClick={()=>{select('actual');void records.read()}}>
          <RefreshCw className={reading?'spin':''}/>{reading?'读取中…':'读取课表'}</button>
      </div>
    </div>
    <div className="stack record-body">
      <div className="record-bar">
        <div className="switch">{tabs.map(([id,name])=><button key={id} aria-pressed={tab===id} className={tab===id?'active':''}
          onClick={()=>select(id)}>{name}</button>)}</div>
        {!example && <small>{reading?'正在读取 MIS 个人课表…': stamp || '尚未读取 MIS 个人课表'}</small>}
      </div>
      {storageError && <p role="alert">{storageError}</p>}
      {error && !example && <div className="conflict-note warning" role="alert"><TriangleAlert/> {error}{snapshot?' 当前保留上次读取的课表。':''}</div>}
      {tab==='history' ? <SelectionHistory entries={entries} portal={portal}/> : <>
        {preview && <section className="panel choices">
          <div className="section-head row between wrap"><h2>{example?'示例方案':'我的方案'} · 预览班次</h2>
            <div className="row">{Object.keys(choices).length>0 && <button className="text" onClick={()=>choose({})}>恢复默认</button>}
              <button className="text" onClick={plan}>调整方案<ArrowRight/></button></div>
          </div>
          <div className="pick-list">
            {groups.map(({key,group,selected,enrolled})=><label key={key}><b>{group[0].title}</b>
              <select value={selected} disabled={!!enrolled} onChange={e=>choose({...choices,[key]:e.target.value})}>
                {group.map((c,i)=><option key={c.id} value={c.id}>{enrolled===c?'MIS 已选':i?'备选 '+i:'首选'} · {code(c)||c.title}
                  {!example && ws.marks[c.id]==='full'?'（已满员）':''}</option>)}
                <option value="">暂不排入</option>
              </select>
            </label>)}
          </div>
          {!groups.length && <p>当前方案为空。先在「我的方案」添加课程。</p>}
          {!snapshot && !example && <p>目前只预览方案内的课程。读取课表后，预览会叠加 MIS 已选课程。</p>}
        </section>}
        {!preview && entries.length>0 && <div className="tally row wrap">
          {labels.map(result=>{
            const [label,Icon] = states[result]
            return <span key={result} className={'outcome '+result}><Icon/>{label} {entries.filter(e=>e.result===result).length}</span>
          })}
          <button className="text" onClick={()=>select('history')}>查看历史<ArrowRight/></button>
        </div>}
        {displayed.length ? <Week courses={displayed}/> :
          <section className="panel empty"><CalendarDays/><h3>{preview?'还没有排入的课程':reading?'正在读取个人课表…':snapshot?'该课表暂无已选课程':'尚未读取个人课表'}</h3>
            <p>{preview?'在方案中添加课程，或选择要预览的班次。':reading?'正在同步学校 MIS 的课表。':snapshot?'选课完成后，可再次读取最新课表。':'在「我的方案」保存账号即可自动读取，也可以在学校 MIS 手动登录。'}</p>
            {preview && <button onClick={plan}>打开我的方案<ArrowRight/></button>}
          </section>}
      </>}
    </div>
  </main>
}
