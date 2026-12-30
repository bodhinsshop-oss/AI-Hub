$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
    Add-Type -AssemblyName System.Speech
    $installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
    $selected = $installed | Where-Object { $_.Culture.Name -eq [Globalization.CultureInfo]::CurrentUICulture.Name } | Select-Object -First 1
    if (!$selected) { $selected = $installed | Select-Object -First 1 }
    if (!$selected) { throw 'Install a Windows speech recognition language in Windows Settings.' }
    $inputStream = [System.IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($inputStream)
    if (!$inputStream.Length -or $inputStream.Length -gt 57600000) { throw 'Recording is empty or too long.' }
    # One second of silence lets the recognizer finish the last phrase.
    $inputStream.Write([byte[]]::new(32000), 0, 32000)
    $inputStream.Position = 0
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($selected)
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToAudioStream($inputStream, $format)
    $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)
    $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1000)
    $engine.InitialSilenceTimeout = [TimeSpan]::Zero
    while ($true) {
        # AudioPosition resets on each synchronous recognition call.
        $offsetSeconds = $inputStream.Position / 32000.0
        try {
            $result = $engine.Recognize()
        } catch {
            # System.Speech detaches the input at EOF on some Windows versions.
            if ($inputStream.Position -eq $inputStream.Length -and $_.Exception.GetBaseException() -is [System.InvalidOperationException]) { break }
            throw
        }
        if ($null -eq $result) { break }
        if ([string]::IsNullOrWhiteSpace($result.Text)) { continue }
        @{
            start = $offsetSeconds + $result.Audio.AudioPosition.TotalSeconds
            end = $offsetSeconds + $result.Audio.AudioPosition.TotalSeconds + $result.Audio.Duration.TotalSeconds
            confidence = $result.Confidence
            text = $result.Text
            language = $selected.Culture.Name
        } | ConvertTo-Json -Compress
    }
} catch {
    @{ error = $_.Exception.GetBaseException().Message } | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($engine) { $engine.Dispose() }
    if ($inputStream) { $inputStream.Dispose() }
}
