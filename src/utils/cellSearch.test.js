import { describe, it, expect } from 'vitest'
import {
  getCellSearchStrings,
  getCellTags,
  getCellTagsFromTms,
  cellHasTag,
  cellMatchesQuery,
  renameTmsTags,
} from './cellSearch'

// Минимальный fake-cell с методом get, имитирующий JointJS API.
function makeCell(tms) {
  return {
    get(key) {
      return key === 'tms' ? tms : undefined
    },
  }
}

describe('getCellSearchStrings', () => {
  it('собирает все теги из slots', () => {
    const cell = makeCell({
      slots: { onoff: 'PS031VK001.ONOFF', alr: 'PS031VK001.ALR' },
    })
    const strings = getCellSearchStrings(cell)
    expect(strings).toContain('PS031VK001.ONOFF')
    expect(strings).toContain('PS031VK001.ALR')
  })

  it('подхватывает rangeSource.tag и boolSource', () => {
    const cell = makeCell({
      rangeSource: { tag: 'PS031TN001.U' },
      boolSource: { groups: [['ОБЩИЙ.ONOFF', 'LOCAL.ONOFF']] },
    })
    const strings = getCellSearchStrings(cell)
    expect(strings).toEqual(expect.arrayContaining(['PS031TN001.U', 'ОБЩИЙ.ONOFF', 'LOCAL.ONOFF']))
  })

  it('подхватывает правимые подписи символа (tms.params)', () => {
    // Их вписывает автор от руки, и на схеме видно именно их — искать «Ua»
    // логичнее, чем помнить тег.
    const cell = makeCell({ stencilId: 'cell_value', params: { p1: 'Ua', p2: 'кВ' } })
    expect(getCellSearchStrings(cell)).toEqual(expect.arrayContaining(['Ua', 'кВ']))
    expect(cellMatchesQuery(cell, 'ua')).toBe(true)
    // В tag-поля они не попадают: подпись не сигнал (иначе highlight по тегу
    // подсветил бы ячейку по её же надписи).
    expect(getCellTags(cell)).toEqual([])
  })

  it('подхватывает текст подписи-разметки (фигура)', () => {
    // Надпись на схеме ищется так же, как теги: ищущий не обязан знать, что перед
    // ним фигура, а не символ.
    const cell = makeCell({ shape: { type: 'text', x: 0, y: 0, text: 'ГПП-3 ЗРУ 6кВ' } })
    expect(getCellSearchStrings(cell)).toContain('ГПП-3 ЗРУ 6кВ')
    expect(cellMatchesQuery(cell, 'зру')).toBe(true)
    // Тегов у разметки нет — в tag-поля её текст не попадает.
    expect(getCellTags(cell)).toEqual([])
  })

  it('подхватывает navigation (целевая view)', () => {
    const cell = makeCell({ navigation: 'view_substation_a' })
    expect(getCellSearchStrings(cell)).toContain('view_substation_a')
  })

  it('пропускает пустые/null значения слотов', () => {
    const cell = makeCell({ slots: { a: null, b: '', c: 'X' } })
    expect(getCellSearchStrings(cell)).toEqual(['X'])
  })

  it('без tms возвращает []', () => {
    const cell = { get: () => undefined }
    expect(getCellSearchStrings(cell)).toEqual([])
  })
})

describe('cellMatchesQuery', () => {
  it('substring match, case-insensitive', () => {
    const cell = makeCell({ slots: { onoff: 'PS031VK001.ONOFF' } })
    expect(cellMatchesQuery(cell, 'ps031')).toBe(true)
    expect(cellMatchesQuery(cell, 'vk001')).toBe(true)
    expect(cellMatchesQuery(cell, 'onoff')).toBe(true)
    expect(cellMatchesQuery(cell, 'xxx')).toBe(false)
  })

  it('пустой query — false', () => {
    const cell = makeCell({ slots: { onoff: 'X' } })
    expect(cellMatchesQuery(cell, '')).toBe(false)
  })

  it('матчит по тексту подписи-разметки', () => {
    const cell = makeCell({ shape: { type: 'text', x: 0, y: 0, text: 'Фидер №3' } })
    expect(cellMatchesQuery(cell, 'фидер')).toBe(true)
  })

  // Id из рантайма (заголовок окна свойств): наладчик ищет элемент, о котором сказал
  // оператор. Конец id — начало JointJS-id ячейки, при совпадении первых сегментов — длиннее.
  describe('id элемента в выгрузке', () => {
    const ID = 'e631a518-4b2c-4d1e-9f00-123456789abc'
    const qw = { ...makeCell({ stencilId: 'cell_qw' }), id: ID }
    const wire = { ...makeCell({}), id: ID, isLink: () => true }

    it('символ — по id, с хвостом части символа и удлинённым при совпадении', () => {
      expect(cellMatchesQuery(qw, 'animation-cell_qw-e631a518')).toBe(true)
      expect(cellMatchesQuery(qw, 'animation-cell_qw-e631a518.true')).toBe(true)
      expect(cellMatchesQuery(qw, 'animation-cell_qw-e631a518-4b2c')).toBe(true)
      // Другой символ, другой id, провод с тем же id
      expect(cellMatchesQuery(qw, 'animation-cell_qk-e631a518')).toBe(false)
      expect(cellMatchesQuery(qw, 'animation-cell_qw-e631a519')).toBe(false)
      expect(cellMatchesQuery(qw, 'animation-wire-e631a518')).toBe(false)
    })

    it('заголовок окна рантайма целиком и id не из UUID', () => {
      expect(cellMatchesQuery(qw, 'выключатель · animation-cell_qw-e631a518')).toBe(true)
      // id из чужого архива: берётся целиком, а не hex-начало «ce»
      const custom = { ...makeCell({ stencilId: 'cell_qw' }), id: 'Cell1' }
      const other = { ...makeCell({ stencilId: 'cell_qw' }), id: 'ce77aa00-0000' }
      expect(cellMatchesQuery(custom, 'animation-cell_qw-cell1')).toBe(true)
      expect(cellMatchesQuery(other, 'animation-cell_qw-cell1')).toBe(false)
    })

    it('провод — по animation-wire-…', () => {
      expect(cellMatchesQuery(wire, 'animation-wire-e631a518')).toBe(true)
      expect(cellMatchesQuery(wire, 'animation-cell_qw-e631a518')).toBe(false)
    })

    it('голый id — от первого сегмента UUID, короче не ищем', () => {
      expect(cellMatchesQuery(qw, 'e631a518')).toBe(true)
      expect(cellMatchesQuery(wire, 'e631a518-4b2c')).toBe(true)
      expect(cellMatchesQuery(qw, 'e631a5')).toBe(false)
    })
  })
})

describe('getCellTags / cellHasTag', () => {
  it('собирает все привязанные теги (slots + диапазоны + boolSource)', () => {
    const cell = makeCell({
      slots: { onoff: 'A.ONOFF', value_text: 'A.IA' },
      rangeSource: { tag: 'A.U' },
      boolSource: { groups: [['B.ONOFF', 'C.ONOFF']] },
    })
    expect(getCellTags(cell).sort()).toEqual(
      ['A.IA', 'A.ONOFF', 'A.U', 'B.ONOFF', 'C.ONOFF'].sort()
    )
  })

  it('text / navigation НЕ попадают в теги', () => {
    const cell = makeCell({ text: 'СШ-110', navigation: 'view_other' })
    expect(getCellTags(cell)).toEqual([])
  })

  it('cellHasTag exact-match по любому tag-полю', () => {
    const cell = makeCell({
      slots: { onoff: 'A.ONOFF' },
      boolSource: { groups: [['B.ONOFF']] },
    })
    expect(cellHasTag(cell, 'A.ONOFF')).toBe(true)
    expect(cellHasTag(cell, 'B.ONOFF')).toBe(true)
    expect(cellHasTag(cell, 'A')).toBe(false) // не substring
    expect(cellHasTag(cell, 'X.ONOFF')).toBe(false)
    expect(cellHasTag(cell, '')).toBe(false)
  })
})

describe('getCellTagsFromTms', () => {
  it('принимает сырой tms-объект без cell-обёртки', () => {
    const tms = {
      slots: { onoff: 'X.ONOFF' },
      rangeSource: { tag: 'V.U' },
      boolSource: { groups: [['S1', 'S2']] },
    }
    expect(getCellTagsFromTms(tms)).toEqual(['X.ONOFF', 'V.U', 'S1', 'S2'])
  })

  it('null / undefined / пустой объект → []', () => {
    expect(getCellTagsFromTms(null)).toEqual([])
    expect(getCellTagsFromTms(undefined)).toEqual([])
    expect(getCellTagsFromTms({})).toEqual([])
  })

  it('пустые значения в slots / boolSource фильтруются', () => {
    expect(
      getCellTagsFromTms({
        slots: { a: 'A', b: '', c: null },
        boolSource: { groups: [['X', '', 'Y']] },
      })
    ).toEqual(['A', 'X', 'Y'])
  })

  it('getCellTags — однострочная обёртка над getCellTagsFromTms', () => {
    const cell = makeCell({ slots: { onoff: 'A' } })
    expect(getCellTags(cell)).toEqual(getCellTagsFromTms(cell.get('tms')))
  })
})

describe('renameTmsTags', () => {
  const up = (t) => t.replace('old.', 'new.')

  it('переименовывает те же поля, что читает getCellTagsFromTms', () => {
    const tms = {
      stencilId: 'cell_qw',
      slots: { onoff: 'old.ONOFF', range: 'old.U', value_text: '' },
      rangeSource: { tag: 'old.I', ranges: [{ min: 0, color: '#f00' }] },
      boolSource: { groups: [['old.A', 'x.B'], ['old.C']] },
      params: { p1: 'old.подпись' },
      navigation: 'old.view',
    }
    const res = renameTmsTags(tms, up)
    expect(res.changed).toBe(5)
    expect(getCellTagsFromTms(res.tms)).toEqual(getCellTagsFromTms(tms).map(up))
    // Подписи и навигация — не теги, остальные поля едут как есть.
    expect(res.tms.params).toEqual({ p1: 'old.подпись' })
    expect(res.tms.navigation).toBe('old.view')
    expect(res.tms.rangeSource.ranges).toBe(tms.rangeSource.ranges)
    expect(res.tms.slots.value_text).toBe('')
    // Исходник не мутируется.
    expect(tms.slots.onoff).toBe('old.ONOFF')
  })

  it('два тега группы, ставшие одним, не дублируются', () => {
    const res = renameTmsTags({ boolSource: { groups: [['A.1', 'B.1']] } }, (t) =>
      t.replace(/^[AB]\./, 'C.')
    )
    expect(res.tms.boolSource.groups).toEqual([['C.1']])
  })

  it('менять нечего / нет tms → null', () => {
    expect(renameTmsTags({ slots: { onoff: 'x.ONOFF' } }, up)).toBeNull()
    expect(renameTmsTags(null, up)).toBeNull()
  })
})
