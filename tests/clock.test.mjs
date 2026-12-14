import test from 'node:test'
import assert from 'node:assert/strict'
import { measure, describe } from '../desktop/clock.cjs'

// The school server's clock is 90 seconds ahead of this machine and answers in 40 ms.
test('clock: offset follows the server Date header, best sample wins', async () => {
  const real = Date.now
  let now = 1_000_000
  Date.now = () => now
  try {
    const fetchImpl = async () => {
      now += 20
      const date = new Date(now + 90_000).toUTCString()
      now += 20
      return { headers: { get: () => date } }
    }
    const result = await measure(fetchImpl, 'https://example.invalid', 2)
    assert.ok(result)
    // +500 ms: the header is truncated to whole seconds, so the true time is up to 1 s later.
    assert.ok(Math.abs(result.offset - 90_500) <= 20, 'offset ' + result.offset)
    assert.equal(result.rtt, 40)
  } finally { Date.now = real }
})

test('clock: unreachable server yields null and a plain description', async () => {
  assert.equal(await measure(async () => { throw new Error('offline') }, 'https://example.invalid', 1), null)
  assert.equal(describe(null), '校时失败，按本机时钟执行。')
  assert.equal(describe({ offset: -2500 }), '本机时钟比学校服务器快了 2.5 秒，已按学校时间倒计时。')
  assert.equal(describe({ offset: 0 }), '本机时钟与学校服务器一致。')
})
