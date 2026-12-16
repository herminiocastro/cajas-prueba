export const OPEN=9*60, CLOSE=21*60+30, STEP=30;
// Order evidenced by the boss's handwritten list of 2026-12-16: extremes
// 10 and 19 first, then 13, 14, 18, 12, 15, 17. Editable per day in the app.
export const DEFAULT_BOXES=[10,19,13,14,18,12,15,17,11,16];
export const STATES=['fuera','otra','caja','descanso','duda'];
export const LABELS={fuera:'Sin asignación',otra:'Otra tarea',caja:'Caja',descanso:'Descanso',duda:'Revisar'};
export const slots=Array.from({length:(CLOSE-OPEN)/STEP},(_,i)=>OPEN+i*STEP);
export function clock(n){return `${Math.floor(n/60).toString().padStart(2,'0')}:${(n%60).toString().padStart(2,'0')}`;}
export function minute(s){const [h,m]=String(s).split(':').map(Number);return h*60+m;}
export function cleanName(s){return s.replace(/[|{}\[\](]\s*[AB8§6].*$/i,'').replace(/\s+[|}\]]?\s*[AB8]\s*$/,'').replace(/[^\p{L}\s.'-]/gu,'').replace(/\s+/g,' ').trim();}
export function sampleCell(img,cx,cy,halfW=5,halfH=3){
  const vals=[];for(let y=Math.round(cy-halfH);y<=Math.round(cy+halfH);y++)for(let x=Math.round(cx-halfW);x<=Math.round(cx+halfW);x++){
    if(x<0||y<0||x>=img.width||y>=img.height)continue;
    const i=(y*img.width+x)*4,r=img.data[i],g=img.data[i+1],b=img.data[i+2];
    vals.push({l:(r+g+b)/3,c:Math.max(r,g,b)-Math.min(r,g,b)});
  }
  if(!vals.length)return {l:255,c:0};vals.sort((a,b)=>a.l-b.l);return vals[Math.floor(vals.length/2)];
}
export function classify(p,paper=230){
  if(p.c>32)return 'otra';
  const ratio=p.l/Math.max(30,paper);
  if(ratio<.83&&p.c<24)return 'caja';
  if(ratio<.91&&p.c<32)return 'duda';
  return 'fuera';
}
export function bands(img){
  const {width:w,height:h}=img,ys=[];
  for(let y=Math.round(h*.075);y<h*.94;y++){
    let n=0;for(let x=Math.round(w*.235);x<w*.96;x+=3){const i=(y*w+x)*4,r=img.data[i],g=img.data[i+1],b=img.data[i+2];if(Math.max(r,g,b)-Math.min(r,g,b)>32 && (r+g+b)/3<225)n++;}
    if(n>w*.017)ys.push(y);
  }
  const out=[];let start=ys[0],last=start;
  for(const y of ys.slice(1)){if(y-last>3){if(last-start>=h*.003&&last-start<h*.022)out.push({y:(start+last)/2,top:start,bottom:last});start=y;}last=y;}
  if(last-start>=h*.003&&last-start<h*.022)out.push({y:(start+last)/2,top:start,bottom:last});return out;
}
export function inferGrid(img,y,fallback){
  // Estimate the half-hour spacing from the light gutters between coloured blocks.
  const paper=sampleCell(img,img.width*.19,y,2,2).l, runs=[];let start=null;
  for(let x=Math.round(img.width*.24);x<img.width*.96;x++){
    const p=sampleCell(img,x,y,0,2),ink=p.c>32||p.l<Math.min(190,paper*.78);
    if(ink&&start===null)start=x;
    if((!ink||x===Math.floor(img.width*.96)-1)&&start!==null){if(x-start>=img.width*.009&&x-start<img.width*.04)runs.push({start,end:x});start=null;}
  }
  const gaps=[];for(let i=1;i<runs.length;i++){const d=runs[i].start-runs[i-1].start;if(d>img.width*.013&&d<img.width*.033)gaps.push(d);}
  if(gaps.length<4)return fallback;
  gaps.sort((a,b)=>a-b);const median=gaps[Math.floor(gaps.length/2)],close=gaps.filter(g=>Math.abs(g-median)<2);const step=close.reduce((a,b)=>a+b,0)/close.length;
  // Retain the user's calibrated origin; only snap the inferred phase close to it.
  const near=runs.map(r=>r.start-Math.round((r.start-fallback.x5)/step)*step).sort((a,b)=>Math.abs(a-fallback.x5)-Math.abs(b-fallback.x5))[0];
  return {x5:Math.abs(near-fallback.x5)<3?near:fallback.x5,step};
}
export function gridAt(photo,y){const c=photo.calibration,t=Math.max(0,Math.min(1,(y-c.top)/(c.bottom-c.top||1)));return {x5:c.leftTop+(c.leftBottom-c.leftTop)*t,step:((c.rightTop+(c.rightBottom-c.rightTop)*t)-(c.leftTop+(c.leftBottom-c.leftTop)*t))/32};}
export function extractRows(photo,lines,img){
  const found=[],used=[];
  for(const line of lines){
    const raw=line.text.trim(),name=cleanName(raw);
    // Only accept employee-labelled rows. Text from legends or task subtotals must not become staff.
    if(!/[|{}\[\](]\s*[AB8§6](?:\s|$|[)©®@])/i.test(raw)&&!(/\s+[AB][o0]?$/i.test(raw)&&line.confidence>=20))continue;
    if(name.length<5||!name.includes(' ')||/horas|tareas|sobres|embutido|jamon|cuchillo|montaje|caudal|ancla|planific|perfumer|limpieza|organizador|fruta|verdura|cajas|horario|charcut|pescado|mantenim|reposici|descanso|vacacion|descarga|extra|invierno/i.test(name))continue;
    let y=(line.bbox.y0+line.bbox.y1)/2;
    if(y<img.height*.08||y>img.height*.94||used.some(a=>Math.abs(a-y)<img.height*.009))continue;
    // Text baseline and coloured cell centres can differ slightly; prefer the strongest nearby row.
    let best=y,bestScore=-1;
    for(let yy=y-img.height*.006;yy<=y+img.height*.006;yy+=2){let score=0;for(let x=img.width*.26;x<img.width*.92;x+=8){const p=sampleCell(img,x,yy,1,1);if(p.c>32||p.l<135)score++;}if(score>bestScore){best=yy;bestScore=score;}}
    if(bestScore<5)continue;y=best;
    const calibrated=gridAt(photo,y),grid=photo.userCalibrated?calibrated:inferGrid(img,y,calibrated);
    const states=slots.map(t=>{
      const x=grid.x5+((t-300)/30+.5)*grid.step;
      // Compare with nearby paper at the SAME x: a shadow is not a cashier block.
      const slope=photo.id==='front'?-.03*Math.max(0,1-y/(img.height*.37)):0;
      const predicted=y+(x-img.width*.3)*slope;
      let best=sampleCell(img,x,predicted,grid.step*.20,2),bestY=predicted;
      for(let yy=predicted-img.height*.004;yy<=predicted+img.height*.004;yy+=2){const p=sampleCell(img,x,yy,grid.step*.20,2);if(p.l<best.l){best=p;bestY=yy;}}
      const papers=[sampleCell(img,x,bestY-img.height*.009,grid.step*.18,1).l,sampleCell(img,x,bestY+img.height*.009,grid.step*.18,1).l,sampleCell(img,x,bestY+img.height*.014,grid.step*.18,1).l];
      return classify(best,Math.max(...papers));
    });
    const breaks=[];
    for(const am of photo.amLines||[]){if(Math.abs((am.bbox.y0+am.bbox.y1)/2-y)<img.height*.011){const x=(am.bbox.x0+am.bbox.x1)/2;const index=Math.round((x-grid.x5)/grid.step-.5)-(OPEN-300)/30;if(index>=0&&index<slots.length){states[index]='descanso';breaks.push(index);}}}
    if(states.some(s=>s==='caja')){used.push(y);found.push({id:crypto.randomUUID(),name,source:photo.id,sourceY:y,grid,states,confidence:line.confidence??0,reviewed:false,box:'',priority:0});}
  }
  return found;
}
export const SHIFT_PRESETS={morning:{label:'Mañana',start:540,end:870},afternoon:{label:'Tarde',start:840,end:1290},day:{label:'Día completo',start:540,end:1290}};
export function shiftRange(project){const preset=SHIFT_PRESETS[project.shift]||SHIFT_PRESETS.day;return {label:preset.label,start:project.shiftStart??preset.start,end:project.shiftEnd??preset.end};}
export function totalMinutes(p,start=OPEN,end=CLOSE){return p.states.reduce((n,s,i)=>n+(s==='caja'&&slots[i]>=start&&slots[i]<end?STEP:0),0);}
export function rankPeople(people,firstId='',start=OPEN,end=CLOSE){return [...people].sort((a,b)=>(a.id===firstId?-1:b.id===firstId?1:0)||(a.priority||0)-(b.priority||0)||totalMinutes(b,start,end)-totalMinutes(a,start,end)||a.name.localeCompare(b.name,'es'));}
// Pending labels are numbered per face by the reader, so the same
// "Nombre pendiente 2" can appear twice in one slot from the two faces.
// Renumber once both faces are combined so every label is unique.
export function renumberPendingNames(people){
  let next=0;
  for(const person of people)if(/^Nombre pendiente \d+$/.test(person.name))person.name=`Nombre pendiente ${++next}`;
  return people;
}
export function duplicateNameGroups(people){
  const key=name=>String(name||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').replace(/[^a-z]/g,'');
  const groups=new Map();
  for(const person of people){
    const name=person.nameUncertain?'':(person.ocrName||person.name);
    if(!name||/^Nombre pendiente/i.test(name))continue;
    const k=key(name);if(!k)continue;
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(person);
  }
  return [...groups.values()].filter(group=>group.length>1&&group.some((a,i)=>group.some((b,j)=>j>i&&a.states.some((state,slot)=>state==='caja'&&b.states[slot]==='caja'))));
}
export function personRanges(p,state,start=OPEN,end=CLOSE){const ranges=[];for(let i=0;i<slots.length;i++){const t=slots[i];if(t<start||t>=end||p.states[i]!==state)continue;const last=ranges.at(-1);if(last&&last.end===t)last.end=t+STEP;else ranges.push({start:t,end:t+STEP});}return ranges;}

export function halfHourBlocks(blocks){return blocks.flatMap(b=>{const rows=[];for(let start=b.start;start<b.end;start+=STEP)rows.push({...b,start,end:Math.min(start+STEP,b.end)});return rows;});}
export function buildSchedule(people,boxes=DEFAULT_BOXES,firstId='',demand=null,options={}){
  const {start=OPEN,end=CLOSE,adjustments=[]}=options;
  const ranked=rankPeople(people,firstId,start,end);
  let previous=new Map();const blocks=[],issues=[];
  for(let i=0;i<slots.length;i++){
    if(slots[i]<start||slots[i]>=end)continue;
    const applicable=adjustments.filter(a=>slots[i]>=a.start&&slots[i]<a.end);
    // SP is the boss's handwritten note: that person loads the big floor
    // palletising instead of a till in that slot. It cannot be read from
    // the MOT, so it is a manual adjustment; the person stays visible as
    // SP on the sheet instead of vanishing or occupying a till.
    const spIds=new Set(applicable.filter(a=>a.kind==='sp').map(a=>a.personId));
    const spPeople=ranked.filter(p=>spIds.has(p.id)&&['caja','otra'].includes(p.states[i]));
    for(const p of ranked)if(spIds.has(p.id)&&p.states[i]==='descanso')issues.push({i,text:`${p.name} está de descanso a las ${clock(slots[i])} y también marcado SP.`});
    // A single isolated grey cell can be a real one-slot cashier (a relief
    // pair), so it stays assigned but is listed for review below until the
    // user confirms that row; it never passes silently.
    const active=ranked.filter(p=>p.states[i]==='caja'&&!spIds.has(p.id)),rest=ranked.filter(p=>p.states[i]==='descanso');
    // Doubtful cells only matter next to till slots; a far-away doubt on a
    // section row used to list people for review hours before their till.
    const nearTillAt=(p,j)=>[j-2,j-1,j+1,j+2].some(k=>p.states[k]==='caja');
    const uncertain=ranked.filter(p=>!spIds.has(p.id)&&((p.states[i]==='duda'&&nearTillAt(p,i))||(p.states[i]==='caja'&&p.isolatedCash&&!p.reviewed)));
    const assigned=new Map(),used=new Set();
    for(const p of active){if(p.box){const box=Number(p.box);if(used.has(box))issues.push({i,text:`Caja ${box} duplicada en ${clock(slots[i])}.`});else{assigned.set(p.id,box);used.add(box);}}}
    const pool=boxes.filter(b=>!used.has(b)).slice(0,active.length-assigned.size);
    // Both principal boxes take precedence over continuity in an auxiliary box.
    for(const principal of active.slice(0,2)){if(assigned.has(principal.id))continue;const box=pool.find(b=>!used.has(b));if(box){assigned.set(principal.id,box);used.add(box);}}
    for(const p of active){if(assigned.has(p.id))continue;const old=previous.get(p.id);if(old&&pool.includes(old)&&!used.has(old)){assigned.set(p.id,old);used.add(old);}}
    for(const p of active){if(assigned.has(p.id))continue;const box=pool.find(b=>!used.has(b));if(box){assigned.set(p.id,box);used.add(box);}else issues.push({i,text:`Faltan números de caja en ${clock(slots[i])}.`});}
    // Keep continuity from the MOT assignment, so a temporary exception cannot leak past its end.
    previous=new Map(assigned);
    for(const a of applicable){
      if(a.kind==='sp')continue;
      if(!assigned.has(a.personId)||(a.kind==='swap'&&!assigned.has(a.otherId))){issues.push({i,text:`Cambio sin cajero disponible a las ${clock(slots[i])}.`});continue;}
      if(a.kind==='relief'){const replacement=people.find(p=>p.id===a.otherId),index=active.findIndex(p=>p.id===a.personId);if(!replacement||replacement.states[i]!=='otra'||index<0){issues.push({i,text:`Relevo sin sustituto disponible a las ${clock(slots[i])}.`});continue;}const box=assigned.get(a.personId);assigned.delete(a.personId);assigned.set(replacement.id,box);active[index]=replacement;continue;}
      if(a.kind==='swap'){const old=assigned.get(a.personId);assigned.set(a.personId,assigned.get(a.otherId));assigned.set(a.otherId,old);continue;}
      const target=a.kind==='first'?boxes[0]:a.box,old=assigned.get(a.personId),occupant=active.find(p=>p.id!==a.personId&&assigned.get(p.id)===target);
      assigned.set(a.personId,target);if(occupant)assigned.set(occupant.id,old);
      if(a.kind==='first'){const j=active.findIndex(p=>p.id===a.personId);active.unshift(...active.splice(j,1));}
    }
    for(const p of uncertain)issues.push({i,text:`Revisar casilla de ${p.name} a las ${clock(slots[i])}.`});
    if(demand&&demand[i]!==null&&demand[i]!==''&&Number(demand[i])!==active.length){
      // Demand only flags the mismatch; nobody is added or removed silently.
      // Point first at the rows that are already doubtful.
      const doubtful=active.filter(p=>p.nameUncertain||p.isolatedCash||p.duplicateName);
      const hint=active.length>Number(demand[i])&&doubtful.length?` Revisa primero: ${doubtful.map(p=>p.name).join(', ')}.`:(active.length<Number(demand[i])&&uncertain.length?` Hay casillas por leer: ${uncertain.map(p=>p.name).join(', ')}.`:'');
      issues.push({i,text:`${clock(slots[i])}: ${active.length} asignados y ${demand[i]} indicados en el MOT.${hint}`});
    }
    const duplicateActive=duplicateNameGroups(active);
    for(const group of duplicateActive)issues.push({i,text:`Nombre repetido a las ${clock(slots[i])}: ${group[0].name}. Comprueba si es la misma persona leída dos veces.`});
    const members=active.map(p=>({id:p.id,name:p.name,box:assigned.get(p.id)??null}));
    // A break only belongs on the cashier list when the person is on a till
    // around it. Section staff who break in the morning and only help at
    // midday (or never) flooded the list with irrelevant descansos.
    const breaks=rest.filter(p=>nearTillAt(p,i)).map(p=>({id:p.id,name:p.name,kind:['HD','HM'].includes(p.breakKind)?p.breakKind:(slots[i]<900?'HD':'HM')}));
    const sp=spPeople.map(p=>({id:p.id,name:p.name,kind:'SP'}));
    const signature=JSON.stringify([members,breaks,sp,uncertain.map(p=>p.id)]),last=blocks.at(-1);
    if(last&&last.signature===signature)last.end=slots[i]+STEP;else blocks.push({start:slots[i],end:slots[i]+STEP,members,breaks,sp,uncertain:uncertain.map(p=>p.name),signature});
  }
  return {blocks,issues,start,end};
}
export function validateProject(p){
  if(!p||p.schema!==1||!Array.isArray(p.people)||p.people.length>150)throw new Error('Este archivo no es un proyecto válido de Organizador de cajas.');
  const ids=new Set();for(const a of p.people){if(typeof a.id!=='string'||a.id.length>100||ids.has(a.id)||typeof a.name!=='string'||a.name.length>150||!Array.isArray(a.states)||a.states.length!==slots.length||a.states.some(s=>!STATES.includes(s))||(a.box!==''&&a.box!==undefined&&(!Number.isInteger(a.box)||a.box<1||a.box>99))||(a.reviewedRanges!==undefined&&(!Array.isArray(a.reviewedRanges)||a.reviewedRanges.length>100||a.reviewedRanges.some(k=>typeof k!=='string'||!/^\d{3,4}-\d{3,4}$/.test(k))))||(a.breakKind&&!['HD','HM'].includes(a.breakKind))||(a.ocrName!==undefined&&(typeof a.ocrName!=='string'||a.ocrName.length>150))||['nameUncertain','isolatedCash','duplicateName','sectionReliable'].some(k=>a[k]!==undefined&&typeof a[k]!=='boolean')||(a.sectionKind!==undefined&&(typeof a.sectionKind!=='string'||a.sectionKind.length>30)))throw new Error('El archivo contiene horarios no válidos.');ids.add(a.id);}
  if(!Array.isArray(p.boxes)||!p.boxes.length||new Set(p.boxes).size!==p.boxes.length||p.boxes.some(b=>!Number.isInteger(b)||b<1||b>99))throw new Error('Revisa los números de caja del archivo.');
  if(p.shift!==undefined&&!Object.hasOwn(SHIFT_PRESETS,p.shift))throw new Error('Turno no válido.');
  if((p.shiftStart!==undefined||p.shiftEnd!==undefined)&&(!Number.isInteger(p.shiftStart)||!Number.isInteger(p.shiftEnd)||p.shiftStart<OPEN||p.shiftEnd>CLOSE||p.shiftEnd<=p.shiftStart||p.shiftStart%STEP||p.shiftEnd%STEP))throw new Error('Horas del turno no válidas.');
  if(p.adjustments!==undefined&&(!Array.isArray(p.adjustments)||p.adjustments.length>100||p.adjustments.some(a=>!['first','box','swap','relief','sp'].includes(a.kind)||!ids.has(a.personId)||!Number.isInteger(a.start)||!Number.isInteger(a.end)||a.start<OPEN||a.end>CLOSE||a.start>=a.end||a.start%STEP||a.end%STEP||(a.kind==='box'&&(!Number.isInteger(a.box)||a.box<1||a.box>99))||(['swap','relief'].includes(a.kind)&&(!ids.has(a.otherId)||a.otherId===a.personId)))))throw new Error('Cambios puntuales no válidos.');
  if(p.store!==undefined&&(typeof p.store!=='string'||p.store.length>100))throw new Error('El nombre de tienda no es válido.');
  if(p.date!==undefined&&(typeof p.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p.date)))throw new Error('La fecha no es válida.');
  if(p.demand&&(!Array.isArray(p.demand)||p.demand.length!==slots.length||p.demand.some(v=>v!==null&&(!Number.isInteger(v)||v<0||v>40))))throw new Error('La necesidad del MOT no es válida.');return p;
}
export function upgradeProject(p){
  validateProject(p);
  const legacy=['10,18,14,11,12,13,15,16,17','10,19,14,11,12,13,15,16,17,18'];
  if(p.rulesVersion!==3&&p.date>='2026-10-16'&&legacy.includes(p.boxes.join(',')))return {...p,boxes:[...DEFAULT_BOXES],rulesVersion:3};
  return {...p,rulesVersion:3};
}
