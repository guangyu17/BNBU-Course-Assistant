import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, KeyRound, Play, ShieldCheck, Square, TriangleAlert, Trash2, Zap } from 'lucide-react'
import { beijing, countdown, dateInput, timestamp, type Reminder, type Space, type Workspace } from './model.ts'
import { Modal } from './Plan.tsx'

export type AutoConfig = {
  at: number | null
  autoConfirm: boolean
  login: boolean
}
export type AutoLog = { at: number; line: string }
export type AutoPhase = 'idle' | 'armed' | 'running'

const bridge = () => window.desktop

// The setup a student does while practising: account, opening time, and the switches that
// decide what the run may do unattended. Everything here is local to this device.
export function AutomationPanel({ space, marks, config, save, phase, left, log, onArm, onStop, onSignIn, setLog, setPhase }: {
  space: Space
  marks: Workspace['marks']
  config: AutoConfig
  save: (c: AutoConfig) => boolean
  phase: AutoPhase
  left: string | null
  log: AutoLog[]
  onArm: () => void
  onStop: () => void
  onSignIn: () => void
  setLog: (l: AutoLog[]) => void
  setPhase: (p: AutoPhase) => void
}) {
  const [vault, setVault] = useState<{ available: boolean; account: string; locked: boolean } | null>(null)
  const [editing, setEditing] = useState(false)
  const todo = space.plan.filter(g => g.length && !g.some(id => marks[id])).length

  const refresh = () => { void bridge()?.vault.status().then(setVault) }
  useEffect(() => {
    refresh()
    if (!bridge()) return
    const off = bridge()!.auto.observe(e => {
      if (e.kind === 'log') setLog([...logRef.current, { at: Date.now(), line: e.line }].slice(-80))
      else if (e.kind === 'state') setPhase(e.phase)
      else if (e.kind === 'saved') refresh()
    })
    return off
  }, [])
  const logRef = useRef(log)
  logRef.current = log

  const armed = phase === 'armed'
  const running = phase === 'running'
  return <section className="panel pad stack auto">
    <div className="row between"><h2><Zap/>抢课自动化</h2>
      <span className={'tag ' + (running ? 'green' : armed ? 'amber' : 'grey')}>
        {running ? '执行中' : armed ? '已武装' : '未启用'}
      </span></div>
    <p className="muted">到点后自动打开 MIS、用本机保存的账号登录，再按方案顺序点一遍每门课的选课按钮。每门只点一次，不做重复发送。</p>

    <div className="cred">
      <div className="row between">
        <strong><KeyRound/>{vault?.account ? '账号 ' + vault.account : vault?.locked ? '已保存（本机无法解密）' : '还未保存账号'}</strong>
        {vault?.account && <button className="text" onClick={() => { void bridge()?.vault.clear().then(refresh); setLog([]) }}><Trash2/>删除</button>}
      </div>
      {!vault?.available && <p className="warning"><TriangleAlert/>本机未提供凭据加密，无法安全保存密码。只能手动登录。</p>}
      <div className="row">
        <button className="wide" disabled={!vault?.available || running} onClick={() => setEditing(true)}>
          {vault?.account ? '更换账号密码' : '保存账号密码'}
        </button>
        <button disabled={running || !vault?.account} onClick={onSignIn}><ShieldCheck/>试登录</button>
      </div>
      <small>{vault?.account ? '密码由系统密钥库加密，只有本机当前用户能解密。' : '密码写入系统密钥库（Windows DPAPI / macOS 钥匙串），不会明文落盘。'}</small>
    </div>

    <label>开选时间（北京时间）<input type="datetime-local" step={1}
      value={dateInput(config.at ?? Date.now() + 3600000)}
      onChange={e => { const at = timestamp(e.target.value); if (Number.isFinite(at)) save({ ...config, at }) }}/></label>
    {left && <div className="timer">{left}</div>}
    <label className="check"><input type="checkbox" checked={config.login} disabled={running}
      onChange={e => save({ ...config, login: e.target.checked })}/>到点自动用保存的账号登录 MIS</label>
    <label className="check"><input type="checkbox" checked={config.autoConfirm} disabled={running}
      onChange={e => save({ ...config, autoConfirm: e.target.checked })}/>自动确认同课号、同班次的网页弹窗</label>

    <div className="row">
      {phase === 'idle'
        ? <button className="primary wide" disabled={!config.at || running} onClick={onArm}><Play/>武装自动化 · {todo} 门待办</button>
        : <button className="wide" onClick={onStop}><Square/>停止自动化</button>}
    </div>
    <small>{config.login && !vault?.account ? '未保存账号：到点只会打开 MIS，需要你亲自登录。' : '保持软件运行，可以最小化窗口。'}</small>
    {log.length > 0 && <div className="autolog" role="log">
      {log.slice(-8).map((l, i) => <div key={l.at + '-' + i}><b>{beijing(l.at).slice(-8)}</b> {l.line}</div>)}
    </div>}
    {editing && <CredentialEditor close={() => { setEditing(false); refresh() }} initial={vault?.account ?? ''}/>}
  </section>
}

function CredentialEditor({ close, initial }: { close: () => void; initial: string }) {
  const [account, setAccount] = useState(initial)
  const [secret, setSecret] = useState('')
  const [error, warn] = useState('')
  const [done, finish] = useState(false)
  return <Modal title="保存 MIS 账号" close={close}>
    <form className="stack" onSubmit={async e => {
      e.preventDefault()
      warn('')
      const result = await bridge()!.vault.save(account.trim(), secret)
      if (!result.ok) return warn(result.error || '保存失败')
      finish(true)
      close()
    }}>
      <label>学号或邮箱<input autoFocus value={account} maxLength={64} placeholder="例如 s122212321"
        onChange={e => setAccount(e.target.value)}/></label>
      <label>密码<input type="password" value={secret} maxLength={200} required onChange={e => setSecret(e.target.value)}/></label>
      <p className="muted">只保存在这台电脑。密码经系统密钥库加密后写入本机，界面和日志都不会再显示它。</p>
      {error && <div role="alert">{error}</div>}
      <div className="row end"><button type="button" onClick={close}>取消</button><button className="primary" disabled={done}>保存到本机</button></div>
    </form>
  </Modal>
}

export function ReminderEditor({ value, save, close, auto }: {
  value: Reminder | null; save: (r: Reminder | null) => void; close: () => void; auto?: AutoConfig
}) {
  const [date, setDate] = useState(dateInput(value?.at ?? auto?.at ?? Date.now() + 3600000))
  const [open, setOpen] = useState(value?.open ?? false)
  const [minutes, setMinutes] = useState(value?.minutes ?? 5)
  const [error, setError] = useState('')
  return <Modal title="设置开选提醒" close={close}>
    <label>开选时间（北京时间）<input type="datetime-local" step={1} value={date} onChange={e => setDate(e.target.value)}/></label>
    <label>提前提醒<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>{[0, 1, 5, 10, 15, 30].map(n =>
      <option key={n} value={n}>{n ? '提前 ' + n + ' 分钟' : '只在到点时提醒'}</option>)}</select></label>
    <label className="check"><input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)}/>到点切换至学校 MIS，不自动提交</label>
    <p className="muted">请保持软件运行，可以最小化。具体日期和时间请查看当期教务通知。</p>
    {error && <div role="alert">{error}</div>}
    <div className="row end">{value && <button onClick={() => save(null)}>删除提醒</button>}<button className="primary" onClick={() => {
      const at = timestamp(date)
      if (!(at > Date.now())) return setError('请选择未来的时间。')
      save({ at, minutes, open, fired: false, warned: false })
      close()
    }}>保存提醒</button></div>
  </Modal>
}

export function computeLeft(at: number | null, now: number) {
  if (!at) return null
  const ms = at - now
  return ms > 0 ? countdown(ms) : null
}

export { CheckCircle2 }
