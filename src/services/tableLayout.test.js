// @vitest-environment jsdom
// Раскладка таблицы в подписи и линии. Замер текста подменён (символ = полкегля), чтобы
// ширины считались в уме и не зависели от шрифтов машины.
import { describe, it, expect, vi } from 'vitest'

vi.mock('../utils/textMetrics', () => ({
  measureTextWidth: (text, size) => String(text || '').length * size * 0.5,
}))

import { layoutTable, materializeTable } from './tableLayout'
import { createCanvasGraph } from '../stencils/canvasPaper'

const cell = (r, c, text, extra = {}) => ({
  r,
  c,
  text,
  fontSize: 10,
  bold: false,
  align: 'left',
  valign: 'bottom',
  wrap: false,
  ...extra,
})
const table = (over) => ({
  rows: 1,
  cols: 1,
  colWidths: [64],
  rowHeights: [20],
  cells: [],
  borders: [],
  merges: [],
  ...over,
})
const texts = (layout) => layout.shapes.filter((s) => s.type === 'text')
const lines = (layout) => layout.shapes.filter((s) => s.type === 'line')
const all4 = (r, c, w = 1) => ({ r, c, top: w, right: w, bottom: w, left: w })

describe('layoutTable: размеры', () => {
  it('ширины из файла — по сетке; не влезающий текст расширяет колонку', () => {
    const l = layoutTable(
      table({ cols: 2, colWidths: [64, 63], cells: [cell(0, 1, 'x'.repeat(20))] })
    )
    // 20 символов × 5px + поля 8 = 108 → 60 + 50.
    expect(l.width).toBe(60 + 110)
    expect(l.height).toBe(20)
  })

  it('перенос по словам: строки по ширине колонки, строка растёт под них', () => {
    const l = layoutTable(
      table({ colWidths: [30], cells: [cell(0, 0, 'аа бб вв', { wrap: true })] })
    )
    expect(texts(l)[0].text).toBe('аа\nбб\nвв')
    // Три строки кегля 10: 12.5 + 2 × 12 = 36.5 → 40.
    expect(l.height).toBe(40)
    // Колонку перенос не расширяет: каждое слово влезает.
    expect(l.width).toBe(30)
  })

  it('строка Excel в 20px вмещает одну строку текста — высота не растёт', () => {
    const l = layoutTable(table({ cells: [cell(0, 0, 'abc', { fontSize: 15 })] }))
    expect(l.height).toBe(20)
  })
})

describe('layoutTable: положение текста', () => {
  const place = (extra) => texts(layoutTable(table({ cells: [cell(0, 0, 'ab', extra)] })))[0]

  it('по горизонтали — якорь подписи у края ячейки с полем или в центре', () => {
    expect(place({ align: 'left' })).toMatchObject({ x: 4, align: 'left' })
    expect(place({ align: 'right' })).toMatchObject({ x: 56, align: 'right' })
    expect(place({ align: 'center' })).toMatchObject({ x: 30, align: 'center' })
  })

  it('по вертикали — точка подписи на базовой линии первой строки', () => {
    expect(place({ valign: 'top' }).y).toBe(12)
    expect(place({ valign: 'center' }).y).toBe(14)
    expect(place({ valign: 'bottom' }).y).toBe(15.5)
  })

  it('вид подписи: кегль, жирность, общий шрифт, чёрный цвет', () => {
    expect(place({ bold: true, fontSize: 19 })).toMatchObject({
      type: 'text',
      fontSize: 19,
      bold: true,
      fontFamily: 'sans-serif',
      stroke: '#000',
    })
    expect(place({})).not.toHaveProperty('bold')
  })
})

describe('layoutTable: рамки', () => {
  it('соседние отрезки одной толщины сливаются, концы продлены на полтолщины', () => {
    const l = layoutTable(
      table({ rows: 1, cols: 2, colWidths: [60, 60], borders: [all4(0, 0), all4(0, 1)] })
    )
    const horizontal = lines(l).filter((s) => s.y1 === s.y2)
    expect(horizontal).toEqual([
      { type: 'line', x1: -0.5, y1: 0, x2: 120.5, y2: 0, stroke: '#000', strokeWidth: 1 },
      { type: 'line', x1: -0.5, y1: 20, x2: 120.5, y2: 20, stroke: '#000', strokeWidth: 1 },
    ])
    expect(
      lines(l)
        .filter((s) => s.x1 === s.x2)
        .map((s) => s.x1)
    ).toEqual([0, 60, 120])
  })

  it('общая граница — толще из двух; разная толщина — разные линии', () => {
    const l = layoutTable(
      table({
        rows: 2,
        cols: 2,
        colWidths: [60, 60],
        rowHeights: [20, 20],
        borders: [
          { r: 0, c: 0, bottom: 2 },
          { r: 1, c: 0, top: 1 },
          { r: 1, c: 1, top: 1 },
        ],
      })
    )
    expect(lines(l).map((s) => [s.x1, s.x2, s.y1, s.strokeWidth])).toEqual([
      [-1, 61, 20, 2],
      [59.5, 120.5, 20, 1],
    ])
  })

  it('внутри объединённой ячейки границы нет, текст — по центру всего диапазона', () => {
    const l = layoutTable(
      table({
        cols: 2,
        colWidths: [60, 60],
        cells: [cell(0, 0, 'ab', { align: 'center' })],
        borders: [all4(0, 0), all4(0, 1)],
        merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }],
      })
    )
    expect(
      lines(l)
        .filter((s) => s.x1 === s.x2)
        .map((s) => s.x1)
    ).toEqual([0, 120])
    expect(texts(l)[0].x).toBe(60)
  })

  it('объединённой ячейке не хватает ширины — добирает последняя колонка', () => {
    const l = layoutTable(
      table({
        cols: 2,
        colWidths: [60, 60],
        cells: [cell(0, 0, 'x'.repeat(30))],
        merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }],
      })
    )
    // 150 + 8 = 158 при 120 → вторая колонка +40.
    expect(l.width).toBe(160)
  })

  it('порядок фигур: рамки, затем подписи поверх', () => {
    const l = layoutTable(table({ cells: [cell(0, 0, 'a')], borders: [all4(0, 0)] }))
    expect(l.shapes.map((s) => s.type)).toEqual(['line', 'line', 'line', 'line', 'text'])
  })
})

describe('materializeTable', () => {
  const shapes = layoutTable(table({ cells: [cell(0, 0, 'a')], borders: [all4(0, 0)] })).shapes

  it('фигуры встают со сдвигом в точку вставки, все — одной группой', () => {
    const graph = createCanvasGraph()
    const ids = materializeTable(graph, null, shapes, { x: 100, y: 200 }, 'grp-test')
    expect(ids).toHaveLength(5)
    const cells = ids.map((id) => graph.getCell(id))
    expect(cells.every((c) => c.get('tms').groupId === 'grp-test')).toBe(true)
    const text = cells.find((c) => c.get('tms').shape.type === 'text')
    expect(text.get('position').x).toBe(104)
    const top = cells.find((c) => c.get('tms').shape.type === 'line')
    expect(top.get('position').y).toBe(200)
  })

  it('без метки группы — фигуры без groupId', () => {
    const graph = createCanvasGraph()
    const ids = materializeTable(graph, null, shapes.slice(-1), { x: 0, y: 0 }, null)
    expect(graph.getCell(ids[0]).get('tms')).not.toHaveProperty('groupId')
  })
})
