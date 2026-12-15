import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseCourses } from '../src/import.ts'
const exe = process.argv[2]
const profile = await mkdtemp(path.join(tmpdir(),'bnbu-check-'))
await mkdir('artifacts',{recursive:true})
const shots = await mkdtemp(path.resolve('artifacts','mis-ui-'))
// electron's index.js exports the path to the binary; playwright-core needs that path, not the module.
const electronPath = exe ?? createRequire(import.meta.url)('electron')
const app = await electron.launch({
  executablePath:electronPath,
  args:[
    ...(exe?[]:['.']),
    '--user-data-dir='+profile,
    '--disable-background-networking',
    '--disable-gpu','--disable-gpu-compositing','--disable-software-rasterizer','--no-sandbox',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ],
  env:{...process.env, ELECTRON_RUN_AS_NODE:undefined},
  timeout:30000,
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const button = name => page.getByRole('button',{name,exact:true}).first()
  const click = name => button(name).click()
  const text = name => page.getByText(name,{exact:false}).first().waitFor({state:'visible'})
  const snapshot = async name=>{await page.waitForTimeout(180);await page.screenshot({path:path.join(shots,name+'.png')})}
  const saved = () => page.evaluate(()=>JSON.parse(localStorage.getItem('bnbu.workspace.v1')))
  const book = () => page.evaluate(()=>JSON.parse(localStorage.getItem('bnbu.selection.book.v1')))
  await text('我的选课方案')
  await snapshot('01-plan')
  await click('使用条款与免责声明')
  const terms = page.getByRole('dialog',{name:'使用条款与免责声明'})
  await terms.getByText('仅限非商业使用，严禁利用本软件直接或间接获利。',{exact:true}).waitFor()
  await terms.getByText('五、免责声明与责任限制',{exact:true}).waitFor()
  await snapshot('01-terms')
  await terms.getByRole('button',{name:'关闭'}).click()
  await terms.waitFor({state:'hidden'})
  console.log('PASS: offline non-commercial terms, disclaimer and close')
  await click('体验示例')
  await text('数据结构与算法')
  await snapshot('02-sample')
  assert.equal(await page.getByText('模拟提交').count(),0)
  await click('预览选后课表')
  await text('每周课表')
  await page.locator('.pick-list select').first().selectOption('demo-1')
  await text('T4-203')
  await snapshot('03-preview')
  assert.equal((await saved()).example.plan[0][0],'demo-0')
  assert.equal((await book()).entries.length,0)
  assert.equal((await saved()).personal.courses.length,0)
  await click('我的方案')
  await click('回到我的方案')
  await click('批量导入')
  await page.getByLabel('课程表内容').fill('courseId,electiveTypeId,courseName\n007,007_type,Seminar (0001)\n008,008_type,Seminar (0002)\n009,009_type,Music (1001)')
  await text('识别到 3 个班次')
  await click('导入清单')
  assert.equal((await saved()).personal.plan.length,2)
  console.log('PASS: private preview, backup switch, legacy multi-course import')
  // The fixture owns the entire school session before the first WebContentsView is opened.
  // All HTTPS navigation and form traffic terminates here in memory. No HTTP(S) fallback.
  const html = `<!doctype html><meta charset="utf-8"><title>Offline fixture</title>
  <style>body{font:16px system-ui;padding:24px;color:#17355d}table{border-collapse:collapse;width:100%}td,th{padding:12px;text-align:left;border:1px solid #ddd}button{padding:6px 12px}</style>
  <h2>本地联调页 · 非学校页面</h2>
  <table><tr><th>Course Code</th><th>Course Name</th><th>Action</th></tr>
  <tr><td>LAB101</td><td>Seminar (0001)<input type=hidden id="007_type"></td><td><button onclick="start()">Select</button></td></tr>
  <tr><td>LAB101</td><td>Seminar (0002)<input type=hidden id="008_type"></td><td><button disabled>Add</button></td></tr>
  <tr><td>ART101</td><td>Music (1001)<input type=hidden id="009_type"></td><td><form method=post action="/test-only"><button type=submit name=class value=music>Add</button></form></td></tr></table>
  <table><tr><th>课号</th><th>课程名称</th><th>班次</th><th>操作</th><th>上课时间</th><th>教室</th></tr>
  <tr><td>TEST103</td><td>课程三</td><td>03</td><td><button onclick="start()">选课</button></td><td>周五 10:00-11:50</td><td>T1-101</td></tr></table>
  <dialog><p>确认选择 LAB101 (0001) 吗？</p><button onclick="window.accepted++;this.parentNode.close()">确定</button><button onclick="this.parentNode.close()">取消</button></dialog>
  <script>window.hits=0;window.accepted=0;function start(){window.hits++;document.querySelector('dialog').showModal()}</script>`
  // The login page is a separate document so the sign-in path can be exercised on its own.
  const loginHtml = `<!doctype html><meta charset="utf-8"><title>BNBU MIS Login Page</title>
  <form name="loginform" id="loginform" action="/mis/usr/login.sec" method="post">
  <input type="hidden" name="j_target_url" value="/usr/index.do">
  <input type="text" name="j_username" id="j_username" onblur="autoSelect()">
  <input type="password" name="j_password">
  <input type="radio" name="usertype" id="student"><label for="student">Student</label>
  <input type="radio" name="usertype" id="user"><label for="user">Teacher</label>
  <input name="" type="image" src="x.png" onclick="doSubmit()">
  </form>
  <script>function doSubmit(){document.getElementById('loginform').submit()}
  function autoSelect(){var v=document.getElementById('j_username').value
  if(v.length>1&&!isNaN(v.substring(1))){document.getElementById('student').checked=true}}</script>`
  // Same two views of a class as the MIS timetable: individual periods above, Sections below.
  const timetable = `<!doctype html><meta charset="utf-8"><select id="semester"><option>2026 Fall</option></select>
    <table><tr><th>Time</th><th>Mon</th><th>Tue</th><th>Wed</th><th>Thu</th><th>Fri</th><th>Sat</th><th>Sun</th></tr>
    <tr><td>8:00 - 8:50</td><td></td><td>课程三 (04)<br>T6-202</td><td></td><td></td><td></td><td></td><td></td></tr>
    <tr><td>9:00 - 9:50</td><td></td><td>课程三 (04)<br>T6-202</td><td></td><td></td><td></td><td></td><td></td></tr></table>
    <table><tr><th colspan="9">Sections</th></tr><tr><th></th><th>Course Category</th><th>Course Code</th><th>Name</th>
      <th>Teachers</th><th>Time</th><th>Room</th><th>Units</th><th>Remark</th></tr>
    <tr><td>1</td><td>GE</td><td>ART101</td><td>Music (1001)</td><td>Teacher A</td><td>Fri 10:00-11:50<br>Wed 14:00-15:50</td><td>T3-101<br>T4-201</td><td>3</td><td></td></tr>
    <tr><td>2</td><td>GE</td><td>TEST103</td><td>课程三 (04)</td><td>Teacher B</td><td>Tue 8:00-9:50</td><td>T6-202</td><td>2</td><td></td></tr></table>`
  await app.evaluate(({session},payload)=>{
    const school = session.fromPartition('school')
    globalThis.fetch = async()=>{ throw new Error('offline clock') }
    globalThis.fixturePosts=[]
    globalThis.loginPosts=[]
    globalThis.signedIn=false
    globalThis.scheduleReads=[]
    globalThis.schedulePage=payload.timetable
    school.protocol.handle('https',async req=>{
      const url = new URL(req.url)
      if (url.hostname!=='mis.bnbu.edu.cn') return new Response('',{status:403})
      if (globalThis.directFixture && url.pathname==='/mis/student/es/elective.do') {
        globalThis.listLoads++
        return new Response(globalThis.directFixture,{headers:{'Content-Type':'text/html; charset=UTF-8'}})
      }
      if (url.pathname==='/mis/student/es/select.do') {
        const body = await req.text()
        globalThis.directPosts.push([Date.now(),req.method,body])
        const id = new URLSearchParams(body).get('id')
        globalThis.directEvents.push('start '+id)
        if (id==='081') await Promise.race([globalThis.secondStarted,new Promise(r=>setTimeout(r,2000))])
        if (id==='082') {
          globalThis.releaseFirst()
          await new Promise(r=>setTimeout(r,150))
        }
        globalThis.directEvents.push('end '+id)
        return new Response(id==='081'?'名额已满':id==='082'?'unknown':'选课成功')
      }
      if (url.pathname==='/mis/student/tts/timetable.do') {
        globalThis.scheduleReads.push(req.method)
        return new Response(globalThis.signedIn ? globalThis.schedulePage : payload.login,
          {headers:{'Content-Type':'text/html; charset=UTF-8'}})
      }
      if (url.pathname==='/mis/usr/login.sec') {
        globalThis.loginPosts.push(await req.text())
        globalThis.signedIn=!globalThis.rejectLogin
        if (!globalThis.signedIn) return new Response(payload.login,{headers:{'Content-Type':'text/html; charset=UTF-8'}})
        // A real login redirects into the portal; the fixture mirrors that so the flow continues.
        return new Response('<meta charset="utf-8"><title>Offline fixture</title>'+payload.body,
          {headers:{'Content-Type':'text/html; charset=UTF-8'}})
      }
      // The sign-in path is only offered on the school's own login document.
      if (url.pathname.startsWith('/mis/login')) {
        return new Response(payload.login,{headers:{'Content-Type':'text/html; charset=UTF-8'}})
      }
      if (req.method==='POST') globalThis.fixturePosts.push([url.pathname,await req.text()])
      return new Response(payload.body,{headers:{'Content-Type':'text/html; charset=UTF-8'}})
    })
    school.protocol.handle('http',()=>new Response('',{status:403}))
  },{body:html,login:loginHtml,timetable})
  await click('学校 MIS')
  await page.waitForFunction(()=>!document.querySelector('.tools .spin') && !!document.querySelector('.host')?.textContent.includes('mis.'))
  const site = code => app.evaluate(({BrowserWindow},js)=>BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.executeJavaScript(js),code)
  await page.waitForTimeout(200)
  // The portal opens on the login page; the list fixture is one step further in.
  assert.equal(await site('document.title'),'BNBU MIS Login Page')
  assert.equal(await site('typeof window.desktop'),'undefined')
  assert.equal(await page.evaluate(async()=> (await window.desktop.readTimetable()).status),'login')
  // Submitting the fixture's own login form lands on the list, exactly as the real portal does.
  await site("document.getElementById('loginform').submit()")
  for(let i=0;i<40;i++){
    await page.waitForTimeout(100)
    if((await site('document.title'))==='Offline fixture') break
  }
  assert.equal(await site('document.title'),'Offline fixture')
  assert.equal(await site('typeof window.desktop'),'undefined')
  await click('读取本页课程')
  await text('勾选要带入方案的班次')
  assert.equal(await page.locator('.item').count(),4)
  await page.locator('.item').last().click()
  await click('加入方案 · 1 个班次')
  assert.equal((await saved()).personal.courses.find(c=>c.code==='TEST103').slots[0].place,'T1-101')
  assert.equal((await book()).snapshot,null)
  await page.getByLabel('自动确认同一课号、班次的网页弹窗').check()
  await click('在 MIS 定位班次')
  await text('请核对左侧高亮行')
  await snapshot('04-review')
  const frame = await app.evaluate(async ({BrowserWindow})=>{
    const native = BrowserWindow.getAllWindows()[0].contentView.children[0]
    if (!native.getVisible()) throw Error('School view not visible')
    return (await native.webContents.capturePage()).toPNG().toString('base64')
  })
  await writeFile(path.join(shots,'04-school-fixture.png'),Buffer.from(frame,'base64'))
  await click('确认并提交一次')
  await text('已点击同班次确认')
  assert.deepEqual(await site('[window.hits,window.accepted]'),[1,1])
  assert.equal(await page.getByLabel('当前课程').locator('option:checked').innerText().then(s=>s.includes('Music')),true)
  assert.deepEqual(Object.values((await saved()).marks),['pending'])
  console.log('PASS: isolated page, one click and matching confirmation, advances past backup')
  await click('在 MIS 定位班次')
  await text('学校原生表单')
  await site("document.querySelector('form').action='/changed'")
  await click('确认并提交一次')
  await text('页面、班次或有效时间已变化')
  assert.equal(await app.evaluate(()=>globalThis.fixturePosts.length),0)
  await site("document.querySelector('form').action='/test-only'")
  await click('在 MIS 定位班次')
  await text('学校原生表单')
  await click('确认并提交一次')
  await page.waitForFunction(()=>document.querySelector('.side-body')?.innerText.includes('不代表已选上'))
  const posts = ()=>app.evaluate(()=>globalThis.fixturePosts)
  assert.deepEqual(await posts(),[['/test-only','class=music']])
  await click('在 MIS 定位班次')
  await text('请核对左侧高亮行')
  await click('确认并提交一次')
  await text('请在左侧亲自核对弹窗')
  assert.deepEqual(await site('[window.hits,window.accepted]'),[1,0])
  await site("document.querySelector('dialog').close()")
  await click('比对当前页')
  await text('只表示本页出现')
  assert.equal(await page.getByText('本页匹配',{exact:true}).count(),4)
  await click('已满员')
  await click('选课清单')
  await click('在 MIS 定位班次')
  await text('未自动操作')
  assert.deepEqual(await posts(),[['/test-only','class=music']])
  console.log('PASS: native POST exactly once, wrong dialog rejected, verify, disabled class rejected')
  const inspect = c => page.evaluate(c=>window.desktop.inspect(c),c)
  const info = {code:'TEST103',section:'03'}
  assert.equal((await inspect(info)).status,'held')
  assert.equal(await button('后退').count() ? await button('后退').isDisabled() : await page.locator('[title=后退]').isDisabled(),true)
  await site("document.querySelectorAll('table')[1].rows[1].cells[0].innerText='TEST104'")
  info.code = 'TEST104'
  const overlay = await inspect(info)
  await site("document.body.insertAdjacentHTML('beforeend','<div id=cover style=position:fixed;inset:0></div>')")
  assert.equal(await page.evaluate(ticket=>window.desktop.submit(ticket,true),overlay.ticket),'changed')
  await site("document.getElementById('cover').remove()")
  const first = await inspect(info)
  assert.equal(first.status,'ready')
  await site("document.querySelectorAll('table')[1].rows[1].cells[2].innerText='04'")
  assert.equal(await page.evaluate(ticket=>window.desktop.submit(ticket,true), first.ticket),'missing')
  assert.equal(await page.evaluate(ticket=>window.desktop.submit(ticket,true), first.ticket),'changed')
  await site("const t=document.querySelectorAll('table')[1];t.rows[1].cells[2].innerText='03';t.tBodies[0].append(t.rows[1].cloneNode(true))")
  assert.equal((await inspect(info)).status,'ambiguous')
  await click('读取课表')
  await text('T3-101')
  await snapshot('05-actual')
  const data = await book()
  assert.equal(data.snapshot.term,'2026 Fall')
  assert.equal(data.snapshot.courses.length,2)
  assert.deepEqual(data.snapshot.courses[0],{code:'ART101',title:'Music',section:'1001',teacher:'Teacher A',
    slots:[{day:4,start:'10:00',end:'11:50',place:'T3-101'},{day:2,start:'14:00',end:'15:50',place:'T4-201'}]})
  assert.equal(data.snapshot.courses[1].slots[0].start,'08:00')
  assert.deepEqual(data.entries.map(e=>e.result).sort(),['failed','pending','success'])
  assert.equal(data.entries.find(e=>e.result==='success').course.title,'Music')
  assert.equal(data.entries.find(e=>e.result==='pending').course.section,'03')
  await click('选课历史')
  await snapshot('05-history')
  await click('成功 1')
  assert.equal(await page.locator('.history-row').count(),1)
  await click('选后预览')
  await text('2 门课程时间重叠')
  await snapshot('05-conflict')
  await click('实际课表')
  await app.evaluate(()=>{globalThis.schedulePage='<table><tr><td>temporarily unavailable</td></tr></table>'})
  await click('读取课表')
  await text('保留上次读取')
  assert.deepEqual((await book()).snapshot,data.snapshot)
  await app.evaluate((_,html)=>{globalThis.schedulePage=html},timetable)
  assert.ok((await app.evaluate(()=>globalThis.scheduleReads)).every(method=>method==='GET'))
  assert.deepEqual(await posts(),[['/test-only','class=music']])
  console.log('PASS: timetable session, success/failure/pending, retry without duplicate, stale snapshot preserved')
  await click('我的方案')
  assert.equal((await inspect(info)).status,'inactive')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1040,700))
  await page.waitForTimeout(150)
  await snapshot('05-small')
  await page.reload()
  await text('我的选课方案')
  assert.deepEqual((await book()).entries,data.entries)
  assert.equal(Object.values((await saved()).marks).filter(s=>s==='pending').length,2)
  await text('抢课自动化')
  // Exercise the automation UI controls: quick time preset, race card expansion, arming,
  // state query, and disarming via the top banner.
  await page.getByLabel('班次被提示已满员时，按轮次重复提交').check()
  await text('100 次 · 3 路直发')
  await page.locator('.presets .chip').first().click()
  await click('武装自动化 · 1 门待办')
  await text('抢课自动化已武装')
  assert.equal((await page.evaluate(()=>window.desktop.auto.state())).armed,true)
  await snapshot('06-automation')
  await page.locator('.auto-banner').getByRole('button',{name:'停止自动化'}).click()
  await text('未启用')
  assert.equal((await page.evaluate(()=>window.desktop.auto.state())).armed,false)
  assert.equal((await page.evaluate(()=>window.desktop.auto.state())).plan.at,0,'stop clears the restart time')
  await page.getByLabel('班次被提示已满员时，按轮次重复提交').uncheck()
  // --- Saved credentials and the scheduled run ---------------------------------
  // The fixture login form is the real BNBU form shape, so the sign-in path is exercised end
  // to end: the page's own submit handler fires, and only the account label comes back.
  const vault = await page.evaluate(()=>window.desktop.vault.status())
  assert.equal(typeof vault.available,'boolean')
  await page.evaluate(()=>window.desktop.vault.save('s122212321','fixture-secret-123'))
  const savedStatus = await page.evaluate(()=>window.desktop.vault.status())
  assert.equal(savedStatus.account,'s122212321')
  assert.equal(JSON.stringify(savedStatus).includes('fixture-secret'),false,'status never echoes the password')
  // Sign-in only acts on the school's login page, so the fixture must be showing it first.
  await click('学校 MIS')
  await app.evaluate(({BrowserWindow})=>{
    const view = BrowserWindow.getAllWindows()[0].contentView.children[0]
    return view.webContents.loadURL('https://mis.bnbu.edu.cn/mis/login.jsp')
  })
  await page.waitForTimeout(500)
  const accountProbe = await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]
    .contentView.children[0].webContents.executeJavaScript("document.querySelector('#loginform')? 'form-ok' : 'no-form:'+document.title"))
  assert.equal(accountProbe,'form-ok','login fixture should be rendered in the school view')
  const signIn = await page.evaluate(()=>window.desktop.vault.verify('s122212321','fixture-secret-123'))
  assert.equal(signIn.ok,true,signIn.error || 'verify should succeed')
  await page.waitForTimeout(600)
  const loginPosts = await app.evaluate(()=>globalThis.loginPosts)
  // One submit came from the harness advancing the fixture, the second from the automated
  // sign-in. The count proves the automated path adds exactly one submission, not a retry loop.
  assert.equal(loginPosts.length,2,'automated sign-in adds exactly one submit')
  assert.match(loginPosts[1],/j_username=s122212321/)
  assert.match(loginPosts[1],/j_password=fixture-secret-123/)
  assert.match(loginPosts[1],/j_target_url=/,"the page's own hidden field survives")
  // Arm the scheduler in the past so it fires immediately, then confirm it steps through the
  // plan and clicks each class at most once — the same rule the sidebar enforces by hand.
  // Collect scheduler events straight from the preload bridge, so the assertion does not depend
  // on which page happens to be on screen when the run finishes.
  await page.evaluate(()=>{
    window.__autoEvents = []
    window.desktop.auto.observe(e=>window.__autoEvents.push(e))
  })
  const ahead = await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]
    .webContents.executeJavaScript(`(()=>{const w=JSON.parse(localStorage.getItem('bnbu.workspace.v1'))
      const ids=w.personal.plan.map(g=>g[0]);return ids.map(id=>w.personal.courses.find(c=>c.id===id))
        .filter(Boolean).map(c=>({id:c.id,code:c.code,title:c.title,section:c.section,misId:c.misId}))})()`))
  await app.evaluate(async ({BrowserWindow},plan)=>{
    const api = BrowserWindow.getAllWindows()[0].webContents
    await api.executeJavaScript(`window.desktop.auto.arm(${JSON.stringify(plan)})`)
  },{
    at: Date.now() - 1, autoConfirm: true,
    space: {
      courses: ahead.map(c=>({...c,teacher:'',credits:null,slots:[]})),
      plan: ahead.map(c=>[c.id]),
      settings: {scenario:'standard',attempts:1,mode:'batch'},
      history: [],
    },
  })
  let lines = []
  for(let i=0;i<120;i++){
    lines = await page.evaluate(()=>window.__autoEvents.map(e=>e.kind==='log'?e.line:e.kind))
    if(lines.some(l=>String(l).includes('本轮'))) break
    await page.waitForTimeout(250)
  }
  const autoLog = lines.join(' | ')
  console.log('AUTOLOG:' + autoLog)
  assert.equal(lines.filter(l=>String(l).includes('无法定位（held）')).length,3,
    'each previously submitted class is held once')
  assert.equal(lines.some(l=>String(l).startsWith('首选：3 门')),true,'the run starts with all three primaries')
  assert.equal(lines.some(l=>String(l).startsWith('本轮')||String(l).includes('本轮处理了')||String(l).includes('本轮没有完成')),true,
    'the run reports its closing tally')
  // Nothing was submitted for these entries: no click request ever reached the fixture.
  assert.deepEqual(await posts(),[['/test-only','class=music']],'the scheduler added no extra submissions')
  console.log('PASS: scheduled run logs each step and stops after one click per class')
  // A fresh class-specific result is confirmed only from the new personal timetable.
  await page.getByRole('button',{name:/^集中核验/}).click()
  page.once('dialog', dialog=>dialog.accept())
  await click('清空标记')
  await page.waitForFunction(()=>!Object.keys(JSON.parse(localStorage.getItem('bnbu.workspace.v1')).marks).length)
  assert.equal((await book()).entries.length,3)
  await app.evaluate((_,schedule)=>{globalThis.schedulePage=schedule},timetable.replaceAll(' (04)',' (03)'))
  await site("document.querySelectorAll('table')[1].rows[1].querySelector('button').onclick=()=>window.hits++; true")
  const fresh = (await saved()).personal.courses.find(c=>c.code==='TEST103')
  await page.evaluate(c=>window.desktop.auto.arm({at:Date.now()-1,login:false,autoConfirm:false,
    space:{courses:[c],plan:[[c.id]]},marks:{}}),fresh)
  await page.waitForFunction(()=>document.querySelector('.records .week-board') &&
    JSON.parse(localStorage.getItem('bnbu.selection.book.v1')).entries[0].result==='success',null,{timeout:14000})
  assert.equal((await book()).entries.length,4)
  assert.equal((await saved()).marks[fresh.id],'pending','reading the timetable leaves the submission guard unchanged')
  assert.deepEqual(await posts(),[['/test-only','class=music']])
  console.log('PASS: schedule completion opens the refreshed timetable; previous attempts and submission guard preserved')
  // With no visible browser, the button must open the login form, use the saved
  // account once and wait for the authenticated page before reading the timetable.
  await page.evaluate(()=>window.desktop.portal('clear'))
  await app.evaluate(()=>{globalThis.signedIn=false})
  await click('我的方案')
  await click('试登录')
  await page.waitForFunction(()=>document.querySelector('.records .week-board') && !document.querySelector('.records .spin') &&
    !document.querySelector('.records [role=alert]'),null,{timeout:10000})
  const verified = await app.evaluate(()=>({count:globalThis.loginPosts.length,
    matched:globalThis.loginPosts.at(-1).includes('j_password=fixture-secret-123')}))
  assert.deepEqual(verified,{count:3,matched:true})
  await click('读取课表')
  await page.waitForFunction(()=>!document.querySelector('.records .spin'))
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),3,'valid login is reused')
  await app.evaluate(()=>{globalThis.signedIn=false})
  const previousTime = (await book()).snapshot.at
  await click('读取课表')
  await page.waitForFunction(at=>JSON.parse(localStorage.getItem('bnbu.selection.book.v1')).snapshot.at>at,
    previousTime,{timeout:10000})
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),4,'expired session is renewed once')
  await page.evaluate(()=>window.desktop.portal('clear'))
  await app.evaluate(()=>{globalThis.signedIn=false})
  const beforeOpen = (await book()).snapshot.at
  await click('学校 MIS')
  await page.waitForFunction(at=>JSON.parse(localStorage.getItem('bnbu.selection.book.v1')).snapshot.at>at,beforeOpen)
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),5,'saved account opens the school tab')
  const beforeReject = (await book()).snapshot
  await app.evaluate(()=>{globalThis.rejectLogin=true;globalThis.signedIn=false})
  await click('读取课表')
  await text('MIS 未确认登录')
  await page.waitForTimeout(900)
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),6,'rejected login is not repeated')
  assert.deepEqual((await book()).snapshot,beforeReject,'rejected login keeps the previous timetable')
  await click('我的方案')
  await click('更换账号密码')
  await click('取消')
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),6,'canceling does not sign in')
  await app.evaluate(()=>{globalThis.rejectLogin=false;globalThis.signedIn=true})
  await click('更换账号密码')
  await page.locator('dialog input').first().fill('new-student')
  await page.locator('dialog input[type=password]').fill('new-fixture-password')
  await click('保存到本机')
  const refreshed = at => page.waitForFunction(previous=>document.querySelector('.records .week-board') &&
    JSON.parse(localStorage.getItem('bnbu.selection.book.v1')).snapshot?.at>previous,
    at,{timeout:10000})
  await refreshed(beforeReject.at)
  assert.deepEqual(await app.evaluate(()=>[globalThis.loginPosts.length,globalThis.loginPosts.at(-1).includes('j_username=new-student')]),
    [7,true],'save signs into the new account, even if the old session is live')
  const beforeRestart = (await book()).snapshot
  await page.reload()
  await refreshed(beforeRestart.at)
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),7,'on startup a valid session is reused')
  await app.evaluate(()=>{globalThis.signedIn=false})
  const beforeExpiry = (await book()).snapshot
  await page.reload()
  await refreshed(beforeExpiry.at)
  assert.equal(await app.evaluate(()=>globalThis.loginPosts.length),8,'startup signs in once when the session has expired')
  console.log('PASS: save, cancel, account switch, startup with valid and expired sessions; no manual timetable clicks')
  assert.deepEqual(await posts(),[['/test-only','class=music']])
  console.log('PASS: saved login button, automatic MIS login, authenticated retry and rejection without loops or new selections')
  console.log('PASS: stale ticket, changed class, ambiguity, hidden view, persistence; screenshots:',shots)
  console.log('PASS: credentials saved through the OS key store and the school form submitted once')
  await page.evaluate(()=>window.desktop.portal('clear'))
  await app.evaluate(()=>{
    globalThis.listLoads=0
    globalThis.directPosts=[]
    globalThis.directEvents=[]
    globalThis.secondStarted=new Promise(resolve=>{globalThis.releaseFirst=resolve})
    globalThis.directFixture=`<!doctype html><meta charset="utf-8"><table>
      <tr><th>Course Code</th><th>Course Name</th><th>Section</th><th>Action</th></tr>
      <tr><td>DEMO01</td><td>First</td><td>001</td><td><input type=hidden id="081_type" value="A+B"><button onclick="hits++">Select</button></td></tr>
      <tr><td>DEMO02</td><td>Second</td><td>002</td><td><form method=post action="/mis/student/es/select.do">
      <input type=hidden name=id value="082"><input type=hidden name=electiveTypeId value="C+A">
      <input type=hidden name=semester value="fall"><button type=submit onclick="hits++;return false">Select</button></form></td></tr>
      <tr><td>DEMO03</td><td>Third</td><td>003</td><td><button onclick="hits++">Select</button></td></tr>
      <tr><td>DEMO01</td><td>First</td><td>004</td><td><input type=hidden id="084_type" name="electiveTypeId" value="D+A"><button onclick="hits++">Select</button></td></tr>
      </table><script>window.hits=0</script>`
  })
  await click('我的方案')
  const at = Date.now()+4200
  const legacyPrimary = parseCourses('courseId,electiveTypeId,courseName\n081,081_type,First (001)').courses[0]
  await page.evaluate(async ({at,legacyPrimary})=>{
    window.events=[]
    window.desktop.auto.observe(e=>window.events.push(e))
    const courses = [1,2,3].map(n=>({id:'demo-test-'+n,code:'DEMO0'+n,section:'00'+n,title:'Test',misId:''}))
    courses[0] = legacyPrimary
    const plan = courses.map(c=>[c.id])
    courses.push({...courses[0],id:'demo-backup',section:'004',misId:'084'})
    plan[0].push('demo-backup')
    await window.desktop.auto.arm({at,login:true,autoConfirm:false,pages:2,race:{enabled:false},
      space:{courses,plan},marks:{}})
  },{at,legacyPrimary})
  await page.waitForFunction(()=>window.events.some(e=>e.line?.includes('选课页准备完成')))
  assert.ok(Date.now()<at)
  assert.ok(await page.evaluate(()=>window.events.some(e=>e.line?.includes('已预读 4 个班次'))))
  const isolated = code => app.evaluate(({BrowserWindow},code)=>BrowserWindow.getAllWindows()[0]
    .contentView.children[0].webContents.executeJavaScriptInIsolatedWorld(1008,[{code}]),code)
  assert.equal(await isolated('globalThis.readyList=globalThis.__bnbuCatalog; readyList.rows.length'),4)
  await site("document.body.insertAdjacentHTML('afterbegin','<span id=clock>3</span>');document.querySelector('#clock').textContent='2';true")
  assert.deepEqual(await app.evaluate(()=>[globalThis.directPosts.length,globalThis.loginPosts.length]),[0,9])
  await page.waitForFunction(()=>window.events.some(e=>e.phase==='idle'),null,{timeout:12000})
  const direct = await app.evaluate(()=>globalThis.directPosts)
  assert.deepEqual(direct.map(([,method,body])=>[method,body]).sort(),[
    ['POST','electiveTypeId=081_type&id=081'],['POST','id=082&electiveTypeId=C%2BA&semester=fall'],
    ['POST','electiveTypeId=D%2BA&id=084'],
  ].sort())
  const order = await app.evaluate(()=>globalThis.directEvents)
  assert.deepEqual(order.slice(0,2).sort(),['start 081','start 082'])
  assert.deepEqual(order.slice(2),['end 081','end 082','start 084','end 084'])
  assert.ok(await isolated('globalThis.readyList===globalThis.__bnbuCatalog'),'one index from preparation through the backup')
  assert.ok(await page.evaluate(()=>window.events.some(e=>e.line?.includes('2 个页面并行处理'))))
  assert.ok(direct.every(([t])=>t>=at),'no early submission')
  const hits = await app.evaluate(({webContents})=>Promise.all(webContents.getAllWebContents()
    .filter(w=>w.getURL().endsWith('/elective.do')).map(w=>w.executeJavaScript('window.hits'))))
  assert.deepEqual(hits.sort(),[0,1],'only the class without form data falls back to a page click')
  assert.deepEqual(await app.evaluate(()=>[globalThis.listLoads,globalThis.loginPosts.length]),[2,9])
  console.log('PASS: warm index reused; legacy CSV, named controls and native form match; primaries overlap before backup')
  assert.deepEqual(errors,[])
} catch(e) {
  const page = await app.firstWindow()
  console.log((await page.locator('body').innerText({timeout:1500})).slice(0,1100))
  console.log(shots)
  throw e
} finally {
  try { const p = await app.firstWindow(); await p.evaluate(()=>window.desktop?.auto.stop()) } catch {}
  await app.close()
}
