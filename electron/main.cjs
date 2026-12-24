// Десктоп-обёртка IDE: окно + отдача собранной статики.
//
// Страница грузится НЕ через loadFile: `file://` даёт непрозрачный origin, а на
// нём Chromium отключает IndexedDB (весь персист проекта) и пикеры File System
// Access. Поэтому регистрируем привилегированную схему `app://` — у неё
// нормальный постоянный origin, и рендерер работает ровно как на localhost.
//
// CommonJS, а не ESM: в ESM-точке входа `electron` резолвится в npm-обёртку
// (она отдаёт путь к бинарнику), а не во встроенный модуль с API.
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, shell } = require('electron')
const path = require('node:path')

// В упакованном виде статика лежит в app.asar/dist, в dev — в ../dist.
const distDir = path.join(__dirname, '..', 'dist')
const APP_ORIGIN = 'app://ide'
const SMOKE = process.argv.includes('--smoke')

// Smoke — в своём временном профиле. Профиль рабочего exe тот же (`userData` по имени
// приложения): проверка открыла бы его хранилище, а более новый Electron мог бы перевести
// его в формат, который прежняя сборка не прочтёт. И замок единственного экземпляра при
// открытом exe завершил бы smoke с кодом 0 без всякой проверки.
if (SMOKE) app.setPath('userData', path.join(app.getPath('temp'), 'tms-ide-smoke'))

// standard: URL разбирается как обычный (появляется origin), secure: доверенный
// контекст, supportFetchAPI: fetch/XHR к своим же ассетам.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

/** Путь внутри dist по URL запроса; всё вне dist отвергаем (анти-traversal). */
function resolveAsset(requestUrl) {
  const { pathname } = new URL(requestUrl)
  const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'
  const full = path.join(distDir, rel)
  // Через path.relative, а не startsWith: префикс строки пустил бы соседнюю
  // папку с тем же началом имени (`dist-old/…` начинается с `dist`). Внутри
  // дерева relative не начинается с `..` и не абсолютен.
  const rel2 = path.relative(distDir, full)
  return rel2 && !rel2.startsWith('..') && !path.isAbsolute(rel2) ? full : null
}

/**
 * CSP рендерера. Вся статика локальная, поэтому политика запретительная: внешние
 * загрузки (скрипт с чужого домена, beacon, iframe) невозможны даже если в DOM
 * попадёт чужая разметка. Это второй слой к sanitize символов — тот чистит вход,
 * а CSP закрывает исход.
 *
 * `style-src 'unsafe-inline'` обязателен: PrimeVue вставляет темы отдельными
 * `<style>`, симуляция инжектит свой CSS. `img-src data:`/`font-src data:` — svg
 * и шрифты попадают в бандл как data:-URI. `connect-src 'self'` оставляет fetch
 * только к своим ассетам (`app://ide`).
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

// Только эти схемы уходят в систему. `shell.openExternal` отдаёт URL ОС, и на
// Windows `file:`/UNC-путь означает запуск локального файла — белый список тут
// не формальность.
const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/** Открыть ссылку в системном браузере, если схема разрешена; иначе молча ничего. */
function openExternalSafe(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return
  }
  if (EXTERNAL_SCHEMES.has(parsed.protocol)) shell.openExternal(parsed.href)
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#f8fafc',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // Показываем окно отрисованным — иначе видно белую вспышку.
  win.once('ready-to-show', () => win.show())

  // Внешние ссылки — в системный браузер, а не в окно приложения.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })

  // Само окно уходить с `app://ide` не должно: у IDE несохранённый проект в
  // памяти, а навигация выгружает документ без нашего гарда закрытия. Внешнюю
  // ссылку отдаём браузеру, любую другую цель гасим.
  win.webContents.on('will-navigate', (event, url) => {
    let origin
    try {
      origin = new URL(url).origin
    } catch {
      origin = null
    }
    if (origin === APP_ORIGIN) return
    event.preventDefault()
    openExternalSafe(url)
  })

  // DevTools мимо меню: F12 нужен и в упакованной сборке — иначе разбирать
  // «у меня не работает» на чужой машине нечем.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  guardClose(win)

  win.loadURL(`${APP_ORIGIN}/index.html`)
  if (SMOKE) runSmoke(win)
  return win
}

// Правки, не попавшие в выгруженный .zip. Флаг шлёт рендерер (dirtySinceExport);
// в интерфейсе о нём говорит только тултип «Сохранить», а закрытие окна — операция
// необратимая, поэтому здесь спрашиваем явно.
let hasUnexported = false
ipcMain.on('tms:unexported', (_e, value) => {
  hasUnexported = !!value
})

/** Подтверждение закрытия при невыгруженных правках. */
function guardClose(win) {
  let confirmed = false
  win.on('close', async (event) => {
    if (confirmed || !hasUnexported || SMOKE) return
    event.preventDefault()
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Отмена', 'Закрыть без сохранения'],
      defaultId: 0,
      cancelId: 0,
      title: 'Есть несохранённые изменения',
      message: 'Изменения не сохранены в .zip',
      detail:
        'Проект останется в приложении и откроется при следующем запуске, ' +
        'но файл архива не будет содержать последних правок.',
    })
    if (response === 1) {
      confirmed = true
      win.close()
    }
  })
}

// `--smoke`: поднять окно, дождаться отрисовки и выйти с кодом. Нужен для CI —
// упаковка может пройти, а страница не подняться (битый путь к ассетам, CSP,
// origin), и без такой проверки это всплывёт только у пользователя.
function runSmoke(win) {
  const fail = (msg) => {
    console.error(`[smoke] ${msg}`)
    app.exit(1)
  }
  setTimeout(() => fail('таймаут: страница не отрисовалась'), 20000)
  win.webContents.on('did-fail-load', (_e, code, desc) =>
    fail(`загрузка не удалась: ${desc} (${code})`)
  )
  // Нарушение CSP — единственный симптом слишком строгой политики: страница
  // поднимается, а часть ресурсов молча не грузится. Без этой проверки CSP
  // осталась бы непроверяемой гипотезой до жалобы пользователя.
  const cspViolations = []
  win.webContents.on('console-message', (e) => {
    if (/Content Security Policy/i.test(e.message || '')) cspViolations.push(e.message)
  })
  win.webContents.on('did-finish-load', async () => {
    try {
      // Ждём смонтированный Vue и рабочее хранилище: ради IndexedDB весь этот
      // протокол и заведён, а на непрозрачном origin она молча отвалилась бы.
      const ok = await win.webContents.executeJavaScript(`(async () => {
        const mounted = !!document.querySelector('#app')?.children.length
        let idb = false
        try {
          await new Promise((res, rej) => {
            const r = indexedDB.open('tms-smoke')
            r.onsuccess = () => { r.result.close(); indexedDB.deleteDatabase('tms-smoke'); res() }
            r.onerror = () => rej(r.error)
          })
          idb = true
        } catch { idb = false }
        const persisted = (await navigator.storage?.persisted?.()) ?? null
        return { mounted, idb, persisted, origin: location.origin }
      })()`)
      if (!ok.mounted) return fail('Vue не смонтирован')
      if (!ok.idb) return fail('IndexedDB недоступна')
      if (cspViolations.length) return fail(`CSP блокирует ресурс: ${cspViolations[0]}`)
      console.log(
        `[smoke] ok — origin ${ok.origin}, IndexedDB доступна, CSP без нарушений, ` +
          `хранилище закреплено: ${ok.persisted}`
      )
      app.exit(0)
    } catch (e) {
      fail(String(e?.message || e))
    }
  })
}

// Второй запуск не поднимает второе окно: IDE держит один проект, две копии
// писали бы в одно хранилище.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then(() => {
    // Меню убрано целиком: его акселераторы перехватывают клавиши РАНЬШЕ страницы,
    // а Ctrl+C/V/A/F у нас заняты холстом (см. useHotkeys). Правка текста в полях
    // не страдает — её обрабатывает сам Chromium. Заодно уходит Reload, стиравший
    // undo-историю случайным Ctrl+R.
    Menu.setApplicationMenu(null)

    protocol.handle('app', async (request) => {
      const file = resolveAsset(request.url)
      if (!file) return new Response('forbidden', { status: 403 })
      const res = await net.fetch(`file://${file.replace(/\\/g, '/')}`)
      // CSP ставим заголовком (не `<meta>`): index.html — общий с веб-сборкой, а
      // политика нужна только десктопу, где вся статика локальная.
      const headers = new Headers(res.headers)
      headers.set('Content-Security-Policy', CSP)
      return new Response(res.body, { status: res.status, headers })
    })
    createWindow()
    // macOS: клик по иконке в доке при закрытых окнах.
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
