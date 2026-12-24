// Stored source boxes use pdfplumber's rotated, top-left MediaBox coordinates.
// Restore an original PDF point before applying PDF.js's CropBox viewport.
export function sourcePdfPoint(x:number,top:number,media:{x:number;y:number;width:number;height:number},rotation:number):[number,number] {
  switch(rotation) {
    case 0:return [x,media.height-top];
    case 90:return [top+2*media.x,x];
    case 180:return [2*media.x+media.width-x,top+2*media.y];
    case 270:return [media.width-top,2*media.y+media.height-x];
    default:throw Error('invalid-pdf-rotation');
  }
}

/** Keep page geometry in CSS pixels while bounding the backing canvas (64 MiB RGBA). */
export function pdfRasterScale(width:number,height:number,deviceScale:number) {
  if (![width,height,deviceScale].every(value=>Number.isFinite(value) && value>0))
    throw Error('invalid-pdf-viewport');
  return Math.min(deviceScale,8192/width,8192/height,4096/Math.sqrt(width)/Math.sqrt(height));
}
