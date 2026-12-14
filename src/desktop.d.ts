import type { Course } from './model.ts'

export type Site = 'mis' | 'notice' | 'timetable'
export type PortalState = { site: Site; host: string; loading: boolean; back: boolean; forward: boolean; error: string }
export type Info = Pick<Course, 'code' | 'section' | 'title' | 'misId'>
export type Ready = { status: 'ready'; info: Info; native: boolean; ticket: string }
export type Issue = 'held' | 'busy' | 'inactive' | 'changed' | 'invalid' | 'ambiguous' | 'missing' | 'blocked' | 'category'
type Inspection = Ready | { status: 'list'; rows: Info[] } | { status: Issue }

export type VaultStatus = { available: boolean; account: string; locked: boolean }
export type AutoPlan = { at: number; autoConfirm: boolean; space: unknown }
export type AutoEvent =
  | { kind: 'log'; line: string }
  | { kind: 'saved' }
  | { kind: 'state'; phase: 'idle' | 'armed' | 'running'; at?: number; reason?: string }

declare global {
  interface Window {
    desktop?: {
      window(action: 'minimize' | 'maximize' | 'close'): void
      showPortal(box: { x: number; y: number; width: number; height: number } | null): void
      portal(action: Site | 'back' | 'forward' | 'home' | 'reload' | 'clear'): Promise<void>
      observePortal(callback: (state: PortalState) => void): () => void
      inspect(course: Info | null): Promise<Inspection>
      submit(ticket: string, confirm: boolean): Promise<Issue | 'confirmed' | 'clicked' | 'pending' | 'manual'>
      release(course: Info): void
      cancelSelection(): void
      alert(kind: 'before' | 'open' | 'finished'): void
      vault: {
        status(): Promise<VaultStatus | null>
        save(account: string, secret: string): Promise<{ ok: boolean; account?: string; error?: string }>
        clear(): Promise<{ ok: boolean }>
        verify(account: string, secret: string): Promise<{ ok: boolean; note?: string; error?: string }>
      }
      auto: {
        arm(plan: AutoPlan): Promise<{ ok: boolean; error?: string }>
        stop(): Promise<{ ok: boolean }>
        state(): Promise<{ running: boolean; plan: { at: number; autoConfirm: boolean } | null } | null>
        reload(): Promise<boolean>
        observe(callback: (event: AutoEvent) => void): () => void
      }
      versions: { electron: string; chromium: string; platform: string }
    }
  }
}
