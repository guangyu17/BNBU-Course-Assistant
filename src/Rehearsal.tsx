import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Download, FlaskConical, Play, Square, ClipboardList } from 'lucide-react'
import { expand, beijing, type Space } from './model.ts'
import { scenarios, stats, statusText, stopReport, type Report, type Scenario } from './simulation.ts'
import { exportReport } from './import.ts'

export function Rehearsal({space, save, example, back, sample, setBusy}: {
  space: Space; save: (s: Space)=>void; example: boolean; back: ()=>void; sample: ()=>void; setBusy: (v: boolean)=>void
}) {
  const { settings, history, plan } = space
  const [current, show] = useState<Report>()
  const [running, setRunning] = useState(false)
  const [error, warn] = useState('')
  const job = useRef<Worker | null>(null)
  const report = current || history[0]
  const totals = report && stats(report)
  function finish(result?: Report) {
    job.current?.terminate()
    job.current = null
    setRunning(false)
    setBusy(false)
    show(result)
    if (result) save({ ...space, history: [result,...history].slice(0,10) })
  }
  useEffect(()=>()=>job.current?.terminate(),[])
  function start() {
    if (job.current) return
    const worker = new Worker(new URL('./rehearsal.worker.ts', import.meta.url), {type:'module'})
    job.current = worker
    warn('')
    show(undefined)
    setBusy(true)
    setRunning(true)
    worker.onmessage = ({data}: MessageEvent<Report>)=>{
      if (data.phase === 'done') { finish(data); window.desktop?.alert('finished') }
      else show(data)
    }
    worker.onerror = ()=>{ finish(); warn('演练没有完成，请检查课程资料后重新开始。') }
    worker.postMessage({settings,groups:expand(space)})
  }
  return <main className="page">
    <div className="heading"><div><h1>模拟提交</h1><p>{example?'示例方案':'我的方案'} · 仅在本机演练，不连接 MIS，不占用真实名额。</p></div>
      <button disabled={running} onClick={back}>调整选课方案</button></div>
    {!plan.length ? <section className="panel empty"><FlaskConical/><h2>还没有可以演练的课程</h2><p>用示例试试首选满员后换班，或添加自己的课程。</p><div className="row"><button className="primary" onClick={sample}>用示例体验</button><button onClick={back}>添加课程</button></div></section> :
    <div className="columns reverse">
      <aside className="stack">
        <section className="panel pad stack">
          <h2><FlaskConical/>演练设置</h2>
          <label>模拟情景<select disabled={running} value={settings.scenario} onChange={e=>save({...space,settings:{...settings,scenario:e.target.value as Scenario}})}>
            {Object.entries(scenarios).map(([key, [name]])=><option key={key} value={key}>{name}</option>)}</select></label>
          <p className="muted">{scenarios[settings.scenario][1]}</p>
          <label>模拟方式<select disabled={running} value={settings.mode} onChange={e=>save({...space,settings:{...settings,mode:e.target.value as 'once'|'batch'}})}>
            <option value="batch">重复提交后统一核验</option><option value="once">受理后停止该班模拟</option></select></label>
          <label>每班最多模拟次数<select disabled={running} value={settings.attempts} onChange={e=>save({...space,settings:{...settings,attempts:Number(e.target.value)}})}>
            {[1,3,5,10,50,100].map(n=><option key={n} value={n}>{n} 次</option>)}</select></label>
          <p className="muted">先处理全部首选，再统一检查模拟已选清单。未选上的课程进入下一批备选。</p>
          {running ? <button onClick={()=>finish(current && stopReport(current))}><Square/>停止演练</button> :
            <button className="primary" onClick={start}><Play/>开始演练 · {plan.length} 门课</button>}
          {error && <p role="alert">{error}</p>}
        </section>
        {history.length>0 && <section className="panel pad"><h2>最近演练</h2>{history.map(r=><button key={r.id} className="history" disabled={running} onClick={()=>show(r)}>{beijing(r.started).slice(5)}<span>{scenarios[r.settings.scenario][0]}</span></button>)}</section>}
      </aside>
      <section className="panel fit">
        <div className="section-head"><h2><ClipboardList/>本机回执</h2>
          {report && !running && <button className="text right" onClick={()=>exportReport(report)}><Download/>导出回执</button>}</div>
        {report && totals && (!running || current) ? <>
          <div className="summary"><strong>{({submitting:'模拟提交中',verifying:'正在统一核验',done:'演练完成',stopped:'已停止'})[report.phase]}</strong>
            <span>模拟选上 <b>{totals.chosen} / {report.total}</b> 门</span><span>备选 <b>{totals.backups}</b> 门</span>
            <span>提交 <b>{totals.attempts}</b> 次</span><span>受理后重复 <b>{totals.duplicates}</b> 次</span></div>
          {report.receipts.map(r=><div className="receipt" key={r.rank+'-'+r.option}><div className="grow"><strong>{r.rank+1}. {r.title}</strong>
            <p className="detail">{r.code} {r.section}　{r.option?'备选 '+r.option:'首选'} · {r.count} 次</p><p>{r.detail}</p></div>
            <span className={'tag '+(r.status==='chosen'?'green':'amber')}>{r.status==='chosen'&&<CheckCircle2/>}{statusText[r.status]}</span></div>)}
        </> : <div className="empty"><ClipboardList/><h2>{running?'正在准备演练':'准备好后，点击“开始演练”'}</h2><p>每一门的模拟提交次数、处理顺序和核验结果会显示在这里。</p></div>}
      </section>
    </div>}
  </main>
}
