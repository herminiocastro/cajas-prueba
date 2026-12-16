// Geometry is measured from the photographed MOT, never from employee names or a saved rota.
import {slots,cleanName,clock} from './engine.js';
export const READER_VERSION=13;
// The reader geometry (row bands, hour anchors, name patches) is tuned and
// validated around 1206px wide. A phone photo downscaled only to 1800px
// reads differently from the same photo at 1206px, so the app normalises
// every upload to this width before reading.
export const READER_TARGET_WIDTH=1206;
const finite=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;
const clamp=(value,min,max)=>Math.min(max,Math.max(min,finite(value,min)));
const positiveInt=(value,fallback=1)=>Math.max(1,Math.round(finite(value,fallback))||1);
// Every crop that reaches a canvas or a typed array goes through here.
// OCR hint boxes and detected circles come from the photo, so on a gallery
// photo with different margins a hint can start to the right of its circle;
// subtracting those coordinates used to produce a negative patch width and
// crash the whole reading ("length cannot be negative" on iOS).
export function safeCropRect(img,x,y,width,height){
  const imageWidth=positiveInt(img?.width),imageHeight=positiveInt(img?.height);
  const left=clamp(Math.round(finite(x)),0,imageWidth-1),top=clamp(Math.round(finite(y)),0,imageHeight-1);
  return {x:left,y:top,width:clamp(Math.round(finite(width,1)),1,imageWidth-left),height:clamp(Math.round(finite(height,1)),1,imageHeight-top)};
}
export function readerCanvasSize(width,height){
  width=finite(width);height=finite(height);
  if(width<=0||height<=0)return {landscape:false,width:1,height:1};
  const landscape=width>height*1.15;
  const orientedWidth=landscape?height:width,orientedHeight=landscape?width:height;
  // Cap the long side too: an extreme panorama/portrait must not allocate
  // an unbounded canvas before the reader can reject it gracefully.
  const ratio=Math.min(1,READER_TARGET_WIDTH/orientedWidth,2600/orientedHeight);
  return {landscape,width:positiveInt(orientedWidth*ratio),height:positiveInt(orientedHeight*ratio)};
}
const median=a=>{if(!a.length)return 0;const b=[...a].sort((x,y)=>x-y);return b[Math.floor(b.length/2)];};
function integral(values,w,h){const out=new Uint32Array((w+1)*(h+1));for(let y=0;y<h;y++){let sum=0;for(let x=0;x<w;x++){sum+=values[y*w+x];out[(y+1)*(w+1)+x+1]=out[y*(w+1)+x+1]+sum;}}return out;}
function area(sum,w,h,x,y,rx,ry){const l=Math.max(0,x-rx),r=Math.min(w,x+rx+1),t=Math.max(0,y-ry),b=Math.min(h,y+ry+1),s=w+1;return {sum:sum[b*s+r]-sum[t*s+r]-sum[b*s+l]+sum[t*s+l],n:(r-l)*(b-t)};}
function close(mask,w,h,rx=5,ry=1){let sums=integral(mask,w,h),dilated=new Uint8Array(mask.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++)dilated[y*w+x]=area(sums,w,h,x,y,rx,ry).sum>0?1:0;sums=integral(dilated,w,h);const out=new Uint8Array(mask.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const a=area(sums,w,h,x,y,rx,ry);out[y*w+x]=a.sum===a.n?1:0;}return out;}
function components(mask,w,h){const labels=new Int32Array(mask.length),queue=new Int32Array(mask.length),items=[];let id=0;for(let i=0;i<mask.length;i++){if(!mask[i]||labels[i])continue;id++;let head=0,tail=1;queue[0]=i;labels[i]=id;let left=w,right=0,top=h,bottom=0,count=0;while(head<tail){const p=queue[head++],x=p%w,y=(p-x)/w;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);count++;for(const n of [x>0?p-1:-1,x+1<w?p+1:-1,y>0?p-w:-1,y+1<h?p+w:-1])if(n>=0&&mask[n]&&!labels[n]){labels[n]=id;queue[tail++]=n;}}items.push({id,left,right,top,bottom,count});}return {labels,items};}
function palette(r,g,b){return (g>r+3&&g>b+2)||(g-b>22&&r-b>25)||(r-g>18&&Math.abs(g-b)<18);}
function pixel(img,x,y,hw=3,hh=2){const values=[[],[],[]];x=Math.round(x);y=Math.round(y);for(let yy=y-hh;yy<=y+hh;yy++)for(let xx=x-hw;xx<=x+hw;xx++){if(xx<0||xx>=img.width||yy<0||yy>=img.height)continue;const p=(yy*img.width+xx)*4;for(let k=0;k<3;k++)values[k].push(img.data[p+k]);}return values.map(median);}
function background(img,x,y){const a=pixel(img,x,y-12),b=pixel(img,x,y+12);return a.map((v,k)=>Math.max(v,b[k]));}
function mean(a){return (a[0]+a[1]+a[2])/3;}
function isInk(p,bg){return mean(p)<mean(bg)*.85||(Math.max(...p)-Math.min(...p)>22&&mean(p)<mean(bg)*.97);}
export function detectLayout(img){
  const w=positiveInt(img?.width),h=positiveInt(img?.height),data=img?.data;
  if(!data||data.length<w*h*4)throw new Error('No se ha podido leer la imagen. Prueba otra foto de la hoja completa.');
  const mask=new Uint8Array(w*h),gray=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,p=i*4,r=data[p],g=data[p+1],b=data[p+2];gray[i]=(r+g+b)/3;if(x>w*.18&&x<w*.97&&y>h*.05&&palette(r,g,b)&&gray[i]<245)mask[i]=1;}
  img.gray=gray;
  // The clock scale is a thin coloured line; employee cells are much taller.
  // Keeping only short vertical runs stops tall cells (and a dark green
  // uniform behind the sheet) from bridging several scales into one blob,
  // which hid whole sections on wrinkled photos.
  const thin=new Uint8Array(mask.length),maxRun=Math.max(5,Math.round(w*.0075));
  for(let x=0;x<w;x++){let y=0;while(y<h){if(!mask[y*w+x]){y++;continue;}let y2=y;while(y2<h&&mask[y2*w+x])y2++;if(y2-y<=maxRun)for(let k=y;k<y2;k++)thin[k*w+x]=1;y=y2;}}
  const connected=components(close(thin,w,h),w,h),headers=[];
  for(const c of connected.items){if(c.right-c.left<w*.5||c.bottom-c.top>h*.065)continue;let yellow=0,pink=0;const path=new Float64Array(w);path.fill(NaN);for(let x=c.left;x<=c.right;x++){const ys=[];for(let y=c.top;y<=c.bottom;y++)if(connected.labels[y*w+x]===c.id){ys.push(y);const p=(y*w+x)*4,r=data[p],g=data[p+1],b=data[p+2];if(g-b>22&&r-b>25)yellow++;if(r-g>18&&Math.abs(g-b)<18)pink++;}if(ys.length)path[x]=median(ys);}if(Math.min(yellow,pink)<40)continue;
    let left=c.left,right=c.right;
    for(const direction of [-1,1]){let x=direction<0?left:right,gap=0;const recent=[];for(let j=5;j>=0;j--){const k=x-direction*j;if(k>=0&&k<w&&Number.isFinite(path[k]))recent.push(path[k]);}while(x>w*.18&&x<w*.97){x+=direction;const differences=recent.slice(1).map((v,i)=>v-recent[i]),slope=Math.max(-1,Math.min(1,median(differences))),expected=recent.at(-1)+slope;let best=-1,distance=Infinity;for(let y=Math.max(0,Math.round(expected)-18);y<=Math.min(h-1,Math.round(expected)+18);y++)if((mask[y*w+x]||(direction>0&&c.right-c.left<w*.70&&data[(y*w+x)*4+1]>data[(y*w+x)*4]+6&&data[(y*w+x)*4+1]>data[(y*w+x)*4+2]-12&&gray[y*w+x]<190))&&Math.abs(y-expected)<distance){best=y;distance=Math.abs(y-expected);}if(best>=0){path[x]=best;recent.push(best);if(recent.length>8)recent.shift();gap=0;if(direction<0)left=x;else right=x;}else if(++gap>15)break;}}
    let previous=left;for(let x=left+1;x<=right;x++)if(Number.isFinite(path[x])){for(let k=previous+1;k<x;k++)path[k]=path[previous]+(path[x]-path[previous])*(k-previous)/(x-previous);previous=x;}
    for(let x=0;x<left;x++)path[x]=path[left];for(let x=right+1;x<w;x++)path[x]=path[right];const smooth=Float64Array.from(path,(v,x)=>median(Array.from(path.slice(Math.max(0,x-3),Math.min(w,x+4)))));
    headers.push({left,right,path:smooth});
  }
  headers.sort((a,b)=>a.path[Math.floor(w/2)]-b.path[Math.floor(w/2)]);
  const distinct=headers.filter((p,i)=>!i||p.path[Math.floor(w/2)]-headers[i-1].path[Math.floor(w/2)]>h*.03);
  if(!distinct.length)throw new Error('No se ha localizado la escala horaria del MOT. La foto debe mostrar la hoja completa y sus horas.');
  const sums=integral(gray,w,h),circleMask=new Uint8Array(w*h),limit=w*.25;
  for(let y=Math.round(h*.08);y<h*.95;y++)for(let x=Math.round(w*.14);x<limit;x++){const a=area(sums,w,h,x,y,12,12);if(gray[y*w+x]<a.sum/a.n-22)circleMask[y*w+x]=1;}
  let circles=components(close(circleMask,w,h,1,1),w,h).items.filter(c=>{const cw=c.right-c.left+1,ch=c.bottom-c.top+1;return cw>w*.008&&cw<w*.027&&ch>h*.008&&ch<h*.02&&cw/ch>.6&&cw/ch<1.6;}).map(c=>({x:(c.left+c.right)/2,y:(c.top+c.bottom)/2,width:c.right-c.left+1,height:c.bottom-c.top+1}));
  let bestAxis={score:0,a:0,b:0};
  for(let i=0;i<circles.length;i++)for(let j=i+1;j<circles.length;j++){const p=circles[i],q=circles[j];if(Math.abs(q.y-p.y)<h*.15)continue;const a=(q.x-p.x)/(q.y-p.y),b=p.x-a*p.y;if(Math.abs(a)>.06)continue;const supports=circles.filter(c=>Math.abs(c.x-(a*c.y+b))<w*.007),score=supports.length+(Math.max(...supports.map(c=>c.y))-Math.min(...supports.map(c=>c.y)))/h;if(score>bestAxis.score)bestAxis={a,b,score};}
  if(bestAxis.score>=3)circles=circles.filter(c=>Math.abs(c.x-(bestAxis.a*c.y+bestAxis.b))<w*.007);
  const sections=[],warnings=[];
  for(let j=0;j<distinct.length;j++){
    const header=distinct[j],middle=Math.floor(w/2),maxOffset=Math.floor((distinct[j+1]?.path[middle]??h*.96)-header.path[middle]-20),step=(header.right-header.left)/38,active=[];
    for(let offset=14;offset<maxOffset;offset++){let count=0;for(let t=2;t<35;t+=2){const x=header.left+(t+.5)*step,y=header.path[Math.round(x)]+offset;if(isInk(pixel(img,x,y),background(img,x,y)))count++;}active.push(count>=3);}
    const rows=[];let begin=-1;for(let i=0;i<=active.length;i++){if(active[i]&&begin<0)begin=i;if(!active[i]&&begin>=0){if(i-begin>=5)rows.push({offset:14+(begin+i-1)/2});begin=-1;}}
    const upper=header.path[header.left]+8,lower=distinct[j+1]?distinct[j+1].path[distinct[j+1].left]-8:h*.95,candidates=circles.filter(c=>c.y>upper&&c.y<lower).sort((a,b)=>a.y-b.y);
    if(rows.length===candidates.length)rows.forEach((r,i)=>r.circle=candidates[i]);
    else {const used=new Set();for(const r of rows){const expected=header.path[header.left]+r.offset,best=candidates.filter(c=>!used.has(c)).sort((a,b)=>Math.abs(a.y-expected)-Math.abs(b.y-expected))[0];if(best&&Math.abs(best.y-expected)<h*.022){r.circle=best;used.add(best);}}}
    // A handwritten note over the hours circle must not delete the whole
    // row: keep it with a synthesised circle position and let the name OCR
    // and review flags decide. Dropping it silently lost real cashiers.
    const circleX=candidates.length?median(candidates.map(c=>c.x)):w*.21;
    const matched=rows.filter(r=>r.circle),shift=matched.length?median(matched.map(r=>r.circle.y-(header.path[header.left]+r.offset))):0;
    const offsetDiffs=rows.slice(1).map((r,i)=>r.offset-rows[i].offset).filter(d=>d>8&&d<=45),spacing=offsetDiffs.length?median(offsetDiffs):30;
    // Employee rows form a contiguous ladder. Ink bands separated from the
    // ladder by a large gap are background (floor, clothing) or the next
    // heading. Keep ladder groups anchored by a real hours circle; with no
    // circle at all in the section, keep the first ladder under the scale.
    const groups=[];for(const row of rows){if(!groups.length||row.offset-groups.at(-1).at(-1).offset>1.8*spacing)groups.push([row]);else groups.at(-1).push(row);}
    const anchored=groups.filter(g=>g.some(r=>r.circle));
    const keptRows=(anchored.length?anchored.flat():groups[0]||[]).filter(row=>{
      if(row.circle)return true;
      row.circle={x:circleX,y:header.path[header.left]+row.offset+shift,width:0,height:0,synthetic:true};
      warnings.push('Hay una fila de horario cuyo nombre no se ha podido situar.');
      return true;
    });
    sections.push({...header,step,rows:keptRows,detectedRows:rows.length});
  }
  return {width:w,height:h,sections,warnings};
}
export function tsvWords(tsv,transform={scale:1,x:0,y:0}){return (tsv||'').split('\n').slice(1).flatMap(line=>{const a=line.split('\t');if(a.length<12||a[0]!=='5'||!a.slice(11).join('\t').trim())return [];const x=Number(a[6])/transform.scale+transform.x,y=Number(a[7])/transform.scale+transform.y;return [{text:a.slice(11).join('\t'),confidence:Number(a[10]),group:a.slice(1,5).join('-'),bbox:{x0:x,y0:y,x1:x+Number(a[8])/transform.scale,y1:y+Number(a[9])/transform.scale}}];});}
function textLines(words){const groups=new Map();for(const word of words){const g=groups.get(word.group)||{words:[],text:'',bbox:{...word.bbox},confidence:0};g.words.push(word);g.text+=(g.text?' ':'')+word.text;g.bbox.x0=Math.min(g.bbox.x0,word.bbox.x0);g.bbox.x1=Math.max(g.bbox.x1,word.bbox.x1);g.bbox.y0=Math.min(g.bbox.y0,word.bbox.y0);g.bbox.y1=Math.max(g.bbox.y1,word.bbox.y1);g.confidence+=word.confidence;groups.set(word.group,g);}return [...groups.values()].map(g=>({...g,confidence:g.confidence/g.words.length}));}
export function employeeName(text){
  let name=cleanName(text.replace(/^[^\p{L}]+/u,'').replace(/\s*[|{}\[\](].*$/u,'').replace(/\s+[AB8§6©®](?:\s.*)?$/u,'')).replace(/\s+/g,' ').trim();
  // OCR of the row patch often adds a stray letter before the name (the
  // section icon / circle edge) and the A/B tag plus junk after it. Drop
  // short edge tokens only when a full two-word name remains, so a real
  // short name is never truncated into a different person.
  let words=name.split(' ').filter(Boolean);
  while(words.length>2&&words[0].replace(/[^\p{L}]/gu,'').length<=2)words.shift();
  while(words.length>2&&words.at(-1).replace(/[^\p{L}]/gu,'').length<=2)words.pop();
  return words.join(' ');
}
export function plausibleName(text){const name=employeeName(text),words=name.split(/\s+/).map(w=>w.replace(/[^\p{L}'-]/gu,''));if(name.length<5||words.filter(w=>w.length>=3).length<2)return false;if(/horas|montaje|tareas|material|aux|cajas|pescado|fruta|verdura|horno|carne|charcu|repart|prepar|pedido|sobres|jamon|embuti|tort|limp|perfumer|ntc|nsd|caudal|ancla|invierno|vacaci|reposic/i.test(name))return false;
// OCR can invent letter soup that still looks like two words. Reject words
// without a vowel, with impossible consonant runs or tripled letters; the
// row is kept for review instead of presenting an invented person.
// Printed names are Title Case. A word starting lower-case means the first
// letter was misread (e.g. R read as t), so the whole reading is doubtful
// and must stay pending instead of being presented as a real person.
const capitalised=words.filter(w=>w.length>=3).every(w=>/^\p{Lu}/u.test(w)||/^(de|del|la|las|los)$/i.test(w));
return capitalised&&words.every(w=>w.length<3||/[aeiouáéíóúü]/i.test(w))&&!/(.)\1\1/i.test(name)&&!/[bcdfghjklmnñpqrstvwxyz]{5,}/i.test(name.normalize('NFD').replace(/\p{M}/gu,''));}
export function resolveReadName(reading,index,alignmentReliable=true){
  const suggestion=plausibleName(reading?.name||'')?employeeName(reading.name):'';
  const uncertain=!suggestion||reading.uncertain||!alignmentReliable;
  return {name:uncertain?`Nombre pendiente ${index+1}`:suggestion,ocrName:suggestion,nameUncertain:uncertain};
}
const SECTION_KEYWORDS={cajas:['cajas','caja'],pescaderia:['pescado','pescaderia'],horno:['horno'],carne:['carne','carniceria'],charcuteria:['charcuteria'],fruta:['fruta','verdura'],listo:['listo'],perfumeria:['perfumeria'],ntc:['ntc','nsd'],organizador:['organizador'],gerente:['gerente']};
export function sectionKindFromLabel(text,confidence=0){
  const label=String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es');
  const tokens=label.split(/[^a-z0-9]+/).filter(Boolean),scores=new Map();
  for(const [kind,keywords] of Object.entries(SECTION_KEYWORDS))for(const keyword of keywords)for(const token of tokens){
    let score=0;
    if(token===keyword||(keyword.length>=6&&token.startsWith(keyword.slice(0,6))))score=confidence;
    else if(confidence>=45&&nameDistance(token,keyword)*Math.max(token.length,keyword.length)<=1)score=confidence*.85;
    else if(confidence>=60&&keyword.length>=8&&nameDistance(token,keyword)*Math.max(token.length,keyword.length)<=2)score=confidence*.7;
    if(score>(scores.get(kind)||0))scores.set(kind,score);
  }
  const ranked=[...scores.entries()].sort((a,b)=>b[1]-a[1]),found=ranked.filter(([,score])=>score>=35).map(([kind])=>kind);
  // Only an unambiguous, confidently read label may exclude a row. Anything
  // else is reported for review and nobody is removed on a guess. A fuzzy
  // match (Horo -> Horno, Pertumeria -> Perfumeria) needs the same margin.
  const reliable=ranked.length===1?ranked[0][1]>=55:ranked[0]?.[1]>=55&&ranked[0][1]-ranked[1][1]>=18;
  return {kind:reliable||found.length===1?ranked[0]?.[0]||'':'',reliable:Boolean(reliable),found};
}
export const UNTOUCHABLE_SECTIONS=['horno','pescaderia','charcuteria'];
// Sections that never supply a normal cashier on this sheet. Fruta only
// helps punctually when there are queues, and Organizador is not a till
// section; both are excluded by default and can be added back manually.
export const NON_CASHIER_SECTIONS=[...UNTOUCHABLE_SECTIONS,'fruta','organizador'];
const SECTION_SEQUENCES=[
  ['cajas','pescaderia','horno','carne','charcuteria'],
  ['listo','fruta','perfumeria','ntc','organizador']
];
// The printed sheet order is fixed. When at least two headings on a face
// match one known sequence at their exact positions, the remaining
// headings (cropped at the sheet edge, or too faint for OCR) are identified
// by position instead of being left unconfirmed, which used to let
// Horno/Fruta/Organizador rows through as cashiers.
export function assignSectionKinds(readings){
  const chosen=readings.map(list=>{
    const reliable=[...new Map(list.filter(r=>r.reliable&&r.kind).map(r=>[r.kind,r])).values()];
    return reliable.length===1?{kind:reliable[0].kind,reliable:true,inferred:false}:{kind:'',reliable:false,inferred:false};
  });
  for(const sequence of SECTION_SEQUENCES){
    if(sequence.length!==readings.length)continue;
    const anchors=chosen.filter((c,i)=>c.kind===sequence[i]).length;
    const conflicts=chosen.filter((c,i)=>c.kind&&c.kind!==sequence[i]).length;
    if(anchors>=2&&!conflicts)return sequence.map((kind,i)=>chosen[i].kind?chosen[i]:{kind,reliable:true,inferred:true});
  }
  return chosen;
}
export function assessPhotoQuality(img){
  const {width:w,height:h,data}=img;if(!w||!h||!data?.length)return {warnings:['No se ha podido comprobar la calidad de la imagen.'],metrics:{}};
  const step=Math.max(1,Math.floor(Math.max(w,h)/700));let n=0,sum=0,sumSq=0,glare=0,dark=0,gradient=0,gradientN=0,previous=null,chromaSum=0;
  for(let y=0;y<h;y+=step){previous=null;for(let x=0;x<w;x+=step){const i=(y*w+x)*4,r=data[i],g=data[i+1],b=data[i+2],lum=(r+g+b)/3;n++;sum+=lum;sumSq+=lum*lum;if(lum>248&&Math.max(r,g,b)-Math.min(r,g,b)<18)glare++;if(lum<45)dark++;chromaSum+=Math.max(r,g,b)-Math.min(r,g,b);if(previous!==null){gradient+=Math.abs(lum-previous);gradientN++;}previous=lum;}}
  const mean=sum/n,contrast=Math.sqrt(Math.max(0,sumSq/n-mean*mean)),sharpness=gradient/Math.max(1,gradientN);
  const metrics={mean:Math.round(mean),contrast:Math.round(contrast),glarePercent:+(100*glare/n).toFixed(1),darkPercent:+(100*dark/n).toFixed(1),sharpness:+sharpness.toFixed(2),meanChroma:+(chromaSum/n).toFixed(1)};
  const warnings=[];
  if(mean<75)warnings.push('La foto parece oscura. Repítela con más luz si los nombres no se leen bien.');
  if(metrics.glarePercent>12)warnings.push('Hay brillos que pueden borrar casillas. Repite la foto sin reflejos si alguna zona se ve blanca.');
  if(metrics.darkPercent>22)warnings.push('Hay sombras fuertes sobre la hoja. Repite la foto con luz uniforme si alguna zona se ve oscura.');
  if(contrast<18)warnings.push('La imagen tiene muy poco contraste (puede ser un escaneo lavado). Comprueba que el gris de caja se distingue de los demás colores.');
  if(metrics.meanChroma<4)warnings.push('La imagen parece en blanco y negro. Escanea o fotografía en color: el gris de caja se distingue por el color de las demás secciones.');
  if(sharpness<.9)warnings.push('La foto parece borrosa. Repítela enfocando la hoja completa si los nombres no se leen bien.');
  return {warnings,metrics};
}
function nameKey(name){return name.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').replace(/[^a-z]/g,'');}
function nameDistance(a,b){let row=Array.from({length:b.length+1},(_,i)=>i);for(let i=0;i<a.length;i++){const next=[i+1];for(let j=0;j<b.length;j++)next.push(Math.min(next[j]+1,row[j+1]+1,row[j]+(a[i]===b[j]?0:1)));row=next;}return row[b.length]/Math.max(a.length,b.length,1);}
// A first name far from every common Spanish given name at modest OCR
// confidence is usually a misreading, not a person. It stays pending with
// its suggestion; confirmed names are remembered by the app per device.
const COMMON_FIRST_NAMES=new Set(('maria jose antonio manuel francisco juan david javier daniel carlos jesus alejandro miguel angel rafael pedro pablo sergio fernando jorge alberto alvaro adrian ruben ivan oscar raul enrique vicente ignacio joaquin santiago andres eduardo roberto marcos diego hugo mario hector victor samuel guillermo gabriel jaime tomas agustin salvador ramon alfonso domingo emilio cesar gonzalo felipe roberto erik eric kike enrique abigail vanesa vanessa noemi regina raquel iciar esther sonia sheila carmen laura beatriz susana ana isabel cristina laura marta elena pilar dolores mercedes francisca antonia isabel rosa manuela concepcion josefa teresa encarnacion lucia alba marina claudia patricia silvia nuria irene rocio beatriz amparo yolanda eva sara paula andrea natalia alicia monica veronica olga sandra raquel miriam susana noelia aroa clara olga marta vanesa abigail libia').split(' '));
const COMMON_SURNAMES=new Set(('garcia fernandez gonzalez rodriguez lopez martinez sanchez perez gomez martin jimenez ruiz hernandez diaz moreno alvarez munoz romero alonso gutierrez navarro torres dominguez vazquez ramos gil serrano blanco suarez molina ortega delgado castro ortiz rubio marin sanz nunez iglesias medina garrido santos castillo lozano guerrero cano prieto mendez cruz flores gallego cabrera calvo leon marquez herrera pena vidal fuentes carrasco caballero reyes aguilar pascual herrero montero hidalgo gimenez ibanez ferrer duran santiago benitez mora vicente vargas arias crespo roman pastor soto saez velasco moya soler parra bravo gallardo rojas nieto marcos santana vicente menendez escaladas angulo amago').split(' '));
export function chooseNameReadings(readings){
  const choices=readings.filter(r=>plausibleName(r.name)).map(r=>({...r,name:employeeName(r.name),key:nameKey(employeeName(r.name))}));
  if(!choices.length)return {name:'',confidence:0,uncertain:true};
  for(const c of choices)c.score=c.confidence+choices.reduce((n,r)=>n+(r===c?0:Math.max(0,1-nameDistance(c.key,r.key)*5)*30),0);
  const best=choices.sort((a,b)=>b.score-a.score)[0];
  // Independent crops of the same printed name rarely agree letter-for-letter
  // (accents, a dropped letter). Near-identical readings of the same row are
  // agreement; a genuinely different name at high confidence is a conflict.
  const agreement=choices.filter(c=>nameDistance(c.key,best.key)<=.12).length;
  const conflict=choices.some(c=>c.confidence>=80&&nameDistance(c.key,best.key)>.15);
  const first=best.name.split(' ')[0].normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es');
  const uncommon=!COMMON_FIRST_NAMES.has(first)&&best.confidence<88;
  // A surname one letter away from a very common surname is a
  // misreading, not a new person, however often the same
  // crops repeat it. It stays pending with its suggestion; a confirmed
  // correction is remembered by the app.
  const words=best.name.split(' ').map(w=>w.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es'));
  const nearMissSurname=words.slice(1).some(w=>w.length>=6&&!COMMON_SURNAMES.has(w)&&[...COMMON_SURNAMES].some(common=>Math.abs(common.length-w.length)<=1&&nameDistance(w,common)*Math.max(w.length,common.length)<=1));
  return {name:best.name,confidence:Math.round(best.confidence),uncertain:best.confidence<60||agreement<2||conflict||uncommon||nearMissSurname};
}
export function refineNameReadings(original,additional){
  const first=chooseNameReadings(original);
  if(!additional.length)return first;
  const refined=chooseNameReadings([...original,...additional]);
  // Near-spellings are not independent confirmations; require exact agreement
  // from at least two extra views before changing the displayed person.
  const key=nameKey(refined.name);
  return key&&key!==nameKey(first.name)&&additional.filter(r=>nameKey(r.name)===key&&r.confidence>=50).length<2?first:refined;
}
// The transform only corrects a slight vertical drift of the name column;
// a wider search overfits a few hint lines and shifts patches by a full row.
export function nameAlignment(layout,lines){const circles=layout.sections.flatMap(s=>s.rows.map(r=>r.circle));const hints=lines.filter(l=>plausibleName(l.text)).map(l=>({y:(l.bbox.y0+l.bbox.y1)/2}));let best={score:-1,a:1,b:0};for(let a=.985;a<=1.0151;a+=.0025)for(let b=-15;b<=15;b++){let score=0;for(const circle of circles){const distance=Math.min(...hints.map(l=>Math.abs(a*circle.y+b-l.y)),100);score+=Math.max(0,1-(distance/9)**2);}if(score>best.score)best={score,a,b};}
// Reliability is evidence from matched name lines, not a fraction of all
// rows: on a full sheet most rows have no plausible hint line, so the old
// threshold blanket-pended every name even when several matched exactly.
const matched=circles.filter(c=>hints.some(l=>Math.abs(best.a*c.y+best.b-l.y)<=6)).length;
// Identity is the printed geometry: if several hint lines already sit on
// their circles with no transform, per-row OCR agreement is the gate, and
// blanket-pending every name only hides correct readings.
let identityScore=0;for(const circle of circles){const distance=Math.min(...hints.map(l=>Math.abs(circle.y-l.y)),100);identityScore+=Math.max(0,1-(distance/9)**2);}
const reliable=matched>=4||identityScore>=2.5||best.score>=Math.min(5,circles.length*.5);
return {...best,matched,identityScore,...(!reliable?{a:1,b:0}:{}),reliable};}
export function classifyMotCell(p,bg){
  const ratio=mean(p)/Math.max(30,mean(bg)),relative=p.map((v,k)=>v/Math.max(30,bg[k])),chroma=(Math.max(...relative)-Math.min(...relative))*255;
  if(ratio>.94)return 'fuera';
  // Printed cashier grey is dark and neutral in itself. A tinted background
  // sample (a red pen ring around the cell, a green cast from the photo)
  // must not veto it: the task colours are chromatic in absolute terms too.
  if(ratio<.62&&Math.max(...p)-Math.min(...p)<=14)return 'caja';
  // The task colours must be rejected before checking how dark a cell is.
  if(chroma>28||p[1]>p[0]+8&&p[1]>p[2]+5||Math.max(...p)-Math.min(...p)>35)return 'otra';
  // Grey this light is not the printed cashier block (about .45 of paper);
  // it is a shadow, gutter or cell edge, so ask instead of inventing a cashier.
  if(ratio<.62&&chroma<24)return 'caja';
  if(ratio<.87&&chroma<22)return 'duda';
  return ratio<.92&&chroma>16?'otra':'fuera';
}
export function timeX(section,time){const anchors=section.anchors;if(!anchors?.length)return section.left+(time-300)/30*section.step;const j=anchors.findIndex(a=>a.time>=time);if(j===0)return anchors[0].x+(time-anchors[0].time)/30*section.step;if(j<0){const last=anchors.at(-1);return last.x+(time-last.time)/30*section.step;}const a=anchors[j-1],b=anchors[j];return a.x+(b.x-a.x)*(time-a.time)/(b.time-a.time);}
function rowPoint(img,section,row,time){
  row.points??=new Map();if(row.points.has(time))return row.points.get(time);
  const x=timeX(section,time),predicted=section.path[Math.round(x)]+row.offset,flags=[];
  for(let dy=-11;dy<=11;dy++){const y=predicted+dy,p=pixel(img,x,y,Math.max(2,Math.round(section.step*.17)),0),bg=background(img,x,y);flags.push(isInk(p,bg));}
  const runs=[];let begin=-1;for(let i=0;i<=flags.length;i++){if(flags[i]&&begin<0)begin=i;if(!flags[i]&&begin>=0){if(i-begin>=6)runs.push({center:predicted-11+(begin+i-1)/2,length:i-begin});begin=-1;}}
  runs.sort((a,b)=>Math.abs(a.center-predicted)-Math.abs(b.center-predicted));const point={x,y:runs[0]?.center??predicted};row.points.set(time,point);return point;
}
export function sampleMotRow(img,section,row,amWords=[]){
  const states=[],evidence=[];
  for(const time of slots){const cell=(time-300)/30,{x,y}=rowPoint(img,section,row,time+15),p=pixel(img,x,y,Math.max(2,Math.round(section.step*.19)),2),bg=background(img,x,y),state=classifyMotCell(p,bg);let confirmed=state;if(state==='caja'){let dark=0,total=0;const hw=Math.max(3,Math.round(section.step*.38));for(let dy=-5;dy<=5;dy++)for(let dx=-hw;dx<=hw;dx++){const at=(Math.round(y+dy)*img.width+Math.round(x+dx))*4;if(at<0||at+2>=img.data.length)continue;total++;if((img.data[at]+img.data[at+1]+img.data[at+2])/3<mean(bg)*.80)dark++;}if(dark/Math.max(1,total)<.60)confirmed='duda';}states.push(confirmed);evidence.push({time,x,y,p,bg});}
  for(const word of amWords){const x=(word.bbox.x0+word.bbox.x1)/2,y=(word.bbox.y0+word.bbox.y1)/2;if(x<section.left||x>section.right)continue;const expected=section.path[Math.round(x)]+row.offset;if(Math.abs(y-expected)>8)continue;const cell=Math.floor((x-section.left)/section.step),i=cell-(540-300)/30;if(i>=0&&i<states.length){states[i]='descanso';}}
  return {states,evidence};
}
export function namePatch(img,circle,alignment,dy=0,binary=false,leftHint=null,contrast=2.2,height=24){
  const imageWidth=positiveInt(img?.width),imageHeight=positiveInt(img?.height);
  height=clamp(Math.round(finite(height,24)),1,64);contrast=clamp(finite(contrast,2.2),-10,10);
  // clamp(value,min,max): the fallback for a missing coordinate goes
  // through finite() first. Passing it as the second argument made min
  // the fallback and max 0, collapsing every name patch to 1px wide in
  // v12, so no name could ever be read from its own crop.
  const circleX=clamp(finite(circle?.x,imageWidth*.21),0,imageWidth),circleY=clamp(finite(circle?.y),0,imageHeight);
  const alignA=clamp(finite(alignment?.a,1),.5,1.5),alignB=clamp(finite(alignment?.b),-imageHeight,imageHeight);
  let right=clamp(Math.round(circleX-imageWidth*.01),1,imageWidth);
  let left=Math.round(finite(leftHint,imageWidth*.055));
  // A hint line can start at or beyond the hours circle when the sheet is
  // shifted by gallery margins. That hint is unusable as a left edge, so
  // fall back to the normal name column instead of a negative width.
  if(left>right-8)left=Math.round(imageWidth*.055);
  left=clamp(left,0,right-1);
  if(right-left<8)left=Math.max(0,right-8);
  const width=Math.max(1,right-left),cx=(left+right)/2,cy=clamp(alignA*circleY+alignB+finite(dy),0,imageHeight);
  let gray=img?.gray;
  if(!gray||gray.length!==imageWidth*imageHeight){gray=new Float64Array(imageWidth*imageHeight);for(let p=0;p<gray.length;p++)gray[p]=img?.data?((img.data[p*4]||0)+(img.data[p*4+1]||0)+(img.data[p*4+2]||0))/3:255;if(img)img.gray=gray;}
  const at=(x,y)=>gray[clamp(Math.round(finite(y)),0,imageHeight-1)*imageWidth+clamp(Math.round(finite(x)),0,imageWidth-1)];
  // Flatten the photographed baseline before asking OCR to read a single employee line.
  let bestSlope=0,bestScore=-1;
  for(let slope=-.32;slope<=.321;slope+=.02){const histogram=new Uint16Array(height);for(let x=left;x<right;x++){const paper=median([at(x,cy-23),at(x,cy+23),at(x,cy-18),at(x,cy+18)]);for(let y=0;y<height;y++){const sy=Math.round(cy+slope*(x-cx)+y-height/2);if(sy>=0&&sy<imageHeight&&gray[sy*imageWidth+x]<paper-22)histogram[y]++;}}const score=histogram.reduce((n,v)=>n+v*v,0);if(score>bestScore){bestScore=score;bestSlope=slope;}}
  const scale=5,border=12,outWidth=positiveInt(width*scale+border*2),outHeight=positiveInt(height*scale+border*2),data=new Uint8ClampedArray(outWidth*outHeight*4);data.fill(255);
  // Interpolate the original pixels instead of enlarging jagged square blocks.
  for(let xx=0;xx<width*scale;xx++){const sx=left+xx/scale,ix=Math.floor(sx),fx=sx-ix,paper=median([at(ix,cy-23),at(ix,cy+23),at(ix,cy-18),at(ix,cy+18)]);for(let yy=0;yy<height*scale;yy++){const sy=cy+bestSlope*(sx-cx)+yy/scale-height/2,iy=Math.floor(sy),fy=sy-iy,v=(at(ix,iy)*(1-fx)+at(ix+1,iy)*fx)*(1-fy)+(at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx)*fy,q=binary?(v<paper-20?0:255):Math.max(0,Math.min(255,255-(paper-v)*contrast)),p=((yy+border)*outWidth+xx+border)*4;data[p]=data[p+1]=data[p+2]=q;}}

  return {width:outWidth,height:outHeight,data,slope:bestSlope};
}
function canvasWithData(factory,image){const width=positiveInt(image?.width),height=positiveInt(image?.height),canvas=factory(width,height),ctx=canvas.getContext('2d'),pixels=ctx.createImageData(width,height);pixels.data.set((image?.data||[]).subarray?image.data.subarray(0,pixels.data.length):(image?.data||[]).slice(0,pixels.data.length));ctx.putImageData(pixels,0,0);return canvas;}
function normalizeCanvas(canvas){if(!canvas?.width||!canvas?.height)return;const ctx=canvas.getContext('2d'),image=ctx.getImageData(0,0,canvas.width,canvas.height),hist=new Uint32Array(256);for(let i=0;i<image.data.length;i+=4)hist[Math.round((image.data[i]+image.data[i+1]+image.data[i+2])/3)]++;const total=canvas.width*canvas.height;let sum=0,low=0,high=255;for(let i=0;i<256;i++){sum+=hist[i];if(sum>total*.015){low=i;break;}}sum=0;for(let i=255;i>=0;i--){sum+=hist[i];if(sum>total*.015){high=i;break;}}for(let i=0;i<image.data.length;i+=4){const v=(image.data[i]+image.data[i+1]+image.data[i+2])/3,q=Math.max(0,Math.min(255,(v-low)*255/(high-low||1)));image.data[i]=image.data[i+1]=image.data[i+2]=q;}ctx.putImageData(image,0,0);}
function contrastCanvas(canvas){if(!canvas?.width||!canvas?.height)return;const ctx=canvas.getContext('2d'),image=ctx.getImageData(0,0,canvas.width,canvas.height);for(let i=0;i<image.data.length;i+=4){const v=(image.data[i]+image.data[i+1]+image.data[i+2])/3,q=Math.max(0,Math.min(255,255-(235-v)*2.4));image.data[i]=image.data[i+1]=image.data[i+2]=q;}ctx.putImageData(image,0,0);}
function stripPatch(img,section,row,x,width,height=18,scale=5){
  const imageWidth=positiveInt(img?.width),imageHeight=positiveInt(img?.height);
  width=clamp(finite(width,1),1,imageWidth);height=clamp(Math.round(finite(height,18)),1,64);scale=clamp(finite(scale,5),1,10);
  const outWidth=positiveInt(width*scale),outHeight=positiveInt(height*scale),data=new Uint8ClampedArray(outWidth*outHeight*4);
  for(let yy=0;yy<outHeight;yy++)for(let xx=0;xx<outWidth;xx++){
    const sx=clamp(Math.round(finite(x)+xx/scale),0,imageWidth-1);
    const pathY=finite(section?.path?.[sx],finite(row?.offset));
    const sy=clamp(Math.round(pathY+finite(row?.offset)+yy/scale-height/2),0,imageHeight-1);
    const source=(sy*imageWidth+sx)*4,p=(yy*outWidth+xx)*4;
    for(let k=0;k<3;k++)data[p+k]=img?.data?.[source+k]??255;
    data[p+3]=255;
  }
  return {width:outWidth,height:outHeight,data};
}
export async function readMotPhoto(photo,worker,{canvasFactory,onProgress=()=>{}}={}){
  const baseFactory=canvasFactory||((w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;});
  const factory=(w,h)=>baseFactory(positiveInt(w),positiveInt(h));
  const canvas=photo.canvas,ctx=canvas.getContext('2d',{willReadFrequently:true}),img=ctx.getImageData(0,0,positiveInt(canvas.width),positiveInt(canvas.height)),layout=detectLayout(img),allRows=layout.sections.flatMap((section,sectionIndex)=>section.rows.map((row,rowIndex)=>({section,row,sectionIndex,rowIndex}))),warnings=[...layout.warnings];
  // Auxiliary OCR passes must never take the whole reading down with them:
  // a failed crop/pass is skipped, recorded in diagnostics, and the rows,
  // cells and breaks measured from the photo are still returned.
  const skippedPasses=[];
  const optional=async(label,fn,fallback)=>{try{return await fn();}catch{skippedPasses.push(label);if(!warnings.some(w=>w.includes('se ha saltado una comprobación')))warnings.push('Se ha saltado una comprobación auxiliar de la foto; comprueba los nombres pendientes con el MOT.');return fallback;}};
  const drawCrop=(targetCtx,x,y,width,height,dx,dy,dw,dh)=>{const rect=safeCropRect(img,x,y,width,height);targetCtx.drawImage(canvas,rect.x,rect.y,rect.width,rect.height,finite(dx),finite(dy),positiveInt(dw),positiveInt(dh));return rect;};
  if(!allRows.length)throw new Error('Se ve la escala, pero no se han podido situar las filas. Prueba una foto completa y más recta.');
  photo.layout=layout;photo.raw=img;onProgress('Localizadas las filas y las escalas del MOT',.12);
  for(const section of layout.sections)section.anchors=detectHourAnchors(img,section);
  // All scales on one face share the same printed time grid. If one scale's
  // hour marks are unreadable (fold/handwriting), borrow a sibling scale's
  // anchors instead of falling back to a uniform grid that shifts cells.
  const donor=layout.sections.filter(s=>s.anchors.length>=8).sort((a,b)=>b.anchors.length-a.anchors.length)[0];
  for(const section of layout.sections){
    if(!section.anchors.length&&donor&&Math.abs(section.left-donor.left)<20&&Math.abs(section.step-donor.step)<donor.step*.12){section.anchors=donor.anchors;section.anchorsBorrowed=true;}
    if(!section.anchors.length)warnings.push('Una escala de horas necesita comprobación.');
  }
  const scale=4,hintX=Math.round(img.width*.055),hintY=Math.round(img.height*.08),hintRight=Math.min(img.width*.23,median(allRows.map(r=>r.row.circle.x))+img.width*.025),hintRect=safeCropRect(img,hintX,hintY,Math.round(hintRight-hintX),Math.round(img.height*.86)),hintCanvas=factory(hintRect.width*scale,hintRect.height*scale);
  drawCrop(hintCanvas.getContext('2d'),hintRect.x,hintRect.y,hintRect.width,hintRect.height,0,0,hintCanvas.width,hintCanvas.height);normalizeCanvas(hintCanvas);
  const hintWords=await optional('nombres-columna',async()=>{await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});const hints=await worker.recognize(hintCanvas,{}, {text:true,tsv:true});return tsvWords(hints.data.tsv,{x:hintRect.x,y:hintRect.y,scale});},[]);
  // One contrast-stretched pass over the whole left strip reads the printed
  // headings and names far better than small heading crops did (the crops
  // returned blank for most sections, so nothing was ever excluded). Its
  // name lines also anchor each name to its printed row, which stops a
  // patch centred a few px low from attaching the next person's name (and
  // break) to this row.
  const stripRect=safeCropRect(img,0,0,img.width*.30,img.height),stripScale=3,stripCanvas=factory(stripRect.width*stripScale,stripRect.height*stripScale),stripCtx=stripCanvas.getContext('2d');
  stripCtx.fillStyle='white';stripCtx.fillRect(0,0,stripCanvas.width,stripCanvas.height);drawCrop(stripCtx,stripRect.x,stripRect.y,stripRect.width,stripRect.height,0,0,stripCanvas.width,stripCanvas.height);contrastCanvas(stripCanvas);
  const stripWords=await optional('franja-izquierda',async()=>{await worker.setParameters({tessedit_pageseg_mode:'11',preserve_interword_spaces:'1'});const strip=await worker.recognize(stripCanvas,{}, {text:true,tsv:true});return tsvWords(strip.data.tsv,{scale:stripScale,x:0,y:0});},[]);
  const hintLines=textLines(hintWords),stripLines=textLines(stripWords),alignment=nameAlignment(layout,hintLines);
  photo.nameAlignment=alignment;
  if(!alignment.reliable)warnings.push('La posición de algunos nombres necesita comprobación: los que no se lean con acuerdo entre recortes quedarán pendientes.');
  const quality=assessPhotoQuality(img);for(const warning of quality.warnings)warnings.push(warning);
  // Section headings sit just above each scale. Match strip words in that
  // band, then fill cropped/faint headings from the fixed printed order
  // when at least two headings anchor the sequence.
  const sectionReadings=layout.sections.map(section=>{
    const headingY=section.path[section.left];
    return stripWords.filter(word=>{const cy=(word.bbox.y0+word.bbox.y1)/2;return word.bbox.x0<img.width*.28&&cy>headingY-78&&cy<headingY+4;})
      .map(word=>sectionKindFromLabel(word.text,word.confidence)).filter(r=>r.kind);
  });
  const assigned=assignSectionKinds(sectionReadings);
  layout.sections.forEach((section,i)=>{section.labelKind=assigned[i].kind;section.labelReliable=assigned[i].reliable;section.labelInferred=assigned[i].inferred;});
  onProgress('Leyendo cada nombre con la fila enderezada',.3);
  const rowHints=allRows.map(({row})=>[...hintLines,...stripLines].filter(l=>plausibleName(l.text)&&Math.abs((l.bbox.y0+l.bbox.y1)/2-(alignment.a*row.circle.y+alignment.b))<12).sort((a,b)=>b.confidence-a.confidence)[0]);
  const hintLeft=(hint,circle)=>hint&&Number.isFinite(hint.bbox?.x0)&&hint.bbox.x0<=circle.x-8?Math.max(img.width*.025,hint.bbox.x0-12):null;
  const patches=allRows.map((r,i)=>namePatch(img,r.row.circle,alignment,0,false,hintLeft(rowHints[i],r.row.circle))),rowHeight=Math.max(...patches.map(p=>p.height))+30,batchWidth=Math.max(...patches.map(p=>p.width))+24,batch=factory(batchWidth,rowHeight*patches.length),batchCtx=batch.getContext('2d');batchCtx.fillStyle='white';batchCtx.fillRect(0,0,batch.width,batch.height);patches.forEach((p,i)=>batchCtx.drawImage(canvasWithData(factory,p),12,i*rowHeight));
  const nameLines=await optional('nombres-filas',async()=>{const namesRead=await worker.recognize(batch,{}, {text:true,tsv:true});return textLines(tsvWords(namesRead.data.tsv));},[]);
  const people=[],diagnostics=[];const amPatches=[],amRows=[];
  for(const [index,{section,row,sectionIndex,rowIndex}]of allRows.entries()){
    const lines=nameLines.filter(l=>{const cy=(l.bbox.y0+l.bbox.y1)/2;return cy>=index*rowHeight&&cy<(index+1)*rowHeight;});let text=lines.map(l=>l.text).join(' '),name=employeeName(text),confidence=lines.length?Math.round(lines.reduce((n,l)=>n+l.confidence,0)/lines.length):0;

    const sampled=sampleMotRow(img,section,row),candidates=[{name,confidence}],additional=[];let nameUncertain=true;
    if(rowHints[index])candidates.push({name:employeeName(rowHints[index].text),confidence:rowHints[index].confidence});
    if(sampled.states.includes('caja')){
      await optional('nombres-parametros',()=>worker.setParameters({tessedit_pageseg_mode:'7'}),null);
      for(const binary of [false,true]){const patch=binary?namePatch(img,row.circle,alignment,0,true,hintLeft(rowHints[index],row.circle)):patches[index];const reading=await optional('nombre-recorte',async()=>{const alternative=await worker.recognize(canvasWithData(factory,patch),{}, {text:true,tsv:true}),words=tsvWords(alternative.data.tsv);return {name:employeeName(alternative.data.text),confidence:words.reduce((n,w)=>n+w.confidence,0)/Math.max(1,words.length)};},null);if(reading)candidates.push(reading);}
      // Read ambiguous rows again using gentler contrast and a tighter crop.
      // Keep crop coordinates tied to this row, never to another employee's OCR.
      if(chooseNameReadings(candidates).uncertain){
        const hint=rowHints[index],left=Math.min(hint?Math.max(img.width*.02,hint.bbox.x0-17):img.width*.04,img.width*.03);
        // The printed baseline slopes with the wrinkled sheet and the name
        // often sits a few px above the hours circle; a taller patch shifted
        // up reads rows the centred patch misses. Wider left edge keeps the
        // first letter, which the hint crop used to cut off.
        for(const [dy,contrast,height] of [[-3,1.7,30],[0,1.7,30],[3,1.5,24],[0,1.15,24]]){
          const patch=namePatch(img,row.circle,alignment,dy,false,left,contrast,height);
          const reading=await optional('nombre-recorte-extra',async()=>{const alt=await worker.recognize(canvasWithData(factory,patch),{}, {text:true,tsv:true}),words=tsvWords(alt.data.tsv);return {name:employeeName(alt.data.text),confidence:words.reduce((n,w)=>n+w.confidence,0)/Math.max(1,words.length)};},null);
          if(reading)additional.push(reading);
        }
      }
      onProgress(`Comprobando nombres (${index+1}/${allRows.length})`,.3+.32*(index+1)/allRows.length);
      const chosen=refineNameReadings(candidates,additional);name=chosen.name;confidence=chosen.confidence;nameUncertain=chosen.uncertain;
    }
    // Per-row agreement is the gate. A weak whole-column alignment used to
    // blanket-pend every name on the face, including rows read identically
    // by several crops; the transform only positions the patch.
    const resolved=resolveReadName({name,uncertain:nameUncertain},index,true);
    const id=crypto.randomUUID(),person={id,name:resolved.name,ocrName:resolved.ocrName,source:photo.id,sourceY:row.circle.y,sourceRow:{sectionIndex,rowIndex},states:sampled.states,confidence,reviewed:false,box:'',priority:0,nameUncertain:resolved.nameUncertain,isolatedCash:sampled.states.filter(state=>state==='caja').length===1,sectionKind:section.labelKind||'',sectionReliable:Boolean(section.labelReliable),readerVersion:READER_VERSION};
    // A single white cell inside coloured/grey work with text is a candidate AM, not an assumed break.
    for(let cell=1;cell<37;cell++){const {x:xx,y:yy}=rowPoint(img,section,row,300+(cell+.5)*30),p=pixel(img,xx,yy,Math.round(section.step*.5),6),bg=background(img,xx,yy);if(mean(p)<mean(bg)*.70||Math.max(...p)-Math.min(...p)>30)continue;let dark=0,total=0;for(let dy=-4;dy<=4;dy++)for(let dx=-5;dx<=5;dx++){const at=(Math.round(yy+dy)*img.width+Math.round(xx+dx))*4;if(at<0||at+2>=img.data.length)continue;total++;if((img.data[at]+img.data[at+1]+img.data[at+2])/3<mean(bg)-25)dark++;}const left=pixel(img,timeX(section,300+(cell-.5)*30),section.path[Math.round(timeX(section,300+(cell-.5)*30))]+row.offset),right=pixel(img,timeX(section,300+(cell+1.5)*30),section.path[Math.round(timeX(section,300+(cell+1.5)*30))]+row.offset);if(dark<4||dark>total*.8||!isInk(left,bg)||!isInk(right,bg))continue;amPatches.push(stripPatch(img,section,{...row,offset:yy-section.path[Math.round(xx)]},xx-section.step*.46,section.step*.92));amRows.push({person,cell});}
    people.push(person);diagnostics.push({id,section:sectionIndex,row:rowIndex,cashSlots:person.states.filter(s=>s==='caja').length,uncertainSlots:person.states.filter(s=>s==='duda').length});
  }
  await optional('am-parametros',()=>worker.setParameters({tessedit_pageseg_mode:'6'}),null);
  onProgress('Comprobando las marcas AM de los descansos',.65);
  if(amPatches.length){const rowHeight=120,amBatch=factory(180,rowHeight*amPatches.length),c=amBatch.getContext('2d');c.fillStyle='white';c.fillRect(0,0,amBatch.width,amBatch.height);amPatches.forEach((p,i)=>{const levels=[];for(let k=0;k<p.data.length;k+=4)levels.push((p.data[k]+p.data[k+1]+p.data[k+2])/3);const paper=median(levels);for(let k=0;k<p.data.length;k+=4){const value=(p.data[k]+p.data[k+1]+p.data[k+2])/3<paper-18?0:255;p.data[k]=p.data[k+1]=p.data[k+2]=value;}const columns=[];let ink=0;const top=Math.round(p.height*.2),bottom=Math.round(p.height*.8);for(let xx=4;xx<p.width-4;xx++){let count=0;for(let yy=top;yy<bottom;yy++)if(p.data[(yy*p.width+xx)*4]===0)count++;if(count>=2&&count<(bottom-top)*.85){columns.push(xx);ink+=count;}}const span=columns.length?columns.at(-1)-columns[0]+1:0;// Candidate generation already requires a white cell with ink between
    // coloured neighbours; on the real sheet those candidates are the AM
    // cells, while OCR of the tiny AM print usually fails. Shape confirms,
    // and the schedule only shows breaks next to till slots.
    if(span>p.width*.48&&span<p.width*.95&&ink/(p.width*(bottom-top))>.05){const {person,cell}=amRows[i],slot=cell-8;if(slot>=0&&slot<slots.length)person.states[slot]='descanso';amRows[i].shapeConfirmed=true;}c.drawImage(canvasWithData(factory,p),25,i*rowHeight+10);});const recognized=await optional('marcas-am',()=>worker.recognize(amBatch,{}, {text:true,tsv:true}),{data:{tsv:''}});for(const word of tsvWords(recognized.data.tsv)){const index=Math.floor((word.bbox.y0+word.bbox.y1)/2/rowHeight);if(!amRows[index])continue;const text=word.text.replace(/[^a-z]/gi,'').toUpperCase();if(amRows[index])amRows[index].ocrText=(amRows[index].ocrText||'')+text+' ';if(!['AM','AN','MM'].includes(text))continue;const {person,cell}=amRows[index],i=cell-(540-300)/30;if(i>=0&&i<slots.length){person.states[i]='descanso';amRows[index].ocrConfirmed=true;}}}
  // Rows from other sections are retained only if the measured cells actually contain cash or unresolved grey.
  // A reliably read untouchable section (Horno/Pescadería/Charcutería) never
  // goes to a till, so its rows are excluded even if a cell looks grey.
  const candidates=people.filter(p=>p.states.includes('caja')||p.states.some((s,i)=>s==='duda'&&p.states[i+1]==='duda'));
  const excluded=candidates.filter(p=>p.sectionReliable&&NON_CASHIER_SECTIONS.includes(p.sectionKind));
  const relevant=candidates.filter(p=>!excluded.includes(p));
  if(excluded.length)warnings.push(`Se han descartado ${excluded.length} filas de secciones que no salen a caja (Horno, Pescadería, Charcutería, Fruta y Verdura u Organizador). Si Fruta debe ayudar por colas, añádela a mano.`);
  const seenNames=new Map();
  for(const p of relevant){
    const key=p.ocrName&&!p.nameUncertain?nameKey(p.ocrName):'';
    if(key&&seenNames.has(key)){p.duplicateName=true;seenNames.get(key).duplicateName=true;}
    else if(key)seenNames.set(key,p);
  }
  if(relevant.some(p=>p.duplicateName))warnings.push('Hay un nombre repetido en la misma cara. Comprueba si es la misma persona leída dos veces o dos personas con el mismo nombre.');
  if(relevant.some(p=>p.isolatedCash))warnings.push('Hay una fila con una sola casilla de caja. Comprueba esa media hora en la foto antes de usar la hoja.');
  if(relevant.some(p=>!p.sectionReliable))warnings.push('No se ha podido confirmar la sección de alguna fila con caja. Comprueba que no sea de Horno, Pescadería, Charcutería, Fruta u Organizador.');
  for(const p of relevant){if(p.nameUncertain)warnings.push(`Comprueba el nombre de una fila de la cara ${photo.id==='front'?'delantera':'trasera'}.`);if(!p.states.includes('descanso'))warnings.push(`No se ha confirmado el descanso de ${p.name}.`);}
  let date=null;if(photo.id==='front'){date=await optional('fecha',async()=>{const rect=safeCropRect(img,img.width*.055,img.height*.012,img.width*.40,img.height*.075),dateCanvas=factory(rect.width*3,rect.height*3);drawCrop(dateCanvas.getContext('2d'),rect.x,rect.y,rect.width,rect.height,0,0,dateCanvas.width,dateCanvas.height);normalizeCanvas(dateCanvas);const dateRead=await worker.recognize(dateCanvas);const match=dateRead.data.text.match(/\b(\d{2})[/.](\d{2})[/.](20\d{2})\b/);if(match){const proposed=`${match[3]}-${match[2]}-${match[1]}`;if(!Number.isNaN(Date.parse(proposed)))return proposed;}return null;},null);}
  onProgress('Lectura de filas terminada',1);return {people:relevant,warnings,diagnostics:{readerVersion:READER_VERSION,sections:layout.sections.length,rows:allRows.length,scales:layout.sections.map(s=>s.anchors?.map(a=>({time:a.time,x:a.x}))||[]),alignment:{a:alignment.a,b:alignment.b,score:alignment.score},amCandidates:amRows.length,amDetails:amRows.map(a=>({section:a.person.sourceRow?.sectionIndex,row:a.person.sourceRow?.rowIndex,cell:a.cell,shape:Boolean(a.shapeConfirmed),ocr:Boolean(a.ocrConfirmed),text:a.ocrText||''})),amConfirmed:amRows.filter(a=>a.shapeConfirmed||a.ocrConfirmed).length,detectedCashiers:relevant.length,unnamedCashiers:relevant.filter(p=>p.name.startsWith('Nombre pendiente')).length,layoutWarnings:layout.warnings.length,sectionKinds:layout.sections.map(s=>s.labelKind?(s.labelInferred?s.labelKind+'(posicion)':s.labelKind):'sin-confirmar'),excludedUntouchable:excluded.length,duplicateNames:relevant.filter(p=>p.duplicateName).length,isolatedCash:relevant.filter(p=>p.isolatedCash).length,quality:quality.metrics,skippedPasses},date};
}
export function detectHourAnchors(img,section){
  const hits=[];for(let x=section.left;x<=section.right;x++){const y0=section.path[x],bg=Math.max(mean(pixel(img,x,y0-25,2,1)),mean(pixel(img,x,y0+10,2,1)));let count=0;for(let dy=-19;dy<=-3;dy++){const y=Math.round(y0+dy),i=(y*img.width+x)*4,r=img.data[i],g=img.data[i+1],b=img.data[i+2];if((r+g+b)/3<bg-24&&Math.max(r,g,b)-Math.min(r,g,b)<35)count++;}hits.push(count>=1);}
  const groups=[];let start=-1,last=-1;for(let i=0;i<=hits.length+2;i++){if(hits[i]){if(start<0)start=i;last=i;}else if(start>=0&&i-last>2){if(last-start>=1&&last-start<section.step*.9)groups.push({left:section.left+start,right:section.left+last,width:last-start+1});start=-1;}}
  const slots=new Map();for(const g of groups){const hour=Math.round((g.left-section.left-section.step*.17)/(section.step*2))+5;if(hour<5||hour>24)continue;const expected=section.left+(hour-5)*section.step*2;if(Math.abs(g.left-expected)>section.step*.8)continue;const old=slots.get(hour);if(!old||Math.abs(g.left-expected)<Math.abs(old.left-expected))slots.set(hour,g);}
  const first=slots.get(5),pad=first?Math.max(0,Math.min(section.step*.35,first.left-section.left)):section.step*.12;const anchors=[...slots.entries()].map(([hour,g])=>({time:hour*60,x:g.left-pad})).sort((a,b)=>a.time-b.time);return anchors.length>=8?anchors:[];
}

// Compare downscaled pixels rather than file names: two exports of the same
// photo can have different encodings. Require both brightness and structure.
export function nearDuplicateMot(a,b){
  if(a.length!==b.length||a.length<64)return false;
  const n=a.length,ma=a.reduce((s,v)=>s+v,0)/n,mb=b.reduce((s,v)=>s+v,0)/n;
  let varianceA=0,varianceB=0,covariance=0,difference=0;
  for(let i=0;i<n;i++){
    const x=a[i]-ma,y=b[i]-mb;
    varianceA+=x*x;varianceB+=y*y;covariance+=x*y;difference+=Math.abs(a[i]-b[i]);
  }
  return varianceA>n*64&&varianceB>n*64&&difference/n<9&&covariance/Math.sqrt(varianceA*varianceB)>.96;
}
