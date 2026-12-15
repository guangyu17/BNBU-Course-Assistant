import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Bell, BookOpen, CalendarDays, Check, ChevronRight, Download, FileUp,
  Plus, ListChecks, Pencil, RotateCcw, Scale, Trash2, X, Split, TriangleAlert, Timer } from 'lucide-react'
import license from '../LICENSE?raw'
import { beijing, blankCourse, blankSlot, conflicts, countdown, emptySpace, expand, identity, move, overlaps,
  scheduleText, slotText, weekdays, without, type Course, type Reminder, type Space, type Workspace } from './model.ts'
import { download, parseCourses, planCsv, type Parsed } from './import.ts'
import { editCourse, include } from './plan.ts'

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  return <dialog ref={ref} onCancel={close} aria-label={title}>
    <div className="row between"><h2>{title}</h2><button className="icon" aria-label="关闭" onClick={close}><X/></button></div>
    {children}
  </dialog>
}

function Editor({ initial, save, close, courses }: { initial: Course; save: (c: Course) => void; close: () => void; courses: Course[] }) {
  const [c, change] = useState(initial)
  const [error, warn] = useState('')
  const editing = courses.some(x => x.id === c.id)
  const updateSlot = (i: number, patch: Partial<Course['slots'][number]>) =>
    change({ ...c, slots: c.slots.map((s, j) => i === j ? { ...s, ...patch } : s) })
  return <Modal title={editing ? '编辑班次' : '添加一门课'} close={close}>
    <form className="stack" onSubmit={event => {
      event.preventDefault()
      const next = {
        ...c,
        code: c.code.trim(),
        section: c.section.trim(),
        title: c.title.trim(),
        teacher: c.teacher.trim(),
        slots: c.slots.map(s => ({ ...s, place: s.place.trim() })),
      }
      if (!next.title) return warn('请填写课程名称。')
      if (c.code !== initial.code || c.section !== initial.section || c.title !== initial.title) next.misId = undefined
      if (courses.some(other => other.id !== next.id && identity(other) === identity(next))) return warn('清单中已有这个班次。')
      if (next.slots.some(s => !s.start || !s.end || s.end <= s.start)) return warn('下课时间应晚于上课时间。')
      save(next)
    }}>
      <label>课程名称<input autoFocus value={c.title} placeholder="例如：数据结构与算法" required maxLength={180} onChange={e => change({ ...c, title: e.target.value })}/></label>
      <div className="fields">{([['code','课号','COMP2013'],['section','班次','1001'],['teacher','教师（选填）','教师姓名']] as const).map(([key,name,eg]) =>
        <label key={key}>{name}<input value={c[key]} placeholder={eg} maxLength={60} onChange={e => change({ ...c, [key]: e.target.value })}/></label>)}</div>
      <p className="muted">课号和班次用于在 MIS 精确定位。同一课号的其他班次会自动排为备选。</p>
      {c.slots.map((s,i) => <div className="row slot-row" key={i}>
        <select aria-label="星期" value={s.day} onChange={e => updateSlot(i,{day: Number(e.target.value)})}>{weekdays.map((d,j) => <option value={j} key={d}>{d}</option>)}</select>
        <input type="time" aria-label="上课时间" value={s.start} onChange={e=>updateSlot(i,{ start: e.target.value })}/>至
        <input type="time" aria-label="下课时间" value={s.end} onChange={e=>updateSlot(i,{ end: e.target.value })}/>
        <input aria-label="教室" placeholder="教室（选填）" value={s.place} maxLength={40} onChange={e=>updateSlot(i,{ place: e.target.value })}/>
        <button type="button" aria-label="删除时段" className="icon" onClick={()=>change({...c, slots:c.slots.filter((_,j)=>i!==j)})}><X/></button>
      </div>)}
      <button type="button" className="text" onClick={()=>change({...c, slots:[...c.slots,blankSlot()]})}><Plus/>添加上课时间</button>
      {error && <div role="alert">{error}</div>}
      <div className="row end"><button type="button" onClick={close}>取消</button><button className="primary">{editing ? '保存修改' : '加入清单'}</button></div>
    </form>
  </Modal>
}

function Importer({ close, save }: {close: () => void; save: (data: Course[]) => boolean}) {
  const [source, set] = useState('')
  const [error, warn] = useState('')
  const [preview, show] = useState<Parsed>()
  const file = useRef<HTMLInputElement>(null)
  function read(data: string) {
    set(data)
    show(undefined)
    warn('')
    try { show(parseCourses(data)) } catch (err) { warn((err as Error).message) }
  }
  return <Modal title="批量导入课程" close={close}>
    <p className="muted">从表格复制多行粘贴，或选择原项目 courseList.csv。不要导入账号配置。</p>
    <textarea aria-label="课程表内容" placeholder={'课程代码,课程名称,班次,上课时间\nCOMP2013,数据结构与算法,1001,周一 09:00-10:50\nCOMP2013,数据结构与算法,1002,周三 14:00-15:50'} value={source} onChange={e=>read(e.target.value)} />
    <input type="file" hidden ref={file} accept=".csv,.tsv,.txt" onChange={async e=>{
      const f = e.target.files?.[0]
      if (!f) return
      e.target.value = ''
      if (f.size > 2_000_000) { show(undefined); warn('文件超过 2 MB，请拆分。'); return }
      try { read(await f.text()) } catch { show(undefined); warn('无法读取文件，请检查编码或改为粘贴。') }
    }}/>
    <button onClick={()=>file.current?.click()}><FileUp/>选择 CSV 文件</button>
    {error && <div role="alert">{error}</div>}
    {preview && <><h3>识别到 {preview.courses.length} 个班次 · 跳过 {preview.skipped} 行</h3>
      <div className="preview">{preview.courses.map(c=><div className="row between" key={c.id}><b>{c.title}</b><small>{c.code || (c.misId && 'ID ' + c.misId)} {c.section}</small></div>)}</div>
      {preview.notes.map((n,i) => <p className="warning" key={i}>{n}</p>)}</>}
    <p className="muted">按文件顺序加入，同课号自动分组。已有班次会更新资料，已标记的班次保持不变。</p>
    <div className="row end"><button onClick={close}>取消</button><button className="primary" disabled={!preview?.courses.length} onClick={()=>{ if (!save(preview!.courses)) warn('保存失败，请检查存储空间。') }}>导入清单</button></div>
  </Modal>
}

export const markName = { pending: '待核验', done: '已核对选上', full: '已满员' }
export const markTone = { pending: 'amber', done: 'green', full: 'rose' } as const

const placeText = (c: Course) => [...new Set(c.slots.map(s => s.place).filter(Boolean))].join(' / ')
function clashDetail(a: Course, b: Course) {
  for (const s of a.slots) {
    for (const t of b.slots) {
      if (overlaps(s, t)) return `${slotText(s)} 与 ${t.start}–${t.end}`
    }
  }
  return ''
}

type Props = { space: Space; save: (s: Space)=>boolean; example: boolean; switchMode: ()=>void; preview: ()=>void;
  portal: ()=>void; marks: Workspace['marks']; clearMarks?: ()=>boolean; reminder: Reminder|null; setReminder: ()=>void;
  now: number; automation: ReactNode }

export function Plan({ space, save, example, switchMode, preview, portal, marks, clearMarks, reminder, setReminder, now, automation }: Props) {
  const [editor, edit] = useState<Course>()
  const [importing, showImport] = useState(false)
  const [termsOpen, showTerms] = useState(false)
  const { courses, plan } = space
  const groups = expand(space)
  // Check clashes across the effective candidate of each group (an accepted/pending class, or the
  // first non-full option when the primary is already full), falling back to the primary.
  const active = groups.map(g => g.find(c => marks[c.id] === 'done' || marks[c.id] === 'pending') ?? g.find(c => !marks[c.id]) ?? g[0])
  const clashes = conflicts(active)
  const incomplete = active.filter(c=>!c.slots.length).length
  const missing = courses.filter(c=>!c.misId && (!c.code || !c.section)).length
  const markedCount = courses.filter(c => !!marks[c.id]).length
  const empty = !courses.length
  const scheduledDays = weekdays
    .map((day, d) => ({
      day,
      items: active.flatMap(c => c.slots.filter(s => s.day === d).map(s => ({ course: c, slot: s })))
        .sort((a, b) => a.slot.start.localeCompare(b.slot.start)),
    }))
    .filter(d => d.items.length > 0)

  const submit = (data: Course[])=>{
    if (!save(include(space,data,marks))) return false
    showImport(false)
    return true
  }
  function resetAllMarks() {
    if (!clearMarks) return
    if (!confirm('清空全部本机核验标记？不会撤回学校已选记录。切换试选与正式选课或新学期前可使用。')) return
    for (const c of courses) {
      if (marks[c.id]) window.desktop?.release({ code: c.code, section: c.section, title: c.title, misId: c.misId })
    }
    clearMarks()
  }
  function clearPlan() {
    if (markedCount > 0) return
    if (!confirm('清空当前方案中的全部课程？不会操作学校记录。')) return
    save({ ...emptySpace(), settings: space.settings, history: space.history })
  }
  return <main className="page">
    <div className="heading"><div><h1>{example ? '示例方案' : '我的选课方案'}</h1>
      <p>{example ? '示例课程仅用于预览排课，不会带入学校 MIS。' : '按想选的顺序排好课程，同一门课可以准备多个班次。'}</p></div>
      <div className="row"><button onClick={switchMode}><Split/>{example ? '回到我的方案' : '体验示例'}</button>
        {!empty && <><button onClick={preview}><CalendarDays/>预览选后课表</button><button onClick={()=>showImport(true)}><FileUp/>批量导入</button><button className="primary" onClick={()=>edit(blankCourse())}><Plus/>添加课程</button></>}</div>
    </div>
    <button className="terms-link" aria-label="使用条款与免责声明" aria-haspopup="dialog" onClick={()=>showTerms(true)}>
      <span><Scale/>仅限非商业使用，严禁获利</span>
      <span>使用条款与免责声明<ChevronRight/></span>
    </button>
    <div className="columns">
      <div className="stack">
        <section className="panel plan">
          <div className="section-head">
            <h2><ListChecks/>课程清单</h2>
            <span className="muted">{plan.length} 门课程　{courses.length - plan.length} 个备选</span>
            <div className="row right head-actions">
              {!example && markedCount > 0 && clearMarks &&
                <button className="text" onClick={resetAllMarks}><RotateCcw/>重置标记（{markedCount}）</button>}
              {!empty && markedCount === 0 && !example &&
                <button className="text muted-link" onClick={clearPlan}>清空清单</button>}
              {!empty && <button className="text" onClick={()=>download('选课方案.csv',planCsv(groups))}><Download/>导出 CSV</button>}
            </div>
          </div>
          {empty ? <div className="empty">
            <div className="paper"><div/><div/><div><BookOpen/><i/><i/><i/><Check/></div></div>
            <h2>从第一门课开始</h2><p>填入课号和班次，或一次导入整张课程表。</p>
            <div className="row"><button className="primary" onClick={()=>edit(blankCourse())}><Plus/>添加课程</button><button onClick={()=>showImport(true)}><FileUp/>批量导入</button></div>
            <button className="text" onClick={portal}>还没有课程表？从 MIS 读取<ArrowRight/></button>
          </div> : groups.map((group,i)=><div key={group[0].id} className="group">
            <div className="order"><b>{String(i+1).padStart(2,'0')}</b>
              {groups.length>1 && <div className="row">{[-1,1].map(d=><button key={d} className="icon small" aria-label={d===-1?'上移课程':'下移课程'} disabled={!groups[i+d]} onClick={()=>save({...space,plan:move(plan,i,i+d)})}>{d===-1?<ArrowUp/>:<ArrowDown/>}</button>)}</div>}
            </div>
            <div className="grow">{group.map((c,j)=><div key={c.id} className="option">
              <div className="grow"><div className="row wrap"><strong>{c.title}</strong><span className={j?'tag grey':'tag'}>{j?'备选 '+j:'首选'}</span>
                {marks[c.id] && <span className={'tag ' + markTone[marks[c.id]]}>{markName[marks[c.id]]}</span>}</div>
                <p className="detail">{[c.code || (c.misId?'ID '+c.misId:'课号待补'),c.section ? c.section+' 班' : '班次待补',c.teacher,scheduleText(c),placeText(c)].filter(Boolean).join('　')}</p>
              </div>
              {j>1 && <button className="icon small" title="前移备选顺位" aria-label="前移备选顺位" onClick={()=>save({...space,plan:plan.map((g,k)=> k===i?move(g,j,j-1):g)})}><ArrowUp/></button>}
              {j>0 && <button className="text" onClick={()=>save({...space,plan:plan.map((g,k)=> k===i?move(g,j,0):g)})}>设为首选</button>}
              <button className="icon small" title={marks[c.id]?'请先解除标记后再编辑':'编辑班次'} disabled={!!marks[c.id]} onClick={()=>edit(c)}><Pencil/></button>
              <button className="icon small" aria-label="删除班次" disabled={!!marks[c.id]} onClick={()=>{
                if (confirm('从本地方案移除「'+c.title+' '+c.section+'」？不会操作学校记录。')) save({...space,courses:courses.filter(x=>x!==c),plan:without(plan,c.id)})
              }}><Trash2/></button>
            </div>)}</div>
          </div>)}
        </section>
        {!empty && <section className="panel pad stack-tight">
          <h2><CalendarDays/>首选时间检查</h2>
          {clashes.map(({first,second}) => {
            const detail = clashDetail(first, second)
            return <p className="warning" key={first.id+second.id}><TriangleAlert/>{first.title} 与 {second.title} 上课时间重叠{detail ? `（${detail}）` : ''}。</p>
          })}
          {incomplete > 0 && <p className="muted">{incomplete} 门课时间待补，请在编辑班次中填写。</p>}
          {!clashes.length && !incomplete && <p className="good">首选班次之间没有发现时间冲突。</p>}
          {scheduledDays.length > 0 && <div className="week-strip">
            {scheduledDays.map(({ day, items }) => <div className="week-day" key={day}>
              <b>{day}</b>
              <div className="row wrap">
                {items.map(({ course: c, slot: s }, idx) => <span className="week-pill" key={c.id + '-' + idx}>
                  <em>{s.start}–{s.end}</em> {c.title}{c.section ? ` (${c.section})` : ''}{s.place ? ` · ${s.place}` : ''}
                </span>)}
              </div>
            </div>)}
          </div>}
        </section>}
      </div>
      <aside className="stack">
        {automation}
        <section className="panel pad"><h2><Bell/>开选提醒</h2>
          {reminder && !reminder.fired ? <><div className="timer">{countdown(reminder.at-now)}</div><p className="muted">{beijing(reminder.at)} · 北京时间</p></> :
            <p className="muted">{reminder?.fired ? '已到开选时间，请核对学校通知。' : '按教务通知设置时间，到点提醒你进入学校系统。'}</p>}
          <button className="wide" onClick={setReminder}><Timer/>{reminder ? '修改提醒' : '设置开选时间'}</button>
        </section>
        <section className="panel pad guide"><h2>{example?'示例排课':'接下来怎么做？'}</h2>
          <div className="step"><b>{empty ? 1 : <Check/>}</b><div><strong>排好课程顺序</strong><p>{missing ? missing+' 个班次需要补全课号或班次。' : '先选最想上的课，满员再换备选。'}</p></div></div>
          <div className="step"><b>2</b><div><strong>检查选后课表</strong><p>切换备选班次，查看上课时间冲突。</p><button className="text" onClick={empty ? switchMode : preview}>{empty?'载入示例':'查看选后预览'}<ChevronRight/></button></div></div>
          <div className="step"><b>3</b><div><strong>登录 MIS，按清单选课</strong><p>逐门核对、提交，最后查已选清单。</p></div></div>
          <button className="primary wide" onClick={example?switchMode:portal}>{example?'回到我的方案':'打开学校 MIS'}<ArrowRight/></button>
        </section>
      </aside>
    </div>
    {editor && <Editor courses={courses} initial={editor} close={()=>edit(undefined)} save={c=>{
      const saved = courses.some(x=>x.id===c.id) ? save(editCourse(space,c)) : submit([c])
      if (saved) edit(undefined)
    }}/>}
    {importing && <Importer close={()=>showImport(false)} save={submit}/>}
    {termsOpen && <Modal title="使用条款与免责声明" close={()=>showTerms(false)}>
      <article className="terms-text" tabIndex={0}>
        {license.trim().split(/\r?\n\r?\n/).map(section=>{
          const [title,...lines] = section.split(/\r?\n/)
          return <section key={title}><h3>{title}</h3>{lines.map(line=><p key={line}>{line}</p>)}</section>
        })}
      </article>
    </Modal>}
  </main>
}
