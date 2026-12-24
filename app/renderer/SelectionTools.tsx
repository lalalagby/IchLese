import {usePageActions} from './PageLinks.js';
import {CaretDownIcon as CaretDown} from '@phosphor-icons/react/dist/csr/CaretDown';
import {FileTextIcon as FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {ChatCircleDotsIcon as ChatCircleDots} from '@phosphor-icons/react/dist/csr/ChatCircleDots';
import {EraserIcon as Eraser} from '@phosphor-icons/react/dist/csr/Eraser';
import {TextUnderlineIcon as TextUnderline} from '@phosphor-icons/react/dist/csr/TextUnderline';
import {WaveSineIcon as WaveSine} from '@phosphor-icons/react/dist/csr/WaveSine';
import {HighlighterIcon as Highlighter} from '@phosphor-icons/react/dist/csr/Highlighter';
import {CopyIcon as Copy} from '@phosphor-icons/react/dist/csr/Copy';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {Content} from '../shared/content.js';
import type {NoteSummary,NoteRange,Marker,MarkerColor} from '../shared/notes.js';
import {resolveSelection,type Position} from '../shared/reader.js';

export function SelectionTools({container,content,paginated,turn,selecting,activeNote,color,onMarker,onColor,onCancel,onThought}:{onThought:(range:NoteRange,quote:string,noteId?:string)=>void;activeNote:NoteSummary|undefined;color:MarkerColor;onMarker:(range:NoteRange,marker:Marker|null,noteId?:string)=>void;onColor:(color:MarkerColor)=>void;onCancel:()=>void;container:React.RefObject<HTMLDivElement|null>;content:Content;paginated:boolean;turn:(delta:number)=>void;selecting:(active:boolean)=>void}) {
  const pageActions=usePageActions();
  const [selection,setSelection]=useState<ReturnType<typeof resolveSelection>|null>(null),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  const [colorMenu,setColorMenu]=useState(false);
  const picker=useRef<HTMLDivElement>(null);
  const ui=useRef({onCancel,colorMenu});ui.current={onCancel,colorMenu};
  useEffect(()=>{const close=(e:PointerEvent)=>{if(!picker.current?.contains(e.target as Node))setColorMenu(false);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[]);
  const turnRef=useRef(turn);turnRef.current=turn;
  const selectingRef=useRef(selecting);selectingRef.current=selecting;
  useEffect(()=>{
    const root=container.current;if(!root)return;
    let edge:ReturnType<typeof setInterval>|undefined,dragging=false,pointer={x:0,y:0};
    function position(node:Node|null,offset:number):Position {
      const element=node?.nodeType===Node.TEXT_NODE?node.parentElement:node as Element|null;
      const unit=element?.closest<HTMLElement>('[data-unit]');
      if(!unit||!root!.contains(unit)||node?.nodeType!==Node.TEXT_NODE||node!==unit.firstChild)throw Error('请选择连续文字，图片和表格不支持选区。');
      const prefix=node.textContent!.slice(0,offset);
      if(prefix.length&&/[\uD800-\uDBFF]/.test(prefix.at(-1)!))throw Error('请选择完整字符。');
      return {contentId:content.identity.content_id,unitId:unit.dataset.unit!,offset:Array.from(prefix).length};
    }
    function read() {
      const native=window.getSelection();
      selectingRef.current(dragging||!!native&&!native.isCollapsed&&root!.contains(native.anchorNode));
      if(!native||native.isCollapsed||!root!.contains(native.anchorNode)){setSelection(null);setError('');return null;}
      try {
        const result=resolveSelection(content,position(native.anchorNode,native.anchorOffset),position(native.focusNode,native.focusOffset));
        setSelection(result);setError('');setCopied(false);return result;
      }catch(e){setSelection(null);setError(({ 'cross-section-selection':'选区不能跨越章节，请在同一章内重选。','non-text-selection':'选区经过图片或表格，请重新选择连续文字。','empty-selection':'请选择非空文字。'} as Record<string,string>)[(e as Error).message]??(e as Error).message);return null;}
    }
    function stop(){dragging=false;clearInterval(edge);edge=undefined;read();}
    function move(event:PointerEvent){pointer={x:event.clientX,y:event.clientY};}
    function down(event:PointerEvent){
      if(event.button!==0)return;dragging=true;selectingRef.current(true);move(event);
      if(!paginated)return;
      edge=setInterval(()=>{
        const native=window.getSelection(),box=root!.getBoundingClientRect();
        if(!dragging||!native?.anchorNode||!root!.contains(native.anchorNode))return;
        const delta=pointer.x>box.right-24?1:pointer.x<box.left+24?-1:0;if(!delta)return;
        const old=root!.scrollLeft;turnRef.current(delta);if(root!.scrollLeft===old)return;
        const caret=(document as Document&{caretRangeFromPoint:(x:number,y:number)=>Range|null}).caretRangeFromPoint(Math.max(box.left+28,Math.min(box.right-28,pointer.x)),Math.max(box.top+30,Math.min(box.bottom-30,pointer.y)));
        if(!caret){turnRef.current(-delta);return;}
        try {
          resolveSelection(content,position(native.anchorNode,native.anchorOffset),position(caret.startContainer,caret.startOffset));
          native.extend(caret.startContainer,caret.startOffset);read();
        }catch{turnRef.current(-delta);clearInterval(edge);edge=undefined;}
      },450);
    }
    function copy(event:ClipboardEvent){
      const native=window.getSelection();if(!native||!root!.contains(native.anchorNode))return;
      event.preventDefault();const selected=read();if(selected){event.clipboardData?.setData('text/plain',selected.quote);setCopied(true);}
    }
    function cancel(event:KeyboardEvent){
      if((event.target as Element)?.closest('dialog[open]'))return;
      if(event.key==='Escape'){if(ui.current.colorMenu){setColorMenu(false);picker.current?.querySelector('button')?.focus();return;}window.getSelection()?.removeAllRanges();setSelection(null);setError('');ui.current.onCancel();root!.focus();}
      const native=window.getSelection();
      if(event.shiftKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)&&native?.anchorNode&&root!.contains(native.anchorNode)&&root!.contains(document.activeElement)){
        event.preventDefault();selectingRef.current(true);native.modify('extend',event.key==='ArrowLeft'||event.key==='ArrowUp'?'backward':'forward',event.key==='ArrowUp'||event.key==='ArrowDown'?'line':'character');read();
      }
    }
    document.addEventListener('selectionchange',read);document.addEventListener('copy',copy);document.addEventListener('keydown',cancel);
    root.addEventListener('pointerdown',down);document.addEventListener('pointermove',move);document.addEventListener('pointerup',stop);
    return()=>{stop();document.removeEventListener('selectionchange',read);document.removeEventListener('copy',copy);document.removeEventListener('keydown',cancel);root.removeEventListener('pointerdown',down);document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',stop);window.getSelection()?.removeAllRanges();};
  },[content,paginated,container]);
  const target=selection??(activeNote?{...activeNote.range,quote:activeNote.source.quote}:null);
  const toolbar=useRef<HTMLDivElement>(null),[top,setTop]=useState<number>(),[menuBelow,setMenuBelow]=useState(false);
  useLayoutEffect(()=>{
    const root=container.current;if(!root||!target)return;
    const update=()=>{
      const element=Array.from(root.querySelectorAll<HTMLElement>('[data-unit]')).find(n=>n.dataset.unit===target.start.unitId);
      if(!element?.firstChild||!toolbar.current)return;
      const range=new Range();range.setStart(element.firstChild,Array.from(element.textContent??'').slice(0,target.start.offset).join('').length);range.collapse(true);
      const box=range.getBoundingClientRect(),view=root.getBoundingClientRect(),parent=root.parentElement!.getBoundingClientRect(),height=toolbar.current.offsetHeight;
      const above=box.top-height-8;
      const y=Math.max(view.top,Math.min(view.bottom-height,above>=view.top?above:box.bottom+8));
      setTop(y-parent.top);setMenuBelow(y-view.top<55);
    };
    update();root.addEventListener('scroll',update);const observer=new ResizeObserver(update);observer.observe(root);
    return()=>{root.removeEventListener('scroll',update);observer.disconnect();};
  },[container,target?.start.unitId,target?.start.offset,!!target,!!activeNote,colorMenu]);
  const existing=selection?undefined:activeNote;
  if(!target&&!error)return null;
  const names={yellow:'黄色',green:'绿色',red:'红色',blue:'蓝色'};
  return <div ref={toolbar} data-menu-below={menuBelow} style={top===undefined?undefined:{top,bottom:'auto'}} className="selection-tools" role="toolbar" aria-label="原文选区">
    {error?<span role="alert">{error}</span>:<>
      <button onMouseDown={e=>e.preventDefault()} onClick={()=>{const native=window.getSelection();if(native&&!native.isCollapsed&&container.current?.contains(native.anchorNode)){document.execCommand('copy');}else{void navigator.clipboard.writeText(target!.quote).then(()=>setCopied(true),()=>setError('复制未完成，请使用 Ctrl+C 重试。'));}}}><Copy size={16}/>复制原文</button>
      <div className="marker-color-picker" ref={picker} onKeyDown={e=>{if(e.key==='Escape'&&colorMenu){e.stopPropagation();setColorMenu(false);picker.current?.querySelector('button')?.focus();}}}><button className="marker-color-trigger" aria-label={'选择标记颜色，当前'+names[color]} aria-expanded={colorMenu} aria-haspopup="menu" onMouseDown={e=>e.preventDefault()} onClick={()=>setColorMenu(!colorMenu)}><span className={'color-swatch '+color}/><CaretDown size={11}/></button>
      {colorMenu&&<div className="marker-color-menu" role="menu" aria-label="标记颜色">{(['yellow','green','red','blue'] as const).map(c=><button key={c} role="menuitemradio" aria-checked={color===c} aria-label={names[c]} className={'color-swatch '+c} onMouseDown={e=>e.preventDefault()} onClick={()=>{setColorMenu(false);onColor(c);picker.current?.querySelector('button')?.focus();}}/>)}</div>}</div>
      {([['highlight','马克笔',Highlighter],['wave','波浪线',WaveSine],['underline','直线',TextUnderline]] as const).map(([style,label,Icon])=><button key={style} aria-pressed={existing?.marker?.style===style} onMouseDown={e=>e.preventDefault()} onClick={()=>{setColorMenu(false);onMarker({start:target!.start,end:target!.end},{style,color},existing?.noteId);}}><Icon size={16}/>{label}</button>)}
      {existing?.marker&&<button onClick={()=>onMarker(existing.range,null,existing.noteId)}><Eraser size={16}/>移除标记</button>}
      <button onMouseDown={e=>e.preventDefault()} onClick={()=>{setColorMenu(false);onThought({start:target!.start,end:target!.end},target!.quote,existing?.noteId);}}><ChatCircleDots size={16}/>写想法</button><button disabled={!existing||!pageActions||pageActions.locked} onMouseDown={e=>e.preventDefault()} onClick={()=>{if(existing)pageActions?.create(existing.noteId);}}><FileText size={16}/>扩展为页面</button>
      {copied&&<span role="status">已复制</span>}
    </>}
    <button onClick={()=>{window.getSelection()?.removeAllRanges();setSelection(null);setError('');onCancel();container.current?.focus();}}>取消选区</button>
  </div>;
}
