import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const resultsPath = path.join(dir, 'results.json');
if (!fs.existsSync(resultsPath)) throw new Error('results.json is missing; run run-cases.ps1 first');
const results = JSON.parse(fs.readFileSync(resultsPath, 'utf8').replace(/^\uFEFF/, ''));

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const payload = Buffer.concat([name, data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0); payload.copy(out, 4); out.writeUInt32BE(crc32(payload), data.length + 8);
  return out;
}
function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1); raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4; raw[row + 1 + x * 4] = rgba[i]; raw[row + 2 + x * 4] = rgba[i + 1]; raw[row + 3 + x * 4] = rgba[i + 2]; raw[row + 4 + x * 4] = rgba[i + 3];
    }
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function line(pixels, width, height, a, b, color, thickness) {
  const x0 = a.x * (width - 1), y0 = a.y * (height - 1), x1 = b.x * (width - 1), y1 = b.y * (height - 1);
  const dx = x1 - x0, dy = y1 - y0, length = Math.max(1, Math.hypot(dx, dy));
  const radius = Math.max(1, thickness / 2); const minX = Math.max(0, Math.floor(Math.min(x0,x1)-radius)), maxX = Math.min(width-1, Math.ceil(Math.max(x0,x1)+radius));
  const minY = Math.max(0, Math.floor(Math.min(y0,y1)-radius)), maxY = Math.min(height-1, Math.ceil(Math.max(y0,y1)+radius));
  for (let y=minY; y<=maxY; y++) for (let x=minX; x<=maxX; x++) {
    const t = Math.max(0, Math.min(1, ((x-x0)*dx + (y-y0)*dy)/(length*length)));
    const d = Math.hypot(x-(x0+t*dx), y-(y0+t*dy)); if (d > radius) continue;
    const i=(y*width+x)*4, alpha=Math.max(0.2,Math.min(1,radius-d+0.5));
    pixels[i]=Math.round(pixels[i]*(1-alpha)+color[0]*alpha); pixels[i+1]=Math.round(pixels[i+1]*(1-alpha)+color[1]*alpha); pixels[i+2]=Math.round(pixels[i+2]*(1-alpha)+color[2]*alpha); pixels[i+3]=255;
  }
}
function decodeSource(base64) {
  const bytes=Buffer.from(base64,'base64'); let offset=8, width=0, height=0, colorType=0, bitDepth=0; const parts=[];
  while(offset<bytes.length){const n=bytes.readUInt32BE(offset);const type=bytes.toString('ascii',offset+4,offset+8);const data=bytes.subarray(offset+8,offset+8+n);offset+=12+n;if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);bitDepth=data[8];colorType=data[9];}else if(type==='IDAT')parts.push(data);else if(type==='IEND')break;}
  if(bitDepth!==8||![2,6].includes(colorType))throw new Error(`Unsupported source PNG format ${bitDepth}/${colorType}`);
  const channels=colorType===6?4:3,bpp=channels,stride=width*channels,raw=zlib.inflateSync(Buffer.concat(parts)),decoded=Buffer.alloc(stride*height);let p=0;
  for(let y=0;y<height;y++){const filter=raw[p++],row=y*stride;for(let x=0;x<stride;x++){const value=raw[p++],a=x>=bpp?decoded[row+x-bpp]:0,b=y?decoded[row-stride+x]:0,c=y&&x>=bpp?decoded[row-stride+x-bpp]:0;let v=value;if(filter===1)v+=a;else if(filter===2)v+=b;else if(filter===3)v+=Math.floor((a+b)/2);else if(filter===4){const q=a+b-c,pa=Math.abs(q-a),pb=Math.abs(q-b),pc=Math.abs(q-c);v+=pa<=pb&&pa<=pc?a:pb<=pc?b:c;}else if(filter!==0)throw new Error(`Unknown PNG filter ${filter}`);decoded[row+x]=v&255;}}
  const rgba=new Uint8Array(width*height*4);for(let i=0,j=0;i<width*height;i++){rgba[i*4]=decoded[j++];rgba[i*4+1]=decoded[j++];rgba[i*4+2]=decoded[j++];rgba[i*4+3]=channels===4?decoded[j++]:255;}return {width,height,rgba};
}
function render(plan, base64, out) {
  const width=960,height=600,pixels=new Uint8Array(width*height*4);
  for(let i=0;i<pixels.length;i+=4){pixels[i]=255;pixels[i+1]=253;pixels[i+2]=246;pixels[i+3]=255;}
  if(base64){const source=decodeSource(base64);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const sx=Math.min(source.width-1,Math.floor(x/width*source.width)),sy=Math.min(source.height-1,Math.floor(y/height*source.height)),si=(sy*source.width+sx)*4,di=(y*width+x)*4;if(source.rgba[si+3]){pixels[di]=source.rgba[si];pixels[di+1]=source.rgba[si+1];pixels[di+2]=source.rgba[si+2];pixels[di+3]=255;}}}
  for(const stroke of plan.strokes){const color=stroke.style==='graphite-soft'?[84,88,93]:[104,127,145];for(let i=1;i<stroke.points.length;i++)line(pixels,width,height,stroke.points[i-1],stroke.points[i],color,Math.max(2,stroke.width*width));}
  fs.writeFileSync(out,png(width,height,pixels));
}
for(const item of results){
  if(item.status!=='live_plan_received') continue;
  const out=path.join(dir,`${item.case_id}-${item.phase.toLowerCase()}.png`);
  const request=JSON.parse(item.request);
  render(item.plan,request.canvas_image_base64,out);
  item.preview=path.basename(out);
}
fs.writeFileSync(resultsPath,JSON.stringify(results,null,2)+'\n');
console.log(`Rendered ${results.filter(r=>r.preview).length} AI plan previews`);
