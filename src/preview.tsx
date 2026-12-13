// Offline presentation. Never create a host or evaluate the sample scripts.
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
const params = new URLSearchParams(location.search)
const lang = params.get('lang') === 'en' ? 'en' : 'zh'
const dark = params.has('dark')
  ? params.get('dark') === '1'
  : matchMedia('(prefers-color-scheme: dark)').matches
const unavailable = async (): Promise<never> => {
  throw Error('Offline preview')
}
document.documentElement.lang = lang
createRoot(document.getElementById('app')!).render(
  <App gateway={{ read: unavailable, send: unavailable }} lang={lang} dark={dark} preview sessions={[]} />,
)
