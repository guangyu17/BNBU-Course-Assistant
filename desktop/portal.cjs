const { WebContentsView, session } = require('electron')

const { selectionController } = require('./selection.cjs')
const { readTimetablePage } = require('./timetable.cjs')

const sites = {
  mis: 'https://mis.bnbu.edu.cn/mis/login.jsp',
  mine: 'https://mis.bnbu.edu.cn/mis/student/tts/timetable.do',
  notice: 'https://ar.bnbu.edu.cn/current_students/course_registration/Course_Selection.htm',
  timetable: 'https://ecm.bnbu.edu.cn/index.html',
}
const allowed = (target) => {
  if (!URL.canParse(target)) return false
  const url = new URL(target)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    (['bnbu.edu.cn', 'uic.edu.cn'].some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))
      || ['open.weixin.qq.com', 'open.work.weixin.qq.com', 'login.work.weixin.qq.com'].includes(url.hostname))
}

// One isolated, non-persistent Chromium session. No application preload in school pages.
module.exports = function createPortal(win) {
  const browser = session.fromPartition('school')
  browser.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  browser.setPermissionCheckHandler(() => false)
  browser.on('will-download', (event) => {
    event.preventDefault()
    send('为避免保存个人文件，校内浏览器不下载附件。可以在课表页复制课程。')
  })
  let current = 'mis'
  let bounds = null
  const views = new Map()
  let clearing = false
  let timetableReader
  async function readTimetable(source) {
    if (clearing || timetableReader) return { status:'busy' }
    const catalog = source === 'catalog'
    const visible = bounds && (catalog && current === 'mis' || source === 'visible' && current === 'mine') && views.get(current)
    if (catalog && !visible) return {status:'unrecognized'}
    const reader = visible || new WebContentsView({ webPreferences: {
      session: browser, nodeIntegration: false, sandbox: true,
      contextIsolation: true, webSecurity: true, devTools: false, backgroundThrottling:false,
    } })
    const wc = reader.webContents
    const code = '(' + readTimetablePage.toString() + ')(' + catalog + ')'
    let timeout
    try {
      if (!visible) {
        timetableReader = reader
        reader.setBounds({ x:0, y:0, width:1280, height:960 })
        wc.setWindowOpenHandler(() => ({action:'deny'}))
        const check = event => { if (!allowed(event.url) || new URL(event.url).origin !== SCHOOL) event.preventDefault() }
        wc.on('will-navigate', check)
        wc.on('will-redirect', check)
        timeout = setTimeout(() => { if (!wc.isDestroyed()) wc.close() }, 15000)
        await wc.loadURL(sites.mine, { extraHeaders: 'Cache-Control: no-cache\n' })
      }
      if (!wc.getURL().startsWith(SCHOOL + '/')) return {status:'login'}
      const read = () => wc.executeJavaScriptInIsolatedWorld(1009, [{ code }])
      let result = await read()
      if (!catalog && result.status === 'unrecognized') {
        await new Promise(resolve => setTimeout(resolve, 800))
        result = await read()
      }
      return result
    } catch { return {status:'network'} }
    finally {
      clearTimeout(timeout)
      if (!visible) {
        if (!wc.isDestroyed()) wc.close()
        timetableReader = undefined
      }
    }
  }

  // While a scheduled run is active, a system alert box from the school page is read and
  // dismissed so its text can be matched against the class just clicked. Confirm boxes, and
  // every dialog outside a run, stay with the student.
  let observing = false
  let notice = { text: '', at: 0 }
  // What the school's own select control last submitted on behalf of the run: address, method
  // and the exact bytes of its form. A replay may only send those, and only from the same page
  // that raised them. Recorded at the library level, so it also covers a click that navigates.
  const seen = new Map()
  const SCHOOL = 'https://mis.bnbu.edu.cn'
  const ELECTIVE = SCHOOL + '/mis/student/es/elective.do'
  // Extra MIS views that a run may use in parallel. Each one has its own observed-request slot,
  // because two pages posting at once must not overwrite each other's form bytes. They share the
  // one `school` partition, so a sign-in on the first page signs in all of them.
  const extra = []
  // Registered once, unconditionally. The listener only observes; it never cancels or rewrites a
  // request, so `callback({})` is always invoked immediately to let the page proceed untouched.
  browser.webRequest.onBeforeRequest({ urls: [SCHOOL + '/*'] }, (details, callback) => {
    callback({})
    let url = null
    try { url = new URL(details.url) } catch { return }
    if (url.origin !== SCHOOL || url.pathname !== '/mis/student/es/select.do') return
    const method = String(details.method).toUpperCase()
    if (method !== 'POST' || !details.uploadData?.length) return
    // Keyed by the page that sent it, so a second MIS view cannot overwrite the first one's form.
    const slot = details.webContentsId ?? 0
    seen.set(slot, { url: details.url, method, body: details.uploadData, at: Date.now(), slot })
  })
  // Hands out the observed request once. Only a request that arrived after `since` qualifies, so
  // a form the page sent while it was loading can never stand in for the click we just made.
  // `slot` pins the answer to one page: a form from another view is never handed out.
  const taken = (since, slot) => {
    const key = slot ?? 0
    const value = seen.get(key)
    if (!value) return null
    seen.delete(key)
    if (Number.isFinite(since) && value.at < since) return null
    return value
  }
  const selection = selectionController(() => {
    const wc = views.get('mis')?.webContents
    if (current !== 'mis' || !bounds || clearing || win.isDestroyed() || !win.isVisible() || win.isMinimized() ||
        !wc || wc.isDestroyed() || wc.isLoadingMainFrame() || views.get('mis').issue) return null
    const url = wc.getURL()
    return allowed(url) && new URL(url).origin === 'https://mis.bnbu.edu.cn' ? wc : null
  }, since => (notice.at >= since ? notice.text : ''), taken)

  // A run may drive more than one MIS page at once. Extra pages are created on demand, share the
  // `school` partition so one sign-in covers them all, are never shown, and are torn down when
  // the run ends. Each carries its own controller and its own observed-request slot.
  function spare() {
    const view = new WebContentsView({ webPreferences: {
      session: browser, nodeIntegration: false, sandbox: true,
      contextIsolation: true, webSecurity: true, devTools: false,
    } })
    // A detached view starts at 0 × 0. Give its row and button hit tests
    // a real viewport without attaching the view to the user's window.
    view.setBounds({ x: 0, y: 0, width: 1280, height: 960 })
    const wc = view.webContents
    const worker = { view, wc, issue: '', torn: false }
    wc.on('will-navigate', event => { if (!allowed(event.url)) event.preventDefault() })
    wc.on('will-redirect', event => { if (event.isMainFrame && !allowed(event.url)) event.preventDefault() })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('did-fail-load', (_event, code, _reason, _url, main) => {
      if (main && code !== -3) worker.issue = '页面加载失败'
    })
    worker.selection = selectionController(() => {
      if (worker.torn || clearing || win.isDestroyed() || !wc || wc.isDestroyed() || wc.isLoadingMainFrame() || worker.issue) return null
      const url = wc.getURL()
      return allowed(url) && new URL(url).origin === SCHOOL ? wc : null
    }, () => '', taken)
    wc.on('did-start-navigation', event => { if (event.isMainFrame) worker.selection.invalidate() })
    worker.open = async () => {
      if (worker.torn) return false
      worker.issue = ''
      try { await wc.loadURL(ELECTIVE) } catch { worker.issue = '页面加载失败'; return false }
      // loadURL resolves at did-finish-load, before the view can be inspected.
      if (wc.isLoadingMainFrame()) await new Promise(resolve => wc.once('did-stop-loading', resolve))
      // A category chooser or login page cannot take jobs from the ready list.
      return (await worker.selection.inspect(null)).status === 'list'
    }
    extra.push(worker)
    return worker
  }
  function spares(count) {
    const want = Math.min(Math.max(Math.trunc(Number(count)) || 0, 0), 4)
    while (extra.filter(w => !w.torn).length < want) spare()
    for (const worker of extra.filter(w => !w.torn).slice(want)) tear(worker)
    return extra.filter(w => !w.torn)
  }
  function tear(worker) {
    if (worker.torn) return
    worker.torn = true
    try { worker.wc.close() } catch { /* already gone */ }
  }
  function tearAll() {
    for (const worker of extra) tear(worker)
    extra.length = 0
  }

  function send(error) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    const contents = views.get(current)?.webContents
    const url = contents?.getURL()
    win.webContents.send('portal:state', {
      site: current,
      loginPage: current === 'mis' && url?.split(/[;?#]/, 1)[0] === sites.mis,
      host: new URL(url && allowed(url) ? url : sites[current]).hostname,
      loading: !!contents?.isLoadingMainFrame(),
      back: !!contents?.navigationHistory.canGoBack(),
      forward: !!contents?.navigationHistory.canGoForward(),
      error: error ?? views.get(current)?.issue ?? '',
    })
  }

  function navigate(view, url) {
    if (!allowed(url)) return
    view.issue = ''
    view.webContents.loadURL(url).catch(error => {
      if (error.code !== 'ERR_ABORTED' && !view.webContents.isDestroyed()) {
        view.issue = '页面未加载，请检查校园网连接后重试。'
        if (views.get(current) === view) send()
      }
    })
  }

  function create(site) {
    const view = new WebContentsView({ webPreferences: {
      session: browser, nodeIntegration: false, sandbox: true,
      contextIsolation: true, webSecurity: true, devTools: false,
    } })
    const wc = view.webContents
    const update = () => { if (views.get(current) === view) send() }
    const check = event => {
      if (allowed(event.url)) return
      event.preventDefault()
      view.issue = '已拦截校外跳转。请返回学校入口。'
      update()
    }
    wc.on('will-navigate', check)
    wc.on('will-redirect', event => { if (event.isMainFrame) check(event) })
    wc.setWindowOpenHandler(({ url, postBody }) => {
      if (postBody) { view.issue = '学校页面要求在新窗口提交，请改用学校支持的浏览器核对。'; update() }
      else if (allowed(url)) navigate(view, url)
      else { view.issue = '仅支持打开校方网页。'; update() }
      return { action: 'deny' }
    })
    wc.on('did-start-navigation', event => {
      if (event.isMainFrame) {
        if (site === 'mis') selection.invalidate()
        view.issue = ''
        update()
      }
    })
    wc.on('did-navigate', update)
    wc.on('did-start-loading', update)
    wc.on('did-stop-loading', update)
    wc.on('did-fail-load', (_event, code, _reason, _url, main) => {
      if (main && code !== -3) {
        view.issue = '页面加载失败，请检查网络后重试。'
        update()
      }
    })
    wc.on('render-process-gone', () => { view.issue = '网页已关闭，请重新加载。'; update() })
    views.set(site, view)
    win.contentView.addChildView(view)
    view.setVisible(false)
    navigate(view, sites[site])
    return view
  }

  function layout() {
    for (const [site, view] of views) {
      const visible = current === site && bounds !== null
      if (visible) view.setBounds(bounds)
      view.setVisible(visible)
    }
  }
  function dispose() {
    timetableReader?.webContents.close()
    tearAll()
    for (const view of views.values()) {
      win.contentView.removeChildView(view)
      view.webContents.close()
    }
    views.clear()
  }
  win.once('closed', () => {
    timetableReader?.webContents.close()
    tearAll()
    for (const view of views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
  })
  return {
    selection,
    readTimetable,
    atLogin() {
      return current === 'mis' && views.get('mis')?.webContents.getURL().split(/[;?#]/, 1)[0] === sites.mis
    },
    atElective() {
      return current === 'mis' && views.get('mis')?.webContents.getURL().split(/[;?#]/, 1)[0] === ELECTIVE
    },
    // Borrows extra MIS pages for a parallel run. `count` is the number of pages the run wants;
    // they are reused between runs and closed when the app closes.
    spares,
    observe(value) { observing = value === true },
    // Background scheduler entry points. They reuse the same allowance gate as everything else,
    // so a run cannot reach a page the sidebar could not reach.
    open(action) {
      if (Object.hasOwn(sites, action)) current = action
      if (!bounds) { views.get(current) ?? create(current); return }
      views.get(current) ?? create(current)
      layout()
      send()
    },
    navigate(target) {
      if (!allowed(target)) return false
      const view = views.get('mis') ?? create('mis')
      current = 'mis'
      view.issue = ''
      view.webContents.loadURL(target).catch(() => {})
      return true
    },
    focus() {
      if (win.isMinimized()) win.restore()
      if (!win.isVisible()) win.show()
    },
    isVisible() { return !win.isDestroyed() && win.isVisible() && !win.isMinimized() },
    setBounds(value) {
      if (value && !['x','y','width','height'].every(k => Number.isInteger(value[k]) && value[k] >= 0)) return
      if (!value) selection.invalidate()
      bounds = value
      layout()
    },
    async command(action) {
      if (clearing) return
      selection.invalidate()
      if (action === 'clear') {
        clearing = true
        dispose()
        try {
          await browser.clearData()
          await browser.clearAuthCache()
          await browser.closeAllConnections()
          current = 'mis'
          if (bounds) { create(current); layout() }
          send()
        } finally { clearing = false }
        return
      }
      if (Object.hasOwn(sites, action)) current = action
      if (!bounds) return
      const view = views.get(current) ?? create(current)
      const wc = view.webContents
      if (action === 'back') wc.navigationHistory.goBack()
      if (action === 'forward') wc.navigationHistory.goForward()
      if (action === 'reload') {
        view.issue = ''
        if (wc.getURL() && allowed(wc.getURL())) wc.reload()
        else navigate(view, sites[current])
      }
      if (action === 'home') navigate(view, sites[current])
      layout()
      send()
    },
  }
}
