// ==UserScript==
// @name         xjtu抢课神器
// @namespace    local.houke.xjtu
// @version      1.1.0
// @description  预览教学班、轮询余位、按顺序选课或只提醒。仅操作当前登录页。
// @match        https://xkfw.xjtu.edu.cn/xsxkapp/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

// 页面流程参考 Wuzhilai/xjtu-course-helper v1.4.0，独立实现。见 README。
(() => {
  'use strict';
  const local = (location.protocol === 'file:' || ['localhost','127.0.0.1'].includes(location.hostname))
    && document.querySelector('meta[name=houke-demo]');
  const official = location.origin === 'https://xkfw.xjtu.edu.cn' && location.pathname.startsWith('/xsxkapp/');
  if ((!local && !official) || self !== top || document.getElementById('houke-panel')) return;

  const prefix = local ? 'hk.sim.' : 'hk.v1.';
  const key = name => prefix + name;
  const take = (store, name, fallback) => JSON.parse(store.getItem(key(name)) || 'null') ?? fallback;
  const put = (store, name, value) => store.setItem(key(name), JSON.stringify(value));
  const pending = () => take(localStorage, 'pending', null);
  const empty = () => ({code:'', group:'', teacher:'', enabled:true, route:null});
  const defaults = {
    targets:[empty()], policy:'all', mode:'auto', gap:5, minutes:0, pages:10, settle:900,
    rowCSS:'', entryCSS:'', cardCSS:'', searchCSS:'', notice:false
  };
  let cfg, ticket;
  try {
    cfg = {...defaults, ...take(localStorage,'plan',{})};
    ticket = take(sessionStorage,'next',null);
    sessionStorage.removeItem(key('next'));
    pending();
  } catch {
    alert('xjtu抢课神器无法读取本地存储，已停止。请检查网站存储权限。'); return;
  }
  const norm = s => String(s ?? '').normalize('NFKC').replace(/【/g,'[').replace(/】/g,']').trim();
  const flat = s => norm(s).replace(/\s/g,'');
  const clean = t => ({...t, code:norm(t.code).toUpperCase(), group:flat(t.group).replace(/^\[([^\]]+)\]$/,'$1'), teacher:norm(t.teacher)});
  const label = t => [t.code,t.group && `[${t.group}]`,t.teacher].filter(Boolean).join(' ');
  const clock = () => new Date().toTimeString().slice(0,8);
  const fail = msg => {throw new Error(msg);};
  const visible = e => !!e?.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible' && !e.closest('[aria-hidden=true],[hidden]');
  const list = (css, scope=document) => [...scope.querySelectorAll(css)].filter(visible);
  const read = el => norm(el.innerText ?? el.textContent);
  const exact = (el,word) => flat(el.tagName==='INPUT' ? el.value : read(el)) === flat(word);
  const lowest = arr => arr.filter(a => !arr.some(b => a!==b && a.contains(b)));
  const buttons = 'button,a,input[type=button],input[type=submit],[role=button],span,div';
  const named = (root,name) => lowest(list(buttons,root).filter(el => exact(el,name)));
  const usable = e => visible(e) && !e.closest('[disabled],[aria-disabled=true],.disabled,.is-disabled,[inert]') && getComputedStyle(e).pointerEvents !== 'none';
  const one = (a,msg) => a.length===1 ? a[0] : fail(msg);
  const modal = '[role=dialog],.el-dialog,.el-message-box,.modal.in,.modal.show,.bh-dialog,.layui-layer-dialog,.layui-layer-page';
  const alerts = modal+',.el-message,.toast,[role=alert],.layui-layer-msg,.messager-body,.bh-tip,.bh-toast,.ant-message,.alert,.ivu-message';
  const loading = '.el-loading-mask,.datagrid-mask,[aria-busy=true],.layui-layer-loading,.bh-loading';
  const allText = () => document.body.innerText;
  const closed = () => /选课系统暂未开放|选课系统尚未开放|不在选课时间|当前不在选课阶段|当前选课轮次未开始/.test(flat(allText()));
  function barrier() {
    if (document.getElementById('xjtu-helper-host')) fail('检测到另一版选课助手，请停用旧脚本并刷新。');
    if (closed()) fail('系统尚未开放。可以先填清单，开放后进入课程栏目再预览。');
    const s = flat(allText());
    if (list('input[type=password]').length || /登录失效|登录已?超时|请重新登录|会话已?过期|请先登录/.test(s)) fail('登录失效，请重新登录并重新预览。');
    if (list('input[id*=captcha i],input[name*=captcha i],iframe[src*=captcha i]').length || /验证码|滑块验证|人机验证|安全验证/.test(s)) fail('遇到验证，请手动处理。');
    if (/访问过?于?频繁|操作过?于?频繁|请求过?于?频繁|系统繁忙|请求限流|服务不可用|访问受限|TooManyRequests/i.test(s)) fail('系统繁忙或限制访问，请稍后再试。');
    if (!navigator.onLine && !local) fail('网络已断开，请恢复连接后重试。');
  }
  let busy=false, previewOK=false, logs=[], statuses=[], rounds=0, completed=[], run=null, startTime=0;
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
  function guard() {
    if (!run || run.signal.aborted) fail('已停止。');
    if (cfg.minutes && startTime && Date.now()-startTime >= cfg.minutes*60000) fail('已到设定时长，停止运行。');
  }
  async function until(test,ms,msg,delay=110) {
    const end=Date.now()+ms;
    do {
      guard(); barrier();
      const v=test(); if (v) return v;
      await wait(delay);
    } while (Date.now()<end);
    fail(msg);
  }
  async function settled() {
    await wait(cfg.settle);
    await until(()=>!list(loading).length,18000,'页面加载超时，请检查网络。');
  }
  function safeClick(el) {
    guard(); barrier();
    const a=el.closest('a[href]');
    if (!usable(el) || (a && !/^(?:#|javascript:|$)/i.test(a.getAttribute('href').trim()))) fail('控件不可用或会跳转，请手动定位。');
    el.click();
  }

  // 只恢复课程列表中的栏目、可见单选下拉框与关键词，不读取登录表单。
  const tabs = () => lowest(list('[role=tab],nav button,nav a,a,li,button').filter(e=>{
    const s=read(e);
    return s.length<60 && /课程|主修|辅修|重修|通识|体育|跨专业|跨年级|公共选修/.test(s)
      && !/退选|退课|提交|确认|已选课程|取消|换班/.test(s) && !e.closest(modal);
  }));
  const active = e => !!e.closest('.active,.on,.selected,.current,[aria-selected=true],[aria-current=page]');
  function fields() {
    return list('select:not([multiple])').filter(e=>!e.closest(modal)).map(e=>{
      const outer = e.labels?.[0] || e.parentElement;
      const text = outer.innerText.split(e.options[0]?.text || '\n')[0];
      const title = flat(e.getAttribute('aria-label') || (text.length<40 && text) || e.previousElementSibling?.innerText || '').replace(/[:：]$/,'');
      return {el:e, id:e.id||'', title, value:norm(e.selectedOptions[0]?.text)};
    }).filter(f => f.value && (f.id || f.title) && !/学年|学期|选课轮次|批次|用户|学生|身份/.test(f.title));
  }
  const keyword = () => list('input[placeholder*=关键字],input[placeholder*=关键词]').filter(el=>!el.closest(modal));
  function pager() {
    const hits=[...norm(allText()).matchAll(/共\s*(\d+)\s*页.{0,30}?当前\s*第?\s*(\d+)\s*页/gs)];
    if (hits.length>1) fail('出现多组分页，无法唯一定位。');
    return hits.length ? {max:+hits[0][1]||1, now:+hits[0][2]||1} : null;
  }
  function capture() {
    const chosen=tabs().filter(active);
    const inputs=keyword();
    return {tab:chosen.length===1?read(chosen[0]):'',filters:fields().map(({id,title,value})=>({id,title,value})),
      word:inputs.length===1 ? inputs[0].value : null, page:pager()?.now||1};
  }
  const summary = r => [r.tab,...r.filters.filter(f=>!/^(-*请选择-*)$/.test(f.value)).map(f=>f.value),r.word,`第 ${r.page} 页`].filter(Boolean).join(' · ');
  function lookup(f) {
    const ff=fields(), id=f.id && ff.find(x=>x.id===f.id);
    return id || one(ff.filter(x=>x.title && x.title===f.title),`找不到唯一的“${f.title||f.id}”筛选框。`);
  }
  async function route(r) {
    if (r.tab) {
      const get=()=>one(tabs().filter(e=>exact(e,r.tab)),`请先手动进入“${r.tab}”。`);
      if (!active(get())) {safeClick(get()); await settled(); if(!active(get())) fail('栏目切换未生效。');}
    }
    for (let pass=0;pass<2;pass++) {
      for (const f of r.filters) {
        const b=lookup(f);
        if (b.value===f.value) continue;
        const opt=one([...b.el.options].filter(o=>norm(o.text)===f.value && !o.disabled),`无法恢复“${f.value}”。`);
        if (!usable(b.el)) fail('筛选项已被禁用。');
        b.el.selectedIndex=opt.index;
        for (const ev of ['input','change']) b.el.dispatchEvent(new Event(ev,{bubbles:true}));
        await settled();
      }
      if (r.filters.every(f=>lookup(f).value===f.value)) break;
      if (pass) fail('筛选条件相互重置，请重新定位。');
    }
    if (r.word!==null) {
      const input=one(keyword(),'无法定位关键词输入框。');
      if (input.value!==r.word) {
        if(!usable(input)) fail('关键词输入框不可用。');
        input.value=r.word;
        for(const ev of ['input','change']) input.dispatchEvent(new Event(ev,{bubbles:true}));
        if (cfg.searchCSS) {
          const btn=one(list(cfg.searchCSS),'搜索按钮不唯一。');
          if (!/^(搜索|查询|查找|检索)$/.test(flat(btn.value || read(btn) || btn.title))) fail('搜索按钮文字不匹配。');
          safeClick(btn);
        } else input.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'Enter',code:'Enter',keyCode:13,which:13}));
        await settled();
        if (keyword()[0]?.value!==r.word) fail('关键词未能恢复。');
      }
    }
  }
  async function jump(page) {
    for(let i=0;i<=cfg.pages;i++){
      const p=pager();
      if (!p || page>p.max || i===cfg.pages && p.now!==page) fail('页码不可达，请缩小搜索范围。');
      if (p.now===page) return;
      const step=Math.sign(page-p.now);
      const btn=one(named(document,step>0?'下一页':'上一页'),'无法识别翻页按钮。');
      safeClick(btn); await settled();
      await until(()=>pager()?.now===p.now+step,3500,'翻页未生效，已停止。');
    }
  }

  // 课程边界从精确课程号向上查找，不能包含另一门课。
  const token = code => new RegExp('(^|[^A-Z0-9_-])'+code+'(?![A-Z0-9_-])','i');
  const blocks = 'article,section,div,td,li,tr,dd,fieldset';
  const groups = e => [...flat(read(e)).matchAll(/\[([A-Za-z0-9_-]{1,24})\]/g)].map(m=>m[1]);
  const codes = el => new Set(read(el).match(/\b[A-Z]{2,}[A-Z0-9_-]*\d[A-Z0-9_-]{2,}\b/g)||[]);
  function course(t) {
    const re=token(t.code);
    if (cfg.rowCSS) {
      const a=lowest(list(cfg.rowCSS).filter(e=>re.test(read(e))));
      if (!a.length) return null;
      const row=one(a,`${t.code} 有多个匹配行。`);
      if(codes(row).size>1) fail('指定范围包含多门课程。');
      return {row};
    }
    const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    const entries=new Set();
    for(let n=w.nextNode();n;n=w.nextNode()){
      if(!re.test(norm(n.nodeValue))) continue;
      const e=n.parentElement;
      if(visible(e)&&!e.closest('select,nav,textarea,script,style,'+alerts)) entries.add(e);
    }
    if(!entries.size) return null;
    const marker=one(lowest([...entries]),`${t.code} 出现多处，请限定课程行 CSS。`);
    let row=marker;
    for (let i=0;i<12;i++){
      const p=row.parentElement;
      if(!p || p.matches('main,body,html,form') || p.querySelector('select,nav,input[type=password]') || read(p).length>6000 || codes(p).size>1) break;
      row=p;
      if(row.matches('article,.course,.course-row,.course-item,[data-course]')) break;
    }
    return {row,marker};
  }
  function capacity(text) {
    const full=/人数已满|容量已满|名额已满|余量不足/.test(text);
    const hits=[...text.matchAll(/(?<![\d./])(\d+)\s*\/\s*(\d+)\s*(不可选|可选)/g)];
    if (hits.length===1) {
      const [,a,b,state]=hits[0], free=+b-Number(a);
      if(+b<1 || free<0) return null;
      const ok=free>0 && !full && state==='可选' && !/不可选|已满|已停开/.test(text);
      return {ok,desc:`${a}/${b} · ${ok?'余 '+free+' 席':full||!free?'满员':'不可选'}`};
    }
    if(!hits.length && (full||/不可选/.test(text))) return {ok:false,desc:full?'满员':'不可选'};
    return null;
  }
  function picked(e) {
    return list('button,a,span,div,em,b,i,strong,[role=button]',e).some(b=>/^(退选|退课|已选|已选课)$/.test(flat(read(b))));
  }
  function identity(e,t) {
    const ids=groups(e);
    if(ids.length!==1 || t.group && ids[0]!==t.group) return false;
    if(!t.teacher) return true;
    const name=norm(t.teacher).replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
    return new RegExp('(?:^|[\\s\\]:、,;/])'+name+'(?=$|[\\s(、,;/]|已选|人数已满)','u').test(read(e)) ||
      list('span,b,em,div,a,strong',e).some(n=>exact(n,t.teacher));
  }
  function cardFor(row,t) {
    const candidates=list(cfg.cardCSS||blocks,row).filter(e=>{
      const text=read(e);
      return text.includes('[') && !token(t.code).test(text) && identity(e,t) && (capacity(text) || picked(e));
    });
    const a=lowest(candidates);
    if(!a.length) return null;
    const face=one(a,`${label(t)} 匹配多个班，请补全或检查班号。`);
    let holder=face;
    while(holder.parentElement && holder.parentElement!==row && !token(t.code).test(read(holder.parentElement)) && groups(holder.parentElement).length===1) holder=holder.parentElement;
    const done=picked(holder), cap=capacity(read(face));
    return {face,holder,row,done,t,ok:!done && !!cap?.ok,desc:done?'已选':cap?.desc,
      group:groups(face)[0],who:read(face).split(/\[\s*[\w-]+\s*\]/)[1]?.trim().split(/[\s(]|已选|人数已满/)[0]?.slice(0,22)||''};
  }
  async function inspect(t,r) {
    await route(r);
    if (list(modal).length) fail('有弹窗，请先手动处理。');
    let page=pager();
    if(!page && (r.page>1 || named(document,'下一页').length)) fail('分页格式无法识别，请用关键词缩小到单页。');
    const first=page?Math.min(r.page,page.max):1;
    const todo=new Set([first]);
    if (page) for(let i=1;i<=Math.min(cfg.pages,page.max);i++) todo.add(i);
    for (const n of todo) {
      if(page) await jump(n);
      const item=course(t); if(!item) continue;
      const {row,marker}=item;
      if (/确认选择/.test(flat(read(row)))) fail('存在未完成的确认卡片，请先手动关闭。');
      let c=cardFor(row,t);
      if(!c) {
        if(groups(row).length && /不可选|可选|人数已满|退选/.test(read(row))) fail(`${label(t)} 未匹配到唯一班级，请核对班号和教师。`);
        const entries=cfg.entryCSS?list(cfg.entryCSS,row):marker?[marker]:lowest(list('span,td,a,div,p',row).filter(e=>token(t.code).test(read(e))));
        const entry=one(entries,`${t.code} 展开入口不唯一。`);
        if(!token(t.code).test(read(entry)) && !/^(展开|查看教学班|[⌄∨+])$/.test(flat(read(entry)))) fail('无法确认展开入口。');
        if (entry.closest('button,a,[role=button]') && /退选|退课|提交|删除|取消|确认|选择/.test(read(entry.closest('button,a,[role=button]')))) fail('课程展开入口包含操作按钮。');
        safeClick(entry);
        c=await until(()=>{const fresh=course(t);return fresh && cardFor(fresh.row,t);},5500,`${label(t)} 未找到班级或人数，请检查展开状态、班号和教师。`);
      }
      r.page=n;
      return c;
    }
    return null;
  }

  // 点击前先留记录。只有目标已选或明确满员才自动解除待核实状态。
  async function submit(c) {
    const {row,holder,face,t}=c;
    guard(); barrier();
    if (pending() || list(modal).length) fail('请先核实上次操作或处理弹窗。');
    const now=course(t);
    const fresh=now && cardFor(now.row,t);
    if(!fresh || now.row!==row || fresh.face!==face) fail('课程刚刚发生变化，请重新预览。');
    if(!fresh.ok) return fresh.done;
    const only=groups(row).length===1;
    if (!only && picked(row)) fail('同一门课程已有已选标记，请先核对班级。');
    const before=new Map(list(alerts).map(n=>[n,read(n)]));
    safeClick(face);
    const confirm=await until(()=>{
      if(!visible(row) || course(t)?.row!==row || list(modal).length) fail('确认区发生变化，已停止，请手动核对。');
      let scope=holder;
      if(!visible(holder) || !row.contains(holder)) {
        if(!only || groups(row).length) fail('原班级卡片丢失，未提交。');
        scope=row;
      }
      if (!/确认选择/.test(flat(read(scope)))) return null;
      if (/退选|退课|换班|改选|替换|冲突/.test(read(scope))) fail('涉及退换课或冲突，已停止。');
      if(groups(scope).length && !identity(scope,t)) fail('确认卡片的班级不符。');
      const a=named(scope,'选择').filter(usable);
      return a.length ? one(a,'确认按钮不唯一。') : null;
    },4000,'未出现本班的“确认选择”，未提交。');
    guard(); barrier();
    if (pending() || !row.contains(confirm) || !usable(confirm) || !exact(confirm,'选择') || list(modal).length) fail('确认状态变化，未提交。');
    put(localStorage,'pending',{target:label(t),at:clock()});
    report('正在确认',label(t)+' · 等待目标班级显示已选','live');
    safeClick(confirm);
    const result=await until(()=>{
      const x=course(t), card=x && cardFor(x.row,t);
      if (card?.done && card.group===c.group) {
        localStorage.removeItem(key('pending')); return {ok:true};
      }
      const received=list(alerts).filter(n=>before.get(n)!==read(n));
      const msg=received.map(read).join(' ');
      if (/冲突|不满足|不符合|无权限|无选课权限|已结束|未开始|超过|上限|重复选课|限制选课/.test(msg)) fail('系统拒绝，请核对。'+msg.slice(0,70));
      if (/人数已满|名额已满|容量已满|容量不足|余量不足|已无余量/.test(msg)) {
        for (const d of list(modal)) {
          if(!received.includes(d) || !/已满|不足|已无余量/.test(read(d))) fail('有其他弹窗，请手动检查。');
          safeClick(one(['确定','知道了','关闭'].flatMap(x=>named(d,x)).filter(usable),'请手动关闭满员提示。'));
        }
        const box=holder.isConnected?holder:only?row:null;
        if(box && flat(read(box)).includes('确认选择')) safeClick(one(named(box,'取消'),'请手动关闭确认卡片。'));
        localStorage.removeItem(key('pending')); return {ok:false};
      }
      if(list(modal).length) fail('出现额外弹窗，请核对结果。');
      return null;
    },20000,'未看到目标班级变为已选，请到“已选课程”核实。');
    return result.ok;
  }

  // 面板使用独立的样式树，不改变学校网页的表单和按钮。
  const host=document.createElement('div');
  host.id='houke-panel';
  document.body.append(host);
  const ui=host.attachShadow({mode:'open'});
  const $=id=>ui.getElementById(id);
  const svg=(d,size=16)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const mark=svg('M3 4.5c4-1 7 .5 9 2.5 2-2 5-3.5 9-2.5v14c-4-1-7 .5-9 2.5-2-2-5-3.5-9-2.5zM12 7v14M6 9l3 1M6 13l3 1M15 12l1.5 1.5L19 10',23);
  ui.innerHTML=`<style>
  :host{all:initial;position:fixed!important;z-index:2147483541!important;right:18px;top:clamp(12px,7vh,84px);font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;color:#1b2a41;--accent:#2455ce;--border:#dde4ef;--muted:#596b83;--bg:#f5f8fc;--hot:#2455ce;color-scheme:light}
  :host([left]){right:auto;left:18px}
  *{box-sizing:border-box} [hidden]{display:none!important}
  main{width:min(398px,calc(100vw - 36px));max-height:calc(100dvh - 2 * clamp(12px,7vh,84px));display:flex;flex-direction:column;background:white;box-shadow:0 15px 50px #142c5c20,0 3px 12px #1d395217;border:1px solid #d6dfed;border-radius:19px;overflow:hidden}
  header,footer{padding:15px 17px;flex:none}header,.line,.tools,.actions,.state,#mini{display:flex;align-items:center;gap:8px}
  header{gap:10px;padding-bottom:12px} header strong{font-size:19px;letter-spacing:1px}header small{font-size:12px;letter-spacing:0;color:var(--muted)}
  .mark{display:grid;place-items:center;width:36px;height:36px;border-radius:11px;background:linear-gradient(145deg,#356bf3,#1843b9);color:#fff;box-shadow:0 4px 9px #264fcd23}
  .grow{flex:1;min-width:0}button,input,select,textarea{font:inherit;color:inherit;margin:0}
  button,summary{cursor:pointer}button{display:inline-flex;gap:5px;justify-content:center;align-items:center;border:0;background:#edf2fb;border-radius:9px;padding:8px 11px;color:#25467b;font-weight:600;transition:background .15s}
  button:hover:not(:disabled){filter:brightness(.95);background-color:#e1eaf9}
  button:disabled{cursor:default;opacity:.46}button:active:not(:disabled){transform:translateY(1px)}
  button.plain{background:transparent;color:var(--muted);font-size:12px;padding:4px 6px;min-height:26px}
  button.icon{padding:5px;min-width:27px}button.link{color:var(--accent)}.tools{gap:1px}
  :focus-visible{outline:2px solid #719cff;outline-offset:1px}
  #info{margin:0 16px 3px;background:#f1f5fc;border-radius:12px;padding:11px 13px;flex:none}
  .state{color:var(--hot);font-size:14px;font-weight:650}.dot{width:8px;height:8px;flex:none;border-radius:50%;background:var(--hot);box-shadow:0 0 0 3px color-mix(in srgb,var(--hot) 12%,transparent)}
  #info[data-tone=good],#info[data-tone=live]{background:#e9f8f4;--hot:#08745f}
  #info[data-tone=warn]{background:#fff5e5;--hot:#9e590b}
  #stat{font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
  #message{overflow-wrap:anywhere;font-size:13px;color:#354963;margin-top:4px;max-height:62px;overflow:auto}
  section{overflow-y:auto;overscroll-behavior:contain;padding:12px 16px 10px;scrollbar-width:thin;scrollbar-color:#c3d2e4 transparent}
  fieldset{border:0;margin:0;padding:0;min-width:0}h3{margin:0;font-size:14px}small,.sub,.tip{font-size:12px;color:var(--muted)}
  .tip{margin:5px 0 0;line-height:1.6}b{font-weight:600} .target{border:1px solid var(--border);border-radius:12px;padding:9px 11px;margin:7px 0 10px}
  .target.off .inputs,.target.off .result{opacity:.48}
  .inputs{display:grid;grid-template-columns:1.45fr .62fr 1fr;gap:7px;margin:6px 0 5px}
  input:not([type=checkbox]),select,textarea{width:100%;min-width:0;display:block;border:1px solid #cfd9e8;background:#fff;padding:6px 7px;border-radius:7px;line-height:20px;font-size:13px;margin-top:4px;color:#182c47}
  input[type=checkbox]{accent-color:var(--accent);width:15px;height:15px}
  label{font-size:12px;color:var(--muted);display:block;min-width:0}
  label.line{font-size:13px;color:#233d60;font-weight:600;gap:6px}
  .target .flag{font-size:12px;color:#465e82}.flag[data-ok=true]{color:#067559;font-weight:600}
  .result{overflow-wrap:anywhere;color:#536883;font-size:12px}
  .selects{display:grid;grid-template-columns:1.14fr 1fr;gap:9px;margin-top:12px}
  summary{color:#455a79;font-size:13px;padding:8px 0;font-weight:550}
  details{border-top:1px solid #e7edf5;margin-top:10px}details+details{margin-top:0}details[open]{padding-bottom:7px}
  details label{margin-bottom:6px}#events{font-size:12px;line-height:1.8;color:#4c6078;max-height:170px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
  footer{border-top:1px solid var(--border);padding-top:12px;box-shadow:0 -4px 10px #20336604}
  .actions>*{height:40px;font-size:14px}.primary,.primary:hover:not(:disabled){background:var(--accent);color:white;flex:1}
  #stop,#stop:hover:not(:disabled){background:#b32f39;color:white;flex:1}
  #mini{box-shadow:0 4px 18px #12233c25;background:#fff;border:1px solid #dce6f2;padding:9px 14px;border-radius:24px;max-width:90vw;color:#1d3d7a}
  #unlock{margin-top:7px;background:#fff;color:#983e15;font-size:12px;padding:5px 9px}
  #bottom{text-align:center}.wide{width:100%}textarea{resize:vertical;font-family:Consolas,monospace}
  @media(max-height:550px){header,footer{padding:7px 12px}#info{padding:6px 10px}#bottom{display:none}}
  @media(max-width:390px){header,footer,section{padding-left:10px;padding-right:10px}header small{display:none}.actions>*{font-size:13px;padding:6px}.target{padding:7px}}
  </style>
  <button id="mini" hidden title="展开xjtu抢课神器">${mark}<span id="miniText"></span></button>
  <main>
    <header><span class="mark">${mark}</span><strong>xjtu抢课神器</strong><small class="grow">${local?'离线演练 · ':''}v1.1.0</small>
      <button class="plain icon" id="dock" title="移到另一侧" aria-label="移到另一侧">${svg('M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4M12 3v18')}</button>
      <button class="plain icon" id="hide" title="收起" aria-label="收起">${svg('M5 12h14',18)}</button>
    </header>
    <div id="info" role="status"><div class="state"><i class="dot"></i><span class="grow" id="phase"></span><span id="stat"></span></div><div id="message"></div><button id="unlock" hidden>已核对选课结果，解除暂停</button></div>
    <section><fieldset id="form">
      <div class="line"><h3 class="grow">选课清单</h3><button id="batch" class="plain">批量录入</button><button class="plain link" id="add">＋ 添加课程</button></div>
      <div id="import" hidden><textarea rows="3" id="lines" placeholder="每行一门，课程号|班号|教师&#10;DEMO1001|01|林老师"></textarea>
      <div class="line"><small class="grow">追加到现有清单</small><button id="apply" class="plain link">添加到清单</button></div></div>
      <div id="rows"></div>
      <div class="selects">
        <label>选课顺序<select id="policy"><option value="all">每轮检查全部</option><option value="one">选中一门就停</option><option value="strict">按顺序逐门等</option></select></label>
        <label>发现余位<select id="mode"><option value="auto">自动选课</option><option value="alert">只提醒我</option></select></label>
      </div>
      <div class="tip" id="hint"></div>
      <div class="selects"><label>每轮间隔（秒）<input type="number" id="gap" min="1" max="300" step="1" required aria-describedby="gapHelp"></label><label>运行分钟（0 不限）<input type="number" id="minutes" min="0" max="1440"></label></div>
      <div id="gapHelp" class="tip">最短 1 秒，从本轮检查结束算起，网页加载另计。</div>
      <details><summary>定位与提醒</summary>
        <label class="line"><input id="notice" type="checkbox">允许桌面通知</label>
        <div class="tip">默认沿用预览时的栏目、筛选和关键词。跨栏目时请为每门课单独记位置。</div>
        <div class="selects"><label>搜索前几页<input id="pages" type="number" min="1" max="50"></label><label>加载等待（毫秒）<input id="settle" type="number" min="300" max="5000"></label></div>
        <details><summary>网页适配 · CSS 选择器</summary>
        <label>课程行<input id="rowCSS"></label><label>展开入口<input id="entryCSS"></label><label>教学班卡片<input id="cardCSS"></label><label>搜索按钮<input id="searchCSS"></label>
        <p class="tip">一般留空。只填写你自己核对过的页面元素。</p></details>
      </details>
    </fieldset><details id="history"><summary>运行记录</summary><div id="events"></div></details></section>
    <footer><div class="actions"><button id="preview">${svg('M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0')}预览匹配</button>
    <button id="start" class="primary" disabled>开始自动选课</button><button id="stop" hidden>停止</button></div>
    <div id="bottom" class="tip"></div></footer>
  </main>`;
  const inputIds=['policy','mode','gap','minutes','pages','settle','notice','rowCSS','entryCSS','cardCSS','searchCSS'];
  function report(phase,msg,tone='',save=true) {
    $('info').dataset.tone=tone;
    $('phase').textContent=phase;
    $('miniText').textContent='xjtu抢课神器 · '+phase+(rounds?' · 第 '+rounds+' 轮':'');
    $('message').textContent=msg;
    $('stat').textContent=(rounds?`第 ${rounds} 轮  ·  `:'')+`${completed.length} 门已选`;
    if(save) {
      logs.unshift(clock()+'  '+phase+'  '+msg);
      logs.length=Math.min(logs.length,50);
      $('events').textContent=logs.join('\n');
    }
  }
  function controls() {
    const hold=pending();
    $('form').disabled=busy;
    $('preview').disabled=busy || !!hold;
    $('start').disabled=!previewOK || !!hold;
    $('start').hidden=busy;
    $('start').textContent=cfg.mode==='alert'?'开始监测':'开始自动选课';
    $('stop').hidden=!busy;
    $('unlock').hidden=busy || !hold;
    $('hint').textContent=cfg.mode==='alert' ? (cfg.policy==='strict'?'只等当前目标，发现余位就提醒并停止。':'只提醒首个发现余位的目标，随后停止。') :
      {all:'有空位就选，满员的下一轮再看。同一课程号只选一个班。',one:'按清单优先级检查，有一门已选就结束。',strict:'第一门满员时一直等，选上后再看下一门。'}[cfg.policy];
    $('bottom').textContent=hold?'请先核对已选课程，避免重复提交':busy?'停止后保留清单，不会退课':!previewOK?'本机自动保存 · 预览不会选课':cfg.mode==='auto'?'开始后会自动点击“选择”，请核对目标':'只提醒，不会提交选课';
  }
  function announce(msg) {
    document.title='【xjtu抢课神器】'+document.title.replace(/^【xjtu抢课神器】/,'');
    try { if(cfg.notice && Notification.permission==='granted') new Notification('xjtu抢课神器',{body:msg}); } catch {}
  }
  function paint(i,stat) {
    statuses[i]=stat;
    const badge=$('s'+i);
    badge.textContent=stat.text; badge.dataset.ok=!!stat.ok;
    $('d'+i).textContent=stat.detail || (cfg.targets[i].route ? summary(cfg.targets[i].route) : '随预览页面');
  }
  function invalidate() {
    previewOK=false; completed=[]; rounds=0; statuses=[];
    for(let i=0;i<cfg.targets.length;i++) paint(i,{text:cfg.targets[i].enabled?'待预览':'已停用'});
    put(localStorage,'plan',cfg);
    controls();
    if(!pending()) report('清单已保存','进入选课栏目后预览，确认教学班和人数。','',false);
  }
  function render() {
    $('rows').replaceChildren();
    cfg.targets.forEach((t,i)=>{
      const div=document.createElement('div');
      div.className='target'+(t.enabled?'':' off');
      div.innerHTML=`<div class="line"><label class="line"><input type="checkbox" aria-label="启用目标 ${i+1}">目标 ${i+1}</label><span id="s${i}" class="grow flag"></span>
        <div class="tools"><button class="plain icon" title="上移" aria-label="上移">${svg('M6 12l6-6 6 6M12 6v13')}</button><button class="plain icon" title="下移" aria-label="下移">${svg('M6 12l6 6 6-6M12 18V5')}</button><button class="plain icon" title="删除" aria-label="删除">${svg('M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7')}</button></div></div>
        <div class="inputs"><label>课程号<input type="text" maxlength="40" placeholder="如 COMP1234"></label><label>班号<input type="text" maxlength="24" placeholder="01"></label><label>教师<input type="text" maxlength="50" placeholder="可留空"></label></div>
        <div class="line"><span class="result grow" id="d${i}"></span><button class="plain link">${t.route?'清除位置':'记住位置'}</button></div>`;
      $('rows').append(div);
      const [use,...inputs]=div.querySelectorAll('input');
      use.checked=t.enabled;
      use.onchange=()=>{t.enabled=use.checked; refreshRows();};
      inputs.forEach((inp,k)=>{
        const field=['code','group','teacher'][k];
        inp.value=t[field]; inp.autocomplete='off';
        inp.oninput=()=>{t[field]=inp.value;invalidate();};
      });
      const [up,down,del,pin]=div.querySelectorAll('button');
      up.disabled=i===0;down.disabled=i===cfg.targets.length-1;
      const move=j=>{cfg.targets.splice(i,1);cfg.targets.splice(j,0,t);refreshRows();};
      up.onclick=()=>move(i-1);down.onclick=()=>move(i+1);
      del.onclick=()=>{cfg.targets.splice(i,1);if(!cfg.targets.length)cfg.targets.push(empty());refreshRows();};
      pin.onclick=handle(()=>{if(!t.route)barrier();t.route=t.route?null:capture();refreshRows();});
      paint(i,statuses[i]||{text:t.enabled?'待预览':'已停用'});
    });
    controls();
  }
  function handle(fn) {
    return async()=>{try{await fn();}catch(e){report('请检查',e.message,'warn');}};
  }
  function refreshRows(){statuses=[];render();invalidate();}
  function fold(on){ui.querySelector('main').hidden=on;$('mini').hidden=!on;put(sessionStorage,'fold',on);}
  $('hide').onclick=()=>fold(true);$('mini').onclick=()=>fold(false);
  $('dock').onclick=()=>put(sessionStorage,'left',host.toggleAttribute('left'));
  $('add').onclick=()=>{cfg.targets.push(empty());refreshRows();$('rows').lastChild.querySelector('input[type=text]').focus();};
  $('batch').onclick=()=>{$('import').hidden=!$('import').hidden;};
  $('apply').onclick=handle(()=>{
    const lines=$('lines').value.trim().split(/\r?\n/).filter(Boolean);
    if(!lines.length) fail('请先填写课程号和班号。');
    const data=lines.map(line=>{
      const [code,group='',teacher='',...rest]=line.split('|');
      if(rest.length) fail('每行请按 课程号|班号|教师 填写。');
      return validateTarget({...empty(),code,group,teacher});
    });
    cfg.targets=cfg.targets.filter(t=>t.code||t.group||t.teacher).concat(data);
    $('import').hidden=true; $('lines').value=''; refreshRows();
  });
  for(const id of inputIds) {
    const el=$(id),prop=el.type==='checkbox'?'checked':'value';
    el[prop]=cfg[id];
    el.oninput=handle(async()=>{
      cfg[id]=el.type==='number' ? el.value===''?'':Number(el.value) : el[prop];
      invalidate();
      if(id==='notice' && cfg.notice && (!window.Notification || await Notification.requestPermission()!=='granted')) {
        el.checked=cfg.notice=false;invalidate();report('通知未开启','浏览器未授权，仍会显示面板和标签页提示。','warn');
      }
    });
  }
  for(const type of ['keydown','keypress','keyup','input','change','click']) ui.addEventListener(type,e=>e.stopPropagation());

  function validateTarget(raw) {
    const t=clean(raw);
    if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(t.code)) fail('课程号请用字母、数字、下划线或短横线。');
    if (t.group && !/^[A-Za-z0-9_-]{1,24}$/.test(t.group)) fail('请检查班号，例如 01。');
    if (!t.group && !t.teacher) fail(t.code+' 至少填班号或教师，建议两项都填。');
    return t;
  }
  function plan() {
    const used=new Set();
    // 运行时 fieldset 已锁定，浏览器会跳过禁用控件的 checkValidity。
    for(const id of ['gap','minutes','pages','settle']){
      const input=$(id), min=Number(input.min), max=Number(input.max), value=cfg[id];
      if(!Number.isInteger(value) || value<min || value>max) {
        fail(`请检查${input.parentNode.textContent}，请填 ${min} 到 ${max} 之间的整数。`);
      }
    }
    for(const id of ['rowCSS','cardCSS','searchCSS','entryCSS']) if(cfg[id]) document.querySelector(cfg[id]);
    const a=cfg.targets.map((t,i)=>({...t,i})).filter(t=>t.enabled).map(validateTarget);
    if(!a.length) fail('请至少启用一门课程。');
    for(const t of a) {
      const id=t.code+'|'+(t.group||t.teacher);
      if(used.has(id)) fail('存在重复目标，请删除或停用重复项。');
      used.add(id);
    }
    return a;
  }
  let routes={}, matched={}, path='';
  const finishText=()=>completed.map(t=>t.code+' ['+t.group+']').join('、');
  function satisfied(targets) {
    return completed.length>0 && (cfg.policy==='one' || targets.every(t=>completed.some(x=>x.code===t.code)));
  }
  function found(c,i,n) {
    paint(i,{text:c.desc,ok:c.done||c.ok,detail:`第 ${n} 页 · [${c.group}] ${c.who||c.t.teacher}`});
  }
  function complete(c,t) {
    if(!completed.some(x=>x.code===t.code)) completed.push({code:t.code,group:c.group});
    paint(t.i,{text:'已选',ok:true,detail:`[${c.group}] ${c.who||t.teacher} · 请核对课表`});
    cfg.targets.forEach((x,j)=>{
      if(j!==t.i && x.enabled && clean(x).code===t.code) paint(j,{text:'同课已选'});
    });
  }
  async function preview(targets) {
    completed=[];rounds=0;matched={};routes={};path=location.href;
    const base=capture();
    let missing=0;
    const known=new Set();
    for (const t of targets) {
      const r=routes[t.i]=structuredClone(t.route||base);
      report('正在预览',label(t)+' · 只查看，不提交','live');
      const c=await inspect(t,r);
      if(!c) {paint(t.i,{text:'未找到'});missing++;continue;}
      const tag=t.code+'|'+c.group;
      if (known.has(tag)) fail('多个目标指向同一个教学班，请去掉重复项。');
      known.add(tag);
      matched[t.i]=c.group;
      found(c,t.i,r.page);
      if(c.done) complete(c,t);
      if(!completed.some(x=>x.code===t.code)) c.face.animate?.([{outline:'3px solid #315edf'},{outline:'3px solid #315edf'},{outline:'3px solid transparent'}],3000);
    }
    if (missing) fail(`有 ${missing} 个目标未找到。请显示已满课程，核对课程号、栏目和搜索页数。`);
    if (satisfied(targets)) {report('目标已选',finishText()+'，无需再次提交。','good');return;}
    previewOK=true;
    report('预览完成',`匹配 ${targets.length} 个教学班。请核对各班人数和教师，确认后开始。`,'good');
  }
  async function monitor(targets) {
    if (location.href!==path) fail('页面地址变化，请重新预览。');
    rounds++;
    for(const t of targets) {
      if(completed.some(x=>x.code===t.code)) continue;
      const r=routes[t.i];
      if(!r || !matched[t.i]) fail('请重新预览目标。');
      t.group=matched[t.i];
      report('检查余位',label(t),'live');
      const c=await inspect(t,r);
      if(!c) fail(t.code+' 已不在预览范围，请核对栏目和筛选。');
      found(c,t.i,r.page);
      let ok=c.done;
      if(c.ok) {
        if(cfg.mode==='alert') {
          const msg=label(t)+' · '+c.desc+'，请手动选择。';
          announce(msg); report('发现余位',msg,'good');return;
        }
        ok=await submit(c);
        if(!ok) paint(t.i,{text:'刚刚满员'});
      }
      if(ok) {
        complete(c,t);
        const msg=finishText()+' 已选，请核对课表。';
        report(satisfied(targets)?'已完成':'目标已选',msg,'good');announce(msg);
        if(satisfied(targets)) return;
      } else if (cfg.policy==='strict') break;
    }
    if(satisfied(targets)) return;
    const end=Date.now()+cfg.gap*1000;
    let last=-1;
    while(Date.now()<end){
      guard();
      const seconds=Math.ceil((end-Date.now())/1000);
      if(last!==seconds) {
        barrier();
        report('等待余位',`${seconds} 秒后刷新 · 本轮检查完毕`,'live',last<0);
        last=seconds;
      }
      await wait(Math.max(0,Math.min(150,end-Date.now())));
    }
    guard();barrier();
    if(pending() || list(modal).length || location.href!==path) fail('网页状态已变化，已暂停。');
    put(sessionStorage,'next',{cfg,path,at:Date.now(),startTime,matched,routes,statuses,rounds,completed,logs});
    location.reload();
    // 保持互斥锁直到文档被卸载，若刷新被阻止则清理接力记录。
    await wait(8000); sessionStorage.removeItem(key('next'));fail('刷新未完成，请手动检查。');
  }
  const lockName='xjtu-course-helper-exclusive';
  async function exclusive(fn) {
    if(!navigator.locks) fail('浏览器不支持标签页互斥，请使用新版 Edge 或 Chrome。');
    return navigator.locks.request(lockName,{ifAvailable:true},lock=>lock?fn():fail('另一个选课标签正在运行，请只保留一个。'));
  }
  async function execute(kind) {
    if(busy || (kind==='start' && !previewOK)) return;
    busy=true;previewOK=false;run=new AbortController();controls();
    startTime=kind==='preview'?0:kind==='resume'?ticket.startTime:Date.now();
    try {
      await exclusive(async()=>{
        if(pending()) fail('上次提交结果待核实。');
        barrier();
        const targets=plan();
        if(kind==='resume') {
          report('正在恢复','等待课程列表加载。','live',false);
          await settled();
          await until(()=>list('select').length || targets.some(t=>token(t.code).test(allText())) || tabs().length || keyword().length,12000,'找不到选课列表，请检查登录状态或栏目。');
        }
        guard(); barrier();
        if (list(modal).length) fail('请先关闭页面弹窗。');
        if(kind==='preview') await preview(targets);
        else await monitor(targets);
      });
    } catch(e) {
      previewOK=false;
      const hold=pending();
      const cancelled=run.signal.aborted;
      const msg=(cancelled?'已停止，已选课程不受影响。':e.message)+(hold?' 请核实 '+hold.target+'，不会重复提交。':'');
      report(hold?'待核实':cancelled?'已停止':'已暂停',msg,'warn');
      if(!cancelled || hold) announce(msg);
    } finally {
      busy=false;run=null;controls();
    }
  }
  $('preview').onclick=()=>execute('preview');
  $('start').onclick=()=>execute('start');
  $('stop').onclick=()=>{
    run?.abort();sessionStorage.removeItem(key('next'));
    report('正在停止','后续操作已取消，已提交的选课不会被撤销。','warn');
  };
  $('unlock').onclick=handle(()=>exclusive(()=>{
    const item=pending();
    if(item && !window.confirm('请先到学校“已选课程”核实 '+item.target+'。若已选，请停用该目标。确认已经核对并清除本地待核实标记？')) return;
    localStorage.removeItem(key('pending'));previewOK=false;controls();report('已解除暂停','请检查清单并重新预览。');
  }));
  window.addEventListener('pagehide',()=>{run?.abort();});
  window.addEventListener('pageshow',ev=>{if(ev.persisted){previewOK=false;controls();report('已暂停','页面已恢复，请重新预览。');}});
  window.addEventListener('storage',ev=>{
    if(ev.key===key('pending') && !busy) {
      previewOK=false;controls();
      report('请核对','其他标签的提交状态变化，请先核对已选课程。','warn');
    }
  });
  const canResume=ticket && !pending() && ticket.path===location.href && performance.getEntriesByType('navigation')[0]?.type==='reload' &&
    Date.now()-ticket.at>=0 && Date.now()-ticket.at<60000;
  if(canResume) {
    cfg=ticket.cfg;
    ({matched,routes,statuses,rounds,completed,logs,path}=ticket);
    for(const id of inputIds) $(id)[$(id).type==='checkbox'?'checked':'value']=cfg[id];
    $('events').textContent=logs.join('\n');
  }
  render();
  if(take(sessionStorage,'left',false)) host.setAttribute('left','');
  if(canResume && take(sessionStorage,'fold',false)) fold(true);
  if(pending()) report('待核实',pending().at+' · '+pending().target+' 提交结果不明。请到已选课程核实。','warn');
  else if(canResume) execute('resume');
  else if(closed()) report('选课尚未开放','先填清单，开放后进入选课栏目再预览。','warn');
  else if(document.getElementById('xjtu-helper-host')) report('检测到旧脚本','停用旧版并刷新后再用。','warn');
  else report(local?'离线演练':'准备选课',local?'不会连接学校。请先预览示例班级。':'填课程号和班号，预览后再开始。');
})();
