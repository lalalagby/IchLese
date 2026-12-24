import {test,expect,vi} from 'vitest';
import {mkdtempSync} from 'node:fs';
import path from 'node:path';

const probe=vi.hoisted(()=>({starts:0,inputs:[] as string[],attempts:0,answers:[] as string[]}));
vi.mock('node:child_process',async original=>{
 const actual=await original<typeof import('node:child_process')>();
 const {PassThrough}=await import('node:stream');
 const {EventEmitter}=await import('node:events');
 const query=async()=>{
  probe.attempts++;
  const verdict=probe.answers.shift();
  if(verdict==='timeout')throw Object.assign(Error('timed out'),{killed:true,signal:'SIGTERM'});
  if(verdict==='error')throw Object.assign(Error('denied'),{code:'EACCES'});
  return {stdout:verdict};
 };
 const spawn=()=>{
  probe.starts++;
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill:vi.fn(),exitCode:null});
  child.stdin.on('data',data=>{
   probe.inputs.push(data.toString().trim());
   void query().then(({stdout})=>child.stdout.write(stdout+'\n'),error=>child.emit('error',error));
  });
  return child;
 };
 return {...actual,spawn,execFile:Object.assign(vi.fn(),{[Symbol.for('nodejs.util.promisify.custom')]:query})};
});
import {inspectStorageDirectory} from '../main/library/files.js';
test.each([
 [['timeout','ok'],'ok',2], [['timeout','synced'],'synced',2],
 [['timeout','non-local'],'non-local',2], [['timeout','timeout'],'timed out',2],
 [['non-local'],'non-local',1], [['synced'],'synced',1], [['error'],'denied',1],
] as const)('storage inspection rechecks transient exits and preserves the fresh verdict %j',async(answers,outcome,attempts)=>{
 const root=mkdtempSync(path.resolve('artifacts/storage-inspection-'));
 probe.attempts=0;probe.answers=[...answers];
 const result=inspectStorageDirectory(root,false,[]);
 if(outcome==='ok')expect(await result).toBe(root);
 else await expect(result).rejects.toThrow(outcome);
 expect(probe.attempts).toBe(attempts);
});

test.runIf(process.platform==='win32')('sequential inspections reuse a process but never reuse the path, purpose or verdict',async()=>{
 const a=mkdtempSync(path.resolve('artifacts/库 A-')),b=mkdtempSync(path.resolve("artifacts/库 'B-"));
 probe.inputs=[];probe.answers=['ok','non-local','synced'];
 expect(await inspectStorageDirectory(a,false,[])).toBe(a);
 const starts=probe.starts;
 await expect(inspectStorageDirectory(b,true,[])).rejects.toThrow('non-local');
 await expect(inspectStorageDirectory(a,false,[])).rejects.toThrow('synced');
 expect(probe.starts).toBe(starts);
 expect(probe.inputs.map(line=>[line[0],Buffer.from(line.slice(1),'base64').toString()])).toEqual([['0',a],['1',b],['0',a]]);
});

test.runIf(process.platform==='win32')('simultaneous inspections keep independent responses',async()=>{
 const root=mkdtempSync(path.resolve('artifacts/parallel-'));
 probe.answers=['synced','ok'];
 const [a,b]=await Promise.allSettled([inspectStorageDirectory(root,false,[]),inspectStorageDirectory(root,true,[])]);
 expect(a).toMatchObject({status:'rejected',reason:{message:'synced'}});
 expect(b).toEqual({status:'fulfilled',value:root});
});
