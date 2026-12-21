// @vitest-environment jsdom
// Карточка «Качество сигнала» в редакторе символов: метка «Авто» видна (пустую строку
// Select показал бы пустым полем), без метки цветов нет, крестик возвращает цвет по
// умолчанию — и символ остаётся без своих цветов.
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

  it('по умолчанию — «Авто» и цвета по умолчанию; «Без метки» прячет цвета', async () => {
    const w = mountWithApp(StencilAnimationFields)
    expect(w.find('.p-select-label').text()).toBe('Авто')
    expect(swatch(w, QUALITY_COLORS.uncertain)).toHaveLength(1)
    expect(swatch(w, QUALITY_COLORS.bad)).toHaveLength(1)
    expect(w.findAll('.tms-reset-badge')).toHaveLength(0)

    editor.meta.qualityMark = 'none'
    await nextTick()
    expect(w.find('.p-select-label').text()).toBe('Без метки')
    expect(swatch(w, QUALITY_COLORS.bad)).toHaveLength(0)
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
})
