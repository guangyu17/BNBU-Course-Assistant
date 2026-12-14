// Wall-clock correction against the school server. The opening minute is decided by a server,
// so counting down on a laptop clock that drifts a few seconds late means clicking late.
//
// Only the `Date` response header is read: same origin as the portal, no request body, no
// query, nothing about the student. The plainest request that still carries a server timestamp.

const path = '/favicon.ico'

async function sample(fetchImpl, origin) {
  const started = Date.now()
  const response = await fetchImpl(origin + path, { method: 'HEAD', cache: 'no-store' })
  const header = response?.headers?.get?.('date')
  const ended = Date.now()
  if (!header) return null
  const server = Date.parse(header)
  if (!Number.isFinite(server)) return null
  // The header has whole-second resolution, so the true instant is somewhere in [server, server+999].
  return { offset: server + 500 - (started + ended) / 2, rtt: ended - started }
}

// Median of a few samples: one slow round trip should not move the countdown.
async function measure(fetchImpl, origin, tries = 3) {
  const samples = []
  for (let i = 0; i < tries; i++) {
    try {
      const result = await sample(fetchImpl, origin)
      if (result) samples.push(result)
    } catch {}
  }
  if (!samples.length) return null
  samples.sort((a, b) => a.offset - b.offset)
  const middle = samples[Math.floor(samples.length / 2)]
  return { offset: Math.round(middle.offset), rtt: middle.rtt }
}

// Called by the main process with its own fetch: never reaches outside the school origin.
async function sync(fetchImpl) {
  return measure(fetchImpl, 'https://mis.bnbu.edu.cn')
}

function describe(result) {
  if (!result) return '校时失败，按本机时钟执行。'
  const ms = Math.abs(result.offset)
  if (ms < 1000) return '本机时钟与学校服务器一致。'
  return `本机时钟比学校服务器${result.offset > 0 ? '慢' : '快'}了 ${(ms / 1000).toFixed(1)} 秒，已按学校时间倒计时。`
}

module.exports = { measure, sync, describe }
