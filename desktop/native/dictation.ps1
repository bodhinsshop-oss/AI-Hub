$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NativeDictation {
    [StructLayout(LayoutKind.Sequential)]
    public struct GuiInfo {
        public int Size, Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public int Left, Top, Right, Bottom;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct Keyboard {
        public ushort Key, Scan;
        public uint Flags, Time;
        public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct Mouse {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputData {
        [FieldOffset(0)] public Keyboard Key;
        [FieldOffset(0)] public Mouse Mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct Input {
        public uint Type;
        public InputData Data;
    }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GuiInfo info);
    [DllImport("user32.dll")] public static extern uint SendInput(uint count, Input[] inputs, int size);

    public static IntPtr Focus(uint thread) {
        GuiInfo info = new GuiInfo();
        info.Size = Marshal.SizeOf(typeof(GuiInfo));
        return GetGUIThreadInfo(thread, ref info) ? info.Focus : IntPtr.Zero;
    }

    public static bool Insert(string value) {
        Input[] inputs = new Input[value.Length * 2];
        for (int i = 0; i < value.Length; i++) {
            inputs[i * 2].Type = inputs[i * 2 + 1].Type = 1;
            inputs[i * 2].Data.Key.Scan = inputs[i * 2 + 1].Data.Key.Scan = value[i];
            inputs[i * 2].Data.Key.Flags = 4;
            inputs[i * 2 + 1].Data.Key.Flags = 6;
        }
        return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) == inputs.Length;
    }
}
"@
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($request.mode -eq 'capture') {
    $handle = [NativeDictation]::GetForegroundWindow()
    $processId = 0
    $thread = [NativeDictation]::GetWindowThreadProcessId($handle, [ref]$processId)
    $focus = [NativeDictation]::Focus($thread)
    if (!$thread -or $focus -eq [IntPtr]::Zero) { throw 'No focused text target was found.' }
    $target = Get-Process -Id $processId
    @{ handle = $handle.ToInt64().ToString(); focus = $focus.ToInt64().ToString(); processId = $processId; started = $target.StartTime.ToUniversalTime().Ticks.ToString(); name = $target.ProcessName } | ConvertTo-Json -Compress
    exit
}
if ($request.mode -ne 'insert') { throw 'Unknown dictation operation.' }
$target = $request.target
$handle = [IntPtr]([long]$target.handle)
$processId = 0
$thread = [NativeDictation]::GetWindowThreadProcessId($handle, [ref]$processId)
if ($processId -ne $target.processId -or !$thread) { throw 'The original window has closed.' }
$actual = Get-Process -Id $processId
if ($actual.StartTime.ToUniversalTime().Ticks.ToString() -ne $target.started) { throw 'The original window has closed.' }
if ([NativeDictation]::GetForegroundWindow() -ne $handle) {
    [void][NativeDictation]::SetForegroundWindow($handle)
    Start-Sleep -Milliseconds 100
}
if ([NativeDictation]::GetForegroundWindow() -ne $handle -or [NativeDictation]::Focus($thread).ToInt64().ToString() -ne $target.focus) {
    throw 'The original text field is no longer active.'
}
if (![NativeDictation]::Insert([string]$request.text)) { throw 'Windows could not confirm insertion. Check the target before retrying.' }
@{ inserted = $true } | ConvertTo-Json -Compress
