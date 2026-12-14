import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { observeMarks, receipt, verify, type Book } from './records.ts'
import { loginToMis } from './misLogin.ts'
import type { Workspace } from './model.ts'

const storage = 'bnbu.selection.book.v1'
export type RecordTab = 'history' | 'preview' | 'actual'
const problems = {
  login: '请先在学校 MIS 登录，再读取个人课表。',
  unrecognized: '没有识别出个人课表。请在学校 MIS 切换到「个人课表」，选择学期并查询，再点读取课表。',
  network: '未能载入 MIS 个人课表，请检查网络后重试。',
  busy: '学校浏览器正在处理其他操作，请稍后再读。',
}
function restore(): Book {
  const raw = localStorage.getItem(storage)
  if (raw) {
    try {
      const book = JSON.parse(raw)
      if (Array.isArray(book.entries) && (!book.snapshot || Array.isArray(book.snapshot.courses))) return book
    } catch { /* unreadable local data */ }
  }
  return {entries:[], snapshot:null}
}

export type RecordsState = ReturnType<typeof useRecords>
export function useRecords(ws: Workspace, phase: 'idle'|'armed'|'running', busy: boolean, page: string, show: (page:'records'|'mis') => void) {
  const [book, update] = useState(restore)
  const [tab, select] = useState<RecordTab>('history')
  const [reading, load] = useState(false)
  const [signing, setSigning] = useState(false)
  const [loginRequest, setLoginRequest] = useState('')
  const [loginNote, note] = useState('')
  const opened = useRef(false)
  const [error, warn] = useState('')
  const [storageError, report] = useState('')
  const current = useRef(book)
  const last = useRef<Workspace['marks'] | null>(null)
  const previous = useRef(phase)
  const completed = useRef(false)
  const fetching = useRef(false)
  const [refresh, request] = useState(false)
  const screen = useRef({phase,busy,page})
  screen.current = {phase,busy,page}

  function save(next: Book) {
    current.current = next
    update(next)
    try { localStorage.setItem(storage, JSON.stringify(next)); report('') }
    catch { report('本机存储空间不足，最新记录仅在本次打开期间可见。') }
  }
  function open(to: RecordTab) {
    select(to)
    show('records')
  }
  useLayoutEffect(() => {
    const before = last.current
    const running = phase === 'running' || previous.current === 'running'
    const entries = observeMarks(current.current.entries, ws.personal.courses, ws.marks, before ?? {}, before ? Date.now() : 0, running)
    if (before) {
      const changed = Object.keys(ws.marks).filter(id => ws.marks[id] !== before[id])
      if (running && changed.length) completed.current = true
      if (!running && changed.some(id => ws.marks[id] === 'done')) request(true)
    }
    last.current = ws.marks
    save({...current.current, entries})
  },[ws.marks])

  async function read(source: 'records'|'mis'|'visible'|'refresh'|'afterLogin'|'afterOpen' = 'records') {
    if (phase !== 'idle' || busy || fetching.current) return
    if (!window.desktop) { warn('请使用客户端读取学校课表。'); return }
    request(false)
    const pending = new Set(current.current.entries.filter(e => e.active && e.result === 'pending'))
    fetching.current = true
    load(true)
    warn('')
    const bridge = window.desktop
    const fromSchool = source === 'mis' || source === 'visible'
    const interactive = fromSchool || source === 'records'
    const reply = await bridge.readTimetable(source==='visible' ? 'visible' : undefined).catch(() => ({status:'network' as const}))
    const saved = reply.status === 'login' && interactive ? await bridge.vault.status().catch(()=>null) : null
    fetching.current = false
    load(false)
    if (saved?.account && screen.current.phase==='idle' && !screen.current.busy && screen.current.page===(fromSchool?'mis':'records')) {
      setLoginRequest(saved.account)
      show('mis')
      return
    }
    if (reply.status === 'ok') {
      const snapshot = {at:Date.now(),term:reply.term,courses:reply.courses}
      save({snapshot, entries:verify(current.current.entries, snapshot, pending)})
    } else if (reply.status === 'login' && (source==='afterLogin' || source==='afterOpen')) {
      const message = 'MIS 未确认登录，请检查保存的账号密码或在学校网页完成验证。'
      note(message)
      warn(message)
      return
    } else warn(saved?.locked ? '无法读取本机账号，请重新保存账号密码。' : problems[reply.status])
    if ((fromSchool || source==='afterLogin') && screen.current.page === 'mis' && !screen.current.busy && screen.current.phase === 'idle') open('actual')
  }
  function tryLogin() {
    open('actual')
    void read()
  }
  async function syncOnStart() {
    const saved = await window.desktop?.vault.status()
    const state = screen.current
    if (!saved?.account || state.phase !== 'idle' || state.busy || state.page !== 'plan' ||
        fetching.current || document.querySelector('dialog[open]')) return
    tryLogin()
  }
  async function accountSaved(account: string, previousAccount: string) {
    // The browser may still belong to a different account. A fresh sign-in
    // verifies the newly saved password even if the old session was valid.
    if (account !== previousAccount) save({...current.current, snapshot:null})
    open('actual')
    warn('')
    load(true)
    fetching.current = true
    try {
      await window.desktop!.portal('clear')
      const state = screen.current
      if (state.phase !== 'idle' || state.busy || state.page !== 'records') return
      setLoginRequest(account)
      show('mis')
    } catch {
      warn('账号已保存，未能重置学校会话。请清除学校会话后重新登录。')
    } finally {
      fetching.current = false
      load(false)
    }
  }
  // A direct visit may sign in once. An expired timetable request explicitly
  // asks for a new login, even if the MIS tab was already open.
  useEffect(()=>{
    if (page !== 'mis') { opened.current = false; note(''); setLoginRequest(''); return }
    if (opened.current && !loginRequest) return
    opened.current = true
    if (phase !== 'idle' || !window.desktop) return
    const bridge = window.desktop
    const controller = new AbortController()
    const {signal} = controller
    async function login() {
      const account = loginRequest || (await bridge.vault.status())?.account
      if (!account || signal.aborted || screen.current.busy) return
      setSigning(true)
      note('正在使用本机保存的账号登录 MIS…')
      const result = await loginToMis(account, !!loginRequest, signal)
      if (signal.aborted) return
      note('')
      if (result === 'submitted') await read(loginRequest ? 'afterLogin' : 'afterOpen')
    }
    void login().catch(e=>{
      if (!signal.aborted) {
        note(e.message)
        if (loginRequest) warn(e.message)
      }
    }).finally(()=>{
      if (!signal.aborted) { setSigning(false); setLoginRequest('') }
    })
    return ()=>{controller.abort(); setSigning(false)}
  },[page,loginRequest,phase])
  function outcome(id: string, status: string) {
    const entries = receipt(current.current.entries, id, status)
    if (entries !== current.current.entries) save({...current.current,entries})
    if (['chosen','full','confirmed','clicked','pending'].includes(status)) request(true)
  }

  useEffect(() => {
    if (previous.current === 'running' && phase === 'idle' && completed.current) {
      completed.current = false
      if (!document.hidden || window.desktop?.versions.platform !== 'android') {
        if (!busy && !document.querySelector('dialog[open]')) open('actual')
        request(true)
      }
    }
    previous.current = phase
  },[phase])
  useEffect(() => {
    if (!refresh || busy || phase !== 'idle' || reading) return
    const timer = window.setTimeout(() => void read('refresh'), 800)
    return () => window.clearTimeout(timer)
  },[refresh, busy, phase, reading])
  return {book, tab, select, open, read, tryLogin, syncOnStart, accountSaved, outcome, reading, signing, loginNote, error, storageError, disabled:busy || reading || signing || phase!=='idle'}
}
