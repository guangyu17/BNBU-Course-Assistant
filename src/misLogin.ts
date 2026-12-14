import type { PortalState } from './desktop.d.ts'

// A posted form is not an authenticated session. Wait for its navigation before
// reading the protected timetable. One request can submit the login form once.
export function loginToMis(account: string, expired: boolean, signal: AbortSignal) {
  const bridge = window.desktop!
  return new Promise<'submitted'|'already-open'>((resolve,reject)=>{
    let step: 'opening'|'home'|'sending'|'navigating' = 'opening'
    const timeout = window.setTimeout(()=>finish('登录超时，请在学校 MIS 核对登录结果。'),20000)
    const cancel = ()=>finish('已取消登录。')
    const off = bridge.observePortal(onPage)
    signal.addEventListener('abort',cancel,{once:true})
    function finish(error?: string, result: 'submitted'|'already-open' = 'submitted') {
      off()
      window.clearTimeout(timeout)
      signal.removeEventListener('abort',cancel)
      if (error) reject(new Error(error))
      else resolve(result)
    }
    function onPage(page: PortalState) {
      if (page.site !== 'mis') return
      if (page.error) { finish(page.error); return }
      if (page.loading) {
        if (step === 'sending') step = 'navigating'
        return
      }
      if (step === 'navigating') {
        finish(page.loginPage ? 'MIS 仍在登录页，请核对账号密码或完成网页验证。' : undefined)
        return
      }
      if (step === 'sending') return
      if (!page.loginPage) {
        if (!expired) finish(undefined,'already-open')
        else if (step === 'opening') {
          step = 'home'
          void bridge.portal('home')
        }
        return
      }
      step = 'sending'
      void bridge.vault.verify(account,'').then(result=>{
        if (!result.ok) finish(result.error || '无法登录，请在学校网页手动处理。')
      }).catch(()=>finish('登录中断，请在学校 MIS 核对。'))
    }
    void bridge.portal('mis').catch(()=>finish('无法打开学校 MIS 登录页。'))
  })
}
