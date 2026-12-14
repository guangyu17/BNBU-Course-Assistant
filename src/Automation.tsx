import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clock, KeyRound, Play, ShieldCheck, Square, TriangleAlert, Trash2, Zap } from 'lucide-react'
import { beijing, countdown, dateInput, timestamp, type Reminder, type Space, type Workspace } from './model.ts'
import { queue } from './plan.ts'
import { Modal } from './Plan.tsx'

export type AutoConfig = {
  at: number | null
  autoConfirm: boolean
  login: boolean
  // How a class is retried once the school page answers "full". Off means one click per class.
  // Whether a dialog is confirmed is the run's own `autoConfirm` switch, not a second setting.
  race: { enabled: boolean; rounds: number; lanes: number; mode: 'replay' | 'reload' }
  retries: number
  // How many MIS pages a run may use. One keeps the plan in one visible list; more splits the
  // groups across pages so two groups never wait on each other.
  pages: number
}
export type AutoLog = { at: number; line: string }
export type AutoPhase = 'idle' | 'armed' | 'running'

// Keeps a typed number inside the range the scheduler itself enforces, so the field and the run
// can never disagree about what was asked for.
const clamp = (value: string, min: number, max: number) => {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : min
}

function nextSlotPreset(now: number, hhmm: string) {
  const today = beijing(now).slice(0, 10)
  const todayAt = timestamp(`${today}T${hhmm}:00`)
  if (todayAt > now + 60_000) return { label: `今天 ${hhmm}`, at: todayAt }
  const tomorrow = beijing(now + 86_400_000).slice(0, 10)
  return { label: `明天 ${hhmm}`, at: timestamp(`${tomorrow}T${hhmm}:00`) }
}

const bridge = () => window.desktop

// The setup a student does while practising: account, opening time, and the switches that
// decide what the run may do unattended. Everything here is local to this device.
type AccountSaved = (account: string, previousAccount: string) => void
export function AutomationPanel({ space, marks, config, save, reminder, now, phase, left, log, onArm, onStop, onSignIn, onAccountSaved, clearLog }: {
  space: Space
  marks: Workspace['marks']
  config: AutoConfig
  save: (c: AutoConfig) => boolean
  reminder: Reminder | null
  now: number
  phase: AutoPhase
  left: string | null
  log: AutoLog[]
  onArm: () => void
  onStop: () => void
  onSignIn: () => void
  onAccountSaved: AccountSaved
  clearLog: () => void
}) {
  const [vault, setVault] = useState<{ available: boolean; account: string; locked: boolean } | null>(null)
  const [editing, setEditing] = useState(false)
  const logBox = useRef<HTMLDivElement>(null)
  const todo = queue(space, marks).filter(g => g.next).length

  const refresh = () => { void bridge()?.vault.status().then(setVault) }
  useEffect(() => { refresh() }, [])
  useEffect(() => {
    if (logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight
  }, [log])

  const armed = phase === 'armed'
  const running = phase === 'running'
  const earlyLogin = config.retries <= 1 && !(config.race.enabled && config.race.rounds > 1)
  const past = config.at !== null && config.at <= now
  const presets = [nextSlotPreset(now, '09:00'), nextSlotPreset(now, '13:00')]

  return <section className="panel pad stack auto">
    <div className="row between">
      <h2><Zap/>抢课自动化</h2>
      <span className={'tag ' + (running ? 'green' : armed ? 'amber' : 'grey')}>
        {running ? '执行中' : armed ? '已武装' : '未启用'}
      </span>
    </div>
    <p className="muted">
      武装后按学校服务器时间倒计时，{earlyLogin ? '开选前约 2 分钟检查登录并加载选课页。' : '到点检查登录并加载选课页。'}
      {config.race.enabled ? `遇到满员最多尝试 ${config.race.rounds} 轮，仍满员则切换同组备选。` : '到点按方案顺序选课，首选满员再换备选。'}
    </p>

    <div className="cred">
      <div className="row between">
        <strong><KeyRound/>{vault?.account ? '账号 ' + vault.account : vault?.locked ? '已保存（本机无法解密）' : '还未保存账号'}</strong>
        {vault?.account && <button className="text" disabled={running} onClick={() => { void bridge()?.vault.clear().then(refresh); clearLog() }}><Trash2/>删除</button>}
      </div>
      {vault && !vault.available && <p className="warning"><TriangleAlert/>本机未提供凭据加密，无法安全保存密码。只能手动登录。</p>}
      <div className="row">
        <button className="wide" disabled={!vault?.available || phase !== 'idle'} onClick={() => setEditing(true)}>
          {vault?.account ? '更换账号密码' : '保存账号密码'}
        </button>
        <button disabled={running || !vault?.account} onClick={onSignIn}><ShieldCheck/>试登录</button>
      </div>
      <small>{vault?.account ? '密码由系统密钥库加密，只有本机当前用户能解密。' : '密码写入系统密钥库（Windows DPAPI / macOS 钥匙串），不会明文落盘。'}</small>
    </div>

    <div className="stack-tight">
      <label>开选时间（北京时间）
        <input type="datetime-local" step={1} disabled={running}
          value={config.at ? dateInput(config.at) : ''}
          onChange={e => {
            if (!e.target.value) { save({ ...config, at: null }); return }
            const at = timestamp(e.target.value)
            if (Number.isFinite(at)) save({ ...config, at })
          }}/>
      </label>
      {!running && <div className="row wrap presets">
        {presets.map(p => <button key={p.label} type="button" className={'chip' + (config.at === p.at ? ' active-chip' : '')}
          onClick={() => save({ ...config, at: p.at })}><Clock/>{p.label}</button>)}
        {reminder && reminder.at > now && reminder.at !== config.at &&
          <button type="button" className="chip" onClick={() => save({ ...config, at: reminder.at })}>同步提醒时间</button>}
      </div>}
      {left && <div className="timer">{left}</div>}
      {past && phase === 'idle' && <small className="warning">所选时间已到，点击「武装自动化」将立即开始执行。</small>}
    </div>

    <div className="stack-tight">
      <label className="check"><input type="checkbox" checked={config.login} disabled={running}
        onChange={e => save({ ...config, login: e.target.checked })}/>
        {earlyLogin ? '开选前约 2 分钟自动登录 MIS 并加载选课页' : '到点自动用保存的账号登录 MIS'}
      </label>
      <label className="check"><input type="checkbox" checked={config.autoConfirm} disabled={running}
        onChange={e => save({ ...config, autoConfirm: e.target.checked })}/>
        自动确认同课号、同班次的网页弹窗
      </label>
    </div>

    <div className="race-card">
      <div className="row between">
        <strong>满员后继续抢</strong>
        <span className={'tag ' + (config.race.enabled ? '' : 'grey')}>
          {config.race.enabled
            ? `${config.race.rounds} 次 · ${config.race.mode === 'replay' ? config.race.lanes + ' 路直发' : '刷新重选'}`
            : '默认单次'}
        </span>
      </div>
      <label className="check"><input type="checkbox" checked={config.race.enabled} disabled={running}
        onChange={e => save({ ...config, race: { ...config.race, enabled: e.target.checked } })}/>
        班次被提示已满员时，按轮次重复提交
      </label>
      {config.race.enabled && <>
        <label>提交方式<select value={config.race.mode} disabled={running}
          onChange={e => save({ ...config, race: { ...config.race, mode: e.target.value === 'reload' ? 'reload' : 'replay' } })}>
          <option value="replay">直接重发学校表单（不刷新页面，快）</option>
          <option value="reload">刷新页面后重新点击（慢，页面可见每一步）</option>
        </select></label>
        <div className={config.race.mode === 'replay' ? 'two-col' : ''}>
          <label>总尝试次数<input type="number" min={2} max={500} value={config.race.rounds} disabled={running}
            onChange={e => save({ ...config, race: { ...config.race, rounds: clamp(e.target.value, 2, 500) } })}/></label>
          {config.race.mode === 'replay' && <label>每轮并发数<input type="number" min={1} max={6} value={config.race.lanes} disabled={running}
            onChange={e => save({ ...config, race: { ...config.race, lanes: clamp(e.target.value, 1, 6) } })}/></label>}
        </div>
        <small>
          {config.race.mode === 'replay'
            ? `第 1 轮点页面按钮校验并捕获真实表单，第 2 轮起每轮并发重发 ${config.race.lanes} 条；全部 ${config.race.rounds} 轮仍满员才改试备选。`
            : `每次提示满员后重新加载选课页并重新定位点击，最多 ${config.race.rounds} 次。`}
        </small>
      </>}
    </div>

    <div className="stack-tight">
      <label>多课程并行页面<select value={config.pages} disabled={running}
        onChange={e => save({ ...config, pages: clamp(e.target.value, 1, 4) })}>
        {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n === 1 ? '1 个（顺序处理，可在页面看到每一步）' : n + ' 个页面同时处理不同课程'}</option>)}
      </select></label>
      <small>结果未知的班次会停在「待核验」，不重复提交；多个页面共用同一次登录会话。</small>
    </div>

    <div className="row">
      {phase === 'idle'
        ? <button key="arm" className="primary wide" disabled={!config.at || running} onClick={onArm}>
            <Play/>{config.at ? `武装自动化 · ${todo} 门待办` : '请先设定开选时间'}
          </button>
        : <button key="stop" className="wide" onClick={onStop}><Square/>停止自动化</button>}
    </div>
    <small>{!vault?.account && '未保存账号，请先手动登录。'}武装后请切到「学校 MIS」，保持窗口可见。</small>

    {log.length > 0 && <div className="stack-tight">
      <div className="row between"><small>执行日志（{log.length}）</small>
        {!running && <button type="button" className="text small-link" onClick={clearLog}>清空</button>}
      </div>
      <div className="autolog" role="log" ref={logBox}>
        {log.map((l, i) => <div key={l.at + '-' + i}><b>{beijing(l.at).slice(-8)}</b> {l.line}</div>)}
      </div>
    </div>}
    {editing && <CredentialEditor close={() => { setEditing(false); refresh() }} initial={vault?.account ?? ''} onSaved={onAccountSaved}/>}
  </section>
}

function CredentialEditor({ close, initial, onSaved }: { close: () => void; initial: string; onSaved: AccountSaved }) {
  const [account, setAccount] = useState(initial)
  const [secret, setSecret] = useState('')
  const [error, warn] = useState('')
  const [saving, setSaving] = useState(false)
  return <Modal title="保存 MIS 账号" close={close}>
    <form className="stack" onSubmit={async e => {
      e.preventDefault()
      warn('')
      setSaving(true)
      const result = await bridge()!.vault.save(account.trim(), secret)
      if (!result.ok) { setSaving(false); return warn(result.error || '保存失败') }
      close()
      onSaved(account.trim(), initial)
    }}>
      <label>学号或邮箱<input autoFocus value={account} maxLength={64} placeholder="例如 s122212321"
        onChange={e => setAccount(e.target.value)}/></label>
      <label>密码<input type="password" value={secret} maxLength={200} required onChange={e => setSecret(e.target.value)}/></label>
      <p className="muted">密码由系统密钥库加密，只保存在这台电脑。保存后会重新登录 MIS 并自动读取个人课表。</p>
      {error && <div role="alert">{error}</div>}
      <div className="row end"><button type="button" onClick={close}>取消</button><button className="primary" disabled={saving}>保存到本机</button></div>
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
