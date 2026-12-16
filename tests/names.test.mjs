import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseNameReadings,refineNameReadings,employeeName} from '../site/mot-reader.js';
import {rememberName,confirmedName} from '../site/name-memory.js';

test('independent name readings favor agreement and flag conflicting letters',()=>{
  const result=chooseNameReadings([{name:'Alicia Perez',confidence:80},{name:'Alicia Pérez',confidence:82},{name:'Lucia Perez',confidence:95}]);
  assert.equal(result.name,'Alicia Pérez');assert.equal(result.uncertain,true);
  assert.equal(chooseNameReadings([{name:'Alicia Perez',confidence:80},{name:'Alicia Pérez',confidence:82}]).uncertain,false);
  assert.equal(chooseNameReadings([{name:'Alicia Perez',confidence:99}]).uncertain,true);
});
test('employee tags do not become extra surname letters',()=>{
  assert.equal(employeeName('Alicia Perez lA'),'Alicia Perez');
  assert.equal(employeeName('Alicia Perez | B'),'Alicia Perez');
});
test('confirmed spelling is reused only for the same reading, never a guessed similar person',()=>{
  const memory=rememberName({},'licia Perez','Alicia Pérez');
  assert.equal(confirmedName(memory,'LICIA PEREZ'),'Alicia Pérez');
  assert.equal(confirmedName(memory,'Lucia Perez'),null);
  assert.equal(confirmedName(memory,'Nombre pendiente 1'),null);
  assert.equal(confirmedName({},'toString'),null);
  assert.deepEqual(rememberName({},'Nombre pendiente 1','Alicia Pérez'),{});
});

test('extra crops change a name only when independent crops agree on the same spelling',()=>{
 const reading=(name,confidence)=>({name,confidence});
 const original=[reading('Luca Ramos',91),reading('Luca Ramos',87),reading('Lucia Ramos',89)];
 assert.equal(refineNameReadings(original,[reading('Lucia Ramos',94),reading('Luce Ramos',93)]).name,'Luca Ramos');
 assert.equal(refineNameReadings(original,[reading('Lucia Ramos',94),reading('Lucia Ramos',95)]).name,'Lucia Ramos');
});

import {resolveReadName,plausibleName,sectionKindFromLabel,assessPhotoQuality,UNTOUCHABLE_SECTIONS} from '../site/mot-reader.js';
test('an uncertain OCR name is never presented as a real person',()=>{
  const doubtful=resolveReadName({name:'Zxqwrt Plmnbv',uncertain:true},2,true);
  assert.equal(doubtful.name,'Nombre pendiente 3');
  assert.equal(doubtful.nameUncertain,true);
  const invented=resolveReadName({name:'Brxtlmn Qwrtps',uncertain:false},0,true);
  assert.equal(invented.name,'Nombre pendiente 1');
  assert.equal(invented.ocrName,'');
  const crossed=resolveReadName({name:'Alicia Perez',uncertain:false},0,false);
  assert.equal(crossed.name,'Nombre pendiente 1');
  assert.equal(crossed.ocrName,'Alicia Perez');
  const sure=resolveReadName({name:'Alicia Perez',uncertain:false},0,true);
  assert.deepEqual(sure,{name:'Alicia Perez',ocrName:'Alicia Perez',nameUncertain:false});
  assert.equal(plausibleName('Ana Gil'),true);
  assert.equal(plausibleName('Xqzwrt Plmnbv'),false);
});
test('only a clear section label can mark an untouchable section',()=>{
  assert.deepEqual(sectionKindFromLabel('Charcutería 18',90),{kind:'charcuteria',reliable:true,found:['charcuteria']});
  assert.equal(sectionKindFromLabel('Pescado',90).reliable,true);
  assert.equal(sectionKindFromLabel('Horno',90).reliable,true);
  assert.equal(sectionKindFromLabel('Horno',30).reliable,false);
  assert.equal(sectionKindFromLabel('Horno y Carne',90).reliable,false);
  assert.equal(sectionKindFromLabel('texto ilegible',90).kind,'');
  assert.deepEqual(UNTOUCHABLE_SECTIONS,['horno','pescaderia','charcuteria']);
  assert.equal(sectionKindFromLabel('Fruta y Verdura',90).kind,'fruta');
  assert.equal(sectionKindFromLabel('Carne',90).kind,'carne');
});
test('photo quality warns on glare, darkness and washed-out scans without blocking legible images',()=>{
  const image=(fn)=>{const width=200,height=200,data=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4,[r,g,b]=fn(x,y);data[i]=r;data[i+1]=g;data[i+2]=b;data[i+3]=255;}return {width,height,data};};
  const legible=image((x,y)=>(x+y)%17<8?[240,238,232]:[90,95,90]);
  assert.deepEqual(assessPhotoQuality(legible).warnings,[]);
  const glare=image(()=>[255,255,255]);
  assert.ok(assessPhotoQuality(glare).warnings.some(w=>w.includes('brillos')));
  const dark=image((x,y)=>(x+y)%13<6?[35,35,35]:[55,55,55]);
  assert.ok(assessPhotoQuality(dark).warnings.length>=1);
  const washed=image((x,y)=>(x+y)%19<9?[225,224,222]:[210,209,207]);
  assert.ok(assessPhotoQuality(washed).warnings.some(w=>w.includes('contraste')));
});
test('a black-and-white scan is flagged because cashier grey needs colour',()=>{
  const width=120,height=120,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4,v=(x+y)%15<7?235:95;data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}
  assert.ok(assessPhotoQuality({width,height,data}).warnings.some(w=>w.includes('blanco y negro')));
});

import {readerCanvasSize,READER_TARGET_WIDTH} from '../site/mot-reader.js';
import {renumberPendingNames} from '../site/engine.js';
test('a name whose first letter was misread lower-case stays pending',()=>{
  assert.equal(plausibleName('Rafael Ejemplo'),true);
  assert.equal(plausibleName('tafael Ejemplo'),false);
  assert.equal(plausibleName('Rafael ejemplo'),false);
  assert.equal(plausibleName('Ana de la Torre'),true);
  const doubtful=resolveReadName({name:'tafael Ejemplo',uncertain:false},0,true);
  assert.equal(doubtful.name,'Nombre pendiente 1');
  assert.equal(doubtful.nameUncertain,true);
});
test('uploads are normalised to the width the reader is validated at',()=>{
  assert.deepEqual(readerCanvasSize(4284,5712),{landscape:false,width:READER_TARGET_WIDTH,height:1608});
  assert.deepEqual(readerCanvasSize(5712,4284),{landscape:true,width:READER_TARGET_WIDTH,height:1608});
  assert.deepEqual(readerCanvasSize(1206,1608),{landscape:false,width:1206,height:1608});
  assert.deepEqual(readerCanvasSize(900,1200),{landscape:false,width:900,height:1200});
});
test('pending labels are unique across the two faces',()=>{
  const people=[{name:'Nombre pendiente 2'},{name:'Alicia Perez'},{name:'Nombre pendiente 2'},{name:'Nombre pendiente 18'}];
  renumberPendingNames(people);
  assert.deepEqual(people.map(p=>p.name),['Nombre pendiente 1','Alicia Perez','Nombre pendiente 2','Nombre pendiente 3']);
});

test('stray edge letters from the row patch do not become part of the name',()=>{
  assert.equal(employeeName('Y Alicia Perez A QA'),'Alicia Perez');
  assert.equal(employeeName('i Alicia Perez'),'Alicia Perez');
  assert.equal(employeeName('Alicia Perez B'),'Alicia Perez');
  assert.equal(employeeName('Ana Gil'),'Ana Gil');
});
test('near-identical crop readings agree; a different name conflicts',()=>{
  const near=chooseNameReadings([{name:'Alicia Perez',confidence:86},{name:'Alicia Pérez',confidence:84},{name:'Alicia Pere',confidence:70}]);
  assert.equal(near.uncertain,false);
  const conflict=chooseNameReadings([{name:'Alicia Perez',confidence:86},{name:'Alicia Perez',confidence:84},{name:'Lucia Ejemplo',confidence:90}]);
  assert.equal(conflict.uncertain,true);
});
test('a misread uncommon first name stays pending instead of becoming a person',()=>{
  const r=chooseNameReadings([{name:'Noermu Ejemplo',confidence:73},{name:'Noermu Ejemplo',confidence:71}]);
  assert.equal(r.uncertain,true);
  const ok=chooseNameReadings([{name:'Noemi Ejemplo',confidence:73},{name:'Noemi Ejemplo',confidence:71}]);
  assert.equal(ok.uncertain,false);
});

import {assignSectionKinds,NON_CASHIER_SECTIONS} from '../site/mot-reader.js';
test('fuzzy section headings and fixed sheet order identify every section',()=>{
  assert.equal(sectionKindFromLabel('Horo',85).kind,'horno');
  assert.equal(sectionKindFromLabel('Horo',85).reliable,true);
  assert.equal(sectionKindFromLabel('Pertumeria',62).kind,'perfumeria');
  assert.equal(sectionKindFromLabel('NTC/NSD',87).kind,'ntc');
  const front=assignSectionKinds([
    [sectionKindFromLabel('Cajas',93)],[sectionKindFromLabel('Pescado',96)],[],
    [sectionKindFromLabel('Carne',95)],[sectionKindFromLabel('Charcuteria',90)]]);
  assert.deepEqual(front.map(s=>s.kind),['cajas','pescaderia','horno','carne','charcuteria']);
  assert.equal(front[2].inferred,true);assert.equal(front[2].reliable,true);
  const back=assignSectionKinds([[],[sectionKindFromLabel('Fruta',86)],[sectionKindFromLabel('Pertumeria',62)],[sectionKindFromLabel('NTC',87)],[]]);
  assert.deepEqual(back.map(s=>s.kind),['listo','fruta','perfumeria','ntc','organizador']);
  // One anchor is not enough to invent the rest of the sheet.
  const weak=assignSectionKinds([[],[sectionKindFromLabel('Fruta',86)],[],[],[]]);
  assert.equal(weak[4].kind,'');
  assert.ok(NON_CASHIER_SECTIONS.includes('fruta'));
  assert.ok(NON_CASHIER_SECTIONS.includes('organizador'));
});
test('a surname one letter from a common surname stays pending',()=>{
  const wrong=chooseNameReadings([{name:'Lucia Garcua',confidence:91},{name:'Lucia Garcua',confidence:89},{name:'Lucia Garcua',confidence:90}]);
  assert.equal(wrong.uncertain,true);
  const right=chooseNameReadings([{name:'Lucia Garcia',confidence:91},{name:'Lucia Garcia',confidence:89}]);
  assert.equal(right.uncertain,false);
});
