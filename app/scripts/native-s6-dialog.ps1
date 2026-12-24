param([int]$ApplicationProcessId, [ValidateSet('cancel','select','save')][string]$Action, [string]$Directory)
$ErrorActionPreference='Stop'
if(-not $env:ICHLESE_TEST_ROOT){throw 'Dedicated test root required'}
$nativeTestRoot=[IO.Path]::GetFullPath($env:ICHLESE_TEST_ROOT).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
$nativeTargets=@(ConvertFrom-Json -InputObject $env:ICHLESE_TEST_FILES_JSON | Where-Object {$_})
if($Directory){$nativeTargets+=@($Directory)}
foreach($nativeTarget in $nativeTargets){if(-not [IO.Path]::GetFullPath($nativeTarget).StartsWith($nativeTestRoot,[StringComparison]::OrdinalIgnoreCase)){throw 'Native target is outside the dedicated test root'}}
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
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,Callback c,IntPtr l);
 [DllImport("user32.dll")]static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")]static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 public static IntPtr FileEdit(IntPtr root){
  IntPtr found=IntPtr.Zero;
  EnumChildWindows(root,(h,l)=>{var c=new StringBuilder(256);GetClassName(h,c,256);if(c.ToString()!="Edit"||!IsWindowVisible(h))return true;if(GetDlgCtrlID(h)==1001){found=h;return false;}var p=GetParent(h);for(int i=0;i<8&&p!=IntPtr.Zero&&p!=root;i++,p=GetParent(p)){if(GetDlgCtrlID(p)==1148){found=h;return false;}}return true;},IntPtr.Zero);return found;
 }
 public static string Controls(IntPtr root){var result=new StringBuilder();int count=0;EnumChildWindows(root,(h,l)=>{if(++count>100)return false;var c=new StringBuilder(128);GetClassName(h,c,128);result.Append(GetDlgCtrlID(h)).Append(':').Append(c).Append(':').Append(IsWindowVisible(h)).Append("/parent=").Append(GetDlgCtrlID(GetParent(h))).Append(';');return true;},IntPtr.Zero);return result.ToString();}
 public static IntPtr Find(int pid) {
  IntPtr found=IntPtr.Zero;
  EnumWindows((h,l)=>{uint owner;GetWindowThreadProcessId(h,out owner);var c=new StringBuilder(256);
   GetClassName(h,c,256);if(owner==pid && c.ToString()=="#32770" && IsWindowVisible(h)){found=h;return false;}return true;},IntPtr.Zero);
  return found;
 }
}
"@
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$deadline=[DateTime]::UtcNow.AddSeconds(15)
do {
 $handle=[NativeDialog]::Find($ApplicationProcessId)
 if($handle -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 100}
}while($handle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline)
if($handle -eq [IntPtr]::Zero){throw 'Native application dialog not found'}
if($Action -ne 'cancel'){
 $files=ConvertFrom-Json -InputObject $env:ICHLESE_TEST_FILES_JSON
 if($files.Count){
  foreach($file in $files){if($Action -ne 'save' -and -not [IO.File]::Exists($file)){throw 'Test file must already exist'}}
  $selectedText=($files | ForEach-Object { '"' + $_ + '"' }) -join ' '
  # File name is Edit 1148 inside ComboBox 1148 inside ComboBoxEx32 1148.
  $edit=$handle
  1..3 | ForEach-Object { $edit=[NativeDialog]::GetDlgItem($edit,1148) }
  $editDeadline=[DateTime]::UtcNow.AddSeconds(5)
  while($edit -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $editDeadline){$edit=[NativeDialog]::FileEdit($handle);if($edit -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 100}}
 }else{
  if(-not [IO.Directory]::Exists($Directory)){throw 'Test directory must already exist'}
  $selectedText=$Directory
  $edit=[NativeDialog]::GetDlgItem($handle,1152)
 }
 if($edit -eq [IntPtr]::Zero){throw ('Native input control missing: '+[NativeDialog]::Controls($handle))}
 [void][NativeDialog]::SendMessage($edit,0xC,[IntPtr]::Zero,$selectedText)
}
$id=if($Action -eq 'cancel'){2}else{1}
$button=[NativeDialog]::GetDlgItem($handle,$id)
if($button -eq [IntPtr]::Zero){throw 'Native button missing'}
if(-not [NativeDialog]::PostMessage($handle,0x111,[IntPtr]$id,$button)){throw 'Native click failed'}
if($Action -ne 'cancel'){Start-Sleep -Milliseconds 500;if([NativeDialog]::IsWindow($handle)){[void][NativeDialog]::PostMessage($handle,0x111,[IntPtr]1,$button)}}
@{action=$Action;dialogClass='#32770';controlId=$id;processId=$ApplicationProcessId}|ConvertTo-Json -Compress
