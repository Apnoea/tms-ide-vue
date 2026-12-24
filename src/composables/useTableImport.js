import { pickFile } from '../services/fileSystem'
import { readTableFile, TableFileError, TABLE_EXTENSIONS } from '../services/tableImport'
import { layoutTable, materializeTable } from '../services/tableLayout'
import { CANVAS_GRID, snapToGrid } from '../utils/grid'
import { useUiStore } from '../stores/useUiStore'
import { useCanvas, genGroupId } from './useCanvas'
import { useNotify } from './useNotify'

/**
 * Вставка таблицы из Excel (.xlsx) или CSV на активную форму: подписи и рамки одной
 * группой, один шаг истории. Место — точка ПКМ (левый верхний угол) либо центр
 * видимой области.
 */
export function useTableImport({ scheduleSnapshot }) {
  const canvas = useCanvas()
  const ui = useUiStore()
  const notify = useNotify()

  /** Центр видимой области в координатах холста. */
  function viewCenter(paper) {
    const s = paper.scale().sx
    const { tx, ty } = paper.translate()
    return { x: (paper.el.clientWidth / 2 - tx) / s, y: (paper.el.clientHeight / 2 - ty) / s }
  }

  /** @param {{x:number, y:number}|null} [at] — левый верхний угол таблицы на холсте */
  async function importTable(at = null) {
    if (ui.projectBusy) return
    const picked = await pickFile({
      extensions: TABLE_EXTENSIONS,
      mime: 'text/csv',
      description: 'Таблица Excel или CSV',
    })
    if (!picked) return
    let read
    try {
      read = await readTableFile(picked.file)
    } catch (e) {
      if (!(e instanceof TableFileError)) console.error('[tableImport]', e)
      notify.error(
        'Не удалось прочитать таблицу',
        e instanceof TableFileError ? e.message : 'Файл повреждён или это не таблица Excel/CSV'
      )
      return
    }
    if (!read.table) {
      notify.warn('Таблица пуста', 'В файле нет ячеек с текстом')
      return
    }
    const graph = canvas.graphRef.value
    const paper = canvas.paperRef.value
    if (!graph || !paper || ui.projectBusy) return

    const { shapes, width, height } = layoutTable(read.table)
    const g = paper.options.gridSize || CANVAS_GRID
    const center = at ? null : viewCenter(paper)
    const corner = at ?? { x: center.x - width / 2, y: center.y - height / 2 }
    const origin = { x: snapToGrid(corner.x, g), y: snapToGrid(corner.y, g) }
    const ids = materializeTable(
      graph,
      paper,
      shapes,
      origin,
      shapes.length > 1 ? genGroupId() : null
    )
    if (!ids.length) return
    canvas.setSelection(ids.map((id) => ({ kind: 'cell', id })))
    scheduleSnapshot()
    // Таблица видна сама; тост — только о том, чего не видно: взят один лист из нескольких.
    if (read.otherSheets.length) {
      notify.info(
        `Вставлен лист «${read.sheet}»`,
        `Другие листы с данными не вставлены: ${read.otherSheets.map((n) => `«${n}»`).join(', ')}`
      )
    }
  }

  return { importTable }
}
