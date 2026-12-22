<script setup>
/**
 * Свойства выделенных фигур — инспектор редактора показывает их вместо свойств символа,
 * пока есть выделение (как инспектор холста). Правка идёт на всё выделение сразу:
 * контролы показаны, если свойство применимо хоть к одной выделенной фигуре, и правят
 * только применимые; геометрия и подпись — только при одной выделенной.
 */
import { computed, ref, watch } from 'vue'
import Textarea from 'primevue/textarea'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Checkbox from 'primevue/checkbox'
import SelectButton from 'primevue/selectbutton'
import Listbox from 'primevue/listbox'
import Message from 'primevue/message'
import ColorField from './ColorField.vue'
import AnimationCard from './AnimationCard.vue'
import { useStencilEditor } from '../composables/useStencilEditor'
import { ALIGN_OPTIONS, FONT_FAMILIES, TEXT_SHAPE_SIZE, normalizeFont } from '../constants/text'
import { joinStateKeys, shapeStateKeys } from '../utils/stencilSvg'
import { STEPPER_PROPS } from '../constants/icons'
import { toHex6 } from '../constants/animation'
import { QUALITY_CODES } from '../constants/quality'
import { takeStep } from '../utils/stepper'

const {
  meta,
  presetInfo,
  shapes,
  selectedId,
  selectedIds,
  updateShape,
  selectedFor,
  commonValue,
  applyToSelected,
  commit,
} = useStencilEditor()

// У символа из набора рисунок задаёт набор: правятся только привязки к состоянию и качеству.
const isPresetSymbol = computed(() => !!presetInfo.value)

const selectedShape = computed(() => shapes.value.find((s) => s.id === selectedId.value) || null)
const multiCount = computed(() => selectedIds.value.length)

// Применимость по типу примитива: у линии нет заливки, у круга — скругления, у подписи
// ни того ни другого (видимость по состоянию есть). Цвет есть у всех — у подписи это
// цвет глифов в поле `stroke`.
const FILLABLE = (s) => s.type !== 'line' && s.type !== 'text'
const ROUNDABLE = (s) => s.type !== 'circle' && s.type !== 'text'
const NOT_TEXT = (s) => s.type !== 'text'

const hasFill = computed(() => selectedFor(FILLABLE).length > 0)
const hasStrokeWidth = computed(() => selectedFor(NOT_TEXT).length > 0)

// Подпись правится содержимым/размером/жирностью/шрифтом; обводки, заливки и
// скругления у неё нет, а видимость по состоянию — есть (прячется через
// animation-hidden наравне с остальными фигурами).
const isTextShape = computed(() => selectedShape.value?.type === 'text')
const textSize = computed(() => selectedShape.value?.fontSize ?? TEXT_SHAPE_SIZE)

// Текст подписи пишется живьём, шаг истории — по коммиту (blur). Пустой текст
// фигуру НЕ удаляет: подпись-параметр приходит с холста, а в редакторе её рисует
// иконка (см. ShapePrimitive).
const textDraft = ref(null)
const textValue = computed(() => textDraft.value ?? selectedShape.value?.text ?? '')

function setText(v) {
  const next = v ?? ''
  textDraft.value = next
  if (selectedShape.value) updateShape(selectedShape.value.id, { text: next })
}

function commitText() {
  const draft = textDraft.value
  textDraft.value = null
  if (draft !== null) commit()
}

// Черновик не должен переезжать на другую фигуру при смене выделения.
watch(
  () => selectedShape.value?.id,
  () => (textDraft.value = null)
)
function setTextSize(v) {
  if (selectedShape.value && v != null) updateShape(selectedShape.value.id, { fontSize: v })
}
function setTextBold(on) {
  if (!selectedShape.value) return
  updateShape(selectedShape.value.id, { bold: !!on })
  commit()
}

// Текст из тега: слот и text-карточку по этому флагу собирает buildStencilJson.
function setValueText(on) {
  if (!selectedShape.value) return
  updateShape(selectedShape.value.id, { valueText: !!on })
  commit()
}

/**
 * Параметр — подпись, которую правят у каждого экземпляра (текст фигуры остаётся
 * значением по умолчанию и подписью поля в инспекторе холста). Ключ выдаём сами:
 * автору он не нужен.
 *
 * Снятая галка ПОМНИТ ключ (`paramPrev`) и возвращает его при повторном включении:
 * значения экземпляров лежат под ключом, и новый номер осиротил бы уже расставленные
 * подписи по всем формам.
 */
function setParam(on) {
  const shape = selectedShape.value
  if (!shape) return
  updateShape(
    shape.id,
    on
      ? { param: shape.paramPrev || nextParamKey(), paramPrev: undefined }
      : { param: undefined, paramPrev: shape.param }
  )
  commit()
}

// Номер — от максимума занятых, включая снятые: иначе освободившийся ключ достался бы
// новой подписи, и в неё всплыл бы прежний текст экземпляра.
function nextParamKey() {
  const used = shapes.value
    .flatMap((s) => [s.param, s.paramPrev])
    .map((key) => /^p(\d+)$/.exec(key || '')?.[1])
    .filter(Boolean)
    .map(Number)
  return `p${Math.max(0, ...used) + 1}`
}

// Флаг стоит у нескольких подписей: слот и суффикс один, поэтому в схему уехала бы
// только одна из них.
const valueTextConflict = computed(
  () => shapes.value.filter((s) => s.type === 'text' && s.valueText).length > 1
)
// Выравнивание — якорь роста подписи: у фигуры без поля это центр, новым редактор
// ставит левый край.
const textAlign = computed(() => selectedShape.value?.align || 'center')
function setTextAlign(v) {
  if (!selectedShape.value || !v) return
  updateShape(selectedShape.value.id, { align: v })
  commit()
}

// Шрифт меняет габарит подписи (cropToContent считает его замером), поэтому
// коммитим сразу — как жирность, а не как ввод текста.
const textFont = computed(() => normalizeFont(selectedShape.value?.fontFamily))
function setTextFont(v) {
  if (!selectedShape.value) return
  updateShape(selectedShape.value.id, { fontFamily: normalizeFont(v) })
  commit()
}

// Цвет сравнивается приведённым к #rrggbb: фигуры рождаются с `#000`, а палитра пишет
// `#000000` — сырые строки дали бы «разные» на одном цвете. Свотчу «none»/пусто →
// запасной цвет (сам факт заливки регулируется отдельной галкой).
const hexOf = (c) => toHex6(c) || c
const swatch = (c, fallback) => (c && c !== 'none' ? c : fallback)
// «Разные» = значение у выделенных фигур расходится (commonValue → undefined).
// У поля цвета пустого состояния нет, поэтому там показываем дефолт и подписываем
// расхождение словом; у числа/селекта — пустое поле с «—».
const mixed = (v, filter) => v === undefined && selectedFor(filter).length > 1

const strokeCommon = computed(() => commonValue((s) => hexOf(s.stroke)))
const strokeColor = computed(() => swatch(strokeCommon.value, '#000000'))
const strokeMixed = computed(() => mixed(strokeCommon.value))

const fillCommon = computed(() => commonValue((s) => hexOf(s.fill), FILLABLE))
const fillState = computed(() => commonValue((s) => !!s.fill && s.fill !== 'none', FILLABLE))
const fillEnabled = computed(() => fillState.value === true)
const fillMixed = computed(() => mixed(fillState.value, FILLABLE))
const fillColor = computed(() => swatch(fillCommon.value, '#ffffff'))

// Живое обновление на каждый сдвиг палитры (видно на холсте сразу), один снимок
// истории на `change` (палитра закрыта, код применён) — как жесты рисования.
function setStroke(color) {
  applyToSelected({ stroke: color })
}
const STROKE_WIDTH = { min: 0.5, max: 20, step: 0.5 }
const strokeWidthCommon = computed(() => commonValue((s) => s.strokeWidth ?? 2, NOT_TEXT))
const strokeWidth = computed(() => strokeWidthCommon.value ?? null)
function setStrokeWidth(v) {
  if (v != null) applyToSelected({ strokeWidth: v }, NOT_TEXT)
}
/** «+»/«−» и ↑/↓ у «разной» толщины: каждая фигура сдвигается на шаг в пределах поля. */
function stepStrokeWidth(event) {
  const delta = strokeWidthCommon.value === undefined ? takeStep(event, STROKE_WIDTH.step) : 0
  if (!delta) return
  const { min, max } = STROKE_WIDTH
  applyToSelected(
    (s) => ({ strokeWidth: Math.min(max, Math.max(min, (s.strokeWidth ?? 2) + delta)) }),
    NOT_TEXT
  )
  commit()
}
function setFill(color) {
  applyToSelected({ fill: color }, FILLABLE)
}
function toggleFill(on) {
  // При расхождении галка приходит в true — первый клик включает заливку всем
  // (цвет берём общий, а если и он разный — дефолтный белый).
  applyToSelected({ fill: on ? swatch(fillCommon.value, '#ffffff') : 'none' }, FILLABLE)
  commit()
}

// Скругление: у линии/ломаной — круглые торцы/стыки, у прямоугольника — углы (rx).
// Круг скруглять нечего — контрол скрыт.
const hasRounding = computed(() => selectedFor(ROUNDABLE).length > 0)
const roundedState = computed(() => commonValue((s) => !!s.rounded, ROUNDABLE))
const roundedEnabled = computed(() => roundedState.value === true)
const roundedMixed = computed(() => mixed(roundedState.value, ROUNDABLE))
function toggleRounded(on) {
  applyToSelected({ rounded: !!on }, ROUNDABLE)
  commit()
}

/**
 * Привязка к состоянию — где видна выделенная фигура: «Всегда» (статика символа) либо
 * состояния — в булевом режиме одно из Вкл/Выкл, «по значению» — ЛЮБОЙ набор заданных
 * автором (`on+mid`, см. joinStateKeys): одна фигура может быть общей для нескольких
 * положений.
 *
 * Подпись здесь участвует: `animation-hidden` — это display:none на группе состояния,
 * он работает и для <text>. Из перекраски (stateColors) текст исключён — см.
 * `:not(text)` в constants/animation.
 */
const BOOLEAN_STATES = [
  { key: 'true', label: 'Вкл', code: 'true' },
  { key: 'false', label: 'Выкл', code: 'false' },
]
const multiState = computed(() => meta.stateMode === 'value')
const declaredStates = computed(() => (multiState.value ? meta.states : BOOLEAN_STATES))
const stateBindings = computed(() => [
  { value: 'always', label: 'Всегда', code: null },
  ...declaredStates.value.map((s) => ({
    value: s.key,
    label: s.label || s.key,
    code: s.code !== '' && s.code != null ? s.code : null,
  })),
])
const hasShapeState = computed(() => meta.stateful && selectedFor().length > 0)
// Общее у выделенных; null — у фигур пачки привязки разные, ни одна строка не отмечена.
const shapeState = computed(() => commonValue((s) => s.state || 'always') ?? null)
const boundKeys = computed(() => new Set(shapeStateKeys(shapeState.value)))

// Модель Listbox: в булевом режиме одно значение, «по значению» — набор ключей;
// «Всегда» в нём — отдельная строка, взаимоисключающая с состояниями.
const bindingModel = computed(() => {
  if (!multiState.value) return shapeState.value
  return shapeState.value === 'always' ? ['always'] : [...boundKeys.value]
})

function bindingIcon(value, selected) {
  if (multiState.value && value !== 'always') return selected ? 'pi-check-square' : 'pi-stop'
  return selected ? 'pi-check-circle' : 'pi-circle'
}

// Listbox держит выбор у себя и после отклонённого изменения сам к модели не вернётся:
// она не менялась, и пропс не обновится. Такой список перемонтируем — строк единицы.
const bindingKey = ref(0)
function keepBinding() {
  bindingKey.value++
}

// Привязка — на всё выделение; дискретная операция → снимок истории сразу.
function setShapeState(state) {
  if (state === shapeState.value) return keepBinding()
  applyToSelected({ state })
  commit()
}

/**
 * Привязка к качеству — когда видна выделенная фигура: всегда либо только при своём
 * статусе (constants/quality). Качество главнее состояния: фигура с привязкой к качеству
 * видна при нём в любом положении, поэтому привязка к состоянию у неё снимается, а
 * карточка состояния приглушена. Доступна у любого символа — качество от анимации
 * состояния не зависит.
 *
 * Статусы отмечаются набором, как состояния «по значению»: оба отмеченных — фигура
 * видна при любом недостоверном (`any` в модели); «Всегда» снимает отметки.
 */
const QUALITY_BINDINGS = [
  { value: 'always', label: 'Всегда' },
  { value: 'uncertain', label: 'При сомнительном' },
  { value: 'bad', label: 'При плохом' },
]
const QUALITY_BINDING_KEYS = { always: ['always'], uncertain: ['uncertain'], bad: ['bad'] }
const hasShapes = computed(() => selectedFor().length > 0)
const shapeQuality = computed(() => commonValue((s) => s.quality || 'always') ?? null)
const qualityBound = computed(() => shapeQuality.value !== 'always')
// Модель Listbox: отмеченные строки; `any` — оба статуса, у пачки с разной привязкой — пусто.
const qualityModel = computed(() =>
  shapeQuality.value === 'any'
    ? ['uncertain', 'bad']
    : QUALITY_BINDING_KEYS[shapeQuality.value] || []
)
const qualityKey = ref(0)

function onQualityChange({ originalEvent: e, value }) {
  // Ctrl+A списка — хоткей стола «выделить все фигуры», не «отметить всё».
  const keys = value.filter((k) => k !== 'always')
  const next =
    value.includes('always') && shapeQuality.value !== 'always'
      ? 'always'
      : keys.length > 1
        ? 'any'
        : keys[0] || 'always'
  if ((e?.type === 'keydown' && e.code === 'KeyA') || next === shapeQuality.value) {
    qualityKey.value++
    return
  }
  applyToSelected(next === 'always' ? { quality: undefined } : { quality: next, state: 'always' })
  commit()
}

// Listbox тоглит выбор: повторный клик по отмеченной строке в булевом режиме приходит
// null — это не сброс привязки. «По значению» снятое последнее состояние возвращает
// фигуру во «всегда», а отмеченное «Всегда» снимает остальные. Ctrl+A списка («все
// строки») пропускаем: это хоткей стола «выделить все фигуры», он сработает следом.
function onBindingChange({ originalEvent: e, value }) {
  if (!multiState.value) {
    if (value == null) keepBinding()
    else setShapeState(value)
    return
  }
  if (e?.type === 'keydown' && e.code === 'KeyA') return keepBinding()
  const pickedAlways = value.includes('always') && shapeState.value !== 'always'
  const keys = value.filter((k) => k !== 'always')
  setShapeState(
    pickedAlways
      ? 'always'
      : joinStateKeys(
          keys,
          declaredStates.value.map((s) => s.key)
        )
  )
}
</script>

<template>
  <div class="space-y-2.5">
    <p v-if="isPresetSymbol" class="tms-hint">
      Вид фигуры задаёт набор — здесь правятся только её привязки к состоянию и качеству.
    </p>
    <!-- Подпись: содержимое; шрифт — ниже, после цвета. Обводки, заливки и скругления у
         неё нет. -->
    <template v-if="isTextShape && !isPresetSymbol">
      <div>
        <div class="tms-field-label mb-1">Текст</div>
        <!-- Пустая подпись остаётся фигурой и рисуется иконкой (её текст
             приходит с холста, если она помечена правимой); убрать её — Del,
             как любую другую. Enter добавляет строку. -->
        <Textarea
          :model-value="textValue"
          rows="2"
          auto-resize
          size="small"
          class="w-full"
          placeholder="Текст подписи"
          @update:model-value="setText"
          @blur="commitText"
        />
      </div>
    </template>
    <!-- Цвет — первым у любой фигуры, у подписи сразу после текста: порядок полей тот же,
         что в инспекторе холста. -->
    <label v-if="!isPresetSymbol" class="flex items-center justify-between cursor-pointer">
      <span class="tms-field-label">
        {{ isTextShape ? 'Цвет' : 'Цвет линии' }}
        <span v-if="strokeMixed" class="text-xs text-surface-400">разные</span>
      </span>
      <ColorField :model-value="strokeColor" @update:model-value="setStroke" @change="commit" />
    </label>
    <template v-if="isTextShape && !isPresetSymbol">
      <label class="flex items-center justify-between">
        <span class="tms-field-label">
          Размер,
          <span class="normal-case">pt</span>
        </span>
        <InputNumber
          :model-value="textSize"
          :min="4"
          :max="72"
          :step="1"
          v-bind="STEPPER_PROPS"
          size="small"
          input-class="w-12! text-center"
          @update:model-value="setTextSize"
          @blur="commit"
        />
      </label>
      <label class="flex items-center justify-between">
        <span class="tms-field-label">Шрифт</span>
        <!-- Пункты рисуются своим же семейством — выбор виден до применения. -->
        <Select
          :model-value="textFont"
          :options="FONT_FAMILIES"
          option-label="label"
          option-value="value"
          size="small"
          class="w-40"
          @update:model-value="setTextFont"
        >
          <template #option="{ option }">
            <span :style="{ fontFamily: option.value }">{{ option.label }}</span>
          </template>
        </Select>
      </label>
      <label class="flex items-center gap-2 cursor-pointer">
        <Checkbox
          :model-value="!!selectedShape.bold"
          binary
          input-id="se-text-bold"
          @update:model-value="setTextBold"
        />
        <span class="text-surface-700">Жирный</span>
      </label>
      <!-- Выравнивание = якорь роста: точка привязки стоит на месте, текст
           растёт от неё (те же варианты, что у подписи на холсте). -->
      <label class="flex items-center justify-between">
        <span class="tms-field-label">Выравнивание</span>
        <SelectButton
          :model-value="textAlign"
          :options="ALIGN_OPTIONS"
          option-value="value"
          data-key="value"
          :allow-empty="false"
          size="small"
          @update:model-value="setTextAlign"
        >
          <template #option="{ option }">
            <i :class="option.icon" v-tooltip.top="option.tip" />
          </template>
        </SelectButton>
      </label>
      <!-- Текст из тега: содержимое подписи в рантайме заменяет значение
           сигнала. Сам текст в символе остаётся заглушкой (её видно в
           редакторе, на холсте и в схеме до прихода данных). -->
      <label class="flex items-center gap-2 cursor-pointer">
        <Checkbox
          :model-value="!!selectedShape.valueText"
          binary
          input-id="se-text-value"
          @update:model-value="setValueText"
        />
        <span class="text-surface-700">Показывает значение тега</span>
      </label>
      <Message v-if="valueTextConflict" severity="warn" variant="simple" size="small">
        Значение тега может показывать только одна подпись — сними флаг с остальных.
      </Message>
      <!-- Параметр: текст правится у каждого экземпляра на холсте, а здешний
           остаётся значением по умолчанию и подписью поля в инспекторе. У
           подписи со значением тега его нет: содержимое приходит из рантайма,
           и правка на холсте всё равно была бы затёрта. -->
      <label v-if="!selectedShape.valueText" class="flex items-center gap-2 cursor-pointer">
        <Checkbox
          :model-value="!!selectedShape.param"
          binary
          input-id="se-text-param"
          @update:model-value="setParam"
        />
        <span class="text-surface-700">Правится на холсте</span>
      </label>
    </template>
    <!-- Остальной вид фигуры (толщина, заливка, скругление) — у символа из набора его
         задаёт поставка, остаются только привязки ниже. -->
    <template v-if="!isPresetSymbol">
      <!-- У «разных» (поле «—») «+»/«−» и ↑/↓ сдвигают каждую фигуру на шаг, введённое
           число ставится всем. -->
      <label
        v-if="hasStrokeWidth"
        class="flex items-center justify-between"
        @mousedown.capture="stepStrokeWidth"
        @keydown.capture="stepStrokeWidth"
      >
        <span class="tms-field-label">
          Толщина,
          <span class="normal-case">px</span>
        </span>
        <InputNumber
          :model-value="strokeWidth"
          :min="STROKE_WIDTH.min"
          :max="STROKE_WIDTH.max"
          :step="STROKE_WIDTH.step"
          :max-fraction-digits="1"
          v-bind="STEPPER_PROPS"
          size="small"
          input-class="w-12! text-center"
          placeholder="—"
          @update:model-value="setStrokeWidth"
          @blur="commit"
        />
      </label>
      <!-- Свотч заливки — справа на строке чекбокса (появляется при включении),
           чтобы тумблер не добавлял новую строку. Высота строки — по свотчу (30px):
           ниже неё строка росла бы при включении, и панель прыгала. -->
      <div v-if="hasFill" class="flex min-h-[30px] items-center justify-between">
        <label class="flex items-center gap-2 cursor-pointer">
          <!-- indeterminate — заливка есть у части выделенных: галка не врёт,
               что её нет, а первый клик включает всем. -->
          <Checkbox
            :model-value="fillEnabled"
            :indeterminate="fillMixed"
            binary
            input-id="se-fill"
            @update:model-value="toggleFill"
          />
          <span class="text-surface-700">Заливка</span>
        </label>
        <ColorField
          v-if="fillEnabled"
          :model-value="fillColor"
          @update:model-value="setFill"
          @change="commit"
        />
      </div>
      <label v-if="hasRounding" class="flex items-center gap-2 cursor-pointer">
        <Checkbox
          :model-value="roundedEnabled"
          :indeterminate="roundedMixed"
          binary
          input-id="se-rounded"
          @update:model-value="toggleRounded"
        />
        <span class="text-surface-700">Скругление</span>
      </label>
    </template>
    <!-- Привязки — карточками под «Анимации», как в свойствах символа: та же настройка
         со стороны фигуры. К состоянию — только при включённой анимации состояния, к
         качеству — у любого символа. -->
    <div v-if="hasShapes" class="space-y-2 border-t border-surface-200 pt-4">
      <div class="tms-field-label">Анимации</div>
      <AnimationCard
        v-if="hasShapeState"
        icon="pi pi-eye text-cyan-500"
        title="Привязка"
        hint="к состоянию"
        data-test="state-binding"
        :class="{ 'pointer-events-none opacity-60': qualityBound }"
      >
        <!-- Пометка о качестве — в шапке, а не сменой подсказки: другой текст другой
             длины менял бы высоту карточки, и панель прыгала бы при каждом выборе. -->
        <template v-if="qualityBound || shapeState === null" #actions>
          <span class="tms-hint">
            {{ qualityBound ? 'задаёт качество' : 'у выделенных разная' }}
          </span>
        </template>
        <p class="tms-hint mb-2">
          {{
            multiState
              ? 'Где видна фигура: всегда или в отмеченных состояниях.'
              : 'Где видна фигура: всегда или только в одном состоянии.'
          }}
        </p>
        <!-- Значок строки — радио у единственного выбора и галка у набора: какой
             режим, видно до клика. -->
        <Listbox
          :key="bindingKey"
          :model-value="bindingModel"
          :options="stateBindings"
          option-label="label"
          option-value="value"
          :multiple="multiState"
          class="w-full text-xs"
          :pt="{ option: { class: 'gap-2 px-2! py-1.5!' } }"
          @change="onBindingChange"
        >
          <template #option="{ option, selected }">
            <i class="pi text-[11px]!" :class="bindingIcon(option.value, selected)" />
            <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
            <code v-if="option.code" class="font-mono text-[11px] text-surface-400">
              {{ option.code }}
            </code>
          </template>
        </Listbox>
      </AnimationCard>

      <!-- Привязка к качеству — тем же видом, что к состоянию: где видна фигура. -->
      <AnimationCard
        icon="pi pi-wave-pulse text-rose-500"
        title="Привязка"
        hint="к качеству"
        data-test="quality-binding"
      >
        <template v-if="shapeQuality === null" #actions>
          <span class="tms-hint">у выделенных разная</span>
        </template>
        <p class="tms-hint mb-2">Где видна фигура: всегда или при отмеченном качестве.</p>
        <Listbox
          :key="qualityKey"
          :model-value="qualityModel"
          :options="QUALITY_BINDINGS"
          option-label="label"
          option-value="value"
          multiple
          class="w-full text-xs"
          :pt="{ option: { class: 'gap-2 px-2! py-1.5!' } }"
          @change="onQualityChange"
        >
          <template #option="{ option, selected }">
            <i
              class="pi text-[11px]!"
              :class="
                option.value === 'always'
                  ? selected
                    ? 'pi-check-circle'
                    : 'pi-circle'
                  : selected
                    ? 'pi-check-square'
                    : 'pi-stop'
              "
            />
            <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
            <code v-if="QUALITY_CODES[option.value]" class="font-mono text-[11px] text-surface-400">
              {{ QUALITY_CODES[option.value] }}
            </code>
          </template>
        </Listbox>
      </AnimationCard>
    </div>
    <!-- Геометрия и текст правятся по одной фигуре: у пачки нет общего
         «размера», а массовая замена текста снесла бы разные подписи. -->
    <p v-if="multiCount > 1" class="pt-1 text-xs text-surface-400">
      Размер и текст — при выделении одной фигуры.
    </p>
  </div>
</template>
