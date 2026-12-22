// @vitest-environment jsdom
// Карточка «Качество сигнала» в редакторе символов: метка показана итогом (своя или по
// умолчанию), без метки цветов нет, крестик возвращает цвет по умолчанию — и символ
// остаётся без своих цветов; превью зоны.
import { describe, it, expect, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../composables/test-utils'
import StencilAnimationFields from './StencilAnimationFields.vue'
import { useStencilEditor } from '../composables/useStencilEditor'
import { QUALITY_COLORS } from '../constants/quality'

describe('StencilAnimationFields: качество сигнала', () => {
  let editor
  beforeEach(() => {
    editor = useStencilEditor()
    editor.reset()
  })

  const swatch = (w, color) => w.findAll(`button[aria-label="Цвет ${color}"]`)

  // «Авто» нет: список показывает метку, которой символ помечается сейчас.
  it('метка по умолчанию видна итогом: значок, подложка у подписи-значения, без метки у своих фигур', async () => {
    const w = mountWithApp(StencilAnimationFields)
    const label = () => w.find('.p-select-label').text()
    expect(label()).toBe('Значок в углу')
    expect(swatch(w, QUALITY_COLORS.uncertain)).toHaveLength(1)
    expect(swatch(w, QUALITY_COLORS.bad)).toHaveLength(1)
    expect(w.findAll('.tms-reset-badge')).toHaveLength(0)

    editor.addShape({ type: 'text', x: 0, y: 10, text: '0', valueText: true })
    await nextTick()
    expect(label()).toBe('Подложка')
    editor.addShape({ type: 'line', x1: 0, y1: 0, x2: 10, y2: 10, quality: 'bad' })
    await nextTick()
    expect(label()).toBe('Без метки')
    expect(swatch(w, QUALITY_COLORS.bad)).toHaveLength(0)
    expect(editor.meta.qualityMark || '').toBe('')
  })

  it('выбор метки: своя хранится, совпавшая с умолчанием — нет', () => {
    editor.setQualityMark('plate')
    expect(editor.meta.qualityMark).toBe('plate')
    expect(editor.effectiveQualityMark.value).toBe('plate')
    editor.setQualityMark('badge')
    expect(editor.meta.qualityMark).toBe('')
    expect(editor.effectiveQualityMark.value).toBe('badge')
    // Тот же выбор — не шаг истории.
    const before = editor.canUndo.value
    editor.reset()
    editor.setQualityMark('badge')
    expect(editor.canUndo.value).toBe(false)
    expect(before).toBe(true)
  })

  it('свой цвет — с крестиком; крестик снимает его шагом истории', async () => {
    editor.meta.qualityColors = { bad: '#123456' }
    editor.commit()
    const w = mountWithApp(StencilAnimationFields)
    expect(swatch(w, '#123456')).toHaveLength(1)
    await w.find('.tms-reset-badge').trigger('click')
    expect(editor.meta.qualityColors).toBe(null)
    expect(swatch(w, QUALITY_COLORS.bad)).toHaveLength(1)
    // Сброс — шаг истории: отмена возвращает свой цвет.
    expect(editor.canUndo.value).toBe(true)
    editor.undo()
    expect(editor.meta.qualityColors).toEqual({ bad: '#123456' })
  })

  // Строки статусов — как строки состояний: глаз включает превью на столе, повторный
  // клик снимает; другой глаз переключает. В историю превью не идёт.
  it('глаз статуса включает и снимает превью качества', async () => {
    const w = mountWithApp(StencilAnimationFields)
    const eye = (status) => w.find(`[data-quality-preview="${status}"]`)
    const before = editor.canUndo.value
    await eye('bad').trigger('click')
    expect(editor.previewQuality.value).toBe('bad')
    expect(eye('bad').classes()).toContain('bg-primary-50')
    await eye('uncertain').trigger('click')
    expect(editor.previewQuality.value).toBe('uncertain')
    await eye('uncertain').trigger('click')
    expect(editor.previewQuality.value).toBe(null)
    expect(editor.canUndo.value).toBe(before)
  })

  // Хорошее — третья строка, обычный вид символа: превью есть, цвета метки нет.
  it('строка «Хорошее»: глаз включает обычный вид, цвета у неё нет', async () => {
    const w = mountWithApp(StencilAnimationFields)
    const rows = w
      .findAll('[data-quality-preview]')
      .map((b) => b.attributes('data-quality-preview'))
    expect(rows).toEqual(['good', 'uncertain', 'bad'])
    const goodRow = w.find('[data-quality-preview="good"]').element.parentElement
    expect(goodRow.textContent).toContain('192–255')
    expect(goodRow.querySelector('button[aria-label^="Цвет"]')).toBe(null)
    await w.find('[data-quality-preview="good"]').trigger('click')
    expect(editor.previewQuality.value).toBe('good')
  })

  it('новый черновик снимает превью качества', async () => {
    editor.previewQuality.value = 'bad'
    editor.reset()
    expect(editor.previewQuality.value).toBe(null)
  })
})

describe('StencilAnimationFields: превью зоны', () => {
  let editor
  beforeEach(() => {
    editor = useStencilEditor()
    editor.reset()
    editor.addRange()
    editor.addRange()
  })

  it('глаз строки зоны включает превью этой строки, повторный клик снимает', async () => {
    const w = mountWithApp(StencilAnimationFields)
    const eye = (idx) => w.find(`[data-zone-preview="${idx}"]`)
    await eye(1).trigger('click')
    expect(editor.previewZone.value).toBe(1)
    expect(eye(1).classes()).toContain('bg-primary-50')
    await eye(1).trigger('click')
    expect(editor.previewZone.value).toBe(null)
  })

  it('удаление строки сдвигает превью за ней и снимает превью удалённой', () => {
    editor.addRange()
    editor.previewZone.value = 2
    editor.removeRange(0)
    expect(editor.previewZone.value).toBe(1)
    editor.removeRange(1)
    expect(editor.previewZone.value).toBe(null)
  })

  // Программный символ (шина) правится без стола — превью показать негде.
  it('у программного символа глаз зон и качества нет', () => {
    editor.meta.locked = true
    const w = mountWithApp(StencilAnimationFields)
    expect(w.findAll('[data-zone-preview]')).toHaveLength(0)
    expect(w.findAll('[data-quality-preview]')).toHaveLength(0)
    expect(w.text()).toContain('Сомнительное')
  })
})
