// Encrypted backup file: the whole config, your own relay's key included,
// locked with a passphrase - saved on one device, carried as a file (AirDrop,
// Files), opened on another. Nothing readable outside the lock, nothing
// changed until you have seen what the file holds and said yes, and Settings
// showing what arrived without being closed and opened first.
//
// Run with:  node tests/testbackup.mjs
// See tests/README.md.
import { chromium, devices } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { webcrypto } from 'node:crypto';
const CHROME=process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}
  :fs.existsSync('/opt/pw-browsers/chromium-1194/chrome-linux/chrome')
    ?{executablePath:'/opt/pw-browsers/chromium-1194/chrome-linux/chrome'}:{};
const ROOT=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const mark=(ok,msg)=>console.log((ok?'  ok  ':'*** ')+msg);
const rss=(name,n)=>`<?xml version="1.0"?><rss version="2.0"><channel><title>${name}</title>`
  +Array.from({length:n},(_,i)=>`<item><title>${name} story ${i}</title><link>https://example.com/${encodeURIComponent(name)}/${i}</link>`
  +`<guid>${name}-${i}</guid><pubDate>${new Date(Date.now()-i*60000).toUTCString()}</pubDate></item>`).join('')
  +`</channel></rss>`;
const T={'.html':'text/html','.js':'text/javascript','.png':'image/png','.webmanifest':'application/manifest+json'};
const srv=http.createServer((q,res)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';
 const f=path.join(ROOT,p); if(!fs.existsSync(f)){res.writeHead(404);return res.end()}
 res.writeHead(200,{'Content-Type':T[path.extname(f)]||'text/plain'});res.end(fs.readFileSync(f))});
await new Promise(res=>srv.listen(8098,res));

const KEY='a-long-key-nobody-wants-to-type-0123456789abcdef';
const OWN='https://news-relay.me.workers.dev/?key='+KEY+'&url=';
const MASKED='https://news-relay.me.workers.dev/?key=••••&url=';
const PROXIES=['https://api.allorigins.win/raw?url=','https://api.codetabs.com/v1/proxy?quest='];
const DESK_FEEDS=[
  {id:'1',cat:'Canada',name:'CBC Canada',url:'https://www.cbc.ca/webfeed/rss/rss-canada'},
  {id:'2',cat:'Tech',name:'Desk Tech',url:'https://desktech.example/feed'}];
const PHONE_FEEDS=[{id:'1',cat:'World',name:'Phone World',url:'https://phoneworld.example/rss'}];
const PASS='maple river candle';
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'newsbackup-'));

// No publisher sends CORS and the public relays are down: only your own relay
// can bring anything in, so a story on screen proves the relay arrived.
const hits=[];
const route=async r=>{const u=r.request().url();
 if(u.startsWith('http://localhost:8098'))return r.continue();
 const url=new URL(u);
 if(url.host==='api.allorigins.win'||url.host==='api.codetabs.com')
   return r.fulfill({status:522,contentType:'text/plain',body:'error code: 522'});
 if(url.host==='news-relay.me.workers.dev'){
   hits.push(url.searchParams.get('url'));
   if(url.searchParams.get('key')!==KEY) return r.fulfill({status:401,contentType:'text/plain',headers:{'Access-Control-Allow-Origin':'*'},body:'wrong or missing key'});
   const f=DESK_FEEDS.concat(PHONE_FEEDS).find(x=>x.url===url.searchParams.get('url'));
   return r.fulfill({status:200,contentType:'application/rss+xml',headers:{'Access-Control-Allow-Origin':'*'},body:rss(f?f.name:'?',3)});}
 return r.abort('failed');};

const b=await chromium.launch(CHROME);
const allErrs=[];
async function device(seed,dev){
  const ctx=await b.newContext(dev?{...devices[dev]}:{viewport:{width:1280,height:900}});
  await ctx.route('**/*',route);
  const p=await ctx.newPage();
  p.on('pageerror',e=>allErrs.push(e.message));
  const dialogs=[]; p.on('dialog',d=>{dialogs.push(d.message());d.dismiss()});
  await p.addInitScript(s=>{ if(localStorage.getItem('breaking.v1'))return;
    localStorage.setItem('breaking.v1',JSON.stringify(s));
    localStorage.setItem('breaking.v1.routes',JSON.stringify({[s.feeds[0].url]:1}));},seed);
  await p.goto('http://localhost:8098/index.html');
  await p.waitForTimeout(2500);
  const cfgNow=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('breaking.v1')));
  return {p,dialogs,cfgNow};
}

/* ------------------------------------------------- saving, on the desktop */
console.log('Saving');
const desk=await device({migrated:22,feeds:DESK_FEEDS,proxies:PROXIES,ownRelay:OWN,ownRelayOn:true,muted:['desk word']});
const D=desk.p;
await D.click('#open-settings');await D.waitForTimeout(300);
mark(await D.isHidden('#enc-box'),'no passphrase box until one is asked for');
let downloads=0; D.on('download',()=>downloads++);
await D.click('#enc-save');
mark(await D.isVisible('#enc-pass')&&await D.isVisible('#enc-pass2'),'Save asks for the passphrase twice');
await D.fill('#enc-pass','short1');await D.fill('#enc-pass2','short1');
await D.click('#enc-go');await D.waitForTimeout(200);
console.log('short passphrase     :',await D.textContent('#enc-err'));
mark(/at least 10/i.test(await D.textContent('#enc-err'))&&downloads===0,'a short passphrase is refused, and nothing is saved');
await D.fill('#enc-pass',PASS);await D.fill('#enc-pass2',PASS+'s');
await D.click('#enc-go');await D.waitForTimeout(200);
console.log('mismatch             :',await D.textContent('#enc-err'));
mark(/match/i.test(await D.textContent('#enc-err'))&&downloads===0,'two that differ are refused, and nothing is saved');
await D.fill('#enc-pass2',PASS);
let [dl]=await Promise.all([D.waitForEvent('download'),D.click('#enc-go')]);
const name=dl.suggestedFilename();
const file=path.join(TMP,name);await dl.saveAs(file);
console.log('saved as             :',name);
mark(/^news-backup-\d{4}-\d{2}-\d{2}\.json$/.test(name),'named news-backup-<date>.json');
const text=fs.readFileSync(file,'utf8');const env=JSON.parse(text);
console.log('file holds           :',Object.keys(env).join(', '),'·',text.length,'bytes');
mark(env.format==='news-backup'&&env.v===1&&env.kdf==='PBKDF2-SHA256'&&env.iter===600000,'a news-backup v1 envelope: PBKDF2-SHA256, 600,000 rounds');
mark(Buffer.from(env.salt,'base64').length===16&&Buffer.from(env.iv,'base64').length===12,'with a 16-byte salt and a 12-byte IV');
const readable=[KEY,'news-relay','cbc.ca','desktech','desk word','CBC Canada','Desk Tech'].filter(s=>text.includes(s));
mark(!readable.length,'nothing readable outside the lock: not the key, the relay, a feed or a muted word'+(readable.length?' - found '+readable:''));
mark(await D.isHidden('#enc-box')&&await D.inputValue('#enc-pass')===''&&await D.inputValue('#enc-pass2')==='','the box closes and the passphrase is cleared from it');
const saidSaved=await D.textContent('#enc-msg');
console.log('says                 :',saidSaved);
mark(saidSaved.includes(name)&&!saidSaved.includes(KEY),'it names the file, and not the key');

// Any AES-GCM implementation opens it with the passphrase: the format is what
// the envelope says, not something only this app can read.
const unlock=async(e,pass)=>{
  const k0=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(pass.normalize('NFC')),'PBKDF2',false,['deriveKey']);
  const k=await webcrypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(e.salt,'base64'),iterations:e.iter},
    k0,{name:'AES-GCM',length:256},false,['decrypt']);
  return JSON.parse(new TextDecoder().decode(await webcrypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(e.iv,'base64')},k,Buffer.from(e.data,'base64'))));
};
const inner=await unlock(env,PASS);
console.log('inside               :',Object.keys(inner).join(', '),'· build',inner.build);
mark(inner.cfg.ownRelay===OWN&&inner.cfg.ownRelayOn===true&&inner.cfg.feeds.length===2,'outside the app it decrypts to the whole config, the relay\'s key included');

// The same passphrase twice still makes a different file.
await D.click('#enc-save');await D.fill('#enc-pass',PASS);await D.fill('#enc-pass2',PASS);
[dl]=await Promise.all([D.waitForEvent('download'),D.click('#enc-go')]);
const env2=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));
mark(env2.salt!==env.salt&&env2.iv!==env.iv,'a second save gets a fresh salt and IV');

// Typed on a Mac, typed on an iPhone: an accented letter can arrive as one
// code point or as two. The same passphrase must open the same file.
const ACCENTED='crème brûlée café'.normalize('NFC');
await D.click('#enc-save');await D.fill('#enc-pass',ACCENTED);await D.fill('#enc-pass2',ACCENTED);
[dl]=await Promise.all([D.waitForEvent('download'),D.click('#enc-go')]);
const accentedFile=path.join(TMP,'accented.json');await dl.saveAs(accentedFile);

/* ------------------------------------------------ files that are not right */
const write=(n,s)=>{const f=path.join(TMP,n);fs.writeFileSync(f,s);return f;};
const plainFile=write('plain.json',JSON.stringify(inner.cfg,null,2));
const junkFile=write('notes.txt','hello, this is not a backup');
const tamperedFile=write('tampered.json',JSON.stringify({...env,data:(env.data[0]==='A'?'B':'A')+env.data.slice(1)}));
const slowFile=write('slow.json',JSON.stringify({...env,iter:1e9}));
const newerFile=write('newer.json',JSON.stringify({...env,v:2}));

/* ------------------------------------------------- opening, on the phone */
console.log('\nOpening');
const phone=await device({migrated:22,feeds:PHONE_FEEDS,proxies:PROXIES,muted:['phone word']},'iPhone 14 Pro');
const P=phone.p;
const before=JSON.stringify(await phone.cfgNow());
const unchanged=async()=>JSON.stringify(await phone.cfgNow())===before;
await P.click('#open-settings');await P.waitForTimeout(300);
const pick=async f=>{
  const [fc]=await Promise.all([P.waitForEvent('filechooser'),P.click('#enc-open')]);
  await fc.setFiles(f);await P.waitForTimeout(300);
};
const go=async()=>{await P.click('#enc-go');await P.waitForFunction(()=>!document.querySelector('#enc-go').disabled);};

await pick(plainFile);
console.log('a plain export       :',await P.textContent('#enc-msg'));
mark(/not encrypted/i.test(await P.textContent('#enc-msg'))&&await P.isHidden('#enc-box'),'a plain JSON export is pointed at the box and Import, not asked for a passphrase');
await pick(junkFile);
console.log('some other file      :',await P.textContent('#enc-msg'));
mark(/isn.t a News backup/i.test(await P.textContent('#enc-msg'))&&await P.isHidden('#enc-box'),'any other file is refused');
let t0=Date.now();await pick(slowFile);
console.log('1e9 rounds           :',await P.textContent('#enc-msg'),'·',Date.now()-t0,'ms');
mark(await P.isHidden('#enc-box')&&Date.now()-t0<2000,'a file asking for a billion rounds is refused rather than tying the phone up');
await pick(newerFile);
console.log('a newer format       :',await P.textContent('#enc-msg'));
mark(/newer/i.test(await P.textContent('#enc-msg')),'a newer format says to update, rather than "wrong passphrase"');
mark(await unchanged(),'none of that changed anything');

await pick(file);
mark(await P.isVisible('#enc-pass')&&await P.isHidden('#enc-pass2'),'a backup asks for its passphrase, once');
await P.fill('#enc-pass','maple river candles');await go();
console.log('wrong passphrase     :',await P.textContent('#enc-err'));
mark(/wrong passphrase/i.test(await P.textContent('#enc-err'))&&await unchanged(),'a wrong passphrase says so, and changes nothing');
await P.click('#enc-cancel');
await pick(tamperedFile);await P.fill('#enc-pass',PASS);await go();
console.log('damaged file         :',await P.textContent('#enc-err'));
mark(/damaged/i.test(await P.textContent('#enc-err'))&&await unchanged(),'a damaged file is caught by the cipher, not imported as garbage');
await P.click('#enc-cancel');

await pick(file);await P.fill('#enc-pass',PASS);await go();
const offer=await P.textContent('#enc-box');
console.log('offer                :',(await P.textContent('#enc-sum')).replace(/\s+/g,' '));
console.log('                      ',await P.textContent('#enc-err'));
mark(/2 feeds/.test(offer)&&/1 muted word/.test(offer)&&/news-relay\.me\.workers\.dev, on/.test(offer),'before anything changes, it says what the file holds');
mark(!offer.includes(KEY),'naming the relay by host only');
mark(/replace/i.test(await P.textContent('#enc-go'))&&await unchanged(),'and waits to be told to replace');
await P.click('#enc-cancel');await P.waitForTimeout(100);
mark(await P.isHidden('#enc-box')&&await unchanged(),'Cancel leaves everything as it was');

await pick(file);await P.fill('#enc-pass',PASS);await go();
await P.click('#enc-go');await P.waitForTimeout(300);
const after=await phone.cfgNow();
mark(after.ownRelay===OWN&&after.ownRelayOn===true,'Replace brings the relay and its key, switched on as it was');
mark(after.feeds.map(f=>f.name).join()==='CBC Canada,Desk Tech'&&after.muted.join()==='desk word','and the feeds and muted words with it');
const ownMsg=await P.textContent('#own-msg');
console.log('own relay now        :',ownMsg);
mark(/news-relay\.me\.workers\.dev — on/.test(ownMsg)&&await P.isChecked('#s-own'),'Settings shows the relay on at once, without closing and reopening');
mark(await P.inputValue('#own-relay')===MASKED,'with the key masked in the box');
mark(await P.inputValue('#mute')==='desk word','and the muted words box shows what arrived');
mark(!(await P.evaluate(()=>document.body.innerText)).includes(KEY),'the key appears nowhere on screen');
mark(await P.evaluate(()=>localStorage.getItem('breaking.v1.routes'))==='{}','the route memo is forgotten, as it is when relays change by hand');
mark(await P.isHidden('#enc-box')&&await P.inputValue('#enc-pass')==='','and the passphrase is gone from the page');
console.log('says                 :',await P.textContent('#enc-msg'));

await P.click('#close-settings');await P.waitForTimeout(400);
hits.length=0;await P.click('#refresh');await P.waitForTimeout(3500);
console.log('status               :',await P.textContent('#status'));
mark(/CBC Canada story 0/.test(await P.evaluate(()=>document.body.innerText))&&hits.length>0,'the next refresh comes in through the relay that arrived');

// The accented passphrase, typed the other way.
await P.click('#open-settings');await P.waitForTimeout(300);
await pick(accentedFile);await P.fill('#enc-pass',ACCENTED.normalize('NFD'));await go();
mark(/replace/i.test(await P.textContent('#enc-go')),'an accented passphrase opens whichever way its letters were composed');
await P.click('#enc-cancel');

// Leaving Settings mid-way leaves nothing behind.
await pick(file);await P.fill('#enc-pass',PASS);
await P.click('#close-settings');await P.waitForTimeout(300);
await P.click('#open-settings');await P.waitForTimeout(300);
mark(await P.isHidden('#enc-box')&&await P.inputValue('#enc-pass')==='','closing Settings mid-way clears the passphrase');

/* ------------------------------------------- the paste-in Import, beside it */
console.log('\nImport box');
const other=await device({migrated:22,feeds:PHONE_FEEDS,proxies:PROXIES,muted:['phone word']},'iPhone 14 Pro');
const O=other.p;
await O.click('#open-settings');await O.waitForTimeout(300);
const before2=JSON.stringify(await other.cfgNow());
for (const junk of ['{}','5','{"feeds":"no"}']) {
  await O.fill('#io',junk);await O.click('#io-import');await O.waitForTimeout(150);
}
console.log('refused with         :',[...new Set(other.dialogs)].join(' | '));
mark(JSON.stringify(await other.cfgNow())===before2&&other.dialogs.length===3,'JSON that is not a config is refused, not taken as "reset to defaults"');
await O.fill('#io',JSON.stringify(inner.cfg,null,2));await O.click('#io-import');await O.waitForTimeout(300);
const ownMsg2=await O.textContent('#own-msg');
console.log('own relay now        :',ownMsg2);
mark(/news-relay\.me\.workers\.dev — on/.test(ownMsg2)&&await O.isChecked('#s-own'),'a pasted import shows its relay at once too');
mark((await other.cfgNow()).ownRelay===OWN,'and keeps the key');

console.log('\nerrors:',allErrs.length?allErrs:'none');
if(allErrs.length) mark(false,'page errors');
await b.close();srv.close();fs.rmSync(TMP,{recursive:true,force:true});
