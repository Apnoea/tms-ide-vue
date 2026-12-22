import { describe, it, expect } from 'vitest'
import {
  QUALITY_COLORS,
  buildQualityCssRules,
  hasQualityShapes,
  normalizeQualityColors,
  qualityColorsOf,
  qualityMarkOf,
  qualityMarksSvg,
  qualityMultiBindings,
  qualityTagsOf,
  shapeQualityShows,
  stencilQualityTags,
  worseQuality,
} from './quality'

it('worseQuality: плохое важнее сомнительного, пусто не меняет', () => {
  expect(worseQuality(null, 'uncertain')).toBe('uncertain')
  expect(worseQuality('uncertain', 'bad')).toBe('bad')
  expect(worseQuality('bad', 'uncertain')).toBe('bad')
  expect(worseQuality('bad', null)).toBe('bad')
})

describe('вид символа', () => {
  it('метка: своя у символа, по умолчанию подложка у символа со значением', () => {
    expect(qualityMarkOf({ slots: [{ key: 'value_text', type: 'Text' }] })).toBe('plate')
    expect(qualityMarkOf({ slots: [{ key: 'onoff', type: 'Boolean' }] })).toBe('badge')
    expect(qualityMarkOf({ qualityMark: 'none', slots: [] })).toBe('none')
    expect(qualityMarkOf({ qualityMark: 'junk', slots: [] })).toBe('badge')
  })

  it('цвета: свои поверх умолчаний, невалидные отбрасываются', () => {
    expect(qualityColorsOf({ qualityColors: { bad: '#123', uncertain: 'x' } })).toEqual({
      uncertain: QUALITY_COLORS.uncertain,
      bad: '#112233',
    })
    expect(qualityColorsOf(null)).toEqual(QUALITY_COLORS)
    expect(normalizeQualityColors({ bad: 'x' })).toBe(null)
  })

  it('свои фигуры качества: по разметке или флагу черновика; заменяют метку по умолчанию', () => {
    const svgText = '<svg><g class="tms-q-show tms-q-show-any"><rect/></g></svg>'
    expect(hasQualityShapes({ svgText })).toBe(true)
    expect(hasQualityShapes({ svgText, qualityShapes: false })).toBe(false)
    expect(hasQualityShapes({ svgText: '<svg><g class="tms-q-showcase"/></svg>' })).toBe(false)
    expect(qualityMarkOf({ svgText, slots: [] })).toBe('none')
    // Своя метка автора главнее: фигуры и значок вместе — его выбор.
    expect(qualityMarkOf({ svgText, qualityMark: 'badge' })).toBe('badge')
    expect(stencilQualityTags({ slots: { onoff: 'A' } }, { svgText })).toEqual(['A'])
  })

  it('фигура качества видна при своём статусе, `any` — при любом недостоверном', () => {
    expect(shapeQualityShows(undefined, null)).toBe(true)
    expect(shapeQualityShows('bad', null)).toBe(false)
    expect(shapeQualityShows('bad', 'uncertain')).toBe(false)
    expect(shapeQualityShows('bad', 'bad')).toBe(true)
    expect(shapeQualityShows('any', 'uncertain')).toBe(true)
    // Хорошее — обычный вид: фигуры качества скрыты, и «при любом» тоже.
    expect(shapeQualityShows('any', 'good')).toBe(false)
    expect(shapeQualityShows(undefined, 'good')).toBe(true)
  })
})

describe('теги элемента', () => {
  it('свои: слоты и тег зон без повторов; зависимости не в счёт', () => {
    expect(qualityTagsOf({ slots: { onoff: 'A', range: 'B', value_text: '' } }, 'B')).toEqual([
      'A',
      'B',
    ])
    expect(qualityTagsOf({ boolSource: { groups: [['DEP']] } }, null)).toEqual([])
    expect(qualityTagsOf(null, 'WIRE.U')).toEqual(['WIRE.U'])
  })

  it('символ: статичный и «без метки и без всех положений» — тегов нет', () => {
    const tms = { slots: { onoff: 'A' } }
    expect(stencilQualityTags(tms, { slots: [] })).toEqual(['A'])
    expect(stencilQualityTags(tms, { static: true })).toEqual([])
    expect(stencilQualityTags(tms, { qualityMark: 'none' })).toEqual([])
    expect(stencilQualityTags(tms, { qualityMark: 'none', quality: true })).toEqual(['A'])
    expect(stencilQualityTags(tms, null)).toEqual([])
  })

  it('multi: по привязке на статус, условие по качеству тега', () => {
    const [unc, bad] = qualityMultiBindings('T')
    expect(unc.multiCondition.apply.addClass).toBe('animation-q-uncertain')
    expect(bad.multiCondition.conditions).toEqual([
      {
        id: 'c',
        tag: 'T',
        source: 'quality',
        when: { type: 'range', cases: [{ min: 0, max: 63 }] },
      },
    ])
  })
})

describe('разметка и CSS', () => {
  it('метки: без размера или «без метки» — пусто; подложка помечена для наложения', () => {
    const colors = QUALITY_COLORS
    expect(qualityMarksSvg({ width: 0, height: 20, kind: 'badge', colors })).toBe('')
    expect(qualityMarksSvg({ width: 20, height: 20, kind: 'none', colors })).toBe('')
    const plate = qualityMarksSvg({ width: 20, height: 20, kind: 'plate', colors })
    expect(plate.match(/tms-q-plate/g)).toHaveLength(2)
    expect(plate).toContain(`fill="${QUALITY_COLORS.bad}"`)
  })

  it('CSS: «все положения» по символам, пунктир у плохого, своя линия провода', () => {
    const rules = buildQualityCssRules({
      positionStencils: ['cell_qk'],
      scope: '.sim ',
      wireLine: (cls) => [`.${cls} .line`],
    })
    expect(rules).toContain(
      '.sim [data-tms-stencil="cell_qk"].animation-q-bad .animation-hidden { display: initial !important; }'
    )
    expect(rules).toContain('.sim .animation-q-bad .line { stroke-dasharray: 6 4; }')
    expect(rules.join('\n')).not.toContain('animation-q-uncertain .line')
    expect(rules).toContain('.sim .animation-q-bad > .tms-q-mark-uncertain { display: none; }')
    expect(rules).toContain('.sim .tms-q-plate { mix-blend-mode: multiply; }')
  })

  it('CSS: фигуры качества скрыты, статус показывает свои и «при любом»', () => {
    const rules = buildQualityCssRules()
    expect(rules[0]).toBe('.tms-q-mark, .tms-q-show { display: none; }')
    expect(rules).toContain(
      '.animation-q-uncertain .tms-q-show-uncertain, .animation-q-uncertain .tms-q-show-any { display: inline; }'
    )
    expect(rules.join('\n')).not.toContain('.animation-q-uncertain .tms-q-show-bad')
  })
})
