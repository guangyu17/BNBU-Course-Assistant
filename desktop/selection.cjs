const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')

// The school's selection endpoint, as the page itself posts it. A recorded request is only
// replayed when it is a POST to exactly this path on this origin.
const SELECT_PATH = '/mis/student/es/select.do'
const SCHOOL_ORIGIN = 'https://mis.bnbu.edu.cn'
// The service answers in the page's own vocabulary. Only these answers decide anything; any
// other body is an unknown result and the class is left for the student to check.
const FULL = /已满|满员|名额不足|没有可用名额|无可用名额|人数上限|FULL|NOLONGERAVAILABLE|ATCAPACITY/i

function replayable(request, item) {
  if (!request || typeof request.url !== 'string' || String(request.method).toUpperCase() !== 'POST') return false
  let url
  try { url = new URL(request.url) } catch { return false }
  if (url.origin !== SCHOOL_ORIGIN || url.pathname !== SELECT_PATH) return false
  const parts = request.body
  if (!Array.isArray(parts) || parts.length !== 1 || !parts[0]?.bytes) return false
  // The recorded form must name the very class this ticket was prepared for, so a stale request
  // from an earlier class can never be sent on behalf of this one.
  const text = Buffer.from(parts[0].bytes).toString('utf8')
  const fields = new URLSearchParams(text)
  if (!fields.get('id') || !fields.get('electiveTypeId') || fields.getAll('id').length !== 1 ||
      fields.getAll('electiveTypeId').length !== 1 || (item.misId && fields.get('id') !== item.misId)) return false
  item.outbound = { url: request.url, body: Buffer.from(parts[0].bytes) }
  return true
}

async function post(browser, item) {
  const response = await browser.fetch(item.url, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: item.body,
    credentials: 'include',
    redirect: 'manual',
  }).catch(() => null)
  if (!response) return { status: 'pending' }
  const text = await response.text().catch(() => '')
  return { status: response.status, text: text.slice(0, 4000) }
}

// Reads the service's answer out of its own body. A redirect, an empty body or a server error is
// not an answer: the request was taken but nothing said how it ended, so the class stays pending
// and is never submitted again on the strength of a guess.
function interpret({ status, text }) {
  if (!(status >= 200 && status < 300) || !text || /<form\b|<html\b|<script\b/i.test(text)) return 'pending'
  let message = text.trim()
  if (message.startsWith('{') || message.startsWith('[')) {
    let data
    try { data = JSON.parse(message) } catch { return 'pending' }
    message = String(data.message ?? data.msg ?? data.result ?? '')
    if (data.success === false && !/已满|满员|名额不足|人数上限|\bFULL\b/i.test(message)) return 'pending'
  }
  if (/未成功|不成功|退课|未满|未选|\b(?:NOT|UNSUCCESSFUL|DROP|CANCEL|LOGIN)\b/i.test(message)) return 'pending'
  const full = /已满|满员|名额不足|没有可用名额|无可用名额|人数上限|\bFULL\b|NO\s*LONGER\s*AVAILABLE|AT\s*CAPACITY/i.test(message)
  const chosen = !/失败|ERROR|FAIL/i.test(message) && /成功|已选上|已经选|\bSUCCESS(?:FUL)?\b|\bENROLLED\b|HAS\s*BEEN\s*ADDED/i.test(message)
  return full === chosen ? 'pending' : full ? 'full' : 'chosen'
}

// Standalone function serialized into an isolated world. The renderer cannot supply JS, selectors or URLs.
function schoolPage(op, args) {
  const origin = 'https://mis.bnbu.edu.cn'
  const fail = status => ({ status })
  // The login form lives on the same origin but is shown before any list exists. It may be
  // autopiloted from the background, so it does not require a visible window.
  if (location.origin !== origin) return fail('inactive')
  if (op !== 'login' && op !== 'account' && document.visibilityState !== 'visible') return fail('inactive')
  const clean = s => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase()
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]')
  const all = (node, selector) => Array.from(node.querySelectorAll(selector)).filter(visible)
  const label = el => clean((el.tagName === 'INPUT' ? el.value : el.innerText) || el.title || el.getAttribute('aria-label') || '')
  const controls = 'button,input[type="button"],input[type="submit"],a,[role="button"]'
  const docs = [document]
  for (const doc of docs) {
    for (const frame of all(doc, 'iframe,frame')) {
      const child = frame.contentDocument
      if (child?.location.origin === origin) docs.push(child)
    }
  }
  const dialogs = docs.flatMap(doc => all(doc, 'dialog[open],[role="dialog"],[role="alertdialog"],.modal,.ui-dialog,.layui-layer'))
  const dangerous = /DROP|DELETE|WITHDRAW|REPLACE|SWAP|REMOVE|退课|退選|退选|替换|换班|删除|撤销/i
  function usable(el) {
    if (el.matches(':disabled') || el.closest('[aria-disabled="true"],.disabled') ||
        el.ownerDocument.defaultView.getComputedStyle(el).pointerEvents === 'none') return false
    if (dangerous.test([el.title, el.getAttribute('aria-label'), el.name].join(' '))) return false
    const dest = el.getAttribute('formaction') ?? el.form?.getAttribute('action')
    if (dest != null && new URL(dest, el.baseURI).origin !== origin) return false
    if (el.tagName === 'A' && el.hasAttribute('href') && !el.href.startsWith('javascript:') &&
        new URL(el.href).origin !== origin) return false
    return ![el.target, el.formTarget, el.form?.target].some(t => t && t !== '_self')
  }
  function exposed(el) {
    const box = el.getBoundingClientRect()
    const hit = el.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return hit !== null && el.contains(hit)
  }
  // --- Credential entry -----------------------------------------------------
  // The password arrives as an argument, is written into the input, and is never read back out.
  // Nothing derived from it is returned to the main process.
  const loginForm = () => {
    for (const doc of docs) {
      for (const form of all(doc, 'form')) {
        if (doc.querySelectorAll('input[type="password"]').length > 8) continue
        const user = Array.from(form.querySelectorAll('input[name="j_username"],#j_username'))
        const pass = Array.from(form.querySelectorAll('input[type="password"]'))
        if (user.length === 1 && pass.length === 1 && visible(user[0]) && visible(pass[0])) return { doc, form }
      }
    }
    return null
  }
  if (op === 'account' || op === 'login') {
    const found = loginForm()
    if (!found) return fail('signed-in')
    const { doc, form } = found
    const user = form.querySelector('input[name="j_username"],#j_username')
    const pass = form.querySelector('input[type="password"]')
    if (op === 'account') return { status: 'login', account: (user.value || '').trim().normalize('NFKC') }
    if (dialogs.length) return fail('manual')
    const target = new URL(form.getAttribute('action') || '', doc.baseURI)
    if (target.origin !== origin || target.protocol !== 'https:' || (form.method || 'get').toLowerCase() !== 'post') {
      return fail('manual')
    }
    if (typeof args.account !== 'string' || !/^[A-Za-z0-9_.@-]{2,64}$/.test(args.account) ||
        typeof args.secret !== 'string' || args.secret.length < 1 || args.secret.length > 200) return fail('invalid')
    // Exactly one submit control, so the click cannot trip a second action.
    const submits = Array.from(form.querySelectorAll('input[type="submit"],input[type="image"],button'))
      .filter(el => visible(el) && usable(el) && !el.disabled)
    if (submits.length !== 1) return fail('ambiguous')
    const student = form.querySelector('input[name="usertype"]#student,input#student')
    if (student && !student.checked) student.click()
    const set = (el, value) => {
      el.focus()
      el.value = value
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    set(user, args.account)
    set(pass, args.secret)
    if (user.value !== args.account || pass.value !== args.secret) return fail('manual')
    // The page's own submit path runs: its listeners and Chromium's native form submission.
    submits[0].click()
    return fail('submitted')
  }
  // --- Course rows ----------------------------------------------------------
  const state = globalThis.__bnbuSelection
  if (op === 'confirm') {
    if (state?.ticket !== args.ticket || state.phase !== 'clicked' || !docs.includes(state.doc)) return fail('pending')
    if (!dialogs.length) return fail('waiting')
    // Never accept a generic prompt. Both identifiers and the selection verb must be present.
    const box = dialogs[0]
    if (dialogs.length !== 1 || box.ownerDocument !== state.doc ||
        all(box, 'input:not([type="button"],[type="submit"]),textarea,select').length) return fail('manual')
    const buttons = all(box, controls)
    const positive = buttons.filter(el => /^(确认|确定|確定|確認|是|YES|OK|CONFIRM|确认选课)$/.test(label(el)))
    if (positive.length !== 1 || !usable(positive[0]) || !exposed(positive[0]) ||
        buttons.some(el => el !== positive[0] && !/^(取消|返回|否|NO|CANCEL|×|关闭)$/.test(label(el)))) return fail('manual')
    const prompt = clean(box.innerText).replace(/[?。!:,]/g, '')
    const { code, section } = state
    if (!/^[A-Z0-9_-]+$/.test(code) || !/^[A-Z0-9_-]+$/.test(section)) return fail('manual')
    const match = new RegExp('^(?:是否|确认|确定|请确认|CONFIRM|AREYOUSUREYOUWANTTO)?' +
      '(?:选择|选修|选课|加选|ADD|SELECT|SELECTIONOF|COURSESELECTION)(?:课程|COURSE)?' +
      code + '(?:\\(' + section + '\\)|(?:班次|班级|SECTION|CLASS|SESSION)' + section + ')(?:吗|班)?' +
      '(?:取消|返回|否|NO|CANCEL|×|关闭|确认|确定|確定|確認|是|YES|OK|CONFIRM|确认选课)*$')
    if (!match.test(prompt) || dangerous.test(prompt)) return fail('manual')
    state.phase = 'confirmed'
    positive[0].click()
    return fail('confirmed')
  }
  // --- Outcome ---------------------------------------------------------------
  // After our click the school page states its own result: a notice box, a dialog, or the row
  // itself. An explicit "full" verdict can qualify the group for the next backup wave.
  if (op === 'outcome') {
    if (state && (state.ticket !== args.ticket || state.phase !== 'clicked')) return fail('waiting')
    const full = /已满|满员|名额不足|没有可用名额|无可用名额|人数上限|CLASSISFULL|COURSEISFULL|CLASSFULL|COURSEFULL|ISFULL|NOLONGERAVAILABLE|ATCAPACITY/i
    const success = /成功|已选上|已经选|SUCCESS|ENROLLED|ENROLLED|HASBEENADDED/i
    const parts = dialogs.map(box => box.innerText)
    parts.push(...docs.flatMap(doc => all(doc, '[role="alert"],[role="status"],.alert,.message,.msg,.tip,.notice,.layui-layer-content').map(el => el.innerText)))
    if (state && state.row.innerText !== state.text) parts.push(state.row.innerText)
    const text = parts.filter(t => t && t.length < 600).join('\n')
    if (full.test(text)) return { status: 'full', text: text.slice(0, 200) }
    if (success.test(text)) return { status: 'chosen', text: text.slice(0, 200) }
    return fail('waiting')
  }
  if (dialogs.length || docs.some(doc => all(doc, 'input[type=password]').length)) return fail('blocked')
  const endpoint = origin + '/mis/student/es/select.do'
  const classKey = info => JSON.stringify([clean(info.code),clean(info.section)])
  function inlineBody(type, id) {
    if (!id || !type || type.disabled || type.id !== id + '_type') return ''
    // Old courseList.csv stores the DOM id (e.g. 081_type). A named
    // electiveTypeId control, in contrast, supplies its own submitted value.
    const electiveTypeId = type.name === 'electiveTypeId' ? type.value : type.id
    return electiveTypeId ? new URLSearchParams({ electiveTypeId, id }).toString() : ''
  }

  // Clocks and notices outside a course table can change every second.
  function changesList(change) {
    const el = change.target.nodeType === 1 ? change.target : change.target.parentElement
    if (el?.closest('table')) return true
    if (change.type === 'attributes') return !!el.querySelector('table')
    if (change.type === 'characterData') return false
    return [...change.addedNodes,...change.removedNodes].some(node =>
      node.nodeType === 1 && (node.matches('table') || node.querySelector('table')))
  }

  // A read before opening indexes visible classes and prepares the legacy
  // fields in this document only. A changed list is rebuilt from the DOM.
  function indexRows() {
    const byId = new Map(), byClass = new Map()
    const hints = { forms: 0, fields: 0 }
    const codeHeader = /^(COURSECODE|SUBJECTCODE|COURSEID|COURSENO|课程编号|课程代码|课程号|课号)$/
    const sectionHeader = /^(CLASS|CLASSNO|CLASSCODE|SECTION|SECTIONNO|SESSION|SESSIONNO|GROUP|教学班|班别|班级|班号|班次|组别)$/
    const titleHeader = /^(COURSENAME|COURSETITLE|TITLE|课程名称|课程名|科目名称)$/
    const rows = []
    for (const doc of docs) {
      for (const table of all(doc, 'table')) {
        let columns
        for (const row of table.rows) {
          if (row.cells.length < 2 || !visible(row)) continue
          const cells = Array.from(row.cells)
          const text = cells.map(c => visible(c) ? c.innerText.trim() : '')
          const names = text.map(s => clean(s).replace(/[.#:]/g, ''))
          if (names.some(s => codeHeader.test(s))) {
            columns = { code: names.findIndex(s => codeHeader.test(s)), section: names.findIndex(s => sectionHeader.test(s)),
              title: names.findIndex(s => titleHeader.test(s)), length: cells.length }
            continue
          }
          // Legacy courseList: the DOM id (not the hidden field value) is distinct from the visible code.
          const legacy = Array.from(row.querySelectorAll('input[type="hidden"][id$="_type"]')).filter(el => el.closest('tr') === row)
          if (legacy.length > 1 || (!legacy.length && (!columns || columns.length !== cells.length))) continue
          const misId = legacy[0]?.id.slice(0, -5) ?? ''
          if (misId && !/^[A-Za-z0-9_-]{1,72}$/.test(misId)) continue
          const code = text[columns?.code ?? 0] || ''
          let title = text[columns && columns.title >= 0 ? columns.title : 1] || ''
          let section = columns && columns.section >= 0 ? text[columns.section] || '' : ''
          const suffix = title.match(/\s*[(（]([A-Za-z]?\d{2,6}[A-Za-z]?)[）)]\s*$/)
          if (suffix && !section) {
            section = suffix[1]
            title = title.slice(0, suffix.index).trim()
          }
          if ((!misId && (!code || !section)) || code.length > 72 || title.length > 180 || section.length > 60) continue
          const info = { code, title: title || code, section, misId }
          const type = legacy[0]
          const inline = inlineBody(type, misId)
          const entry = { row, info, type, inline }
          rows.push(entry)
          const key = classKey(info)
          if (!byClass.has(key)) byClass.set(key, [])
          byClass.get(key).push(entry)
          if (misId) {
            if (!byId.has(misId)) byId.set(misId, [])
            byId.get(misId).push(entry)
            if (inline) hints.fields++
          }
          if (Array.from(row.querySelectorAll('form')).some(f => f.action === endpoint && f.method === 'post')) hints.forms++
        }
      }
    }
    const index = { docs, href: location.href, rows, byId, byClass, hints }
    if (rows.length) {
      const observer = new MutationObserver(records => {
        if (!records.some(changesList)) return
        observer.disconnect()
        if (globalThis.__bnbuCatalog === index) delete globalThis.__bnbuCatalog
      })
      for (const doc of docs) observer.observe(doc, {
        subtree:true, childList:true, characterData:true, attributes:true,
        attributeFilter:['id','value','name','type','disabled','hidden','aria-hidden','style','class','inert','rowspan','colspan'],
      })
      index.observer = observer
      globalThis.__bnbuCatalog = index
    }
    return index
  }
  let index = globalThis.__bnbuCatalog
  if (index && (index.href !== location.href || index.docs.length !== docs.length ||
      docs.some((doc,i) => index.docs[i] !== doc) || index.observer.takeRecords().some(changesList))) {
    index.observer.disconnect()
    delete globalThis.__bnbuCatalog
    index = null
  }
  index ??= indexRows()
  const { rows, byId, byClass, hints } = index
  if (op === 'read') {
    if (!rows.length) return fail(docs.some(d => all(d, 'a[title*="Select Course" i]').length) ? 'category' : 'missing')
    return { status: 'list', rows: rows.slice(0, 500).map(r => r.info), hints }
  }
  const target = args.course
  const candidates = target.misId ? byId.get(target.misId) : byClass.get(classKey(target))
  const matches = (candidates ?? []).filter(({ info, row }) =>
    row.isConnected && visible(row) &&
    (!target.code || clean(target.code) === clean(info.code)) &&
    (!target.section || clean(target.section) === clean(info.section)) &&
    (target.code && target.section || target.misId && clean(target.title) === clean(info.title)))
  if (!matches.length) return fail('missing')
  if (matches.length !== 1) return fail('ambiguous')
  const { row, info, type, inline } = matches[0]
  if (!info.code || !info.section) return fail('invalid')
  const actions = all(row, controls).filter(el => el.closest('tr') === row &&
    /^(ADD|ADDCOURSE|ENROLL|ENROL|SELECT|SELECTCOURSE|REGISTER|选择|选课|选修|加选|加入|選課|選擇)$/.test(label(el)))
  if (actions.length !== 1 || !usable(actions[0]) || dangerous.test(row.innerText)) return fail('blocked')
  const button = actions[0]
  const form = button.form
  const native = button.type === 'submit' && !!form
  if (form?.querySelector('input[type="checkbox"]:checked,input[type="radio"]:checked') ||
      (native && rows.some(r => r.row !== row && form.contains(r.row)))) return fail('blocked')
  const nativePost = native &&
    (button.hasAttribute('formaction') ? button.formAction : form.action) === endpoint &&
    (button.hasAttribute('formmethod') ? button.formMethod : form.method) === 'post' &&
    form.enctype === 'application/x-www-form-urlencoded' &&
    !form.querySelector('input[type=file],input[type=password]') &&
    ['id','electiveTypeId'].every(name => Array.from(form.elements).some(el => el.name === name && el.value && !el.disabled))
  const controlKey = JSON.stringify([info, button.href, button.name, button.getAttribute('value'),
    native && Array.from(form.elements).filter(el=>el.name === 'id' || el.name === 'electiveTypeId').map(el=>[el.name,el.value]),
    button.getAttribute('onclick'), button.formAction, form?.action, form?.method, button.formMethod])
  if (op === 'locate') {
    state?.guard.abort()
    const guard = new AbortController()
    globalThis.__bnbuSelection = { ticket: args.ticket, row, button, doc: row.ownerDocument, text: row.innerText,
      typeValue: type?.value, inline,
      code: clean(info.code), section: clean(info.section), phase: 'ready', native, controlKey, guard }
    const prepared = globalThis.__bnbuSelection
    // Direct interaction in the school page cancels the prepared action, including a pending confirmation.
    for (const doc of docs) {
      for (const event of ['pointerdown','keydown','input']) {
        doc.addEventListener(event, e => {
          if (e.isTrusted) { prepared.phase = 'interrupted'; guard.abort() }
        }, {capture: true, signal: guard.signal})
      }
    }
    button.scrollIntoView({ block: 'center', inline: 'nearest' })
    row.animate([{ outline: '3px solid #245af2', backgroundColor: '#e2edff' }, { outline: '2px solid #245af2' }],
      { duration: 5000, easing: 'ease-out' })
    return { status: 'ready', info, native, canPost: native ? nativePost : !!inline }
  }
  if ((op !== 'submit' && op !== 'direct') || state?.ticket !== args.ticket || state.phase !== 'ready' || state.native !== native ||
      state.row !== row || state.button !== button || state.text !== row.innerText ||
      state.controlKey !== controlKey || !exposed(button)) return fail('changed')
  if (op === 'direct') {
    // Only the matched, enabled row can supply the IDs. The plan is never a request body.
    if (type?.value !== state.typeValue || inline !== state.inline) return fail('changed')
    let fields
    if (native) {
      if (!nativePost) return fail('fallback')
      fields = new URLSearchParams(new FormData(form))
      if (button.name) fields.append(button.name, button.value)
    } else if (inline) {
      if (inline !== inlineBody(type, info.misId)) return fail('changed')
      state.phase = 'posting'
      return { status:'form', url:endpoint, body:inline }
    } else return fail('fallback')
    if (!fields.get('id') || !fields.get('electiveTypeId')) return fail('fallback')
    if (fields.getAll('id').length !== 1 || fields.getAll('electiveTypeId').length !== 1 ||
        (info.misId && fields.get('id') !== info.misId) ||
        (type?.name === 'electiveTypeId' && fields.get('electiveTypeId') !== type.value))
      return fail('changed')
    state.phase = 'posting'
    return { status:'form', url:endpoint, body:fields.toString() }
  }
  state.phase = 'clicked'
  // Clicking a submit control runs both its listeners and Chromium's native form submission.
  button.click()
  return fail('clicked')
}

function selectionController(active, nativeNotice, taken) {
  let prepared
  let busy = false
  let epoch = 0
  const holds = new Map()
  // One page highlight, but separate receipts for submitted classes in this wave.
  const submitted = new Map()
  const key = c => JSON.stringify([c.code, c.section].map(s => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase()))
  const invalidate = () => { prepared = undefined; submitted.clear(); epoch++ }
  function run(wc, op, args) {
    const code = `(${schoolPage})(${JSON.stringify(op)},${JSON.stringify(args)})`
    return wc.executeJavaScriptInIsolatedWorld(1008, [{ code }])
  }
  return {
    invalidate,
    finishWave() {
      if (prepared?.fired) prepared = undefined
      submitted.clear()
    },
    release(course) {
      if (busy || typeof course?.code !== 'string' || typeof course?.section !== 'string') return
      for (const [k, id] of holds) {
        if (k === key(course) || (id && id === course.misId)) holds.delete(k)
      }
    },
    // Reads whether the school session still needs credentials. Never returns a password.
    async account() {
      const wc = active()
      if (!wc) return { status: 'inactive' }
      try { return await run(wc, 'account', {}) } catch { return { status: 'inactive' } }
    },
    // Types the saved credentials into the school's own login form and submits it once.
    // The caller supplies values already decrypted in memory; nothing is persisted here.
    async signIn(account, secret) {
      const wc = active()
      if (!wc) return { status: 'inactive' }
      try { return await run(wc, 'login', { account, secret }) } catch { return { status: 'inactive' } }
    },
    // Re-runs a prepared click. Used by the scheduler, which keeps no ticket of its own.
    async click(ticket, autoConfirm) {
      return this.submit(ticket, autoConfirm)
    },
    async inspect(value) {
      if (busy) return { status: 'busy' }
      prepared = undefined
      const revision = ++epoch
      const wc = active()
      if (!wc) return { status: 'inactive' }
      const args = { ticket: randomUUID() }
      if (value !== null) {
        const course = {}
        for (const k of ['code', 'section', 'title', 'misId']) {
          const s = value?.[k] ?? ''
          if (typeof s !== 'string' || s.length > 180) return { status: 'invalid' }
          course[k] = s.trim()
        }
        if (!(course.code && course.section || course.misId && course.title)) return { status: 'invalid' }
        args.course = course
      }
      try {
        const result = await run(wc, value === null ? 'read' : 'locate', args)
        if (epoch !== revision || wc !== active()) return { status: 'changed' }
        if (result.status !== 'ready') return result
        const identity = key(result.info)
        if (holds.has(identity)) return { status: 'held' }
        prepared = { args, wc, revision, identity, misId: result.info.misId, expires: Date.now() + 60_000 }
        return { ...result, ticket: args.ticket }
      } catch { return { status: 'inactive' } }
    },
    async submit(ticket, autoConfirm, preferDirect = false, posted) {
      const item = prepared
      if (!item || item.args.ticket !== ticket || Date.now() > item.expires || active() !== item.wc) return 'changed'
      // The ticket stays on the object after the click so a replay can still name it, but a
      // second click on the same ticket is refused outright: one page interaction, one action.
      if (item.fired === true) return 'changed'
      item.fired = true
      busy = true
      holds.set(item.identity, item.misId)
      const clickedAt = Date.now()
      try {
        if (preferDirect) {
          const form = await run(item.wc, 'direct', item.args)
          if (epoch !== item.revision || active() !== item.wc) { holds.delete(item.identity); return 'changed' }
          if (form.status === 'form') {
            item.clickedAt = clickedAt
            item.outbound = {url: SCHOOL_ORIGIN + SELECT_PATH, body: Buffer.from(form.body)}
            const response = post(item.wc.session, item.outbound).then(interpret)
            // Release the DOM only once this request has actually started. A
            // button fallback keeps the page until its dialog has settled.
            posted?.()
            return response
          }
          if (form.status !== 'fallback') { holds.delete(item.identity); return form.status }
        }
        const { status } = await run(item.wc, 'submit', item.args)
        if (status !== 'clicked') {
          holds.delete(item.identity)
          return status
        }
        item.clickedAt = clickedAt
        // The click has been made; give the library a moment to observe what it actually sent,
        // then keep those bytes on the ticket. A replay can only send them, never a guess. The
        // page id pins the observation to this very view when a run holds several.
        for (let i = 0; i < 8 && !item.outbound; i++) {
          await wait(50)
          const outbound = typeof taken === 'function' ? taken(clickedAt - 50, item.wc.id) : null
          if (outbound) replayable(outbound, item)
        }
        // Short DOM-only observation window: what did the page say about the click? No refresh,
        // no network polling, and never a second click on the same class.
        for (let i = 0; i < (autoConfirm === true ? 12 : 6); i++) {
          await wait(150)
          if (epoch !== item.revision || active() !== item.wc) return 'pending'
          // A system alert box the portal accepted on our behalf while this run is active.
          const spoken = typeof nativeNotice === 'function' ? nativeNotice(clickedAt - 1000) : ''
          if (typeof spoken === 'string' && FULL.test(spoken)) return 'full'
          const outcome = await run(item.wc, 'outcome', { ticket }).catch(() => ({ status: 'waiting' }))
          if (outcome.status === 'full' || outcome.status === 'chosen') return outcome.status
          if (autoConfirm !== true) continue
          const result = await run(item.wc, 'confirm', { ticket })
          if (result.status !== 'waiting') return result.status
        }
        return 'pending'
      } catch { return 'pending' } finally {
        if (posted && item.outbound && epoch === item.revision) submitted.set(ticket, item)
        if (!item.outbound && prepared === item) prepared = undefined
        busy = false
      }
    },
    // Reuse the initial row-bound form or the matching POST observed on a fallback click.
    //
    // A replay does not set `busy`: the scheduler fires several of them at once on purpose, and
    // serializing them here would defeat the lanes. Each one is an independent POST.
    async replay(ticket, autoConfirm) {
      const item = submitted.get(ticket) ?? prepared
      if (!item || item.args.ticket !== ticket || Date.now() > item.expires || active() !== item.wc) return 'changed'
      if (!item.clickedAt || !item.outbound) return 'changed'
      const browser = item.wc.session
      if (!browser) return 'changed'
      try {
        const copy = await post(browser, item.outbound)
        return interpret(copy)
      } catch { return 'pending' }
    },
  }
}

module.exports = { selectionController, schoolPage, interpret }
