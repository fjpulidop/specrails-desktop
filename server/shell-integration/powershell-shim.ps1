# Specrails — PowerShell shell-integration shim
# Loaded via -NoLogo -NoExit -File <shim.ps1>. Dot-sources the user's real
# $PROFILE if it exists, then wraps the prompt function with OSC 133 marks.

$env:SPECRAILS_SHELL_INTEGRATION_LOADED = '1'

# The name this very shell signs its marks with and, in the terminal a mission's commands share, the folder
# where the app leaves them. Out of the environment at once: nothing started from here can pass for this shell.
$global:__srMark = $env:SPECRAILS_SHELL_MARK
$global:__srDir = $env:SPECRAILS_SHELL_DIR
Remove-Item -LiteralPath 'Env:SPECRAILS_SHELL_MARK', 'Env:SPECRAILS_SHELL_DIR' -ErrorAction SilentlyContinue

# Windows PowerShell 5.1 has no "`e".
$global:__srOsc = "$([char]27)]"

# Dot-source the user's real profile so their environment, aliases, modules load.
$__srUserProfile = $PROFILE.CurrentUserAllHosts
if (Test-Path -LiteralPath $__srUserProfile) {
    . $__srUserProfile
}

# Capture the user's existing prompt function so we can chain to it.
$global:__srOriginalPrompt = $function:prompt

function global:__sr-OscEmit([string]$seq) {
    [Console]::Write("$global:__srOsc$seq`a")
}

# Override prompt with our wrapper.
function global:prompt {
    $ok = $global:?
    $last = $global:LASTEXITCODE
    # A native program leaves its own code; a failed cmdlet only says that it failed.
    $exit = if ($ok) { 0 } elseif ($last) { [int]$last } else { 1 }

    if ($global:__srDir) {
        # The console draws what was written a moment later than it passes a mark on: let the last lines through first.
        Start-Sleep -Milliseconds 40
        # The variables, for a second terminal opened while this one is busy.
        $variables = foreach ($entry in Get-ChildItem Env:) { "$($entry.Name)=$($entry.Value)" }
        try { [IO.File]::WriteAllText("$global:__srDir/env", ((@($variables) + "PWD=$((Get-Location).ProviderPath)") -join "`0")) } catch { }
    }

    # post-exec for the *previous* command, then cwd, then prompt-start.
    __sr-OscEmit "133;D;$exit;sr=$global:__srMark"
    __sr-OscEmit "1337;CurrentDir=$((Get-Location).Path)"
    __sr-OscEmit "133;A;sr=$global:__srMark;take=$global:__srTake"

    if ($global:__srOriginalPrompt) {
        & $global:__srOriginalPrompt
    } else {
        "PS $((Get-Location).Path)> "
    }

    __sr-OscEmit '133;B'
    # What the person's own prompt ran must not change what the next command finds.
    $global:LASTEXITCODE = $last
}

# A command begins once its line is whole and accepted, whatever key the person has for that.
if (Test-Path -LiteralPath 'Function:\PSConsoleHostReadLine') {
    $global:__srReadLine = $function:PSConsoleHostReadLine
    function global:PSConsoleHostReadLine {
        $line = & $global:__srReadLine
        __sr-OscEmit "133;C;sr=$global:__srMark"
        $line
    }
}

# The app leaves a command in "next" and presses the key: it runs here as it is written. PowerShell has no line
# editor to listen to that key when a screen reader is in use, and it tells the app so.
$global:__srTake = 'no'
if ($global:__srDir -and (Get-Module -Name PSReadLine)) {
    try {
        Set-PSReadLineKeyHandler -Chord 'F12,s' -ScriptBlock {
            # It belongs to whoever moves it: the app may have taken it back.
            $taken = "$global:__srDir/taken"
            [IO.File]::Delete($taken)
            try { [IO.File]::Move("$global:__srDir/next", $taken) } catch { return }
            __sr-OscEmit "133;T;sr=$global:__srMark"
            # What was half written is found again with the up arrow.
            $half = $null
            $at = 0
            [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$half, [ref]$at)
            if ($half) { [Microsoft.PowerShell.PSConsoleReadLine]::AddToHistory($half) }
            [Microsoft.PowerShell.PSConsoleReadLine]::RevertLine()
            [Microsoft.PowerShell.PSConsoleReadLine]::Insert([IO.File]::ReadAllText($taken))
            [IO.File]::Delete($taken)
            [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
        }
        $global:__srTake = 'run'
    } catch {
        # This version of PSReadLine has no such keys.
    }
}
