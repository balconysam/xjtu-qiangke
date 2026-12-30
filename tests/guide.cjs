const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const url=pathToFileURL(require('node:path').join(__dirname,'../index.html')).href;
const src=fs.readFileSync(require('node:path').join(__dirname,'../xjtu抢课神器.user.js'),'utf8');
(async()=>{
 const b=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined),headless:true,chromiumSandbox:true});
 try{
 const ctx=await b.newContext({offline:true,serviceWorkers:'block',reducedMotion:'reduce'});
 const p=await ctx.newPage();p.setDefaultTimeout(3500);let errors=[],requests=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
 p.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
 // Only capture clipboard calls in the test page. Do not overwrite the system clipboard.
 await p.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>{window.copied=s}}});});
 await p.goto(url);
 console.log('bytes from textarea',Buffer.byteLength(await p.inputValue('#src')));
 await p.setViewportSize({width:1400,height:920});
 await p.evaluate(()=>window.scrollTo(0,0));
 for(const [width,height] of [[1280,680],[965,770],[785,740],[399,865],[320,720]]){
  await p.setViewportSize({width,height});
  const dims=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,document.querySelector('main').offsetHeight]);console.log(dims);
  if(dims[0]!==dims[1])console.log(await p.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right])));
  assert.equal(dims[0],dims[1]);
 }
 await p.setViewportSize({width:1280,height:780});
 assert.ok((await p.inputValue('#src'))===src.replace(/\r\n/g,'\n'));
 await p.click('header .copyScript');assert.ok((await p.evaluate(()=>window.copied))===src.replace(/\r\n/g,'\n'));
 await p.click('#copyAddress');assert.equal(await p.evaluate(()=>window.copied),'edge://extensions/');
 await p.click('#sourceToggle');assert.ok(await p.locator('#src').isVisible());
 await p.click('#selectAll');assert.equal(await p.evaluate(()=>document.querySelector('#src').selectionEnd),src.replace(/\r\n/g,'\n').length);
 await p.click('#closeSrc');await p.click('.sourcebar .copyScript');
 assert.ok((await p.evaluate(()=>window.copied))===src.replace(/\r\n/g,'\n'));
 await p.click('#zoom');await p.waitForSelector('dialog[open] img');await p.click('#closePic');
 for(const id of ['install','use','more','faq'])await p.click('nav a[href="#'+id+'"]');
 for(const s of await p.locator('details summary').all()){await s.click();await s.click();}
 const bad=await p.evaluate(()=>[...document.querySelectorAll('a[href^="#"],svg use')].map(a=>a.getAttribute('href')).filter(x=>!document.querySelector(x)));
 assert.deepEqual(bad,[]);
 await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('rejected')};document.execCommand=()=>false});
 await p.click('header .copyScript');assert.ok(await p.isVisible('#src'));assert.equal(await p.evaluate(()=>document.querySelector('#src').selectionEnd),src.replace(/\r\n/g,'\n').length);
 await p.click('#closeSrc');await p.click('#copyAddress');assert.equal(await p.evaluate(()=>String(getSelection())),'edge://extensions/');
 assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
 assert.equal(await p.locator('#houke-panel').count(),0);
 console.log('PASS single page, clipboard contents, code fallback, anchors, figure, disclosures, no network or userscript execution.');
 }finally{await b.close()}
})()
