// 本地 Edge/Chromium 测试。加载本地文件，测试上下文断网。
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), {pathToFileURL}=require('node:url');
const fixture=fs.readFileSync(path.join(__dirname,'fixture.html'),'utf8');
const script=fs.readFileSync(path.join(__dirname,'../xjtu抢课神器.user.js'),'utf8');
const tmp=path.join(__dirname,'.local-'+process.pid+'.html');
fs.writeFileSync(tmp,fixture.replace('<script id="engine" src="../xjtu抢课神器.user.js"></script>',()=>'<script id="engine">'+script+'</script>'),{flag:'wx'});
process.on('exit',()=>fs.unlinkSync(tmp));
const file=pathToFileURL(tmp).href;
const cases=[];
const test=(name,body)=>cases.push({name,body});
const phase=(p,s,timeout=6500)=>p.waitForFunction(s=>document.querySelector('#houke-panel')?.shadowRoot.getElementById('phase')?.textContent===s,s,{timeout});
async function preview(p){await p.click('#preview');await phase(p,'预览完成');}
async function start(p){await preview(p);await p.click('#start');}
const selected=p=>p.evaluate(()=>sessionStorage.selected||'');
const field=(p,n)=>p.locator('#rows .inputs input').nth(n);
async function stop(p){await p.click('#stop');await phase(p,'已停止');}
test('离线演练与安装代码一致',async p=>{
 const source=fs.readFileSync(path.join(__dirname,'../xjtu抢课神器.user.js'),'utf8');
 assert.equal((await p.locator('#engine').textContent()).trim(),source.trim());
 await p.click('#copy');
 assert.match(await p.innerText('#copied'),/复制/);
});
test('名称和收起状态一致',async p=>{
 const source=await p.locator('#engine').textContent();
 assert.match(source,/^\/\/ @name\s+xjtu抢课神器\s*$/m);
 assert.equal(await p.innerText('#houke-panel header strong'),'xjtu抢课神器');
 assert.match(await p.innerText('#houke-panel header small'),/v1\.1\.0/);
 await p.click('#hide');assert.match(await p.innerText('#miniText'),/^xjtu抢课神器/);
});
test('间隔为零、小数或超过300时禁止启动',async p=>{
 assert.equal(await p.getAttribute('#gap','min'),'1');
 for(const v of ['0','0.5','301']){
   await p.fill('#gap',v);await p.click('#preview');await phase(p,'已暂停');
   assert.equal(await p.isEnabled('#start'),false);assert.match(await p.innerText('#message'),/1 到 300/);
 }
});
test('修改已有间隔为1秒，重新载入后仍有效',async p=>{
 await p.fill('#gap','5');await p.reload();assert.equal(await p.inputValue('#gap'),'5');
 await p.fill('#gap','1');await p.reload();assert.equal(await p.inputValue('#gap'),'1');
 await preview(p);assert.equal(await p.isEnabled('#start'),true);
});
test('预览只展开，满员不点另一个班',async p=>{
 await preview(p);assert.match(await p.innerText('#s0'),/满员/);
 assert.equal(await selected(p),'');assert.equal(await p.locator('.yes').count(),0);
});
test('自动刷新，恢复后仅提交正确班级',async p=>{
 await p.fill('#gap','1');
 await p.evaluate(()=>{
   const phase=document.querySelector('#houke-panel').shadowRoot.getElementById('phase');
   let started;
   new MutationObserver(()=>{if(phase.textContent==='等待余位' && !started) started=performance.now();}).observe(phase,{childList:true});
   addEventListener('pagehide',()=>{sessionStorage.elapsed=String(performance.now()-started);},{once:true});
 });
 await start(p);await phase(p,'等待余位');await p.click('#release');
 await phase(p,'已完成',9500);
 assert.equal(await selected(p),'01');assert.equal(await p.innerText('#count'),'第 2 次加载');
 assert.equal(await p.inputValue('#gap'),'1');
 const elapsed=await p.evaluate(()=>Number(sessionStorage.elapsed));
 console.log('倒计时开始到旧页面卸载',elapsed.toFixed(0),'ms');
 assert.ok(elapsed>=970 && elapsed<1950);
 assert.equal(await p.evaluate(()=>localStorage.getItem('hk.sim.pending')),null);
});
test('停止后跨过原定刷新时间也不操作',async p=>{
 await p.fill('#gap','1');await start(p);await phase(p,'等待余位');await stop(p);
 await p.click('#release');await p.waitForTimeout(2600);
 assert.equal(await selected(p),'');assert.equal(await p.innerText('#count'),'第 1 次加载');
});
test('确认界面延迟时停止，不会补点',async p=>{
 await p.click('#release');await preview(p);
 await p.evaluate(()=>{
   const c=document.querySelector('.lesson'),f=c.onclick;
   c.onclick=()=>setTimeout(f,750);
 });
 await p.click('#start');await stop(p);await p.waitForTimeout(950);
 assert.equal(await selected(p),'');
});
test('仅提醒模式没有确认点击',async p=>{
 await p.click('#release');await p.selectOption('#mode','alert');await start(p);
 await phase(p,'发现余位');assert.equal(await selected(p),'');assert.equal(await p.locator('.yes').count(),0);
});
test('重新编辑会作废旧预览',async p=>{
 await preview(p);await field(p,1).fill('02');assert.equal(await p.isEnabled('#start'),false);
 await p.reload();assert.equal(await field(p,1).inputValue(),'02');assert.equal(await p.isEnabled('#start'),false);
});
test('重复目标不启动',async p=>{
 await p.click('#batch');await p.fill('#lines','DEMO1001|[01]|林老师');await p.click('#apply');await p.click('#preview');
 await phase(p,'已暂停');assert.match(await p.innerText('#message'),/重复/);assert.equal(await p.isEnabled('#start'),false);
});
test('同号备选班只选其一',async p=>{
 await p.click('#batch');await p.fill('#lines','DEMO1001|02|王老师');await p.click('#apply');
 await start(p);await phase(p,'已完成');assert.equal(await selected(p),'02');
});
test('未开放页不轮询',async p=>{
 await p.evaluate(()=>{document.querySelector('h1').textContent='当前选课系统暂未开放，请关注教务处官网选课通知！';});
 await p.click('#preview');await phase(p,'已暂停');assert.match(await p.innerText('#message'),/尚未开放/);assert.equal(await selected(p),'');
});
test('验证提示中止运行',async p=>{
 await start(p);await phase(p,'等待余位');
 await p.evaluate(()=>document.querySelector('h1').textContent='请输入验证码');await phase(p,'已暂停');
 assert.equal(await selected(p),'');assert.match(await p.innerText('#message'),/验证/);
});
test('待核实阻止刷新后重复提交',async p=>{
 await p.evaluate(()=>localStorage.setItem('hk.sim.pending',JSON.stringify({target:'DEMO1001',at:'10:00'})));
 await p.reload();await phase(p,'待核实');
 assert.equal(await p.isEnabled('#start'),false);assert.equal(await p.isEnabled('#preview'),false);
 p.once('dialog',d=>d.accept());await p.click('#unlock');await phase(p,'已解除暂停');
 assert.equal(await p.isEnabled('#start'),false);assert.ok(await p.isEnabled('#preview'));
});
test('两标签互斥',async p=>{
 const b=await p.context().newPage();await b.goto(file);await preview(b);
 await start(p);await phase(p,'等待余位');
 await b.click('#start');await phase(b,'已暂停');assert.match(await b.innerText('#message'),/另一个/);await stop(p);
});
test('窄屏换边、收起与展开',async p=>{
 await p.setViewportSize({width:360,height:620});
 await p.click('#dock');assert.ok(await p.locator('#houke-panel').evaluate(e=>e.hasAttribute('left')));
 const rect=await p.locator('#houke-panel main').boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=360&&rect.y+rect.height<=620);
 await p.click('#hide');await p.click('#mini');assert.ok(await p.isVisible('#preview'));
});
test('相似课程号不串课',async p=>{
 await field(p,0).fill('DEMO100');await p.click('#preview');await phase(p,'已暂停');
 assert.ok(!await p.isEnabled('#start'));assert.equal(await selected(p),'');
});
test('错误班号不退而匹配其他教师',async p=>{
 await p.click('#release');await field(p,1).fill('02');await p.click('#preview');await phase(p,'已暂停');
 assert.ok(!await p.isEnabled('#start'));assert.equal(await selected(p),'');
});
test('只填教师时锁定唯一班号',async p=>{
 await field(p,1).fill('');await field(p,2).fill('王老师');await start(p);await phase(p,'已完成');
 assert.equal(await selected(p),'02');
});
test('数量不明且不可选时继续等',async p=>{
 await p.click('.heading');await p.evaluate(()=>document.querySelector('.lesson span:last-child').textContent='133 不可选');
 await start(p);await phase(p,'等待余位');assert.equal(await selected(p),'');await stop(p);
});
(async()=>{
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined),chromiumSandbox:true});
 console.log('Chromium',browser.version());
 let count=0;
 async function worker(){
  while(cases.length){
   const {name,body}=cases.shift();
   const context=await browser.newContext({viewport:{width:1370,height:895},offline:true});
   await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copied=text}}}));
   const p=await context.newPage();
   p.setDefaultTimeout(6000);
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   try{
    await p.goto(file);await body(p);assert.deepEqual(errors,[]);console.log('PASS',name);count++;
   }catch(e){console.error('FAIL',name,e.message.slice(0,450),errors,await p.locator('#events').textContent({timeout:800}).catch(()=>''));process.exitCode=1;}
   finally{await p.context().close();}
  }
 }
 try{await Promise.all([worker(),worker(),worker()]);}finally{await browser.close();}
 console.log('Passed',count);
})();
