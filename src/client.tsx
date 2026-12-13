import { useSyncExternalStore } from 'react'
import { App } from './ui/App'
import { channel, type Gateway } from './model'
declare const __DW_STYLE_TEXT__: string

type Source<T> = { subscribe: (listener: () => void) => () => void; getSnapshot: () => T }
type SessionRow = { displayTitle: string; origin?: string; retainedBy: { mainView?: number } }
interface Client {
  locale: Source<{ active: string }>
  sessions: { list: Source<{ ids: string[]; byId: Record<string, SessionRow> }> }
  slots: { inject(key: string, fn: () => unknown): void; register(row: object, view: unknown): unknown }
  connection: {
    rpc: {
      call(
        channel: string,
        method: string,
        data: unknown,
        signal: AbortSignal,
      ): Promise<{ ok: true; value: unknown } | { ok: false; error: { message: string } }>
    }
  }
  uiWorkspace: { startSession(id: undefined, options: { prompt: string; whenDraftExists: 'append' }): void }
  effect(init: () => () => void): void
}
export const inject = ['locale', 'slots', 'sessions', 'theme', 'connection', 'uiWorkspace']
export function apply(ctx: Client) {
  const controller = new AbortController()
  ctx.effect(() => () => controller.abort())
  async function call<T>(method: string, data: unknown): Promise<T> {
    const result = await ctx.connection.rpc.call(channel, method, data, controller.signal)
    if (!result.ok) throw Error(result.error.message)
    return result.value as T
  }
  const gateway: Gateway = { read: () => call('read', null), send: (action) => call('send', action) }
  const id = 'durable-workflow'
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id,
        order: 16,
        label: () => (ctx.locale.getSnapshot().active.startsWith('zh') ? '工作流' : 'Workflows'),
      },
      ({ size }: { size: number }) => (
        <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <path
            d="M10 10v9a7 7 0 0 0 7 7h7M10 18h8a6 6 0 0 0 6-6v-2"
            stroke="currentColor"
            strokeWidth="3.6"
          />
          <rect x="5" y="5" width="10" height="10" rx="3.2" fill="currentColor" />
          <circle cx="24" cy="10" r="5" fill="currentColor" />
          <rect x="20" y="21" width="10" height="10" rx="3.2" fill="currentColor" />
        </svg>
      ),
    ),
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: id },
      function Panel({
        useTheme,
      }: {
        useTheme: (select: (s: { active: { colorScheme: string } }) => boolean) => boolean
      }) {
        const dark = useTheme((s) => s.active.colorScheme === 'dark')
        const locale = useSyncExternalStore(
          (cb) => ctx.locale.subscribe(cb),
          () => ctx.locale.getSnapshot(),
        )
        const list = useSyncExternalStore(
          (cb) => ctx.sessions.list.subscribe(cb),
          () => ctx.sessions.list.getSnapshot(),
        )
        const sessions = list.ids
          .filter((key) => list.byId[key]?.origin !== 'subagent')
          .sort((a, b) => (list.byId[b].retainedBy.mainView ?? 0) - (list.byId[a].retainedBy.mainView ?? 0))
          .map((id) => ({ id, name: list.byId[id].displayTitle || id }))
        return (
          <>
            <style>{__DW_STYLE_TEXT__}</style>
            <App
              dark={dark}
              lang={locale.active.startsWith('zh') ? 'zh' : 'en'}
              sessions={sessions}
              gateway={gateway}
              compose={(prompt) =>
                ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
              }
            />
          </>
        )
      },
    ),
  )
}
