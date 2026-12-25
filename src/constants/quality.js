// Качество сигнала (OPC DA): как элемент схемы показывает недостоверные данные. Вид
// ЕДИНЫЙ для всех символов — значок в правом верхнем углу («?» / «!»), цвета общие;
// символ задаёт только «все положения» при плохом качестве и, при желании, свои фигуры
// качества. Провод с цветом от тега — тот же значок в середине линии.
// Вид уезжает в `view.svg` (значки + CSS), рантайм только ставит классы по привязкам
// `source: 'quality'`. Один источник для экспорта и симуляции — иначе превью разошлось
// бы с выгрузкой.
//
// Статусы по шкале OPC: 192–255 хорошее (обычный вид), 64–191 сомнительное, 0–63 плохое.
// Классы — с приставкой `animation-`: её рантайм снимает перед каждым опросом.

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
 * Цвета значка — общие для всех символов: сомнительное — янтарный, плохое — красный.
 * Серый не берём: он у «обесточено».
 */
export const QUALITY_COLORS = Object.freeze({ uncertain: '#f59e0b', bad: '#e11d48' })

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
 * Собственные теги символа, по которым судим о качестве: слоты и тег его зон. Теги
 * зависимостей (`boolSource`) не в счёт: плохое качество питающего аппарата ничего не
 * говорит о положении этого. У статичного символа (подпись) тегов нет.
 */
export function stencilQualityTags(tms, stencil, rangeTag = null) {
  if (!stencil || stencil.static) return []
  const tags = Object.values(tms?.slots || {}).filter(Boolean)
  if (rangeTag) tags.push(rangeTag)
  return [...new Set(tags.map(String))]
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

/**
 * Теги провода, по которым судим о качестве: тег, что задаёт его цвет (свой или
 * унаследованный от шины/символа). Нет цвета по тегу — качества у провода нет.
 */
export function wireQualityTags(rangeTag) {
  return rangeTag ? [String(rangeTag)] : []
}

export const CLASS_Q_MARK = 'tms-q-mark'
const markClass = (status) => `${CLASS_Q_MARK} ${CLASS_Q_MARK}-${status}`

// Значок: кружок на правом верхнем углу символа, наполовину снаружи — не закрывает рисунок.
const BADGE_R = 5
const BADGE_GLYPH = { uncertain: '?', bad: '!' }

const round2 = (v) => Number(v.toFixed(2))

/**
 * Значок статуса в точке (x, y) координат группы. `turn` — поворот вокруг этой точки:
 * им значок в повёрнутом символе возвращается к горизонтали. `stroke-width="0"`: правила
 * цвета символа красят контуры потомков, и проступило бы кольцо.
 */
function badgeSvg(status, x, y, turn = 0) {
  const [px, py] = [round2(x), round2(y)]
  const rot = turn ? ` transform="rotate(${round2(turn)} ${px} ${py})"` : ''
  return (
    `<g class="${markClass(status)}" pointer-events="none"${rot}>` +
    `<circle cx="${px}" cy="${py}" r="${BADGE_R}" fill="${QUALITY_COLORS[status]}" stroke-width="0"/>` +
    `<text x="${px}" y="${py}" font-size="8" font-weight="700" font-family="Arial, sans-serif" ` +
    `text-anchor="middle" dominant-baseline="central" fill="#ffffff">${BADGE_GLYPH[status]}</text>` +
    `</g>`
  )
}

/**
 * Точка значка в координатах рамки символа: ВИДИМЫЙ правый верхний угол повёрнутого
 * символа (угол его габарита на схеме), а не угол самой рамки — иначе значок ездил бы по
 * углам вместе с поворотом. Рамка повёрнута вокруг центра на `angle` (как в выгрузке и в
 * JointJS), поэтому угол габарита переводим обратно поворотом на −angle.
 */
function badgeAnchor(width, height, angle) {
  if (!angle) return { x: width, y: 0 }
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // Габарит повёрнутой рамки и его правый верхний угол относительно центра.
  const dx = (width * Math.abs(cos) + height * Math.abs(sin)) / 2
  const dy = -(width * Math.abs(sin) + height * Math.abs(cos)) / 2
  // Обратно в рамку: поворот на −angle.
  return {
    x: width / 2 + dx * cos + dy * sin,
    y: height / 2 - dx * sin + dy * cos,
  }
}

/**
 * Значок одного статуса для рамки символа (`width`×`height`, координаты группы символа):
 * в видимом правом верхнем углу и горизонтально при любом повороте символа. Редактор
 * символов рисует им превью статуса — разметка та же, что в выгрузке.
 *
 * @param {string} status
 * @param {{ width: number, height: number, angle?: number }} frame
 * @returns {string} SVG-разметка (пусто — рамки нет)
 */
export function qualityMarkSvg(status, { width, height, angle = 0 }) {
  if (!(width > 0) || !(height > 0)) return ''
  const { x, y } = badgeAnchor(width, height, angle)
  return badgeSvg(status, x, y, -angle)
}

/**
 * Значки всех статусов — скрыты, показывает их CSS по классу статуса на группе. Ставить
 * ПОСЛЕ рисунка символа: значок лежит поверх.
 *
 * @param {{ width: number, height: number, angle?: number }} frame
 * @returns {string} SVG-разметка (пусто — рамки нет)
 */
export function qualityMarksSvg(frame) {
  return QUALITY_STATUSES.map((status) => qualityMarkSvg(status, frame)).join('')
}

/**
 * Значки всех статусов в точке — у провода это середина линии (координаты схемы).
 *
 * @param {{ x: number, y: number } | null} point
 * @returns {string} SVG-разметка (пусто — точки нет)
 */
export function qualityMarksAtSvg(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return ''
  return QUALITY_STATUSES.map((status) => badgeSvg(status, point.x, point.y)).join('')
}

/** Пороги статусов подписью: «64–191», «0–63». */
export const QUALITY_CODES = Object.fromEntries(
  QUALITY_STATUSES.map((s) => [s, `${QUALITY_RANGES[s].min}–${QUALITY_RANGES[s].max}`])
)
/** Порог хорошего — только подписью (привязок у него нет: это обычный вид). */
export const QUALITY_GOOD_CODE = '192–255'

/**
 * CSS качества: значки и фигуры качества скрыты, класс статуса на группе показывает свои
 * (плохое прячет сомнительный значок); у символов с флагом `quality` при плохом видны все
 * положения — данные ненадёжны, конкретное положение не утверждаем.
 *
 * @param {object} [o]
 * @param {string[]} [o.positionStencils] — id символов с флагом «все положения»
 * @param {string} [o.scope] — приставка селекторов (симуляция)
 */
export function buildQualityCssRules({ positionStencils = [], scope = '' } = {}) {
  const bad = qualityClass('bad')
  const mark = (status) => `${scope}.${qualityClass(status)} > .${CLASS_Q_MARK}-${status}`
  // Фигура качества: при своём статусе и при обоих отмеченных (`any`).
  const shows = (status) =>
    [status, 'any'].map((b) => `${scope}.${qualityClass(status)} .${CLASS_Q_SHOW}-${b}`).join(', ')
  return [
    `${scope}.${CLASS_Q_MARK}, ${scope}.${CLASS_Q_SHOW} { display: none; }`,
    ...QUALITY_STATUSES.map((status) => `${mark(status)} { display: inline; }`),
    `${scope}.${bad} > .${CLASS_Q_MARK}-uncertain { display: none; }`,
    ...QUALITY_STATUSES.map((status) => `${shows(status)} { display: inline; }`),
    ...positionStencils.map(
      (id) =>
        `${scope}[data-tms-stencil="${id}"].${bad} .animation-hidden { display: initial !important; }`
    ),
  ]
}
