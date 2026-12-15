import { useCallback, useSyncExternalStore } from 'react'
import { useAuth } from '../../app/AuthContext'

/**
 * Cart = a list of the customer's own open quotes (one per model configuration). It lives in
 * localStorage per account: the quotes themselves are on the server, so the cart only remembers
 * which ones the customer wants to check out together as one order.
 */
export interface CartEntry {
  quoteId: string
  modelId: string
  addedAt: string
}

/** Mirrors Quote.MaxCombinedQuotes on the server. */
export const MAX_CART_ITEMS = 10

const listeners = new Set<() => void>()
const cache = new Map<string, { raw: string | null; entries: CartEntry[] }>()
const EMPTY: CartEntry[] = []

const storageKey = (userId: string) => `printgrid:cart:${userId}`

function read(userId: string): CartEntry[] {
  let raw: string | null = null
  try { raw = localStorage.getItem(storageKey(userId)) } catch { /* storage is optional */ }
  const cached = cache.get(userId)
  if (cached && cached.raw === raw) return cached.entries
  let entries: CartEntry[] = EMPTY
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed))
      entries = parsed.filter((e): e is CartEntry => !!e && typeof e.quoteId === 'string' && typeof e.modelId === 'string')
  } catch { /* corrupt value: start empty */ }
  cache.set(userId, { raw, entries })
  return entries
}

function write(userId: string, entries: CartEntry[]) {
  try { localStorage.setItem(storageKey(userId), JSON.stringify(entries)) } catch { /* storage is optional */ }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Keep several open tabs in step.
  const onStorage = (event: StorageEvent) => { if (event.key?.startsWith('printgrid:cart:')) listener() }
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage) }
}

export type AddToCartResult = 'added' | 'already' | 'full'

export function useCart() {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const entries = useSyncExternalStore(subscribe, () => (userId ? read(userId) : EMPTY), () => EMPTY)

  const add = useCallback((quoteId: string, modelId: string): AddToCartResult => {
    if (!userId) return 'full'
    const current = read(userId)
    if (current.some(entry => entry.quoteId === quoteId)) return 'already'
    if (current.length >= MAX_CART_ITEMS) return 'full'
    write(userId, [...current, { quoteId, modelId, addedAt: new Date().toISOString() }])
    return 'added'
  }, [userId])

  const remove = useCallback((...quoteIds: string[]) => {
    if (!userId) return
    write(userId, read(userId).filter(entry => !quoteIds.includes(entry.quoteId)))
  }, [userId])


  const clear = useCallback(() => { if (userId) write(userId, []) }, [userId])

  const has = useCallback((quoteId: string | null | undefined) => !!quoteId && entries.some(entry => entry.quoteId === quoteId), [entries])

  return { entries, count: entries.length, add, remove, clear, has }
}
