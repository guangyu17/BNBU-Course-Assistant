const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')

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
  if (dialogs.length || docs.some(doc => all(doc, 'input[type=password]').length)) return fail('blocked')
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
        rows.push({ row, info: { code, title: title || code, section, misId } })
      }
    }
  }
  if (op === 'read') {
    if (!rows.length) return fail(docs.some(d => all(d, 'a[title*="Select Course" i]').length) ? 'category' : 'missing')
    return { status: 'list', rows: rows.slice(0, 500).map(r => r.info) }
  }
  const target = args.course
  const matches = rows.filter(({ info }) =>
    (!target.misId || target.misId === info.misId) &&
    (!target.code || clean(target.code) === clean(info.code)) &&
    (!target.section || clean(target.section) === clean(info.section)) &&
    (target.code && target.section || target.misId && clean(target.title) === clean(info.title)))
  if (!matches.length) return fail('missing')
  if (matches.length !== 1) return fail('ambiguous')
  const { row, info } = matches[0]
  if (!info.code || !info.section) return fail('invalid')
  const actions = all(row, controls).filter(el => el.closest('tr') === row &&
    /^(ADD|ADDCOURSE|ENROLL|ENROL|SELECT|SELECTCOURSE|REGISTER|选择|选课|选修|加选|加入|選課|選擇)$/.test(label(el)))
  if (actions.length !== 1 || !usable(actions[0]) || dangerous.test(row.innerText)) return fail('blocked')
  const button = actions[0]
  const form = button.form
  const native = button.type === 'submit' && !!form
  if (form?.querySelector('input[type="checkbox"]:checked,input[type="radio"]:checked') ||
      (native && rows.some(r => r.row !== row && form.contains(r.row)))) return fail('blocked')
  const controlKey = JSON.stringify([info, button.href, button.name, button.getAttribute('value'),
    button.getAttribute('onclick'), button.formAction, form?.action, form?.method, button.formMethod])
  if (op === 'locate') {
    state?.guard.abort()
    const guard = new AbortController()
    globalThis.__bnbuSelection = { ticket: args.ticket, row, button, doc: row.ownerDocument, text: row.innerText,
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
    return { status: 'ready', info, native }
  }
  if (op !== 'submit' || state?.ticket !== args.ticket || state.phase !== 'ready' || state.native !== native ||
      state.row !== row || state.button !== button || state.text !== row.innerText ||
      state.controlKey !== controlKey || !exposed(button)) return fail('changed')
  state.phase = 'clicked'
  // Clicking a submit control runs both its listeners and Chromium's native form submission.
  button.click()
  return fail('clicked')
}

function selectionController(active) {
  let prepared
  let busy = false
  let epoch = 0
  const holds = new Map()
  const key = c => JSON.stringify([c.code, c.section].map(s => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase()))
  const invalidate = () => { prepared = undefined; epoch++ }
  function run(wc, op, args) {
    const code = `(${schoolPage})(${JSON.stringify(op)},${JSON.stringify(args)})`
    return wc.executeJavaScriptInIsolatedWorld(1008, [{ code }])
  }
  return {
    invalidate,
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
      invalidate()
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
      }      const revision = epoch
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
    async submit(ticket, autoConfirm) {
      const item = prepared
      if (!item || item.args.ticket !== ticket || Date.now() > item.expires || active() !== item.wc) return 'changed'
      prepared = undefined
      busy = true
      holds.set(item.identity, item.misId)
      try {
        const { status } = await run(item.wc, 'submit', item.args)
        if (status !== 'clicked') {
          holds.delete(item.identity)
          return status
        }
        if (autoConfirm !== true) return status
        // Short DOM-only observation window; no refresh, network polling or second submit attempt.
        for (let i = 0; i < 12; i++) {
          await wait(150)
          if (epoch !== item.revision || active() !== item.wc) return 'pending'
          const result = await run(item.wc, 'confirm', { ticket })
          if (result.status !== 'waiting') return result.status
        }
        return 'pending'
      } catch { return 'pending' } finally { busy = false }
    },
  }
}

module.exports = { selectionController, schoolPage }
