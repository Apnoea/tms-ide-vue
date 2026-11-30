// Раскладка таблицы (модель из tableImport) в фигуры холста: ячейка с текстом —
// подпись, рамки — линии. Отдельного элемента «таблица» нет: в `view.svg` всё уезжает
// статичной разметкой, правится как обычные подписи.

import { textShapeBox, translateShape } from '../utils/shapeSvg'
import { materializeShape, MAX_TEXT_LINES } from '../stencils/shapeElement'

// Колонки и строки кратны шагу сетки: таблица встаёт на сетку и стыкуется со схемой.
const GRID = 10
// Поля текста внутри ячейки.
const PAD_X = 4
const PAD_Y = 2
// Цвет из Excel не переносится.
const INK = '#000'

const roundGrid = (v) => Math.max(GRID, Math.round(v / GRID) * GRID)
const ceilStep = (v) => Math.ceil(v / GRID - 1e-9) * GRID
const half = (v) => Math.round(v * 2) / 2

function textShape(cell, text, x = 0, y = 0) {
  return {
    type: 'text',
    x,
    y,
    text,
    fontSize: cell.fontSize,
    fontFamily: 'sans-serif',
    ...(cell.bold ? { bold: true } : {}),
    align: cell.align,
    stroke: INK,
  }
}

const lineWidth = (cell, line) => textShapeBox(textShape(cell, line)).w

/** Строки подписи: явные переносы, а у ячейки с переносом по словам — ещё и по ширине. */
function wrapLines(cell, maxWidth) {
  const out = []
  for (const para of cell.text.split('\n')) {
    if (!cell.wrap) {
      out.push(para)
      continue
    }
    let line = ''
    for (const word of para.split(/ +/)) {
      const next = line ? `${line} ${word}` : word
      if (line && lineWidth(cell, next) > maxWidth) {
        out.push(line)
        line = word
      } else line = next
    }
    out.push(line)
  }
  return out.slice(0, MAX_TEXT_LINES)
}

/** Ширина, без которой текст не помещается: строка целиком, при переносе — самое длинное слово. */
function neededWidth(cell) {
  const parts = cell.wrap ? cell.text.split(/[ \n]+/) : cell.text.split('\n')
  return Math.max(0, ...parts.map((p) => lineWidth(cell, p))) + 2 * PAD_X
}

/**
 * Таблица → фигуры в координатах от (0,0): линии рамок, затем подписи (поверх рамок).
 * Колонки берут ширину из файла по сетке и расширяются, если текст не влезает; строки —
 * высоту из файла и растут под перенесённый текст. Объединённая ячейка добирает
 * недостающее последней колонкой (строкой) своего диапазона.
 *
 * @returns {{ shapes: object[], width: number, height: number }}
 */
export function layoutTable(table) {
  const { rows, cols, merges = [] } = table
  const spanOf = new Map()
  const mergeAt = new Map()
  merges.forEach((m, i) => {
    spanOf.set(`${m.r1}:${m.c1}`, m)
    for (let r = m.r1; r <= m.r2; r++)
      for (let c = m.c1; c <= m.c2; c++) mergeAt.set(`${r}:${c}`, i)
  })
  const span = (cell) =>
    spanOf.get(`${cell.r}:${cell.c}`) || { r1: cell.r, c1: cell.c, r2: cell.r, c2: cell.c }
  const sum = (arr, a, b) => arr.slice(a, b + 1).reduce((s, v) => s + v, 0)

  const widths = table.colWidths.map(roundGrid)
  // Сначала одиночные ячейки, потом объединённые — им достаётся уже расширенное.
  const ordered = [...table.cells].sort((a, b) => {
    const sa = span(a)
    const sb = span(b)
    return sa.c2 - sa.c1 - (sb.c2 - sb.c1)
  })
  for (const cell of ordered) {
    const s = span(cell)
    const lack = neededWidth(cell) - sum(widths, s.c1, s.c2)
    if (lack > 0) widths[s.c2] += ceilStep(lack)
  }

  const heights = table.rowHeights.map(roundGrid)
  const laid = table.cells.map((cell) => {
    const s = span(cell)
    const lines = wrapLines(cell, sum(widths, s.c1, s.c2) - 2 * PAD_X)
    return { cell, s, lines, box: textShapeBox(textShape(cell, lines.join('\n'))) }
  })
  // Габарит подписи уже с запасом под выносные элементы: строке Excel в 20px кегль 15
  // помещается, поля сверху и снизу её бы раздули.
  for (const { s, box } of [...laid].sort((a, b) => a.s.r2 - a.s.r1 - (b.s.r2 - b.s.r1))) {
    const lack = box.h - sum(heights, s.r1, s.r2)
    if (lack > 0) heights[s.r2] += ceilStep(lack)
  }

  const xs = [0]
  widths.forEach((w) => xs.push(xs[xs.length - 1] + w))
  const ys = [0]
  heights.forEach((h) => ys.push(ys[ys.length - 1] + h))

  const texts = laid.map(({ cell, s, lines, box }) => {
    const left = xs[s.c1]
    const right = xs[s.c2 + 1]
    const top = ys[s.r1]
    const bottom = ys[s.r2 + 1]
    const x =
      cell.align === 'left'
        ? left + PAD_X
        : cell.align === 'right'
          ? right - PAD_X
          : (left + right) / 2
    const blockTop =
      cell.valign === 'top'
        ? top + PAD_Y
        : cell.valign === 'bottom'
          ? Math.max(top, bottom - PAD_Y - box.h)
          : (top + bottom - box.h) / 2
    // Точка подписи — базовая линия первой строки: она ниже верха блока на `box.y`.
    return textShape(cell, lines.join('\n'), half(x), half(blockTop - box.y))
  })

  return {
    shapes: [...borderLines(table, xs, ys, mergeAt), ...texts],
    width: xs[cols],
    height: ys[rows],
  }
}

/**
 * Рамки → линии. Граница между соседями — толще из двух объявленных (Excel рисует так
 * же); внутри объединённой ячейки границ нет. Соседние отрезки одной толщины на одной
 * прямой сливаются в одну линию, концы продлены на полтолщины — иначе углы с щербинами.
 */
function borderLines(table, xs, ys, mergeAt) {
  const { rows, cols } = table
  const at = new Map(table.borders.map((b) => [`${b.r}:${b.c}`, b]))
  const edge = (r, c, side) => at.get(`${r}:${c}`)?.[side] || 0
  const merged = (a, b) => mergeAt.has(a) && mergeAt.get(a) === mergeAt.get(b)
  const out = []
  const line = (x1, y1, x2, y2, w) => ({
    type: 'line',
    x1,
    y1,
    x2,
    y2,
    stroke: INK,
    strokeWidth: w,
  })

  // Прогоны одинаковой толщины вдоль одной прямой.
  const runs = (count, widthAt, emit) => {
    let run = null
    for (let k = 0; k <= count; k++) {
      const w = k < count ? widthAt(k) : 0
      if (run && w === run.w) {
        run.to = k
        continue
      }
      if (run) emit(run)
      run = w ? { w, from: k, to: k } : null
    }
  }

  for (let i = 0; i <= rows; i++) {
    runs(
      cols,
      (c) =>
        merged(`${i - 1}:${c}`, `${i}:${c}`)
          ? 0
          : Math.max(edge(i - 1, c, 'bottom'), edge(i, c, 'top')),
      ({ w, from, to }) => out.push(line(xs[from] - w / 2, ys[i], xs[to + 1] + w / 2, ys[i], w))
    )
  }
  for (let j = 0; j <= cols; j++) {
    runs(
      rows,
      (r) =>
        merged(`${r}:${j - 1}`, `${r}:${j}`)
          ? 0
          : Math.max(edge(r, j - 1, 'right'), edge(r, j, 'left')),
      ({ w, from, to }) => out.push(line(xs[j], ys[from] - w / 2, xs[j], ys[to + 1] + w / 2, w))
    )
  }
  return out
}

/**
 * Фигуры раскладки → ячейки графа со сдвигом в `origin`, все с общей меткой группы:
 * таблица выделяется и двигается целиком, а после «Разгруппировать» правится по ячейкам.
 *
 * @returns {string[]} id созданных ячеек
 */
export function materializeTable(graph, paper, shapes, origin, groupId) {
  const ids = []
  for (const shape of shapes) {
    const cell = materializeShape(graph, paper, translateShape(shape, origin.x, origin.y))
    if (!cell) continue
    if (groupId) cell.set('tms', { ...cell.get('tms'), groupId })
    ids.push(cell.id)
  }
  return ids
}
