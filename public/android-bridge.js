// Synchronous bridge initializer for the Android WebView host.
// On Electron or plain browser preview `window.__AndroidHost` is absent and this file is a no-op.
(function () {
  var host = window.__AndroidHost
  if (!host || window.desktop) return

  var nextId = 1
  var pending = new Map()
  var portalListeners = new Set()
  var autoListeners = new Set()

  window.__androidResolve = function (id, ok, payloadJson) {
    var entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    var value = null
    try { value = payloadJson ? JSON.parse(payloadJson) : null } catch (_e) { value = payloadJson }
    if (ok) entry.resolve(value)
    else entry.reject(new Error(typeof value === 'string' ? value : 'Android bridge error'))
  }

  window.__androidEvent = function (channel, payloadJson) {
    var data = null
    try { data = payloadJson ? JSON.parse(payloadJson) : null } catch (_e) { return }
    if (channel === 'portal:state') {
      portalListeners.forEach(function (fn) { try { fn(data) } catch (_e) {} })
    } else if (channel === 'autopilot:event') {
      autoListeners.forEach(function (fn) { try { fn(data) } catch (_e) {} })
    }
  }

  function invoke(method, args) {
    return new Promise(function (resolve, reject) {
      var id = nextId++
      pending.set(id, { resolve: resolve, reject: reject })
      try {
        host.invoke(id, method, JSON.stringify(args === undefined ? null : args))
      } catch (err) {
        pending.delete(id)
        reject(err)
      }
    })
  }

  function send(method, args) {
    try {
      host.send(method, JSON.stringify(args === undefined ? null : args))
    } catch (_e) {}
  }

  var versions = { electron: '', chromium: '', platform: 'android' }
  try {
    versions = JSON.parse(host.versions())
  } catch (_e) {}

  window.desktop = {
    window: function (action) { send('window', { action: action }) },
    showPortal: function (box) { send('portal:bounds', box) },
    portal: function (action) { return invoke('portal:action', { action: action }) },
    readTimetable: function (source) { return invoke('mis:timetable', { source: source }) },
    inspect: function (course) { return invoke('mis:inspect', course) },
    submit: function (ticket, autoConfirm, direct) {
      return invoke('mis:submit', { ticket: ticket, autoConfirm: !!autoConfirm, direct: !!direct })
    },
    release: function (course) { send('mis:release', course) },
    cancelSelection: function () { send('mis:cancel', null) },
    observePortal: function (callback) {
      portalListeners.add(callback)
      send('portal:sync', null)
      return function () { portalListeners.delete(callback) }
    },
    alert: function (kind) { send('alert', { kind: kind }) },
    saveFile: function (name, content) {
      return invoke('file:save', { name: name, content: content })
    },
    vault: {
      status: function () { return invoke('vault:status', null) },
      save: function (account, secret) { return invoke('vault:save', { account: account, secret: secret }) },
      clear: function () { return invoke('vault:clear', null) },
      verify: function (account, secret) { return invoke('vault:verify', { account: account, secret: secret }) },
    },
    auto: {
      arm: function (plan) { return invoke('auto:arm', plan) },
      stop: function () { return invoke('auto:stop', null) },
      state: function () { return invoke('auto:state', null) },
      reload: function () { return invoke('auto:reload', null) },
      observe: function (callback) {
        autoListeners.add(callback)
        return function () { autoListeners.delete(callback) }
      },
    },
    versions: versions,
  }
})()
