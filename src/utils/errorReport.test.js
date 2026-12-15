// Необработанная ошибка показывается тостом, а не теряется в консоли; повтор одной и той
// же ошибки тосты не множит; служебные события без объекта ошибки не показываются.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { installErrorReport, ERROR_REPEAT_MS } from './errorReport'

function setup() {
  const app = { config: {} }
  const toast = { add: vi.fn() }
  const target = new EventTarget()
  let t = 1000
  const clock = { advance: (ms) => (t += ms) }
  installErrorReport(app, { toast, target, now: () => t })
  const fire = (type, props) => target.dispatchEvent(Object.assign(new Event(type), props))
  return { app, toast, fire, clock }
}

describe('installErrorReport', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('ошибка Vue, отклонённый промис и исключение вне Vue — тостом и в консоль', () => {
    const { app, toast, fire } = setup()
    app.config.errorHandler(new Error('в обработчике клика'))
    fire('unhandledrejection', { reason: new Error('промис без catch') })
    fire('error', { error: new TypeError('в событии холста') })
    expect(toast.add).toHaveBeenCalledTimes(3)
    expect(toast.add.mock.calls[2][0]).toMatchObject({
      severity: 'error',
      summary: 'Что-то пошло не так',
      detail: expect.stringContaining('в событии холста'),
    })
    expect(console.error).toHaveBeenCalledTimes(3)
  })

  it('та же ошибка подряд — один тост; после паузы — снова', () => {
    const { app, toast, clock } = setup()
    app.config.errorHandler(new Error('mousemove'))
    app.config.errorHandler(new Error('mousemove'))
    expect(toast.add).toHaveBeenCalledTimes(1)
    clock.advance(ERROR_REPEAT_MS)
    app.config.errorHandler(new Error('mousemove'))
    expect(toast.add).toHaveBeenCalledTimes(2)
  })

  it('событие error без объекта ошибки (ResizeObserver loop) — без тоста', () => {
    const { toast, fire } = setup()
    fire('error', { message: 'ResizeObserver loop completed with undelivered notifications' })
    expect(toast.add).not.toHaveBeenCalled()
  })

  it('AbortError (отменённый выбор файла) — только в консоль', () => {
    const { toast, fire } = setup()
    fire('unhandledrejection', { reason: new DOMException('The user aborted', 'AbortError') })
    expect(toast.add).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('отклонение не ошибкой, а значением — тоже показывается', () => {
    const { toast, fire } = setup()
    fire('unhandledrejection', { reason: 'строка вместо Error' })
    expect(toast.add.mock.calls[0][0].detail).toContain('строка вместо Error')
  })
})
