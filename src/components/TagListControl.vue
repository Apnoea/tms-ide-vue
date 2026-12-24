<script setup>
/**
 * Контрол tag-list'а (в шапке, рядом с действиями проекта): загрузка/замена
 * файла тегов + счётчик и замена в привязках. Сама загрузка — в `useTagList` (её же
 * зовёт пустой tag-picker). Здесь только вид кнопок и восстановление на старте.
 */
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Badge from 'primevue/badge'
import { storeToRefs } from 'pinia'
import TagRebindDialog from './TagRebindDialog.vue'
import { useProjectStore } from '../stores/useProjectStore'
import { TAGS_KEY, useTagList, tagListTip } from '../composables/useTagList'
import { useTagRebind } from '../composables/useTagRebind'
import { idbGet } from '../services/idb'

const project = useProjectStore()
const { tags, tagSource } = storeToRefs(project)
const { pickTagList, tryRestoreTagListHandle } = useTagList()
const { openRebind } = useTagRebind()

// Есть ли сохранённый tag-list. Реактивный `tags` на маунте пуст (restore
// асинхронный), и кнопка мигала бы filled(primary)→text — стартуем с «есть»
// и уточняем по IDB; для общего случая (теги были) перехода нет.
const hasPersistedTags = ref(true)
const tagListPresent = computed(() => tags.value.length > 0 || hasPersistedTags.value)
const buttonTip = computed(() =>
  tagListPresent.value ? tagListTip(tagSource.value, tags.value.length) : 'Загрузить tag-list'
)

onMounted(async () => {
  hasPersistedTags.value = !!(await idbGet(TAGS_KEY))
  tryRestoreTagListHandle()
})
</script>

<template>
  <div class="flex items-center gap-1">
    <Button
      v-tooltip.bottom="buttonTip"
      icon="pi pi-tags"
      :severity="tagListPresent ? 'secondary' : 'primary'"
      :text="tagListPresent"
      label="Tag-list"
      size="small"
      @click="pickTagList()"
    />
    <Badge
      v-if="tags.length"
      :value="tags.length"
      size="small"
      class="bg-surface-200! text-surface-600!"
    />
    <Button
      v-if="tags.length"
      v-tooltip.bottom="'Замена в привязках: префикс или суффикс имён тегов во всех формах'"
      icon="pi pi-arrow-right-arrow-left"
      severity="secondary"
      text
      size="small"
      @click="openRebind"
    />
    <TagRebindDialog />
  </div>
</template>
