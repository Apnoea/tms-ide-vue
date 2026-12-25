import { describe, it, expect } from 'vitest'
import {
  QUALITY_COLORS,
  buildQualityCssRules,
  hasQualityShapes,
  qualityMarkSvg,
  qualityMarksAtSvg,
  qualityMarksSvg,
  qualityMultiBindings,
  shapeQualityShows,
  stencilQualityTags,
  wireQualityTags,
  worseQuality,
} from './quality'

it('worseQuality: плохое важнее сомнительного, пусто не меняет', () => {
  expect(worseQuality(null, 'uncertain')).toBe('uncertain')
  expect(worseQuality('uncertain', 'bad')).toBe('bad')
  expect(worseQuality('bad', 'uncertain')).toBe('bad')
  expect(worseQuality('bad', null)).toBe('bad')
})

describe('фигуры качества', () => {
  it('есть ли свои фигуры: по разметке или флагу черновика', () => {
    const svgText = '<svg><g class="tms-q-show tms-q-show-any"><rect/></g></svg>'
    expect(hasQualityShapes({ svgText })).toBe(true)
    expect(hasQualityShapes({ svgText, qualityShapes: false })).toBe(false)
    expect(hasQualityShapes({ svgText: '<svg><g class="tms-q-showcase"/></svg>' })).toBe(false)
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

describe('теги символа', () => {
  // Вид у всех символов один, поэтому качество есть у любого символа со своими тегами —
  // в том числе у старых с прежним полем «без метки».
  it('свои: слоты и тег зон без повторов; зависимости и статичный символ — не в счёт', () => {
    const tms = { slots: { onoff: 'A', range: 'B', value_text: '' } }
    expect(stencilQualityTags(tms, { slots: [] }, 'B')).toEqual(['A', 'B'])
    expect(stencilQualityTags({ boolSource: { groups: [['DEP']] } }, { slots: [] })).toEqual([])
    expect(stencilQualityTags(tms, { qualityMark: 'none' })).toEqual(['A', 'B'])
    expect(stencilQualityTags(tms, { static: true })).toEqual([])
    expect(stencilQualityTags(tms, null)).toEqual([])
  })

  it('провод: качество по тегу его цвета', () => {
    expect(wireQualityTags('BUS.U')).toEqual(['BUS.U'])
    expect(wireQualityTags(null)).toEqual([])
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
  it('значки: по одному на статус в правом верхнем углу, цвета общие; без размера — пусто', () => {
    expect(qualityMarksSvg({ width: 0, height: 20 })).toBe('')
    const marks = qualityMarksSvg({ width: 20, height: 10 })
    expect(marks.match(/class="tms-q-mark /g)).toHaveLength(2)
    expect(marks).toContain(`<circle cx="20" cy="0" r="5" fill="${QUALITY_COLORS.bad}"`)
    expect(marks).toContain(`fill="${QUALITY_COLORS.uncertain}"`)
  })

  // Символ крутится вокруг центра рамки: значок ставится в ту точку рамки, что после
  // поворота оказывается правым верхним углом видимого символа, и поворачивается обратно.
  it('значок при повороте — в видимом правом верхнем углу, знак прямо', () => {
    const at = (frame) => {
      const svg = qualityMarkSvg('bad', frame)
      const [, cx, cy] = svg.match(/<circle cx="([-\d.]+)" cy="([-\d.]+)"/)
      return { cx: Number(cx), cy: Number(cy), turn: svg.match(/rotate\(([^)]*)\)/)?.[1] ?? null }
    }
    expect(at({ width: 20, height: 10 })).toEqual({ cx: 20, cy: 0, turn: null })
    expect(at({ width: 20, height: 40, angle: 90 })).toEqual({ cx: 0, cy: 0, turn: '-90 0 0' })
    expect(at({ width: 20, height: 10, angle: 180 })).toEqual({ cx: 0, cy: 10, turn: '-180 0 10' })
    // 45°: угол описанной рамки ромба — над центром, вне фигуры.
    expect(at({ width: 20, height: 20, angle: 45 })).toEqual({
      cx: 10,
      cy: -10,
      turn: '-45 10 -10',
    })
  })

  it('значок провода: в заданной точке, без поворота; без точки — пусто', () => {
    const marks = qualityMarksAtSvg({ x: 5, y: 7.123 })
    expect(marks.match(/class="tms-q-mark /g)).toHaveLength(2)
    expect(marks).toContain('<circle cx="5" cy="7.12"')
    expect(marks).not.toContain('rotate(')
    expect(qualityMarksAtSvg(null)).toBe('')
    expect(qualityMarksAtSvg({ x: NaN, y: 0 })).toBe('')
  })

  it('CSS: «все положения» по символам, плохое прячет сомнительный значок', () => {
    const rules = buildQualityCssRules({ positionStencils: ['cell_qk'], scope: '.sim ' })
    expect(rules).toContain(
      '.sim [data-tms-stencil="cell_qk"].animation-q-bad .animation-hidden { display: initial !important; }'
    )
    expect(rules).toContain('.sim .animation-q-bad > .tms-q-mark-uncertain { display: none; }')
    // Пунктира проводов и подложки больше нет.
    expect(rules.join('\n')).not.toMatch(/stroke-dasharray|tms-q-plate/)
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
