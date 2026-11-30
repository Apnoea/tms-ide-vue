// Таблица из файла Excel (.xlsx) или CSV → модель для вставки на холст (раскладка —
// tableLayout). Переносится содержимое, кегль, жирность, выравнивание, перенос по словам
// и рамки; заливка и цвета — нет. Размеры в модели уже в пикселях холста.

import { unzipSync, strFromU8 } from 'fflate'

/** Ошибка с текстом для пользователя: вызывающий показывает его в тосте как есть. */
export class TableFileError extends Error {}

/** Расширения для окна выбора файла. */
export const TABLE_EXTENSIONS = ['.xlsx', '.csv', '.tsv', '.txt']

/**
 * Предел площади таблицы: каждая ячейка с текстом становится отдельной подписью на
 * холсте, и тысячи ячеек сделали бы форму неподъёмной.
 */
export const TABLE_MAX_CELLS = 5000

const PX_PER_PT = 4 / 3
// Ширина колонки в Excel — в «символах» шрифта по умолчанию (Calibri 11: цифра 7px).
const MAX_DIGIT_PX = 7
const DEFAULT_FONT_PT = 11
const DEFAULT_ROW_PT = 15
const DEFAULT_COL_PX = 64
// Часть архива больше этого не распаковываем: защита от zip-бомбы.
const MAX_PART_BYTES = 30 * 1024 * 1024

const fontPx = (pt) => Math.round(pt * PX_PER_PT)
const colWidthPx = (w) =>
  Math.trunc(((256 * w + Math.trunc(128 / MAX_DIGIT_PX)) / 256) * MAX_DIGIT_PX)

/** Кегль по умолчанию в пикселях (11 pt) — он же у ячеек CSV. */
const TABLE_FONT_PX = fontPx(DEFAULT_FONT_PT)

/**
 * Файл → `{ table, sheet, otherSheets }`. `table: null` — данных нет. `sheet` — имя
 * взятого листа книги, `otherSheets` — имена прочих листов с данными (их не вставляем).
 *
 * @throws {TableFileError}
 */
export async function readTableFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes)
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new TableFileError('Старый формат .xls не поддерживается — сохрани файл как .xlsx')
  }
  // Нулевой байт в тексте бывает только у UTF-16 (его узнаёт BOM): иначе это картинка
  // или документ, и разбор «как CSV» вставил бы на схему мусор.
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe
  if (!utf16 && bytes.subarray(0, 4096).includes(0)) {
    throw new TableFileError('Это не таблица — выбери файл .xlsx или .csv')
  }
  return { table: parseCsv(decodeText(bytes)), sheet: null, otherSheets: [] }
}

/** Габарит набора ячеек `{ r, c }` — циклом: spread в Math.min падает на больших файлах. */
function boundsOf(points) {
  const b = { r1: Infinity, c1: Infinity, r2: -Infinity, c2: -Infinity }
  for (const p of points) {
    b.r1 = Math.min(b.r1, p.r1 ?? p.r)
    b.c1 = Math.min(b.c1, p.c1 ?? p.c)
    b.r2 = Math.max(b.r2, p.r2 ?? p.r)
    b.c2 = Math.max(b.c2, p.c2 ?? p.c)
  }
  return b
}

/**
 * Текст CSV: BOM решает сразу; без него — UTF-8, а если байты в нём невалидны —
 * Windows-1251 (так русский Excel сохраняет «CSV (разделители — точка с запятой)»).
 */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

// ─── CSV ───

/**
 * CSV → модель таблицы. Разделитель — строка `sep=` (её пишет Excel) или подбор по
 * первым строкам: табуляция, `;`, `,`. Форматирования в CSV нет: кегль по умолчанию,
 * числа вправо, текст влево (как «Общий» в Excel), сетка тонкими линиями.
 */
export function parseCsv(text) {
  let src = String(text || '')
  // BOM: TextDecoder снимает его сам, но текст мог прийти и в обход decodeText.
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1)
  let delim = null
  const sep = /^sep=(.)\r?\n/i.exec(src)
  if (sep) {
    delim = sep[1]
    src = src.slice(sep[0].length)
  }
  return tableFromRows(splitCsv(src, delim ?? detectDelimiter(src)))
}

function countOutside(line, d) {
  let n = 0
  let q = false
  for (const ch of line) {
    if (ch === '"') q = !q
    else if (ch === d && !q) n += 1
  }
  return n
}

/** Разделитель, давший одинаковое число полей в большинстве строк; ничья — по порядку. */
function detectDelimiter(src) {
  const lines = src
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(0, 20)
  let best = ';'
  let bestScore = 0
  for (const d of ['\t', ';', ',']) {
    const counts = lines.map((l) => countOutside(l, d))
    if (!counts.length || !counts[0]) continue
    const score = counts.filter((c) => c === counts[0]).length
    if (score > bestScore) {
      best = d
      bestScore = score
    }
  }
  return best
}

/** RFC 4180: поле в кавычках держит разделители и переносы, `""` — кавычка. */
function splitCsv(src, d) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch !== '"') field += ch
      else if (src[i + 1] === '"') {
        field += '"'
        i += 1
      } else quoted = false
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === d) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// `\s` в JS ловит и неразрывный пробел — им Excel разделяет разряды.
const NUMBER_LIKE = /^[-+]?\d[\d\s]*([.,]\d+)?%?$/

function tableFromRows(raw) {
  const rows = raw.map((r) => r.map(cleanText))
  const filled = []
  rows.forEach((row, r) => row.forEach((t, c) => t && filled.push({ r, c })))
  if (!filled.length) return null
  const { r1: r0, c1: c0, r2: r1, c2: c1 } = boundsOf(filled)
  const nRows = r1 - r0 + 1
  const nCols = c1 - c0 + 1
  assertSize(nRows, nCols)

  const cells = []
  const borders = []
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      borders.push({ r, c, top: 1, right: 1, bottom: 1, left: 1 })
      const text = rows[r0 + r]?.[c0 + c] || ''
      if (!text) continue
      cells.push({
        r,
        c,
        text,
        fontSize: TABLE_FONT_PX,
        bold: false,
        align: NUMBER_LIKE.test(text) ? 'right' : 'left',
        valign: 'bottom',
        wrap: text.includes('\n'),
      })
    }
  }
  return {
    rows: nRows,
    cols: nCols,
    colWidths: Array(nCols).fill(DEFAULT_COL_PX),
    rowHeights: Array(nRows).fill(DEFAULT_ROW_PT * PX_PER_PT),
    cells,
    borders,
    merges: [],
  }
}

function assertSize(rows, cols) {
  if (rows * cols > TABLE_MAX_CELLS) {
    throw new TableFileError(
      `Таблица слишком большая: ${rows}×${cols}. Вставляется до ${TABLE_MAX_CELLS} ячеек — ` +
        'оставь в файле нужный диапазон'
    )
  }
}

/** Текст ячейки: `_xHHHH_` из OOXML, переносы к `\n`, пробелы по краям строк — прочь. */
function cleanText(s) {
  return String(s ?? '')
    .replace(/_x([0-9a-f]{4})_/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim()
}

// ─── XLSX ───

const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XLSX_PART_RE =
  /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/

/** Потомки по локальному имени: файлы бывают и с префиксом пространства имён (`x:c`). */
const all = (node, name) => (node ? Array.from(node.getElementsByTagNameNS('*', name)) : [])
const first = (node, name) => node?.getElementsByTagNameNS('*', name)[0] || null
const kids = (node, name) => Array.from(node?.children || []).filter((e) => e.localName === name)
const kid = (node, name) => kids(node, name)[0] || null
const intAttr = (el, name) => Number.parseInt(el?.getAttribute(name), 10) || 0
const isOn = (v) => v != null && !/^(0|false)$/i.test(v)
const flagEl = (el) => !!el && isOn(el.getAttribute('val') ?? '1')

function xmlDoc(text) {
  if (text == null) return null
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) {
    throw new TableFileError('Файл повреждён: не читается разметка книги')
  }
  return doc
}

/** Книга Excel → таблица активного листа (или первого с данными). */
export function readXlsx(bytes) {
  let files
  try {
    files = unzipSync(bytes, {
      filter: (f) => XLSX_PART_RE.test(f.name) && f.originalSize <= MAX_PART_BYTES,
    })
  } catch {
    throw new TableFileError('Файл повреждён: архив книги не распаковывается')
  }
  const text = (path) => (files[path] ? strFromU8(files[path]) : null)
  const wb = xmlDoc(text('xl/workbook.xml'))
  if (!wb) throw new TableFileError('Это не книга Excel (.xlsx)')

  const rels = new Map(
    all(xmlDoc(text('xl/_rels/workbook.xml.rels')), 'Relationship').map((el) => [
      el.getAttribute('Id'),
      el.getAttribute('Target') || '',
    ])
  )
  const sheets = kids(first(wb, 'sheets'), 'sheet').map((el) => {
    const target = rels.get(el.getAttribute('r:id') || el.getAttributeNS(REL_NS, 'id')) || ''
    return {
      name: el.getAttribute('name') || '',
      path: target.startsWith('/') ? target.slice(1) : `xl/${target}`,
      hidden: (el.getAttribute('state') || 'visible') !== 'visible',
    }
  })
  // Лист с данными: есть хоть одно значение (`<v>` или строка в ячейке).
  const filled = sheets.filter((s) => !s.hidden && /<(?:\w+:)?(?:v|is)>/.test(text(s.path) || ''))
  const active = sheets[intAttr(first(wb, 'workbookView'), 'activeTab')]
  const chosen = filled.includes(active) ? active : filled[0]
  if (!chosen) return { table: null, sheet: null, otherSheets: [] }

  const ctx = {
    styles: readStyles(xmlDoc(text('xl/styles.xml'))),
    strings: all(xmlDoc(text('xl/sharedStrings.xml')), 'si').map(richText),
    date1904: isOn(first(wb, 'workbookPr')?.getAttribute('date1904')),
  }
  return {
    table: readSheet(xmlDoc(text(chosen.path)), ctx),
    sheet: chosen.name,
    otherSheets: filled.filter((s) => s !== chosen).map((s) => s.name),
  }
}

/** Строка из `<si>`/`<is>`: прогоны склеиваются, фонетика (`rPh`) отбрасывается. */
function richText(node) {
  return cleanText(
    all(node, 't')
      .filter((t) => t.parentElement?.localName !== 'rPh')
      .map((t) => t.textContent)
      .join('')
  )
}

// Толщина рамки по стилю линии; пунктиры рисуются сплошной линией той же толщины.
const BORDER_WIDTHS = {
  hair: 1,
  thin: 1,
  dotted: 1,
  dashed: 1,
  dashDot: 1,
  dashDotDot: 1,
  medium: 2,
  mediumDashed: 2,
  mediumDashDot: 2,
  mediumDashDotDot: 2,
  slantDashDot: 2,
  thick: 3,
  double: 3,
}
const edgeWidth = (el) => BORDER_WIDTHS[el?.getAttribute('style')] || 0

function readStyles(doc) {
  const numFmts = new Map(
    kids(first(doc, 'numFmts'), 'numFmt').map((el) => [
      intAttr(el, 'numFmtId'),
      el.getAttribute('formatCode') || '',
    ])
  )
  const fonts = kids(first(doc, 'fonts'), 'font').map((el) => ({
    pt: Number(kid(el, 'sz')?.getAttribute('val')) || DEFAULT_FONT_PT,
    bold: flagEl(kid(el, 'b')),
  }))
  const borders = kids(first(doc, 'borders'), 'border').map((el) => ({
    left: edgeWidth(kid(el, 'left') || kid(el, 'start')),
    right: edgeWidth(kid(el, 'right') || kid(el, 'end')),
    top: edgeWidth(kid(el, 'top')),
    bottom: edgeWidth(kid(el, 'bottom')),
  }))
  const xfs = kids(first(doc, 'cellXfs'), 'xf').map((el) => {
    const al = kid(el, 'alignment')
    return {
      numFmtId: intAttr(el, 'numFmtId'),
      font: fonts[intAttr(el, 'fontId')],
      border: borders[intAttr(el, 'borderId')],
      horizontal: al?.getAttribute('horizontal') || 'general',
      vertical: al?.getAttribute('vertical') || 'bottom',
      wrap: isOn(al?.getAttribute('wrapText')),
    }
  })
  return { numFmts, xfs }
}

/** `B12` → `{ r: 12, c: 2 }` (с единицы, как в Excel). */
function parseRef(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref || '')
  if (!m) return null
  let c = 0
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64)
  return { r: Number(m[2]), c }
}

/** Выравнивание по горизонтали → `align` подписи; «Общий» — как в Excel, по типу значения. */
function alignOf(horizontal, kind) {
  if (horizontal === 'right') return 'right'
  if (horizontal === 'left' || horizontal === 'fill' || horizontal === 'justify') return 'left'
  if (horizontal !== 'general') return 'center'
  return kind === 'number' ? 'right' : kind === 'text' ? 'left' : 'center'
}

const valignOf = (vertical) =>
  vertical === 'top' ? 'top' : vertical === 'bottom' ? 'bottom' : 'center'

function cellValue(c, xf, ctx) {
  const t = c.getAttribute('t') || 'n'
  if (t === 'inlineStr') return { text: richText(kid(c, 'is')), kind: 'text' }
  const v = kid(c, 'v')?.textContent ?? ''
  if (t === 's') return { text: ctx.strings[Number(v)] ?? '', kind: 'text' }
  if (t === 'str') return { text: cleanText(v), kind: 'text' }
  if (t === 'b') return { text: v === '1' ? 'ИСТИНА' : v === '0' ? 'ЛОЖЬ' : '', kind: 'bool' }
  if (t === 'e') return { text: v, kind: 'error' }
  if (t === 'd') return { text: formatIsoDate(v), kind: 'number' }
  const n = v === '' ? NaN : Number(v)
  if (!Number.isFinite(n)) return { text: cleanText(v), kind: 'text' }
  const code = ctx.styles.numFmts.get(xf?.numFmtId) ?? BUILTIN_FORMATS[xf?.numFmtId] ?? 'General'
  return { text: formatNumber(n, code, ctx.date1904), kind: 'number' }
}

function readSheet(doc, ctx) {
  const fmt = first(doc, 'sheetFormatPr')
  const defaultRowPt = Number(fmt?.getAttribute('defaultRowHeight')) || DEFAULT_ROW_PT
  const defaultColW = Number(fmt?.getAttribute('defaultColWidth'))
  const defaultColPx = defaultColW > 0 ? colWidthPx(defaultColW) : DEFAULT_COL_PX
  // Колонки задаются диапазонами (`min..max`), бывает и на весь лист — храним как есть.
  // Нулевая ширина (высота) — тоже скрытая колонка (строка).
  const colDefs = kids(first(doc, 'cols'), 'col').map((el) => {
    const width = Number(el.getAttribute('width') ?? NaN)
    return {
      min: intAttr(el, 'min'),
      max: intAttr(el, 'max'),
      width,
      hidden: isOn(el.getAttribute('hidden')) || width === 0,
    }
  })
  const colDef = (c) => colDefs.find((d) => c >= d.min && c <= d.max)

  const rowPt = new Map()
  const hiddenRows = new Set()
  const found = []
  let prevRow = 0
  for (const rowEl of kids(first(doc, 'sheetData'), 'row')) {
    const r = intAttr(rowEl, 'r') || prevRow + 1
    prevRow = r
    const ht = Number(rowEl.getAttribute('ht') ?? NaN)
    if (isOn(rowEl.getAttribute('hidden')) || ht === 0) hiddenRows.add(r)
    if (ht > 0) rowPt.set(r, ht)
    let prevCol = 0
    for (const cEl of kids(rowEl, 'c')) {
      const c = parseRef(cEl.getAttribute('r'))?.c || prevCol + 1
      prevCol = c
      const xf = ctx.styles.xfs[intAttr(cEl, 's')] || ctx.styles.xfs[0] || {}
      const { text, kind } = cellValue(cEl, xf, ctx)
      const b = xf.border
      if (!text && !(b && (b.left || b.right || b.top || b.bottom))) continue
      found.push({ r, c, text, kind, xf })
    }
  }
  const merges = kids(first(doc, 'mergeCells'), 'mergeCell')
    .map((el) => (el.getAttribute('ref') || '').split(':').map(parseRef))
    .filter(([a, b]) => a && b)
    .map(([a, b]) => ({
      r1: Math.min(a.r, b.r),
      c1: Math.min(a.c, b.c),
      r2: Math.max(a.r, b.r),
      c2: Math.max(a.c, b.c),
    }))
  // Диапазон — по ячейкам с текстом и объединениям, которые они открывают. Рамки за его
  // краем отбрасываются: лист часто расчерчен «на вырост» на сотни пустых строк.
  const texts = found.filter((f) => f.text)
  if (!texts.length) return null
  const textAt = new Set(texts.map((f) => `${f.r}:${f.c}`))
  const {
    r1: rMin,
    c1: cMin,
    r2: rMax,
    c2: cMax,
  } = boundsOf([...texts, ...merges.filter((m) => textAt.has(`${m.r1}:${m.c1}`))])
  assertSize(rMax - rMin + 1, cMax - cMin + 1)

  // Скрытые строки и колонки в таблицу не идут: индексы сжимаются.
  const rowIdx = new Map()
  const rowHeights = []
  for (let r = rMin; r <= rMax; r++) {
    if (hiddenRows.has(r)) continue
    rowIdx.set(r, rowHeights.length)
    rowHeights.push((rowPt.get(r) || defaultRowPt) * PX_PER_PT)
  }
  const colIdx = new Map()
  const colWidths = []
  for (let c = cMin; c <= cMax; c++) {
    const def = colDef(c)
    if (def?.hidden) continue
    colIdx.set(c, colWidths.length)
    colWidths.push(def?.width > 0 ? colWidthPx(def.width) : defaultColPx)
  }

  // Объединение → видимые границы; ячейки под ним, кроме левой верхней, текст не дают.
  const visibleMerges = []
  const covered = new Set()
  for (const m of merges) {
    const vr = [...rowIdx.entries()].filter(([r]) => r >= m.r1 && r <= m.r2).map(([, i]) => i)
    const vc = [...colIdx.entries()].filter(([c]) => c >= m.c1 && c <= m.c2).map(([, i]) => i)
    if (!vr.length || !vc.length) continue
    const vm = { r1: vr[0], c1: vc[0], r2: vr[vr.length - 1], c2: vc[vc.length - 1] }
    visibleMerges.push(vm)
    for (const r of vr) for (const c of vc) if (r !== vm.r1 || c !== vm.c1) covered.add(`${r}:${c}`)
  }

  const cells = []
  const borders = []
  for (const f of found) {
    const r = rowIdx.get(f.r)
    const c = colIdx.get(f.c)
    if (r === undefined || c === undefined) continue
    const b = f.xf.border
    if (b && (b.left || b.right || b.top || b.bottom)) borders.push({ r, c, ...b })
    if (!f.text || covered.has(`${r}:${c}`)) continue
    cells.push({
      r,
      c,
      text: f.text,
      fontSize: fontPx(f.xf.font?.pt || DEFAULT_FONT_PT),
      bold: !!f.xf.font?.bold,
      align: alignOf(f.xf.horizontal, f.kind),
      valign: valignOf(f.xf.vertical),
      wrap: f.xf.wrap || f.text.includes('\n'),
    })
  }
  return {
    rows: rowHeights.length,
    cols: colWidths.length,
    colWidths,
    rowHeights,
    cells,
    borders,
    merges: visibleMerges,
  }
}

// ─── Числовые форматы ───

// Встроенные форматы Excel (id без записи в styles.xml) — в русской локали.
const BUILTIN_FORMATS = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'dd.mm.yyyy',
  15: 'dd.mm.yyyy',
  16: 'dd.mm.yyyy',
  17: 'dd.mm.yyyy',
  18: 'h:mm',
  19: 'h:mm:ss',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'dd.mm.yyyy h:mm',
  37: '#,##0',
  38: '#,##0',
  39: '#,##0.00',
  40: '#,##0.00',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss',
  48: '0.0E+00',
  49: '@',
}

/** Секции формата `плюс;минус;ноль;текст` — точки с запятой вне кавычек. */
function sections(code) {
  const out = ['']
  let q = false
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch === '"') q = !q
    if (ch === '\\' && !q) {
      out[out.length - 1] += ch + (code[i + 1] ?? '')
      i += 1
    } else if (ch === ';' && !q) out.push('')
    else out[out.length - 1] += ch
  }
  return out
}

/**
 * Секция → токены: `{ lit }` — текст как есть (кавычки, `\x`, символ валюты `[$₽-419]`),
 * `{ ch }` — символ шаблона. Цвета и условия в скобках, `_x` и `*x` выравнивания —
 * отбрасываются.
 */
function tokens(sec) {
  const out = []
  for (let i = 0; i < sec.length; i++) {
    const ch = sec[i]
    if (ch === '"') {
      const end = sec.indexOf('"', i + 1)
      out.push({ lit: sec.slice(i + 1, end < 0 ? undefined : end) })
      i = end < 0 ? sec.length : end
    } else if (ch === '\\') {
      out.push({ lit: sec[i + 1] ?? '' })
      i += 1
    } else if (ch === '[') {
      const end = sec.indexOf(']', i)
      const inner = sec.slice(i + 1, end < 0 ? undefined : end)
      if (inner.startsWith('$')) out.push({ lit: inner.slice(1).split('-')[0] })
      else if (/^[hms]+$/i.test(inner)) out.push({ ch: inner[0] })
      i = end < 0 ? sec.length : end
    } else if (ch === '_' || ch === '*') {
      if (ch === '_') out.push({ lit: ' ' })
      i += 1
    } else if (/^general/i.test(sec.slice(i, i + 7))) {
      out.push({ general: true })
      i += 6
    } else out.push({ ch })
  }
  return out
}

const pad2 = (n) => String(n).padStart(2, '0')

function formatDate(serial, code, date1904) {
  const pattern = code.toLowerCase()
  const hasDate = /[dy]/.test(pattern) || (/m/.test(pattern) && !/[hs]/.test(pattern))
  const hasTime = /[hs]/.test(pattern)
  const ms =
    Math.round(serial * 86400000) +
    Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30)
  const d = new Date(ms)
  const parts = []
  if (hasDate)
    parts.push(`${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`)
  if (hasTime) {
    const sec = /s/.test(pattern) ? `:${pad2(d.getUTCSeconds())}` : ''
    parts.push(`${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}${sec}`)
  }
  return parts.join(' ')
}

/**
 * Дата ячейки `t="d"` (ISO). Разбор по частям, а не `new Date`: строка без зоны читается
 * как местное время, и дата съезжала бы на часовой пояс.
 */
function formatIsoDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v)
  if (!m) return cleanText(v)
  const time = m[4] && `${m[4]}:${m[5]}` !== '00:00' ? ` ${m[4]}:${m[5]}` : ''
  return `${m[3]}.${m[2]}.${m[1]}${time}`
}

/** «Общий» формат: до 10 значащих цифр, без шума плавающей точки, запятая — как в Excel. */
function generalNumber(n) {
  // Целое — целиком: серийный номер или код в 12+ цифр не должен терять младшие разряды.
  if (Number.isSafeInteger(n)) return String(n)
  return String(Number(n.toPrecision(10)))
    .replace(/e([+-])(\d+)$/, (_, s, d) => `E${s}${d.padStart(2, '0')}`)
    .replace('.', ',')
}

/**
 * Число по коду формата Excel — как оно видно в ячейке русского Excel: десятичная
 * запятая, разряды через пробел. Понимает фиксированные знаки, проценты, разряды,
 * экспоненту, текст вокруг числа, секции для отрицательных и нуля; даты и время — в виде
 * `дд.мм.гггг чч:мм[:сс]`. Остальное (дроби, масштаб `,`) — «Общим».
 */
export function formatNumber(n, code = 'General', date1904 = false) {
  if (!code || /^general$/i.test(code) || code === '@') return generalNumber(n)
  const secs = sections(code)
  let sec = secs[0]
  let value = n
  let sign = n < 0 ? '-' : ''
  if (n < 0 && secs.length > 1 && secs[1] !== '') {
    sec = secs[1]
    value = -n
    sign = ''
  } else if (n === 0 && secs.length > 2 && secs[2] !== '') sec = secs[2]
  const toks = tokens(sec)
  const render = (list) => list.map((t) => t.lit ?? t.ch ?? '').join('')
  // «Общий» внутри своего формата (`[Red]General`, `"Итого: "General`).
  const gen = toks.findIndex((t) => t.general)
  if (gen >= 0) {
    return `${sign}${render(toks.slice(0, gen))}${generalNumber(Math.abs(value))}${render(toks.slice(gen + 1))}`
  }
  const pattern = toks
    .filter((t) => t.ch)
    .map((t) => t.ch)
    .join('')
  // Буквы шаблона вне кавычек бывают только у дат и времени.
  if (/[dmyhs]/i.test(pattern)) return formatDate(n, pattern, date1904)

  const isHolder = (t) => t.ch && /[0#?]/.test(t.ch)
  const firstH = toks.findIndex(isHolder)
  // Секция без цифр (у нуля в бухгалтерских форматах — «-») печатается как есть.
  if (firstH < 0) return render(toks)
  let lastH = toks.length - 1
  while (!isHolder(toks[lastH])) lastH -= 1
  const body = toks
    .slice(firstH, lastH + 1)
    .map((t) => t.ch ?? '')
    .join('')
  const before = render(toks.slice(0, firstH))
  const after = render(toks.slice(lastH + 1))

  let abs = Math.abs(value) * 100 ** (pattern.match(/%/g)?.length || 0)
  const exp = /E[+-]/i.exec(body)
  if (exp) {
    const frac = body.slice(0, exp.index).split('.')[1] || ''
    const [m, e] = abs.toExponential(frac.length).split('e')
    const digits = body.slice(exp.index + 2).length || 2
    const es = e.startsWith('-') ? '-' : '+'
    return `${sign}${before}${m.replace('.', ',')}E${es}${e.replace(/^[+-]/, '').padStart(digits, '0')}${after}`
  }
  const [intPat, fracPat = ''] = body.split('.')
  const minFrac = (fracPat.match(/0/g) || []).length
  const maxFrac = (fracPat.match(/[0#?]/g) || []).length
  let [ip, fp = ''] = abs.toFixed(maxFrac).split('.')
  fp = fp.replace(/0+$/, '')
  if (fp.length < minFrac) fp = fp.padEnd(minFrac, '0')
  const minInt = (intPat.match(/0/g) || []).length
  if (ip === '0' && !minInt) ip = ''
  ip = ip.padStart(minInt, '0')
  if (/[0#?],[0#?]/.test(intPat)) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const num = fp ? `${ip || '0'},${fp}` : ip || '0'
  if (sign && Number(num.replace(/\s/g, '').replace(',', '.')) === 0) sign = ''
  return `${sign}${before}${num}${after}`
}
