<script setup>
/**
 * Глаз превью в строке свойств символа — у состояния, статуса качества и зоны: «какая
 * строка ↔ что видно на столе». Повторный клик снимает превью; подсказка говорит, что
 * сделает клик. Атрибуты вызывающего (`data-*`) ложатся на саму кнопку.
 */
defineProps({
  active: { type: Boolean, default: false },
  /** Подсказка неактивного глаза — что покажет клик. */
  showTip: { type: String, required: true },
  /** Подсказка активного — что вернёт клик. */
  hideTip: { type: String, required: true },
})

defineEmits(['toggle'])
</script>

<template>
  <button
    type="button"
    v-tooltip.top="active ? hideTip : showTip"
    class="flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded transition-colors"
    :class="active ? 'bg-primary-50 text-primary-600' : 'text-surface-300 hover:text-surface-600'"
    @click="$emit('toggle')"
  >
    <i class="pi pi-eye text-xs!" />
  </button>
</template>
