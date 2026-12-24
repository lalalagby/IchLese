import {seedLibrary} from './seed-library.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {_electron as electron} from 'playwright';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {LibraryStore} from '../dist-main/main/library/store.js';

export function createNativeLibrary() {
  const root = fs.mkdtempSync('/tmp/s5-native-');
  const library = path.join(root, 'library'), profile = path.join(root, 'profile'), os = path.join(root, 'os');
  for (const directory of [library, profile, os]) {
    fs.mkdirSync(directory, {recursive:true});
  }
  const {db, libraryId} = seedLibrary(library);
  db.close();
  const store = LibraryStore.open(library), pageId = randomUUID();
  try {store.createPage(0, pageId, {kind:'free'});} finally {store.close();}
  fs.writeFileSync(path.join(profile,'active-library.json'), JSON.stringify({libraryId, directory:library}));
  fs.writeFileSync(path.join(os,'powershell.exe'),'#!/bin/sh\nprintf "ok\\n"\n',{mode:0o700});
  const source=path.join(root,'source.png');execFileSync('/workspace/il_env/bin/python',['-c',`from PIL import Image;Image.new('RGBA',(20,10),'red').save(${JSON.stringify(source)})`]);
  return {root, library, profile, os, source, pageId, libraryId};
}

const status=pid=>Object.fromEntries(fs.readFileSync('/proc/'+pid+'/status','utf8').split('\n').filter(s=>/^(NSpid|CapEff|NoNewPrivs|Seccomp|Seccomp_filters):/.test(s)).map(s=>s.split(/:\s+/)));

export async function recordNativeRuntime(app, report, library) {
 let diagnostics='';app.process().stderr.on('data',chunk=>{if(diagnostics.length<65536)diagnostics+=chunk;});report.diagnostics=()=>diagnostics;
 report.runtime=await app.evaluate(({app},library)=>{const require=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');const checks={versions:process.versions};try{checks.os=require('node:child_process').execFileSync('powershell.exe',[],{encoding:'utf8'});}catch(e){checks.osError=e.stack;}try{const Database=require('better-sqlite3'),db=new Database(library+'/library.sqlite');checks.database=db.pragma('user_version');db.close();}catch(e){checks.databaseError=e.stack;}return checks;},library);
}

export async function checkNativeRenderer(app, report) {
 report.preferences=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return {preferences:w.webContents.getLastWebPreferences(),pid:w.webContents.getOSProcessId(),versions:process.versions};});
 assert.equal(report.preferences.preferences.sandbox,true);assert.equal(report.preferences.preferences.nodeIntegration,false);assert.equal(report.preferences.preferences.contextIsolation,true);
 report.rendererCommand=fs.readFileSync('/proc/'+report.preferences.pid+'/cmdline','utf8');report.renderer=status(report.preferences.pid);report.container=status('self');assert.ok(report.renderer.NSpid.split(/\s+/).length>report.container.NSpid.split(/\s+/).length);assert.equal(report.renderer.CapEff,'0000000000000000');assert.equal(report.renderer.NoNewPrivs,'1');assert.equal(report.renderer.Seccomp,'2');assert.ok(Number(report.renderer.Seccomp_filters)>Number(report.container.Seccomp_filters));
 const command=fs.readFileSync('/proc/'+report.preferences.pid+'/cmdline','utf8');assert.ok(!/--(?:no-sandbox|disable-namespace-sandbox|disable-seccomp-filter-sandbox|disable-setuid-sandbox)(?=[=\s\0]|$)/.test(command));report.rendererCommand=command;
}

export function launchNativeApp(root, profile, os, entry) {
  assert.equal(execFileSync('unshare', ['--user','--map-root-user','true']).length, 0);
  return electron.launch({
    executablePath:'/workspace/app/node_modules/electron/dist/electron',
    chromiumSandbox:true, args:[entry,'--user-data-dir='+profile], timeout:45000,
    env:{...process.env,PATH:os+':'+process.env.PATH,HOME:root,XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,
      LANG:'C.UTF-8',LC_ALL:'C.UTF-8',GSETTINGS_BACKEND:'memory'},
  });
}

export const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export function nativePageEditor(page) {
 const active=()=>page.locator('.page-editors>div:not([hidden])');
 const title=()=>active().getByRole('textbox',{name:'页面标题',exact:true});
 const saved=()=>active().locator('.save-indicator').filter({hasText:'已保存'}).waitFor();
 const read=async()=>page.evaluate(async()=>{const ready=await window.ichlese.getState();if(!ready.ok)throw Error(ready.code);return window.ichlese.getPage(ready.value.session,ready.value.snapshot.activeTab.objectId);});
 const addText=async name=>{await active().locator('.block-toolbar .text-add-menu>summary').click();await active().getByRole('button',{name,exact:true}).click();};
  return {active, title, saved, read, addText};
}

export async function chooseNativeImage(app, source) {let id;for(let i=0;i<100;i++){try{id=execFileSync('xdotool',['search','--onlyvisible','--pid',String(app.process().pid)],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim().split('\n').find(id=>execFileSync('xdotool',['getwindowname',id],{encoding:'utf8'}).trim()!=='IchLese');if(id)break;}catch{}await sleep(50);}assert.ok(id);execFileSync('xdotool',['windowfocus','--sync',id]);execFileSync('xdotool',['key','ctrl+l']);await sleep(100);execFileSync('xdotool',['type','--clearmodifiers','--delay','1',source]);const geometry=execFileSync('xdotool',['getwindowgeometry','--shell',id],{encoding:'utf8'});execFileSync('xdotool',['mousemove','--window',id,String(Number(/WIDTH=(\d+)/.exec(geometry)[1])-50),String(Number(/HEIGHT=(\d+)/.exec(geometry)[1])-24),'click','1']);}
