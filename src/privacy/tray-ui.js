// Static WinForms program. All untrusted data arrives as JSON on stdin, never as code.
export const trayUI = String.raw`
$ErrorActionPreference = 'Stop'
# Resolve the built-in WinForms and JSON cmdlets without searching module paths.
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object Windows.Forms.Form
$form.Text = 'EMS | Activity privacy'
$form.Font = New-Object Drawing.Font('Segoe UI',10)
$form.ClientSize = New-Object Drawing.Size(560,572)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.AutoScroll = $true
function New-Control($kind,$text,$x,$y,$width,$height) {
    $control = New-Object ("Windows.Forms." + $kind)
    $control.Text = $text
    $control.SetBounds($x,$y,$width,$height)
    $form.Controls.Add($control)
    return $control
}
$heading = New-Control Label 'Waiting for agent' 18 14 525 32
$heading.Font = New-Object Drawing.Font('Segoe UI',13,[Drawing.FontStyle]::Bold)
$device = New-Control Label '' 18 50 525 45
$device.UseMnemonic = $false
$review = New-Control TextBox '' 18 97 524 220
$review.Multiline = $true
$review.ReadOnly = $true
$review.ScrollBars = 'Vertical'
$startup = New-Control CheckBox 'Show policy review at startup' 18 324 525 34
$join = New-Control Button 'Join on this device' 18 367 176 40
$pause = New-Control Button 'Pause' 202 367 103 40
$resume = New-Control Button 'Resume' 313 367 106 40
$decline = New-Control Button 'Decline' 427 367 115 40
$remember = New-Control Button 'Join and remember on this device' 18 415 524 36
$help = New-Control Label 'Join lasts one session. Remember resumes this agreement after restart. Pause or decline clears it. Join in Activity privacy first.' 18 456 524 64
$close = New-Control Button 'Back to tray' 393 526 149 34
$tray = New-Object Windows.Forms.NotifyIcon
$tray.Icon = [Drawing.SystemIcons]::Application
$tray.Text = 'EMS | Starting'
$tray.Visible = $true
$menu = New-Object Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Review policy and participation')
$stop = $menu.Items.Add('Pause now')
$quit = $menu.Items.Add('Exit EMS Agent')
$tray.ContextMenuStrip = $menu
function Show-Review { $form.Show(); $form.WindowState = 'Normal'; [void]$form.Activate() }
function Send-Choice($verb) { [Console]::WriteLine($verb + ' ' + $script:hash) }
$tray.add_MouseClick({param($sender,$e) if($e.Button -eq 'Left'){Show-Review}})
$open.add_Click({Show-Review})
$close.add_Click({$form.Hide()})
$form.add_FormClosing({param($sender,$e)
    if($e.CloseReason -eq 'UserClosing'){ $e.Cancel=$true; $form.Hide() }
})
$join.add_Click({ Send-Choice 'join' })
$remember.add_Click({ Send-Choice 'remember' })
$pause.add_Click({ Send-Choice 'pause' })
$quit.add_Click({ Send-Choice 'exit' })
$stop.add_Click({ Send-Choice 'pause' })
$resume.add_Click({ Send-Choice 'resume' })
$decline.add_Click({ Send-Choice 'decline' })
$startup.add_Click({ if($startup.Checked){ Send-Choice 'prompt' }else{ Send-Choice 'manual' } })
function Set-Snapshot($s) {
    $changed = $script:hash -ne $s.hash
    $script:hash = $s.hash
    $heading.Text = 'EMS  |  ' + $s.mode
    $tray.Text = $heading.Text
    $tray.Icon = if($s.active){[Drawing.SystemIcons]::Information}elseif($s.state -eq 'paused'){[Drawing.SystemIcons]::Warning}else{[Drawing.SystemIcons]::Application}
    $device.Text = $s.device
    if($review.Text -ne $s.review){ $review.Text = $s.review; $review.SelectionStart = 0 }
    $startup.Checked = $s.prompt
    $join.Enabled = $s.canJoin
    $remember.Enabled = $s.canRemember -and !$s.remembered
    $remember.Text = if($s.remembered){'Remembered for this policy'}else{'Join and remember on this device'}
    $pause.Enabled = $s.canPause
    $stop.Enabled = $s.canPause
    $resume.Enabled = $s.canResume
    if($changed -and ($s.hash -ne "none" -or $script:received)){
        $tray.ShowBalloonTip(5000,'EMS activity policy','Policy updated or removed. Review your participation in EMS.','Info')
        if($s.prompt -and $s.hash -ne 'none'){Show-Review}
    }
    if(!$script:received -and $null -ne $s.canRemember){ [Console]::WriteLine('ready') }
    $script:received = $true
}
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.Encoding]::UTF8)
$pending = $reader.ReadLineAsync()
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 200
$timer.add_Tick({
    try {
        while($script:pending.IsCompleted){
            $line = $script:pending.GetAwaiter().GetResult()
            if($null -eq $line){$timer.Stop(); [Windows.Forms.Application]::ExitThread(); return}
            Set-Snapshot (ConvertFrom-Json -InputObject $line)
            $script:pending = $reader.ReadLineAsync()
        }
    } catch { $timer.Stop(); [Windows.Forms.Application]::ExitThread() }
})
try { $timer.Start(); [Windows.Forms.Application]::Run() }
finally { $timer.Dispose(); $tray.Dispose(); $form.Dispose(); $reader.Dispose() }
`;
