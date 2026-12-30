const {chromium}=require('playwright');
const fs=require('fs'), assert=require('node:assert/strict');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../xjtu抢课神器.user.js'),'utf8');
const demo=fs.readFileSync(process.argv[2],'utf8').replace('<meta charset','<meta name=houke-demo><meta charset').replace('../xjtu-course-helper.user.js','/hk.js');
const ai={enabled:true,code:'COMP551605',group:'01',teacher:'刘欢'}, g={enabled:true,code:'COMP551805',group:'01',teacher:'赵玺'};
const tests=[];
function test(name,options,plan,expected,submits,prep){tests.push({name,options,plan,expected,submits,prep});}
test('other class not touched',{multipleClasses:true},{},'已完成',['ai']);
test('already enrolled',{preselected:['ai']},{},'目标已选',[]);
test('only alert',{},{mode:'alert'},'发现余位',[]);
test('busy before opening',{},{},'已暂停',[],p=>p.evaluate(()=>document.querySelector('h1').textContent='请求过于频繁'));
test('unknown navigation',{aiResult:'navigate'},{},'待核实',['ai']);
test('conflict',{aiResult:'conflict'},{},'待核实',['ai']);
test('failure then retry',{aiResult:'failure',failOnce:true},{},'已完成',['ai','ai']);
test('elective cross-page',{pagination:true,extraFilters:true},{targets:[g,ai]},'已完成',['ai','graphics']);
test('strict',{graphicsSeats:false},{policy:'strict',targets:[g,ai]},'等待余位',[]);
test('first',{graphicsSeats:true},{policy:'one',targets:[g,ai]},'已完成',['graphics']);
test('unknown seats',{unavailable:true},{targets:[g]},'等待余位',[]);
test('unknown toast',{aiResult:'toast-only'},{},'待核实',['ai']);
test('separate tabs',{tabs:true,extraFilters:true,graphicsSeats:true},{targets:[{...g,route:{tab:'主修推荐课程',word:'COMP551805',filters:[{id:'nature',title:'课程性质',value:'选修'}],page:1}},{...ai,route:{tab:'基础通识类（核心/选修）',word:'COMP551605',filters:[],page:1}}]},'已完成',['graphics','ai']);
(async()=>{const b=await chromium.launch({channel:process.env.BROWSER_CHANNEL || (process.platform==='win32'?'msedge':undefined),headless:true,chromiumSandbox:true});
async function worker(){
 while(tests.length) {
 const {name,options,plan,expected,submits,prep}=tests.shift();
 let p=await b.newPage();p.setDefaultTimeout(12000);
 try{
 await p.route('**/*',r=>r.request().url()==='http://localhost/'?r.fulfill({contentType:'text/html; charset=utf-8',body:demo}):r.request().url()==='http://localhost/hk.js'?r.fulfill({contentType:'text/javascript; charset=utf-8',body:src}):r.abort());
 await p.addInitScript(({o,c})=>{if(!sessionStorage.scenario){sessionStorage.scenario=JSON.stringify(o);localStorage['hk.sim.plan']=JSON.stringify(c);}}, {o:options,c:{gap:2,settle:310,targets:[ai],...plan}});
 await p.goto('http://localhost/');
 await p.selectOption('#nature','elective');if(prep) await prep(p);
 await p.click('#preview');
 await p.waitForFunction(()=>{let el=document.querySelector('#houke-panel').shadowRoot;return !el.querySelector('#preview').disabled});
 if(await p.isEnabled('#start'))await p.click('#start');
 await p.waitForFunction(phase=>document.querySelector('#houke-panel')?.shadowRoot.querySelector('#phase').innerText===phase,expected,{timeout:expected==='待核实'?24200:14000});
 const events=await p.evaluate(()=>window.events);
 assert.deepEqual(events.filter(e=>e.startsWith('submit:')).map(s=>s.split(':')[1]),submits);
 assert.ok(!events.some(e=>/WRONG|DROP|detail:/.test(e)));
 console.log('PASS',name,events.join(' '));
 }catch(e){console.log('FAIL',name,e.message.slice(0,180),await p.locator('#events').textContent({timeout:1200}).catch(()=>''),await p.evaluate(()=>window.events).catch(()=>''));process.exitCode=1;}finally{await p.close();}
 }
}
try{await Promise.all(Array.from({length:4},worker));}finally{await b.close()}})();
