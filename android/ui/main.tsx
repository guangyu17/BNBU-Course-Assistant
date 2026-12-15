import '../../public/android-bridge.js'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarDays, Globe, KeyRound, ListChecks, Square } from 'lucide-react'
import { beijing, countdown, freshWorkspace, type Workspace } from '../../src/model.ts'
import { Plan } from '../../src/Plan.tsx'
import { School } from '../../src/School.tsx'
import { Records } from '../../src/Records.tsx'
import { useRecords } from '../../src/useRecords.ts'
import { ReminderEditor } from '../../src/Automation.tsx'
import type { PortalState } from '../../src/desktop.d.ts'
import { Setup, type Run } from './Run.tsx'
import { processPlan } from './schedule.ts'
import '../../src/app.css'
import './mobile.css'

declare global {
  interface Window {
    __AndroidHost: {send(method: string, params: string): void}
    androidBack: () => boolean
    androidClock: (id: number, offset: number | null) => void
  }
}
const storage = 'bnbu.workspace.v1'
const desktop = window.desktop!
const tabs = [
  ['plan','我的方案',ListChecks], ['records','课表记录',CalendarDays], ['mis','学校 MIS',Globe],
] as const
type Tab = typeof tabs[number][0]

function restore(): Workspace {
  const json = localStorage.getItem(storage)
  return json ? JSON.parse(json) : freshWorkspace()
}

function App() {
  const [ws, setWorkspace] = useState(restore)
  const current = useRef(ws)
  const [page, setPage] = useState<Tab>('plan')
  const [now, tick] = useState(Date.now)
  const [busy, lock] = useState(false)
  const [editor, edit] = useState(false)
  const [message, note] = useState('')
  const [portal, update] = useState<PortalState>()
  const [account, setAccount] = useState('')
  const [run, setRun] = useState<Run>()
  const [preparing, prepare] = useState<Run>()
  const coursePage = useRef<Run | undefined>(undefined)
  const [progress, status] = useState('')
  const active = useRef<Run | undefined>(undefined)
  const attempted = useRef<Run | undefined>(undefined)
  const opened = useRef<Run | undefined>(undefined)
  const [clock, setClock] = useState<number | null | undefined>()
  const [syncing, setSyncing] = useState(false)
  const clockId = useRef(0)
  const corrected = now + (clock ?? 0)
  const clockText = syncing ? '校时中' : clock == null ? (clock === null ? '校时失败，使用手机时间' : '手机时间') : '已按 MIS 校时'
  const example = ws.scope === 'example'
  const reminder = ws.reminder
  const ready = portal?.site === 'mis' && !portal.loading && !portal.error
  const records = useRecords(ws,run ? progress ? 'running' : 'armed' : 'idle',busy,page,go)

  function commit(patch: Partial<Workspace>) {
    const next = {...current.current, ...patch}
    try { localStorage.setItem(storage, JSON.stringify(next)) }
    catch { note('无法保存手机记录，请检查存储空间。'); return false }
    current.current = next
    setWorkspace(next)
    return true
  }
  function go(to: Tab) {
    if (busy || active.current) return
    if (to === 'mis' && example && !commit({scope:'personal'})) return
    note('')
    if (to !== page) update(undefined)
    setPage(to)
  }
  function sync() {
    if (syncing) return
    setSyncing(true)
    window.__AndroidHost.send('clock:sync', JSON.stringify({id:++clockId.current}))
  }
  useEffect(()=>{
    window.androidClock = (id, offset) => {
      if (id !== clockId.current) return
      setSyncing(false)
      setClock(offset)
    }
  },[])
  function stop(reason: string) {
    active.current = undefined
    setRun(undefined)
    prepare(undefined)
    coursePage.current = undefined
    desktop.cancelSelection()
    status('')
    note(reason)
  }
  async function login() {
    const result = await desktop.vault.verify(account, '')
    note(result.note || result.error || '')
  }
  function courses() { window.__AndroidHost.send('mis:classes','null') }
  async function checkForms() {
    const result = await desktop.inspect(null)
    if (!run || active.current !== run || coursePage.current !== run || run.at <= Date.now() + (clock ?? 0)) return
    if (result.status !== 'list') { note('已进入选课页，请展开课程类别。'); return }
    const {forms,fields} = result.hints
    note('已进入选课页，已预读 ' + result.rows.length + ' 个班次，' + forms + ' 个 select.do 表单，' +
      fields + ' 个行内选课标识。到点再提交。')
  }
  useEffect(() => {
    void records.syncOnStart()
    const timer = setInterval(()=>tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (page !== 'mis') return
    void desktop.vault.status().then(v=>setAccount(v?.account || ''))
    return desktop.observePortal(update)
  }, [page])

  useEffect(() => {
    window.__AndroidHost.send('awake',JSON.stringify({enabled:!!run || !!(reminder && !reminder.fired)}))
  }, [run,reminder])
  useEffect(() => {
    if (!reminder || reminder.fired || corrected < reminder.at - reminder.minutes * 60000) return
    if (corrected >= reminder.at) {
      if (editor || busy || document.querySelector('dialog[open]')) return
      if (!commit({reminder:{...reminder,fired:true,warned:true}})) return
      if (corrected - reminder.at < 60000 && !active.current) {
        desktop.alert('open')
        if (reminder.open) go('mis')
      }
    } else if (!reminder.warned && commit({reminder:{...reminder,warned:true}})) desktop.alert('before')
  }, [corrected, reminder, editor, busy])

  useEffect(() => {
    if (!run || progress) return
    let timer: number
    const live = () => active.current === run && !document.hidden
    const cancel = () => { if (active.current === run) stop('已停止定时选课。请核对已操作的班次。') }
    const fire = async () => {
      if (!live()) { cancel(); return }
      const left = run.at - Date.now() - (clock ?? 0)
      if (left > 60000) { timer = window.setTimeout(fire, Math.min(left - 60000,30000)); return }
      if (preparing !== run) {
        prepare(run)
        void desktop.portal('mis')
        return
      }
      if (left > 0) { timer = window.setTimeout(fire, left); return }
      if (left < -15000) { stop('已错过开选时刻，请手动核对。'); return }
      if (coursePage.current !== run) { timer = window.setTimeout(fire, 150); return }
      note('')
      try {
        const end = await processPlan(run,current.current,live,marks=>commit({marks}),status)
        if (live()) stop(end)
      } catch { if (live()) stop('操作中断，请在已选清单核对后继续。') }
    }
    void fire()
    return () => window.clearTimeout(timer)
  }, [run, clock, preparing, !!progress])
  useEffect(() => {
    const pause = () => { if (active.current) stop('离开应用，定时选课已停止。请核对已操作的班次。') }
    window.addEventListener('android-pause', pause)
    return () => window.removeEventListener('android-pause', pause)
  }, [])
  useEffect(() => {
    const loaded = coursePage.current
    coursePage.current = undefined
    if (run && progress && active.current === run && (!ready || !portal.electivePage)) {
      stop('选课页已变化，已停止后续提交。请核对已操作的班次。')
      return
    }
    if (!run || preparing !== run || !ready || progress || active.current !== run) return
    if (portal.loginPage) {
      opened.current = undefined
      if (run.login && attempted.current !== run) {
        attempted.current = run
        void login()
      } else note('请在 MIS 完成登录，保持选课页打开。')
    } else if (!portal.electivePage) {
      if (opened.current !== run) {
        opened.current = run
        courses()
      }
    } else {
      opened.current = run
      coursePage.current = run
      if (loaded !== run) {
        note('已进入选课页，请展开所需课程类别，等待开选。')
        if (run.at > Date.now() + (clock ?? 0)) void checkForms()
      }
    }
  }, [portal,run,preparing,progress])
  useEffect(() => {
    if (!run || preparing !== run || progress || !ready || !portal.electivePage) return
    // Pick up categories opened since the first read without reloading MIS.
    const delay = run.at - Date.now() - (clock ?? 0) - 3000
    if (delay <= 0) return
    const timer = window.setTimeout(() => {
      if (coursePage.current === run && active.current === run && Date.now() + (clock ?? 0) < run.at) void checkForms()
    },delay)
    return () => window.clearTimeout(timer)
  }, [run, preparing, !!progress, ready, portal?.electivePage, clock])
  useEffect(() => {
    window.androidBack = () => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
      if (dialog) { dialog.dispatchEvent(new Event('cancel')); return true }
      if (busy) return true
      if (run) { if (confirm('停止定时选课并退出等待？')) stop('已停止定时选课。'); return true }
      if (page === 'mis') {
        const button = document.querySelector<HTMLButtonElement>('button[aria-label="恢复分屏"]') ??
          document.querySelector<HTMLButtonElement>('button[title="后退"]:enabled')
        if (button) { button.click(); return true }
      }
      if (page === 'plan') return false
      go('plan')
      return true
    }
  })
  return <>
    <header>
      <div className="brand"><img src="./book.svg" alt="" width="29" height="29"/>BNBU 选课助手</div>
      <div className="spacer" />
      <button className="clock" aria-label="设置开选提醒" disabled={busy || !!run} onClick={()=>{
        if (page === 'mis') go('plan')
        edit(true)
      }}>
        <Bell className={run || (reminder && !reminder.fired) ? 'armed' : ''}/><span>北京时间</span><b>{beijing(corrected).slice(-8)}</b>
      </button>
      <nav>{tabs.map(([id,name,Icon])=><button className={page===id?'current':''}
        key={id} disabled={busy || !!run} onClick={()=>go(id)}><Icon/>{name}</button>)}</nav>
    </header>
    {message && <div className="banner" role="status"><span>{message}</span><button className="chip" onClick={()=>note('')}>关闭</button></div>}
    {page==='mis' && records.loginNote && <div className="banner auto-banner" role="status">{records.loginNote}</div>}
    {run && <div className="banner auto-banner"><b>{progress || (preparing === run ? '准备选课' : clockText) + ' · ' + countdown(run.at-corrected)}</b>
      <button className="chip" onClick={()=>stop('已停止。请核对已操作的班次。')}><Square/>停止</button></div>}
    {page === 'plan' && <Plan space={ws[ws.scope]} save={space=>commit({[ws.scope]:space})} example={example}
      switchMode={()=>commit({scope:example?'personal':'example'})} preview={()=>records.open('preview')} portal={()=>go('mis')}
      marks={example?{}:ws.marks} clearMarks={()=>commit({marks:{}})} now={corrected}
      reminder={reminder} setReminder={()=>edit(true)}
      automation={example ? null : <Setup workspace={ws} reminder={reminder} clockText={clockText} syncing={syncing} sync={sync} onAccountSaved={records.accountSaved} start={value=>{
        if (value.at <= corrected) { note('请选择晚于当前校准时间的时刻。'); return }
        go('mis')
        active.current=value
        sync()
        setRun(value)
      }}/>}/>}
    {page === 'records' && <Records ws={ws} records={records} plan={()=>go('plan')} portal={()=>go('mis')}/>}
    {page === 'mis' && <>
      <div className={'address row' + (portal?.loginPage ? ' login-page' : '')}>
        <span className="grow">{portal?.host || '学校浏览器'}</span>
        {run && !progress && ready && portal.electivePage && <button className="text" onClick={checkForms}>检查表单</button>}
        {account && <button className="text" disabled={!ready || busy || !!progress || records.signing} onClick={login}><KeyRound/>登录</button>}
        <button className="text" disabled={!ready || busy || !!progress || records.signing} onClick={courses}>选课页</button>
        {!run && <button className="text" disabled={records.disabled || portal?.loading}
          onClick={()=>records.read(portal?.site==='mine'?'visible':'mis')}>{records.reading?'读取中':'读取课表'}</button>}
      </div>
      <School records={records} space={ws.personal} marks={ws.marks} save={space=>commit({personal:space})} mark={marks=>commit({marks})}
        setBusy={lock} back={()=>go('plan')}/>
    </>}
    {editor && <ReminderEditor value={reminder} close={()=>edit(false)} save={r=>{if(commit({reminder:r}))edit(false)}}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
