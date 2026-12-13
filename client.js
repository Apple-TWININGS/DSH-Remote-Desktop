window.__ModuleLoader__.load({
  id: '@local/dsh-remote-desktop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NAMESPACE = 'remoteDesktop'
    const BASE_WITH_SLASH = () => (document.baseURI.endsWith('/') ? document.baseURI : `${document.baseURI}/`)
    const PANEL_Z_INDEX = 2147483000

    const DICTIONARIES = {
      zh: {
        title: '远程桌面',
        button: '桌面',
        close: '关闭',
        fullscreen: '全屏',
        quality: '画质',
        smooth: '流畅',
        balanced: '标准',
        sharp: '高清',
        pause: '暂停',
        resume: '继续',
        keyboard: '键盘',
        keys: '按键',
        screen: '远程桌面画面',
        connecting: '正在连接桌面…',
        live: '实时画面',
        snapshot: '抓帧模式',
        paused: '已暂停',
        input: '输入',
        zoomIn: '放大',
        zoomOut: '缩小',
        resetZoom: '恢复 100%',
        immersive: '沉浸',
        toolbar: '工具栏',
        selfViewNotice: '这里就是被查看的那台电脑，打开面板会拍到屏幕自身：画面无限递归，注入的点击还会回环。请用手机或另一台设备访问同一地址打开它。',
        hint: '点按=左键，长按=右键，拖动=拖拽；双指捏合=缩放，捏合时移动=平移；缩放到 100% 时双指滑动=滚轮',
        unauthorized: '会话未授权，请刷新页面后重试',
        unavailable: '桌面画面暂不可用',
        locked: '当前为锁屏或安全桌面，截屏与输入可能受限',
        unsupported: '仅支持 Windows 桌面',
        textPlaceholder: '在此输入文字，直接发送到电脑',
        retry: '重连',
        machine: '电脑',
        typeHere: '文字输入',
      },
      en: {
        title: 'Remote desktop',
        button: 'Desktop',
        close: 'Close',
        fullscreen: 'Fullscreen',
        quality: 'Quality',
        smooth: 'Smooth',
        balanced: 'Balanced',
        sharp: 'Sharp',
        pause: 'Pause',
        resume: 'Resume',
        keyboard: 'Keyboard',
        keys: 'Keys',
        screen: 'Remote desktop screen',
        connecting: 'Connecting to the desktop…',
        live: 'Live',
        snapshot: 'Snapshot mode',
        paused: 'Paused',
        input: 'Input',
        zoomIn: 'Zoom in',
        zoomOut: 'Zoom out',
        resetZoom: 'Reset to 100%',
        immersive: 'Immersive',
        toolbar: 'Toolbar',
        selfViewNotice: 'This is the machine being viewed, so the panel would photograph its own screen: the picture recurses and injected clicks feed back. Open the panel from a phone or another device instead.',
        hint: 'Tap = left click, long press = right click, drag = drag; pinch = zoom, move while pinching = pan; at 100% a two-finger swipe = wheel',
        unauthorized: 'This session is not authorized. Reload the page and try again.',
        unavailable: 'The desktop is unavailable',
        locked: 'The screen is locked or on a secure desktop; capture and input may be limited',
        unsupported: 'Windows desktops only',
        textPlaceholder: 'Type here to send text to the computer',
        retry: 'Reconnect',
        machine: 'Computer',
        typeHere: 'Text input',
      },
    }

    const PRESETS = {
      smooth: { maxWidth: 960, quality: 55, fps: 10, mode: 'fast' },
      balanced: { maxWidth: 1280, quality: 65, fps: 8, mode: 'sharp' },
      sharp: { maxWidth: 1600, quality: 72, fps: 6, mode: 'sharp' },
    }

    const KEY_BUTTONS = [
      { label: 'Esc', name: 'escape' },
      { label: 'Tab', name: 'tab' },
      { label: 'Enter', name: 'enter' },
      { label: '⌫', name: 'backspace' },
      { label: 'Del', name: 'delete' },
      { label: '←', name: 'left' },
      { label: '↑', name: 'up' },
      { label: '↓', name: 'down' },
      { label: '→', name: 'right' },
      { label: 'Win', name: 'win' },
      { label: 'Win+R', hotkey: 'r', keys: ['win'] },
      { label: 'Alt+Tab', hotkey: 'tab', keys: ['alt'] },
      { label: 'Ctrl+C', hotkey: 'c', keys: ['ctrl'] },
      { label: 'Ctrl+V', hotkey: 'v', keys: ['ctrl'] },
      { label: 'Ctrl+Z', hotkey: 'z', keys: ['ctrl'] },
    ]

    function clamp01(value) {
      return Math.min(1, Math.max(0, value))
    }

    function endpoint(path, params) {
      const url = new URL(`remote-desktop/${path}`, BASE_WITH_SLASH())
      if (params) {
        for (const [key, value] of Object.entries(params)) {
          if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
        }
      }
      return url.href
    }

    const baseStyle = {
      fontFamily: 'inherit',
      fontSize: 13,
      color: 'var(--dsw-alias-label-primary)',
      background: 'var(--dsw-alias-bg-overlay)',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 8,
      padding: '2px 6px',
    }

    function useLocaleSignal(ctx) {
      const [version, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        const unsubscribe = ctx.locale?.subscribe?.(() => bump())
        return () => {
          if (typeof unsubscribe === 'function') unsubscribe()
        }
      }, [ctx])
      return version
    }

    function DesktopLauncher({ ctx }) {
      const [open, setOpen] = React.useState(false)
      const [notice, setNotice] = React.useState(false)
      const localeVersion = useLocaleSignal(ctx)
      const t = React.useMemo(() => ctx.locale.bind(NAMESPACE), [ctx, localeVersion])
      // The Desktop shell renders this page inside the very screen the panel
      // would capture, so opening it there photographs itself: an endless
      // mirror, and injected clicks land back on the panel. Refuse on the
      // machine under view and point at a second screen instead.
      const selfView = React.useMemo(
        () => typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent ?? ''),
        [],
      )
      React.useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(false), 6000)
        return () => clearTimeout(timer)
      }, [notice])
      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])
      return h(
        React.Fragment,
        null,
        open ? h(DesktopPanel, { ctx, onClose: () => setOpen(false) }) : null,
        notice
          ? h(
              'div',
              {
                style: {
                  position: 'fixed',
                  right: 16,
                  bottom: 152,
                  zIndex: PANEL_Z_INDEX,
                  pointerEvents: 'auto',
                  maxWidth: 260,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--dsw-alias-border-l2)',
                  background: 'var(--dsw-alias-bg-overlay)',
                  color: 'var(--dsw-alias-label-primary)',
                  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.2)',
                  fontSize: 12,
                  lineHeight: 1.5,
                },
              },
              t('selfViewNotice'),
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            onClick: () => {
              if (selfView) {
                setNotice(true)
                return
              }
              setOpen(true)
            },
            title: selfView ? t('selfViewNotice') : t('title'),
            'aria-label': t('title'),
            style: {
              position: 'fixed',
              right: 16,
              bottom: 104,
              zIndex: PANEL_Z_INDEX - 1,
              pointerEvents: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 12px',
              borderRadius: 999,
              border: '1px solid var(--dsw-alias-border-l1)',
              background: 'var(--dsw-alias-bg-overlay)',
              color: 'var(--dsw-alias-label-primary)',
              boxShadow: '0 6px 20px rgba(0, 0, 0, 0.18)',
              cursor: 'pointer',
              fontSize: 13,
              fontFamily: 'inherit',
            },
          },
          h(
            'svg',
            { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': true },
            h('rect', { x: 1.5, y: 2.5, width: 13, height: 9, rx: 1.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
            h('path', { d: 'M6 13.5h4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          ),
          t('button'),
        ),
      )
    }

    function DesktopPanel({ ctx, onClose }) {
      const localeVersion = useLocaleSignal(ctx)
      const t = React.useMemo(() => ctx.locale.bind(NAMESPACE), [ctx, localeVersion])
      const [preset, setPreset] = React.useState('balanced')
      const [paused, setPaused] = React.useState(false)
      const [attempt, setAttempt] = React.useState(0)
      const [status, setStatus] = React.useState('connecting')
      const [transport, setTransport] = React.useState('stream')
      const [snapshotUrl, setSnapshotUrl] = React.useState(null)
      const [info, setInfo] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [showKeys, setShowKeys] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      const [zoom, setZoom] = React.useState(1)
      const [pan, setPan] = React.useState({ x: 0, y: 0 })
      const [immersive, setImmersive] = React.useState(false)
      const panelRef = React.useRef(null)
      const screenRef = React.useRef(null)
      const gestureRef = React.useRef({ active: false, pressed: false, moved: false, longPress: null, startX: 0, startY: 0, pointerId: null, lastMoveAt: 0, last: null })
      const pointersRef = React.useRef(new Map())
      const pinchRef = React.useRef({ active: false, distance: 0, midpoint: { x: 0, y: 0 }, zoom: 1, pan: { x: 0, y: 0 }, wheelAccum: 0, lastY: 0 })
      const suppressRef = React.useRef(false)
      const scrollRef = React.useRef({ lastY: null, accum: 0 })
      const firstFrameRef = React.useRef(false)
      const inFlightRef = React.useRef(0)
      const flushTimerRef = React.useRef(null)
      const echoGuardRef = React.useRef(0)
      const textGuardRef = React.useRef(0)
      const settings = PRESETS[preset] ?? PRESETS.balanced

      const clampZoom = (value) => Math.min(4, Math.max(1, value))

      const limitPan = (next, scale) => {
        const limitX = (Math.max(0, window.innerWidth) * (scale - 1)) / 2
        const limitY = (Math.max(0, window.innerHeight) * (scale - 1)) / 2
        return {
          x: Math.min(limitX, Math.max(-limitX, next.x)),
          y: Math.min(limitY, Math.max(-limitY, next.y)),
        }
      }

      const changeZoom = (delta) => {
        const next = clampZoom(zoom + delta)
        setZoom(next)
        setPan((current) => (next === 1 ? { x: 0, y: 0 } : limitPan(current, next)))
      }

      const resetView = () => {
        setZoom(1)
        setPan({ x: 0, y: 0 })
      }

      const send = React.useCallback(
        (payload) => {
          if (inFlightRef.current > 6) return Promise.resolve()
          // An injected action reaches this page as a real pointer event when
          // the panel is looking at its own screen. Remember when we fired so
          // the echo can be ignored instead of starting another round.
          if (payload && ['move', 'down', 'up', 'click', 'double', 'wheel'].includes(payload.action)) {
            echoGuardRef.current = Date.now() + 90
          }
          if (payload && payload.action === 'text') textGuardRef.current = Date.now() + 120
          inFlightRef.current += 1
          return fetch(endpoint('input'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            credentials: 'same-origin',
            cache: 'no-store',
          })
            .then((response) => {
              if (response.status === 401 || response.status === 403) setError(t('unauthorized'))
              return undefined
            })
            .catch(() => undefined)
            .finally(() => {
              inFlightRef.current = Math.max(0, inFlightRef.current - 1)
            })
        },
        [t],
      )

      React.useEffect(() => {
        let cancelled = false
        const load = async () => {
          try {
            const response = await fetch(endpoint('info'), { credentials: 'same-origin', cache: 'no-store' })
            if (cancelled) return
            if (response.status === 401 || response.status === 403) {
              setError(t('unauthorized'))
              return
            }
            const payload = await response.json().catch(() => null)
            if (cancelled) return
            if (payload?.ok) {
              setInfo(payload)
              setError(payload.platform === 'win32' ? null : t('unsupported'))
            } else {
              setError(payload?.error ?? t('unavailable'))
            }
          } catch (failure) {
            if (!cancelled) setError(String(failure?.message ?? failure))
          }
        }
        load()
        const timer = setInterval(load, 5000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [t])

      const streamUrl = React.useMemo(
        () =>
          endpoint('stream', {
            maxWidth: settings.maxWidth,
            quality: settings.quality,
            fps: settings.fps,
            mode: settings.mode,
            attempt,
          }),
        [settings.maxWidth, settings.quality, settings.fps, settings.mode, attempt],
      )

      // A proxy or tunnel may buffer the multipart stream. When no first frame
      // arrives, fall back to polling single frames, which survives buffering.
      React.useEffect(() => {
        if (paused || transport !== 'stream') return undefined
        firstFrameRef.current = false
        const timer = setTimeout(() => {
          if (!firstFrameRef.current) setTransport('snapshot')
        }, 6000)
        return () => clearTimeout(timer)
      }, [paused, transport, attempt, preset])

      React.useEffect(() => {
        if (paused || transport !== 'snapshot') return undefined
        let cancelled = false
        let timer = null
        const tick = async () => {
          try {
            const response = await fetch(
              endpoint('frame', { maxWidth: settings.maxWidth, quality: settings.quality, mode: settings.mode }),
              { credentials: 'same-origin', cache: 'no-store' },
            )
            if (!response.ok) throw new Error('frame unavailable')
            const blob = await response.blob()
            if (cancelled) return
            setSnapshotUrl((previous) => {
              if (previous) URL.revokeObjectURL(previous)
              return URL.createObjectURL(blob)
            })
            setStatus('live')
            timer = setTimeout(tick, 250)
          } catch {
            if (cancelled) return
            setStatus('error')
            timer = setTimeout(tick, 1500)
          }
        }
        tick()
        return () => {
          cancelled = true
          if (timer) clearTimeout(timer)
        }
      }, [paused, transport, settings.maxWidth, settings.quality, settings.mode, attempt])

      const normalize = React.useCallback((event) => {
        const image = screenRef.current
        if (!image) return null
        const rect = image.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return null
        const nx = (event.clientX - rect.left) / rect.width
        const ny = (event.clientY - rect.top) / rect.height
        if (nx < -0.05 || nx > 1.05 || ny < -0.05 || ny > 1.05) return null
        return { nx: clamp01(nx), ny: clamp01(ny) }
      }, [])

      const finishGesture = React.useCallback(() => {
        const gesture = gestureRef.current
        if (gesture.longPress) clearTimeout(gesture.longPress)
        gestureRef.current = { active: false, pressed: false, moved: false, longPress: null, startX: 0, startY: 0, pointerId: null, lastMoveAt: 0, last: null }
        scrollRef.current = { lastY: null, accum: 0 }
      }, [])

      const cancelSingleGesture = React.useCallback(() => {
        const gesture = gestureRef.current
        if (gesture.longPress) clearTimeout(gesture.longPress)
        gesture.longPress = null
        if (gesture.pressed) send({ action: 'up', ...(gesture.last ?? {}) })
        finishGesture()
      }, [send, finishGesture])

      const onPointerDown = (event) => {
        if (Date.now() < echoGuardRef.current) return
        if (event.pointerType === 'mouse' && event.button !== 0) {
          const point = normalize(event)
          if (point && event.button === 2) send({ action: 'click', button: 'right', ...point })
          return
        }
        const point = normalize(event)
        if (!point && pointersRef.current.size > 1) return
        suppressRef.current = false
        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        event.currentTarget.setPointerCapture?.(event.pointerId)
        event.preventDefault()
        if (pointersRef.current.size === 2) {
          cancelSingleGesture()
          const values = [...pointersRef.current.values()]
          pinchRef.current = {
            active: true,
            distance: Math.max(1, Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y)),
            midpoint: { x: (values[0].x + values[1].x) / 2, y: (values[0].y + values[1].y) / 2 },
            zoom,
            pan,
            wheelAccum: 0,
            lastY: (values[0].y + values[1].y) / 2,
          }
          return
        }
        if (pointersRef.current.size > 2) return
        if (!point) {
          pointersRef.current.delete(event.pointerId)
          return
        }
        const gesture = gestureRef.current
        gesture.active = true
        gesture.pressed = false
        gesture.moved = false
        gesture.pointerId = event.pointerId
        gesture.startX = event.clientX
        gesture.startY = event.clientY
        gesture.last = point
        gesture.longPress = setTimeout(() => {
          const current = gestureRef.current
          if (!current.active || current.moved) return
          current.longPress = null
          send({ action: 'click', button: 'right', ...(current.last ?? point) })
          current.pressed = false
          current.handled = true
        }, 520)
      }

      const onPointerMove = (event) => {
        if (pointersRef.current.has(event.pointerId)) {
          pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        }
        const pinch = pinchRef.current
        if (pinch.active && pointersRef.current.size >= 2) {
          const values = [...pointersRef.current.values()]
          const distance = Math.max(1, Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y))
          const midpoint = { x: (values[0].x + values[1].x) / 2, y: (values[0].y + values[1].y) / 2 }
          const nextZoom = clampZoom(pinch.zoom * (distance / pinch.distance))
          setZoom(nextZoom)
          if (nextZoom > 1.02) {
            setPan(
              limitPan(
                {
                  x: pinch.pan.x + (midpoint.x - pinch.midpoint.x),
                  y: pinch.pan.y + (midpoint.y - pinch.midpoint.y),
                },
                nextZoom,
              ),
            )
          } else {
            setPan({ x: 0, y: 0 })
            pinch.wheelAccum += midpoint.y - pinch.lastY
            pinch.lastY = midpoint.y
            if (Math.abs(pinch.wheelAccum) >= 48) {
              send({ action: 'wheel', delta: pinch.wheelAccum > 0 ? -1 : 1 })
              pinch.wheelAccum = 0
            }
          }
          return
        }
        const gesture = gestureRef.current
        if (!gesture.active) return
        const point = normalize(event)
        if (!point) return
        const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY)
        if (!gesture.moved && distance > 6) {
          gesture.moved = true
          if (gesture.longPress) clearTimeout(gesture.longPress)
          gesture.longPress = null
          gesture.pressed = true
          send({ action: 'down', ...(gesture.last ?? point) })
        }
        gesture.last = point
        if (!gesture.pressed) return
        const now = Date.now()
        if (now - gesture.lastMoveAt < 30) return
        gesture.lastMoveAt = now
        send({ action: 'move', ...point })
      }

      const onPointerUp = (event) => {
        pointersRef.current.delete(event.pointerId)
        if (pinchRef.current.active) {
          if (pointersRef.current.size < 2) {
            pinchRef.current.active = false
            suppressRef.current = true
          }
          return
        }
        if (suppressRef.current) {
          if (pointersRef.current.size === 0) suppressRef.current = false
          return
        }
        const gesture = gestureRef.current
        if (!gesture.active) return
        if (gesture.longPress) clearTimeout(gesture.longPress)
        gesture.longPress = null
        const point = normalize(event) ?? gesture.last
        if (gesture.handled) {
          finishGesture()
          return
        }
        if (gesture.pressed) send({ action: 'up', ...(point ?? {}) })
        else if (point) send({ action: 'click', ...point })
        finishGesture()
      }

      const onPointerCancel = () => {
        pointersRef.current.clear()
        pinchRef.current.active = false
        suppressRef.current = false
        const gesture = gestureRef.current
        if (gesture.longPress) clearTimeout(gesture.longPress)
        if (gestureRef.current.pressed) send({ action: 'up', ...(gestureRef.current.last ?? {}) })
        finishGesture()
      }

      const onWheel = (event) => {
        event.preventDefault()
        send({ action: 'wheel', delta: event.deltaY > 0 ? -1 : 1 })
      }

      React.useEffect(() => {
        if (!draft) return undefined
        flushTimerRef.current = setTimeout(() => {
          send({ action: 'text', text: draft })
          setDraft('')
        }, 80)
        return () => {
          if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
        }
      }, [draft, send])

      const onKeyDown = (event) => {
        if (Date.now() < textGuardRef.current) return
        const special = {
          Backspace: 'backspace',
          Enter: 'enter',
          Tab: 'tab',
          Escape: 'escape',
          ArrowLeft: 'left',
          ArrowRight: 'right',
          ArrowUp: 'up',
          ArrowDown: 'down',
          Delete: 'delete',
          Home: 'home',
          End: 'end',
        }[event.key]
        if (!special) return
        if (special === 'backspace' && draft.length > 0) return
        event.preventDefault()
        send({ action: 'key', name: special })
      }

      const toggleFullscreen = async () => {
        const element = panelRef.current
        if (!element) return
        if (document.fullscreenElement !== null) {
          try {
            screen.orientation?.unlock?.()
          } catch {
            // Orientation locks are optional.
          }
          await document.exitFullscreen?.().catch(() => undefined)
          return
        }
        let entered = false
        try {
          await element.requestFullscreen?.({ navigationUI: 'hide' })
          entered = document.fullscreenElement !== null
        } catch {
          entered = false
        }
        if (entered) {
          try {
            await screen.orientation?.lock?.('landscape')
          } catch {
            // Desktop browsers and iOS Safari reject the lock; rotating the
            // device still enlarges the view because the panel fills it.
          }
        }
        setImmersive(true)
      }

      const exitImmersive = () => {
        setImmersive(false)
        if (document.fullscreenElement !== null) {
          try {
            screen.orientation?.unlock?.()
          } catch {
            // Orientation locks are optional.
          }
          document.exitFullscreen?.().catch(() => undefined)
        }
      }

      const statusText = paused
        ? t('paused')
        : status === 'live'
          ? transport === 'snapshot'
            ? t('snapshot')
            : t('live')
          : status === 'error'
            ? t('unavailable')
            : t('connecting')
      const display = info?.displays?.[0]
      const locked = info?.inputDesktopAvailable === false

      const toolbarButton = (label, onClick, extra) =>
        h(
          'button',
          {
            type: 'button',
            onClick,
            className: 'dsh-rd-button',
            style: {
              ...baseStyle,
              padding: '4px 8px',
              cursor: 'pointer',
              fontSize: 12,
              lineHeight: 1.4,
              ...(extra?.style ?? {}),
            },
            key: label + (extra?.key ?? ''),
          },
          label,
        )

      return h(
        'div',
        {
          ref: panelRef,
          style: {
            position: 'fixed',
            inset: 0,
            zIndex: PANEL_Z_INDEX,
            pointerEvents: 'auto',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--dsw-alias-bg-base)',
            color: 'var(--dsw-alias-label-primary)',
            overscrollBehavior: 'none',
          },
        },
        immersive
          ? null
          : h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderBottom: '1px solid var(--dsw-alias-border-l1)',
              flex: '0 0 auto',
              flexWrap: 'wrap',
            },
          },
          h('strong', { style: { fontSize: 13 } }, t('title')),
          h(
            'span',
            { style: { fontSize: 11, color: status === 'live' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-secondary)' } },
            `${statusText}${display ? ` · ${display.width}×${display.height}` : ''}${info?.machineName ? ` · ${info.machineName}` : ''}`,
          ),
          h('span', { style: { flex: 1 } }),
          h(
            'select',
            {
              value: preset,
              onChange: (event) => setPreset(event.target.value),
              title: t('quality'),
              style: { ...baseStyle, fontSize: 12, padding: '3px 4px' },
            },
            h('option', { value: 'smooth' }, t('smooth')),
            h('option', { value: 'balanced' }, t('balanced')),
            h('option', { value: 'sharp' }, t('sharp')),
          ),
          toolbarButton(paused ? t('resume') : t('pause'), () => setPaused((value) => !value)),
          toolbarButton(t('keyboard'), () => setShowKeys((value) => !value)),
          toolbarButton(t('fullscreen'), toggleFullscreen),
          toolbarButton(t('immersive'), () => setImmersive(true)),
          toolbarButton(t('retry'), () => {
            setError(null)
            setStatus('connecting')
            setTransport('stream')
            setSnapshotUrl((previous) => {
              if (previous) URL.revokeObjectURL(previous)
              return null
            })
            setAttempt((value) => value + 1)
          }),
          toolbarButton(t('close'), onClose),
        ),
        h(
          'div',
          {
            style: {
              flex: '1 1 auto',
              minHeight: 0,
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              background: 'var(--dsw-alias-bg-layer-1)',
              touchAction: 'none',
              overscrollBehavior: 'contain',
            },
          },
          paused
            ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } }, t('paused'))
            : transport === 'snapshot' && !snapshotUrl
              ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } }, t('connecting'))
              : h('img', {
                  ref: screenRef,
                  key: `${preset}-${attempt}-${transport}`,
                  src: transport === 'stream' ? streamUrl : snapshotUrl,
                  alt: t('screen'),
                  draggable: false,
                  onLoad: () => {
                    firstFrameRef.current = true
                    setStatus('live')
                    setError(null)
                  },
                  onError: () => {
                    if (transport === 'stream') setTransport('snapshot')
                    else setStatus('error')
                  },
                onPointerDown,
                onPointerMove,
                onPointerUp,
                onPointerCancel,
                onWheel,
                onContextMenu: (event) => event.preventDefault(),
                style: {
                  display: 'block',
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  touchAction: 'none',
                  userSelect: 'none',
                  cursor: 'crosshair',
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                  willChange: 'transform',
                },
              }),
          paused || status !== 'live'
            ? null
            : h(
                'div',
                {
                  style: {
                    position: 'absolute',
                    left: 10,
                    bottom: 10,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2,
                    padding: '2px 4px',
                    borderRadius: 999,
                    background: 'var(--dsw-alias-bg-overlay)',
                    border: '1px solid var(--dsw-alias-border-l1)',
                    opacity: 0.92,
                  },
                },
                toolbarButton('−', () => changeZoom(-0.5), { key: 'zoom-out', style: { border: 'none', background: 'transparent', padding: '2px 8px' } }),
                h(
                  'button',
                  {
                    type: 'button',
                    onClick: resetView,
                    title: t('resetZoom'),
                    style: {
                      ...baseStyle,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      fontSize: 12,
                      minWidth: 46,
                      padding: '2px 4px',
                    },
                  },
                  `${Math.round(zoom * 100)}%`,
                ),
                toolbarButton('+', () => changeZoom(0.5), { key: 'zoom-in', style: { border: 'none', background: 'transparent', padding: '2px 8px' } }),
              ),
          error
            ? h(
                'div',
                {
                  style: {
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    bottom: 12,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--dsw-alias-bg-overlay)',
                    border: '1px solid var(--dsw-alias-state-error-primary)',
                    color: 'var(--dsw-alias-state-error-primary)',
                    fontSize: 12,
                  },
                },
                error,
              )
            : null,
          locked
            ? h(
                'div',
                {
                  style: {
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    top: 12,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--dsw-alias-bg-overlay)',
                    border: '1px solid var(--dsw-alias-border-l2)',
                    color: 'var(--dsw-alias-label-secondary)',
                    fontSize: 12,
                  },
                },
                t('locked'),
              )
            : null,
        ),
        immersive
          ? h(
              'div',
              {
                style: {
                  position: 'absolute',
                  right: 10,
                  top: 10,
                  display: 'flex',
                  gap: 6,
                  zIndex: 3,
                },
              },
              toolbarButton(t('toolbar'), exitImmersive, { key: 'show-toolbar' }),
              toolbarButton(t('close'), onClose, { key: 'close-panel' }),
            )
          : null,
        immersive
          ? null
          : h(
          'div',
          {
            style: {
              flex: '0 0 auto',
              borderTop: '1px solid var(--dsw-alias-border-l1)',
              padding: '8px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            },
          },
          showKeys
            ? h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                KEY_BUTTONS.map((button) =>
                  toolbarButton(
                    button.label,
                    () =>
                      button.hotkey
                        ? send({ action: 'hotkey', name: button.hotkey, keys: button.keys })
                        : send({ action: 'key', name: button.name }),
                    { key: button.label },
                  ),
                ),
              )
            : null,
          h('input', {
            type: 'text',
            value: draft,
            onChange: (event) => {
              if (Date.now() < textGuardRef.current) return
              setDraft(event.target.value)
            },
            onKeyDown,
            placeholder: t('textPlaceholder'),
            autoComplete: 'off',
            spellCheck: false,
            style: { ...baseStyle, padding: '7px 9px', fontSize: 13 },
          }),
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, t('hint')),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NAMESPACE, DICTIONARIES), 'remote-desktop: dictionaries')
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            {
              name: 'shell.overlay',
              id: 'remote-desktop.launcher',
              order: 12,
            },
            () => h(DesktopLauncher, { ctx }),
          ),
        )
      },
    }
  },
})
