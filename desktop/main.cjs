const { app, BrowserWindow, ipcMain, Menu, Notification, dialog, screen, shell } = require('electron')
const path = require('node:path')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const createPortal = require('./portal.cjs')
const vault = require('./vault.cjs')
const clock = require('./clock.cjs')
const { createAutopilot } = require('./autopilot.cjs')

const name = 'BNBU_Course_Helper'
app.setName(name)
app.setAppUserModelId('io.github.guangyu17.bnbu_course_helper')
// Some shells export ELECTRON_RUN_AS_NODE=1 for unrelated tooling. Electron then starts as a
// plain Node process with no browser process, no window, and a `whenReady` that never resolves.
// Clearing it here keeps `npm start` and the packaged binary behaving the same everywhere.
delete process.env.ELECTRON_RUN_AS_NODE
// The window draws a handful of tables and one embedded page. Software compositing is enough,
// and it keeps the app alive in environments where the GPU helper process cannot start
// (remote sessions, unlocked-down machines, some virtualised Windows images).
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-compositing')
app.disableHardwareAcceleration()

// Scheduler preferences live beside the credentials but contain no secret: just the opening
// time, the account label and the two switches. Plan data itself stays in the renderer store.
const planFile = () => path.join(app.getPath('userData'), 'autopilot.json')
function readPlan() {
  try { return JSON.parse(readFileSync(planFile(), 'utf8')) } catch { return null }
}
function writePlan(value) {
  try {
    mkdirSync(path.dirname(planFile()), { recursive: true })
    writeFileSync(planFile(), JSON.stringify(value), { mode: 0o600 })
    return true
  } catch { return false }
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  let win
  let autopilot
  let plan = null
  function reveal() {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  app.on('second-instance', () => { if (win && !win.isDestroyed()) reveal() })
  // macOS convention: closing the last window leaves the app in the Dock, so a timer armed for
  // 09:00 is not killed by an accidental click on the red button. Windows/Linux exit as before.
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('activate', () => {
    if (!win || win.isDestroyed()) return
    reveal()
  })
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    const icon = path.join(__dirname, '../dist/icon.png')
    // The Dock shows the bundle icon on macOS; the .png only matters for Windows and Linux.
    if (process.platform === 'darwin' && app.dock && icon) {
      try { app.dock.setIcon(icon) } catch {}
    }
    win = new BrowserWindow({
      width: Math.min(1380, width), height: Math.min(878, height),
      minWidth: Math.min(1040, width), minHeight: Math.min(700, height),
      title: name, icon, show: false, frame: false, backgroundColor: '#ffffff',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
        contextIsolation: true, nodeIntegration: false, webviewTag: false,
        backgroundThrottling: false, devTools: !app.isPackaged, spellcheck: false,
      },
    })
    const ui = win.webContents
    ui.setWindowOpenHandler(() => ({ action: 'deny' }))
    ui.on('will-navigate', event => event.preventDefault())
    ui.session.setPermissionRequestHandler((_wc, _perm, respond) => respond(false))
    ui.session.on('will-download', (event, item) => {
      if (!item.getURL().startsWith('blob:')) event.preventDefault()
    })
    const portal = createPortal(win)
    const own = e => e.sender === ui && e.senderFrame === ui.mainFrame
    const send = payload => { if (!ui.isDestroyed()) ui.send('autopilot:event', payload) }

    autopilot = createAutopilot({
      portal,
      selection: portal.selection,
      vault,
      send,
      onMark: () => send({ kind: 'saved' }),
      onMarkValue: next => {
        if (!plan?.space) return false
        // Two pages can finish a group at the same instant. The write is merged rather than
        // wholesale, so a mark one page just set is never erased by the other's snapshot.
        const merged = { ...(plan.marks ?? plan.space.marks ?? {}), ...next }
        plan.marks = merged
        plan.space.marks = merged
        const saved = writePlan(plan)
        if (saved) send({ kind: 'marks', marks: merged })
        return saved
      },
      // One HEAD request to the school server per sample; only its Date header is used.
      syncClock: () => clock.sync(fetch),
    })

    ipcMain.on('window', (e, action) => {
      if (!own(e)) return
      if (action === 'minimize') win.minimize()
      if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
      if (action === 'close') win.close()
    })
    ipcMain.on('portal:bounds', (e, box) => { if (own(e)) portal.setBounds(box) })
    ipcMain.handle('portal:action', (e, action) => {
      if (own(e) && typeof action === 'string') return portal.command(action)
    })
    ipcMain.handle('mis:timetable', (e, source) => {
      if (own(e)) return portal.readTimetable(source)
    })
    ipcMain.handle('mis:inspect', (e, course) => {
      if (own(e)) return portal.selection.inspect(course)
    })
    ipcMain.handle('mis:submit', (e, ticket, autoConfirm) => {
      if (own(e)) return portal.selection.submit(ticket, autoConfirm)
    })
    ipcMain.on('mis:release', (e, course) => { if (own(e)) portal.selection.release(course) })
    ipcMain.on('mis:cancel', e => { if (own(e)) portal.selection.invalidate() })

    // --- Credentials ---------------------------------------------------------
    ipcMain.handle('vault:status', e => {
      if (!own(e)) return null
      return { available: vault.available(), ...vault.peek() }
    })
    ipcMain.handle('vault:save', (e, account, secret) => {
      if (!own(e)) return { ok: false, error: '来源无效' }
      try { vault.save(account, secret); return { ok: true, account } }
      catch (error) { return { ok: false, error: error.message } }
    })
    ipcMain.handle('vault:clear', e => {
      if (own(e)) vault.clear()
      return { ok: true }
    })
    ipcMain.handle('vault:verify', async (e, account, secret) => {
      if (!own(e)) return { ok: false, error: '来源无效' }
      // A one-off sign-in attempt against the login form so the student knows it works before
      // the real opening minute. Only the page's own form is used; no request is forged.
      const probe = await portal.selection.account()
      if (probe.status === 'inactive') return { ok: false, error: '请先在“学校 MIS”打开登录页' }
      if (probe.status !== 'login' || !portal.atLogin()) return { ok: false, error: '请在 MIS 登录页核对账号和登录表单。' }
      if (!secret) {
        let saved
        try { saved = vault.reveal() }
        catch { return { ok: false, error: '无法读取本机保存的登录信息，请重新保存账号密码。' } }
        if (saved.account !== account) return { ok: false, error: '保存的账号已更换，请重试。' }
        secret = saved.secret
      }
      const result = await portal.selection.signIn(account, secret)
      if (result.status === 'submitted') return { ok: true, note: '已提交登录，请查看左侧结果' }
      return { ok: false, error: '未能填写登录表单（' + result.status + '）' }
    })

    // --- Autopilot -----------------------------------------------------------
    ipcMain.handle('auto:arm', (e, next) => {
      if (!own(e)) return { ok: false, error: '来源无效' }
      if (!next || typeof next !== 'object') return { ok: false, error: '参数无效' }
      const space = next.space
      if (!space || !Array.isArray(space.plan) || !Array.isArray(space.courses)) return { ok: false, error: '方案无效' }
      if (!(Number(next.at) > 0)) return { ok: false, error: '请先设置开选时间' }
      // The race is stored as the student set it; the scheduler clamps the numbers again, so a
      // hand-edited file can never ask for more rounds or lanes than the code allows.
      const race = next.race && typeof next.race === 'object'
        ? { enabled: next.race.enabled === true, rounds: Number(next.race.rounds), lanes: Number(next.race.lanes),
          mode: next.race.mode === 'reload' ? 'reload' : 'replay' }
        : { enabled: false }
      const retries = Math.min(Math.max(Math.trunc(Number(next.retries)) || 1, 1), 500)
      const pages = Math.min(Math.max(Math.trunc(Number(next.pages)) || 1, 1), 4)
      const marks = (next.marks && typeof next.marks === 'object' ? next.marks : next.space.marks) ?? {}
      plan = { at: Number(next.at), autoConfirm: next.autoConfirm !== false, login: next.login !== false,
        space: next.space, marks, race, retries, pages }
      if (!writePlan(plan)) return { ok: false, error: '无法保存自动化配置' }
      void autopilot.arm(plan)
      return { ok: true }
    })
    ipcMain.handle('auto:stop', e => {
      if (!own(e)) return { ok: false }
      autopilot.stop()
      portal.selection.invalidate()
      if (plan) {
        plan.at = 0
        if (!writePlan(plan)) return { ok:false, error:'本次任务已停止，但未能清除本机定时记录。' }
      }
      return { ok: true }
    })
    ipcMain.handle('auto:state', e => {
      if (!own(e)) return null
      const saved = readPlan()
      return {
        running: autopilot.running,
        preparing: autopilot.preparing,
        armed: autopilot.armed,
        plan: saved ? {
          at: saved.at, autoConfirm: saved.autoConfirm, login: saved.login !== false,
          race: saved.race ?? { enabled: false }, retries: saved.retries ?? 1, pages: saved.pages ?? 1,
          marks: saved.marks ?? saved.space?.marks ?? {},
        } : null,
      }
    })
    ipcMain.handle('auto:reload', e => {
      // The renderer pushes the current plan so the scheduler and the store cannot disagree.
      if (!own(e)) return false
      const saved = readPlan()
      if (!saved) return false
      plan = saved
      return true
    })

    const messages = {
      before: '选课时间将至，请打开 MIS，提前检查登录状态。',
      open: '已到设定的开选时间，请查看学校 MIS。',
      finished: '本轮处理结束，请打开 MIS 已选清单核对。',
    }
    ipcMain.on('alert', (e, kind) => {
      if (!own(e) || !Object.hasOwn(messages, kind)) return
      if (kind !== 'finished') {
        reveal()
        shell.beep()
      }
      if (Notification.isSupported()) {
        const notification = new Notification({ icon, title: name, body: messages[kind] })
        notification.on('click', reveal)
        notification.show()
      }
    })
    ui.on('will-prevent-unload', event => {
      const option = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['保持运行', '仍然退出'], defaultId: 0, cancelId: 0,
        message: '还有操作或提醒未完成。', detail: '退出后计时停止，已发出的选课请求无法撤回。定时选课期间请保持学校 MIS 窗口可见。',
      })
      if (option === 1) event.preventDefault()
    })
    win.once('ready-to-show', () => win.show())
    // Loading a local file succeeds even when the project sits under a non-ASCII path, but a
    // failed load must not leave an invisible window behind with a live scheduler.
    const page = path.join(__dirname, '../dist/index.html')
    try { await win.loadFile(page) }
    catch { win.show(); dialog.showErrorBox('无法打开界面', '请重新安装或解压完整目录后再运行。'); app.quit(); return }
    if (!win.isVisible()) win.show()
    // Re-arm a saved schedule after a restart so a reboot does not silently drop the plan.
    const saved = readPlan()
    if (saved && saved.at > Date.now()) {
      plan = saved
      void autopilot.arm(saved)
    }
  })
}
