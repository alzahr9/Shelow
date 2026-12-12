# Watches the Windows "Live captions" window and prints each caption line as JSON.
# UI Automation is the only offline, permission-free way to read what the OS
# dictation model already recognised, so this runs as a tiny long-lived helper.
param([int]$IntervalMs = 150)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$last = ''

function Emit([string]$event, [string]$text) {
  $obj = @{ event = $event; text = $text } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($obj)
  [Console]::Out.Flush()
}

Emit 'ready' ''

while ($true) {
  $proc = Get-Process -Name LiveCaptions -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $proc) {
    if ($last -ne '') { $last = '' }
    Emit 'missing' ''
    Start-Sleep -Milliseconds 400
    continue
  }

  try {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $cond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
    $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)

    if ($win -ne $null) {
      $tbCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, 'TextBlock')
      $blocks = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tbCond)

      # The caption surface keeps one text block per visible line; the last
      # non-empty one is the line being spoken right now.
      $text = ''
      foreach ($block in $blocks) {
        $name = $block.Current.Name
        if (-not [string]::IsNullOrWhiteSpace($name)) { $text = $name }
      }

      if ($text -ne '' -and $text -ne $last) {
        $last = $text
        Emit 'text' $text
      }
    }
  } catch {
    # A throw usually means the window is closing; just try again next tick.
  }

  Start-Sleep -Milliseconds $IntervalMs
}
