// @vitest-environment jsdom
// Вставка таблицы на холст: место (центр вида или точка ПКМ, по сетке), одна группа,
// выделение и один шаг истории; ошибки файла — тостом, холст не трогается.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { strToU8 } from 'fflate'
import { withSetup, makeMockCanvas } from './test-utils'

vi.mock('../utils/textMetrics', () => ({
  measureTextWidth: (text, size) => String(text || '').length * size * 0.5,
}))
vi.mock('../services/fileSystem', () => ({ pickFile: vi.fn() }))
const mockCanvas = makeMockCanvas({ setSelection: vi.fn() })
vi.mock('./useCanvas', () => ({ useCanvas: () => mockCanvas, genGroupId: () => 'grp-table' }))
const mockNotify = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn() }
vi.mock('./useNotify', () => ({ useNotify: () => mockNotify }))

import { pickFile } from '../services/fileSystem'
import { createCanvasGraph } from '../stencils/canvasPaper'
import { useUiStore } from '../stores/useUiStore'
import { useTableImport } from './useTableImport'

const fileOf = (bytes, name = 't.csv') => ({
  file: { name, arrayBuffer: async () => bytes.buffer },
})
const paper = {
  scale: () => ({ sx: 1 }),
  translate: () => ({ tx: 0, ty: 0 }),
  el: { clientWidth: 1000, clientHeight: 800 },
  options: { gridSize: 10 },
  findViewByModel: () => null,
}

function setup() {
  const scheduleSnapshot = vi.fn()
  const [api, scope] = withSetup(() => useTableImport({ scheduleSnapshot }))
  return { api, scope, scheduleSnapshot }
}

describe('useTableImport', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockCanvas.graphRef.value = createCanvasGraph()
    mockCanvas.paperRef.value = paper
    mockCanvas.setSelection.mockClear()
    for (const fn of Object.values(mockNotify)) fn.mockClear()
    pickFile.mockReset()
  })

  it('кнопка: таблица по центру вида, одной группой, выделена, один шаг истории', async () => {
    pickFile.mockResolvedValue(fileOf(strToU8('a;b\n1;2')))
    const { api, scope, scheduleSnapshot } = setup()
    await api.importTable()

    const cells = mockCanvas.graphRef.value.getElements()
    // 2×2: колонки по 60, строки по 20 → 120×40; центр вида (500, 400).
    const xs = cells.map((c) => c.get('position').x)
    const ys = cells.map((c) => c.get('position').y)
    expect(Math.min(...xs)).toBe(439.5)
    expect(Math.min(...ys)).toBe(379.5)
    expect(cells.every((c) => c.get('tms').groupId === 'grp-table')).toBe(true)
    expect(mockCanvas.setSelection).toHaveBeenCalledWith(
      cells.map((c) => ({ kind: 'cell', id: c.id }))
    )
    expect(scheduleSnapshot).toHaveBeenCalledTimes(1)
    expect(mockNotify.info).not.toHaveBeenCalled()
    scope.stop()
  })

  it('пункт меню: левый верхний угол — в точке ПКМ по сетке', async () => {
    pickFile.mockResolvedValue(fileOf(strToU8('a')))
    const { api, scope } = setup()
    await api.importTable({ x: 33, y: 47 })
    const text = mockCanvas.graphRef.value
      .getElements()
      .find((c) => c.get('tms').shape.type === 'text')
    expect(text.get('position').x).toBe(30 + 4)
    scope.stop()
  })

  it('старый .xls — ошибка тостом, холст не тронут', async () => {
    pickFile.mockResolvedValue(fileOf(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'old.xls'))
    const { api, scope, scheduleSnapshot } = setup()
    await api.importTable()
    expect(mockNotify.error).toHaveBeenCalledWith(
      'Не удалось прочитать таблицу',
      expect.stringContaining('.xlsx')
    )
    expect(mockCanvas.graphRef.value.getElements()).toHaveLength(0)
    expect(scheduleSnapshot).not.toHaveBeenCalled()
    scope.stop()
  })

  it('пустой файл — предупреждение; отмена выбора — ничего', async () => {
    const { api, scope } = setup()
    pickFile.mockResolvedValue(fileOf(strToU8(';;\n')))
    await api.importTable()
    expect(mockNotify.warn).toHaveBeenCalledWith('Таблица пуста', expect.any(String))

    pickFile.mockResolvedValue(null)
    await api.importTable()
    expect(mockNotify.error).not.toHaveBeenCalled()
    expect(mockCanvas.graphRef.value.getElements()).toHaveLength(0)
    scope.stop()
  })

  it('во время проектной операции окно выбора не открывается', async () => {
    useUiStore().projectBusy = true
    const { api, scope } = setup()
    await api.importTable()
    expect(pickFile).not.toHaveBeenCalled()
    scope.stop()
  })
})
