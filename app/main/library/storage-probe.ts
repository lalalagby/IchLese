import {promisify} from 'node:util';
import {execFile,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

// Reuse only the loaded Storage module. Each request supplies its own path and
// backup flag as data and runs the entire read-only check against live devices.
const inspect = `
  $ErrorActionPreference='Stop'
  function Inspect-Directory {
    $d=Get-Item -LiteralPath $directory; $v=[IO.DriveInfo]::new($d.PSDrive.Root);
    if($v.DriveType -notin @('Fixed','Removable')){ 'non-local'; return };
    if($backup -ne '1'){
      if($v.DriveType -ne 'Fixed'){ 'non-local'; return }
      $disk=Get-Partition -DriveLetter $v.Name[0] | Get-Disk
      if($disk.BusType -in @('USB','SD','MMC','iSCSI')){ 'non-local'; return }
    }
    if($backup -eq '1' -and $v.DriveType -eq 'Fixed'){
      $disk=Get-Partition -DriveLetter $v.Name[0] | Get-Disk
      if($disk.BusType -eq 'iSCSI'){ 'non-local'; return }
    }
    for($p=$d;$null -ne $p;$p=$p.Parent){
      if(([int]$p.Attributes -band 0x004C1000) -ne 0){ 'synced'; return }
    }
    'ok'
  }`;
const command = inspect + `
  while ($null -ne ($line=[Console]::ReadLine())) {
    $backup=$line.Substring(0,1)
    $directory=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring(1)))
    [Console]::WriteLine((Inspect-Directory))
  }`;

let idle: ReturnType<typeof startProbe> | undefined;

function startProbe() {
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true});
  const lines=createInterface({input:child.stdout});
  child.stderr.resume();
  let expiry:NodeJS.Timeout|undefined;
  let pending:{resolve:(value:{stdout:string})=>void;reject:(error:Error)=>void}|undefined;
  function stop(error=new Error('Storage inspection stopped')) {
    if(idle===probe)idle=undefined;
    clearTimeout(expiry);
    pending?.reject(error);
    pending=undefined;
    if(child.exitCode===null&&!child.killed)child.kill();
  }
  const probe=(directory:string,backup:boolean)=>new Promise<{stdout:string}>((resolve,reject)=>{
    clearTimeout(expiry);
    pending={resolve,reject};
    expiry=setTimeout(()=>stop(Object.assign(Error('Storage inspection timed out'),{killed:true,signal:'SIGTERM'})),15000);
    child.stdin.write((backup?'1':'0')+Buffer.from(directory).toString('base64')+'\n');
  });
  child.on('error',stop);
  child.stdin.on('error',stop);
  lines.on('error',stop);
  child.once('close',()=>stop());
  lines.on('line',stdout=>{
    if(!pending){stop();return;}
    clearTimeout(expiry);
    pending.resolve({stdout});
    pending=undefined;
    if(idle){stop();return;}
    idle=probe;
    expiry=setTimeout(()=>stop(),3000);
  });
  return probe;
}

export function queryWindowsStorage(directory:string,backup:boolean){
  if(process.platform!=='win32'){
    const script=inspect+'\n$directory=$env:ICHLESE_SELECTED; $backup=$env:ICHLESE_BACKUP; Inspect-Directory';
    return promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
      windowsHide:true, env:{...process.env,ICHLESE_SELECTED:directory,ICHLESE_BACKUP:backup?'1':'0'}, timeout:15000,
    });
  }
  // Concurrent callers never share a pipe or wait behind another request.
  const probe=idle??startProbe();
  idle=undefined;
  return probe(directory,backup);
}
