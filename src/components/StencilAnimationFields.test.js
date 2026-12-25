// @vitest-environment jsdom
// Карточка «Качество сигнала» в редакторе символов: значок у всех символов один (образец
// в строке статуса), глаза статусов — превью на столе; превью зоны.
import { describe, it, expect, beforeEach } from 'vitest'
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

  // Вид у всех символов один: выбора метки и своих цветов нет, в строке статуса —
  // образец значка (тот же знак и цвет, что на схеме).
  it('значок один у всех: образцы значка в строках, выбора метки и цветов нет', () => {
    const w = mountWithApp(StencilAnimationFields)
    const badge = (status) => w.find(`[data-quality-badge="${status}"]`)
    expect(badge('uncertain').text()).toBe('?')
    expect(badge('bad').text()).toBe('!')
    expect(badge('bad').attributes('style')).toContain('background: rgb(225, 29, 72)')
    expect(w.findAll('[data-quality-badge]')).toHaveLength(2)
    expect(w.text()).not.toContain('Метка')
    expect(w.findAll(`button[aria-label="Цвет ${QUALITY_COLORS.bad}"]`)).toHaveLength(0)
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
