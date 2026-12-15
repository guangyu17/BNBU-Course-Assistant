// Serialized with the existing DOM reader. Decide on a backup only from a new,
// unambiguous message that includes BOTH identifiers of this click.
export function inSchoolPage(reader, interpret, op, args) {
  if (location.origin !== 'https://mis.bnbu.edu.cn') return {status:'inactive'}
  if (op === 'read') {
    const list = reader(op, args)
    if (list.status !== 'list') return list
    // Inspect the existing document only. No clicks, ticket creation or network probe.
    const docs = [document]
    const ids = new Set(list.rows.map(row=>row.misId).filter(Boolean))
    const hints = {forms:0, fields:0}
    for (const doc of docs) {
      for (const frame of doc.querySelectorAll('iframe,frame')) {
        if (frame.contentDocument?.location.origin === location.origin) docs.push(frame.contentDocument)
      }
      for (const form of doc.forms) {
        if (form.action === location.origin + '/mis/student/es/select.do' && form.method === 'post' &&
            form.closest('tr')?.getClientRects().length) hints.forms++
      }
      for (const input of doc.querySelectorAll('input[type=hidden][id$="_type"]')) {
        if (ids.has(input.id.slice(0,-5)) && input.value && !input.disabled &&
            input.closest('tr')?.getClientRects().length) hints.fields++
      }
    }
    return {...list,hints}
  }
  const selection = globalThis.__bnbuSelection
  // The DOM has one highlight. Each submitted form has its own response, even
  // after the next class has taken over that highlight.
  const posts = globalThis.__bnbuPosts ??= new Map()
  if (op === 'outcome' && posts.has(args.ticket)) {
    const {status} = posts.get(args.ticket)
    if (status !== 'waiting' && status !== 'no-receipt') posts.delete(args.ticket)
    return {status}
  }
  if (op === 'direct') {
    const form = reader('direct', args)
    if (args.course.retryOf) {
      const prior = posts.get(args.course.retryOf)
      posts.delete(args.course.retryOf)
      if (prior?.status !== 'no-receipt' || form.status !== 'form' || prior.row !== selection.row ||
          prior.body !== form.body || prior.url !== location.href || performance.now() > prior.expires) return {status:'changed'}
    }
    if (form.status === 'form') {
      const post = {status:'waiting',row:selection.row,body:form.body,url:location.href,expires:performance.now()+60000}
      posts.set(args.ticket,post)
      setTimeout(()=>posts.delete(args.ticket),60000)
      fetch(form.url, {
        method:'POST', credentials:'same-origin', redirect:'manual',
        headers:{'content-type':'application/x-www-form-urlencoded'},
        body:form.body, signal:AbortSignal.timeout(8000),
      }).then(async response => {
        if ([401,403,429].includes(response.status) || response.status >= 500 || response.type === 'opaqueredirect') {
          post.status = 'unavailable'
          return
        }
        const text = await response.text()
        post.status = response.ok && !text.trim() ? 'no-receipt' : interpret({status:response.status, text})
      }).catch(()=>{ post.status = 'no-receipt' })
      return {status:'posting'}
    }
    if (form.status !== 'fallback') return form
    op = 'submit'
  }
  if (op !== 'submit' && op !== 'outcome') return reader(op, args)
  const notices = () => {
    const nodes = selection.doc.querySelectorAll('[role="alert"],[role="status"],.alert,.message,.msg,.notice,.layui-layer-content')
    return [selection.row,...nodes].filter(el=>el.checkVisibility({visibilityProperty:true,opacityProperty:true}))
      .map(el=>el.innerText.trim()).filter(text=>text && text.length<600)
  }
  if (!selection || selection.ticket !== args.ticket) return {status:'changed'}
  if (op==='submit') {
    selection.previous = notices()
    return reader(op,args)
  }
  if (!['clicked','confirmed'].includes(selection.phase) || document.visibilityState !== 'visible') return {status:'waiting'}
  const fresh = notices().filter(text=>!selection.previous.includes(text)).map(text=>text.normalize('NFKC').toUpperCase())
  const same = fresh.filter(text=>{
    const tokens = text.match(/[A-Z0-9_-]+/g) || []
    return tokens.includes(selection.code) && tokens.includes(selection.section)
  })
  if (same.length !== 1 || /未成功|不成功|失败|退课|未满|未选|NOT |UNSUCCESSFUL|ERROR|FAIL|DROP|CANCEL/.test(same[0])) return {status:'waiting'}
  const full = /已满|满员|名额不足|人数上限|\bIS FULL\b|\bAT CAPACITY\b/.test(same[0])
  const chosen = /选课成功|已选上|已经选|\bSUCCESS(?:FUL)?\b|\bENROLLED\b|\bHAS BEEN ADDED\b/.test(same[0])
  return {status:full === chosen ? 'waiting' : full ? 'full' : 'chosen'}
}
