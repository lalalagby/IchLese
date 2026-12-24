import React from 'react';
import {oversizedBookImageMessage} from '../shared/content.js';
import type {TableCell} from '../shared/content.js';

export function TableCellContent({cell,images,observeImage}:{cell:TableCell;images?:Record<string,string|null>;observeImage?:React.RefCallback<HTMLImageElement>}) {
  if(typeof cell==='string')return <>{cell}</>;
  return <>{cell.map((part,index)=>typeof part==='string'?part:images?.[part.ref]===null?<span key={index}>{oversizedBookImageMessage}</span>:<img key={index} src={images?.[part.ref]??undefined} data-book-image={observeImage?part.ref:undefined} ref={observeImage} alt="表格插图"/>)}</>;
}
