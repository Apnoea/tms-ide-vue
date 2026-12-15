// @vitest-environment jsdom
// Имя проекта правится на месте: Enter сохраняет, Esc отменяет, пустое — «Без названия».
import { describe, it, expect } from 'vitest'
import { mountWithApp } from '../composables/test-utils'
import ProjectNameField from './ProjectNameField.vue'
import { useWorkspaceStore } from '../stores/useWorkspaceStore'
import { useUiStore } from '../stores/useUiStore'

async function mountField(name = null) {
  const wrapper = mountWithApp(ProjectNameField, { attachTo: document.body })
  useWorkspaceStore().setProjectName(name)
  await wrapper.vm.$nextTick()
  return wrapper
}

async function edit(wrapper, value, key) {
  await wrapper.find('button').trigger('click')
  const input = wrapper.find('input')
  await input.setValue(value)
  await input.trigger('keydown', { key })
  await wrapper.vm.$nextTick()
}

describe('ProjectNameField', () => {
  it('без имени — «Без названия»; щелчок открывает поле с текущим именем', async () => {
    const wrapper = await mountField()
    expect(wrapper.text()).toBe('Без названия')
    useWorkspaceStore().setProjectName('ПС Северная')
    await wrapper.vm.$nextTick()
    await wrapper.find('button').trigger('click')
    expect(wrapper.find('input').element.value).toBe('ПС Северная')
    wrapper.unmount()
  })

  it('Enter сохраняет имя без пробелов по краям', async () => {
    const wrapper = await mountField('Старое')
    await edit(wrapper, '  ПС Южная  ', 'Enter')
    expect(useWorkspaceStore().projectName).toBe('ПС Южная')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.text()).toBe('ПС Южная')
    wrapper.unmount()
  })

  it('Esc отменяет правку', async () => {
    const wrapper = await mountField('Старое')
    await edit(wrapper, 'Новое', 'Escape')
    expect(useWorkspaceStore().projectName).toBe('Старое')
    wrapper.unmount()
  })

  it('без правки длинное имя из .zip не обрезается', async () => {
    const long = 'П'.repeat(150)
    const wrapper = await mountField(long)
    await wrapper.find('button').trigger('click')
    await wrapper.find('input').trigger('keydown', { key: 'Enter' })
    expect(useWorkspaceStore().projectName).toBe(long)
    wrapper.unmount()
  })

  it('пустое имя снимает его — снова «Без названия»', async () => {
    const wrapper = await mountField('Старое')
    await edit(wrapper, '   ', 'Enter')
    expect(useWorkspaceStore().projectName).toBeNull()
    expect(wrapper.text()).toBe('Без названия')
    wrapper.unmount()
  })

  it('во время проектной операции правка закрыта', async () => {
    const wrapper = await mountField('Проект')
    useUiStore().setProjectBusy(true)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('button').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
