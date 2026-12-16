// Постоянное хранилище: без него браузер вправе стереть IndexedDB с проектом при
// нехватке места. Запрос не должен падать там, где API нет или он отказал.
import { describe, it, expect, vi } from 'vitest'
import { requestPersistentStorage, isStoragePersistent } from './idb'

describe('requestPersistentStorage', () => {
  it('API нет — null, без исключения', async () => {
    expect(await requestPersistentStorage({})).toBeNull()
    expect(await requestPersistentStorage(undefined)).toBeNull()
  })

  it('уже постоянное — повторно не просим', async () => {
    const storage = { persisted: vi.fn(async () => true), persist: vi.fn(async () => true) }
    expect(await requestPersistentStorage(storage)).toBe(true)
    expect(storage.persist).not.toHaveBeenCalled()
  })

  it('не постоянное — просим и отдаём ответ браузера', async () => {
    const storage = { persisted: vi.fn(async () => false), persist: vi.fn(async () => false) }
    expect(await requestPersistentStorage(storage)).toBe(false)
    expect(storage.persist).toHaveBeenCalledOnce()
  })

  it('сбой запроса — false', async () => {
    const storage = {
      persisted: async () => false,
      persist: async () => Promise.reject(new Error('x')),
    }
    expect(await requestPersistentStorage(storage)).toBe(false)
  })
})

describe('isStoragePersistent', () => {
  it('отдаёт состояние без запроса; API нет — null', async () => {
    const storage = { persisted: async () => true, persist: vi.fn() }
    expect(await isStoragePersistent(storage)).toBe(true)
    expect(storage.persist).not.toHaveBeenCalled()
    expect(await isStoragePersistent({})).toBeNull()
  })
})
