// Качество сигнала (OPC DA): как элемент схемы показывает недостоверные данные. Вид
// задаёт символ (редактор символов: метка, цвета, «все положения»), без своих настроек —
// по умолчанию; он уезжает в `view.svg` (метки + CSS), рантайм только ставит классы по
// привязкам `source: 'quality'`. Один источник для экспорта и симуляции — иначе превью
// разошлось бы с выгрузкой.
//
// Статусы по шкале OPC: 192–255 хорошее (обычный вид), 64–191 сомнительное, 0–63 плохое.
// Классы — с приставкой `animation-`: её рантайм снимает перед каждым опросом.

import { toHex6 } from './animation'

/** Особые статусы — в порядке важности: плохое перекрывает сомнительное. */
export const QUALITY_STATUSES = ['uncertain', 'bad']

export const QUALITY_LABELS = { good: 'Хорошее', uncertain: 'Сомнительное', bad: 'Плохое' }

/** Пороги OPC DA, границы включительно — как сравнивает рантайм. */
const QUALITY_RANGES = { bad: { min: 0, max: 63 }, uncertain: { min: 64, max: 191 } }

export const qualityClass = (status) => `animation-q-${status}`

/** Худший из статусов (null и хорошее ничего не меняют). */
export function worseQuality(a, b) {
  const rank = (s) => QUALITY_STATUSES.indexOf(s)
  return rank(b) > rank(a) ? b : a
}

/**
 * Цвета меток по умолчанию: сомнительное — янтарный, плохое — малиновый (ближе к
 * красному, но не цвет зоны). Серый не берём: он у «обесточено».
 */
export const QUALITY_COLORS = Object.freeze({ uncertain: '#f59e0b', bad: '#e11d48' })

/** Виды метки у символа: значок в углу, подложка во всю рамку, без метки. */
export const QUALITY_MARKS = ['badge', 'plate', 'none']

/**
 * Привязка фигуры символа к качеству (редактор символов): фигура видна только при своём
 * статусе, в любом положении — качество главнее состояния. `any` — при любом
 * недостоверном. В `shape.svg` — группа `<g class="tms-q-show tms-q-show-<привязка>">`.
 */
export const SHAPE_QUALITIES = ['uncertain', 'bad', 'any']
export const CLASS_Q_SHOW = 'tms-q-show'
export const shapeQualityClass = (binding) => `${CLASS_Q_SHOW} ${CLASS_Q_SHOW}-${binding}`

/** Видна ли фигура с привязкой `binding` при статусе `status` (null / `good` — хорошее). */
export function shapeQualityShows(binding, status) {
  if (!SHAPE_QUALITIES.includes(binding)) return true
  if (!QUALITY_STATUSES.includes(status)) return false
  return binding === 'any' || binding === status
}

/**
 * Есть ли у символа свои фигуры качества: у символа из реестра — по разметке, у
 * черновика редактора — флагом `qualityShapes`.
 */
export function hasQualityShapes(stencil) {
  if (typeof stencil?.qualityShapes === 'boolean') return stencil.qualityShapes
  return new RegExp(`\\b${CLASS_Q_SHOW}-`).test(stencil?.svgText || '')
}

/**
 * Метка символа: своя (`qualityMark` в stencil.json) или по умолчанию. Свои фигуры
 * качества — уже метка, стандартной поверх не нужно; иначе у символа с подписью-значением
 * подложка (значение остаётся видно, вся карточка в цвете), у прочих значок.
 */
export function qualityMarkOf(stencil) {
  if (QUALITY_MARKS.includes(stencil?.qualityMark)) return stencil.qualityMark
  if (hasQualityShapes(stencil)) return 'none'
  return (stencil?.slots || []).some((s) => s.type === 'Text') ? 'plate' : 'badge'
}

/** Свои цвета символа для stencil.json: только валидные, пусто — null. */
export function normalizeQualityColors(raw) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  for (const status of QUALITY_STATUSES) {
    const color = toHex6(raw[status])
    if (color) out[status] = color
  }
  return Object.keys(out).length ? out : null
}

/** Цвета меток символа: свои (`qualityColors`) поверх умолчаний. */
export function qualityColorsOf(stencil) {
  return { ...QUALITY_COLORS, ...normalizeQualityColors(stencil?.qualityColors) }
}

/**
 * Собственные теги элемента, по которым судим о качестве: слоты символа и тег его зон
 * (у провода — тег, что задаёт его цвет). Теги зависимостей (`boolSource`) не в счёт:
 * плохое качество питающего аппарата ничего не говорит о положении этого.
 */
export function qualityTagsOf(tms, rangeTag = null) {
  const tags = Object.values(tms?.slots || {}).filter(Boolean)
  if (rangeTag) tags.push(rangeTag)
  return [...new Set(tags.map(String))]
}

/**
 * То же для символа: у статичного (подпись) тегов нет, а символ без метки, без своих
 * фигур качества и без «всех положений» качество показать нечем — привязки только
 * раздули бы выгрузку.
 */
export function stencilQualityTags(tms, stencil, rangeTag = null) {
  if (!stencil || stencil.static) return []
  if (qualityMarkOf(stencil) === 'none' && !stencil.quality && !hasQualityShapes(stencil)) return []
  return qualityTagsOf(tms, rangeTag)
}

/** Привязка shape-карточки: качество тега → класс статуса. */
export function qualityBinding(tag) {
  return {
    tag,
    when: {
      source: 'quality',
      type: 'range',
      cases: QUALITY_STATUSES.map((status) => ({
        ...QUALITY_RANGES[status],
        apply: { addClass: qualityClass(status) },
      })),
    },
  }
}

/**
 * То же для multi-карточки: её обработчик рантайма читает только `multiCondition`, а у
 * него одно `apply` — поэтому по привязке на статус.
 */
export function qualityMultiBindings(tag) {
  return QUALITY_STATUSES.map((status) => ({
    multiCondition: {
      expression: 'c',
      conditions: [
        {
          id: 'c',
          tag,
          source: 'quality',
          when: { type: 'range', cases: [{ ...QUALITY_RANGES[status] }] },
        },
      ],
      apply: { addClass: qualityClass(status) },
    },
  }))
}

export const CLASS_Q_MARK = 'tms-q-mark'
const markClass = (status) => `${CLASS_Q_MARK} ${CLASS_Q_MARK}-${status}`
// Подложка — поверх рисунка с наложением «умножение»: у карточек значения свой
// непрозрачный фон во всю рамку, и под ним подложку не было бы видно; умножение красит
// светлый фон, а тёмный текст оставляет чётким.
const CLASS_Q_PLATE = 'tms-q-plate'

// Значок: кружок на правом верхнем углу рамки, наполовину снаружи — не закрывает рисунок.
const BADGE_R = 5
const BADGE_GLYPH = { uncertain: '?', bad: '!' }

/**
 * Метка одного статуса для рамки символа (`width`×`height`, координаты группы символа).
 * Значок с поворотом символа не крутится: знак остаётся читаемым. `stroke-width="0"`:
 * правила цвета символа красят контуры потомков, и проступило бы кольцо. Редактор
 * символов рисует ей превью статуса — разметка та же, что в выгрузке.
 *
 * @param {string} status
 * @param {{ width: number, height: number, angle?: number, kind: string, color: string }} o
 * @returns {string} SVG-разметка (пусто — метки нет)
 */
export function qualityMarkSvg(status, { width, height, angle = 0, kind, color }) {
  if (kind === 'none' || !(width > 0) || !(height > 0)) return ''
  if (kind === 'plate') {
    return (
      `<rect class="${markClass(status)} ${CLASS_Q_PLATE}" width="${width}" height="${height}" ` +
      `rx="2" fill="${color}" fill-opacity="0.35" stroke-width="0" pointer-events="none"/>`
    )
  }
  const turn = angle ? ` transform="rotate(${-angle} ${width} 0)"` : ''
  return (
    `<g class="${markClass(status)}" pointer-events="none"${turn}>` +
    `<circle cx="${width}" cy="0" r="${BADGE_R}" fill="${color}" stroke-width="0"/>` +
    `<text x="${width}" y="0" font-size="8" font-weight="700" font-family="Arial, sans-serif" ` +
    `text-anchor="middle" dominant-baseline="central" fill="#ffffff">${BADGE_GLYPH[status]}</text>` +
    `</g>`
  )
}

/**
 * Метки всех статусов — скрыты, показывает их CSS по классу статуса на группе. Ставить
 * ПОСЛЕ рисунка символа: и значок, и подложка лежат поверх.
 *
 * @param {{ width: number, height: number, angle?: number, kind: string, colors: object }} o
 * @returns {string} SVG-разметка (пусто — меток нет)
 */
export function qualityMarksSvg({ colors, ...frame }) {
  return QUALITY_STATUSES.map((status) =>
    qualityMarkSvg(status, { ...frame, color: colors[status] })
  ).join('')
}

/** Пороги статусов подписью: «64–191», «0–63». */
export const QUALITY_CODES = Object.fromEntries(
  QUALITY_STATUSES.map((s) => [s, `${QUALITY_RANGES[s].min}–${QUALITY_RANGES[s].max}`])
)
/** Порог хорошего — только подписью (привязок у него нет: это обычный вид). */
export const QUALITY_GOOD_CODE = '192–255'

/**
 * CSS качества: метки и фигуры качества скрыты, класс статуса на группе показывает свои
 * (плохое прячет сомнительную метку); у символов с флагом `quality` при плохом видны все
 * положения — данные ненадёжны, конкретное положение не утверждаем; провода при плохом —
 * пунктиром.
 *
 * @param {object} [o]
 * @param {string[]} [o.positionStencils] — id символов с флагом «все положения»
 * @param {string} [o.scope] — приставка селекторов (симуляция)
 * @param {(cls: string) => string[]} [o.wireLine] — селекторы линии провода с классом
 *   статуса `cls`: в выгрузке это `path` с классом, в живом DOM — линия JointJS
 */
export function buildQualityCssRules({
  positionStencils = [],
  scope = '',
  wireLine = (cls) => [`.${cls}.tms-wire-line`, `.${cls} > .tms-wire-line`],
} = {}) {
  const bad = qualityClass('bad')
  const mark = (status) => `${scope}.${qualityClass(status)} > .${CLASS_Q_MARK}-${status}`
  // Фигура качества: при своём статусе и при обоих отмеченных (`any`).
  const shows = (status) =>
    [status, 'any'].map((b) => `${scope}.${qualityClass(status)} .${CLASS_Q_SHOW}-${b}`).join(', ')
  return [
    `${scope}.${CLASS_Q_MARK}, ${scope}.${CLASS_Q_SHOW} { display: none; }`,
    `${scope}.${CLASS_Q_PLATE} { mix-blend-mode: multiply; }`,
    ...QUALITY_STATUSES.map((status) => `${mark(status)} { display: inline; }`),
    `${scope}.${bad} > .${CLASS_Q_MARK}-uncertain { display: none; }`,
    ...QUALITY_STATUSES.map((status) => `${shows(status)} { display: inline; }`),
    ...positionStencils.map(
      (id) =>
        `${scope}[data-tms-stencil="${id}"].${bad} .animation-hidden { display: initial !important; }`
    ),
    `${wireLine(bad)
      .map((s) => `${scope}${s}`)
      .join(', ')} { stroke-dasharray: 6 4; }`,
  ]
}
