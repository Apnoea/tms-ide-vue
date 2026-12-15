<script setup>
/**
 * Имя проекта в шапке: с ним выгружается архив (`<имя>.zip`), при открытии архива оно
 * берётся из имени файла. Щелчок — правка на месте: Enter или уход из поля сохраняет,
 * Esc отменяет; пустое имя — «Без названия». На время проектной операции правка закрыта:
 * импорт сам ставит имя.
 */
import { computed, nextTick, ref } from 'vue'
import InputText from 'primevue/inputtext'
import { useWorkspaceStore } from '../stores/useWorkspaceStore'
import { useUiStore } from '../stores/useUiStore'

const PROJECT_NAME_MAX = 100

const workspace = useWorkspaceStore()
const ui = useUiStore()
const editing = ref(false)
const draft = ref('')
const inputRef = ref(null)

const tip = computed(() =>
  workspace.projectName
    ? `${workspace.projectName} — с этим именем выгружается архив. Щёлкни, чтобы изменить`
    : 'Имя проекта — с ним выгружается архив. Щёлкни, чтобы задать'
)

async function start() {
  draft.value = workspace.projectName || ''
  editing.value = true
  await nextTick()
  const el = inputRef.value?.$el
  el?.focus()
  el?.select()
}

// Повторный вызов (blur после Enter/Esc, когда поле уже убрано) ничего не делает.
function commit() {
  if (!editing.value) return
  editing.value = false
  // Не правили — не пишем: имя из длинного имени .zip обрезалось бы по maxlength.
  if (draft.value === (workspace.projectName || '')) return
  workspace.setProjectName(draft.value.slice(0, PROJECT_NAME_MAX))
}

function cancel() {
  editing.value = false
}
</script>

<template>
  <InputText
    v-if="editing"
    ref="inputRef"
    v-model="draft"
    size="small"
    :maxlength="PROJECT_NAME_MAX"
    aria-label="Имя проекта"
    class="h-7! w-64 min-w-0 py-0! text-sm!"
    @keydown.enter.prevent="commit"
    @keydown.esc.prevent="cancel"
    @blur="commit"
  />
  <button
    v-else
    v-tooltip.bottom="tip"
    type="button"
    class="min-w-0 cursor-text truncate rounded px-1 text-sm text-surface-500 hover:bg-surface-100 hover:text-surface-700 disabled:cursor-default disabled:hover:bg-transparent"
    :disabled="ui.projectBusy"
    @click="start"
  >
    {{ workspace.projectName || 'Без названия' }}
  </button>
</template>
