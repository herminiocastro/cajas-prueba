import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const dest=path.join(root,'site/vendor');await fs.mkdir(dest,{recursive:true});
const tess=path.dirname(require.resolve('tesseract.js/package.json'));
const core=path.dirname(require.resolve('tesseract.js-core/package.json'));
for(const f of ['tesseract.min.js','worker.min.js','tesseract.min.js.LICENSE.txt','worker.min.js.LICENSE.txt'])await fs.copyFile(path.join(tess,'dist',f),path.join(dest,f));
for(const f of (await fs.readdir(core)).filter(f=>/^tesseract-core.*-lstm\.wasm(\.js)?$/.test(f)))await fs.copyFile(path.join(core,f),path.join(dest,f));
await fs.copyFile(path.join(tess,'LICENSE.md'),path.join(dest,'tesseract.js-LICENSE.txt'));
await fs.copyFile(path.join(core,'LICENSE'),path.join(dest,'tesseract.js-core-LICENSE.txt'));
for(const [lang,expected] of [['eng','7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2'],['spa','6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464']]){
const file=path.join(dest,lang+'.traineddata');
let bytes;try{bytes=await fs.readFile(file);}catch{}
if(!bytes||createHash('sha256').update(bytes).digest('hex')!==expected){
 const response=await fetch(`https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/${lang}.traineddata`,{signal:AbortSignal.timeout(60000)});
 if(!response.ok)throw new Error(`No se ha podido descargar el idioma OCR: ${response.status}`);
 bytes=Buffer.from(await response.arrayBuffer());
 if(createHash('sha256').update(bytes).digest('hex')!==expected)throw new Error('La comprobación del idioma OCR ha fallado.');
 await fs.writeFile(file,bytes);
}
}
for(const size of [180,192,512]){
  try{const encoded=await fs.readFile(path.join(root,'assets',`icon-${size}.png.b64`),'utf8');
  await fs.writeFile(path.join(root,'site',`icon-${size}.png`),Buffer.from(encoded.trim(),'base64'));}catch{}
}
console.log('Lector OCR y datos de idioma preparados y verificados.');

const pdf=path.dirname(require.resolve('pdf-lib/package.json'));
await fs.copyFile(path.join(pdf,'dist/pdf-lib.min.js'),path.join(dest,'pdf-lib.min.js'));
await fs.copyFile(path.join(pdf,'LICENSE.md'),path.join(dest,'pdf-lib-LICENSE.txt'));
