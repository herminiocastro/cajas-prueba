import {buildPDF} from './pdf.js';
import {rememberName,confirmedName} from './name-memory.js';
import {readMotPhoto,timeX,namePatch,READER_VERSION,nearDuplicateMot,assessPhotoQuality,readerCanvasSize,safeCropRect} from './mot-reader.js';
import {OPEN,CLOSE,STEP,slots,clock,STATES,LABELS,extractRows,gridAt,classify,sampleCell,totalMinutes,buildSchedule,validateProject,DEFAULT_BOXES,upgradeProject,halfHourBlocks,SHIFT_PRESETS,shiftRange,rankPeople,personRanges,minute,duplicateNameGroups,renumberPendingNames} from './engine.js';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let photos={},selected=null,worker=null,calClicks=null,busy=false,result=null;
const photoLoads={front:0,back:0};
let nameMemory={};try{const saved=JSON.parse(localStorage.getItem('cajas-prueba-nombres-v1')||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))nameMemory=saved;}catch{}
let project={schema:1,date:localDate(),store:'',people:[],rulesVersion:2,boxes:[...DEFAULT_BOXES],firstId:'',demand:null,demo:false,shift:'morning',shiftStart:540,shiftEnd:870,adjustments:[]};
function localDate(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function toast(s){$('toast').textContent=s;$('toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').style.display='none',4500);}
function persist(){try{localStorage.setItem('cajas-prueba-v1',JSON.stringify(project));}catch{toast('No se ha podido guardar en este dispositivo. Descarga el proyecto para conservarlo.');}}
function step(n){if(n>1&&!project.people.length){toast('Primero analiza las fotos o abre el ejemplo.');return;}if(n===3){generate();return;}for(let i=1;i<=3;i++){$(`step${i}`).hidden=i!==n;document.querySelector(`[data-step="${i}"]`).classList.toggle('selected',i===n);}if(n===2){renderPeople();$('legacyCalibration').hidden=project.readerVersion>=3;}window.scrollTo(0,0);}
function displayResult(){window.scrollTo(0,0);for(let i=1;i<=3;i++){$(`step${i}`).hidden=i!==3;document.querySelector(`[data-step="${i}"]`).classList.toggle('selected',i===3);}}
document.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>step(Number(b.dataset.step)));
$('date').value=project.date;$('date').onchange=()=>{project.date=$('date').value;persist();};
$('help').onclick=()=>$('helpDialog').showModal();$('closeHelp').onclick=()=>$('helpDialog').close();
function previewPhoto(key){
  $(key+'Preview').src=photos[key].canvas.toDataURL('image/jpeg',.8);
  $(key+'Preview').hidden=false;$(key+'Label').classList.add('has-image');
  $(key+'Rotate').disabled=busy;$(key+'Rotate').hidden=false;
  $('analyze').disabled=!photos.front||!photos.back||busy;
}
function rotatePhoto(canvas){
  const next=document.createElement('canvas');next.width=canvas.height;next.height=canvas.width;
  const context=next.getContext('2d',{willReadFrequently:true});
  context.translate(next.width,0);context.rotate(Math.PI/2);context.drawImage(canvas,0,0);
  return next;
}
function photoPixels(canvas){
  const small=document.createElement('canvas');small.width=64;small.height=64;
  const c=small.getContext('2d',{willReadFrequently:true});c.imageSmoothingQuality='high';c.drawImage(canvas,0,0,64,64);
  const rgba=c.getImageData(0,0,64,64).data;
  return Array.from({length:4096},(_,i)=>(rgba[4*i]+rgba[4*i+1]+rgba[4*i+2])/3);
}
for(const key of ['front','back']){
  $(key+'Rotate').onclick=()=>{
    if(busy||!photos[key])return;
    const rotated=rotatePhoto(photos[key].canvas);
    photos[key]={...photos[key],canvas:rotated,layout:null,raw:null};
    previewPhoto(key);
    if(project.people.length)toast('Foto girada. Vuelve a analizar para actualizar los tramos.');
  };
  $(key).onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    const load=++photoLoads[key];
    let url;
    try{
      if(file.type==='application/pdf'||/\.pdf$/i.test(file.name))throw new Error('El PDF no se puede leer todavía. Exporta el escaneo como imagen en color (JPG o PNG) y súbelo así.');
      if(file.size>30*1024*1024)throw new Error('La foto supera 30 MB. Elige una copia de menor tamaño.');
      url=URL.createObjectURL(file);const image=new Image();image.src=url;await image.decode();
      if(load!==photoLoads[key]||busy)return;
      const size=readerCanvasSize(image.width,image.height);
      const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      // Stepwise halving keeps thin scale lines and name strokes that a
      // single low-quality Safari downscale from a full-size phone photo
      // would alias away before the reader ever sees them.
      let source=image,sourceWidth=image.width,sourceHeight=image.height;
      while(sourceWidth>size.width*2||sourceHeight>size.height*2){
        const half=document.createElement('canvas');half.width=Math.max(size.width,Math.round(sourceWidth/2));half.height=Math.max(size.height,Math.round(sourceHeight/2));
        const halfCtx=half.getContext('2d');halfCtx.imageSmoothingEnabled=true;halfCtx.imageSmoothingQuality='high';halfCtx.drawImage(source,0,0,half.width,half.height);
        source=half;sourceWidth=half.width;sourceHeight=half.height;
      }
      if(size.landscape){ctx.translate(canvas.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(source,0,0,canvas.height,canvas.width);}else ctx.drawImage(source,0,0,canvas.width,canvas.height);
      const quality=assessPhotoQuality(ctx.getImageData(0,0,canvas.width,canvas.height));
      photos[key]={id:key,canvas,qualityWarnings:quality.warnings};
      previewPhoto(key);
      const qualityBox=$(key+'Quality');if(qualityBox){qualityBox.textContent=quality.warnings.join(' ');qualityBox.hidden=!quality.warnings.length;}
      if(quality.warnings.length)toast(quality.warnings[0]);
      if(project.people.length)toast('Foto cambiada. Vuelve a analizar para actualizar los tramos.');
    }catch(err){if(load===photoLoads[key])toast(`No se ha podido abrir la foto. ${err.message}`);}
    finally{if(url)URL.revokeObjectURL(url);}
  };
}
function progress(text,n){$('progressBox').hidden=false;$('progressText').textContent=text;$('progress').value=n;$('progressPercent').textContent=`${Math.round(n)} %`;}
function tsvLines(tsv,transform={scale:1,x:0,y:0},individual=false){
  const lines=new Map();for(const l of (tsv||'').split('\n').slice(1)){const a=l.split('\t');if(a.length<12||a[0]!=='5'||!a.slice(11).join('\t').trim())continue;const key=a.slice(1,individual?6:5).join('-'),x=Number(a[6])/transform.scale+transform.x,y=Number(a[7])/transform.scale+transform.y,w=Number(a[8])/transform.scale,h=Number(a[9])/transform.scale,word=a.slice(11).join('\t');
    const prev=lines.get(key);if(prev){prev.text+=' '+word;prev.bbox.x1=Math.max(prev.bbox.x1,x+w);prev.bbox.y1=Math.max(prev.bbox.y1,y+h);prev.confidence=Math.min(prev.confidence,Number(a[10]));}else lines.set(key,{text:word,bbox:{x0:x,y0:y,x1:x+w,y1:y+h},confidence:Number(a[10])});
  }return [...lines.values()];
}
function textCrop(photo){
  const rect=safeCropRect(photo.canvas,photo.canvas.width*.055,photo.canvas.height*.085,photo.canvas.width*.15,photo.canvas.height*.85),scale=4;
  const c=document.createElement('canvas');c.width=Math.max(1,rect.width*scale);c.height=Math.max(1,rect.height*scale);const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(photo.canvas,rect.x,rect.y,rect.width,rect.height,0,0,c.width,c.height);
  const im=ctx.getImageData(0,0,c.width,c.height),hist=new Uint32Array(256);for(let i=0;i<im.data.length;i+=4){const v=Math.round((im.data[i]+im.data[i+1]+im.data[i+2])/3);hist[v]++;}
  const total=c.width*c.height;let sum=0,lo=0,hi=255;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=total*.015){lo=i;break;}}sum=0;for(let i=255;i>=0;i--){sum+=hist[i];if(sum>=total*.015){hi=i;break;}}
  for(let i=0;i<im.data.length;i+=4){const v=(im.data[i]+im.data[i+1]+im.data[i+2])/3,q=Math.max(0,Math.min(255,(v-lo)*255/(hi-lo||1)));im.data[i]=im.data[i+1]=im.data[i+2]=q;}ctx.putImageData(im,0,0);return {canvas:c,transform:{scale,x:rect.x,y:rect.y}};
}
async function getWorker(){if(worker)return worker;if(!window.Tesseract)throw new Error('No se ha cargado el lector local. Recarga la página.');const root=new URL('vendor/',location.href).href;worker=await Tesseract.createWorker('spa',1,{workerPath:root+'worker.min.js',corePath:root,langPath:root,gzip:false,logger:m=>{if(m.status==='loading language traineddata')progress('Cargando lector local por primera vez…',5);}});return worker;}
async function analyze(){if(busy||!photos.front||!photos.back)return;
  if(nearDuplicateMot(photoPixels(photos.front.canvas),photoPixels(photos.back.canvas))){
    const message='Las fotos son demasiado parecidas. Comprueba que has subido el anverso y el reverso, no dos fotos de la misma cara.';
    progress(message,0);toast(message);return;
  }
  if(project.people.length&&!confirm('Se sustituirá la lista actual por una nueva lectura. ¿Continuar?'))return;busy=true;$('analyze').disabled=true;$('demo').disabled=true;$('front').disabled=true;$('back').disabled=true;$('frontRotate').disabled=true;$('backRotate').disabled=true;
  try{progress('Preparando lector local…',2);const w=await getWorker(),people=[];
    const reports=[],readerWarnings=[],analyzed={};let date=null;
    for(const [index,key] of ['front','back'].entries()){
      const p={...photos[key]},reading=await readMotPhoto(p,w,{onProgress:(message,fraction)=>progress(`${key==='front'?'Delante':'Atrás'} · ${message}`,5+index*45+fraction*45)});
      for(const person of reading.people){person.ocrName??=person.name;const confirmed=confirmedName(nameMemory,person.ocrName);if(confirmed){person.name=confirmed;person.nameUncertain=false;}}
      people.push(...reading.people);reports.push(reading.diagnostics);readerWarnings.push(...reading.warnings);
      analyzed[key]=p;if(reading.date)date=reading.date;
    }
    renumberPendingNames(people);
    if(reports.some(r=>r.detectedCashiers===0))readerWarnings.push('Una de las caras no ha dado ningún cajero. Probablemente la foto está recortada o no se ve la hoja completa: repítela antes de fiarte de la lista.');
    for(const group of duplicateNameGroups(people)){for(const person of group)person.duplicateName=true;readerWarnings.push('Hay un nombre repetido entre las dos caras con caja a la misma hora. Comprueba si es la misma persona leída dos veces.');}
    if(!people.length)throw new Error('No se han podido detectar filas con suficiente claridad. Prueba fotos más nítidas o abre el ejemplo y añade los datos para ensayar el organizador.');
    photos=analyzed;if(date){project.date=date;$('date').value=date;}
    project.readerVersion=READER_VERSION;project.readerDiagnostics=reports;project.readerWarnings=readerWarnings;
    project.people=people;project.demo=false;project.firstId='';project.adjustments=[];selected=people[0]?.id;progress(`Lectura terminada: ${people.length} personas propuestas. Revisa cada fila.`,100);persist();
    step(2);toast('Lectura experimental terminada. Comprueba también si falta alguna persona.');
  }catch(e){const message=e?.message||'No se ha podido iniciar el lector. Recarga la página y vuelve a analizar las fotos.';progress(`Lectura no completada. ${message}`,0);toast(message);if(worker){await worker.terminate().catch(()=>{});worker=null;}}
  finally{busy=false;$('analyze').disabled=!photos.front||!photos.back;$('demo').disabled=false;$('front').disabled=false;$('back').disabled=false;$('frontRotate').disabled=false;$('backRotate').disabled=false;}
}
$('analyze').onclick=analyze;
function rangeKey(){const r=shiftRange(project);return `${r.start}-${r.end}`;}
function isReviewed(p){return p.reviewed||p.reviewedRanges?.includes(rangeKey());}
function relevantPeople(){const r=shiftRange(project);return project.people.filter(p=>p.states.some((s,i)=>slots[i]>=r.start&&slots[i]<r.end&&['caja','descanso','duda'].includes(s)));}
function needsReadingCheck(p,r){
  const states=p.states.filter((_,i)=>slots[i]>=r.start&&slots[i]<r.end);
  return p.nameUncertain||p.duplicateName||p.isolatedCash||p.sectionKind==='fruta'||(p.sectionKind!==undefined&&!p.sectionReliable&&states.includes('caja'))||states.includes('duda')||
    (states.includes('caja')&&!p.states.includes('descanso'));
}
function renderSummary(){
  const r=shiftRange(project),people=rankPeople(relevantPeople(),project.firstId,r.start,r.end);
  const ranges=(p,state)=>personRanges(p,state,r.start,r.end).map(t=>`${clock(t.start)}–${clock(t.end)}`).join(', ');
  const checks=people.filter(p=>!isReviewed(p)&&needsReadingCheck(p,r)).length;
  const sectionsMissed=project.readerDiagnostics?.some(d=>d.layoutWarnings);
  $('readingSummary').innerHTML=`${!project.demo&&project.readerVersion!==READER_VERSION?'<p class="warning-box">Esta sesión conserva una lectura anterior. Vuelve a subir y analizar las dos fotos para aplicar el lector corregido.</p>':''}<h3>${esc(r.label)} · ${clock(r.start)}–${clock(r.end)}</h3><p class="caption">${people.length} personas con caja, descanso o lectura pendiente en este turno. Las horas iniciales del turno son ajustables arriba.</p>${sectionsMissed?'<p class="warning-box">No se han podido asociar todas las filas a su nombre. Comprueba si falta alguien.</p>':''}${checks?`<p class="warning-box">${checks} ${checks===1?'fila con dudas. Empieza por esa.':'filas con dudas. Empieza por esas.'}</p>`:''}${project.readerWarnings?.length?`<div class="warning-box"><b>Avisos de la lectura</b><ul>${[...new Set(project.readerWarnings)].slice(0,10).map(w=>`<li>${esc(w)}</li>`).join('')}</ul></div>`:''}${people.length?`<ol class="summary-list">${people.map(p=>`<li class="${!isReviewed(p)&&needsReadingCheck(p,r)?'summary-check':''}"><div><button type="button" class="summary-edit" data-edit-person="${esc(p.id)}" aria-label="Revisar ${esc(p.name)}">${esc(p.name)}</button>${p.nameUncertain?`<small class="warning-text">Nombre por comprobar${p.ocrName?` · lectura OCR: ${esc(p.ocrName)}`:''}</small>`:''}${p.duplicateName?'<small class="warning-text">Nombre repetido: comprueba si es la misma persona</small>':''}${p.isolatedCash?'<small class="warning-text">Una sola casilla de caja: comprueba esa media hora</small>':''}${p.sectionKind==='fruta'?'<small class="warning-text">Fruta y Verdura: normalmente no sale a caja</small>':''}<small>${(totalMinutes(p,r.start,r.end)/60).toLocaleString('es')} h de caja</small></div><div><span class="summary-label">Caja</span>${esc(ranges(p,'caja')||'Sin tramo confirmado')}${ranges(p,'duda')?`<small class="warning-text">Por leer: ${esc(ranges(p,'duda'))}</small>`:''}</div><div><span class="summary-label">Descanso</span>${esc(ranges(p,'descanso')||(p.states.includes('descanso')?'Fuera del tramo seleccionado':'No detectado · comprobar foto'))}</div></li>`).join('')}</ol>`:'<p>No se han detectado tramos de caja en estas horas. Revisa el turno o la lectura.</p>'}<p class="warning-text">Lectura automática en pruebas: contrasta este resumen con las fotos.</p><label class="check"><input type="checkbox" id="confirmReading" ${people.length&&people.every(isReviewed)?'checked':''} ${people.length?'':'disabled'}> He comprobado los datos de este turno con las fotos</label>`;
  for(const button of $('readingSummary').querySelectorAll('[data-edit-person]')){
    button.onclick=()=>{
      selected=button.dataset.editPerson;$('corrections').open=true;renderPeople();
      $('personEditor').scrollIntoView({block:'start'});$('personName').focus({preventScroll:true});
    };
  }
  $('confirmReading').onchange=e=>{for(const p of people){p.reviewedRanges=(p.reviewedRanges||[]).filter(k=>k!==rangeKey());if(p.reviewedRanges.length>=100)p.reviewedRanges.shift();if(e.target.checked)p.reviewedRanges.push(rangeKey());else p.reviewed=false;}persist();};
}
function syncShift(){const r=shiftRange(project);$('shift').value=project.shift||'day';$('shiftReview').value=project.shift||'day';$('shiftStart').value=clock(r.start);$('shiftEnd').value=clock(r.end);}
function chooseShift(value){const r=SHIFT_PRESETS[value];project.shift=value;project.shiftStart=r.start;project.shiftEnd=r.end;syncShift();persist();if(project.people.length)renderPeople();}
$('shift').onchange=()=>chooseShift($('shift').value);$('shiftReview').onchange=()=>chooseShift($('shiftReview').value);
for(const id of ['shiftStart','shiftEnd'])$(id).onchange=()=>{const start=minute($('shiftStart').value),end=minute($('shiftEnd').value);if(!Number.isInteger(start)||!Number.isInteger(end)||start<OPEN||end>CLOSE||start>=end||start%STEP||end%STEP){toast('Elige horas de media en media, entre 09:00 y 21:30, con el final después del inicio.');syncShift();return;}project.shiftStart=start;project.shiftEnd=end;persist();renderPeople();};
function renderPeople(){
  renderSummary();
  $('count').textContent=project.people.length?`· ${project.people.length}`:'';$('peopleCount').textContent=project.people.length;
  if(!project.people.some(p=>p.id===selected))selected=project.people[0]?.id;
  $('people').innerHTML=project.people.map(p=>`<button class="person-item ${p.id===selected?'active':''}" data-id="${esc(p.id)}"><strong>${p.reviewed?'✓ ':''}${esc(p.name)}</strong><small>${(totalMinutes(p)/60).toLocaleString('es')} h de caja · ${p.reviewed?'revisado':'por revisar'}${p.id===project.firstId?' · primero':''}</small></button>`).join('');
  $('people').querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>{selected=b.dataset.id;renderPeople();});
  $('firstSelect').innerHTML='<option value="">Automático · más horas de caja</option>'+project.people.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');$('firstSelect').value=project.firstId;
  renderEditor();
}
function current(){return project.people.find(p=>p.id===selected);}
function renderEditor(){const p=current();$('emptyEditor').hidden=!!p;$('personEditor').hidden=!p;if(!p)return;
  $('personName').value=p.nameUncertain&&p.ocrName?p.ocrName:p.name;$('useSuggestion').hidden=!(p.nameUncertain&&p.ocrName);$('personBox').value=p.box||'';$('personHours').textContent=`${(totalMinutes(p)/60).toLocaleString('es')} horas asignadas a caja`;$('reviewed').checked=p.reviewed;$('breakKind').value=p.breakKind||'';
  $('firstPerson').textContent=p.id===project.firstId?'✓ Primer cajero':'Hacer primer cajero';
  const range=shiftRange(project),firstSlot=slots.indexOf(range.start);
  const suspect=p.states.findIndex((state,i)=>state==='duda'&&slots[i]>=range.start&&slots[i]<range.end);
  const editSlot=suspect>=0?suspect:Math.max(0,firstSlot);
  $('rangeStart').innerHTML=slots.map((t,i)=>`<option value="${i}">${clock(t)}</option>`).join('');$('rangeEnd').innerHTML=slots.map((t,i)=>`<option value="${i+1}">${clock(t+30)}</option>`).join('');$('rangeStart').value=editSlot;$('rangeEnd').value=editSlot+1;
  $('breakWarning').textContent=[p.nameUncertain?`Nombre sin confirmar${p.ocrName?`: la lectura OCR propone «${p.ocrName}», pero puede estar inventada`:''}. Escríbelo tal como aparece en la foto.`:'',p.duplicateName?'Este nombre aparece repetido: comprueba si es la misma persona leída dos veces.':'',p.isolatedCash?'Solo tiene una casilla de caja: comprueba esa media hora en la foto.':'',p.sectionKind==='fruta'?'Es de Fruta y Verdura, que normalmente no sale a caja: compruébalo.':'',p.states.includes('descanso')?'Comprueba que cada descanso coincide con su casilla AM del MOT.':'No se ha localizado un descanso. Comprueba el MOT y márcalo si corresponde.'].filter(Boolean).join(' ');
  const photo=photos[p.source];$('sourceWrap').hidden=!photo||Boolean(p.sourceRow&&!photo.layout);if(!$('sourceWrap').hidden)drawSource(p,photo);
}
function drawSource(p,photo){
  if(p.sourceRow&&photo.layout){const section=photo.layout.sections[p.sourceRow.sectionIndex],row=section?.rows[p.sourceRow.rowIndex];if(!row)return;const canvas=$('sourceCrop'),ctx=canvas.getContext('2d');canvas.width=Math.max(1,photo.canvas.width);canvas.height=68;ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);for(let x=Math.max(0,Math.floor(section.left));x<Math.min(canvas.width,Math.ceil(section.right));x++){const rect=safeCropRect(photo.canvas,x,(section.path[x]||0)+row.offset-12,1,24);ctx.drawImage(photo.canvas,rect.x,rect.y,rect.width,rect.height,x,28,1,30);}ctx.font='11px sans-serif';ctx.fillStyle='#31533c';for(let t=540;t<=1260;t+=60)ctx.fillText(clock(t),timeX(section,t),17);const patch=namePatch(photo.raw,row.circle,photo.nameAlignment);
  const printed=document.createElement('canvas');printed.width=patch.width;printed.height=patch.height;
  printed.getContext('2d').putImageData(new ImageData(patch.data,patch.width,patch.height),0,0);
  ctx.drawImage(printed,5,28,Math.max(1,section.left-10),30);return;}
const c=$('sourceCrop'),ctx=c.getContext('2d'),h=Math.max(55,photo.canvas.height*.038),rect=safeCropRect(photo.canvas,0,(p.sourceY||0)-h/2,photo.canvas.width,h);c.width=Math.max(1,photo.canvas.width);c.height=Math.round(h)+28;ctx.fillStyle='#edf2e7';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(photo.canvas,rect.x,rect.y,rect.width,rect.height,0,28,c.width,h);ctx.font=`${Math.max(10,photo.canvas.width*.01)}px sans-serif`;ctx.fillStyle='#31533c';const grid=p.grid||gridAt(photo,p.sourceY);for(let t=540;t<=1260;t+=60){const x=grid.x5+(t-300)/30*grid.step;ctx.fillText(clock(t),x,18);ctx.fillStyle='#a34f39';ctx.fillRect(x,25,1,h);ctx.fillStyle='#31533c';}}
$('personName').onchange=()=>{const p=current();if(!p)return;const name=$('personName').value.trim();if(!name)return;p.ocrName??=p.name;nameMemory=rememberName(nameMemory,p.ocrName,name);try{localStorage.setItem('cajas-prueba-nombres-v1',JSON.stringify(nameMemory));}catch{toast('No se ha podido recordar el nombre en este dispositivo.');}p.name=name;p.nameUncertain=false;p.reviewed=false;p.reviewedRanges=[];persist();renderPeople();};
$('useSuggestion').onclick=()=>{const p=current();if(!p||!p.ocrName)return;p.name=p.ocrName;p.nameUncertain=false;p.reviewed=false;p.reviewedRanges=[];persist();renderPeople();toast('Nombre confirmado. Se recordará en este dispositivo.');};
$('personBox').onchange=()=>{const p=current(),v=$('personBox').value;if(v&&(!Number.isInteger(Number(v))||Number(v)<1||Number(v)>99)){toast('Usa un número de caja entre 1 y 99.');return;}p.box=v?Number(v):'';persist();};
$('reviewed').onchange=()=>{current().reviewed=$('reviewed').checked;current().reviewedRanges=[];persist();renderPeople();};$('breakKind').onchange=()=>{current().breakKind=$('breakKind').value;current().reviewed=false;current().reviewedRanges=[];persist();renderSummary();};
$('firstPerson').onclick=()=>{project.firstId=project.firstId===selected?'':selected;persist();renderPeople();};$('firstSelect').onchange=()=>{project.firstId=$('firstSelect').value;persist();renderPeople();};
$('removePerson').onclick=()=>{const p=current();if(!p||!confirm(`¿Eliminar a ${p.name} de esta lista?`))return;project.people=project.people.filter(a=>a.id!==p.id);project.adjustments=(project.adjustments||[]).filter(a=>a.personId!==p.id&&a.otherId!==p.id);if(project.firstId===p.id)project.firstId='';persist();renderPeople();};
$('rangeStart').onchange=()=>{if(Number($('rangeEnd').value)<=Number($('rangeStart').value))$('rangeEnd').value=Number($('rangeStart').value)+1;};
$('applyRange').onclick=()=>{const p=current(),a=Number($('rangeStart').value),b=Number($('rangeEnd').value);if(b<=a){toast('La hora final debe ser posterior a la inicial.');return;}for(let i=a;i<b;i++)p.states[i]=$('paintState').value;p.reviewed=false;p.reviewedRanges=[];persist();renderPeople();};
$('addPerson').onclick=()=>{const p={id:crypto.randomUUID(),name:'Nombre pendiente',source:null,states:slots.map(()=>'fuera'),reviewed:false,box:'',confidence:0,priority:0};project.people.push(p);selected=p.id;persist();renderPeople();$('personName').focus();$('personName').select();};
$('boxes').onchange=()=>{const a=$('boxes').value.split(',').map(s=>Number(s.trim()));if(!a.length||a.some(x=>!Number.isInteger(x)||x<1||x>99)||new Set(a).size!==a.length){toast('Indica números de caja distintos, del 1 al 99, separados por comas.');$('boxes').value=project.boxes.join(', ');return;}project.boxes=a;persist();};
$('demand').onchange=()=>{const s=$('demand').value.trim();if(!s){project.demand=null;persist();return;}const a=s.split(',').map(n=>n.trim()===''?null:Number(n));if(a.length!==slots.length||a.some(n=>n!==null&&(!Number.isInteger(n)||n<0||n>40))){toast('Indica exactamente 25 cifras, una por media hora, o deja el campo vacío.');return;}project.demand=a;persist();};
function generate(){if(!project.people.length){toast('Todavía no hay cajeros en la lista.');return;}const range=shiftRange(project);result=buildSchedule(project.people,project.boxes,project.firstId,project.demand,{...range,adjustments:project.adjustments||[]});result.label=range.label;result.blocks=halfHourBlocks(result.blocks);const unreviewed=relevantPeople().filter(p=>!isReviewed(p)),issues=[...result.issues.map(i=>i.text)];if(unreviewed.length)issues.unshift(`${unreviewed.length} personas pendientes de contrastar con el MOT.`);
  if(project.readerDiagnostics?.some(d=>d.layoutWarnings)&&unreviewed.length)issues.unshift('Comprueba si falta alguna fila que el lector no pudo situar.');
  if(!project.demo&&project.readerVersion!==READER_VERSION)issues.unshift('Lectura antigua: vuelve a analizar las dos fotos con el lector corregido.');
  if(relevantPeople().some(p=>p.nameUncertain&&!isReviewed(p)))issues.unshift('Hay nombres con lecturas distintas pendientes de comprobar.');
  if(relevantPeople().some(p=>p.name.startsWith('Nombre pendiente')))issues.unshift('Hay personas sin nombre confirmado.');
  if(relevantPeople().some(p=>p.duplicateName&&!isReviewed(p)))issues.unshift('Hay un nombre repetido pendiente de comprobar.');
  if(relevantPeople().some(p=>p.isolatedCash&&!isReviewed(p)))issues.unshift('Hay una fila con una sola casilla de caja pendiente de comprobar.');
  result.provisional=issues.length>0;
  if(issues.length)$('resultWarnings').innerHTML=`<div class="warning-box"><b>Hoja provisional · ${issues.length} comprobaciones pendientes</b><ul>${issues.slice(0,8).map(t=>`<li>${esc(t)}</li>`).join('')}</ul>${issues.length>8?'<small>Hay más casillas dudosas; revísalas en el paso 2.</small>':''}</div>`;else $('resultWarnings').innerHTML='';
  const date=project.date?new Date(project.date+'T12:00:00').toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}):'Fecha pendiente';
  $('sheet').innerHTML=`${project.demo?'<div class="demo-tag">Ejemplo ficticio · no es un horario real</div>':''}${issues.length?'<div class="warning-print">PROVISIONAL · Lectura pendiente de revisión. No usar sin comprobar el MOT.</div>':''}<header class="sheet-header"><div><h2>Lista de cajas</h2><p>${esc(date)} · ${esc(range.label)} · ${clock(range.start)}–${clock(range.end)}</p></div><span>Cajas prueba</span></header><div class="sheet-columns">${result.blocks.map(b=>`<div class="sheet-block"><div class="hour">${clock(b.start)}–${clock(b.end)}<span class="cash-count" aria-label="${b.members.length} cajeros">${b.members.length}</span></div><div class="block-content"><div class="members">${b.members.length?b.members.map(m=>`<span>${esc(m.name)}<sup class="box-number">${m.box??'?'}</sup></span>`).join(' '):'<span class="empty-slot">Sin cajeros asignados en la lectura</span>'}${b.uncertain.length?`<div class="warning-text">Revisar: ${b.uncertain.map(esc).join(', ')}</div>`:''}</div><div class="breaks">${b.breaks.length||b.sp?.length?'<b class="rest-title">Descansos</b>':''}${[...b.breaks,...(b.sp||[])].map(r=>`<div><b>${r.kind}</b> ${esc(r.name)}</div>`).join('')}</div></div></div>`).join('')}</div><p class="sheet-foot">Traslado de los tramos revisados del MOT · Horario ${clock(range.start)}–${clock(range.end)} · ${issues.length?'Pendiente de comprobación':'Revisado por quien prepara la hoja'}</p>`;
  renderChanges();persist();displayResult();
}
$('generate').onclick=generate;$('editAgain').onclick=()=>step(2);$('print').onclick=()=>{if(result?.provisional&&!confirm('La hoja tiene personas sin revisar. Se imprimirá marcada como PROVISIONAL. ¿Continuar?'))return;window.print();};
function plainText(){if(!result)return '';return `LISTA DE CAJAS · ${project.date} · ${result.label} · ${clock(result.start)}–${clock(result.end)}${project.demo?' · EJEMPLO FICTICIO':''}\n`+result.blocks.map(b=>`${clock(b.start)}-${clock(b.end)} (${b.members.length})\n${b.members.map(p=>p.name+' '+(p.box??'?')).join(' · ')}${b.breaks.length||b.sp?.length?' | '+[...b.breaks,...(b.sp||[])].map(r=>r.kind+': '+r.name).join(' · '):''}${b.uncertain.length?'\nREVISAR: '+b.uncertain.join(', '):''}`).join('\n\n');}
$('copy').onclick=async()=>{const text=(result?.provisional?'PROVISIONAL · Pendiente de revisión\n':'')+plainText();try{await navigator.clipboard.writeText(text);toast('Lista copiada.');}catch{download('lista-cajas.txt',text,'text/plain');}};
function download(name,content,type='application/json'){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([content],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);}
$('saveProject').onclick=()=>download(`cajas-${project.date||'proyecto'}.json`,JSON.stringify(project,null,2));
$('openProject').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>2000000)throw new Error('El archivo es demasiado grande.');const next=upgradeProject(JSON.parse(await file.text()));if(project.people.length&&!confirm('Se sustituirá la sesión actual. ¿Continuar?'))return;project=next;selected=null;clearPhotos();syncForm();persist();step(2);toast('Proyecto abierto. Las fotos no se guardan en el proyecto.');}catch(e){toast(e.message);}finally{e.target.value='';}};
function clearPhotos(){
  photos={};
  for(const key of ['front','back']){
    photoLoads[key]++;$(key).value='';$(key+'Preview').hidden=true;$(key+'Preview').removeAttribute('src');
    $(key+'Label').classList.remove('has-image');$(key+'Rotate').hidden=true;
  }
  $('analyze').disabled=true;
}
function syncForm(){syncShift();$('date').value=project.date||'';$('boxes').value=project.boxes.join(', ');$('demand').value=project.demand?project.demand.map(n=>n??'').join(', '):'';}
$('exportFeedback').onclick=()=>{download(`prueba-organizador-cajas-${project.date}.json`,JSON.stringify({version:'0.3.0',readerVersion:project.readerVersion||1,readerDiagnostics:project.readerDiagnostics||[],date:project.date,photoCount:Object.keys(photos).length,detectedPeople:project.people.length,reviewed:project.people.filter(p=>p.reviewed).length,unknownCells:project.people.reduce((a,p)=>a+p.states.filter(s=>s==='duda').length,0),unlocatedBreaks:project.people.filter(p=>!p.states.includes('descanso')).length,issues:result?.issues.map(x=>({time:clock(slots[x.i]),type:x.text.startsWith('Caja')?'duplicate-box':x.text.startsWith('Faltan')?'missing-box':x.text.startsWith('Revisar')?'unknown-cell':'demand-mismatch'}))||[],notes:'Añade aquí qué falló, sin incluir nombres ni fotos.'},null,2));toast('Informe sin nombres ni fotos descargado. Puedes añadir tus observaciones.');};
$('reset').onclick=()=>{if(!confirm('¿Borrar nombres, horarios, fotos y correcciones de nombres guardadas en este dispositivo? Los archivos ya descargados se conservan.'))return;localStorage.removeItem('cajas-prueba-v1');localStorage.removeItem('cajas-prueba-nombres-v1');location.reload();};
$('demo').onclick=()=>{if(project.people.length&&!confirm('¿Sustituir la sesión actual por un ejemplo ficticio?'))return;
  const make=(name,ranges,box='')=>{const states=slots.map(()=>'fuera');for(const [start,end,state]of ranges)for(let i=0;i<slots.length;i++)if(slots[i]>=start&&slots[i]<end)states[i]=state;return {id:crypto.randomUUID(),name,states,box,reviewed:false,priority:0,confidence:100};};
  project={schema:1,date:localDate(),store:'Tienda de ejemplo',demo:true,shift:project.shift||'morning',shiftStart:shiftRange(project).start,shiftEnd:shiftRange(project).end,adjustments:[],firstId:'',rulesVersion:2,boxes:[...DEFAULT_BOXES],demand:null,people:[make('Persona A',[[540,600,'caja'],[600,630,'descanso'],[630,870,'caja']]),make('Persona B',[[540,630,'caja'],[630,660,'descanso'],[660,870,'caja']]),make('Persona C',[[570,660,'caja'],[660,690,'descanso'],[690,870,'caja']]),make('Persona D',[[810,1020,'caja'],[1020,1050,'descanso'],[1050,1290,'caja']]),make('Persona E',[[810,1050,'caja'],[1050,1080,'descanso'],[1080,1290,'caja']]),make('Persona F',[[960,1110,'caja'],[1110,1140,'descanso'],[1140,1290,'caja']])]};clearPhotos();selected=null;syncForm();persist();step(2);toast('Ejemplo ficticio abierto. Elige el turno y genera la hoja.');};
$('beginCalibration').onclick=()=>{const p=photos[$('calPhoto').value];if(!p){toast('Carga esa foto primero.');return;}calClicks=[];const c=$('calCanvas');c.hidden=false;c.width=p.canvas.width;c.height=p.canvas.height;c.getContext('2d').drawImage(p.canvas,0,0);$('calStatus').textContent='1 de 2: pulsa en el inicio de las 05:00 de una escala horaria.';};
$('calCanvas').onclick=e=>{if(!calClicks)return;const c=$('calCanvas'),r=c.getBoundingClientRect(),point={x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};calClicks.push(point);const ctx=c.getContext('2d');ctx.fillStyle='#e34425';ctx.beginPath();ctx.arc(point.x,point.y,8,0,Math.PI*2);ctx.fill();
  if(calClicks.length===1){$('calStatus').textContent='2 de 2: pulsa en el inicio de las 21:00 de la misma escala.';return;}const [a,b]=calClicks;calClicks=null;if(b.x-a.x<c.width*.3){$('calStatus').textContent='Las marcas están demasiado juntas o invertidas. Vuelve a marcar la escala.';return;}
  const p=photos[$('calPhoto').value];p.userCalibrated=true;p.calibration={leftTop:a.x,leftBottom:a.x,rightTop:b.x,rightBottom:b.x,top:0,bottom:c.height};$('calStatus').textContent='Escala ajustada. Pulsa «Volver a leer casillas» y comprueba los horarios.';};
$('resample').onclick=()=>{const p=photos[$('calPhoto').value];if(!p?.lines){toast('Primero analiza la foto.');return;}if(!confirm('Se sustituirán los tramos de las personas detectadas en esta cara; las correcciones manuales de esos tramos se perderán. ¿Continuar?'))return;
  const rows=extractRows(p,p.lines,p.raw),old=project.people.filter(a=>a.source===p.id);for(const r of rows){const prior=old.find(a=>a.name===r.name);if(prior){r.id=prior.id;r.box=prior.box;r.breakKind=prior.breakKind;}}
  project.people=[...project.people.filter(a=>a.source!==p.id),...rows];persist();renderPeople();toast('Casillas leídas de nuevo. Comprueba los cambios.');};
function renderChanges(){
  const r=shiftRange(project),people=rankPeople(relevantPeople().filter(p=>totalMinutes(p,r.start,r.end)>0),'',r.start,r.end),options=people.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  for(const id of ['changePerson','changeOther']){const old=$(id).value;$(id).innerHTML=options;if(people.some(p=>p.id===old))$(id).value=old;}
  const times=slots.filter(t=>t>=r.start&&t<r.end);$('changeStart').innerHTML=times.map(t=>`<option value="${t}">${clock(t)}</option>`).join('');$('changeEnd').innerHTML=times.map(t=>`<option value="${t+STEP}">${clock(t+STEP)}</option>`).join('');$('changeEnd').value=r.end;
  $('appliedChanges').innerHTML=(project.adjustments||[]).map((a,index)=>{if(a.end<=r.start||a.start>=r.end)return '';const name=project.people.find(p=>p.id===a.personId)?.name||'',other=project.people.find(p=>p.id===a.otherId)?.name||'';const label=a.kind==='first'?`${name}: primer cajero`:a.kind==='box'?`${name}: caja ${a.box}`:a.kind==='sp'?`${name}: SP (súper P, sin caja)`:a.kind==='relief'?`${other} sustituye a ${name}`:`${name} / ${other}: intercambio de cajas`;return `<div class="applied-change"><span>${esc(label)} · ${clock(a.start)}–${clock(a.end)}</span><button class="text-btn" data-remove-change="${index}">Quitar cambio</button></div>`;}).join('');
  $('appliedChanges').querySelectorAll('[data-remove-change]').forEach(b=>b.onclick=()=>{project.adjustments.splice(Number(b.dataset.removeChange),1);persist();generate();});
}
$('changeKind').onchange=()=>{$('changeBoxField').hidden=$('changeKind').value!=='box';$('otherPersonField').hidden=!['swap','relief'].includes($('changeKind').value);$('changeError').textContent='';};
$('changeForm').onsubmit=e=>{e.preventDefault();const r=shiftRange(project),kind=$('changeKind').value,personId=$('changePerson').value,otherId=$('changeOther').value,start=Number($('changeStart').value),end=Number($('changeEnd').value),box=Number($('changeBox').value);const fail=s=>{$('changeError').textContent=s;};
  if(!personId||start>=end||start<r.start||end>r.end)return fail('Elige una persona y un tramo válido.');
  if(kind==='box'&&(!Number.isInteger(box)||box<1||box>99))return fail('La caja debe ser un número de 1 a 99.');
  if(['swap','relief'].includes(kind)&&personId===otherId)return fail('Elige dos personas distintas.');
  const ids=kind==='swap'?[personId,otherId]:[personId];
  if(ids.some(id=>!project.people.some(p=>p.id===id&&slots.every((t,i)=>t<start||t>=end||p.states[i]==='caja'))))return fail('En ese tramo alguna persona no tiene caja en el MOT. Ajusta las horas del cambio.');
  if(kind==='relief'&&!project.people.some(p=>p.id===otherId&&slots.every((t,i)=>t<start||t>=end||p.states[i]==='otra')))return fail('El sustituto debe estar trabajando en otra tarea en esas horas, sin caja ni descanso.');
  const adjustment={kind,personId,start,end,...(kind==='box'?{box}:{}),...(['swap','relief'].includes(kind)?{otherId}:{})};
  const next=[...(project.adjustments||[]),adjustment];if(next.length>100)return fail('Quita algún cambio antes de añadir otro.');
  const check=buildSchedule(project.people,project.boxes,project.firstId,project.demand,{...r,adjustments:next});
  if(check.issues.some(i=>i.text.includes('duplicada')))return fail('Esa caja ya está fijada para otra persona. Quita el cambio anterior o elige intercambio.');
  project.adjustments=next;$('changeError').textContent='';generate();toast('Cambio aplicado. La hoja y el PDF ya están actualizados.');
};
syncShift();
try{const saved=localStorage.getItem('cajas-prueba-v1');if(saved){project=upgradeProject(JSON.parse(saved));syncForm();if(project.people.length){selected=project.people[0].id;step(2);toast('Sesión recuperada. Vuelve a cargar las fotos si necesitas contrastarlas.');}}}catch{localStorage.removeItem('cajas-prueba-v1');}
const readerBadge=$('readerVersion');if(readerBadge)readerBadge.textContent=`Lector v${READER_VERSION}`;
if('serviceWorker'in navigator&&location.protocol==='https:'){
  // Cache-first serving means an already-open page keeps the old reader
  // after an update. Reload once when the new worker takes control so the
  // version on screen is the version that reads the photos.
  let reloading=false;const hadController=Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController&&!reloading){reloading=true;location.reload();}});
  navigator.serviceWorker.register('./sw.js').catch(()=>{});
}

$('downloadPDF').onclick=async()=>{try{if(!result)return;const bytes=await buildPDF(project,result);download(`Lista_cajas_${project.shift||'dia'}_${project.date||'sin-fecha'}.pdf`,bytes,'application/pdf');toast('PDF generado. Puedes guardarlo o compartirlo.');}catch(e){toast(e.message);}};
