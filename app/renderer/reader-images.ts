/** Keep image bytes only for visible elements. Ordinary and table images share each read. */
export function observeReaderImages(session:string,bookId:string,onError:(code:string)=>void) {
  type Entry={nodes:Set<HTMLImageElement>;src?:string;attempted:boolean};
  const visible=new Map<string,Entry>();
  let observer:IntersectionObserver|undefined,loading=false;

  async function load() {
    if(loading)return;
    loading=true;
    try {
      for(const [ref,entry] of visible){
        if(entry.attempted)continue;
        entry.attempted=true;
        try {
          const result=await window.ichlese.image(session,bookId,ref,false);
          if(visible.get(ref)!==entry)continue;
          if(!result.ok){onError(result.code);continue;}
          entry.src=result.value;
          for(const node of entry.nodes)node.src=result.value;
        }catch{
          if(visible.get(ref)===entry)onError('worker-failed');
        }
      }
    }finally{loading=false;}
  }

  function release(node:HTMLImageElement) {
    const ref=node.dataset.bookImage!,entry=visible.get(ref);
    if(!entry?.nodes.delete(node))return;
    if(!entry.nodes.size)visible.delete(ref);
    // Preserve intrinsic geometry so releasing pixels does not move later pages.
    if(node.naturalWidth&&node.naturalHeight){
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${node.naturalWidth}" height="${node.naturalHeight}"/>`;
      node.src='data:image/svg+xml,'+encodeURIComponent(svg);
    }else node.removeAttribute('src');
  }

  return (node:HTMLImageElement|null)=>{
    if(!node)return;
    observer??=new IntersectionObserver(entries=>{
      for(const item of entries){
        const image=item.target as HTMLImageElement;
        if(!item.isIntersecting||!image.isConnected){release(image);continue;}
        const ref=image.dataset.bookImage!;
        let entry=visible.get(ref);
        if(!entry){entry={nodes:new Set(),attempted:false};visible.set(ref,entry);}
        entry.nodes.add(image);
        if(entry.src&&image.getAttribute('src')!==entry.src)image.src=entry.src;
      }
      void load();
    },{root:node.closest('.reader-viewport')});
    observer.observe(node);
    return ()=>{observer!.unobserve(node);release(node);};
  };
}
