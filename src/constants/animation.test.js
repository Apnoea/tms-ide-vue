// buildStateColorCssRules пишет CSS внутрь <style><![CDATA[…]]> экспортного
// view.svg, а stateColors приходит из stencil.json чужого проекта — проверяем, что
// подделанные ключ/цвет не утекают в правила (иначе `}` рвёт весь стиль).
import { describe, it, expect } from 'vitest'
import {
  buildStateColorCssRules,
  buildRangeCssRules,
  rangeColorClass,
  rangeRowColor,
} from './animation'

const stencil = (stateColors) => ({ id: 'cell_x', stateColors })

describe('buildStateColorCssRules', () => {
  it('строка = только контур, объект = контур + заливка', () => {
    const rules = buildStateColorCssRules([
      stencil({ true: '#ff0000', false: { stroke: 'blue', fill: '#0f0' } }),
    ])
    expect(rules.some((r) => r.includes('animation-color-cell_x-true') && r.includes('#ff0000')))
    // Контур + сброс обводки у подписей + заливка.
    expect(rules.filter((r) => r.includes('animation-color-cell_x-false'))).toHaveLength(3)
  })

  it('заливка состояния — только замкнутым фигурам без своей заливки', () => {
    const [fillRule] = buildStateColorCssRules([stencil({ true: { fill: '#0f0' } })])
    expect(fillRule).toBe(
      '.animation-color-cell_x-true:not(.animation-off) .tms-state-fill[fill="none"], ' +
        '.animation-color-cell_x-true:not(.animation-off).tms-state-fill[fill="none"] ' +
        '{ fill: #0f0 !important; }'
    )
  })

  it('scope префиксует селекторы (симуляция)', () => {
    const rules = buildStateColorCssRules([stencil({ true: '#fff' })], {
      scope: '.tms-simulating ',
    })
    expect(rules[0].startsWith('.tms-simulating .animation-color-')).toBe(true)
  })

  it('ключ состояния вне маски не даёт правил', () => {
    expect(buildStateColorCssRules([stencil({ 'x } body { display:none': '#fff' })])).toEqual([])
    expect(buildStateColorCssRules([stencil({ 'a"b': '#fff' })])).toEqual([])
  })

  it('цвет вне маски не даёт правил (hex и CSS-имя — единственные допустимые)', () => {
    expect(buildStateColorCssRules([stencil({ true: 'red; } body { display:none' })])).toEqual([])
    expect(buildStateColorCssRules([stencil({ true: 'url(http://evil/x)' })])).toEqual([])
    // Заливка отброшена, валидный контур остаётся.
    const rules = buildStateColorCssRules([stencil({ true: { stroke: 'red', fill: 'a; }' } })])
    expect(rules).toHaveLength(2) // контур + сброс обводки у подписей
    expect(rules[0]).toContain('stroke: red')
  })
})

describe('цвет строки диапазона', () => {
  it('цвет строки — только своё валидное значение', () => {
    expect(rangeRowColor({ color: '#123456' })).toBe('#123456')
    expect(rangeRowColor({})).toBe('')
    // Мусор из чужого архива цветом не считаем (значение уедет в CSS).
    expect(rangeRowColor({ color: 'url(#evil)' })).toBe('')
  })

  it('класс перекраса собирается из цвета, небезопасные символы выкидываются', () => {
    expect(rangeColorClass('#ff8800')).toBe('animation-c-ff8800')
    expect(rangeColorClass('red')).toBe('animation-c-red')
    expect(rangeColorClass('')).toBe('')
  })
})

describe('buildRangeCssRules', () => {
  it('правило на каждый использованный цвет + animation-off поверх', () => {
    const rules = buildRangeCssRules(['#ff8800', '#ff8800', '#10b981'])
    // Дубли схлопнуты: по три правила на цвет (stroke, сброс обводки у подписей,
    // opt-in fill), плюс off.
    expect(rules).toHaveLength(9)
    expect(rules[0]).toContain('.animation-c-ff8800')
    expect(rules[0]).toContain('stroke: #ff8800')
    expect(rules.at(-1)).toContain('.animation-off')
  })

  it('без цветов остаётся только off; мусор правил не даёт', () => {
    expect(buildRangeCssRules([])).toHaveLength(3)
    expect(buildRangeCssRules(['url(#evil)', ''])).toHaveLength(3)
  })

  it('scope префиксует селекторы (симуляция)', () => {
    const [rule] = buildRangeCssRules(['#10b981'], { scope: '.tms-simulating ' })
    expect(rule.startsWith('.tms-simulating .animation-c-10b981')).toBe(true)
  })

  it('подписям обводка сбрасывается: stroke группы наследуется в <text>', () => {
    // Цвет глифов — fill, обводки у текста нет, а унаследованный stroke обводит их
    // контуром состояния. `*:not(text)` от наследования не спасает — это про прямое
    // применение.
    const off = buildRangeCssRules([]).find((r) => r.includes('.animation-off text'))
    expect(off).toContain('stroke: none !important')
    const state = buildStateColorCssRules([stencil({ false: '#94a3b8' })]).find((r) =>
      r.includes(' text')
    )
    expect(state).toContain('stroke: none !important')
  })

  it('фигуры со своим цветом (качество) не перекрашиваются ни зоной, ни состоянием', () => {
    const [range] = buildRangeCssRules(['#10b981'])
    expect(range).toContain('*:not(text):not(.tms-keep-color) { stroke: #10b981')
    const [state] = buildStateColorCssRules([stencil({ false: '#94a3b8' })])
    expect(state).toContain('*:not(text):not(.tms-keep-color) { stroke: #94a3b8')
  })
})
