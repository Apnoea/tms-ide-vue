// @vitest-environment jsdom
// Рисование фигур на холсте: смена инструмента посреди ломаной не оставляет висящий
// набор вершин — от двух точек получается открытая ломаная, одна сбрасывается.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { withSetup, makeMockCanvas } from './test-utils'

const mockCanvas = makeMockCanvas({ setSelection: vi.fn(), markDirty: vi.fn() })
vi.mock('./useCanvas', () => ({ useCanvas: () => mockCanvas }))
vi.mock('../stencils/shapeElement', async (importOriginal) => ({
  ...(await importOriginal()),
  materializeShape: vi.fn((graph, paper, shape) => ({ id: 'S1', shape })),
}))

import { useCanvasDraw } from './useCanvasDraw'
import { materializeShape } from '../stencils/shapeElement'
import { useUiStore } from '../stores/useUiStore'

let scope = null
let container = null

// Клиентские координаты = локальные: масштаб и сдвиг холста здесь не проверяются.
const paper = {
  options: { gridSize: 1 },
  scale: () => ({ sx: 1 }),
  clientToLocalPoint: (x, y) => ({ x, y }),
  localToClientPoint: (p) => ({ x: p.x, y: p.y }),
}
const fire = (type, x, y) =>
  container.dispatchEvent(
    new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })
  )

function setup() {
  container = document.createElement('div')
  document.body.appendChild(container)
  mockCanvas.paperRef.value = paper
  mockCanvas.graphRef.value = {}
  const [draw, s] = withSetup(() => useCanvasDraw(ref(container), { scheduleSnapshot: vi.fn() }))
  scope = s
  return draw
}

describe('useCanvasDraw: смена инструмента посреди ломаной', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })
  afterEach(() => {
    scope?.stop()
    container?.remove()
  })

  it('от двух точек — открытая ломаная, выбранный инструмент остаётся', () => {
    const draw = setup()
    const ui = useUiStore()
    ui.setCanvasTool('polyline')
    fire('pointerdown', 0, 0)
    fire('pointerdown', 10, 0)
    fire('pointermove', 20, 20)
    expect(draw.drawPreview.value?.type).toBe('polyline')

    ui.setCanvasTool('rect')
    expect(materializeShape).toHaveBeenCalledOnce()
    expect(materializeShape.mock.calls[0][2]).toMatchObject({
      type: 'polyline',
      points: [
        [0, 0],
        [10, 0],
      ],
      closed: false,
    })
    expect(ui.canvasTool).toBe('rect')
    // Резинка больше не тянется за курсором: движение мыши — забота нового инструмента.
    fire('pointermove', 30, 30)
    expect(draw.drawPreview.value).toBeNull()
  })

  it('одна точка — набор сбрасывается без фигуры', () => {
    const draw = setup()
    const ui = useUiStore()
    ui.setCanvasTool('polyline')
    fire('pointerdown', 0, 0)
    ui.setCanvasTool('select')
    expect(materializeShape).not.toHaveBeenCalled()
    fire('pointermove', 30, 30)
    expect(draw.drawPreview.value).toBeNull()
  })
})
