/**
 * Модель редактора символов: черновик (мета, примитивы, порты, анимация состояния),
 * операции над ним и сборка артефактов. Только состояние и чистая логика — жесты и
 * DOM держит компонент StencilEditor.
 *
 * Синглтон: один черновик на стол и панель свойств (`createStencilEditor` — фабрика
 * для тестов). Вход — `reset()` для нового символа, `loadStencil()` для правки.
 */
import { computed, reactive, ref } from 'vue'
import { reorderIds } from '../utils/zOrder'
import { snapToGrid } from '../utils/grid'
import { cleanRangeRows, editRanges, newRangeRow, withZeroStart } from '../utils/rangeRows'
import { RANGE_SLOT } from '../constants/ids'
import { nextStencilId, stateSlotOf } from '../stencils/registry'
import {
  translateShape,
  shapeBounds,
  shapesBounds,
  rotateShape90,
  flipShape,
} from '../utils/shapeSvg'
import {
  BOX_GRID,
  serializeSvg,
  buildStencilJson,
  contentBox,
  cropToContent,
  parseStencilSvg,
  portSeqFrom,
  shapeStateKeys,
  joinStateKeys,
} from '../utils/stencilSvg'
import { normalizeStateColor } from '../constants/animation'
import { normalizeDomains } from '../constants/domains'
import { QUALITY_MARKS, normalizeQualityColors, qualityMarkOf } from '../constants/quality'

export const SHAPE_GRID = 1
export const PORT_GRID = 5
// Шаг габарита символа — один на обрезку, поля размера и проверку черновика.
export { BOX_GRID }

// Слот-драйвер внутренней анимации: булев режим → ключ `onoff`, режим
// «по значению» → ключ `value` (тег, значение которого выбирает состояние).
// Обесточивание и цвет по диапазонам задаёт холст, в символе их нет.
const boolSlot = () => ({ key: 'onoff' })
const valueSlot = () => ({ key: 'value' })

// Пресет подписей состояний КА (СТО 56947007, табл. 6–8). Ключ (`key`) стабилен и
// идёт в суффикс группы `data-anim-suffix=".on"`; код (значение тега) проектно-зависим,
// его вписывает автор и в суффикс он не входит.
export const STATE_PRESETS = [
  { key: 'on', label: 'Включен' },
  { key: 'off', label: 'Отключен' },
  { key: 'intermediate', label: 'Промежуточное' },
  { key: 'invalid', label: 'Недостоверно' },
  { key: 'fault', label: 'Неисправность' },
]
// Быстрый шаблон «Сигнал положения» — 4 состояния. «Неисправность» не входит: её
// триггерит рантайм по таймауту, а не значение тега.
const POSITION_SIGNAL_KEYS = ['on', 'off', 'intermediate', 'invalid']

// Инкрементный id для v-for и выделения; в stencil.json и shape.svg внутренние id не
// попадают.
let seq = 0
const nextId = () => `s${++seq}`

export function createStencilEditor() {
  // `stateful` — мастер-тумблер анимации: выключен = в json нет slots и
  // animationTemplate; включён — режим задаёт `stateMode`.
  const meta = reactive({
    id: '',
    label: '',
    category: '',
    // Области применения (см. constants/domains) — фильтр палитры, не подкатегории.
    domains: [],
    width: 40,
    height: 40,
    noRotate: false,
    noFlip: false,
    // При плохом качестве сигнала показывать все положения (выключатели): данные не
    // подтверждают конкретное.
    quality: false,
    // Метка качества символа: '' — по умолчанию (подложка у карточки значения, иначе
    // значок), 'badge' | 'plate' | 'none' — своя. constants/quality.
    qualityMark: '',
    // Свои цвета меток качества поверх умолчаний: { uncertain?, bad? } или null.
    qualityColors: null,
    stateful: false,
    stateMode: 'boolean', // 'boolean' | 'value'
    stateSlot: boolSlot(),
    // Режим «по значению»: [{ key (стабильный, → суффикс), label, code }].
    states: [],
    // Цвет перекраса ВСЕГО символа по состоянию: { <ключ состояния>: '#rrggbb' }; ключи
    // булева — 'true'/'false', режима значения — key из states. Пусто = состояние
    // меняет только видимость. Обесточивание с холста бьёт этот цвет.
    stateColors: {},
    // Зоны диапазонов [{ min, max, color }] НЕЗАВИСИМЫ от состояний: символ разом
    // показывает положение по своему слоту и красится по числу другого тега. Тег зон
    // привязывают на холсте (слот `range`), здесь — только границы и цвета.
    ranges: [],
    // Символ программный (`locked` в определении): в редакторе доступны только зоны.
    locked: false,
    // Сколько имён портов выдано. Имя — ВЕЧНЫЙ ключ: за него держится провод и оно
    // уезжает в `data-tms-meta`, поэтому имена не переиспользуются.
    portSeq: 0,
  })
  const shapes = ref([])
  const ports = ref([])
  const tool = ref('select') // 'select' | 'rect' | 'line' | 'circle' | 'polyline' | 'port'
  // Выделение множественное (клик, Ctrl+клик, лассо).
  const selectedIds = ref([])
  // Порты выделяются СВОИМ списком: у них нет ни свойств, ни порядка наложения, ни
  // копирования. Выделения взаимно исключающие — Del всегда однозначен.
  const selectedPortIds = ref([])
  const selectedPortSet = computed(() => new Set(selectedPortIds.value))
  const selectedSet = computed(() => new Set(selectedIds.value))
  // «Ровно одна» — гейт ручек ресайза и полей геометрии/текста. При N>1 null.
  const selectedId = computed(() => (selectedIds.value.length === 1 ? selectedIds.value[0] : null))
  // Превью состояния (эмуляция animation-hidden): 'all' — все фигуры, иначе ключ
  // состояния. В синглтоне: селектор рисует инспектор, фигуры фильтрует StencilEditor.
  const previewState = ref('all')
  // Превью качества на столе: null — нет, 'good' — обычный вид (фигуры качества скрыты,
  // метки нет), 'uncertain' | 'bad' — метка статуса, его фигуры и (у плохого с флагом
  // `quality`) все положения. Как и превью состояния, в историю не идёт.
  const previewQuality = ref(null)
  // Превью зоны диапазонов: индекс строки `meta.ranges` или null — стол красит контуры
  // её цветом, как класс зоны в рантайме.
  const previewZone = ref(null)

  /**
   * Метка качества по умолчанию — тем же правилом, что в выгрузке (`qualityMarkOf`): свои
   * фигуры качества → без метки, подпись-значение → подложка, иначе значок.
   */
  const defaultQualityMark = computed(() =>
    qualityMarkOf({
      qualityShapes: shapes.value.some((s) => !!s.quality),
      slots: shapes.value.some((s) => s.type === 'text' && s.valueText) ? [{ type: 'Text' }] : [],
    })
  )
  /**
   * Метка, которой символ реально помечается: своя (`meta.qualityMark`) либо по умолчанию.
   * Редактор показывает итог, а не «Авто»; пустое поле в данных остаётся (встроенные
   * символы и старые проекты его не знают).
   */
  const effectiveQualityMark = computed(() =>
    QUALITY_MARKS.includes(meta.qualityMark) ? meta.qualityMark : defaultQualityMark.value
  )

  /**
   * Выбор метки: совпавшая с умолчанием не хранится — символ остаётся «без своей метки»
   * (у символа набора иначе появилась бы правка проекта без видимой разницы).
   */
  function setQualityMark(value) {
    if (!QUALITY_MARKS.includes(value) || value === effectiveQualityMark.value) return
    meta.qualityMark = value === defaultQualityMark.value ? '' : value
    commit()
  }

  // id редактируемого символа (null = создание нового). При правке id заблокирован
  // (= имя папки) и исключён из проверки уникальности.
  const editingId = ref(null)

  /**
   * Метка набора правимого символа (`{ id, name, version }`) — она же признак режима
   * «только анимация»: у поставляемого символа правятся состояния, диапазоны и
   * привязка фигур к ним, а рисунок, порты и идентификация принадлежат набору.
   * Копия метку не берёт — она уже свой символ.
   */
  const presetInfo = ref(null)

  // ─── Undo/redo ───
  // Снимки {meta, shapes, ports}: мета — такие же данные символа, как фигуры, и Ctrl+Z
  // откатывает её наравне. Дискретные операции коммитят сами, правки «живьём» (drag,
  // ввод, пипетка) — вызывающий на конце жеста.
  const clone = (v) => JSON.parse(JSON.stringify(v))
  const history = ref([])
  const histIndex = ref(-1)
  const canUndo = computed(() => histIndex.value > 0)
  const canRedo = computed(() => histIndex.value < history.value.length - 1)
  /**
   * Отличается ли черновик от ИСХОДНОГО состояния (снимок №0). Не `canUndo`: правка,
   * отменённая руками, оставляет шаги в истории при нулевой разнице.
   *
   * Сравнение сериализацией, как в `commit`. Разойтись строки могут лишь в сторону
   * «есть изменения» — безопасную: максимум лишний вопрос при закрытии.
   */
  const hasChanges = computed(() => {
    const base = history.value[0]
    if (!base) return false
    return (
      JSON.stringify(base) !== JSON.stringify({ meta, shapes: shapes.value, ports: ports.value })
    )
  })

  function commit() {
    const snap = { meta: clone(meta), shapes: clone(shapes.value), ports: clone(ports.value) }
    const last = history.value[histIndex.value]
    // Дедуп no-op'ов (клик без протяжки, drag без сдвига).
    if (last && JSON.stringify(last) === JSON.stringify(snap)) return
    history.value = history.value.slice(0, histIndex.value + 1)
    history.value.push(snap)
    histIndex.value = history.value.length - 1
  }
  function restore(snap) {
    // meta — reactive-объект, на который смотрят инспектор и холст: правим поля, а не
    // подменяем ссылку.
    Object.assign(meta, clone(snap.meta))
    shapes.value = clone(snap.shapes)
    ports.value = clone(snap.ports)
    selectedIds.value = []
    // Превью могло смотреть на состояние, которого в восстановленной мете нет.
    if (previewState.value !== 'all' && !stateKeyExists(previewState.value)) {
      previewState.value = 'all'
    }
    if (previewZone.value !== null && !meta.ranges?.[previewZone.value]) previewZone.value = null
  }
  /** Есть ли такой ключ состояния в текущей мете (для валидации превью). */
  function stateKeyExists(key) {
    if (!meta.stateful) return false
    if (meta.stateMode === 'boolean') return key === 'true' || key === 'false'
    return meta.states.some((s) => s.key === key)
  }
  function undo() {
    if (!canUndo.value) return
    histIndex.value--
    restore(history.value[histIndex.value])
  }
  function redo() {
    if (!canRedo.value) return
    histIndex.value++
    restore(history.value[histIndex.value])
  }

  // Снап координаты к сетке фигур/портов, с зажимом в bbox символа (0..W/0..H).
  const clamp = (v, max) => Math.max(0, Math.min(max, v))
  const snapShapeX = (x) => clamp(snapToGrid(x, SHAPE_GRID), meta.width)
  const snapShapeY = (y) => clamp(snapToGrid(y, SHAPE_GRID), meta.height)
  const snapPortX = (x) => clamp(snapToGrid(x, PORT_GRID), meta.width)
  const snapPortY = (y) => clamp(snapToGrid(y, PORT_GRID), meta.height)

  function setTool(t) {
    tool.value = t
    if (t !== 'select') selectedIds.value = []
  }

  /** Выделить ровно одну фигуру (null — снять выделение). */
  function select(id) {
    selectedIds.value = id ? [id] : []
    selectedPortIds.value = []
  }

  /** Клик по порту. additive (Ctrl/Cmd) — добавить/убрать, не теряя остальные. */
  function selectPort(id, additive = false) {
    selectedIds.value = []
    if (!id) {
      selectedPortIds.value = []
      return
    }
    if (!additive) {
      selectedPortIds.value = [id]
      return
    }
    selectedPortIds.value = selectedPortSet.value.has(id)
      ? selectedPortIds.value.filter((x) => x !== id)
      : [...selectedPortIds.value, id]
  }

  /** Удалить выделенные порты — одним шагом истории на пачку. */
  function removePorts(ids) {
    const set = new Set(ids || [])
    if (!set.size) return 0
    const before = ports.value.length
    ports.value = ports.value.filter((p) => !set.has(p.id))
    const removed = before - ports.value.length
    if (!removed) return 0
    selectedPortIds.value = selectedPortIds.value.filter((id) => !set.has(id))
    commit()
    return removed
  }

  /**
   * Сдвиг выделенных портов стрелками шагом сетки схемы: каждый проецируется на свою
   * ближайшую грань (`portOnEdge`), иначе общий сдвиг увёл бы часть внутрь тела.
   */
  function nudgePorts(dx, dy) {
    if (!selectedPortIds.value.length || (!dx && !dy)) return false
    const set = selectedPortSet.value
    let changed = false
    ports.value = ports.value.map((p) => {
      if (!set.has(p.id)) return p
      const next = portOnEdge(p.x + dx, p.y + dy)
      if (next.x === p.x && next.y === p.y) return p
      changed = true
      return { ...p, ...next }
    })
    if (changed) commit()
    return changed
  }

  /** Ctrl/Cmd+клик: добавить/убрать фигуру, не теряя остальные. */
  function toggleSelect(id) {
    if (!id) return
    selectedIds.value = selectedSet.value.has(id)
      ? selectedIds.value.filter((x) => x !== id)
      : [...selectedIds.value, id]
  }

  /** Результат лассо. additive (Ctrl/Cmd) — объединяем с текущим, иначе заменяем. */
  function selectMany(ids, additive = false) {
    if (ids.length) selectedPortIds.value = []
    if (!additive) {
      selectedIds.value = [...ids]
      return
    }
    const seen = new Set(selectedIds.value)
    selectedIds.value = [...selectedIds.value, ...ids.filter((id) => !seen.has(id))]
  }

  function selectAll() {
    selectedIds.value = shapes.value.map((s) => s.id)
  }

  // Фигура + внутренний id и дефолты стиля (общее для рисования и вставки).
  const makeShape = (shape) => ({
    id: nextId(),
    stroke: '#000',
    strokeWidth: 2,
    fill: 'none',
    state: 'always',
    ...shape,
  })

  // Добавить фигуру: id, список, выделение и возврат в режим выбора.
  function addShape(shape) {
    const withId = makeShape(shape)
    shapes.value = [...shapes.value, withId]
    selectedIds.value = [withId.id]
    tool.value = 'select'
    commit()
    return withId
  }

  // Точечная правка (во время drag/resize): историю не трогает, снимок ставит
  // компонент на конце жеста.
  function updateShape(id, patch) {
    shapes.value = shapes.value.map((s) => (s.id === id ? { ...s, ...patch } : s))
  }

  /**
   * Как updateShape, но по нескольким id: патч у каждой фигуры свой (координаты
   * при групповом drag). История — на вызывающем.
   *
   * @param {(shape: object) => object|null} patchOf — патч (null — не менять)
   */
  function updateShapes(ids, patchOf) {
    const set = new Set(ids)
    shapes.value = shapes.value.map((s) => {
      if (!set.has(s.id)) return s
      const patch = patchOf(s)
      return patch ? { ...s, ...patch } : s
    })
  }

  /**
   * Сдвиг выделения на dx/dy (шаг задаёт вызывающий). Пачка едет ОДНИМ смещением:
   * поштучный снап развалил бы взаимное расположение фигур. У края шаг обрезается, а
   * не отменяется; история — один шаг на нажатие.
   */
  function nudgeShapes(dx, dy) {
    if (!selectedIds.value.length || (!dx && !dy)) return
    const boxes = shapes.value
      .filter((s) => selectedSet.value.has(s.id))
      .map(shapeBounds)
      .filter(Boolean)
    if (boxes.length) {
      const lo = (get) => Math.min(...boxes.map(get))
      const hi = (get) => Math.max(...boxes.map(get))
      if (dx < 0)
        dx = -Math.min(
          -dx,
          lo((b) => b.x)
        )
      else if (dx > 0) dx = Math.min(dx, meta.width - hi((b) => b.x + b.w))
      if (dy < 0)
        dy = -Math.min(
          -dy,
          lo((b) => b.y)
        )
      else if (dy > 0) dy = Math.min(dy, meta.height - hi((b) => b.y + b.h))
    }
    if (!dx && !dy) return
    updateShapes(selectedIds.value, (s) => translateShape(s, dx, dy))
    commit()
  }

  // ─── Групповая правка свойств (инспектор при мультивыделении) ───
  // Свойство есть не у каждого примитива (у линии нет заливки, у круга — скругления),
  // поэтому чтение и правка идут через ОДИН предикат применимости: контрол показан,
  // если свойство применимо хоть к одной выделенной фигуре.

  /** Выделенные фигуры, к которым применимо свойство (filter — предикат по типу). */
  function selectedFor(filter) {
    return shapes.value.filter((s) => selectedSet.value.has(s.id) && (!filter || filter(s)))
  }

  /**
   * Общее значение свойства у выделения: `undefined` — свойство расходится
   * (инспектор показывает «разные»/пустое поле) либо применимых фигур нет.
   */
  function commonValue(getter, filter) {
    const picked = selectedFor(filter)
    if (!picked.length) return undefined
    const first = getter(picked[0])
    return picked.every((s) => getter(s) === first) ? first : undefined
  }

  /**
   * Применить патч ко всем применимым выделенным. Историю не коммитит: пипетка и
   * спиннер шлют правку «живьём», снимок ставит вызывающий на @change/@blur. Патч-функция
   * даёт каждой фигуре своё значение (шаг «+»/«−» у «разных»).
   */
  function applyToSelected(patch, filter) {
    const ids = selectedFor(filter).map((s) => s.id)
    if (!ids.length) return
    updateShapes(ids, typeof patch === 'function' ? patch : () => patch)
  }

  /** Удалить выделенное — один снимок истории на всю пачку. */
  function removeShapes(ids) {
    const set = new Set(ids)
    if (!set.size) return
    shapes.value = shapes.value.filter((s) => !set.has(s.id))
    selectedIds.value = selectedIds.value.filter((id) => !set.has(id))
    commit()
  }

  /**
   * Порядок наложения = порядок в массиве (он же порядок в экспортном SVG), поэтому
   * «выше/ниже» — перестановка списка общей с холстом `reorderIds`.
   *
   * @param {Array<string>} ids — что двигаем
   * @param {'front'|'back'|'forward'|'backward'} mode
   */
  function reorderShapes(ids, mode) {
    const targets = (ids || []).filter((id) => shapes.value.some((s) => s.id === id))
    if (!targets.length) return
    const order = reorderIds(
      shapes.value.map((s) => s.id),
      targets,
      mode
    )
    const byId = new Map(shapes.value.map((s) => [s.id, s]))
    const next = order.map((id) => byId.get(id))
    // Порядок не изменился (уже на краю) — шаг истории не пишем.
    if (next.every((s, i) => s === shapes.value[i])) return
    shapes.value = next
    commit()
  }

  /**
   * Поворот на 90° и отражение выделенного — вокруг центра его общего bbox. Угла у
   * фигур нет (модель осе-выровненная), поэтому преобразование запекается в координаты
   * (mapShapePoints).
   *
   * @param {Array<string>} ids
   * @param {(shape: object, center: {x: number, y: number}) => object} apply
   */
  function transformShapes(ids, apply) {
    const set = new Set(ids || [])
    const targets = shapes.value.filter((s) => set.has(s.id))
    if (!targets.length) return
    const bbox = shapesBounds(targets)
    if (!bbox) return
    const center = { x: bbox.x + bbox.w / 2, y: bbox.y + bbox.h / 2 }
    shapes.value = shapes.value.map((s) => (set.has(s.id) ? apply(s, center) : s))
    commit()
  }

  /** `dir > 0` — по часовой, как кнопка «повернуть по часовой» на холсте. */
  function rotateShapes(ids, dir = 1) {
    transformShapes(ids, (s, center) => rotateShape90(s, center, dir))
  }

  /** Ось 'h' — отражение по горизонтали, 'v' — по вертикали. */
  function flipShapes(ids, axis) {
    transformShapes(ids, (s, center) => flipShape(s, center, axis))
  }

  // Буфер копирования без внутренних id (paste присвоит новые), на сессию редактора.
  const clipboardShapes = ref([])

  function copyShapes() {
    const picked = shapes.value.filter((s) => selectedSet.value.has(s.id))
    if (!picked.length) return false
    clipboardShapes.value = picked.map((s) => {
      const rest = { ...s }
      delete rest.id
      return JSON.parse(JSON.stringify(rest))
    })
    return true
  }

  /**
   * Вставка буфера: пачка сдвигается на шаг сетки целиком и становится выделением.
   * Мимо addShape, иначе снимок истории пришёлся бы на каждую фигуру.
   */
  function pasteShapes() {
    if (!clipboardShapes.value.length) return []
    const added = clipboardShapes.value.map((s) =>
      makeShape(translateShape(JSON.parse(JSON.stringify(s)), SHAPE_GRID, SHAPE_GRID))
    )
    shapes.value = [...shapes.value, ...added]
    selectedIds.value = added.map((s) => s.id)
    tool.value = 'select'
    commit()
    return added
  }

  /**
   * Дублировать выделенное (Ctrl+D, как на холсте) — тем же сдвигом, что вставка, но
   * БЕЗ буфера: он держит фигуры для переноса в другой символ, и дубликат не должен
   * его затирать.
   */
  function duplicateShapes() {
    const picked = shapes.value.filter((s) => selectedSet.value.has(s.id))
    if (!picked.length) return []
    const added = picked.map((s) => {
      const copy = JSON.parse(JSON.stringify({ ...s, id: undefined }))
      return makeShape(translateShape(copy, SHAPE_GRID, SHAPE_GRID))
    })
    shapes.value = [...shapes.value, ...added]
    selectedIds.value = added.map((s) => s.id)
    tool.value = 'select'
    commit()
    return added
  }

  // ─── Режим «по значению»: список состояний {key, label, code} ───
  // Смена режима переустанавливает слот и сбрасывает видимость фигур на `always`:
  // ключи состояний в булевом (true/false) и value-режиме разные, старые назначения
  // повисли бы на несуществующем состоянии.
  function applyStateMode(mode) {
    if (meta.stateMode === mode) return false
    meta.stateMode = mode
    meta.stateSlot = mode === 'value' ? valueSlot() : boolSlot()
    meta.stateColors = {} // ключи состояний между режимами разные — цвета не переносим
    previewState.value = 'all' // ключи состояний между режимами разные
    shapes.value = shapes.value.map((s) =>
      s.state && s.state !== 'always' ? { ...s, state: 'always' } : s
    )
    return true
  }

  /**
   * Единый контрол инспектора «Выкл / Булево / По значению»: тумблер и режим одной
   * операцией, поэтому в истории ОДИН шаг — Ctrl+Z не оставит состояние «анимация
   * включена, режим старый».
   */
  function setAnimationMode(mode) {
    const wasOff = !meta.stateful
    if (mode === 'off') {
      if (wasOff) return
      meta.stateful = false
      // Без анимации состояния «все положения» показывать нечего: сброс идёт ДО снимка,
      // чтобы undo вернул целостное состояние.
      meta.quality = false
      previewState.value = 'all'
      commit()
      return
    }
    meta.stateful = true
    const modeChanged = applyStateMode(mode)
    if (wasOff || modeChanged) commit()
  }

  // Цвет перекраса символа для состояния: which — 'stroke' (контур) либо 'fill'.
  // Пустой color снимает канал. Форма компактная: только контур → строка, с заливкой →
  // { stroke?, fill }, ничего → ключ удаляется. Объект переприсваивается целиком.
  function setStateColor(key, color, which = 'stroke') {
    const cur = normalizeStateColor(meta.stateColors[key])
    const val = { ...cur, [which]: color || '' }
    const next = { ...meta.stateColors }
    if (val.stroke && val.fill) next[key] = { stroke: val.stroke, fill: val.fill }
    else if (val.fill) next[key] = { fill: val.fill }
    else if (val.stroke) next[key] = val.stroke
    else delete next[key]
    meta.stateColors = next
  }

  // Стабильный ключ нового состояния (s1/s2/…) идёт в суффикс группы и не зависит от
  // подписи и кода — их автор меняет свободно, назначения фигур не рвутся.
  function uniqueStateKey() {
    let n = meta.states.length + 1
    let key = `s${n}`
    while (meta.states.some((s) => s.key === key)) key = `s${++n}`
    return key
  }

  function addState() {
    meta.states = [...meta.states, { key: uniqueStateKey(), label: '', code: '' }]
    commit() // дискретная операция (кнопка «+ состояние»), не ввод в поле
  }

  // ─── Зоны диапазонов (цвет по числу тега; тег привязывают на холсте) ───
  // Правила те же, что у диапазонов на проводе: новая строка берёт первый свободный
  // цвет-пресет, пороги пустые, низ первой строки фиксирован нулём (`withZeroStart`).

  function addRange() {
    meta.ranges = withZeroStart([...meta.ranges, newRangeRow(meta.ranges)])
    commit() // кнопка «+ диапазон» — дискретная операция
  }

  /** Правка строки зоны: `min`/`max` (пустой ввод = порога нет) либо `color`. */
  function updateRange(idx, field, value) {
    const next = editRanges(meta.ranges, idx, field, value)
    if (!next) return
    meta.ranges = withZeroStart(next)
    commit()
  }

  function removeRange(idx) {
    meta.ranges = withZeroStart(meta.ranges.filter((_, i) => i !== idx))
    // Превью держит индекс строки: удалённая строка — превью снимаем, строка ниже —
    // её номер сдвигается вслед.
    if (previewZone.value === idx) previewZone.value = null
    else if (previewZone.value > idx) previewZone.value -= 1
    commit()
  }

  function updateState(key, patch) {
    meta.states = meta.states.map((s) => (s.key === key ? { ...s, ...patch } : s))
  }

  function removeState(key) {
    meta.states = meta.states.filter((s) => s.key !== key)
    setStateColor(key, '') // снять цвет удалённого состояния
    // Удалённое состояние уходит из привязок фигур; осиротевшие (были только в нём) →
    // снова always.
    shapes.value = shapes.value.map((s) =>
      shapeStateKeys(s.state).includes(key) ? { ...s, state: rebindState(s.state) } : s
    )
    commit()
  }

  /** Привязка фигуры без состояний, которых больше нет в meta.states. */
  function rebindState(state) {
    return joinStateKeys(
      shapeStateKeys(state),
      meta.states.map((s) => s.key)
    )
  }

  // Шаблон «Сигнал положения»: 4 состояния с пресет-подписями, коды пустые. Набор
  // заменяется целиком, поэтому цвета снимаются, а осиротевшие фигуры возвращаются в
  // `always` — иначе они остались бы на ключе, которого нет в meta.states.
  function applyPositionPreset() {
    const nextKeys = new Set(POSITION_SIGNAL_KEYS)
    for (const s of meta.states) if (!nextKeys.has(s.key)) setStateColor(s.key, '')
    meta.states = POSITION_SIGNAL_KEYS.map((k) => ({
      key: k,
      label: STATE_PRESETS.find((p) => p.key === k)?.label || k,
      code: '',
    }))
    shapes.value = shapes.value.map((s) => {
      const state = rebindState(s.state)
      return state === (s.state || 'always') ? s : { ...s, state }
    })
    commit()
  }

  /**
   * Размер холста символа. Порты с грани переезжают на новую границу: координата вдоль
   * грани сохраняется, поперёк становится краем — иначе вывод остался бы внутри тела.
   * Размер снапится к BOX_GRID, тому же шагу, которым `cropToContent` обрезает габарит
   * на сохранении. Фигуры не трогаем — торчащий контент подсвечивает `contentOverflow`.
   *
   * @returns {boolean} менялось ли что-то (вызывающий решает, писать ли шаг истории)
   */
  function setCanvasSize(width, height) {
    const w = Math.max(BOX_GRID, snapToGrid(Number(width) || 0, BOX_GRID))
    const h = Math.max(BOX_GRID, snapToGrid(Number(height) || 0, BOX_GRID))
    if (w === meta.width && h === meta.height) return false
    const prevW = meta.width
    const prevH = meta.height
    meta.width = w
    meta.height = h
    ports.value = ports.value.map((p) => ({
      ...p,
      // `>=` а не `===`: порт мог остаться за краем после уменьшения холста.
      x: p.x >= prevW ? w : Math.min(p.x, w),
      y: p.y >= prevH ? h : Math.min(p.y, h),
    }))
    dedupePorts()
    return true
  }

  /**
   * Габарит символа после сохранения: `cropToContent` обрезает поля до контента, так
   * что размер холста — верстак. Счёт общий с экспортом, цифра совпадает с файлом.
   */
  const savedBox = computed(() => contentBox(shapes.value, ports.value, BOX_GRID))

  /**
   * Область подсветки контента, торчащего за границу холста (null — всё внутри):
   * объединение холста и будущего габарита.
   */
  const contentOverflow = computed(() => {
    const box = savedBox.value
    if (!box) return null
    if (box.x >= 0 && box.y >= 0 && box.x + box.w <= meta.width && box.y + box.h <= meta.height) {
      return null
    }
    const x0 = Math.min(0, box.x)
    const y0 = Math.min(0, box.y)
    return {
      x: x0,
      y: y0,
      w: Math.max(meta.width, box.x + box.w) - x0,
      h: Math.max(meta.height, box.y + box.h) - y0,
    }
  })

  /**
   * Порты с совпавшими координатами сводятся к одному (остаётся первый — у него
   * меньший номер в авто-именах): стопка выводов в одной точке выглядит как один порт,
   * а провод цепляется к невидимому соседу.
   *
   * @returns {number} сколько портов убрали
   */
  function dedupePorts() {
    const seen = new Set()
    const kept = ports.value.filter((p) => {
      const key = `${p.x},${p.y}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const removed = ports.value.length - kept.length
    if (!removed) return 0
    const ids = new Set(kept.map((p) => p.id))
    ports.value = kept
    selectedPortIds.value = selectedPortIds.value.filter((id) => ids.has(id))
    return removed
  }

  // Порт живёт на границе: снап к PORT_GRID + проекция на ближайшую сторону bbox,
  // поэтому клик «примерно туда» сажает порт на край.
  function portOnEdge(x, y) {
    const px = snapPortX(x)
    const py = snapPortY(y)
    const dist = { left: px, right: meta.width - px, top: py, bottom: meta.height - py }
    const side = Object.keys(dist).reduce((a, b) => (dist[b] < dist[a] ? b : a))
    if (side === 'left') return { x: 0, y: py }
    if (side === 'right') return { x: meta.width, y: py }
    if (side === 'top') return { x: px, y: 0 }
    return { x: px, y: meta.height }
  }

  // Порт по координате: проекция на границу, дедуп по совпадающим x/y, авто-имя p1/p2/…
  function addPort(x, y) {
    const { x: px, y: py } = portOnEdge(x, y)
    if (ports.value.some((p) => p.x === px && p.y === py)) return null
    meta.portSeq += 1
    const port = { id: nextId(), name: `p${meta.portSeq}`, x: px, y: py }
    ports.value = [...ports.value, port]
    commit()
    return port
  }

  /**
   * Перетаскивание ПАЧКИ портов: каждый проецируется на свою ближайшую грань, как в
   * `nudgePorts`. Идёт во время drag'а, историю коммитит вызывающий.
   *
   * @param {Array<{id: string, x: number, y: number}>} moves — новые позиции ДО проекции
   */
  function movePorts(moves) {
    if (!moves?.length) return
    const byId = new Map(moves.map((m) => [m.id, m]))
    ports.value = ports.value.map((p) => {
      const move = byId.get(p.id)
      if (!move) return p
      const { x, y } = portOnEdge(move.x, move.y)
      return { ...p, x, y }
    })
  }

  /**
   * Правка существующего символа (только незалоченные — их SVG в нашем формате).
   * История сбрасывается: загруженное состояние = базовая точка для undo.
   *
   * `asCopy` — ДУБЛИРОВАНИЕ: та же модель, но символ новый. `editingId` пуст (id
   * правится, сохранение идёт как создание, экземпляров у копии нет), id и название
   * предварительные — автор меняет их до сохранения.
   */
  function loadStencil(def, { asCopy = false } = {}) {
    editingId.value = asCopy ? null : def.id
    presetInfo.value = asCopy ? null : def.preset || null
    meta.id = asCopy ? nextStencilId(def.id) : def.id
    // Программный символ (шина): геометрия и порты заданы кодом, правятся только зоны
    // (сохранение — через `outputRangesOnly`). Копия программной не бывает: её рисунок
    // собирается из фигур редактора.
    meta.locked = !asCopy && !!def.locked
    meta.label = asCopy ? `${def.label || def.id} (копия)` : def.label || ''
    meta.category = def.category || ''
    meta.domains = normalizeDomains(def.domains)
    meta.width = def.width || 40
    meta.height = def.height || 40
    meta.noRotate = !!def.noRotate
    meta.noFlip = !!def.noFlip
    meta.quality = !!def.quality
    meta.qualityMark = QUALITY_MARKS.includes(def.qualityMark) ? def.qualityMark : ''
    meta.qualityColors = normalizeQualityColors(def.qualityColors)
    // Режим опознаётся по слоту-драйверу (`stateSlotOf` — не-`Text` и не `range`);
    // `states` — второй признак value-режима. Ключ слота сохраняется как есть:
    // переименование сломает привязку у расставленных экземпляров.
    const driverSlot = stateSlotOf(def.slots)
    const hasValueStates = Array.isArray(def.states) && def.states.length > 0
    meta.stateMode = hasValueStates || driverSlot?.type === 'Value' ? 'value' : 'boolean'
    meta.states = hasValueStates
      ? def.states.map((s) => ({ key: s.key, label: s.label || '', code: s.code ?? '' }))
      : []
    meta.stateColors = def.stateColors ? { ...def.stateColors } : {}
    // Зоны диапазонов живут своим полем и от режима состояний не зависят.
    meta.ranges = Array.isArray(def.ranges) ? def.ranges.map((r) => ({ ...r })) : []
    const loadedKey = driverSlot?.key
    const fallbackKey = meta.stateMode === 'value' ? 'value' : 'onoff'
    meta.stateSlot = { key: loadedKey && loadedKey !== 'state' ? loadedKey : fallbackKey }
    // Присваиваем внутренние id — без них не работают выделение/ручки/удаление.
    const parsed = parseStencilSvg(def.svgText)
    shapes.value = parsed.map((s) => ({ id: nextId(), ...s }))
    // Анимация состояния — по её признакам: слот-драйвер, состояния «по значению»,
    // фигуры, привязанные к состоянию, или цвет состояния. Слот подписи со значением
    // тега (`Text`) и слот зон (`range`) сюда не считаются — их отсекает `stateSlotOf`;
    // от флага зависит метка `tms-state-fill` в shape.svg (иначе файл «дышит» на
    // каждом пересохранении).
    meta.stateful =
      !!driverSlot ||
      hasValueStates ||
      parsed.some((s) => s.state && s.state !== 'always') ||
      Object.keys(meta.stateColors).length > 0
    ports.value = (def.ports || []).map((p) => ({ id: nextId(), name: p.name, x: p.x, y: p.y }))
    // Без поля-счётчика в json нумерация продолжается от наибольшего выданного имени,
    // чтобы не отдать занятое.
    meta.portSeq = Math.max(def.portSeq || 0, portSeqFrom(def.ports))
    selectedIds.value = []
    tool.value = 'select'
    previewState.value = 'all' // превью прошлого черновика ссылалось на чужие состояния
    previewQuality.value = null
    previewZone.value = null
    history.value = []
    histIndex.value = -1
    commit()
  }

  // Сброс к пустому черновику: синглтон переживает закрытие редактора, поэтому при
  // «создании» состояние прошлой сессии надо очистить (правка идёт через loadStencil).
  function reset() {
    presetInfo.value = null
    meta.id = ''
    meta.locked = false
    meta.label = ''
    meta.category = ''
    meta.domains = []
    meta.width = 40
    meta.height = 40
    meta.noRotate = false
    meta.noFlip = false
    meta.quality = false
    meta.qualityMark = ''
    meta.qualityColors = null
    meta.stateful = false
    meta.stateMode = 'boolean'
    meta.stateSlot = boolSlot()
    meta.states = []
    meta.stateColors = {}
    meta.ranges = []
    meta.portSeq = 0
    previewState.value = 'all'
    previewQuality.value = null
    previewZone.value = null
    shapes.value = []
    ports.value = []
    tool.value = 'select'
    selectedIds.value = []
    editingId.value = null
    history.value = []
    histIndex.value = -1
    commit()
  }

  /**
   * Черновик → артефакты проекта: перед сериализацией пустые поля обрезаются (bbox
   * кратно BOX_GRID) и контент сдвигается в (0,0). Метка набора переносится как есть:
   * правка анимации не делает поставляемый символ своим.
   *
   * `keepBox` — не трогать габарит (символ из набора): его размер задаёт поставка, а
   * кроп «воздуха» в рисунке, собранном не этим редактором, сдвинул бы уже
   * расставленные экземпляры.
   */
  function output({ keepBox = false } = {}) {
    const cropped = keepBox
      ? { shapes: shapes.value, ports: ports.value, width: meta.width, height: meta.height }
      : cropToContent(shapes.value, ports.value, BOX_GRID)
    const croppedMeta = { ...meta, width: cropped.width, height: cropped.height }
    const json = buildStencilJson(croppedMeta, cropped.ports, cropped.shapes)
    if (presetInfo.value) json.preset = { ...presetInfo.value }
    return { json, svg: serializeSvg(cropped.shapes, croppedMeta) }
  }

  /**
   * Артефакты программного символа (`locked`): определение берётся как есть, меняются
   * только зоны и слот `range` под них. Через `output()` такой символ не проходит —
   * его рисунок и порты не из фигур редактора, и пересборка их бы потеряла.
   *
   * @param {object} def — текущее определение из реестра (с `svgText`)
   */
  function outputRangesOnly(def) {
    const { svgText, ...json } = def
    const rows = cleanRangeRows(meta.ranges)
    const slots = (json.slots || []).filter((s) => s.key !== RANGE_SLOT)
    if (rows.length) {
      json.ranges = rows
      json.slots = [...slots, { key: RANGE_SLOT, type: 'Value' }]
    } else {
      delete json.ranges
      if (slots.length) json.slots = slots
      else delete json.slots
    }
    return { json, svg: svgText }
  }

  // Затравка истории — пустой черновик (первый undo возвращает к чистому холсту).
  commit()

  return {
    meta,
    shapes,
    ports,
    tool,
    selectedId,
    selectedIds,
    selectedSet,
    selectedPortIds,
    selectedPortSet,
    editingId,
    presetInfo,
    previewState,
    previewQuality,
    previewZone,
    effectiveQualityMark,
    setQualityMark,
    canUndo,
    canRedo,
    hasChanges,
    snapShapeX,
    snapShapeY,
    setTool,
    reset,
    loadStencil,
    select,
    toggleSelect,
    selectMany,
    selectAll,
    addShape,
    updateShape,
    updateShapes,
    nudgeShapes,
    selectedFor,
    commonValue,
    applyToSelected,
    removeShapes,
    reorderShapes,
    rotateShapes,
    flipShapes,
    copyShapes,
    pasteShapes,
    duplicateShapes,
    setAnimationMode,
    addState,
    addRange,
    updateRange,
    removeRange,
    updateState,
    removeState,
    setStateColor,
    applyPositionPreset,
    addPort,
    movePorts,
    dedupePorts,
    setCanvasSize,
    contentOverflow,
    savedBox,
    removePorts,
    selectPort,
    nudgePorts,
    commit,
    undo,
    redo,
    output,
    outputRangesOnly,
  }
}

// Синглтон: холст редактора и панель свойств делят один инстанс; при входе
// вызывается reset() либо loadStencil().
let instance = null
export function useStencilEditor() {
  if (!instance) instance = createStencilEditor()
  return instance
}
