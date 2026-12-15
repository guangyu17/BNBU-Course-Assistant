import type { Course } from './model.ts'

export type Site = 'mis' | 'mine' | 'notice' | 'timetable'
export type TimetableCourse = Pick<Course, 'code' | 'title' | 'section' | 'teacher' | 'slots'>
export type TimetableReply = { status: 'ok'; term: string; courses: TimetableCourse[] } |
  { status: 'login' | 'unrecognized' | 'network' | 'busy' }
export type PortalState = { site: Site; host: string; loading: boolean; back: boolean; forward: boolean; error: string; loginPage?: boolean; electivePage?: boolean }
export type Info = Pick<Course, 'code' | 'section' | 'title' | 'misId'>
export type Ready = { status: 'ready'; info: Info; native: boolean; ticket: string; canPost: boolean }
export type Issue = 'held' | 'busy' | 'inactive' | 'changed' | 'invalid' | 'ambiguous' | 'missing' | 'blocked' | 'category'
type Inspection = Ready | { status: 'list'; rows: Info[]; hints: {forms: number; fields: number} } | { status: Issue }

export type VaultStatus = { available: boolean; account: string; locked: boolean }
// How a run repeats a class once the school page says it is full.
//   rounds — how many times the class is attempted in total (1 = a single attempt)
//   lanes  — how many copies of the same form go out at once from round two on
//   mode   — 'replay' posts the form the page itself sent; 'reload' clicks again after a reload
export type MarkMap = Record<string, 'done' | 'full' | 'pending'>
export type Race = { enabled: boolean; rounds: number; lanes: number; mode: 'replay' | 'reload' }
export type AutoPlan = { at: number; autoConfirm: boolean; login: boolean; space: unknown; marks?: MarkMap; race: Race; retries: number; pages: number }
export type SavedPlan = { at: number; autoConfirm: boolean; login: boolean; race: Race; retries: number; pages: number; marks?: MarkMap }
export type AutoEvent =
  | { kind: 'log'; line: string }
  | { kind: 'saved' }
  | { kind: 'marks'; marks: MarkMap }
  | { kind: 'state'; phase: 'idle' | 'armed' | 'running'; preparing?: boolean; at?: number; reason?: string }

declare global {
  interface Window {
    desktop?: {
      window(action: 'minimize' | 'maximize' | 'close'): void
      showPortal(box: { x: number; y: number; width: number; height: number } | null): void
      portal(action: Site | 'back' | 'forward' | 'home' | 'reload' | 'clear'): Promise<void>
      observePortal(callback: (state: PortalState) => void): () => void
      readTimetable(source?: 'visible'|'catalog'): Promise<TimetableReply>
      inspect(course: Info | null): Promise<Inspection>
      submit(ticket: string, confirm: boolean, direct?: boolean): Promise<Issue | 'confirmed' | 'clicked' | 'pending' | 'manual' | 'full' | 'chosen'>
      release(course: Info): void
      cancelSelection(): void
      alert(kind: 'before' | 'open' | 'finished'): void
      saveFile?(name: string, content: string): Promise<{ ok: boolean }>
      vault: {
        status(): Promise<VaultStatus | null>
        save(account: string, secret: string): Promise<{ ok: boolean; account?: string; error?: string }>
        clear(): Promise<{ ok: boolean }>
        verify(account: string, secret: string): Promise<{ ok: boolean; note?: string; error?: string }>
      }
      auto: {
        arm(plan: AutoPlan): Promise<{ ok: boolean; error?: string }>
        stop(): Promise<{ ok: boolean; error?: string }>
        state(): Promise<{ running: boolean; armed?: boolean; preparing?: boolean; plan: SavedPlan | null } | null>
        reload(): Promise<boolean>
        observe(callback: (event: AutoEvent) => void): () => void
      }
      versions: { electron: string; chromium: string; platform: string }
    }
  }
}
