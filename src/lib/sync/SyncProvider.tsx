import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createSyncEngine, type SyncEngine, type SyncSnapshot } from './engine'

/**
 * Отдаёт состояние и движок синхронизации через useSync().
 * Без пропа engine создаёт один движок на приложение; сервер грузится
 * динамически, чтобы @supabase/supabase-js не попал в основную сборку.
 * С пропом engine использует его — так экран проверяется тестами с подделкой.
 */

interface SyncContextValue {
  snapshot: SyncSnapshot
  engine: SyncEngine | null
}

/** Снимок, пока модуль сервера ещё грузится. */
const LOADING_SNAPSHOT: SyncSnapshot = {
  status: 'loading',
  user: null,
  family: null,
  decision: null,
  pendingCount: 0,
  lastSyncedAt: null,
  error: null,
}
const LOADING_VALUE: SyncContextValue = { snapshot: LOADING_SNAPSHOT, engine: null }

const SyncContext = createContext<SyncContextValue>(LOADING_VALUE)

// Один движок на приложение: переживает перемонтирование провайдера (StrictMode).
let sharedEngine: SyncEngine | null | undefined
let sharedEnginePromise: Promise<SyncEngine | null> | undefined

function loadSharedEngine(): Promise<SyncEngine | null> {
  sharedEnginePromise ??= (async () => {
    const { getBackend } = await import('../supabase/client')
    sharedEngine = createSyncEngine(getBackend())
    return sharedEngine
  })()
  return sharedEnginePromise
}

function EngineView({ engine, children }: { engine: SyncEngine | null; children: ReactNode }) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => (engine ? engine.subscribe(onStoreChange) : () => {}),
    [engine],
  )
  const snapshot = useSyncExternalStore(subscribe, () => (engine ? engine.getSnapshot() : LOADING_SNAPSHOT))

  // Повторные start/stop безопасны — движок защищён от StrictMode.
  useEffect(() => {
    if (!engine) return
    engine.start()
    return () => engine.stop()
  }, [engine])

  const value = useMemo(() => ({ snapshot, engine }), [snapshot, engine])
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>
}

export function SyncProvider({ children, engine }: { children: ReactNode; engine?: SyncEngine }) {
  const [loadedEngine, setLoadedEngine] = useState<SyncEngine | null>(() => sharedEngine ?? null)
  const activeEngine = engine ?? loadedEngine

  useEffect(() => {
    if (engine !== undefined || sharedEngine !== undefined) return
    let cancelled = false
    void loadSharedEngine().then((created) => {
      if (!cancelled) setLoadedEngine(created)
    })
    return () => {
      cancelled = true
    }
  }, [engine])

  return (
    <EngineView engine={activeEngine}>{children}</EngineView>
  )
}

/** Состояние и движок синхронизации. Пока движок грузится — status 'loading' и engine: null. */
export function useSync(): SyncContextValue {
  return useContext(SyncContext)
}
