import type { ReactNode } from 'react'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { GlobalWidgets } from '@/1-app/GlobalWidgets'
import { Providers } from '@/1-app/Providers'
import { selectReplicaScope } from '@/1-app/replicaScope'
import { useAppSelector } from '@/store'
import { OverlayHost } from '@/6-shared/overlays'
import { i18n } from '@/6-shared/localization'
import { AppThemeProvider } from '@/6-shared/ui/theme'
import { TooltipProvider } from '@/6-shared/ui/kit/Tooltip'
import { makeStoryStore, type StoryScenario } from 'stories/fixtures/storyStore'

type ThemeMode = 'light' | 'dark'
type Locale = 'en' | 'ru'

export type AppStoryParameters = {
  app?: {
    scenario?: StoryScenario
    route?: string
    /** Serializable router state for a genuinely fresh restored overlay host. */
    state?: unknown
    globalWidgets?: boolean
  }
  /** Alt+ArrowLeft and Alt+ArrowRight drive the story's router history. */
  historyShortcuts?: boolean
}

type StoryContextLike = {
  id: string
  globals: {
    theme?: ThemeMode
    locale?: Locale
  }
  parameters: AppStoryParameters
}

export function StoryProviders(props: {
  children: ReactNode
  context: StoryContextLike
}) {
  const { context } = props
  const app = context.parameters.app
  const scenario = app?.scenario || 'demo'
  const store = useMemo(() => makeStoryStore(scenario), [scenario])

  return (
    <Providers store={store} theme={{ defaultMode: getTheme(context) }}>
      <StoryRouter context={context} scoped>
        {props.children}
        {app?.globalWidgets && <GlobalWidgets />}
      </StoryRouter>
    </Providers>
  )
}

/** Library stories exercise reusable components without Redux. App Scenarios install the real store. */
export function LibraryStoryProviders(props: {
  children: ReactNode
  context: StoryContextLike
}) {
  return (
    <AppThemeProvider defaultMode={getTheme(props.context)}>
      <TooltipProvider>
        <StoryRouter context={props.context}>{props.children}</StoryRouter>
      </TooltipProvider>
    </AppThemeProvider>
  )
}

function StoryRouter(props: {
  children: ReactNode
  context: StoryContextLike
  /** App scenarios scope screens to the replica, as the app does. */
  scoped?: boolean
}) {
  const locale = props.context.globals.locale || 'en'
  const route = props.context.parameters.app?.route || '/'

  // Locale bundles load synchronously, so switch before paint without remounting the router.
  useLayoutEffect(() => {
    void i18n.changeLanguage(locale)
  }, [locale])

  return (
    <MemoryRouter
      initialEntries={[
        { pathname: route, state: props.context.parameters.app?.state },
      ]}
    >
      {props.context.parameters.historyShortcuts && <HistoryShortcuts />}
      {props.scoped ? (
        <ReplicaOverlayHost>{props.children}</ReplicaOverlayHost>
      ) : (
        <OverlayHost>{props.children}</OverlayHost>
      )}
    </MemoryRouter>
  )
}

function ReplicaOverlayHost(props: { children: ReactNode }) {
  const scope = useAppSelector(selectReplicaScope)
  return <OverlayHost scope={scope}>{props.children}</OverlayHost>
}

/** MemoryRouter needs keyboard substitutes for Back and Forward; capture them before portal handlers.
 * Opt in because Alt+Arrow also moves the caret on macOS. */
function HistoryShortcuts() {
  const navigate = useNavigate()
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!event.altKey) return
      const delta =
        event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      if (!delta) return
      event.preventDefault()
      navigate(delta)
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [navigate])
  return null
}

function getTheme(context: StoryContextLike): ThemeMode {
  return context.globals.theme || 'light'
}
