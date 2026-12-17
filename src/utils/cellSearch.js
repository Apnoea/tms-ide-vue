import { boolSourceTags, normalizeBoolSource } from './boolSource'

/**
 * Все привязанные теги payload'а: слоты, rangeSource.tag, boolSource
 * (text/navigation/params — не теги). Принимает СЫРОЙ tms, поэтому работает и с
 * plain-объектами exporter'а. Новое tag-поле добавляется здесь и в `renameTmsTags` —
 * поиск, detailTags и замена в привязках читают отсюда.
 *
 * @param {object} tms
 * @returns {string[]}
 */
export function getCellTagsFromTms(tms) {
  if (!tms) return []
  const tags = []
  if (tms.slots) {
    for (const v of Object.values(tms.slots)) {
      if (v) tags.push(String(v))
    }
  }
  if (tms.rangeSource?.tag) tags.push(tms.rangeSource.tag)
  for (const t of boolSourceTags(tms.boolSource)) if (t) tags.push(t)
  return tags
}

/**
 * Переименовать теги в привязках payload'а — те же поля, что у `getCellTagsFromTms`.
 * Возвращает новый tms и число изменённых привязок либо null, если менять нечего.
 *
 * @param {object} tms
 * @param {(tag: string) => string} rename
 * @returns {{ tms: object, changed: number } | null}
 */
export function renameTmsTags(tms, rename) {
  if (!tms) return null
  let changed = 0
  const swap = (tag) => {
    const next = rename(tag)
    if (next !== tag) changed++
    return next
  }
  const next = { ...tms }
  if (tms.slots) {
    next.slots = Object.fromEntries(
      Object.entries(tms.slots).map(([key, tag]) => [key, tag ? swap(String(tag)) : tag])
    )
  }
  if (tms.rangeSource?.tag)
    next.rangeSource = { ...tms.rangeSource, tag: swap(tms.rangeSource.tag) }
  if (tms.boolSource) {
    const { groups } = normalizeBoolSource(tms.boolSource)
    // Два старых тега могли стать одним — внутри группы тег уникален.
    next.boolSource = { ...tms.boolSource, groups: groups.map((g) => [...new Set(g.map(swap))]) }
  }
  return changed ? { tms: next, changed } : null
}

/** То же для JointJS-ячейки. */
export function getCellTags(cell) {
  return getCellTagsFromTms(cell.get('tms') || {})
}

/** Exact-match: содержит ли ячейка/линк указанный тег в любом из tag-полей. */
export function cellHasTag(cell, tag) {
  if (!tag) return false
  return getCellTags(cell).includes(tag)
}

/**
 * Строки для Ctrl+F: теги, navigation, правимые подписи символа (`tms.params` —
 * их вписывает автор, и на схеме видно именно их) и текст подписи-разметки
 * (`tms.shape.text`).
 */
export function getCellSearchStrings(cell) {
  const tms = cell.get('tms') || {}
  const strings = getCellTags(cell)
  if (tms.shape?.text) strings.push(String(tms.shape.text))
  if (tms.navigation) strings.push(String(tms.navigation))
  for (const v of Object.values(tms.params || {})) if (v) strings.push(String(v))
  return strings
}

// id элемента в выгрузке: `animation-<stencilId>-<animId>` (у части символа — с хвостом
// `.value`, `.true`) или `animation-wire-<shortId>`. animId/shortId — начало JointJS-id
// (exporter.uniqueShortId: первый сегмент UUID, при совпадении — длиннее; у ячейки из чужого
// архива id бывает и не UUID — поэтому до точки или пробела, а не только hex). Маска символа —
// `[a-z0-9_]`, без дефиса, поэтому первый дефис после неё отделяет id. Не с начала строки:
// вставленный целиком заголовок окна рантайма — «Выключатель · animation-…».
const EXPORT_ID_RE = /animation-([a-z0-9_]+)-([^.\s]+)/
const WIRE_KEY = 'wire'
// Голый id — от первого сегмента UUID целиком: короче совпадёт половина схемы.
const BARE_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f-]*)?$/

/**
 * Запрос — id элемента схемы? Его оператор видит в рантайме (заголовок окна свойств) и
 * передаёт наладчику; IDE показывает тот же id в инспекторе. → `{ kind, idPrefix }`, где
 * kind — id символа, `'wire'` или null (голый id без префикса), либо null — не id.
 *
 * @param {string} queryLower
 */
function parseExportIdQuery(queryLower) {
  const m = EXPORT_ID_RE.exec(queryLower)
  if (m) return { kind: m[1], idPrefix: m[2] }
  if (BARE_ID_RE.test(queryLower)) return { kind: null, idPrefix: queryLower }
  return null
}

function matchesExportId(cell, { kind, idPrefix }) {
  if (!String(cell.id).toLowerCase().startsWith(idPrefix)) return false
  if (!kind) return true
  if (kind === WIRE_KEY) return !!cell.isLink?.()
  return cell.get('tms')?.stencilId === kind
}

/** @param {string} queryLower — lower-case запрос (нормализует вызывающий, один раз) */
export function cellMatchesQuery(cell, queryLower) {
  if (!queryLower) return false
  const strings = getCellSearchStrings(cell)
  for (const s of strings) {
    if (s.toLowerCase().includes(queryLower)) return true
  }
  const idQuery = parseExportIdQuery(queryLower)
  return !!idQuery && matchesExportId(cell, idQuery)
}
