// Покрываем оркестрацию проектных операций (переключение / CRUD форм / импорт / экспорт).
// Реальные: dia.Graph + workspace-стор (Pinia). Мокаем canvas-singleton, notify,
// I/O-слои (projectZip/exporter/projectLoader/registry) и инжектим бэг зависимостей.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { dia } from '@joint/core'
import { tmsNamespace } from '../stencils/tmsStencil'
import { useWorkspaceStore } from '../stores/useWorkspaceStore'

// Отчёт сверки портов возвращаем как настоящая функция — вызывающий читает detached.
vi.mock('../stencils/svgInjector', () => ({
  reinjectAllStencils: vi.fn(() => ({ changed: 0, detached: [] })),
  syncStencilInstances: vi.fn(() => ({ changed: 0, detached: [] })),
}))
// registerStencil возвращает успех: false = id символа вне маски (реальный
// реестр отклоняет такие), поэтому по умолчанию true.
vi.mock('../stencils/registry', () => ({
  getStencilById: vi.fn(() => null),
  // Экспорт кладёт в архив ВСЮ палитру, а не только символы со схем.
  getAllStencils: vi.fn(() => []),
  registerStencil: vi.fn(() => true),
  isPresetStencil: (s) => !!s?.preset?.id,
}))
vi.mock('../services/exporter', () => ({
  exportProject: vi.fn(() => ({ svgText: '<svg/>', animationsJson: '{}' })),
}))
vi.mock('../services/projectLoader', () => ({ parseSvgProject: vi.fn() }))
// Раскладка и сборка формы проверки тегов — в своём тесте; здесь только оркестрация.
vi.mock('../services/tagCheckForm', () => ({
  TAG_CHECK_STENCIL_ID: 'cell_tag',
  TAG_CHECK_FORM_ID: 'tag_check',
  TAG_CHECK_TITLE: 'Проверка тегов',
  buildTagCheckGraph: vi.fn((tags) => ({ cells: tags.map((t) => ({ id: t.name })) })),
  tagCheckDescription: (count) => `Тегов: ${count}`,
}))
vi.mock('../services/projectZip', () => ({
  buildProjectZipBlob: vi.fn(() => 'BLOB'),
  downloadBlob: vi.fn(),
  pickProjectArchive: vi.fn(),
  readProjectZipFile: vi.fn(),
}))

// Запись файлов в src/library/ — dev-плагин по HTTP; в тесте только факт вызова.
vi.mock('../services/stencilLibrary', () => ({ persistStencilsToDisk: vi.fn(async () => true) }))

// stencilOverrides — IDB-персист правок символов; в тесте детерминируем.
// stencilSignature — упрощённая, но чувствительная к json+svg (для ветки changed).
vi.mock('../services/stencilOverrides', () => ({
  loadStencilOverrides: vi.fn(async () => []),
  replaceStencilOverrides: vi.fn(async () => true),
  stencilSignature: (j, s) => `${JSON.stringify(j ?? {})}|${s || ''}`,
}))

// Наборы: приём из архива и исходники установленных — детерминируем, логика наложения
// проверена в usePresets/presetPatch.
const mockPresets = vi.hoisted(() => ({
  installed: [],
  bases: new Map(),
  report: { installed: [], updated: [], older: [], skipped: [], saved: true },
}))
const mockAdopt = vi.hoisted(() => vi.fn(async () => mockPresets.report))
vi.mock('./usePresets', () => ({ usePresets: () => ({ adoptProjectPresets: mockAdopt }) }))
vi.mock('../services/presetLibrary', () => ({
  loadPresets: vi.fn(async () => mockPresets.installed),
  presetStencilBase: (id) => mockPresets.bases.get(id) || null,
  rebaseOverrides: (items) => ({
    items,
    changed: false,
    report: { kept: [], dropped: [], drawingReset: [] },
  }),
}))

const mockNotify = { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
vi.mock('./useNotify', () => ({ useNotify: () => mockNotify, TOAST_LIFE: {} }))

const mockCanvas = {
  graphRef: ref(null),
  paperRef: ref(null),
  bumpVersion: vi.fn(),
  clearSelection: vi.fn(),
  fitToContent: vi.fn(),
  markDirty: vi.fn(),
  markExported: vi.fn(),
  highlightedTag: ref(null),
  toggleHighlightedTag: vi.fn((tag) => (mockCanvas.highlightedTag.value = tag)),
}
vi.mock('./useCanvas', () => ({ useCanvas: () => mockCanvas }))

import { useProject } from './useProject'
import { reinjectAllStencils, syncStencilInstances } from '../stencils/svgInjector'
import { parseSvgProject } from '../services/projectLoader'
import { getAllStencils, getStencilById, registerStencil } from '../stencils/registry'
import { loadStencilOverrides, replaceStencilOverrides } from '../services/stencilOverrides'
import { buildProjectZipBlob, pickProjectArchive, readProjectZipFile } from '../services/projectZip'
import { persistStencilsToDisk } from '../services/stencilLibrary'
import { exportProject } from '../services/exporter'

// Свежие моки инжектируемых зависимостей на каждый тест.
function makeDeps(overrides = {}) {
  return {
    restoringHistory: ref(false),
    autosave: {
      saveActiveForm: vi.fn(async () => {}),
      persistMeta: vi.fn(async () => true),
      replaceProject: vi.fn(async () => true),
      readTagsText: vi.fn(async () => null),
      persistForm: vi.fn(async () => true),
      removeFormPersist: vi.fn(async () => {}),
      // Корзина форм: удаление кладёт в неё запись, возврат — вынимает.
      loadTrash: vi.fn(async () => []),
      pushTrash: vi.fn(async () => true),
      popTrash: vi.fn(async () => null),
      ...overrides.autosave,
    },
    undo: { cancelPendingSnapshot: vi.fn(), initHistory: vi.fn(), ...overrides.undo },
    simulation: { stopSimulation: vi.fn(), simulating: ref(false), ...overrides.simulation },
  }
}

describe('useProject', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockCanvas.graphRef.value = new dia.Graph({}, { cellNamespace: tmsNamespace })
    mockCanvas.paperRef.value = { id: 'paper', freeze() {}, unfreeze() {} }
    mockCanvas.highlightedTag.value = null
    vi.clearAllMocks()
    parseSvgProject.mockReset()
    getStencilById.mockReturnValue(null)
    registerStencil.mockReturnValue(true) // тест на отклонённый id ставит свою
    mockPresets.installed = []
    mockPresets.bases = new Map()
    mockPresets.report = { installed: [], updated: [], older: [], skipped: [], saved: true }
  })

  function seedForms(list, active) {
    useWorkspaceStore().loadForms(list, active)
  }

  describe('selectForm', () => {
    it('сохраняет текущую, переключает активную, грузит выбранную, сбрасывает undo', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { selectForm } = useProject(deps)
      await selectForm('b')

      expect(deps.autosave.saveActiveForm).toHaveBeenCalled()
      expect(useWorkspaceStore().activeFormId).toBe('b')
      expect(deps.autosave.persistMeta).toHaveBeenCalled()
      expect(deps.undo.initHistory).toHaveBeenCalled()
      expect(mockCanvas.clearSelection).toHaveBeenCalled()
    })

    it('инъекция разметки идёт ПОСЛЕ разморозки paper', async () => {
      // У замороженного paper'а нет представлений добавленных ячеек, поэтому
      // reinjectAllStencils внутри заморозки молча ничего не рисует — на схеме
      // остаются только провода (символы отрисовываются пустым body). Порядок:
      // freeze → fromJSON → unfreeze → инъекция.
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const unfreeze = vi.fn()
      mockCanvas.paperRef.value = { id: 'paper', freeze: vi.fn(), unfreeze }
      const { selectForm } = useProject(makeDeps())
      await selectForm('b')

      expect(unfreeze).toHaveBeenCalled()
      expect(unfreeze.mock.invocationCallOrder[0]).toBeLessThan(
        reinjectAllStencils.mock.invocationCallOrder[0]
      )
    })

    it('вписывает контент новой формы в область видимости', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const { selectForm } = useProject(makeDeps())
      await selectForm('b')
      await nextTick()
      // Иначе форма, нарисованная не у левого-верхнего угла, открывается за кадром:
      // zoom/translate остаются от прошлой формы.
      expect(mockCanvas.fitToContent).toHaveBeenCalled()
    })

    it('гасит pending snapshot ДО первого await (иначе таймер пишет граф A под ключ B)', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { selectForm } = useProject(deps)
      await selectForm('b')
      // cancelPendingSnapshot вызывается до первого await (saveActiveForm).
      expect(deps.undo.cancelPendingSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
        deps.autosave.saveActiveForm.mock.invocationCallOrder[0]
      )
    })

    it('no-op при выборе уже активной формы', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      const deps = makeDeps()
      const { selectForm } = useProject(deps)
      await selectForm('a')
      expect(deps.autosave.saveActiveForm).not.toHaveBeenCalled()
    })
  })

  describe('projectBusy (взаимное исключение)', () => {
    it('пока selectForm в await, exportProjectToArchive возвращается рано', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      let releaseSave
      const deps = makeDeps({
        autosave: { saveActiveForm: vi.fn(() => new Promise((r) => (releaseSave = r))) },
      })
      const { selectForm, exportProjectToArchive } = useProject(deps)

      const p1 = selectForm('b') // входит, ставит projectBusy, виснет на saveActiveForm
      await exportProjectToArchive() // projectBusy=true → ранний выход
      expect(buildProjectZipBlob).not.toHaveBeenCalled()

      releaseSave()
      await p1
    })
  })

  describe('importProjectFromArchive', () => {
    function bundle(
      forms,
      { stencils = [], tagsText = null, hierarchy = null, project = undefined, presets = [] } = {}
    ) {
      pickProjectArchive.mockResolvedValue({ name: 'project.zip' })
      readProjectZipFile.mockResolvedValue({
        forms,
        stencils,
        tagsText,
        hierarchy,
        project,
        presets,
      })
    }

    it('пустая валидная форма сохраняется (цель навигации не теряется)', async () => {
      bundle([{ id: 'f1', svgText: '<svg/>' }])
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      expect(deps.autosave.replaceProject).toHaveBeenCalledWith(
        [{ id: 'f1', graphJson: { cells: [] } }],
        null,
        null,
        'project', // имя проекта = имя архива без .zip
        { formBg: {} } // project.json в архиве нет, фона в view.svg — тоже
      )
      expect(mockNotify.success).toHaveBeenCalled()
    })

    it('небезопасные имена форм чинятся, ссылки на них переезжают', async () => {
      // id формы = имя папки в архиве + цель tms.navigation: `..` уводил бы файл за
      // папку проекта при обратном экспорте, поэтому чиним на импорте и тянем за
      // собой навигацию, иерархию и фон формы.
      bundle(
        [
          { id: '..', svgText: 'a' },
          { id: 'Схема 1', svgText: 'b' },
          { id: 'main', svgText: 'c' },
        ],
        { hierarchy: [{ id: 'main', children: [{ id: '..', children: [] }] }] }
      )
      parseSvgProject.mockImplementation((svg) => ({
        ok: true,
        // На форме `main` кнопка ведёт на форму «..» — ссылка обязана переехать.
        cells: svg === 'c' ? [{ id: 'c1', tms: { navigation: '..' } }] : [],
        stencilIds: [],
        background: svg === 'b' ? '#101010' : null, // фон у «Схема 1»
      }))
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      const [formsArg, , hierarchyArg, , projectArg] = deps.autosave.replaceProject.mock.calls[0]
      const ids = formsArg.map((f) => f.id)
      expect(ids).toContain('main')
      expect(ids).toEqual(expect.arrayContaining([expect.stringMatching(/^form_\d+$/)]))
      expect(ids).not.toContain('..')
      // Навигация указывает на НОВОЕ имя формы, которая была «..».
      const navTarget = formsArg.find((f) => f.id === 'main').graphJson.cells[0].tms.navigation
      expect(ids).toContain(navTarget)
      expect(navTarget).not.toBe('..')
      // Иерархия и фон переехали вместе с формами.
      expect(hierarchyArg[0].children[0].id).toBe(navTarget)
      expect(Object.keys(projectArg.formBg)).toEqual([
        formsArg.find((f) => f.id !== 'main' && f.id !== navTarget).id,
      ])
      expect(mockNotify.warn).toHaveBeenCalledWith(
        'Формы переименованы',
        expect.stringContaining('→')
      )
    })

    // Фон — свойство схемы: экспорт кладёт его на корень view.svg, импорт берёт оттуда же.
    it('фон формы — только из view.svg, formBg из project.json не читается', async () => {
      bundle(
        [
          { id: 'main', svgText: 'a' },
          { id: 'sub', svgText: 'b' },
        ],
        { project: { formBg: { main: '#111111', sub: '#222222' }, formTitle: { main: 'Т' } } }
      )
      parseSvgProject.mockImplementation((svg) => ({
        ok: true,
        cells: [],
        stencilIds: [],
        background: svg === 'a' ? '#333333' : null,
      }))
      const deps = makeDeps()
      await useProject(deps).importProjectFromArchive()

      const projectArg = deps.autosave.replaceProject.mock.calls[0][4]
      expect(projectArg).toEqual({ formBg: { main: '#333333' }, formTitle: { main: 'Т' } })
    })

    it('битый SVG пропускается, валидные формы импортируются', async () => {
      bundle([
        { id: 'good', svgText: 'ok' },
        { id: 'bad', svgText: 'broken' },
      ])
      parseSvgProject.mockImplementation((svg) =>
        svg === 'ok'
          ? { ok: true, cells: [], stencilIds: [] }
          : { ok: false, cells: [], stencilIds: [] }
      )
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      const formsArg = deps.autosave.replaceProject.mock.calls[0][0]
      expect(formsArg.map((f) => f.id)).toEqual(['good'])
    })

    it('отмена picker (нет файла) → ничего не парсим', async () => {
      pickProjectArchive.mockResolvedValue(null)
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()
      expect(readProjectZipFile).not.toHaveBeenCalled()
      expect(deps.autosave.replaceProject).not.toHaveBeenCalled()
    })

    it('неполная запись в IDB → error и НЕ шлём символы (нет POST, нет reload)', async () => {
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [{ id: 'cell_new', stencilJson: {}, shapeSvg: '' }],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      getStencilById.mockReturnValue(null) // cell_new не в реестре → был бы POST
      global.fetch = vi.fn(() => Promise.resolve({ ok: true }))
      const deps = makeDeps({ autosave: { replaceProject: vi.fn(async () => false) } })
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      expect(mockNotify.error).toHaveBeenCalled()
      expect(global.fetch).not.toHaveBeenCalled()
    })

    // Наборы ставятся до записи проекта: и при неполной записи о них надо сказать.
    it('неполная запись в IDB — отчёт о наборах всё равно показан', async () => {
      mockPresets.report = {
        installed: ['«Д» 1.0'],
        updated: [],
        older: [],
        skipped: [],
        saved: true,
      }
      bundle([{ id: 'f1', svgText: 'x' }])
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      const deps = makeDeps({ autosave: { replaceProject: vi.fn(async () => false) } })
      await useProject(deps).importProjectFromArchive()
      expect(mockNotify.info).toHaveBeenCalledWith(
        'Наборы символов проекта',
        expect.stringContaining('установлены «Д» 1.0')
      )
    })

    it('изменённый существующий символ регистрируется и уходит в оверрайды', async () => {
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [
          {
            id: 'cell_qw',
            stencilJson: { id: 'cell_qw', stateColors: { on: '#f00' } },
            shapeSvg: 'NEW',
          },
        ],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: ['cell_qw'] })
      // cell_qw уже в реестре, но с другой заливкой/svg → должен перерегистрироваться.
      getStencilById.mockReturnValue({ id: 'cell_qw', stateColors: {}, svgText: 'OLD' })
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      expect(registerStencil).toHaveBeenCalledWith(
        { id: 'cell_qw', stateColors: { on: '#f00' } },
        'NEW'
      )
      const savedOverrides = replaceStencilOverrides.mock.calls.at(-1)[0]
      expect(savedOverrides.map((s) => s.id)).toEqual(['cell_qw'])
    })

    // id вне маски реестр не принимает: такой символ не должен попасть ни в
    // оверрайды IDB, ни на диск — иначе он вернулся бы после reload и уехал в
    // экспортный SVG/CSS. Пользователю говорим прямо, что символ пропущен.
    it('символ с отклонённым id не уходит в оверрайды, о нём предупреждаем', async () => {
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [
          { id: 'cell_ok', stencilJson: { id: 'cell_ok' }, shapeSvg: 'A' },
          { id: 'ev"il', stencilJson: { id: 'ev"il' }, shapeSvg: 'B' },
        ],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      registerStencil.mockImplementation((json) => json.id === 'cell_ok')
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      const savedOverrides = replaceStencilOverrides.mock.calls.at(-1)[0]
      expect(savedOverrides.map((s) => s.id)).toEqual(['cell_ok'])
      expect(mockNotify.warn).toHaveBeenCalledWith('Символы с недопустимым id пропущены', 'ev"il')
    })

    // На диск (файл в src/library/ под git) идут только символы, которых в кодовой базе
    // нет. Архив хранит версию на момент экспорта — писать ею встроенный символ значит
    // откатывать правки репозитория при открытии старого проекта.
    it('на диск уходит только НОВЫЙ символ, изменённый встроенный — лишь в оверрайды', async () => {
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [
          { id: 'cell_new', stencilJson: { id: 'cell_new' }, shapeSvg: 'A' },
          { id: 'cell_qw', stencilJson: { id: 'cell_qw' }, shapeSvg: 'NEW' },
        ],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      // cell_qw в реестре есть (и отличается), cell_new — нет.
      getStencilById.mockImplementation((id) =>
        id === 'cell_qw' ? { id: 'cell_qw', svgText: 'OLD' } : null
      )
      const { importProjectFromArchive } = useProject(makeDeps())
      await importProjectFromArchive()

      expect(replaceStencilOverrides.mock.calls.at(-1)[0].map((s) => s.id)).toEqual([
        'cell_new',
        'cell_qw',
      ])
      expect(persistStencilsToDisk.mock.calls.at(-1)[0].map((s) => s.id)).toEqual(['cell_new'])
    })

    // В src/library/ символ набора стал бы встроенным: его место — в наборе и оверрайдах.
    it('символ набора из архива на диск не пишется', async () => {
      const preset = { id: 'demo', name: 'Демо', version: '1.0' }
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [
          { id: 'cell_new', stencilJson: { id: 'cell_new' }, shapeSvg: 'A' },
          { id: 'demo_qw', stencilJson: { id: 'demo_qw', preset }, shapeSvg: 'B' },
        ],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      getStencilById.mockReturnValue(null)
      const { importProjectFromArchive } = useProject(makeDeps())
      await importProjectFromArchive()

      expect(persistStencilsToDisk.mock.calls.at(-1)[0].map((s) => s.id)).toEqual(['cell_new'])
    })

    // Наборы из архива ставятся ПЕРВЫМИ: символы проекта строятся поверх установленной
    // версии, и к их регистрации исходники уже должны быть в реестре.
    it('наборы из архива ставятся до символов проекта', async () => {
      const presets = [{ id: 'demo', name: 'Д', version: '1.0', stencils: [] }]
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [{ id: 'cell_new', stencilJson: { id: 'cell_new' }, shapeSvg: 'A' }],
        presets,
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      await useProject(makeDeps()).importProjectFromArchive()

      expect(mockAdopt).toHaveBeenCalledWith(presets)
      expect(mockAdopt.mock.invocationCallOrder[0]).toBeLessThan(
        registerStencil.mock.invocationCallOrder[0]
      )
    })

    it('символы набора — поверх установленной версии; без правок в оверрайды не идут', async () => {
      const mark = (version) => ({ id: 'demo', name: 'Д', version })
      const slots = [{ key: 'onoff', type: 'Boolean' }]
      for (const id of ['demo_a', 'demo_b']) {
        mockPresets.bases.set(id, {
          id,
          stencilJson: { id, slots, preset: mark('2.0') },
          shapeSvg: '<svg>2.0</svg>',
        })
      }
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [
          // Символ без правок: в архив он ушёл без патча, и это значит «как в наборе».
          {
            id: 'demo_a',
            stencilJson: { id: 'demo_a', slots, preset: mark('1.0') },
            shapeSvg: 'A',
          },
          {
            id: 'demo_b',
            stencilJson: {
              id: 'demo_b',
              slots,
              preset: mark('1.0'),
              quality: true,
              presetPatch: { quality: true },
            },
            shapeSvg: 'B',
          },
        ],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      await useProject(makeDeps()).importProjectFromArchive()

      const saved = replaceStencilOverrides.mock.calls.at(-1)[0]
      expect(saved.map((s) => s.id)).toEqual(['demo_b'])
      expect(saved[0].stencilJson.preset.version).toBe('2.0')
      expect(saved[0].stencilJson.quality).toBe(true)
      expect(saved[0].shapeSvg).toBe('<svg>2.0</svg>')
    })

    // Приём наборов вернул их символы к поставке ещё до разбора форм: если проект так и
    // не заменился, правки текущего проекта обязаны вернуться в реестр.
    it('архив без валидных форм — правки текущего проекта возвращаются', async () => {
      const current = { id: 'demo_q', stencilJson: { id: 'demo_q', quality: true }, shapeSvg: '' }
      loadStencilOverrides.mockResolvedValueOnce([current])
      bundle([{ id: 'f1', svgText: 'битый' }])
      parseSvgProject.mockReturnValue({ ok: false, cells: [], stencilIds: [] })
      await useProject(makeDeps()).importProjectFromArchive()

      expect(mockNotify.error).toHaveBeenCalledWith(
        'Проект не открыт',
        'В архиве нет ни одной формы, которую можно прочитать'
      )
      expect(registerStencil).toHaveBeenCalledWith(current.stencilJson, current.shapeSvg)
      expect(replaceStencilOverrides).not.toHaveBeenCalled()
    })

    it('что стало с наборами — одним тостом', async () => {
      mockPresets.report = {
        installed: ['«Д» 1.0'],
        updated: [],
        older: [],
        skipped: [],
        saved: true,
      }
      bundle([{ id: 'f1', svgText: 'x' }])
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: [] })
      await useProject(makeDeps()).importProjectFromArchive()
      expect(mockNotify.info).toHaveBeenCalledWith(
        'Наборы символов проекта',
        expect.stringContaining('установлены «Д» 1.0')
      )
    })

    it('неизменённый существующий символ НЕ перерегистрируется', async () => {
      bundle([{ id: 'f1', svgText: 'x' }], {
        stencils: [{ id: 'cell_qw', stencilJson: { id: 'cell_qw' }, shapeSvg: 'SAME' }],
      })
      parseSvgProject.mockReturnValue({ ok: true, cells: [], stencilIds: ['cell_qw'] })
      getStencilById.mockReturnValue({ id: 'cell_qw', svgText: 'SAME' })
      const deps = makeDeps()
      const { importProjectFromArchive } = useProject(deps)
      await importProjectFromArchive()

      expect(registerStencil).not.toHaveBeenCalled()
      const savedOverrides = replaceStencilOverrides.mock.calls.at(-1)[0]
      expect(savedOverrides).toEqual([]) // нечего оверрайдить
    })
  })

  // Форма проверки тегов генерируется, а не правится руками: повторный запуск строит её
  // заново поверх прежней, а не плодит копии.
  describe('generateTagCheckForm', () => {
    const TAGS = [{ name: 'A.ON', type: 'Boolean' }]

    it('создаёт форму с названием, открывает её; повторный запуск перестраивает', async () => {
      seedForms([{ id: 'main', graphJson: { cells: [] } }], 'main')
      getStencilById.mockReturnValue({ id: 'cell_tag' })
      const deps = makeDeps()
      const { generateTagCheckForm } = useProject(deps)
      await generateTagCheckForm(TAGS)

      const ws = useWorkspaceStore()
      expect(ws.activeFormId).toBe('tag_check')
      expect(ws.formTitleOf('tag_check')).toBe('Проверка тегов')
      expect(ws.formDescriptionOf('tag_check')).toBe('Тегов: 1')
      expect(ws.getFormGraph('tag_check').cells.map((c) => c.id)).toEqual(['A.ON'])
      expect(deps.autosave.persistForm).toHaveBeenCalledWith('tag_check', expect.anything())

      await generateTagCheckForm([...TAGS, { name: 'A.U', type: 'Float' }])
      expect(ws.formIds).toEqual(['main', 'tag_check'])
      expect(ws.getFormGraph('tag_check').cells.map((c) => c.id)).toEqual(['A.ON', 'A.U'])
      expect(ws.formDescriptionOf('tag_check')).toBe('Тегов: 2') // описание тоже свежее
    })

    it('без символа «Проверка тега» форму не создаёт', async () => {
      seedForms([{ id: 'main', graphJson: { cells: [] } }], 'main')
      const { generateTagCheckForm } = useProject(makeDeps())
      await generateTagCheckForm(TAGS)
      expect(useWorkspaceStore().hasForm('tag_check')).toBe(false)
      expect(mockNotify.error).toHaveBeenCalled()
    })
  })

  describe('rebindTags', () => {
    const cellOf = (id, tag) => ({
      id,
      type: 'tms.Stencil',
      tms: { stencilId: 'cell_qw', slots: { onoff: tag } },
    })

    it('меняет теги во всех формах, пишет изменённые, перезагружает активную', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [cellOf('c1', 'OLD.X')] } },
          { id: 'b', graphJson: { cells: [cellOf('c2', 'OLD.Y'), cellOf('c3', 'OLD.X')] } },
          { id: 'c', graphJson: { cells: [cellOf('c4', 'KEEP.Z')] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { rebindTags } = useProject(deps)
      expect(await rebindTags('OLD.', 'NEW.')).toEqual({ bindings: 3, forms: 2 })

      const ws = useWorkspaceStore()
      expect(ws.getFormGraph('b').cells.map((c) => c.tms.slots.onoff)).toEqual(['NEW.Y', 'NEW.X'])
      expect(ws.getFormGraph('c').cells[0].tms.slots.onoff).toBe('KEEP.Z')
      expect(deps.autosave.persistForm.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
      // Активная форма на холсте — уже с новыми именами, история начата заново.
      expect(mockCanvas.graphRef.value.getCell('c1').get('tms').slots.onoff).toBe('NEW.X')
      expect(deps.undo.initHistory).toHaveBeenCalled()
      expect(mockCanvas.markDirty).toHaveBeenCalled()
    })

    it('подсветка переименованного тега идёт за ним', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [cellOf('c1', 'OLD.X')] } }], 'a')
      mockCanvas.highlightedTag.value = 'OLD.X'
      await useProject(makeDeps()).rebindTags('OLD.', 'NEW.')
      expect(mockCanvas.highlightedTag.value).toBe('NEW.X')
    })

    it('совпадений нет — формы не пишет и проект не помечает', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [cellOf('c1', 'KEEP.Z')] } }], 'a')
      const deps = makeDeps()
      const { rebindTags } = useProject(deps)
      expect(await rebindTags('OLD.', 'NEW.')).toEqual({ bindings: 0, forms: 0 })
      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
      expect(mockCanvas.markDirty).not.toHaveBeenCalled()
      expect(mockNotify.info).toHaveBeenCalled()
    })
  })

  describe('exportProjectToArchive', () => {
    // id проекта = имя папки в `projects/` сервера и ключ в его списках; своего имени
    // у проекта нет, поэтому берётся первая форма дерева.
    it('id проекта — первая форма дерева; фон и пустая мета в project.json не идут', async () => {
      seedForms(
        [
          { id: 'main', graphJson: { cells: [] } },
          { id: 'sub', graphJson: { cells: [] } },
        ],
        'sub' // активна вторая — на id проекта это не влияет
      )
      // Фон уходит в view.svg, а не в project.json.
      useWorkspaceStore().setFormBg('sub', '#101010')
      const { exportProjectToArchive } = useProject(makeDeps())
      await exportProjectToArchive()

      const bundleArg = buildProjectZipBlob.mock.calls[0][0]
      expect(bundleArg.projectId).toBe('main')
      // Названий и описаний нет — project.json не создаётся.
      expect(bundleArg.project).toBe(null)
    })

    // Коллеге нужна поставка, на которую лягут правки проекта: в library/ символы
    // набора уже с ними, и исходник из них не восстановить.
    it('в архив едут исходники установленных наборов', async () => {
      seedForms([{ id: 'main', graphJson: { cells: [] } }], 'main')
      mockPresets.installed = [{ id: 'demo', name: 'Д', version: '1.0', stencils: [] }]
      await useProject(makeDeps()).exportProjectToArchive()
      expect(buildProjectZipBlob.mock.calls[0][0].presets).toEqual(mockPresets.installed)
    })

    it('прогоняет все формы в .zip-бандл, возвращает активную, НЕ сбрасывает undo', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      useWorkspaceStore().setFormBg('b', '#101010')
      const deps = makeDeps()
      const { exportProjectToArchive } = useProject(deps)
      await exportProjectToArchive()

      const bundleArg = buildProjectZipBlob.mock.calls[0][0]
      expect(bundleArg.forms.map((f) => f.id)).toEqual(['a', 'b'])
      // Фон — свой у каждой формы (у `a` дефолт), его пишет exporter на корень view.svg.
      expect(exportProject.mock.calls.map((c) => c[2])).toEqual([
        { background: null },
        { background: '#101010' },
      ])
      // Активная форма восстановлена, undo НЕ сброшен (граф идентичен дозкспортному).
      expect(useWorkspaceStore().activeFormId).toBe('a')
      expect(deps.undo.initHistory).not.toHaveBeenCalled()
      expect(deps.undo.cancelPendingSnapshot).toHaveBeenCalled()
      // Сверка ничего не поправила — формы не перезаписываются.
      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
    })

    // Проект — контейнер работы: символ, нарисованный про запас, обязан пережить
    // перенос на другую машину, даже если на схемах его пока нет.
    it('в library уезжает ВСЯ палитра, а не только символы со схем', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      getAllStencils.mockReturnValue([
        { id: 'cell_used', label: 'U', svgText: '<svg/>' },
        { id: 'cell_idle', label: 'I', svgText: '<svg/>' },
      ])
      const { exportProjectToArchive } = useProject(makeDeps())
      await exportProjectToArchive()

      const bundleArg = buildProjectZipBlob.mock.calls[0][0]
      expect(bundleArg.stencils.map((s) => s.id)).toEqual(['cell_used', 'cell_idle'])
      // svgText уезжает отдельным файлом (shape.svg), в stencil.json его нет.
      expect(bundleArg.stencils[0]).toEqual({
        id: 'cell_used',
        stencilJson: { id: 'cell_used', label: 'U' },
        shapeSvg: '<svg/>',
      })
    })

    it('сверенная сверкой форма сохраняется: архив не расходится с проектом', async () => {
      // reinjectAllStencils({sync:true}) правит граф (порты, габарит, отцепление
      // концов); без записи проект остался бы прежним, и предупреждение возвращалось
      // бы при каждом открытии формы.
      reinjectAllStencils.mockReturnValue({ changed: 2, detached: [] })
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { exportProjectToArchive } = useProject(deps)
      await exportProjectToArchive()

      expect(deps.autosave.persistForm.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
      expect(useWorkspaceStore().getFormGraph('b')).toEqual(expect.objectContaining({ cells: [] }))
    })
  })

  // Правка символа доезжает до ВСЕХ форм сразу: раньше закрытые догоняли её при
  // открытии, и провод, потерявший порт, отваливался спустя дни.
  describe('syncStencilInClosedForms', () => {
    beforeEach(() => {
      getStencilById.mockReturnValue({ id: 'cell_x', ports: [] })
    })

    it('прогоняет закрытые формы, пишет изменённые, активную не трогает', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
          { id: 'c', graphJson: { cells: [] } },
        ],
        'a'
      )
      syncStencilInstances.mockReturnValue({ changed: 1, detached: ['l1'] })
      const deps = makeDeps()
      const { syncStencilInClosedForms } = useProject(deps)
      const report = await syncStencilInClosedForms('cell_x')

      // Активная ('a') остаётся на редакторе: её он сверяет сам.
      expect(syncStencilInstances).toHaveBeenCalledTimes(2)
      expect(deps.autosave.persistForm.mock.calls.map((c) => c[0])).toEqual(['b', 'c'])
      expect(report).toEqual({ forms: 2, changed: 2, detached: 2 })
      expect(useWorkspaceStore().activeFormId).toBe('a')
    })

    it('без изменений формы не перезаписываются', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      syncStencilInstances.mockReturnValue({ changed: 0, detached: [] })
      const deps = makeDeps()
      const { syncStencilInClosedForms } = useProject(deps)
      const report = await syncStencilInClosedForms('cell_x')

      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
      expect(report.forms).toBe(0)
    })

    it('одна форма в проекте — прогонять нечего', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      const deps = makeDeps()
      const { syncStencilInClosedForms } = useProject(deps)
      await syncStencilInClosedForms('cell_x')

      expect(deps.autosave.saveActiveForm).not.toHaveBeenCalled()
      expect(syncStencilInstances).not.toHaveBeenCalled()
    })

    // Обновление набора правит десятки символов разом: форма читается и пишется ОДИН
    // раз, иначе прогон стоил бы (символы × формы) циклов fromJSON/persistForm.
    it('набор символов сверяется одним проходом по форме', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      getStencilById.mockImplementation((id) => ({ id, ports: [] }))
      syncStencilInstances.mockReturnValue({ changed: 1, detached: [] })
      const deps = makeDeps()
      const { syncStencilInClosedForms } = useProject(deps)
      const report = await syncStencilInClosedForms(['demo_qw', 'demo_qf', 'demo_alr'])

      // Три символа на одной закрытой форме — три сверки, но одна запись.
      expect(syncStencilInstances).toHaveBeenCalledTimes(3)
      expect(deps.autosave.persistForm).toHaveBeenCalledTimes(1)
      expect(report).toEqual({ forms: 1, changed: 3, detached: 0 })
    })
  })

  describe('createForm', () => {
    it('создаёт уникальную пустую форму, персистит и делает активной', async () => {
      seedForms([{ id: 'form1', graphJson: { cells: [] } }], 'form1')
      const deps = makeDeps()
      const { createForm } = useProject(deps)
      await createForm()

      const ws = useWorkspaceStore()
      expect(ws.formIds).toEqual(['form1', 'form2']) // form1 занят → form2
      expect(ws.activeFormId).toBe('form2')
      expect(deps.autosave.persistForm).toHaveBeenCalledWith('form2', { cells: [] })
      expect(deps.autosave.persistMeta).toHaveBeenCalled()
      expect(deps.undo.initHistory).toHaveBeenCalled()
    })
  })

  describe('duplicateForm', () => {
    const cells = [{ id: 'c1', type: 'tms.Stencil', tms: { stencilId: 'cell_qw' } }]

    it('копирует граф под `<id>_copy`, персистит и открывает копию', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'b'
      )
      const deps = makeDeps()
      const { duplicateForm } = useProject(deps)
      await duplicateForm('a')

      const ws = useWorkspaceStore()
      expect(ws.hasForm('a_copy')).toBe(true)
      expect(ws.activeFormId).toBe('a_copy')
      expect(ws.getFormGraph('a_copy').cells).toEqual(cells)
      expect(deps.autosave.saveActiveForm).toHaveBeenCalled() // дублируем актуальное
      expect(deps.autosave.persistForm).toHaveBeenCalledWith('a_copy', { cells })
      expect(deps.undo.initHistory).toHaveBeenCalled()
    })

    it('копия забирает название, описание и фон формы', async () => {
      seedForms([{ id: 'a', graphJson: { cells } }], 'a')
      const ws = useWorkspaceStore()
      ws.setFormTitle('a', 'Схема')
      ws.setFormDescription('a', 'Описание')
      ws.setFormBg('a', '#101828')
      const { duplicateForm } = useProject(makeDeps())
      await duplicateForm('a')

      expect(ws.formTitleOf('a_copy')).toBe('Схема (копия)')
      expect(ws.formDescriptionOf('a_copy')).toBe('Описание')
      expect(ws.formBgOf('a_copy')).toBe('#101828')
    })

    it('копия не делит ячейки с оригиналом (правка не течёт обратно)', async () => {
      seedForms([{ id: 'a', graphJson: { cells } }], 'a')
      const { duplicateForm } = useProject(makeDeps())
      await duplicateForm('a')

      const ws = useWorkspaceStore()
      const copy = ws.getFormGraph('a_copy')
      copy.cells[0].tms.stencilId = 'cell_bus'
      expect(ws.getFormGraph('a').cells[0].tms.stencilId).toBe('cell_qw')
    })

    it('повторное дублирование даёт `_copy2`, узел встаёт после исходной формы', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'z', graphJson: { cells: [] } },
        ],
        'a'
      )
      const ws = useWorkspaceStore()
      ws.setFormTree(null) // плоское дерево, как после restore проекта без hierarchy.json
      const { duplicateForm } = useProject(makeDeps())
      await duplicateForm('a')
      await duplicateForm('a')

      expect(ws.hasForm('a_copy2')).toBe(true)
      // Сиблинг после исходной, а не последним узлом корня (там 'z').
      expect(ws.formTree.map((n) => n.id)).toEqual(['a', 'a_copy2', 'a_copy', 'z'])
    })

    it('несуществующую форму не дублирует', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      const deps = makeDeps()
      const { duplicateForm } = useProject(deps)
      await duplicateForm('nope')

      expect(useWorkspaceStore().formIds).toEqual(['a'])
      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
    })
  })

  describe('корзина форм', () => {
    it('удаление кладёт в корзину граф, фон и место в дереве', async () => {
      const deps = makeDeps()
      const { deleteForm } = useProject(deps)
      const ws = useWorkspaceStore()
      ws.loadForms(
        [
          { id: 'a', graphJson: { cells: [{ id: 'c1' }] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'b'
      )
      ws.setFormTree([{ id: 'a', children: [{ id: 'b', children: [] }] }])
      ws.setFormBg('b', '#101010')

      await deleteForm('b')

      const entry = deps.autosave.pushTrash.mock.calls[0][0]
      expect(entry).toMatchObject({ id: 'b', bg: '#101010' })
      expect(entry.anchor).toEqual({ parentId: 'a', prevId: null })
      expect(entry.graphJson).toEqual({ cells: [] })
    })

    it('возврат ставит форму на прежнее место с графом и фоном', async () => {
      const deps = makeDeps({
        autosave: {
          popTrash: vi.fn(async () => ({
            id: 'b',
            graphJson: { cells: [{ id: 'c9' }] },
            bg: '#202020',
            anchor: { parentId: 'a', prevId: null },
          })),
        },
      })
      const { restoreForm } = useProject(deps)
      const ws = useWorkspaceStore()
      ws.loadForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      ws.setFormTree([{ id: 'a', children: [] }])

      expect(await restoreForm('b')).toBe(true)
      expect(ws.formIds).toEqual(['a', 'b'])
      expect(ws.getFormGraph('b')).toEqual({ cells: [{ id: 'c9' }] })
      expect(ws.formBg.b).toBe('#202020')
      // Место в дереве: внутрь прежнего родителя, а не в конец корня.
      expect(ws.formTree).toEqual([{ id: 'a', children: [{ id: 'b', children: [] }] }])
      // Активную форму возврат не меняет — не уводим пользователя с его схемы.
      expect(ws.activeFormId).toBe('a')
      expect(deps.autosave.persistForm).toHaveBeenCalledWith('b', { cells: [{ id: 'c9' }] })
    })

    it('форма с таким id уже есть → запись из корзины отбрасывается', async () => {
      const deps = makeDeps({ autosave: { popTrash: vi.fn(async () => null) } })
      const { restoreForm } = useProject(deps)
      const ws = useWorkspaceStore()
      ws.loadForms([{ id: 'a', graphJson: { cells: [] } }], 'a')

      expect(await restoreForm('a')).toBe(false)
      expect(deps.autosave.popTrash).toHaveBeenCalledWith('a')
      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
    })
  })

  describe('deleteForm', () => {
    it('последнюю форму удалить нельзя', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [] } }], 'a')
      const deps = makeDeps()
      const { deleteForm } = useProject(deps)
      await deleteForm('a')
      expect(useWorkspaceStore().formIds).toEqual(['a'])
      expect(mockNotify.warn).toHaveBeenCalled()
      expect(deps.autosave.removeFormPersist).not.toHaveBeenCalled()
    })

    it('удаление активной переключает холст на оставшуюся', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { deleteForm } = useProject(deps)
      await deleteForm('a')

      const ws = useWorkspaceStore()
      expect(ws.formIds).toEqual(['b'])
      expect(ws.activeFormId).toBe('b')
      expect(deps.autosave.removeFormPersist).toHaveBeenCalledWith('a')
      expect(deps.undo.initHistory).toHaveBeenCalled() // активная сменилась → reload
    })

    it('смена графа активной формы гасит симуляцию', async () => {
      // Превью считает по тегам ТОЙ формы, что на холсте, и пишет значения в её
      // подписи — на чужую форму оно переезжать не должно.
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps({ simulation: { simulating: ref(true) } })
      const { deleteForm } = useProject(deps)
      await deleteForm('a')

      expect(deps.simulation.stopSimulation).toHaveBeenCalled()
    })

    it('удаление не активной не перегружает холст', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { deleteForm } = useProject(deps)
      await deleteForm('b')

      expect(useWorkspaceStore().activeFormId).toBe('a')
      expect(deps.autosave.saveActiveForm).toHaveBeenCalled() // активную сохранили
      expect(deps.undo.initHistory).not.toHaveBeenCalled() // холст не трогали
    })
  })

  describe('renameForm', () => {
    it('переименовывает: перенос ключа в IDB (new write + old del) + meta', async () => {
      seedForms([{ id: 'a', graphJson: { cells: [{ id: 'x' }] } }], 'a')
      const deps = makeDeps()
      const { renameForm } = useProject(deps)
      const ok = await renameForm('a', 'substation')

      expect(ok).toBe(true)
      const ws = useWorkspaceStore()
      expect(ws.formIds).toEqual(['substation'])
      expect(ws.activeFormId).toBe('substation')
      expect(deps.autosave.persistForm).toHaveBeenCalledWith('substation', { cells: [{ id: 'x' }] })
      expect(deps.autosave.removeFormPersist).toHaveBeenCalledWith('a')
    })

    it('чинит tms.navigation-ссылки на старое имя во всех формах', async () => {
      seedForms(
        [
          { id: 'editor', graphJson: { cells: [] } }, // активная, пустая (без reload)
          {
            id: 'home',
            graphJson: { cells: [{ id: 'c1', type: 'tms.Stencil', tms: { navigation: 'sub' } }] },
          },
          { id: 'sub', graphJson: { cells: [] } },
        ],
        'editor'
      )
      const deps = makeDeps()
      const { renameForm } = useProject(deps)
      await renameForm('sub', 'substation')

      const ws = useWorkspaceStore()
      expect(ws.getFormGraph('home').cells[0].tms.navigation).toBe('substation')
      expect(deps.autosave.persistForm).toHaveBeenCalledWith(
        'home',
        expect.objectContaining({
          cells: [{ id: 'c1', type: 'tms.Stencil', tms: { navigation: 'substation' } }],
        })
      )
    })

    it('отклоняет недопустимое имя и занятое, IDB не трогает', async () => {
      seedForms(
        [
          { id: 'a', graphJson: { cells: [] } },
          { id: 'b', graphJson: { cells: [] } },
        ],
        'a'
      )
      const deps = makeDeps()
      const { renameForm } = useProject(deps)

      expect(await renameForm('a', 'with space')).toBe(false) // невалидно
      expect(await renameForm('a', 'b')).toBe(false) // занято
      expect(deps.autosave.persistForm).not.toHaveBeenCalled()
      expect(useWorkspaceStore().formIds).toEqual(['a', 'b'])
    })
  })
})
