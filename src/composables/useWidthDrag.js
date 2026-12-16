import { onBeforeUnmount, ref } from 'vue'
import { useEventListener } from '@vueuse/core'

/**
 * Жест «тянуть ширину» — разделители колонок и край окна выбора тегов.
 *
 * Ширина считается от НАЧАЛА жеста, иначе сдвиги накапливались бы. Слушатели на
 * `document`, а не на ручке: курсор уходит с узкой полоски на первом же рывке. Пока
 * тянем, на body погашено выделение текста и держится курсор ресайза. Жест завершают
 * pointerup, уход фокуса из окна (Alt+Tab pointerup не даёт) и размонтирование —
 * ручку могли убрать посреди жеста, и стили body залипли бы на всём приложении.
 *
 * @param {object} opts
 * @param {() => number} opts.getWidth — ширина на старте жеста
 * @param {(width: number) => void} opts.onWidth — новая ширина (кламп — у получателя)
 * @param {string} opts.cursor — курсор body на время жеста
 * @returns {{ dragging: import('vue').Ref<boolean>, start: (event: PointerEvent, factor?: number) => void }}
 *   `factor` — во сколько раз ширина быстрее курсора: −1 у правой колонки (край идёт
 *   навстречу), 2 у окна по центру (растёт в обе стороны)
 */
export function useWidthDrag({ getWidth, onWidth, cursor }) {
  const dragging = ref(false)
  let startX = 0
  let startWidth = 0
  let factor = 1

  function start(event, k = 1) {
    // Только основная кнопка: средняя панит холст, правая открывает контекстное меню.
    if (event.button !== 0) return
    event.preventDefault()
    dragging.value = true
    startX = event.clientX
    startWidth = getWidth()
    factor = k
    document.body.style.userSelect = 'none'
    document.body.style.cursor = cursor
  }

  useEventListener(document, 'pointermove', (event) => {
    if (dragging.value) onWidth(startWidth + factor * (event.clientX - startX))
  })

  function stop() {
    if (!dragging.value) return
    dragging.value = false
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }

  useEventListener(document, 'pointerup', stop)
  useEventListener(window, 'blur', stop)
  onBeforeUnmount(stop)

  return { dragging, start }
}
