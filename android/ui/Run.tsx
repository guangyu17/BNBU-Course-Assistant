import { useEffect, useState } from 'react'
import { Clock, KeyRound, Play, Trash2 } from 'lucide-react'
import { beijing, dateInput, timestamp, type Course, type Reminder, type Workspace } from '../../src/model.ts'
import { queue } from '../../src/plan.ts'
import { Modal } from '../../src/Plan.tsx'
import type { VaultStatus } from '../../src/desktop.d.ts'

const desktop = window.desktop!
export type Run = { at: number; confirm: boolean; login: boolean }
type SetupProps = { workspace: Workspace; reminder: Reminder | null; start: (run: Run) => void
  onAccountSaved: (account: string, previousAccount: string) => void
  clockText: string; syncing: boolean; sync: () => void }

function Credentials({ close, initial, onSaved }: { close: () => void; initial: string; onSaved: SetupProps['onAccountSaved'] }) {
  const [error, warn] = useState('')
  const [saving, setSaving] = useState(false)
  return <Modal title="保存 MIS 账号" close={close}>
    <form className="stack" autoComplete="off" onSubmit={async event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      setSaving(true)
      const account = String(values.get('account')).trim()
      const result = await desktop.vault.save(account, String(values.get('secret')))
      if (result.ok) { close(); onSaved(account, initial) }
      else { setSaving(false); warn(result.error || '无法保存，请检查设备存储空间。') }
    }}>
      <label>学号或邮箱<input name="account" autoFocus defaultValue={initial} required maxLength={64} autoCapitalize="none"/></label>
      <label>密码<input name="secret" type="password" required maxLength={200}/></label>
      <p>账号和密码由 Android Keystore 加密保存在这台手机。保存后会重新登录 MIS 并自动读取个人课表。</p>
      {error && <p role="alert">{error}</p>}
      <div className="row end"><button type="button" onClick={close}>取消</button>
        <button disabled={saving} className="primary">保存到本机</button></div>
    </form>
  </Modal>
}

function preset(hour: string) {
  const now = Date.now()
  const today = timestamp(beijing(now).slice(0,10) + 'T' + hour + ':00')
  return today > now ? today : today + 86400000
}

export function Setup({ workspace, reminder, start, clockText, syncing, sync, onAccountSaved }: SetupProps) {
  const [vault, setVault] = useState<VaultStatus | null>(null)
  const [edit, setEdit] = useState(false)
  const [login, setLogin] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [date, setDate] = useState(() => localStorage.getItem('bnbu.android.slot') || '')
  const at = timestamp(date)
  const todo = queue(workspace.personal, workspace.marks).filter(group => group.next).length
  const refresh = () => { void desktop.vault.status().then(setVault) }
  useEffect(refresh, [])
  function change(value: string) {
    localStorage.setItem('bnbu.android.slot', value)
    setDate(value)
  }
  return <section className="panel pad stack auto">
    <h2><Clock/>定时选课</h2>
    <p>开选前 1 分钟准备 MIS 选课页。请保持前台并展开课程类别，到点优先通过 select.do 提交，首选明确满员才换备选。</p>
    <div className="cred">
      <div className="row between">
        <strong><KeyRound/>{vault?.account || (vault?.locked ? '密钥不可用' : '手动登录')}</strong>
        <button className="text" onClick={()=>setEdit(true)}>{vault?.account ? '更换账号' : '保存账号密码'}</button>
      </div>
      {(vault?.account || vault?.locked) && <button className="text small-link" onClick={async ()=>{
        if (window.confirm('删除手机保存的 MIS 账号密码？学校网页中的登录会话将保留。')) {
          await desktop.vault.clear()
          setLogin(false)
          refresh()
        }
      }}><Trash2/>删除本机凭据</button>}
    </div>
    <div className="row between"><small>{clockText}</small>
      <button type="button" className="text" disabled={syncing} onClick={sync}>校对时间</button></div>
    <label>开选时间（北京时间）
      <input type="datetime-local" step="1" value={date} onChange={e=>change(e.target.value)}/></label>
    <div className="row wrap presets">
      {['09:00','13:00'].map(hour=><button key={hour} className="chip" onClick={()=>change(dateInput(preset(hour)))}>{hour}</button>)}
      {reminder && !reminder.fired && <button className="chip" onClick={()=>change(dateInput(reminder.at))}>同步提醒时间</button>}
    </div>
    {vault?.account && <label className="check"><input type="checkbox" checked={login} onChange={e=>setLogin(e.target.checked)}/>开选前 1 分钟用已保存账号登录 MIS</label>}
    <label className="check"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>自动确认同课号、同班次的网页弹窗</label>
    <button className="primary wide" disabled={!todo || !Number.isFinite(at)} onClick={()=>{
      if (at <= Date.now()) { window.alert('请选择未来的开选时间。'); return }
      if (window.confirm('将在 ' + beijing(at) + ' 按个人方案操作学校页面，共 ' + todo + ' 门待办。确认启动？'))
        start({at, confirm, login:!!vault?.account && login})
    }}><Play/>{!todo ? '请先加入待选课程' : !Number.isFinite(at) ? '请先设置开选时间' : '进入 MIS 待选 · ' + todo + ' 门'}</button>
    <small>启动后自动校时并保持屏幕常亮，离开应用会停止本次任务。结果不明时暂停并保留待核验记录。</small>
    {edit && <Credentials initial={vault?.account || ''} onSaved={onAccountSaved} close={()=>{setEdit(false);refresh()}}/>}
  </section>
}

// Each permission to run is scoped to one foreground session. Before any click,
// persist the hold; only a fresh, class-specific response can advance the group.
export async function processPlan(run: Run, snapshot: Workspace, active: () => boolean,
  mark: (marks: Workspace['marks']) => boolean, progress: (text: string) => void) {
  const marks = {...snapshot.marks}
  let completed = 0
  for (const {group,next} of queue(snapshot.personal, marks)) {
    if (!next) continue
    for (const course of group.filter(c=>!marks[c.id])) {
      if (!active()) return ''
      const { code, section, title, misId }: Course = course
      const name = (code || title) + ' ' + section
      progress('正在定位 ' + name)
      const result = await desktop.inspect({code,section,title,misId})
      if (!active()) return ''
      if (result.status !== 'ready') return name + ' 定位失败，请检查登录状态、课程类别和班次。'
      marks[course.id] = 'pending'
      if (!mark({...marks})) return '本机记录写入失败，已停止。'
      progress('等待 ' + name + ' 的结果')
      const answer: string = await desktop.submit(result.ticket, run.confirm, true)
      if (!active()) return ''
      if (answer === 'full') {
        marks[course.id] = 'full'
        if (!mark({...marks})) return '保存失败，请核验已选清单。'
        continue
      }
      if (answer === 'chosen') { completed++; break }
      if (['changed','ambiguous','blocked','inactive','missing','invalid','held','busy'].includes(answer)) {
        delete marks[course.id]
        mark({...marks})
        return name + ' 页面已变化或不可用，已停止。'
      }
      return name + ' 待核验，请查看网页提示和已选清单。'
    }
  }
  return '本轮结束，' + completed + ' 门收到成功提示。请在集中核验中核对已选清单。'
}
