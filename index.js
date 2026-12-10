import { fileURLToPath } from 'node:url'
import { CaptureEngine } from './lib/engine.js'

const BASE_PATH = '/remote-desktop'
const SCRIPT_PATH = fileURLToPath(new URL('./lib/capture.ps1', import.meta.url))
const MAX_BODY_BYTES = 64 * 1024
const MAX_TEXT_CHARS = 2_000
const BUTTONS = new Set(['left', 'right', 'middle'])

const KEY_NAMES = new Set([
  'backspace', 'tab', 'enter', 'escape', 'esc', 'space', 'shift', 'ctrl', 'alt', 'win', 'meta',
  'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'insert', 'delete',
  'capslock', 'numlock', 'printscreen', 'menu', 'pause',
  ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(97 + index)),
  ...Array.from({ length: 10 }, (_, index) => String(index)),
  ...Array.from({ length: 12 }, (_, index) => `f${index + 1}`),
  ...Array.from({ length: 10 }, (_, index) => `numpad${index}`),
  'numpadadd', 'numpadsub', 'numpadmul', 'numpaddiv',
])

const MODIFIERS = new Set(['ctrl', 'alt', 'shift', 'win'])

export const name = 'dsh-remote-desktop'

export const inject = ['webServer', 'connection']

export function apply(ctx) {
  const logger = ctx.logger('remote-desktop')
  const engine = new CaptureEngine({ scriptPath: SCRIPT_PATH, logger })
  const connection = ctx.connection
  const displayCache = { info: undefined, capturedAt: 0 }

  async function currentInfo(force = false) {
    const fresh = displayCache.info !== undefined && Date.now() - displayCache.capturedAt < 10_000
    if (!force && fresh) return displayCache.info
    const info = await engine.info()
    displayCache.info = info
    displayCache.capturedAt = Date.now()
    return info
  }

  ctx.effect(() => {
    engine.warmup()
    return () => engine.dispose()
  })

  ctx.effect(() =>
    ctx.webServer.register({ kind: 'exact', path: `${BASE_PATH}/info`, resource: infoResource }),
  )
  ctx.effect(() =>
    ctx.webServer.register({ kind: 'exact', path: `${BASE_PATH}/stream`, resource: streamResource }),
  )
  ctx.effect(() =>
    ctx.webServer.register({ kind: 'exact', path: `${BASE_PATH}/frame`, resource: frameResource }),
  )
  ctx.effect(() =>
    ctx.webServer.register({ kind: 'exact', path: `${BASE_PATH}/input`, handler: inputHandler }),
  )

  function admit(headers) {
    const admission = connection.admit({ headers })
    return admission.rejection === undefined ? undefined : admission.rejection
  }

  function json(status, payload) {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })
  }

  async function infoResource(request) {
    const rejection = admit(request.headers)
    if (rejection === 401 || rejection === 403) return json(rejection, { ok: false, error: 'unauthorized' })
    try {
      const info = await currentInfo()
      return json(200, {
        ok: true,
        platform: info.platform,
        machineName: info.machineName,
        userName: info.userName,
        displays: info.displays,
        cursor: info.cursor,
        interactiveSession: info.interactiveSession,
        inputDesktopAvailable: info.inputDesktopAvailable,
      })
    } catch (error) {
      return json(503, { ok: false, error: String(error?.message ?? error) })
    }
  }

  /**
   * One JPEG snapshot. The panel falls back to this when the network path
   * buffers or rewrites the multipart stream (tunnels, proxies).
   */
  async function frameResource(request) {
    const rejection = admit(request.headers)
    if (rejection === 401 || rejection === 403) return json(rejection, { ok: false, error: 'unauthorized' })
    const params = new URL(request.url).searchParams
    const display = clampInt(params.get('display'), 0, 0, 7, 0)
    const maxWidth = clampInt(params.get('maxWidth'), 1280, 320, 2560, 1280)
    const quality = clampInt(params.get('quality'), 65, 30, 90, 65)
    const mode = params.get('mode') === 'fast' ? 'fast' : 'sharp'
    try {
      const frame = await engine.frame({ display, maxWidth, quality, mode })
      return new Response(frame, {
        headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store, no-transform' },
      })
    } catch (error) {
      return json(503, { ok: false, error: String(error?.message ?? error) })
    }
  }

  function streamResource(request) {    const rejection = admit(request.headers)
    if (rejection === 401 || rejection === 403) return Promise.resolve(json(rejection, { ok: false, error: 'unauthorized' }))
    const params = new URL(request.url).searchParams
    const display = clampInt(params.get('display'), 0, 0, 7, 0)
    const maxWidth = clampInt(params.get('maxWidth'), 1280, 320, 2560, 1280)
    const quality = clampInt(params.get('quality'), 65, 30, 90, 65)
    const fps = clampInt(params.get('fps'), 8, 1, 20, 8)
    const mode = params.get('mode') === 'fast' ? 'fast' : 'sharp'
    const boundary = 'dshdesktopframe'
    const encoder = new TextEncoder()
    const state = { closed: false }
    const stop = () => {
      state.closed = true
    }
    request.signal?.addEventListener('abort', stop, { once: true })

    const stream = new ReadableStream({
      async start(controller) {
        const finish = () => {
          if (state.closed) return
          state.closed = true
          try {
            controller.close()
          } catch {
            // Already closed by the carrier.
          }
        }
        try {
          while (!state.closed && !request.signal?.aborted) {
            const startedAt = Date.now()
            let frame
            try {
              frame = await engine.frame({ display, maxWidth, quality, mode })
            } catch (error) {
              logger.warn(`frame capture failed: ${String(error?.message ?? error)}`)
              break
            }
            if (state.closed) break
            if (controller.desiredSize !== null && controller.desiredSize <= 0) {
              await delay(40)
              continue
            }
            controller.enqueue(
              encoder.encode(`--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`),
            )
            controller.enqueue(frame)
            controller.enqueue(encoder.encode('\r\n'))
            const spent = Date.now() - startedAt
            const wait = Math.max(0, Math.round(1000 / fps) - spent)
            if (wait > 0) await delay(wait)
          }
        } finally {
          finish()
        }
      },
      cancel() {
        stop()
      },
    })

    return Promise.resolve(
      new Response(stream, {
        headers: {
          'content-type': `multipart/x-mixed-replace; boundary=${boundary}`,
          'cache-control': 'no-store, no-transform',
          'x-accel-buffering': 'no',
        },
      }),
    )
  }

  async function inputHandler(request, response) {
    const rejection = admit(request.headers)
    if (rejection === 401 || rejection === 403) {
      response.writeHead(rejection, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
      return
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      response.writeHead(413, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
      return
    }
    try {
      const command = await translateInput(payload)
      const reply = await engineCommand(command)
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      response.end(JSON.stringify({ ok: true, cursor: reply?.result?.cursor ?? null }))
    } catch (error) {
      response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
    }
  }

  function engineCommand(command) {
    switch (command.op) {
      case 'mouse':
        return engine.mouse(command.action, command)
      case 'key':
        return engine.key(command.name, command.action)
      case 'hotkey':
        return engine.hotkey(command.name, command.keys)
      case 'text':
        return engine.text(command.text)
      default:
        return Promise.reject(new Error('unsupported desktop input'))
    }
  }

  async function translateInput(payload) {
    if (payload === null || typeof payload !== 'object') throw new Error('input payload must be an object')
    const action = typeof payload.action === 'string' ? payload.action : ''
    if (action === 'text') {
      if (typeof payload.text !== 'string' || payload.text.length === 0) throw new Error('text is required')
      if (payload.text.length > MAX_TEXT_CHARS) throw new Error('text is too long')
      return { op: 'text', text: payload.text }
    }
    if (action === 'key') {
      const keyName = normalizeKey(payload.name)
      const keyAction = payload.keyAction === 'down' || payload.keyAction === 'up' ? payload.keyAction : 'press'
      return { op: 'key', name: keyName, action: keyAction }
    }
    if (action === 'hotkey') {
      const keyName = normalizeKey(payload.name)
      const modifiers = Array.isArray(payload.keys) ? payload.keys.filter((value) => MODIFIERS.has(value)) : []
      return { op: 'hotkey', name: keyName, keys: modifiers.slice(0, 3) }
    }
    if (action === 'wheel') {
      const delta = clampInt(payload.delta, 0, -10, 10, 0)
      return { op: 'mouse', action: 'wheel', delta: delta === 0 ? 1 : delta }
    }
    if (action === 'move' || action === 'down' || action === 'up' || action === 'click' || action === 'double') {
      const info = await currentInfo().catch(() => currentInfo(true))
      const displayIndex = clampInt(payload.display, 0, 0, Math.max(0, info.displays.length - 1), 0)
      const display = info.displays[displayIndex] ?? info.displays[0]
      if (!display) throw new Error('no display available')
      const x = point(payload.nx, display.left, display.width)
      const y = point(payload.ny, display.top, display.height)
      const button = BUTTONS.has(payload.button) ? payload.button : 'left'
      return { op: 'mouse', action, x, y, button }
    }
    throw new Error(`unsupported input action: ${action || '(empty)'}`)
  }
}

function normalizeKey(value) {
  if (typeof value !== 'string') throw new Error('key name is required')
  const key = value.toLowerCase()
  if (!KEY_NAMES.has(key)) throw new Error(`unsupported key: ${value}`)
  return key
}

function point(normalized, origin, size) {
  const ratio = Number(normalized)
  if (!Number.isFinite(ratio)) throw new Error('normalized coordinate is required')
  const clamped = Math.min(1, Math.max(0, ratio))
  return origin + Math.round(clamped * Math.max(0, size - 1))
}

function clampInt(value, fallback, min, max, fallbackOnInvalid = fallback) {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallbackOnInvalid
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function delay(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body is too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('request body is not valid JSON'))
      }
    })
    request.on('error', reject)
  })
}
