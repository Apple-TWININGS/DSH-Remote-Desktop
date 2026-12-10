# Remote desktop worker for DSH.
#
# Transport: one JSON command per line on stdin, ASCII replies on stdout.
#   {"id":n,"op":"ping"|"info"|"mouse"|"key"|"hotkey"|"text"|"close", ...}
#     -> {"id":n,"ok":true,...}\n
#   {"id":n,"op":"frame","display":0,"maxWidth":1280,"quality":65}
#     -> "FRAME <byteLength>\n" followed by exactly <byteLength> JPEG bytes
# Text payloads travel base64-encoded so the byte stream never depends on the
# console code page.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

$nativeSource = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

public static class RemoteDesktopNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    public static extern uint SendInput(uint count, INPUT[] inputs, int size);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern short VkKeyScan(char ch);

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr desktop);

    [DllImport("user32.dll")]
    public static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    public static extern bool StretchBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int wSrc, int hSrc, uint rop);

    [DllImport("gdi32.dll")]
    public static extern int SetStretchBltMode(IntPtr hdc, int mode);

    [DllImport("gdi32.dll")]
    public static extern IntPtr SetBrushOrgEx(IntPtr hdc, int x, int y, IntPtr point);

    private const int StretchColorOnColor = 3;
    private const int StretchHalfTone = 4;
    private const uint SrcCopy = 0x00CC0020;

    private static readonly ImageCodecInfo JpegCodec = ImageCodecInfo.GetImageEncoders()
        .First(codec => codec.MimeType == "image/jpeg");

    private static Bitmap fullBitmap;
    private static Graphics fullGraphics;
    private static int cacheKeyWidth;
    private static int cacheKeyHeight;

    public static bool EnableDpiAwareness() {
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return true;
        } catch {
        }
        try {
            return SetProcessDPIAware();
        } catch {
            return false;
        }
    }

    public static void Mouse(uint flags, int dx, int dy, uint data) {
        INPUT[] inputs = new INPUT[1];
        inputs[0].type = 0;
        inputs[0].u.mi.dx = dx;
        inputs[0].u.mi.dy = dy;
        inputs[0].u.mi.mouseData = data;
        inputs[0].u.mi.dwFlags = flags;
        inputs[0].u.mi.time = 0;
        inputs[0].u.mi.dwExtraInfo = IntPtr.Zero;
        SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Key(ushort vk, ushort scan, uint flags) {
        INPUT[] inputs = new INPUT[1];
        inputs[0].type = 1;
        inputs[0].u.ki.wVk = vk;
        inputs[0].u.ki.wScan = scan;
        inputs[0].u.ki.dwFlags = flags;
        inputs[0].u.ki.time = 0;
        inputs[0].u.ki.dwExtraInfo = IntPtr.Zero;
        SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static bool InputDesktopAvailable() {
        IntPtr desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) return false;
        CloseDesktop(desktop);
        return true;
    }

    private static void EnsureFullBitmap(int width, int height) {
        if (fullBitmap != null && cacheKeyWidth == width && cacheKeyHeight == height) return;
        if (fullBitmap != null) {
            fullGraphics.Dispose();
            fullBitmap.Dispose();
        }
        fullBitmap = new Bitmap(width, height, PixelFormat.Format32bppRgb);
        fullGraphics = Graphics.FromImage(fullBitmap);
        cacheKeyWidth = width;
        cacheKeyHeight = height;
    }

    private static byte[] EncodeJpeg(Bitmap bitmap, long quality) {
        EncoderParameters parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(Encoder.Quality, quality);
        using (MemoryStream stream = new MemoryStream(4096)) {
            bitmap.Save(stream, JpegCodec, parameters);
            return stream.ToArray();
        }
    }

    private static Bitmap scaledBitmap;
    private static int scaledWidth;
    private static int scaledHeight;

    private static Bitmap ScaledBitmap(int width, int height) {
        if (scaledBitmap != null && scaledWidth == width && scaledHeight == height) return scaledBitmap;
        if (scaledBitmap != null) scaledBitmap.Dispose();
        scaledBitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb);
        scaledWidth = width;
        scaledHeight = height;
        return scaledBitmap;
    }

    /// <summary>Copy the desktop straight into a smaller bitmap: one GDI pass for capture and scaling.</summary>
    private static void BlitScaled(Bitmap destination, int x, int y, int width, int height, int targetWidth, int targetHeight, bool sharp) {
        Graphics graphics = Graphics.FromImage(destination);
        IntPtr sourceDc = GetDC(IntPtr.Zero);
        IntPtr destinationDc = graphics.GetHdc();
        try {
            SetStretchBltMode(destinationDc, sharp ? StretchHalfTone : StretchColorOnColor);
            if (sharp) SetBrushOrgEx(destinationDc, 0, 0, IntPtr.Zero);
            StretchBlt(destinationDc, 0, 0, targetWidth, targetHeight, sourceDc, x, y, width, height, SrcCopy);
        } finally {
            graphics.ReleaseHdc(destinationDc);
            ReleaseDC(IntPtr.Zero, sourceDc);
            graphics.Dispose();
        }
    }

    public static byte[] CaptureFrame(int sourceX, int sourceY, int sourceWidth, int sourceHeight, int maxWidth, long quality, bool sharp) {
        if (sourceWidth <= 0 || sourceHeight <= 0) throw new ArgumentException("display has no drawable area");
        int targetWidth = sourceWidth;
        int targetHeight = sourceHeight;
        if (maxWidth > 0 && sourceWidth > maxWidth) {
            targetWidth = maxWidth;
            targetHeight = (int)Math.Max(1, Math.Round((double)sourceHeight * targetWidth / sourceWidth));
        }
        if (targetWidth < sourceWidth) {
            Bitmap scaled = ScaledBitmap(targetWidth, targetHeight);
            BlitScaled(scaled, sourceX, sourceY, sourceWidth, sourceHeight, targetWidth, targetHeight, sharp);
            return EncodeJpeg(scaled, quality);
        }
        EnsureFullBitmap(sourceWidth, sourceHeight);
        fullGraphics.CopyFromScreen(sourceX, sourceY, 0, 0, new Size(sourceWidth, sourceHeight), CopyPixelOperation.SourceCopy);
        return EncodeJpeg(fullBitmap, quality);
    }
}
'@

Add-Type -TypeDefinition $nativeSource -ReferencedAssemblies System.Drawing

[RemoteDesktopNative]::EnableDpiAwareness() | Out-Null

$stdout = [Console]::OpenStandardOutput()

$MOUSEEVENTF_LEFTDOWN = 0x0002
$MOUSEEVENTF_LEFTUP = 0x0004
$MOUSEEVENTF_RIGHTDOWN = 0x0008
$MOUSEEVENTF_RIGHTUP = 0x0010
$MOUSEEVENTF_MIDDLEDOWN = 0x0020
$MOUSEEVENTF_MIDDLEUP = 0x0040
$MOUSEEVENTF_WHEEL = 0x0800
$MOUSEEVENTF_HWHEEL = 0x1000
$KEYEVENTF_KEYUP = 0x0002
$KEYEVENTF_UNICODE = 0x0004

$virtualKeys = @{
    'backspace' = 8; 'tab' = 9; 'enter' = 13; 'return' = 13; 'shift' = 16; 'ctrl' = 17; 'control' = 17;
    'alt' = 18; 'pause' = 19; 'capslock' = 20; 'esc' = 27; 'escape' = 27; 'space' = 32;
    'pageup' = 33; 'pgup' = 33; 'pagedown' = 34; 'pgdn' = 34; 'end' = 35; 'home' = 36;
    'left' = 37; 'arrowleft' = 37; 'up' = 38; 'arrowup' = 38; 'right' = 39; 'arrowright' = 39;
    'down' = 40; 'arrowdown' = 40; 'insert' = 45; 'delete' = 46; 'del' = 46;
    'win' = 91; 'meta' = 91; 'menu' = 93; 'printscreen' = 44; 'scrolllock' = 145;
    'numlock' = 144; 'numpad0' = 96; 'numpad1' = 97; 'numpad2' = 98; 'numpad3' = 99;
    'numpad4' = 100; 'numpad5' = 101; 'numpad6' = 102; 'numpad7' = 103; 'numpad8' = 104;
    'numpad9' = 105; 'numpadadd' = 107; 'numpadsub' = 109; 'numpaddiv' = 111; 'numpadmul' = 106;
}
for ($i = 1; $i -le 12; $i++) { $virtualKeys["f$i"] = 111 + $i }

function Write-Bytes([byte[]]$bytes) {
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Write-JsonLine($payload) {
    $json = $payload | ConvertTo-Json -Compress -Depth 8
    Write-Bytes ($utf8.GetBytes($json + "`n"))
}

function Write-Frame([byte[]]$jpeg) {
    Write-Bytes ([System.Text.Encoding]::ASCII.GetBytes("FRAME $($jpeg.Length)`n"))
    Write-Bytes $jpeg
}

function Get-ScreenInfo {
    $screens = @([System.Windows.Forms.Screen]::AllScreens)
    $displays = @()
    for ($i = 0; $i -lt $screens.Count; $i++) {
        $screen = $screens[$i]
        $bounds = $screen.Bounds
        $displays += [ordered]@{
            index = $i
            label = [string]$screen.DeviceName
            primary = [bool]$screen.Primary
            left = $bounds.X
            top = $bounds.Y
            width = $bounds.Width
            height = $bounds.Height
        }
    }
    $point = New-Object RemoteDesktopNative+POINT
    $hasCursor = [RemoteDesktopNative]::GetCursorPos([ref]$point)
    $sessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
    return [ordered]@{
        platform = 'win32'
        displays = $displays
        cursor = [ordered]@{ x = $(if ($hasCursor) { $point.X } else { 0 }); y = $(if ($hasCursor) { $point.Y } else { 0 }) }
        interactiveSession = ($sessionId -ne 0)
        inputDesktopAvailable = [RemoteDesktopNative]::InputDesktopAvailable()
        userName = [System.Environment]::UserName
        machineName = [System.Environment]::MachineName
    }
}

function Get-DisplayBounds([int]$displayIndex) {
    $screens = @([System.Windows.Forms.Screen]::AllScreens)
    if ($displayIndex -lt 0 -or $displayIndex -ge $screens.Count) { $displayIndex = 0 }
    return [ordered]@{ index = $displayIndex; bounds = $screens[$displayIndex].Bounds }
}

function Invoke-Mouse($request) {
    $action = [string]$request.action
    $button = if ($request.button) { [string]$request.button } else { 'left' }
    if ($action -eq 'wheel' -or $action -eq 'hwheel') {
        $delta = [int]$request.delta
        if ($delta -eq 0) { $delta = 1 }
        $data = [uint32]([int]($delta * 120))
        $flags = if ($action -eq 'wheel') { $MOUSEEVENTF_WHEEL } else { $MOUSEEVENTF_HWHEEL }
        [RemoteDesktopNative]::Mouse([uint32]$flags, 0, 0, $data)
        return [ordered]@{ ok = $true }
    }
    $moved = $true
    $hasX = $request.PSObject.Properties.Name -contains 'x'
    $hasY = $request.PSObject.Properties.Name -contains 'y'
    if ($hasX -and $hasY) {
        $moved = [RemoteDesktopNative]::SetCursorPos([int]$request.x, [int]$request.y)
    }
    $downFlags = switch ($button) {
        'right' { $MOUSEEVENTF_RIGHTDOWN }
        'middle' { $MOUSEEVENTF_MIDDLEDOWN }
        default { $MOUSEEVENTF_LEFTDOWN }
    }
    $upFlags = switch ($button) {
        'right' { $MOUSEEVENTF_RIGHTUP }
        'middle' { $MOUSEEVENTF_MIDDLEUP }
        default { $MOUSEEVENTF_LEFTUP }
    }
    switch ($action) {
        'down' { [RemoteDesktopNative]::Mouse([uint32]$downFlags, 0, 0, 0) }
        'up' { [RemoteDesktopNative]::Mouse([uint32]$upFlags, 0, 0, 0) }
        'click' {
            [RemoteDesktopNative]::Mouse([uint32]$downFlags, 0, 0, 0)
            Start-Sleep -Milliseconds 20
            [RemoteDesktopNative]::Mouse([uint32]$upFlags, 0, 0, 0)
        }
        'double' {
            for ($i = 0; $i -lt 2; $i++) {
                [RemoteDesktopNative]::Mouse([uint32]$downFlags, 0, 0, 0)
                Start-Sleep -Milliseconds 18
                [RemoteDesktopNative]::Mouse([uint32]$upFlags, 0, 0, 0)
                if ($i -eq 0) { Start-Sleep -Milliseconds 40 }
            }
        }
        'move' { }
        default { throw "unknown mouse action: $action" }
    }
    $point = New-Object RemoteDesktopNative+POINT
    [RemoteDesktopNative]::GetCursorPos([ref]$point) | Out-Null
    return [ordered]@{ ok = $true; moved = $moved; cursor = [ordered]@{ x = $point.X; y = $point.Y } }
}

function Resolve-VirtualKey([string]$name) {
    if ([string]::IsNullOrEmpty($name)) { throw 'key name required' }
    $normalized = $name.ToLowerInvariant()
    if ($virtualKeys.ContainsKey($normalized)) { return [uint16]$virtualKeys[$normalized] }
    if ($normalized.Length -eq 1) {
        $character = $normalized[0]
        $code = [int][char]$character
        if ($code -ge 97 -and $code -le 122) { return [uint16]($code - 32) }
        if ($code -ge 48 -and $code -le 57) { return [uint16]$code }
        $scan = [RemoteDesktopNative]::VkKeyScan($character)
        if ($scan -ne -1) { return [uint16]($scan -band 0xFF) }
    }
    throw "unknown key: $name"
}

function Invoke-Key($request) {
    $vk = Resolve-VirtualKey ([string]$request.name)
    $action = if ($request.action) { [string]$request.action } else { 'press' }
    if ($action -eq 'down') {
        [RemoteDesktopNative]::Key($vk, 0, 0)
    } elseif ($action -eq 'up') {
        [RemoteDesktopNative]::Key($vk, 0, [uint32]$KEYEVENTF_KEYUP)
    } else {
        [RemoteDesktopNative]::Key($vk, 0, 0)
        [RemoteDesktopNative]::Key($vk, 0, [uint32]$KEYEVENTF_KEYUP)
    }
    return [ordered]@{ ok = $true }
}

function Invoke-Hotkey($request) {
    $vk = Resolve-VirtualKey ([string]$request.name)
    $pressed = @()
    try {
        foreach ($modifier in @($request.keys)) {
            $modifierVk = Resolve-VirtualKey ([string]$modifier)
            [RemoteDesktopNative]::Key($modifierVk, 0, 0)
            $pressed += $modifierVk
        }
        [RemoteDesktopNative]::Key($vk, 0, 0)
        [RemoteDesktopNative]::Key($vk, 0, [uint32]$KEYEVENTF_KEYUP)
    } finally {
        for ($i = $pressed.Count - 1; $i -ge 0; $i--) {
            [RemoteDesktopNative]::Key($pressed[$i], 0, [uint32]$KEYEVENTF_KEYUP)
        }
    }
    return [ordered]@{ ok = $true }
}

function Invoke-Text($request) {
    $text = $utf8.GetString([Convert]::FromBase64String([string]$request.b64))
    foreach ($character in $text.ToCharArray()) {
        $code = [int]$character
        [RemoteDesktopNative]::Key(0, [uint16]$code, [uint32]$KEYEVENTF_UNICODE)
        [RemoteDesktopNative]::Key(0, [uint16]$code, [uint32]($KEYEVENTF_UNICODE -bor $KEYEVENTF_KEYUP))
    }
    return [ordered]@{ ok = $true; characters = $text.Length }
}

$running = $true
while ($running) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Trim().Length -eq 0) { continue }
    $request = $null
    try {
        $request = $line | ConvertFrom-Json
    } catch {
        Write-JsonLine ([ordered]@{ id = $null; ok = $false; error = 'invalid json' })
        continue
    }
    $id = $request.id
    try {
        switch ([string]$request.op) {
            'ping' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; pong = $true }) }
            'info' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; info = (Get-ScreenInfo) }) }
            'frame' {
                $display = if ($null -ne $request.display) { [int]$request.display } else { 0 }
                $maxWidth = if ($null -ne $request.maxWidth) { [int]$request.maxWidth } else { 1600 }
                $quality = if ($null -ne $request.quality) { [int]$request.quality } else { 65 }
                $target = Get-DisplayBounds $display
                $bounds = $target.bounds
                $sharp = -not ([string]$request.mode -eq 'fast')
                $jpeg = [RemoteDesktopNative]::CaptureFrame($bounds.X, $bounds.Y, $bounds.Width, $bounds.Height, $maxWidth, [long][Math]::Min(95, [Math]::Max(30, $quality)), $sharp)
                Write-Frame $jpeg
            }
            'mouse' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; result = (Invoke-Mouse $request) }) }
            'key' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; result = (Invoke-Key $request) }) }
            'hotkey' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; result = (Invoke-Hotkey $request) }) }
            'text' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; result = (Invoke-Text $request) }) }
            'close' { Write-JsonLine ([ordered]@{ id = $id; ok = $true; closing = $true }); $running = $false }
            default { Write-JsonLine ([ordered]@{ id = $id; ok = $false; error = "unknown op: $($request.op)" }) }
        }
    } catch {
        Write-JsonLine ([ordered]@{ id = $id; ok = $false; error = $_.Exception.Message })
    }
}
