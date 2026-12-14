import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronRight, ClipboardCheck, Copy, Globe, Home, ListPlus,
  LocateFixed, LockKeyhole, LogOut, Maximize2, Minimize2, MousePointerClick, RefreshCw, RotateCcw, Search, TriangleAlert } from 'lucide-react'
import { blankCourse, identity, normalize, type Course, type Space, type Workspace } from './model.ts'
import type { Info, Issue, PortalState, Ready, Site } from './desktop.d.ts'
import { include, queue } from './plan.ts'
import { markName, markTone } from './Plan.tsx'
import type { RecordsState } from './useRecords.ts'

const bridge = window.desktop
const sites = { mis: 'MIS 选课', mine: '个人课表', notice: '教务通知', timetable: '全校课表' }
const errors: Record<Issue,string> = {
  held: '这个班次已经操作过。请在集中核验中查看记录，勿重复提交。',
  invalid: '请先在方案中补全课号和班次，或从当前课程表重新读取。',
  inactive: '请先在左侧登录学校 MIS，进入选课表后再试。',
  blocked: '请检查登录、未处理的弹窗和当前班次的选课按钮。未自动操作，请在左侧核对。',
  missing: '本页没有找到匹配班次。请展开对应课程类别，检查班次和表头。',
  ambiguous: '本页有多行匹配，已停止。请在左侧核对具体班次。',
  category: '请先点左侧的 Select Course / Item，打开要选的类别，再读取。',
  busy: '上一项操作尚未结束。',
  changed: '页面、班次或有效时间已变化，请重新定位。',
}
const display = (c: Info) => [c.code || (c.misId ? 'ID '+c.misId : '缺课号'), c.section ? c.section+' 班' : '未列班次'].join(' · ')
type Props = { space: Space; marks: Workspace['marks']; save: (s: Space)=>boolean; records: RecordsState;
  mark: (marks: Workspace['marks'])=>boolean; setBusy: (b:boolean)=>void; back: ()=>void }
type Tab = 'plan'|'verify'|'read'

export function School({space, marks, save, mark, setBusy, back, records}: Props) {
  const view = useRef<HTMLDivElement>(null)
  const [portal, state] = useState<PortalState>({ site:'mis', host:'', loading:true, error:'', back:false, forward:false })
  const [tab, setTab] = useState<Tab>('plan')
  const [selected, pick] = useState('')
  const [message, note] = useState('')
  const [ready, review] = useState<Ready>()
  const [working, work] = useState(false)
  const [auto, setAuto] = useState(false)
  const [advance, setAdvance] = useState(true)
  const [items, list] = useState<Course[]>([])
  const [checked, check] = useState<string[]>([])
  const [matches, compare] = useState<string[]|null>(null)
  const [search, filter] = useState('')
  const [expandWeb, setExpandWeb] = useState(false)
  const gate = useRef(false)
  const session = useRef(0)
  const groups = queue(space,marks)
  const options = groups.filter(g=>g.next).map(g=>g.next!)
  const target = options.find(c=>c.id===selected) ?? options[0]
  const pending = space.courses.filter(c=>marks[c.id]==='pending').length
  const done = space.courses.filter(c=>marks[c.id]==='done').length
  const live = !!bridge && portal.site==='mis' && !portal.loading && !portal.error && !records.signing
  const showList = items.filter(c=>normalize([c.code,c.title,c.section,c.misId].join(' ')).includes(normalize(search)))

  useLayoutEffect(()=>{
    if (!bridge) return
    const container = view.current!
    const layout = ()=>{
      const {x,y,width,height} = container.getBoundingClientRect()
      bridge.showPortal({x:Math.round(x),y:Math.round(y),width:Math.floor(width),height:Math.floor(height)})
    }
    const stop = bridge.observePortal(next=>{
      state(next)
      if (next.loading || next.error || next.site !== 'mis') { review(undefined); compare(null) }
    })
    const resize = new ResizeObserver(layout)
    resize.observe(container)
    const root = document.getElementById('root')
    if (root) resize.observe(root)
    window.addEventListener('resize', layout)
    layout()
    void bridge.portal('mis')
    return ()=>{ session.current++; window.removeEventListener('resize', layout); resize.disconnect(); stop(); bridge.cancelSelection(); bridge.showPortal(null) }
  },[])
  useLayoutEffect(()=>{
    if (ready) document.querySelector('.ready')?.scrollIntoView({block:'nearest'})
    else if (message) document.querySelector('.side-body')?.scrollTo(0,0)
  },[ready,message])
  function reset() {
    review(undefined)
    compare(null)
    note('')
    bridge?.cancelSelection()
  }
  function changeTab(to: Tab) {
    if (gate.current) return
    reset()
    setTab(to)
  }
  function navigate(action: Parameters<NonNullable<typeof bridge>['portal']>[0]) {
    if (gate.current) return
    if (action==='clear' && !confirm('清除学校登录会话？本机选课清单和核验标记会保留。')) return
    if (pending && ['back','forward','reload','home'].includes(action) &&
      !confirm('有待核验的班次。请勿重新发送表单，确定要离开当前页面吗？')) return
    reset()
    list([])
    check([])
    setTab('plan')
    void bridge?.portal(action)
  }
  function lock(b: boolean) {
    gate.current = b
    work(b)
    setBusy(b)
  }
  async function inspect(kind:'locate'|'read'|'verify') {
    if (!live || gate.current) return
    const revision = session.current
    lock(true)
    reset()
    try {
      const result = await bridge!.inspect(kind==='locate' ? {
        code:target.code,section:target.section,title:target.title,misId:target.misId,
      } : null)
      if (revision !== session.current) return
      if (result.status==='ready') review(result)
      else if (result.status==='list') {
        if (kind === 'verify') {
          const found = space.courses.filter(c=>result.rows.some(r=>
            c.code && c.section ? normalize(c.code)===normalize(r.code) && normalize(c.section)===normalize(r.section) :
            !!c.misId && c.misId===r.misId && normalize(c.title)===normalize(r.title)))
          compare(found.map(c=>c.id))
          note('只表示本页出现了该班次。请确认左侧是已选清单，再逐项标记。')
        } else {
          // For previews, only attach times to the exact classes already read by MIS.
          const schedule = await bridge!.readTimetable('catalog').catch(()=>null)
          if (revision !== session.current) return
          const byClass = new Map(schedule?.status==='ok' ? schedule.courses.filter(c=>c.code && c.section)
            .map(c=>[JSON.stringify([normalize(c.code),normalize(c.section)]),c]) : [])
          list(result.rows.map(row=>{
            const timing = byClass.get(JSON.stringify([normalize(row.code),normalize(row.section)]))
            return {...blankCourse(),...row,slots:timing?.slots ?? [],teacher:timing?.teacher ?? ''}
          }))
          filter('')
          check([])
          setTab('read')
        }
      } else note(errors[result.status])
    } catch { note('读取中断，请检查学校页面是否已打开。') }
    finally { lock(false) }
  }
  async function submit() {
    if (!live || !ready || !target || gate.current || marks[target.id]) return
    const revision = session.current
    lock(true)
    review(undefined)
    // Journal unknown first: navigation, an interrupted call or app closure must not offer an automatic retry.
    if (!mark({...marks,[target.id]:'pending'})) { lock(false); note('无法保存待核验记录，没有提交。'); return }
    note('正在操作 '+display(target)+'，请留意左侧弹窗。')
    try {
      const status = await bridge!.submit(ready.ticket,auto)
      if (session.current !== revision) return
      records.outcome(target.id, status)
      if (status in errors) { mark(marks); note(errors[status as Issue]); return }
      const hint = status==='confirmed' ? '已点击同班次确认。' : status==='manual' ? '请在左侧亲自核对弹窗。' :
        status==='clicked' ? '已点击选课，请检查是否还需确认。' : '请在左侧核对处理结果。'
      note(display(target)+'：'+hint+' 不代表已选上。')
      const next = options.find(c=>c.id!==target.id)
      if (advance && next && status!=='manual') pick(next.id)
      else { setTab('verify'); pick('') }
    } catch { note('通信中断，结果未知。请在学校已选清单中核对，不要重复提交。'); setTab('verify') }
    finally { lock(false) }
  }
  function reconcile(c: Course, value?: 'done'|'full') {
    const next = { ...marks }
    if (!value) {
      if (!confirm('只解除本机标记，不会撤回学校记录。请先确认 MIS 中没有待处理的提交。')) return
      delete next[c.id]
    } else next[c.id] = value
    if (mark(next)) {
      if (!value) bridge?.release({code:c.code,section:c.section,title:c.title,misId:c.misId})
      note(value ? display(c)+'：已在本机标记为“'+markName[value]+'”。' : '已解除本机标记。')
    }
  }
  function clearAllMarks() {
    if (!confirm('清空全部本机核验标记？不会撤回学校已选记录。请先确认 MIS 中没有待处理的提交。')) return
    for (const c of space.courses) {
      if (marks[c.id]) bridge?.release({ code: c.code, section: c.section, title: c.title, misId: c.misId })
    }
    if (mark({})) note('已清空全部本机标记。')
  }
  const copy = async (s:string)=>{
    try { await navigator.clipboard.writeText(s); note('已复制 '+s) } catch { note('请手动复制：'+s) }
  }
  return <main className={'school' + (expandWeb ? ' web-expanded' : '')}>
    <div className="browser">
      <div className="tools row">
        <button title="后退" className="icon" disabled={working||!!pending||!portal.back} onClick={()=>navigate('back')}><ArrowLeft/></button>
        <button title="前进" className="icon" disabled={working||!!pending||!portal.forward} onClick={()=>navigate('forward')}><ArrowRight/></button>
        <button title={pending?'有待核验记录，暂不刷新':'刷新'} className="icon" disabled={working||!!pending} onClick={()=>navigate('reload')}><RefreshCw className={portal.loading&&bridge?'spin':''}/></button>
        <button title="返回入口" className="icon" disabled={working} onClick={()=>navigate('home')}><Home/></button>
        <span className="host">{portal.host?<LockKeyhole/>:<Globe/>}{portal.host||'学校浏览器'}</span>
        <select aria-label="学校网站" disabled={working} value={portal.site} onChange={e=>navigate(e.target.value as Site)}>
          {Object.entries(sites).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        {bridge && bridge.versions.platform!=='android' && <button className="chip" disabled={!!ready||records.disabled||portal.loading}
          onClick={()=>records.read(portal.site==='mine'?'visible':'mis')}><CalendarDays/>{records.reading?'读取中':'读取课表'}</button>}
        <button title={expandWeb ? '恢复分屏' : '放大网页'} aria-label={expandWeb ? '恢复分屏' : '放大网页'}
          className="icon mobile-only" onClick={()=>setExpandWeb(v=>!v)}>
          {expandWeb ? <Minimize2/> : <Maximize2/>}
        </button>
        <button title="清除学校会话" className="icon" onClick={()=>navigate('clear')} disabled={working}><LogOut/></button>
      </div>
      <div className="view" ref={view}>
        {!bridge && <div className="empty"><Globe/><h2>请使用客户端打开学校网页</h2><p>浏览器预览仅支持课程规划和课表预览。</p></div>}
      </div>
      <div className={'browser-help '+(portal.error?'warning':'')}>{portal.error||(portal.site==='mine'?'在个人课表页选择学期，查询后点击「读取课表」。':'登录后依次打开 Course Registration → Course Selection → Select Course / Item。')}</div>
    </div>
    <aside className="side">
      <div className="side-top">
        <div className="row between"><h2>选课助手</h2><small>已核对 {done} / {groups.length} 门</small></div>
        <div className="switch"><button disabled={working} className={tab!=='verify'?'active':''} onClick={()=>changeTab('plan')}>选课清单</button>
          <button disabled={working} className={tab==='verify'?'active':''} onClick={()=>changeTab('verify')}>集中核验{pending?' · '+pending:''}</button></div>
      </div>
      <div className="side-body" key={tab}>
        {message && <div className="hint" role="status">{message}</div>}
        {!working && !ready && records.book.entries.length>0 && <button className="text" onClick={()=>records.open('actual')}>查看实际课表与记录<ChevronRight/></button>}
        {tab==='plan' && <>
          <strong>1　登录并打开课程表</strong>
          <p>在左侧打开要选的类别。已有方案可直接定位，没准备方案可多选导入。</p>
          <button className="wide" disabled={!live||working} onClick={()=>inspect('read')}><ListPlus/>读取本页课程</button>
          <hr/>
          <div className="row between"><strong>2　按顺序选课</strong><button disabled={working} className="text" onClick={back}>调整方案<ChevronRight/></button></div>
          {!target && !working && <p>{!groups.length?'清单为空，请先读取课程或添加方案。':'没有待提交的首选。请前往“集中核验”查看结果。'}</p>}
          {target && !working && <><select aria-label="当前课程" value={target.id} onChange={e=>{ reset(); pick(e.target.value) }}>
            {options.map((c,i)=><option value={c.id} key={c.id}>{i+1}. {c.title} · {c.section||c.misId||'班次待补'}</option>)}
          </select>
          <div className="row wrap">{[target.code,target.section].filter(Boolean).map((s,i)=><button className="chip" key={i} onClick={()=>copy(s)}>{s}<Copy/></button>)}
            {target.misId && <small>ID {target.misId}</small>}
          </div>
          <label className="check"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>自动确认同一课号、班次的网页弹窗</label>
          <label className="check"><input type="checkbox" checked={advance} onChange={e=>setAdvance(e.target.checked)}/>提交后移到下一门（不自动提交）</label>
          {ready ? <div className="ready">
            <b>请核对左侧高亮行</b><strong>{ready.info.title}</strong><div>{display(ready.info)}</div>
            <small>{ready.native?'学校原生表单':'学校选课按钮'} · 本次会操作真实页面</small>
            <button className="primary wide" onClick={submit} disabled={!live}><MousePointerClick/>确认并提交一次</button>
            <button className="text" onClick={reset}>取消定位</button>
          </div> : <button className="primary wide" disabled={!live} onClick={()=>inspect('locate')}><LocateFixed/>在 MIS 定位班次</button>}
          </>}
          <small>浏览器和系统确认框请亲自处理。只有核对首选满员后，才会列出备选。</small>
          <hr/><strong>3　核对已选清单</strong><p>全部操作结束后，打开学校已选清单，在“集中核验”里逐门核对。</p>
        </>}
        {tab==='read' && <>
          <strong>勾选要带入方案的班次</strong>
          <p>仅读取当前页前 500 个班次。先勾选的优先，同课号合并到一组。</p>
          <label className="search"><Search/><input placeholder="搜索课程或班次" value={search} onChange={e=>filter(e.target.value)}/></label>
          <div className="row between"><button className="text" onClick={()=>check([...new Set([...checked,...showList.map(c=>c.id)])])}>全选当前结果</button>
            <button className="text" onClick={()=>check([])}>清空勾选</button></div>
          {showList.map(c=><label className="check item" key={c.id}><input type="checkbox" checked={checked.includes(c.id)} onChange={e=>check(e.target.checked?[...checked,c.id]:checked.filter(id=>id!==c.id))}/>
            <span><b>{c.title}</b><small>{display(c)}</small></span></label>)}
          {!showList.length && <p>没有找到该课程。</p>}
        </>}
        {tab==='verify' && <>
          <div className="row between">
            <strong>请先在左侧打开 MIS 已选清单</strong>
            {space.courses.some(c => marks[c.id]) &&
              <button className="text small-link" disabled={working} onClick={clearAllMarks}><RotateCcw/>清空标记</button>}
          </div>
          <p>比对课号和班次，不会发送选课请求。未匹配不等于失败；满员请以学校提示为准。</p>
          <button className="wide" disabled={!live||working||!groups.length} onClick={()=>inspect('verify')}><ClipboardCheck/>比对当前页</button>
          {groups.map(({group},i)=><div className="verify-group" key={group[0].id}>
            {group.map((c,j)=><div key={c.id}>
              <b>{j?'备选 '+j:i+1+'.'} {c.title}</b><small>{display(c)}</small>
              <div className="row wrap"><span className={'tag '+(marks[c.id] ? markTone[marks[c.id]] : 'grey')}>{markName[marks[c.id]]||'未标记'}</span>
                {matches && <small className={matches.includes(c.id)?'good':''}>{matches.includes(c.id)?'本页匹配':'本页未匹配'}</small>}</div>
              <div className="row wrap">
                {!group.some(item=>marks[item.id]==='done'|| (item!==c && marks[item.id]==='pending')) && <>
                  <button className="chip" disabled={working} onClick={()=>reconcile(c,'done')}><Check/>已选上</button>
                  {marks[c.id]!=='full' && <button className="chip" disabled={working} onClick={()=>reconcile(c,'full')}>已满员</button>}
                </>}
                {marks[c.id] && <button className="text" disabled={working} onClick={()=>reconcile(c)}>解除标记</button>}
              </div>
            </div>)}
          </div>)}
          {!groups.length && <p><TriangleAlert/>还没有个人课程。</p>}
        </>}
      </div>
      {tab==='read' && <div className="side-bottom"><button className="primary wide" disabled={!checked.length} onClick={()=>{
        const chosen = checked.map(id=>items.find(c=>c.id===id)!)
        const unique = new Set(chosen.map(identity))
        if (unique.size!==chosen.length) { note('多行使用同一课号和班次，请只保留其中一个。'); return }
        if (!save(include(space,chosen,marks))) { note('保存失败，勾选内容已保留。'); return }
        changeTab('plan')
        note('已处理 '+chosen.length+' 个班次，已标记的课程保持不变。')
      }}>加入方案 · {checked.length} 个班次</button></div>}
    </aside>
  </main>
}
