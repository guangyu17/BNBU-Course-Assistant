import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarDays, Globe, ListChecks, Minus, Square, X } from 'lucide-react'
import { beijing, freshWorkspace, type Workspace, type Space } from './model.ts'
import { Plan } from './Plan.tsx'
import { School } from './School.tsx'
import { Records } from './Records.tsx'
import { useRecords } from './useRecords.ts'
import { AutomationPanel, ReminderEditor, computeLeft, type AutoConfig, type AutoLog, type AutoPhase } from './Automation.tsx'
import './app.css'

const storage = 'bnbu.workspace.v1'
const tabs = [
  { id:'plan', name:'我的方案', icon:ListChecks },
  { id:'records', name:'课表与记录', icon:CalendarDays },
  { id:'mis', name:'学校 MIS', icon:Globe },
] as const
type Page = typeof tabs[number]['id']

// The automation block is a separate record from the course plan: it holds the opening time
// and the two switches, and it is replayed into the scheduler on load so a restart at the
// wrong moment does not lose the slip.
function restoreAutomation(): AutoConfig {
  try {
    const raw = localStorage.getItem(storage + '.auto')
    if (raw) {
      const data = JSON.parse(raw)
      if (data && typeof data === 'object') {
        const race = data.race && typeof data.race === 'object' ? data.race : {}
        const autoConfirm = data.autoConfirm !== false
        return {
          at: Number(data.at) || null,
          autoConfirm,
          login: data.login !== false,
          race: {
            enabled: race.enabled === true,
            rounds: Number(race.rounds) > 0 ? Number(race.rounds) : 100,
            lanes: Number(race.lanes) > 0 ? Number(race.lanes) : 3,
            mode: race.mode === 'reload' ? 'reload' : 'replay',
          },
          retries: Number(data.retries) > 0 ? Number(data.retries) : 1,
          pages: Number(data.pages) > 0 ? Number(data.pages) : 1,
        }
      }
    }
  } catch { /* an unreadable record falls back to an empty one */ }
  return { at: null, autoConfirm: true, login: true, race: { enabled: false, rounds: 100, lanes: 3, mode: 'replay' }, retries: 1, pages: 1 }
}

function restore(): Workspace {
  try {
    const raw = localStorage.getItem(storage)
    if (raw) {
      const data = JSON.parse(raw)
      if (data.personal && data.example && data.marks && ['personal','example'].includes(data.scope)) return data
    }
  } catch { /* storage unavailable: an attempted save must fail visibly */ }
  return freshWorkspace()
}

function App() {
  const [ws,update] = useState(restore)
  const latest = useRef(ws)
  const openAfterTask = useRef(false)
  const [page,show] = useState<Page>('plan')
  const [editing,edit] = useState(false)
  const [busy,lock] = useState(false)
  const [now,tick] = useState(Date.now)
  const [error,warn] = useState('')
  const [auto,setAuto] = useState(restoreAutomation)
  const [phase,setPhase] = useState<AutoPhase>('idle')
  const phaseRef = useRef<AutoPhase>('idle')
  phaseRef.current = phase
  const syncedPlan = useRef(false)
  const [logs,setLogs] = useState<AutoLog[]>([])
  const example = ws.scope==='example'
  const reminder = ws.reminder
  const left = computeLeft(auto.at, now)
  const records = useRecords(ws,phase,busy,page,go)

  function commit(patch: Partial<Workspace>) {
    const next = {...latest.current,...patch}
    try { localStorage.setItem(storage,JSON.stringify(next)) }
    catch { warn('未能保存本机记录，请检查存储空间。'); return false }
    latest.current = next
    update(next)
    warn('')
    return true
  }
  function saveAuto(config: AutoConfig) {
    setAuto(config)
    try { localStorage.setItem(storage + '.auto', JSON.stringify(config)); return true }
    catch { warn('未能保存自动化配置。'); return false }
  }
  function save(space:Space) { return commit({[ws.scope]:space}) }
  function go(to:Page) {
    if (busy) return
    if (to==='mis' && example && !commit({scope:'personal'})) return
    show(to)
  }
  function openReminder() {
    if (page==='mis') show('plan')
    edit(true)
  }
  // The scheduler holds its own copy of the plan, so it is refreshed whenever the plan, the
  // marks, or the switches change while armed. It never re-reads the renderer store on its own.
  function buildAutoPlan(config: AutoConfig = auto) {
    return {
      at: config.at!,
      autoConfirm: config.autoConfirm,
      login: config.login,
      space: latest.current.personal,
      marks: latest.current.marks,
      race: { ...config.race },
      retries: config.retries,
      pages: config.pages,
    }
  }
  async function pushPlan() {
    const bridge = window.desktop
    if (!bridge || !auto.at) return
    await bridge.auto.arm(buildAutoPlan())
  }
  async function arm() {
    const bridge = window.desktop
    if (!bridge) { warn('自动化需要桌面版。'); return }
    if (!auto.at) { warn('请先设置开选时间。'); return }
    const result = await bridge.auto.arm(buildAutoPlan())
    if (!result.ok) { warn(result.error || '武装失败'); return }
    warn('')
    setLogs([{ at: Date.now(), line: '已武装，开选前 1 分钟自动准备学校 MIS。' }])
  }
  async function stopAuto() {
    const result = await window.desktop?.auto.stop()
    if (result?.error) warn(result.error)
    setPhase('idle')
  }
  function signInNow() {
    if (phase !== 'idle') { warn('请在定时任务结束后试登录。'); return }
    warn('')
    records.tryLogin()
  }
  useEffect(()=>{
    const timer = setInterval(()=>tick(Date.now()),1000)
    return ()=>clearInterval(timer)
  },[])
  useEffect(()=>{
    const bridge = window.desktop
    if (!bridge) return
    const syncMarks = (incoming?: Workspace['marks']) => {
      if (!incoming) return
      const valid = new Set(latest.current.personal.courses.map(c => c.id))
      const patch = Object.fromEntries(Object.entries(incoming).filter(([id]) => valid.has(id)))
      if (Object.keys(patch).length) commit({ marks: { ...latest.current.marks, ...patch } })
    }
    const off = bridge.auto.observe(e => {
      if (e.kind === 'state') {
        setPhase(e.phase)
        if (e.preparing || e.phase === 'running') show('mis')
      }
      else if (e.kind === 'log') setLogs(prev => [...prev, { at: Date.now(), line: e.line }].slice(-80))
      else if (e.kind === 'marks') syncMarks(e.marks)
    })
    void bridge.auto.state().then(s => {
      if (!s) return
      if (s.preparing || s.running) show('mis')
      if (s.running) setPhase('running')
      else if (s.armed) setPhase('armed')
      else if (!s.plan || s.plan.at <= Date.now()) void records.syncOnStart()
      syncMarks(s.plan?.marks)
    })
    return off
  },[])
  // A run started by the scheduler or restored after a restart still shows its progress, even
  // though this window never called `arm` itself.
  useEffect(()=>{
    if (phase === 'idle' || logs.length) return
    setLogs([{ at: Date.now(), line: phase === 'running' ? '自动化正在执行，请保持软件运行。' : '自动化已武装，等待开选时间。' }])
  },[phase])
  useEffect(()=>{
    if (!syncedPlan.current) { syncedPlan.current = true; return }
    if (auto.at && phaseRef.current === 'armed') void pushPlan()
  },[ws.personal, ws.marks, auto])
  useEffect(()=>{
    if (openAfterTask.current && !busy && !editing && !document.querySelector('dialog[open]')) {
      openAfterTask.current = false
      go('mis')
    }
    if (!reminder || reminder.fired) return
    if (now>=reminder.at) {
      const recent = now-reminder.at<60000
      if (commit({reminder:{...reminder,fired:true,warned:true}}) && recent) {
        window.desktop?.alert('open')
        openAfterTask.current = reminder.open
      }
    } else if (!reminder.warned && reminder.minutes && now>=reminder.at-reminder.minutes*60000) {
      if (commit({reminder:{...reminder,warned:true}})) window.desktop?.alert('before')
    }
  },[now,reminder,busy])
  useEffect(()=>{
    const active = busy || phase !== 'idle' || (reminder && !reminder.fired)
    if (!active) return
    const block = (e:BeforeUnloadEvent)=>{ e.preventDefault(); e.returnValue=true }
    window.addEventListener('beforeunload',block)
    return ()=>window.removeEventListener('beforeunload',block)
  },[busy,reminder,phase])
  return <>
    <header>
      <div className="brand"><img src="./book.svg" alt="" width="36" height="36"/>BNBU 选课助手</div>
      <nav>{tabs.map(({id,name,icon:Icon})=><button key={id} className={page===id?'current':''} disabled={busy} onClick={()=>go(id)}><Icon/>{name}</button>)}</nav>
      <div className="spacer"/>
      <button className="clock" disabled={busy} title="设置开选提醒" onClick={openReminder}>
        <Bell className={(reminder&&!reminder.fired)||phase!=='idle'?'armed':''}/><span>北京时间</span><b>{beijing(now).slice(-8)}</b>
      </button>
      {window.desktop && window.desktop.versions.platform !== 'android' && <div className="window-controls">{([
        ['minimize','最小化',Minus],['maximize','最大化或还原',Square],['close','退出',X],
      ] as const).map(([id,name,Icon])=><button aria-label={name} key={id} onClick={()=>window.desktop!.window(id)}><Icon/></button>)}</div>}
    </header>
    {error && <div className="banner" role="alert"><span className="banner-text">{error}</span><button className="chip" onClick={()=>warn('')}>关闭</button></div>}
    {page==='mis' && records.loginNote && <div className="banner auto-banner" role="status">{records.loginNote}</div>}
    {phase!=='idle' && <div className="banner auto-banner" role="status">
      <span className="banner-text">抢课自动化{phase==='armed'?'已武装':'正在执行'}{left?' · 距开始 '+left:''}{logs.length ? ' · '+logs[logs.length-1].line : '；请保持学校 MIS 窗口可见。'}</span>
      <div className="row">
        {page!=='mis' && phase==='running' && <button className="chip" onClick={()=>go('mis')}>查看 MIS</button>}
        <button className="chip" onClick={stopAuto}>停止自动化</button>
      </div>
    </div>}
    {page==='plan' && <Plan space={ws[ws.scope]} save={save} example={example} now={now} marks={example?{}:ws.marks}
      clearMarks={()=>commit({marks:{}})}
      switchMode={()=>commit({scope:example?'personal':'example'})} preview={()=>records.open('preview')} portal={()=>go('mis')}
      reminder={reminder} setReminder={openReminder}
      automation={example ? null : <AutomationPanel space={ws.personal} marks={ws.marks} config={auto} save={saveAuto}
        reminder={reminder} now={now} phase={phase} left={left} log={logs} onArm={arm} onStop={stopAuto} onSignIn={signInNow}
        onAccountSaved={records.accountSaved} clearLog={()=>setLogs([])}/>}/>}
    {page==='records' && <Records ws={ws} records={records} plan={()=>go('plan')} portal={()=>go('mis')}/>}
    {page==='mis' && <School records={records} space={ws.personal} marks={ws.marks} save={space=>commit({personal:space})}
      mark={marks=>commit({marks})} back={()=>go('plan')} setBusy={lock}/>}
    {editing && <ReminderEditor value={reminder} auto={auto} save={r=>{if(commit({reminder:r}))edit(false)}} close={()=>edit(false)}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
