$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech
$synthesizer = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $inputText = [Console]::In.ReadToEnd()
    if ($inputText.Length -gt 0) { $synthesizer.Speak($inputText) }
} finally {
    $synthesizer.Dispose()
}
