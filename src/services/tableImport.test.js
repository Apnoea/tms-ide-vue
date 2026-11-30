// @vitest-environment jsdom
// Чтение таблицы: книга Excel собирается здесь же минимальным набором частей (книга,
// связи, стили, общие строки, листы) — так видно, какой кусок формата за что отвечает.
import { describe, it, expect } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import {
  readTableFile,
  readXlsx,
  parseCsv,
  decodeText,
  formatNumber,
  TableFileError,
  TABLE_MAX_CELLS,
} from './tableImport'

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const R_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'

const STYLES = `<styleSheet ${NS}>
  <numFmts><numFmt numFmtId="164" formatCode="0.0&quot; кВ&quot;"/></numFmts>
  <fonts>
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFF0000"/></font>
  </fonts>
  <borders>
    <border><left/><right/><top/><bottom/></border>
    <border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border>
    <border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="medium"/></border>
  </borders>
  <cellXfs>
    <xf fontId="0" borderId="0" numFmtId="0"/>
    <xf fontId="1" borderId="2" numFmtId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf fontId="0" borderId="1" numFmtId="0"/>
    <xf fontId="0" borderId="1" numFmtId="164"><alignment horizontal="right"/></xf>
    <xf fontId="0" borderId="1" numFmtId="14"/>
  </cellXfs>
</styleSheet>`

const SHARED = `<sst ${NS}>
  <si><t>Наименование</t></si>
  <si><r><t>Сумма</t></r><r><rPr><b/></rPr><t xml:space="preserve"> итого</t></r><rPh><t>фонетика</t></rPh></si>
  <si><t>Перенос_x000D_
строки</t></si>
</sst>`

const SHEET1 = `<worksheet ${NS}>
  <sheetFormatPr defaultRowHeight="15"/>
  <cols>
    <col min="1" max="1" width="20" customWidth="1"/>
    <col min="3" max="3" width="5" hidden="1"/>
    <col min="4" max="4" width="0"/>
  </cols>
  <sheetData>
    <row r="1" ht="30">
      <c r="A1" s="1" t="s"><v>0</v></c>
      <c r="B1" s="1" t="s"><v>1</v></c>
      <c r="C1" s="1" t="inlineStr"><is><t>скрыто</t></is></c>
      <c r="D1" s="1" t="inlineStr"><is><t>скрыто шириной</t></is></c>
    </row>
    <row r="2">
      <c r="A2" s="2" t="s"><v>2</v></c>
      <c r="B2" s="2"><v>42</v></c>
    </row>
    <row r="3" hidden="1"><c r="A3" s="2" t="inlineStr"><is><t>скрытая строка</t></is></c></row>
    <row r="4">
      <c r="A4" s="3"><v>10.5</v></c>
      <c r="B4" s="4"><v>45323</v></c>
    </row>
    <row r="5"><c r="A5" s="2" t="b"><v>1</v></c><c r="B5" s="2"/></row>
    <row r="6"><c r="A6" t="d"><v>2024-03-05T00:00:00</v></c></row>
    <row r="7"><c r="A7" s="2"/><c r="B7" s="2"/></row>
  </sheetData>
  <mergeCells><mergeCell ref="A6:B6"/><mergeCell ref="A7:B7"/></mergeCells>
</worksheet>`

function workbook({ sheets, activeTab = 0, parts = {} }) {
  const entries = {
    'xl/workbook.xml': `<workbook ${NS} ${R_NS}>
      <bookViews><workbookView activeTab="${activeTab}"/></bookViews>
      <sheets>${sheets
        .map(
          (s, i) =>
            `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.hidden ? ' state="hidden"' : ''}/>`
        )
        .join('')}</sheets>
    </workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('')}</Relationships>`,
    'xl/styles.xml': STYLES,
    'xl/sharedStrings.xml': SHARED,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml])),
    ...parts,
  }
  return zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])))
}

const EMPTY_SHEET = `<worksheet ${NS}><sheetData/></worksheet>`
const cellAt = (table, r, c) => table.cells.find((x) => x.r === r && x.c === c)

describe('readXlsx', () => {
  const { table } = readXlsx(workbook({ sheets: [{ name: 'Лист1', xml: SHEET1 }] }))

  it('скрытые строки и колонки не попадают, размеры — в пикселях', () => {
    // Колонки A, B (C скрыта, у D нулевая ширина); строки 1, 2, 4, 5, 6 (3 скрыта).
    expect(table.cols).toBe(2)
    expect(table.rows).toBe(5)
    expect(table.colWidths).toEqual([140, 64])
    expect(table.rowHeights.slice(0, 2)).toEqual([40, 20])
    expect(table.cells.some((c) => c.text.startsWith('скрыт'))).toBe(false)
  })

  it('общие строки: прогоны склеиваются, фонетика и `_x000D_` не мешают', () => {
    expect(cellAt(table, 0, 1).text).toBe('Сумма итого')
    expect(cellAt(table, 1, 0).text).toBe('Перенос\nстроки')
    // Явный перенос строки печатается строками, даже без «Переносить по словам».
    expect(cellAt(table, 1, 0).wrap).toBe(true)
  })

  it('шрифт: кегль из пунктов в пиксели, жирность; цвет не переносится', () => {
    expect(cellAt(table, 0, 0)).toMatchObject({
      fontSize: 19,
      bold: true,
      align: 'center',
      valign: 'center',
      wrap: true,
    })
    expect(cellAt(table, 0, 0)).not.toHaveProperty('color')
    expect(cellAt(table, 1, 1)).toMatchObject({ fontSize: 15, bold: false })
  })

  it('«Общий» выравнивает как Excel: число вправо, текст влево, логическое по центру', () => {
    expect(cellAt(table, 1, 1)).toMatchObject({ text: '42', align: 'right', valign: 'bottom' })
    expect(cellAt(table, 1, 0).align).toBe('left')
    expect(cellAt(table, 3, 0)).toMatchObject({ text: 'ИСТИНА', align: 'center' })
  })

  it('числа — по формату ячейки: свой формат с текстом и встроенная дата', () => {
    expect(cellAt(table, 2, 0)).toMatchObject({ text: '10,5 кВ', align: 'right' })
    expect(cellAt(table, 2, 1).text).toBe('01.02.2024')
  })

  it('дата ISO (`t="d"`) — без сдвига на часовой пояс', () => {
    expect(cellAt(table, 4, 0).text).toBe('05.03.2024')
  })

  it('рамки и объединения ниже последней строки с текстом не расширяют таблицу', () => {
    // Строка 7 — только рамки и пустое объединение: лист расчерчен «на вырост».
    expect(table.rows).toBe(5)
    expect(table.borders.every((b) => b.r < 5)).toBe(true)
  })

  it('рамки: толщина по стилю линии, пустая ячейка с рамкой тоже даёт рамку', () => {
    expect(table.borders.find((b) => b.r === 0 && b.c === 0)).toMatchObject({
      top: 1,
      bottom: 2,
    })
    expect(table.borders.find((b) => b.r === 3 && b.c === 1)).toMatchObject({ left: 1, right: 1 })
  })

  it('объединение переводится в видимые индексы', () => {
    expect(table.merges).toEqual([{ r1: 4, c1: 0, r2: 4, c2: 1 }])
  })
})

describe('readXlsx: выбор листа', () => {
  const data = (text) =>
    `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`

  it('берёт активный лист, прочие с данными перечисляет', () => {
    const bytes = workbook({
      sheets: [
        { name: 'Первый', xml: data('один') },
        { name: 'Второй', xml: data('два') },
        { name: 'Пустой', xml: EMPTY_SHEET },
      ],
      activeTab: 1,
    })
    const read = readXlsx(bytes)
    expect(read.sheet).toBe('Второй')
    expect(read.table.cells[0].text).toBe('два')
    expect(read.otherSheets).toEqual(['Первый'])
  })

  it('активный пуст или скрыт — первый видимый с данными', () => {
    const bytes = workbook({
      sheets: [
        { name: 'Пустой', xml: EMPTY_SHEET },
        { name: 'Скрытый', xml: data('тайна'), hidden: true },
        { name: 'Данные', xml: data('есть') },
      ],
    })
    expect(readXlsx(bytes)).toMatchObject({ sheet: 'Данные', otherSheets: [] })
  })

  it('данных нет — таблицы нет', () => {
    expect(readXlsx(workbook({ sheets: [{ name: 'Лист1', xml: EMPTY_SHEET }] })).table).toBeNull()
  })

  it('слишком большая таблица — понятная ошибка, а не тысячи подписей', () => {
    const far = `<worksheet ${NS}><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c></row>
      <row r="${TABLE_MAX_CELLS}"><c r="B${TABLE_MAX_CELLS}" t="inlineStr"><is><t>b</t></is></c></row>
    </sheetData></worksheet>`
    expect(() => readXlsx(workbook({ sheets: [{ name: 'Л', xml: far }] }))).toThrow(TableFileError)
  })
})

describe('readTableFile', () => {
  const fileOf = (bytes, name = 'x') => ({ name, arrayBuffer: async () => bytes.buffer })

  it('старый .xls — отказ с подсказкой пересохранить', async () => {
    const xls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    await expect(readTableFile(fileOf(xls))).rejects.toThrow(/\.xls/)
  })

  it('битый zip — ошибка для пользователя', async () => {
    const bad = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])
    await expect(readTableFile(fileOf(bad))).rejects.toBeInstanceOf(TableFileError)
  })

  it('двоичный файл (картинка) — отказ, а не мусор как CSV', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
    await expect(readTableFile(fileOf(png))).rejects.toThrow(/не таблица/)
  })

  it('не zip — читается как CSV', async () => {
    const read = await readTableFile(fileOf(strToU8('а;б\n1;2')))
    expect(read).toMatchObject({ sheet: null, otherSheets: [] })
    expect(read.table.cells.map((c) => c.text)).toEqual(['а', 'б', '1', '2'])
  })
})

describe('parseCsv', () => {
  it('точка с запятой при десятичных запятых; число вправо, текст влево', () => {
    const t = parseCsv('Ячейка;Ток\nВ-21-09;4,05\nВ-21-10;12,5\n')
    expect(t.cols).toBe(2)
    expect(t.rows).toBe(3)
    expect(cellAt(t, 1, 1)).toMatchObject({ text: '4,05', align: 'right' })
    expect(cellAt(t, 1, 0)).toMatchObject({ align: 'left', fontSize: 15, bold: false })
  })

  it('кавычки держат разделитель, перенос строки и удвоенную кавычку', () => {
    const t = parseCsv('"а,б","строка 1\nстрока 2","он сказал ""да"""\nx,y,z')
    expect(cellAt(t, 0, 0).text).toBe('а,б')
    expect(cellAt(t, 0, 1)).toMatchObject({ text: 'строка 1\nстрока 2', wrap: true })
    expect(cellAt(t, 0, 2).text).toBe('он сказал "да"')
  })

  it('строка `sep=` задаёт разделитель; табуляция узнаётся сама', () => {
    expect(parseCsv('sep=,\na;b,c').cols).toBe(2)
    expect(parseCsv('a\tb\tc\n1\t2\t3').cols).toBe(3)
  })

  it('пустые края обрезаются; у CSV тонкая сетка на весь диапазон', () => {
    const t = parseCsv(';;\n;a;b\n;;c\n;;\n')
    expect([t.rows, t.cols]).toEqual([2, 2])
    expect(t.borders).toHaveLength(4)
    expect(t.borders[0]).toMatchObject({ top: 1, right: 1, bottom: 1, left: 1 })
  })

  it('без данных — null', () => {
    expect(parseCsv(';;\n\n')).toBeNull()
  })
})

describe('decodeText', () => {
  it('UTF-8, Windows-1251 (Excel «CSV») и UTF-16 с BOM', () => {
    expect(decodeText(strToU8('Привет'))).toBe('Привет')
    expect(decodeText(new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]))).toBe('Привет')
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x1f, 0x04, 0x40, 0x04]))).toBe('Пр')
  })
})

// Число — как его показывает ячейка русского Excel.
describe('formatNumber', () => {
  it('«Общий»: без шума плавающей точки, десятичная запятая', () => {
    expect(formatNumber(4.05)).toBe('4,05')
    expect(formatNumber(0.1 + 0.2)).toBe('0,3')
    expect(formatNumber(11100780)).toBe('11100780')
    // Длинный серийный номер — целиком, без потери младших разрядов.
    expect(formatNumber(123456789012)).toBe('123456789012')
  })

  it('«Общий» внутри своего формата и секция нуля без цифр', () => {
    expect(formatNumber(4.5, '[Red]General')).toBe('4,5')
    expect(formatNumber(12, '"Итого: "General')).toBe('Итого: 12')
    expect(formatNumber(0, '0;-0;-')).toBe('-')
  })

  it('фиксированные знаки, разряды, проценты, экспонента', () => {
    expect(formatNumber(4.1, '0.00')).toBe('4,10')
    expect(formatNumber(1234567.891, '#,##0.00')).toBe('1 234 567,89')
    expect(formatNumber(0.456, '0%')).toBe('46%')
    expect(formatNumber(12345, '0.00E+00')).toBe('1,23E+04')
  })

  it('текст вокруг числа и секция для отрицательных', () => {
    expect(formatNumber(10.5, '0.0" кВ"')).toBe('10,5 кВ')
    expect(formatNumber(-5, '0;(0)')).toBe('(5)')
    expect(formatNumber(-5, '0.0')).toBe('-5,0')
    expect(formatNumber(1500, '#,##0 [$₽-419]')).toBe('1 500 ₽')
  })

  it('даты и время', () => {
    expect(formatNumber(45292, 'dd.mm.yyyy')).toBe('01.01.2024')
    expect(formatNumber(45292.5, 'dd/mm/yyyy h:mm')).toBe('01.01.2024 12:00')
    expect(formatNumber(0.75, 'h:mm:ss')).toBe('18:00:00')
  })
})
