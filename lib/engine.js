import { spawn } from 'node:child_process'

const SHELL_CANDIDATES = ['pwsh.exe', 'powershell.exe']
const REQUEST_TIMEOUT_MS = 20_000
const FRAME_TIMEOUT_MS = 30_000
const MAX_STDERR_NOTICE = 2_000

/**
 * Owns the long-lived PowerShell helper that captures the desktop and injects
 * input. One process per Host: starting it costs a few seconds of JIT and
 * assembly load, so it is spawned lazily and reused for every request.
 */
export class CaptureEngine {
  #scriptPath
  #logger
  #child = null
  #starting = null
  #pending = []
  #buffer = Buffer.alloc(0)
  #frameLength = null
  #nextId = 1
  #stderr = ''
  #disposed = false
  #frameChain = Promise.resolve()

  constructor({ scriptPath, logger }) {
    this.#scriptPath = scriptPath
    this.#logger = logger
  }

  get running() {
    return this.#child !== null && this.#child.exitCode === null
  }

  /** Spawn the helper ahead of the first viewer so the panel is not blocked by startup. */
  warmup() {
    if (this.#disposed || this.running) return
    this.#ensureChild().catch((error) => {
      this.#logger?.warn?.(`capture helper warmup failed: ${String(error?.message ?? error)}`)
    })
  }

  async info() {
    const reply = await this.#request({ op: 'info' })
    if (!reply?.info) throw new Error('capture helper returned no display information')
    return reply.info
  }

  /**
   * Capture one JPEG frame. Frames are serialized: the helper is single-threaded,
   * so concurrent viewers queue here instead of racing for the same process.
   */
  frame({ display = 0, maxWidth = 1280, quality = 65, mode = 'sharp' } = {}) {
    const run = this.#frameChain.then(() =>
      this.#request({ op: 'frame', display, maxWidth, quality, mode }, { frame: true, timeoutMs: FRAME_TIMEOUT_MS }),
    )
    this.#frameChain = run.catch(() => undefined)
    return run
  }

  mouse(action, extra = {}) {
    return this.#request({ op: 'mouse', action, ...extra })
  }

  key(name, action = 'press') {
    return this.#request({ op: 'key', name, action })
  }

  hotkey(name, keys) {
    return this.#request({ op: 'hotkey', name, keys })
  }

  text(value) {
    return this.#request({ op: 'text', b64: Buffer.from(value, 'utf8').toString('base64') })
  }

  dispose() {
    this.#disposed = true
    const child = this.#child
    this.#child = null
    if (child && child.exitCode === null) {
      try {
        child.stdin.write(`${JSON.stringify({ id: this.#nextId++, op: 'close' })}\n`)
      } catch {
        // The pipe may already be gone; killing below is enough.
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // Already exited.
        }
      }, 1_500)
      timer.unref?.()
    }
    this.#rejectAll(new Error('capture helper disposed'))
  }

  #ensureChild() {
    if (this.#disposed) return Promise.reject(new Error('capture helper disposed'))
    if (this.running) return Promise.resolve(this.#child)
    if (this.#starting) return this.#starting
    this.#starting = this.#spawnWithFallback().finally(() => {
      this.#starting = null
    })
    return this.#starting
  }

  async #spawnWithFallback() {
    let lastError
    for (const shell of SHELL_CANDIDATES) {
      try {
        return await this.#spawn(shell)
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error('no PowerShell executable found')
  }

  #spawn(shell) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        shell,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.#scriptPath],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      )
      let settled = false
      const settle = (error) => {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve(child)
      }
      child.once('spawn', () => settle(undefined))
      child.once('error', (error) => {
        settle(error)
        if (this.#child === child) this.#handleExit(child, error)
      })
      child.once('exit', (code) => {
        if (!settled) settle(new Error(`capture helper exited before startup (code ${code})`))
        if (this.#child === child) this.#handleExit(child, new Error(`capture helper exited (code ${code})`))
      })
      child.stdout.on('data', (chunk) => this.#onStdout(child, chunk))
      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8')
        this.#stderr = (this.#stderr + text).slice(-MAX_STDERR_NOTICE)
        this.#logger?.debug?.(`capture helper stderr: ${text.trim()}`)
      })
      this.#child = child
      this.#buffer = Buffer.alloc(0)
      this.#frameLength = null
    })
  }

  #handleExit(child, error) {
    if (this.#child !== child) return
    this.#child = null
    this.#buffer = Buffer.alloc(0)
    this.#frameLength = null
    const notice = this.#stderr.trim()
    this.#stderr = ''
    this.#rejectAll(
      new Error(notice.length > 0 ? `${error.message}: ${notice.split('\n').pop()}` : error.message),
    )
  }

  #rejectAll(error) {
    const pending = this.#pending
    this.#pending = []
    for (const entry of pending) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
  }

  #onStdout(child, chunk) {
    if (this.#child !== child) return
    this.#buffer = Buffer.concat([this.#buffer, chunk])
    for (;;) {
      if (this.#frameLength !== null) {
        if (this.#buffer.length < this.#frameLength) return
        const body = this.#buffer.subarray(0, this.#frameLength)
        this.#buffer = this.#buffer.subarray(this.#frameLength)
        this.#frameLength = null
        const entry = this.#pending.shift()
        if (!entry) continue
        clearTimeout(entry.timer)
        entry.resolve(body)
        continue
      }
      const newline = this.#buffer.indexOf(0x0a)
      if (newline === -1) return
      const line = this.#buffer.subarray(0, newline).toString('utf8')
      this.#buffer = this.#buffer.subarray(newline + 1)
      if (line.startsWith('FRAME ')) {
        const length = Number(line.slice(6))
        if (!Number.isFinite(length) || length < 0) {
          this.#rejectAll(new Error('capture helper sent a malformed frame header'))
          return
        }
        this.#frameLength = length
        continue
      }
      if (line.trim().length === 0) continue
      const entry = this.#pending.shift()
      if (!entry) continue
      clearTimeout(entry.timer)
      let reply
      try {
        reply = JSON.parse(line)
      } catch {
        entry.reject(new Error(`capture helper sent invalid JSON: ${line.slice(0, 200)}`))
        continue
      }
      if (reply?.ok === false) entry.reject(new Error(reply.error ? String(reply.error) : 'capture helper failed'))
      else entry.resolve(reply)
    }
  }

  async #request(command, { frame = false, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    const child = await this.#ensureChild()
    if (this.#disposed) throw new Error('capture helper disposed')
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, frame, timer: null }
      entry.timer = setTimeout(() => {
        const index = this.#pending.indexOf(entry)
        if (index !== -1) this.#pending.splice(index, 1)
        reject(new Error(frame ? 'frame capture timed out' : 'capture helper request timed out'))
      }, timeoutMs)
      entry.timer.unref?.()
      this.#pending.push(entry)
      try {
        child.stdin.write(`${JSON.stringify({ id: this.#nextId++, ...command })}\n`)
      } catch (error) {
        entry.timer && clearTimeout(entry.timer)
        this.#pending.splice(this.#pending.indexOf(entry), 1)
        reject(error)
      }
    })
  }
}
