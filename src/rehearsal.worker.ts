import { simulate, type Job } from './simulation.ts'

self.onmessage = ({ data }: MessageEvent<Job>) => {
  const steps = simulate(data)
  const step = () => {
    const next = steps.next()
    if (next.done) return
    self.postMessage(next.value)
    if (next.value.phase !== 'done') setTimeout(step, next.value.phase === 'verifying' ? 480 : 260)
  }
  step()
}
