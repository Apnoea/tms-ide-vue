// Загрузка tag-list'а из файла. Отдельно от TagListControl, потому что кнопку
// «Загрузить tag-list» показывает ещё и пустой tag-picker.
import { useNotify, TOAST_LIFE } from './useNotify'
import { useCanvas } from './useCanvas'
import { useTagRebind } from './useTagRebind'
import { useUiStore } from '../stores/useUiStore'
import { useProjectStore } from '../stores/useProjectStore'
import * as fs from '../services/fileSystem'
import { parseTagList } from '../services/tagList'
import { nplural } from '../utils/plural'
import { idbDel, idbGet, idbSet } from '../services/idb'

/** Ключ file-handle'а в IndexedDB — по нему tag-list освежается на старте. */
export const TAG_LIST_HANDLE_KEY = 'tagListHandle'

/** Ключ источника tag-list (`{ name, at }`) — подсказка кнопки Tag-list после перезагрузки. */
export const TAG_SOURCE_KEY = 'project:tagsSource'

/** Ключ сырого текста tag-list проекта в IndexedDB (его же пишет автосейв проекта). */
export const TAGS_KEY = 'project:tags'

const pad2 = (n) => String(n).padStart(2, '0')

/**
 * Подсказка кнопки Tag-list: что загружено — файл, число тегов, когда. По одному счётчику
 * не понять, тот ли это файл.
 */
export function tagListTip(source, count) {
  if (!source || !count) return 'Заменить tag-list'
  const d = new Date(source.at)
  const when =
    `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const tags = nplural(count, 'тег', 'тега', 'тегов')
  return `Заменить tag-list · ${source.name} · ${tags} · загружен ${when}`
}

/** Запомнить, откуда взят tag-list: в стор и в IDB. Сбой записи не критичен — это подсказка. */
export async function rememberTagSource(project, name) {
  const source = { name, at: new Date().toISOString() }
  project.setTagSource(source)
  await idbSet(TAG_SOURCE_KEY, source)
}

export function useTagList() {
  const ui = useUiStore()
  const project = useProjectStore()
  const canvas = useCanvas()
  const notify = useNotify()
  const { offerRebind } = useTagRebind()

  async function readParsedTags(file) {
    const content = await file.text().catch(() => null)
    if (!content) {
      notify.error('Tag-list', 'Не удалось прочитать файл')
      return null
    }
    const parsed = parseTagList(content)
    if (parsed.length === 0) {
      notify.warn('Tag-list', 'Файл пуст или не содержит валидных тегов')
      return null
    }
    return { parsed, content }
  }

  /**
   * Диалог выбора файла + разбор + персист. Вернул `true` — теги в сторе.
   *
   * `handle` приходит только там, где есть File System Access API. Без него теги
   * работают так же, но освежать файл на старте нечем, поэтому прежний handle
   * снимается — иначе restore подтянул бы ДРУГОЙ файл.
   *
   * `suggestRebind: false` — из пикера тега: диалог замены поверх него перезагрузил бы
   * форму, и выбранный тег ушёл бы в ячейку, которой на холсте уже нет.
   */
  async function pickTagList({ suggestRebind = true } = {}) {
    try {
      const picked = await fs.pickFile({ startInHandle: ui.lastTagListPickerStartIn })
      if (!picked) return false
      const { file, handle } = picked
      const loaded = await readParsedTags(file)
      if (!loaded) return false

      project.setTags(loaded.parsed)
      await (handle ? idbSet(TAG_LIST_HANDLE_KEY, handle) : idbDel(TAG_LIST_HANDLE_KEY))
      // Сырой текст хранится с проектом: уходит в бандл и переживает reload.
      const tagsSaved = await idbSet(TAGS_KEY, loaded.content)
      await rememberTagSource(project, file.name)
      ui.setLastTagListPickerStartIn(handle)
      // taglist.csv уходит в .zip — проект разошёлся с последним экспортом.
      canvas.markDirty()
      // Запись не прошла (квота / приватный режим): теги живут только в памяти —
      // после reload вернутся прежние. Молчать нельзя.
      if (!tagsSaved) canvas.setSaveError(true)

      notify[tagsSaved ? 'success' : 'warn'](
        'Tag-list загружен',
        tagsSaved
          ? `${nplural(loaded.parsed.length, 'тег', 'тега', 'тегов')} из ${file.name}`
          : `${nplural(loaded.parsed.length, 'тег', 'тега', 'тегов')} — не сохранено локально, после перезагрузки вернутся прежние`,
        TOAST_LIFE.NORMAL
      )
      // Новый tag-list мог сменить префикс или суффикс — привязки сами не обновятся.
      if (suggestRebind) offerRebind()
      return true
    } catch (e) {
      console.error('[useTagList] Ошибка загрузки tag-list:', e)
      notify.error('Ошибка загрузки tag-list', e.message || String(e))
      return false
    }
  }

  // На старте пытаемся освежить tag-list из запомненного file-handle (IDB). Сами теги
  // уже подняты из `project:tags` (сырой текст переживает reload), так что это лишь
  // тихое обновление: 'granted' → перечитываем файл молча; иначе (browser сбросил
  // доступ) молчим тоже — теги работают. Warn о перевыборе файла даём ТОЛЬКО когда
  // тегов вообще нет (project:tags пуст), иначе тост был бы шумом на каждой загрузке.
  async function tryRestoreTagListHandle() {
    const handle = await idbGet(TAG_LIST_HANDLE_KEY)
    if (!handle) return
    try {
      const perm = await handle.queryPermission?.({ mode: 'read' })
      if (perm === 'granted') {
        const content = await fs.getFileContentFromHandle(handle)
        if (!content) return
        const parsed = parseTagList(content)
        if (parsed.length === 0) return
        project.setTags(parsed)
        const prevContent = await idbGet(TAGS_KEY)
        const prevSource = await idbGet(TAG_SOURCE_KEY)
        // Синхронизируем IDB со свежим содержимым файла — экспорт берёт taglist
        // именно из TAGS_KEY, иначе в архив уйдёт устаревшая версия.
        await idbSet(TAGS_KEY, content)
        // Время в подсказке — когда пришло ЭТО содержимое: перечитанный на старте тот же
        // файл его не сдвигает, иначе «загружен» всегда показывало бы время запуска.
        if (content !== prevContent || prevSource?.name !== handle.name) {
          await rememberTagSource(project, handle.name)
        }
      } else if (!(await idbGet(TAGS_KEY))) {
        notify.warn(
          'Tag-list требует разрешения',
          `Кликни по «Tag-list» и выбери файл заново, чтобы дать доступ к ${handle.name}`,
          TOAST_LIFE.LONG
        )
      }
    } catch (e) {
      console.warn('[useTagList] Не удалось восстановить tag-list handle:', e)
    }
  }

  return { pickTagList, tryRestoreTagListHandle }
}
