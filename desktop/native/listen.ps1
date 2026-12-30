$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    Add-Type -AssemblyName System.Speech
    $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
    $selected = $installed | Where-Object { $_.Culture.Name -eq [Globalization.CultureInfo]::CurrentUICulture.Name } | Select-Object -First 1
    if (!$selected) { $selected = $installed | Select-Object -First 1 }
    if (!$selected) { throw 'Install a Windows speech recognition language in Settings > Time & language > Speech.' }
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($selected)
    $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $engine.SetInputToDefaultAudioDevice()
    $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(2)
    $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(750)
    $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1000)
    @{ ready = $selected.Culture.Name } | ConvertTo-Json -Compress
    while ($true) {
        $result = $engine.Recognize()
        if ($null -ne $result -and ![string]::IsNullOrWhiteSpace($result.Text)) {
            @{ text = $result.Text } | ConvertTo-Json -Compress
        }
    }
} catch {
    @{ error = $_.Exception.GetBaseException().Message } | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($engine) { $engine.Dispose() }
}
