# Remote desktop for DeepSeek Harness

English | [中文](#中文)

Open the desktop of the Windows machine that runs DeepSeek Harness in a full-screen panel of the Web GUI and drive it with a mouse, a keyboard, or a phone. The picture is a JPEG stream produced on the Host; input travels back over the same authenticated browser session the rest of the harness uses.

![panel](docs/preview.svg)

## What it does

- **Live screen** — the Host captures the screen with GDI `StretchBlt` and streams JPEG frames over `multipart/x-mixed-replace`; the page renders them with a plain `<img>`. Three quality presets trade bandwidth for detail.
- **Pointer** — tap = left click, long press = right click, drag = drag, two-finger swipe = wheel, desktop wheel works too.
- **Keyboard** — a text field sends literal text (including CJK) as Unicode key events; a key row covers Esc, Tab, Enter, Backspace, Delete, arrows, Win, Alt+Tab and Ctrl+C/V/Z.
- **Zoom and pan** — pinch to zoom 1×–4× and move while pinching to pan; a `− 100% +` cluster does the same without gestures. Clicks stay accurate because coordinates travel as fractions of the picture.
- **Bigger on a phone** — the fullscreen control requests fullscreen, tries to lock landscape, and drops into an immersive mode that hides both bars. The toolbar came back with one tap.

## Install

From GitHub:

```
dsh plugin add github:Apple-TWININGS/DSH-Remote-Desktop
```

Or from a local checkout: `dsh plugin add ./path/to/DSH-Remote-Desktop`, or install the directory from **Plugins → Add plugin** in the Web GUI, then reload the page. The plugin adds no dependencies and has no build step.

## Use

After reloading, a **Desktop** button sits at the bottom right of any page — including on a phone that reaches the same harness. Open it, and the panel takes over the screen. Close it with the button in the header, or leave immersive mode first.

Nothing else needs configuring: the Host spawns a `powershell.exe` helper on demand (a few seconds the first time), then reuses it.

**Not on the machine under view.** The Desktop shell renders this page inside the very screen the panel would capture, so opening it there photographs its own screen — the picture recurses and injected input feeds back. The button therefore explains instead of opening on that machine; use a phone or another device on the same Harness. Everywhere else the panel runs normally, and a short echo guard drops input that an injected click would otherwise replay back into the panel.

## How it works

| Path | Role |
|---|---|
| `index.js` | Host plugin: four Web routes behind `ctx.connection.admit()` |
| `lib/engine.js` | Owns the long-lived PowerShell helper, its line protocol and frame queue |
| `lib/capture.ps1` | Screen capture (`StretchBlt`), `SendInput` pointer/keyboard input, Unicode text |
| `client.js` | Client plugin: the `shell.overlay` launcher and the panel |

Routes, all gated by the same signed browser cookie as `/api`:

- `GET /remote-desktop/stream` — MJPEG frames
- `GET /remote-desktop/frame` — one JPEG (used when a proxy buffers the stream)
- `GET /remote-desktop/info` — displays, cursor, session state
- `POST /remote-desktop/input` — pointer, key and text input

When no first frame arrives within 6 seconds, the panel switches to snapshot mode and polls `/remote-desktop/frame` instead, which survives buffering proxies and tunnels.

## Limitations

- Windows only. Other platforms report that the panel is unsupported.
- Capture and input cover the **interactive session** that owns the Host. Locked screens, the UAC secure desktop and disconnected RDP sessions may show black or ignore input; the panel says so.
- Input is injected at the current user's integrity level, so windows running elevated may ignore it.
- Anyone holding a valid browser cookie for this harness can open the panel — the same trust boundary as the conversation itself.
- Frames are lossy JPEG, so fine detail is not pixel-exact at the highest zoom.

## License

MIT

---

## 中文

在 DeepSeek Harness 的 Web 界面里全屏查看并操作**运行本 Harness 的那台 Windows 电脑**。手机连到同一个 Harness 地址后同样可用：点按、长按、拖动、双指捏合缩放、横屏放大都能用。

- **实时画面**：Host 用 GDI `StretchBlt` 截屏，以 `multipart/x-mixed-replace` 推送 JPEG 帧，页面用 `<img>` 直接渲染；三档画质在带宽与清晰度之间取舍。
- **鼠标**：点按=左键，长按=右键，拖动=拖拽，双指滑动=滚轮。
- **键盘**：输入框把文字（含中文）以 Unicode 键事件发送；另有 Esc、Tab、Enter、⌫、Del、方向键、Win、Alt+Tab、Ctrl+C/V/Z 一排按键。
- **缩放**：双指捏合 1×–4×，捏合时移动即平移；左下角 `− 100% +` 也能缩放。坐标按画面比例回传，放大后点击依然准确。
- **手机变大**：全屏按钮会请求全屏、尝试锁定横屏并进入沉浸模式（隐藏上下栏），轻点即可恢复工具栏。

安装：`dsh plugin add github:Apple-TWININGS/DSH-Remote-Desktop`，或在 **插件 → 添加插件** 里选该目录，然后刷新页面。插件无任何依赖、无构建步骤。

限制：仅 Windows；截屏与输入限于承载 Host 的交互式会话，锁屏/UAC 安全桌面/断开的远程会话可能黑屏或忽略输入；输入以当前用户权限注入，管理员窗口可能不响应；任何持有本 Harness 有效登录 Cookie 的浏览器都能打开面板。
