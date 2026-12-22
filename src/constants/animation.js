/**
 * Цвета, которые получают новые строки диапазонов, — по порядку, до первого свободного.
 * Палитра Tailwind 500 (emerald/amber/red); зелёный намеренно не primary темы (cyan),
 * чтобы UI-акценты не путались с состоянием схемы.
 */
export const RANGE_COLOR_PRESETS = ['#10b981', '#f59e0b', '#ef4444']

/**
 * Класс перекраса по цвету строки диапазона. Ключ — сам цвет, поэтому правило одно на
 * цвет и переиспользуется всеми элементами, где он выбран (в отличие от класса на
 * элемент — тот раздувал бы `<style>` пропорционально схеме).
 *
 * `#` и прочее вне [a-z0-9] выкидываем: значение уезжает в CSS-селектор.
 */
export const RANGE_COLOR_PREFIX = 'animation-c-'
export function rangeColorClass(color) {
  const safe = String(color || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  return safe ? `${RANGE_COLOR_PREFIX}${safe}` : ''
}

/** Цвет строки диапазона; пустая строка = цвета нет (такая строка нигде не красит). */
export function rangeRowColor(row) {
  return cssColor(row?.color) || ''
}

// «Выключено»: slate-500, тот же уровень насыщенности, что у палитры диапазонов.
// Красит контуры серым поверх цветов диапазонов — правило объявляется ПОСЛЕ них (каскад).
// Не opacity: результат предсказуем независимо от родительских fill/stroke.
// Наружу отдаём не hex, а готовые правила из buildRangeCssRules.
const ANIMATION_OFF_COLOR = '#64748b'

// Class-name'ы wire-protocol'а (классы диапазонов уже есть ключами выше).
/**
 * Знаков после запятой у text-анимации: уезжает в `output.decimals` карточки,
 * формат считает рантайм. Дефолт пишем ВСЕГДА — без поля рантайм берёт свои 4
 * знака, и вид схемы меняется.
 */
export const VALUE_DECIMALS_DEFAULT = 2

export function resolveValueDecimals(tms = null) {
  return Number.isFinite(tms?.decimals) ? tms.decimals : VALUE_DECIMALS_DEFAULT
}

export const CLASS_OFF = 'animation-off'
export const CLASS_HIDDEN = 'animation-hidden'

// Перекрас символа по состоянию (stateColors): рантайм вешает класс на outer,
// CSS красит потомков. Класс несёт stencilId — глобально уникален, поэтому
// селектору не нужен data-tms-stencil (в живом DOM симуляции его нет).
export const STATE_COLOR_PREFIX = 'animation-color-'
export function stateColorClass(stencilId, key) {
  return `${STATE_COLOR_PREFIX}${stencilId}-${key}`
}

// Opt-in заливка для state-color: маркер ставит serializeSvg на замкнутые фигуры
// (rect/circle/polygon) — иначе линии и hit-area залились бы «блобом». Из них красим
// только фигуры без своей заливки (`fill="none"`): свою заливку автор включил
// руками, и цвет состояния её не перебивает. См. takesStateFill.
export const STATE_FILL_CLASS = 'tms-state-fill'

// Opt-in заливка по диапазонам/off: тело шины, точка свободного конца и наконечник провода.
// Ставится и в экспортном SVG, и в живом DOM: иначе симуляция расходится с view.svg.
export const RANGE_FILL_CLASS = 'tms-range-fill'

// Фигура держит свой цвет: правила цвета состояния, зон и обесточивания её не красят.
// Ставится на фигуры качества символа — качество главнее состояния (constants/quality).
export const KEEP_COLOR_CLASS = 'tms-keep-color'
const recolored = `*:not(text):not(.${KEEP_COLOR_CLASS})`

/** stateColors[key] → { stroke, fill }: строка = только контур, объект = оба. */
export function normalizeStateColor(value) {
  if (!value) return { stroke: '', fill: '' }
  if (typeof value === 'string') return { stroke: value, fill: '' }
  return { stroke: value.stroke || '', fill: value.fill || '' }
}

// Ключ состояния и цвет уезжают в CSS-селектор и CSS-значение экспортного view.svg
// (внутри CDATA), а stateColors импортированного символа — чужой json: `}` в ключе
// или `; }` в цвете сломали бы весь <style> или подсунули своё правило. Редактор
// генерирует ключи сам (s1/true/false) и цвет пикером, так что маски отсекают только
// подделку. Цвет — hex или CSS-имя, ничего экзотичнее нам не нужно.
export const STATE_KEY_RE = /^[A-Za-z0-9_-]+$/
const CSS_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)$/
/** Цвет или '' — та же маска для CSS состояний и для стиля фигур из чужого архива. */
export const cssColor = (v) => (CSS_COLOR_RE.test(v) ? v : '')

/**
 * Hex-цвет в виде `#rrggbb` (короткая запись разворачивается, регистр нижний) либо null.
 * Палитра отдаёт только такую запись, а новые фигуры рисуются с `#000`: сравнивать цвета
 * («разные» в мультиселекте) можно только после приведения.
 */
export function toHex6(value) {
  const v = String(value || '').trim()
  const hash = v.startsWith('#') ? v : `#${v}`
  if (/^#[0-9a-fA-F]{6}$/.test(hash)) return hash.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(hash)) {
    return ('#' + [...hash.slice(1)].map((c) => c + c).join('')).toLowerCase()
  }
  return null
}

/**
 * Сброс обводки у подписей внутри перекрашенного элемента. Цвет глифов текста — это
 * `fill`, обводки у него нет, а `stroke` НАСЛЕДУЕТСЯ от группы: без сброса подпись
 * обводится контуром состояния (`*:not(text)` от наследования не спасает — оно
 * исключает только прямое применение).
 */
const textStrokeReset = (sel) => `${sel} text { stroke: none !important; }`

/**
 * CSS перекраса по состоянию — один источник для экспорта (scope '') и симуляции
 * (scope '.tms-simulating '). `:not(.animation-off)` — обесточивание бьёт цвет
 * состояния. Про scope/strokeExtra см. buildRangeCssRules.
 *
 * @param {Array<{id:string, stateColors?:Object}>} stencils
 */
export function buildStateColorCssRules(stencils, { scope = '', strokeExtra = '' } = {}) {
  const rules = []
  for (const s of stencils || []) {
    const colors = s.stateColors
    if (!colors) continue
    for (const [key, value] of Object.entries(colors)) {
      if (!STATE_KEY_RE.test(key)) continue
      const norm = normalizeStateColor(value)
      const stroke = cssColor(norm.stroke)
      const fill = cssColor(norm.fill)
      const sel = `${scope}.${stateColorClass(s.id, key)}:not(.${CLASS_OFF})`
      if (stroke)
        rules.push(
          `${sel}, ${sel} ${recolored}${strokeExtra} { stroke: ${stroke} !important; }`,
          textStrokeReset(sel)
        )
      // Фильтр по атрибуту, а не только по маркеру: маркер стоит и на залитых фигурах
      // (он про геометрию), в том числе в уже сохранённых символах и наборах.
      if (fill) {
        const own = `.${STATE_FILL_CLASS}[fill="none"]`
        rules.push(`${sel} ${own}, ${sel}${own} { fill: ${fill} !important; }`)
      }
    }
  }
  return rules
}

/**
 * CSS диапазонов/off для outer-g: stroke у потомков кроме text + opt-in fill; off
 * идёт ПОСЛЕ них и перебивает его каскадом. Один источник для экспорта и
 * симуляции — иначе превью расходится с view.svg. `!important` перебивает inline
 * presentation-атрибуты фигур.
 *
 * @param {object} [opts]
 * @param {string} [opts.scope] — префикс селектора ('.tms-simulating ' для превью)
 * @param {string} [opts.strokeExtra] — доп. `:not(...)` для живого DOM
 *        (joint-wrapper / hit-area), которых в экспортном SVG нет
 */
export function buildRangeCssRules(colors = [], { scope = '', strokeExtra = '' } = {}) {
  const rules = []
  const paint = (cls, hex) => {
    rules.push(
      `${scope}.${cls}, ${scope}.${cls} ${recolored}${strokeExtra} { stroke: ${hex} !important; }`,
      textStrokeReset(`${scope}.${cls}`),
      `${scope}.${cls} .${RANGE_FILL_CLASS}, ${scope}.${cls}.${RANGE_FILL_CLASS} { fill: ${hex} !important; }`
    )
  }
  // Правило на КАЖДЫЙ использованный цвет (дубли схлопываем): состав задаёт схема, а не
  // фиксированная палитра. Цвет чистим — он уезжает в CSS-значение внутри CDATA.
  for (const raw of new Set(colors)) {
    const hex = cssColor(raw)
    const cls = rangeColorClass(hex)
    if (hex && cls) paint(cls, hex)
  }
  paint(CLASS_OFF, ANIMATION_OFF_COLOR)
  return rules
}
