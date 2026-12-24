import type {Ready,Result} from '../shared/bridge.js';
import type {PageCursor,PageData} from '../shared/notes.js';
type Data<T>=PageData<T>&{workspace:Ready};
/** S5 scope-local 15-item prefix: two total starts per cycle, then explicit retry. */
export class PagePrefix<T>{
 data?:Data<T>;capacity=15;busy=false;waiting=false;error='';private generation=0;private dirty=0;private covered=0;private lastRevision=-1;private append=false;
 constructor(private read:(cursor:PageCursor|null)=>Promise<Result<Data<T>>>,private identity:(item:T)=>string,private accept:(ready:Ready)=>void,private publish:()=>void,private beforePublish:()=>void=()=>{},knownRevision=-1,private enabled=true){this.lastRevision=knownRevision;}
 enable(value:boolean){this.enabled=value;if(value&&!this.waiting&&!this.busy&&(!this.data||this.covered!==this.dirty))void this.run();}
 dispose(){this.generation++;}
 invalidate(revision:number){if(revision<=this.lastRevision)return;this.lastRevision=revision;this.dirty++;if(this.enabled&&!this.busy&&!this.waiting)void this.run();}
 more(){if(!this.enabled||this.busy||this.waiting||!this.data?.next)return;this.append=true;void this.run();}
 retry(){if(!this.busy){this.waiting=false;void this.run();}}
 start(){if(this.enabled&&!this.data&&!this.busy)void this.run();}
 private async run(){
  if(this.busy||!this.enabled)return;this.busy=true;this.error='';this.publish();const generation=this.generation,live=()=>generation===this.generation;let starts=0,rebuild=false;
  try{while(live()){
    const observed=this.dirty,old=this.data,wanted=this.capacity+(this.append?15:0);let accumulated:Data<T>|undefined,cursor:PageCursor|null=null;
    const ordinaryAppend=this.append&&old&&this.covered===observed&&starts===0&&!rebuild;
    if(ordinaryAppend){accumulated=old;cursor=old.next;}else if(++starts>2)throw Error('refresh-budget');
    if(ordinaryAppend&&!cursor){this.append=false;return;}
    try{do{
      const result=await this.read(cursor);if(!live())return;if(!result.ok)throw Error(result.code);const value=result.value,offset=cursor?.offset??0;
      if(!Number.isSafeInteger(value.total)||value.total<0||!Array.isArray(value.items)||value.items.length!==Math.min(15,Math.max(0,value.total-offset))||typeof value.version!=='string'||!value.version)throw Error('invalid-page');
      if(accumulated&&(accumulated.version!==value.version||accumulated.total!==value.total||accumulated.workspace.session!==value.workspace.session||accumulated.workspace.libraryId!==value.workspace.libraryId))throw Error('stale-page');
      if(cursor&&(cursor.version!==value.version||offset!==accumulated!.items.length))throw Error('stale-page');
      if(value.next&&(value.next.offset!==offset+value.items.length||value.next.version!==value.version||value.next.session!==value.workspace.session||cursor&&value.next.scope!==cursor.scope)||!value.next&&offset+value.items.length!==value.total)throw Error('invalid-page');
      accumulated={...value,items:[...accumulated?.items??[],...value.items]};if(new Set(accumulated.items.map(this.identity)).size!==accumulated.items.length)throw Error('invalid-page');cursor=value.next;
    }while(cursor&&accumulated.items.length<wanted);
    }catch(e){if(e instanceof Error&&e.message==='stale-page'&&starts<2){rebuild=true;continue;}throw e;}
    if(observed!==this.dirty){if(starts>=2)throw Error('refresh-budget');continue;}
    if(!accumulated)return;this.beforePublish();this.accept(accumulated.workspace);this.data=accumulated;if(this.append&&accumulated.items.length>Math.min(this.capacity,old?.total??this.capacity))this.capacity+=15;this.append=false;this.covered=observed;this.publish();return;
   }
  }catch{if(live()){this.waiting=true;this.error='读取未完成，请重试。';}}
  finally{if(live()){this.busy=false;this.publish();}}
 }
}
