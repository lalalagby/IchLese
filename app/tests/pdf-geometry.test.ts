import {test,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {pdfRasterScale,sourcePdfPoint} from '../shared/pdf-geometry.js';

test('pdfplumber source boxes restore original PDF points for four rotations and nonzero MediaBox origins',()=>{
  const cases=JSON.parse(execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`
import io,json
import pdfplumber
from reportlab.pdfgen import canvas
from pypdf import PdfReader,PdfWriter
from pypdf.generic import RectangleObject
out=[]
for origin in [(0,0),(50,100)]:
 for rotation in (0,90,180,270):
  buf=io.BytesIO();c=canvas.Canvas(buf,pagesize=(700,1000));c.setFont('Helvetica',12);c.drawString(200,300,'A');c.save()
  p=PdfReader(buf).pages[0];x,y=origin;p.mediabox=RectangleObject([x,y,x+600,y+800]);p.cropbox=RectangleObject([x+50,y+50,x+550,y+750]);p.rotate(rotation)
  w=PdfWriter();w.add_page(p);raw=io.BytesIO();w.write(raw);raw.seek(0)
  with pdfplumber.open(raw) as pdf:
   ch=pdf.pages[0].chars[0];out.append(dict(rotation=rotation,media=dict(x=x,y=y,width=600,height=800),bbox=[ch['x0'],ch['top'],ch['x1'],ch['bottom']]))
print(json.dumps(out))
`],{encoding:'utf8',windowsHide:true}));
  for(const c of cases){
    const [x0,t0,x1,t1]=c.bbox,points=[[x0,t0],[x1,t0],[x0,t1],[x1,t1]].map(([x,t])=>sourcePdfPoint(x,t,c.media,c.rotation));
    expect(Math.min(...points.map(p=>p[0]))).toBeCloseTo(200);
    expect(Math.max(...points.map(p=>p[0]))).toBeCloseTo(208.004);
    expect(Math.min(...points.map(p=>p[1]))).toBeCloseTo(297.516);
    expect(Math.max(...points.map(p=>p[1]))).toBeCloseTo(309.516);
  }
});

test('PDF raster density preserves normal DPI and bounds wide, tall and high DPI pages',()=>{
  expect(pdfRasterScale(612,792,2)).toBe(2);
  for(const [width,height,dpi] of [[12000,4,1],[4,12000,1],[6000,6000,3]]){
    const ratio=pdfRasterScale(width,height,dpi);
    const w=Math.max(1,Math.floor(width*ratio)),h=Math.max(1,Math.floor(height*ratio));
    expect(Math.max(w,h)).toBeLessThanOrEqual(8192);
    expect(w*h).toBeLessThanOrEqual(16*1024*1024);
  }
  expect(()=>pdfRasterScale(Infinity,10,1)).toThrow();
});

test('PDF backing canvas stays within axis and area limits across independent sizes and DPI',()=>{
  const sizes=[0.25,1,72,4095,4096,4097,8191,8192,8193,32768,1e8];
  for(const w of sizes)for(const h of sizes)for(const dpi of [0.5,1,1.25,2,4]){
    const scale=pdfRasterScale(w,h,dpi);
    const x=Math.max(1,Math.floor(w*scale)),y=Math.max(1,Math.floor(h*scale));
    expect(scale).toBeLessThanOrEqual(dpi);
    expect(Math.max(x,y)).toBeLessThanOrEqual(8192);
    expect(x*y).toBeLessThanOrEqual(16*1024*1024);
  }
});
