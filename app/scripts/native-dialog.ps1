param([int]$ApplicationProcessId, [ValidateSet('cancel','select')][string]$Action, [string]$Directory)
$ErrorActionPreference='Stop'
Add-Type @"
using System;using System.Text;using System.Runtime.InteropServices;
public static class NativeDialog {
 public delegate bool Callback(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]static extern bool EnumWindows(Callback c,IntPtr l);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll")]public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,string l);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 public static IntPtr Find(int pid,int buttonId) {
  IntPtr found=IntPtr.Zero;
  EnumWindows((h,l)=>{uint owner;GetWindowThreadProcessId(h,out owner);var c=new StringBuilder(256);
   GetClassName(h,c,256);if(owner==pid && c.ToString()=="#32770" && IsWindowVisible(h) && GetDlgItem(h,buttonId)!=IntPtr.Zero){found=h;return false;}return true;},IntPtr.Zero);
  return found;
 }
}
"@
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$id=if($Action -eq 'cancel'){2}else{1}
$deadline=[DateTime]::UtcNow.AddSeconds(15)
do {
 $handle=[NativeDialog]::Find($ApplicationProcessId,$id)
 if($handle -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 100}
}while($handle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline)
if($handle -eq [IntPtr]::Zero){throw 'Native application dialog not found'}
if($Action -eq 'select'){
 $files=ConvertFrom-Json -InputObject $env:ICHLESE_TEST_FILES_JSON
 if($files.Count){
  foreach($file in $files){if(-not [IO.File]::Exists($file)){throw 'Test file must already exist'}}
  $selectedText=($files | ForEach-Object { '"' + $_ + '"' }) -join ' '
  # File name is Edit 1148 inside ComboBox 1148 inside ComboBoxEx32 1148.
  $edit=$handle
  1..3 | ForEach-Object { $edit=[NativeDialog]::GetDlgItem($edit,1148) }
 }else{
  if(-not [IO.Directory]::Exists($Directory)){throw 'Test directory must already exist'}
  $selectedText=$Directory
  $edit=[NativeDialog]::GetDlgItem($handle,1152)
 }
 if($edit -eq [IntPtr]::Zero){throw 'Native input control missing'}
 [void][NativeDialog]::SendMessage($edit,0xC,[IntPtr]::Zero,$selectedText)
}
$button=[NativeDialog]::GetDlgItem($handle,$id)
if($button -eq [IntPtr]::Zero){throw 'Native button missing'}
if(-not [NativeDialog]::PostMessage($handle,0x111,[IntPtr]$id,$button)){throw 'Native click failed'}
if($Action -eq 'select'){Start-Sleep -Milliseconds 500;if([NativeDialog]::IsWindow($handle)){[void][NativeDialog]::PostMessage($handle,0x111,[IntPtr]1,$button)}}
@{action=$Action;dialogClass='#32770';controlId=$id;processId=$ApplicationProcessId}|ConvertTo-Json -Compress
