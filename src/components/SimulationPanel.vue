<script setup>
/**
 * Панель симуляции — контент правой панели, пока превью запущено. Показывает теги,
 * привязанные в текущей форме, и задаёт им значения: превью считает по ним то же, что
 * рантайм считает по данным с объекта (пороги диапазонов, коды состояний, текст
 * подписи). Незаданный тег получает случайное значение на каждом тике.
 *
 * Контрол по РОЛИ тега (`kind` из `useSimulation.formTags`), а не по типу из tag-list:
 * состояние выбирается из списка символа, булев — тумблером, аналоговый — числом. Тип
 * уточняет только значение: строковый тег вводится текстом.
 */
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import ToggleSwitch from 'primevue/toggleswitch'
import { rangeRowColor } from '../constants/animation'
import { QUALITY_COLORS, QUALITY_LABELS, QUALITY_STATUSES } from '../constants/quality'
import { isStringType } from '../services/tagList'
import { rangeRowFor, zoneLabel, zoneValueFor } from '../utils/simValues'
import InspectorHeading from './InspectorHeading.vue'
import SearchField from './SearchField.vue'

const props = defineProps({
  /**
   * `[{ tag, kind: 'state'|'bool'|'value', states?, rangeSource?, type, quality }]`;
   * `quality` — качество тега видно на схеме (у него строка качества).
   */
  tags: { type: Array, required: true },
  /** Заданные вручную значения: `Map<tag, значение>`; остальные теги случайные. */
  values: { type: Object, required: true },
  /** Качество тегов: `Map<tag, 'uncertain' | 'bad'>`; нет записи — хорошее. */
  qualities: { type: Object, default: () => new Map() },
  /**
   * Теги выделенных на холсте элементов: пока выделение есть, список сужается до них —
   * настраивают тот символ, на который смотрят.
   */
  selected: { type: Object, default: () => new Set() },
  /** Что выделено на холсте — лист заголовка «Симуляция › Символ»; null — ничего. */
  selectionLeaf: { type: String, default: null },
})

const emit = defineEmits(['set-tag', 'set-quality', 'reset', 'clear-selection', 'close'])

const query = ref('')

/**
 * Выделение на холсте сужает список до своих тегов (без выделения — вся форма), поиск
 * сужает дальше: подстрока по имени, регистр не важен — как в поиске по схеме.
 */
const visibleTags = computed(() => {
  const base = props.selected.size
    ? props.tags.filter((t) => props.selected.has(t.tag))
    : props.tags
  const q = query.value.trim().toLowerCase()
  return q ? base.filter((t) => t.tag.toLowerCase().includes(q)) : base
})

/** Пустой список: причина у него разная, и подсказка обязана называть именно её. */
const emptyText = computed(() => {
  const q = query.value.trim()
  if (q) return `Ничего не нашлось по «${q}»`
  if (props.selected.size) return 'У выделенного нет привязанных тегов'
  return 'В этой форме нет привязанных тегов'
})

const valueOf = (tag) => props.values.get(tag) ?? null

/**
 * У булева тега три состояния, а тумблер двухпозиционный, поэтому клик читается ПО
 * ПОЛОВИНЕ дорожки (левая — выкл, правая — вкл): из «не задано» выкл ставится одним
 * кликом, а не через вкл. Клавиатурный Space остаётся переключением.
 */
function setBoolAt(tag, event) {
  const box = event.currentTarget.getBoundingClientRect()
  emit('set-tag', tag, event.clientX - box.left >= box.width / 2)
}

/**
 * Незаданный тумблер подписан «случайно»: иначе он неотличим от зафиксированного «выкл».
 * Подпись, а не бледность — полупрозрачный тумблер читался как выключенный контрол.
 */
const boolHint = (tag) =>
  props.values.has(tag) ? '' : 'Значение случайное: кликни по нужной половине'

/** Роль тега — запасная подпись, когда типа в tag-list нет. */
const kindLabel = (t) =>
  t.kind === 'state' ? 'состояние' : t.kind === 'bool' ? 'булев' : 'значение'

const stateOptions = (t) =>
  (t.states || [])
    .filter((s) => s.code !== '' && s.code != null)
    .map((s) => ({ label: s.label || s.key, value: s.code }))

/**
 * Зоны диапазонов аналогового тега — кнопками под строкой: чтобы проверить окраску
 * символа по зоне, не нужно помнить его пороги. Клик ставит значение внутри зоны
 * (`zoneValueFor`); зона, которую целиком перекрывает строка выше, не выбирается —
 * покрасить ею нельзя и в рантайме.
 */
const zonesByTag = computed(() => {
  const out = new Map()
  for (const t of visibleTags.value) {
    if (t.kind !== 'value') continue
    const zones = (t.rangeSource?.ranges || [])
      .filter((row) => rangeRowColor(row))
      .map((row) => ({
        row,
        color: rangeRowColor(row),
        label: zoneLabel(t.rangeSource.ranges, row),
        value: zoneValueFor(t.rangeSource, row),
      }))
    if (zones.length) out.set(t.tag, zones)
  }
  return out
})

/** Зона активна, когда в неё попадает ЗАДАННОЕ значение (случайное панель не знает). */
const zoneActive = (t, zone) =>
  props.values.has(t.tag) && rangeRowFor(t.rangeSource, valueOf(t.tag)) === zone.row

const zoneTip = (zone) =>
  zone.value === null
    ? 'Зону перекрывает строка выше — значение сюда не попадёт'
    : `Значение ${zone.value}`

/**
 * Качество тега — кнопками, как зоны: хорошее по умолчанию, сомнительное и плохое
 * показывают значок у символа (точка — цвет значка).
 */
const qualityOf = (tag) => props.qualities.get(tag) || 'good'
const QUALITY_OPTIONS = ['good', ...QUALITY_STATUSES]
const qualityDot = (status) => (status === 'good' ? null : { background: QUALITY_COLORS[status] })
</script>

<template>
  <div class="h-full flex flex-col">
    <!-- Путь — как у инспектора: при выделении список сужен до его тегов, клик по
         «Симуляция» снимает выделение и возвращает теги всей формы. Крестик справа —
         как у редактора символов: закрывает панель, то есть останавливает симуляцию. -->
    <div class="min-h-14 px-4 border-b border-surface-200 bg-surface-0 flex items-center gap-2">
      <InspectorHeading
        root="Симуляция"
        :leaf="selectionLeaf"
        back-tip="К тегам всей формы · Esc"
        @back="emit('clear-selection')"
      />
      <Button
        v-tooltip.bottom="'Остановить симуляцию'"
        icon="pi pi-times"
        severity="secondary"
        text
        size="small"
        class="tms-icon-btn ml-auto shrink-0"
        data-test="sim-close"
        @click="emit('close')"
      />
    </div>

    <!-- Поиск закреплён: список тегов формы уезжает под скролл. Пояснений над ним нет —
         незаданное значение подписано «случайно» в самой строке, а сужение до
         выделенного видно по заголовку «Симуляция › …». -->
    <div v-if="tags.length" class="px-4 pt-4 flex items-center gap-1">
      <SearchField
        v-model="query"
        class="min-w-0 flex-1"
        placeholder="Поиск по имени тега…"
        @keyup.esc="query = ''"
      />
      <!-- Сброс ВСЕХ заданных значений: круговая стрелка отличает его от крестика,
           который снимает значение одной строки. Кнопка есть всегда и прячется
           `invisible`, а не `v-if`: место держится по обеим осям — иначе на первом
           заданном значении и на сбросе менялись бы ширина поиска и высота строки. -->
      <Button
        v-tooltip.left="'Вернуть всем тегам случайные значения и хорошее качество'"
        icon="pi pi-refresh"
        severity="secondary"
        text
        size="small"
        class="tms-icon-btn shrink-0"
        :class="{ invisible: !(values.size || qualities.size) }"
        data-test="sim-reset"
        @click="emit('reset')"
      />
    </div>

    <div class="flex-1 min-h-0 p-4 overflow-y-auto text-sm space-y-3">
      <div v-if="!visibleTags.length" class="tms-empty">
        <i class="pi text-3xl mb-3 opacity-60" :class="query.trim() ? 'pi-search' : 'pi-tags'" />
        <div class="tms-empty-title">{{ emptyText }}</div>
      </div>

      <!-- Строка тега: слева тип и имя, справа значение; у тега с диапазонами под ней
           кнопки зон. -->
      <div v-for="t in visibleTags" :key="t.tag">
        <div class="flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <div class="tms-hint">{{ t.type || kindLabel(t) }}</div>
            <div v-tooltip.top="t.tag" class="truncate font-mono text-[11px] text-surface-800">
              {{ t.tag }}
            </div>
          </div>

          <span class="flex shrink-0 items-center gap-1">
            <template v-if="t.kind === 'bool'">
              <!-- Тот же вид, что у плейсхолдера «случайно» в числовых полях и списках. -->
              <span v-if="!values.has(t.tag)" class="text-xs text-surface-500">случайно</span>
              <span
                v-tooltip.left="boolHint(t.tag)"
                class="inline-flex"
                @click.capture.prevent="(e) => setBoolAt(t.tag, e)"
              >
                <ToggleSwitch
                  :model-value="!!valueOf(t.tag)"
                  @update:model-value="(v) => emit('set-tag', t.tag, v)"
                />
              </span>
            </template>
            <Select
              v-else-if="t.kind === 'state'"
              :model-value="valueOf(t.tag)"
              :options="stateOptions(t)"
              option-label="label"
              option-value="value"
              placeholder="случайно"
              size="small"
              class="w-32"
              @update:model-value="(v) => emit('set-tag', t.tag, v)"
            />
            <!-- Пустое поле — снова случайно, как очищенное числовое. -->
            <InputText
              v-else-if="isStringType(t.type)"
              :model-value="valueOf(t.tag) ?? ''"
              placeholder="случайно"
              size="small"
              class="w-32"
              @update:model-value="(v) => emit('set-tag', t.tag, v || null)"
            />
            <InputNumber
              v-else
              :model-value="valueOf(t.tag)"
              :max-fraction-digits="3"
              placeholder="случайно"
              size="small"
              input-class="w-24! text-center"
              @update:model-value="(v) => emit('set-tag', t.tag, v)"
            />
            <!-- Кнопка есть всегда, незаданному значению — `invisible`: место держится
                 по обеим осям, первое заданное значение не сдвигает контрол и не меняет
                 высоту строки. -->
            <Button
              v-tooltip.left="'Вернуть случайное значение'"
              icon="pi pi-times"
              severity="secondary"
              text
              size="small"
              class="tms-row-btn shrink-0"
              :class="{ invisible: !values.has(t.tag) }"
              data-test="sim-clear"
              @click="emit('set-tag', t.tag, null)"
            />
          </span>
        </div>

        <div v-if="zonesByTag.get(t.tag)" class="mt-1.5 flex flex-wrap gap-1">
          <!-- Недостижимая зона гасится классом, а не `disabled`: у выключенной кнопки
               тултип не показывается, а объяснить, почему она не нажимается, нужно. -->
          <button
            v-for="(z, i) in zonesByTag.get(t.tag)"
            :key="i"
            v-tooltip.top="zoneTip(z)"
            type="button"
            class="flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors"
            :class="
              z.value === null
                ? 'cursor-not-allowed border-surface-200 text-surface-600 opacity-40'
                : zoneActive(t, z)
                  ? 'cursor-pointer border-primary-400 bg-primary-50 text-primary-700'
                  : 'cursor-pointer border-surface-200 text-surface-600 hover:border-surface-400'
            "
            @click="z.value !== null && emit('set-tag', t.tag, z.value)"
          >
            <span class="h-2 w-2 shrink-0 rounded-sm" :style="{ background: z.color }" />
            {{ z.label }}
          </button>
        </div>

        <!-- Качество тега: одно на тег, все его элементы согласованы, как со значением.
             Только у тегов, чьё качество видно на схеме. -->
        <div
          v-if="t.quality"
          class="mt-1.5 flex flex-wrap gap-1"
          role="group"
          :aria-label="`Качество ${t.tag}`"
        >
          <button
            v-for="q in QUALITY_OPTIONS"
            :key="q"
            type="button"
            :data-quality="q"
            class="flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors"
            :class="
              qualityOf(t.tag) === q
                ? 'border-primary-400 bg-primary-50 text-primary-700'
                : 'border-surface-200 text-surface-600 hover:border-surface-400'
            "
            :aria-pressed="qualityOf(t.tag) === q"
            @click="emit('set-quality', t.tag, q === 'good' ? null : q)"
          >
            <span
              v-if="qualityDot(q)"
              class="h-2 w-2 shrink-0 rounded-full"
              :style="qualityDot(q)"
            />
            {{ QUALITY_LABELS[q].toLowerCase() }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
