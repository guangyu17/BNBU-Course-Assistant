// Serialized with the existing DOM reader. Decide on a backup only from a new,
// unambiguous message that includes BOTH identifiers of this click.
export function inSchoolPage(reader, interpret, op, args) {
  if (location.origin !== 'https://mis.bnbu.edu.cn') return {status:'inactive'}
  const selection = globalThis.__bnbuSelection
  if (op === 'direct') {
    const form = reader('direct', args)
    if (form.status === 'form') {
      selection.result = 'waiting'
      fetch(form.url, {
        method:'POST', credentials:'same-origin', redirect:'manual',
        headers:{'content-type':'application/x-www-form-urlencoded'},
        body:form.body, signal:AbortSignal.timeout(8000),
      }).then(async response => {
        selection.result = interpret({status:response.status, text:await response.text()})
      }).catch(()=>{ selection.result = 'pending' })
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
  if (op === 'outcome' && selection.phase === 'posting') return {status:selection.result}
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
