/**
 * Необработанные ошибки → тост. Исключение в обработчике (клик, клавиша, событие
 * холста) иначе уходит только в консоль: в десктопе её никто не видит, и действие молча
 * не срабатывает. Подробности остаются в консоли (F12).
 *
 * Ловятся три пути: ошибки Vue (рендер, обработчики, watch), отклонённые промисы без
 * catch и исключения вне Vue — слушатели document, события JointJS. Событие `error` без
 * объекта ошибки — служебное (ResizeObserver loop, загрузка ресурса), его пропускаем.
 * `AbortError` — отменённый пользователем выбор файла или прерванный запрос: это не
 * сбой, тоста нет.
 */

/** Одна и та же ошибка не показывается чаще: обработчик на mousemove засыпал бы экран. */
export const ERROR_REPEAT_MS = 5000

/**
 * @param {import('vue').App} app
 * @param {object} deps
 * @param {{ add: Function }} deps.toast — сервис тостов PrimeVue
 * @param {EventTarget} [deps.target] — откуда слушать `error` и `unhandledrejection`
 * @param {() => number} [deps.now]
 */
export function installErrorReport(app, { toast, target = window, now = () => Date.now() }) {
  const shownAt = new Map()

  function report(err) {
    console.error(err)
    if (err?.name === 'AbortError') return
    const text = String(err?.message ?? err ?? '').trim() || 'без описания'
    const t = now()
    if (t - (shownAt.get(text) ?? -Infinity) < ERROR_REPEAT_MS) return
    shownAt.set(text, t)
    toast.add({
      severity: 'error',
      summary: 'Что-то пошло не так',
      detail:
        `Действие могло не выполниться. Если повторяется — сохрани проект в .zip и ` +
        `перезагрузи IDE. Текст ошибки: ${text}`,
    })
  }

  app.config.errorHandler = (err) => report(err)
  target.addEventListener('unhandledrejection', (e) => report(e.reason))
  target.addEventListener('error', (e) => {
    if (e.error) report(e.error)
  })
}
