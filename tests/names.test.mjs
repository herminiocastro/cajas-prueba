import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseNameReadings,refineNameReadings,employeeName} from '../site/mot-reader.js';
import {rememberName,confirmedName} from '../site/name-memory.js';

test('independent name readings favor agreement and flag conflicting letters',()=>{
  const result=chooseNameReadings([{name:'Alicia Perez',confidence:80},{name:'Alicia Pérez',confidence:82},{name:'Alicia Pere',confidence:95}]);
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
