import React,{useRef} from 'react';
import {CaretLeftIcon as CaretLeft} from '@phosphor-icons/react/dist/csr/CaretLeft';
import {CaretRightIcon as CaretRight} from '@phosphor-icons/react/dist/csr/CaretRight';
export function PanelDivider({side,width,min,max,collapsed,onResize,onToggle}:{side:'outline'|'knowledge';width:number;min:number;max:number;collapsed:boolean;onResize:(width:number)=>void;onToggle:()=>void}) {
  const drag=useRef<{x:number;width:number}|null>(null);
  const resize=(value:number)=>onResize(Math.max(min,Math.min(max,Math.round(value))));
  const label=(collapsed?'展开':'隐藏')+(side==='outline'?'书籍目录':'知识台');
  return <div className="panel-divider">
    {!collapsed&&<div className="divider-resize" role="separator" aria-label={side==='outline'?'调整目录宽度':'调整知识台宽度'} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0}
    onPointerDown={e=>{if(collapsed)return;drag.current={x:e.clientX,width};e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{if(drag.current)resize(drag.current.width+(e.clientX-drag.current.x)*(side==='outline'?1:-1));}}
    onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
    onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();resize(width+(e.key==='ArrowRight'?10:-10)*(side==='outline'?1:-1));}}}/>}
    <button className="divider-toggle" aria-label={label} title={label} aria-expanded={!collapsed} onClick={onToggle}>{(side==='outline')!==collapsed?<CaretLeft size={15}/>:<CaretRight size={15}/>}</button>
  </div>;
}
