type Preview={url:string;bytes:number;pins:number};
/** The sole retained display-byte cache; main process returns temporary transport values. */
class PagePreviewCache {
 private entries=new Map<string,Preview>();private bytes=0;
 retain(key:string,value:string){
  const old=this.acquire(key);if(old)return old.url;
  const prefix='data:image/png;base64,';if(!value.startsWith(prefix))throw Error('invalid-page-image');const base64=value.slice(prefix.length),length=Math.floor(base64.length*3/4)-(base64.endsWith('==')?2:base64.endsWith('=')?1:0);
  if(length<1||length>64*1048576)throw Error('image-budget');
  for(const [id,preview]of this.entries){if(this.bytes+length<=64*1048576)break;if(!preview.pins){URL.revokeObjectURL(preview.url);this.bytes-=preview.bytes;this.entries.delete(id);}}
  if(this.bytes+length>64*1048576)throw Error('image-budget');const binary=atob(base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);const blob=new Blob([bytes],{type:'image/png'}),preview={url:URL.createObjectURL(blob),bytes:blob.size,pins:1};this.entries.set(key,preview);this.bytes+=blob.size;return preview.url;
 }
 acquire(key:string){const preview=this.entries.get(key);if(!preview)return;preview.pins++;this.entries.delete(key);this.entries.set(key,preview);return {url:preview.url,release:()=>this.release(key)};}
 release(key:string){const preview=this.entries.get(key);if(preview)preview.pins=Math.max(0,preview.pins-1);}
}
export const pagePreviewCache=new PagePreviewCache();
