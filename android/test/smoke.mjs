import { dateInput } from '../../src/model.ts'

// Runs only in cn.bnbuhelper.mobile.qa. Its WebViewClient answers every request offline.
const desktop = window.desktop
const wait = ms => new Promise(done=>setTimeout(done,ms))
const workspace = () => JSON.parse(localStorage.getItem('bnbu.workspace.v1'))
const book = () => JSON.parse(localStorage.getItem('bnbu.selection.book.v1'))
const results = []
const button = name => [...document.querySelectorAll('button')].find(b=>b.textContent.includes(name) && !b.disabled)
async function until(message, predicate, timeout=7000) {
  const end = performance.now() + timeout
  while (performance.now()<end) {
    const value = predicate()
    if (value) return value
    await wait(80)
  }
  throw Error(message)
}
async function click(label) {
  const el = await until('找不到可用按钮：'+label,()=>button(label))
  el.click()
  await wait(160)
}
function check(ok,label) {
  if (!ok) throw Error(label)
  results.push(label)
}
function report(text) {
  desktop.showPortal(null)
  const box = document.createElement('pre')
  box.style='position:fixed;inset:0;background:white;white-space:pre-wrap;overflow:auto;margin:0;padding:14px;z-index:999999;font:14px/1.65 sans-serif'
  box.textContent = text + '\n' + results.map(s=>'✓ '+s).join('\n')
  document.body.append(box)
}
async function run() {
  const dialog = window.confirm
  window.confirm = ()=>true
  await until('首页',()=>button('学校 MIS'))
  const restart = JSON.parse(localStorage.getItem('qa-restart') || 'null')
  if (restart) {
    results.push(...restart.results)
    await until('启动后未自动同步',()=>document.querySelector('.day-list .lesson') &&
      book().snapshot?.at > restart.at,14000)
    check(!document.querySelector('.records [role=alert]'),'重启后使用本机账号自动登录并刷新课表')
    localStorage.removeItem('qa-restart')
  } else {
    await firstRun()
    await desktop.portal('clear')
    localStorage.setItem('qa-restart',JSON.stringify({results,at:book().snapshot.at}))
    report('第一阶段通过 · 关闭并重新启动测试包以验证冷启动')
    return
  }
  await exercisePlan()
  window.confirm = dialog
  report('PASS · Android / 离线 MIS')
}
async function firstRun() {
  check(document.documentElement.scrollWidth===innerWidth,'手机首页无横向溢出')
  check(!button('模拟提交') && !!button('课表记录'),'已替换模拟提交')
  await click('使用条款与免责声明')
  const terms = document.querySelector('dialog[open] .terms-text')
  check(terms.textContent.includes('严禁利用本软件直接或间接获利') && terms.textContent.includes('免责声明与责任限制')
    && terms.scrollWidth===terms.clientWidth,'离线查看非商业许可与免责声明')
  document.querySelector('dialog button[aria-label="关闭"]').click()
  await click('体验示例')
  await click('预览选后课表')
  check(document.querySelectorAll('.day-list .lesson').length===3 && !book().entries.length &&
    document.documentElement.scrollWidth===innerWidth,'手机预览与个人记录隔离')
  await click('我的方案')
  await click('回到我的方案')
  await click('校对时间')
  await until('等待校时结果',()=>document.querySelector('.auto').textContent.includes('已按 MIS 校时'))
  check(document.querySelector('.auto').textContent.includes('已按 MIS 校时'), '定时器接收校时结果')
  check((await desktop.readTimetable()).status==='login','读取未登录课表时提示登录')
  await click('保存账号密码')
  const form = document.querySelector('dialog form')
  form.elements.account.value='tester'
  form.elements.secret.value='only-offline'
  await click('保存到本机')
  await until('保存后未自动读取课表',()=>document.querySelector('.day-list .lesson'),14000)
  const saved = await desktop.vault.status()
  check(saved.account==='tester' && !saved.secret && !JSON.stringify(localStorage).includes('only-offline'),'加密保存，状态与本地方案不返回口令')
  check(!document.querySelector('.records [role=alert]'), '保存后自动登录并显示个人课表')
  const schedule = book().snapshot.courses[0]
  check(schedule.section==='1002' && schedule.slots[0].end==='10:50','跨节周课表读取与合并')
}
async function exercisePlan() {
  await click('学校 MIS')
  await click('读取本页课程')
  await click('全选当前结果')
  await click('加入方案')
  const plan = workspace().personal
  check(plan.plan.length===5 && plan.courses.length===6 && plan.courses[0].section==='001', '读取 6 个班次，分 5 组，保留前导零')
  check(plan.courses[1].slots[0].day===2 && book().snapshot.courses.length===1,'候选班次时段仅用于方案')
  const {code,title,section} = plan.courses[0]
  const ticket = await desktop.inspect({code,title,section})
  check(ticket.status==='ready','定位唯一课程行')
  await desktop.portal('notice')
  check(await desktop.submit(ticket.ticket,false)==='changed','切换网页后旧定位失效')
  await desktop.portal('timetable')
  await wait(300)
  check(document.querySelector('.address span').textContent==='ecm.bnbu.edu.cn','独立课表页')
  await desktop.portal('mis')
  await wait(300)
  await click('集中核验')
  await click('比对当前页')
  await until('等待核验完成',()=>document.querySelectorAll('.verify-group .good').length===6)
  check(document.querySelectorAll('.verify-group .good').length===6, '集中核验逐行比对')
  await click('选课清单')
  await click('在 MIS 定位班次')
  await click('确认并提交一次')
  check(workspace().marks[plan.courses[0].id]==='pending','提交先记待核验')
  await until('手动操作未结束',()=>button('集中核验'))
  await click('集中核验')
  await click('清空标记')
  await desktop.portal('clear')
  await wait(500)
  check((await desktop.inspect(null)).status!=='list' && workspace().personal.courses.length===6, '清会话保留方案')
  localStorage.setItem('bnbu.android.slot',dateInput(Date.now()+67000))
  await click('我的方案')
  await click('进入 MIS 待选')
  check(!document.querySelector('.auto-banner').textContent.includes('准备选课'), '开选前超过 1 分钟只倒计时')
  window.dispatchEvent(new Event('android-pause'))
  await wait(140)
  check(!document.querySelector('.auto-banner') && !Object.keys(workspace().marks).length,'退至后台即停，不增加标记')
  localStorage.setItem('bnbu.android.slot',dateInput(Date.now()+9000))
  await click('我的方案')
  await until('保存账号未读取',()=>document.querySelectorAll('.auto .check input').length===2)
  check(document.querySelector('.auto .check input').checked, '已保存账号默认在开选前 1 分钟登录')
  document.querySelectorAll('.auto .check input')[1].click()
  await wait(150)
  await click('进入 MIS 待选')
  await until('未进入倒计时',()=>document.querySelector('.auto-banner'))
  await until('未提前准备选课页',()=>document.querySelector('.banner')?.textContent.includes('已进入选课页'),5500)
  await until('未自动预读展开后的课程',()=>document.querySelector('.banner')?.textContent.includes('已预读 6 个班次'),8000)
  check(!Object.keys(workspace().marks).length,'自动预读延迟展开的班次，开选前未提交')
  await click('检查表单')
  await until('未读到开选前的两种表单结构',()=>document.querySelector('.banner')?.textContent.includes('1 个 select.do 表单，5 个行内选课标识'))
  check(!Object.keys(workspace().marks).length,'选课页已就绪，尚未提交')
  await until('定时任务未结束',()=>!document.querySelector('.auto-banner'),22000)
  const marks = workspace().marks
  const values = plan.courses.map(c=>marks[c.id] || '-')
  check(values.join(',')==='full,pending,pending,pending,pending,pending','五门首选同时等待回执，整轮结束后再提交备选')
  await until('未展示选后实际课表',()=>document.querySelectorAll('.day-list .lesson').length===2)
  check(book().snapshot.courses.length===2 && book().snapshot.courses.some(c=>c.section==='002' && c.teacher==='Teacher B') &&
    book().entries.some(e=>e.result==='success' && e.course.section==='002'),
    '无回执核对课表后补交一次，自动匹配成功班次')
  await click('选课历史')
  check(book().entries.length===7 && book().entries.some(e=>e.result==='failed') && book().entries.some(e=>e.result==='pending') &&
    document.documentElement.scrollWidth===innerWidth,'保留历次结果，未明确的仍待核验')
  await click('学校 MIS')
  await until('未回到原网页',()=>button('读取本页课程'))
  check((await desktop.inspect({code,title,section})).status==='held','已操作班次防重')
  await desktop.vault.clear()
  check(!(await desktop.vault.status()).account,'删除测试凭据')
  await click('我的方案')
}
run().catch(e=>report('FAIL · '+e.message+'\n'+(document.querySelector('.banner')?.textContent || '')+' '+(document.querySelector('.hint')?.textContent || '')))
