<script setup>
/**
 * Диапазоны: полоска-превью и, когда их правят здесь же, строки «цвет — от — до».
 * ОДИН вид на два места: зоны символа в редакторе и диапазоны провода/шины на холсте —
 * иначе шкала выглядела бы по-разному там, где задаётся, и там, где применяется.
 *
 * `readonly` — только полоска: у символа зоны задаются в редакторе, и на холсте нужен
 * не список чисел, а картина шкалы. Состоянием владеет вызывающий, наружу уходят
 * intent'ы (update/add/remove).
 */
import { computed } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import ColorField from './ColorField.vue'
import { rangeRowColor, RANGE_COLOR_PRESETS } from '../constants/animation'
import { rangeBarSegments } from '../utils/rangeBar'

const props = defineProps({
  ranges: { type: Array, default: () => [] },
  readonly: { type: Boolean, default: false },
  /**
   * Глаз у строки — превью зоны (редактор символов, как у состояний); `previewIndex` —
   * строка в превью, null — нет. Без `previewable` глаза нет (холст).
   */
  previewable: { type: Boolean, default: false },
  previewIndex: { type: Number, default: null },
})

defineEmits(['update-range', 'add-range', 'remove-range', 'preview'])

/** Сегменты полоски-превью; `null` — рисовать нечего (нет годных строк). */
const bar = computed(() => rangeBarSegments(props.ranges))

const rowColor = (r) => rangeRowColor(r) || RANGE_COLOR_PRESETS[0]

/** Пустая ячейка — порог не задан: граница открыта (см. rangeBar / simValues). */
const cellText = (v) => (Number.isFinite(v) ? String(v) : '')

/** Подпись границы в тултипе сегмента: число либо знак бесконечности. */
const boundText = (v, sign) => (v === null || v === undefined ? sign : String(v))
</script>

<template>
  <div>
    <!-- Полоска-превью: в столбике чисел не видно ни порядка, ни пропусков, ни того,
         какая полоса шире. Фон под сегментами остаётся там, где значения цвета не
         получат. При ЗАДАННЫХ строках пустую серую полосу и место под подписи держим
         всегда — иначе блок подпрыгивает, как только заполнят пороги; когда строк нет
         вовсе, шкале нечего показывать. -->
    <template v-if="ranges.length">
      <div class="relative mb-1 h-2 w-full overflow-hidden rounded-sm bg-surface-200">
        <!-- Сегмент переезжает, а не перескакивает: набираешь порог — граница зоны едет
             за цифрой, и видно, что именно правишь. -->
        <span
          v-for="(s, i) in bar?.segments || []"
          :key="i"
          v-tooltip.top="`${boundText(s.from, '-∞')} – ${boundText(s.to, '∞')}`"
          class="tms-range-seg absolute inset-y-0"
          :style="{ left: `${s.left}%`, width: `${s.width}%`, background: s.color }"
        />
      </div>
      <!-- Подписи концов: у строки с пустым порогом граница открыта (значение красится
           «и выше»), поэтому на этом конце шкалы стоит ∞, а не число. -->
      <div class="mb-2 flex h-3 justify-between font-mono text-[10px] leading-3 text-surface-400">
        <span>{{ bar ? (bar.openLeft ? '-∞' : bar.from) : '' }}</span>
        <span>{{ bar ? (bar.openRight ? '∞' : bar.to) : '' }}</span>
      </div>
    </template>

    <template v-if="!readonly">
      <div class="space-y-1">
        <div v-for="(r, idx) in ranges" :key="idx" class="flex items-center gap-1.5">
          <!-- Глаз — превью зоны на столе, как у строки состояния; повторный клик снимает. -->
          <button
            v-if="previewable"
            type="button"
            v-tooltip.top="
              previewIndex === idx ? 'Убрать превью зоны' : 'Показать символ в этой зоне'
            "
            :data-zone-preview="idx"
            class="flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded transition-colors"
            :class="
              previewIndex === idx
                ? 'bg-primary-50 text-primary-600'
                : 'text-surface-300 hover:text-surface-600'
            "
            @click="$emit('preview', previewIndex === idx ? null : idx)"
          >
            <i class="pi pi-eye text-xs!" />
          </button>
          <!-- Цвет ПЕРВЫМ (после глаза превью): он метка строки, а не настройка в конце —
               взгляд связывает его с числами. Границы по содержимому (пять знаков),
               удаление справа. -->
          <ColorField
            :model-value="rowColor(r)"
            class="shrink-0"
            @update:model-value="$emit('update-range', idx, 'color', $event)"
          />
          <!-- Низ ПЕРВОЙ строки не правится и всегда показывает нуль: шкала начинается
               с него (пустое поле читалось бы как «порог не задан»). -->
          <InputText
            :model-value="idx === 0 ? cellText(r.min) || '0' : cellText(r.min)"
            :disabled="idx === 0"
            size="small"
            class="w-14! font-mono"
            inputmode="decimal"
            @change="$emit('update-range', idx, 'min', $event.target.value)"
          />
          <span class="text-surface-400 text-xs">–</span>
          <InputText
            :model-value="cellText(r.max)"
            size="small"
            class="w-14! font-mono"
            inputmode="decimal"
            @change="$emit('update-range', idx, 'max', $event.target.value)"
          />
          <Button
            v-tooltip.bottom="'Удалить строку'"
            icon="pi pi-times"
            severity="secondary"
            text
            size="small"
            class="tms-row-btn ml-auto shrink-0"
            @click="$emit('remove-range', idx)"
          />
        </div>
      </div>

      <!-- Пунктирный плейсхолдер `tms-add-row` — тот же, что у «+ состояние» в
           инспекторе символа: оба блока стоят рядом и добавляют строку в список. -->
      <button type="button" class="tms-add-row mt-1 w-full" @click="$emit('add-range')">
        <i class="pi pi-plus text-[10px]!" />
        диапазон
      </button>
    </template>
  </div>
</template>
