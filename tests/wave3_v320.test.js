const { observeShadowRoots } = require('./stick_ui_dom_helpers.js');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
function setup(){ const dom=new JSDOM('<body><table><tr><td><input type="text" value="secret@example.com"></td></tr></table><script>token=secret</script></body>',{runScripts:'outside-only',url:'https://courses.openedu.ru/test'});dom.window.TextEncoder=TextEncoder;for(const f of ['openedu_rules_client','openedu_unknown_capture'])dom.window.eval(fs.readFileSync('js/'+f+'.js','utf8'));return dom; }
test('rules validate fallback, bounded limits and broken regex safely',()=>{const d=setup(),r=d.window.ParamExtOpeneduRules;assert.equal(r.validate(null).schemaVersion,1);const v=r.validate({schemaVersion:1,genericInstructionPatterns:['[','^choose'],uiNoisePhrases:['noise'],limits:{maxAnswersPerQuestion:5}});assert.equal(v.genericInstructionPatterns.length,1);assert.equal(v.limits.maxAnswersPerQuestion,5);d.window.close();});
test('DOM snapshots omit answer values and scripts and retain table/control counts',()=>{const d=setup();const api=d.window.ParamExtOpeneduUnknownCapture;const a=api.buildSanitizedDomSnapshot(d.window.document.body);assert.equal(a.structureSummary.tableCount,1);assert.equal(a.structureSummary.inputTypes.text,1);assert.ok(!JSON.stringify(a).includes('secret'));assert.equal(a.structureHash,api.buildSanitizedDomSnapshot(d.window.document.body).structureHash);assert.ok(Buffer.byteLength(JSON.stringify(a))<24000);d.window.close();});
test('popup has explicit bot onboarding and hidden developer settings subscreen',()=>{const d=new JSDOM(fs.readFileSync('html/popup/popup_new.html','utf8'));assert.equal(d.window.document.querySelectorAll('#setupDescription li').length,3);assert.match(d.window.document.getElementById('setupDescription').textContent,/@paramext_bot.*\/start/s);const devScreen=d.window.document.getElementById('devScreen');assert.ok(devScreen.classList.contains('hidden'));for(const id of ['backendApiBaseUrl','openeduDebugOverlay'])assert.ok(devScreen.querySelector('#'+id));assert.ok(d.window.document.getElementById('settingsScreen').querySelector('#reminders-auto-open'));assert.equal(require('../manifest.json').version,'3.5.4');d.window.close();});
test('rules cache uses conditional ETag and retains cached rules on 304',async()=>{const d=setup(),w=d.window;const roots = observeShadowRoots(w);let cached;w.chrome={storage:{local:{get:async()=>({openeduRulesCache:cached}),set:async o=>{cached=o.openeduRulesCache;}}},runtime:{sendMessage:async m=>{if(cached){assert.equal(m.request.headers['If-None-Match'],'v1');return {status:304};}return {status:200,etag:'v1',json:{schemaVersion:1,rulesVersion:'test',limits:{maxQuestionsPerBatch:4}}};}}};await w.ParamExtOpeneduRules.refresh('https://test');await w.ParamExtOpeneduRules.refresh('https://test');assert.equal(w.ParamExtOpeneduRules.get().limits.maxQuestionsPerBatch,4);assert.equal(cached.etag,'v1');d.window.close();});
function fragment(name){const source=fs.readFileSync('js/openedu_content.js','utf8');const start=source.indexOf('    function '+name+'(');return source.slice(start,source.indexOf('\n    }',start)+6);}
test('unknown envelope, parse triggers, session dedup, flags and cooldowns',async()=>{
 for(const status of [200,401,429]){
  const d=setup(),w=d.window,calls=[],config={apiBaseUrl:'https://test',apiToken:'private'};
  w.setTimeout=()=>0;
  let enabled=true;
  w.ParamExtOpeneduRules.get=()=>({flags:{unknownCaptureEnabled:enabled,applyTelemetryEnabled:true}});
  w.ParamExtOpeneduRules.request=async r=>{calls.push(JSON.parse(r.body));return {status};};
  const api=w.ParamExtOpeneduUnknownCapture,el=w.document.body;
  enabled=false;api.capture(el,'unsupported_xblock',config);await api.flush('unknown-tasks',config);assert.equal(calls.length,0);
  enabled=true;api.inspectParsed(el,[],config);await api.flush('unknown-tasks',config);
  assert.equal(calls.length,1);assert.equal(calls[0].events,undefined);assert.equal(calls[0].items[0].reason,'parse_failed');assert.ok(calls[0].items[0].sanitizedDom);assert.equal(calls[0].items[0].extensionVersion,'3.5.4');
  assert.equal(w.sessionStorage.length,0);
  // Re-evaluate the module to reset memory, while retaining sessionStorage.
  w.eval(fs.readFileSync('js/openedu_unknown_capture.js','utf8'));
  w.ParamExtOpeneduUnknownCapture.capture(el,'parse_failed',config);await w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks',config);assert.equal(calls.length,2);
  // Existing module's cooldown must suppress a different structure.
  const other=w.document.createElement('section');other.innerHTML='<select><option>A</option></select>';el.append(other);
  api.inspectParsed(other,[{root:other,options:[{}],parseConfidence:0.2}],config);await api.flush('unknown-tasks',config);
  assert.equal(calls.length,status===200?3:2);if(status===200)assert.equal(calls[2].items[0].reason,'low_confidence');d.window.close();
 }
});
test('apply wrapper reports real partial counters, source and manual/auto envelopes',async()=>{
 const vm=require('vm');for(const mode of ['manual','auto']){
 const d=setup(),w=d.window,calls=[];w.setTimeout=()=>0;w.ParamExtOpeneduRules.request=async r=>{calls.push(JSON.parse(r.body));return {status:200};};
 const config={apiBaseUrl:'https://test'};
 const context=vm.createContext({settings:{backend:{openedu:config}},ParamExtOpeneduUnknownCapture:w.ParamExtOpeneduUnknownCapture,locateQuestionBlock:()=>null,applyAnswersToQuestionInternal:q=>{q.applyResult={applied:2,total:3};return false;}});
 vm.runInContext(fragment('applyAnswersToQuestion'),context);
 context.applyAnswersToQuestion({applyMode:mode,matchSource:'course_fallback'},['a','b','c'],'set-all');await w.ParamExtOpeneduUnknownCapture.flush('apply-events',config);
 assert.equal(calls[0].items,undefined);assert.deepEqual(calls[0].events[0],{courseId:'',questionType:'unknown',matchSource:'course_fallback',applyMode:mode,status:'partial',appliedCount:2,totalCount:3,extensionVersion:'',failureReason:'partial_apply'});d.window.close();
 }
});
test('matching duplicate titles retain row and original ids and verify persisted postconditions',()=>{
 const vm=require('vm'),d=setup(),w=d.window,input=w.document.createElement('input');
 const candidates=[{cellId:'r1',answerId:'a1',cellLabel:'First',answerTitle:'Same',answerText:'First: Same'},{cellId:'r2',answerId:'a2',cellLabel:'Second',answerTitle:'Same',answerText:'Second: Same'}];
 const context=vm.createContext({HTMLElement:w.HTMLElement,Event:w.Event,normalizeMatchingTargetKey:s=>String(s).replace(/[«»“”"']/g,'').replace(/\s+/g,' ').trim().toLowerCase(),matchingTargetMatchesImportedText:()=>true,getMatchingTableData:()=>({input,initialData:{}}),openeduShared:{buildMatchingTablePairs:()=>candidates},parseOpenEduDataLiteral:JSON.parse,setNativeInputValue:(i,v)=>i.value=v,syncMatchingTableVisualAnswers:()=>true,notifyQuestionAnswerChanged:()=>{},highlightQuestionBlock:()=>{},debugSync:()=>{}});
 for(const name of ['resolveMatchingTargets','countImportedAnswerTargets','applyMatchingTableAnswers'])vm.runInContext(fragment(name),context);
 const q={},answers=[{cellLabel:'FIRST',answerTitle:'«Same»'},{cellLabel:'Second',answerTitle:'Same'}];
 // Empty hidden input is a valid uninitialized matching answer.
 context.parseOpenEduDataLiteral=s=>s?JSON.parse(s):{};
 assert.equal(context.applyMatchingTableAnswers({},q,answers,'set-all'),true);assert.equal(q.applyResult.applied,2);assert.equal(q.applyResult.total,2);assert.deepEqual(JSON.parse(input.value),{answer:{r1:['a1'],r2:['a2']}});
 context.setNativeInputValue=()=>{};input.value='{}';assert.equal(context.applyMatchingTableAnswers({},q,answers,'set-all'),false);assert.equal(q.applyResult.applied,0);d.window.close();
});
test('cached notice renders, disabled update removes it, reset clears notice',async()=>{
 const d=setup(),w=d.window;const roots = observeShadowRoots(w);let cached={etag:'e',fetchedAt:Date.now(),rulesVersion:'cached',rules:{schemaVersion:1,notice:{enabled:true,text:'Saved notice'}}};
 w.chrome={storage:{local:{get:async()=>({openeduRulesCache:cached}),set:async o=>{cached=o.openeduRulesCache;},remove:async()=>{cached=null;}}},runtime:{sendMessage:async()=>({status:200,json:{schemaVersion:1,rulesVersion:'next',notice:{enabled:false}}})}};
 await w.ParamExtOpeneduRules.start('https://test');assert.equal(roots[0].textContent,'Saved notice');
 await w.ParamExtOpeneduRules.refresh('https://test');assert.equal(roots[0].host.isConnected,false);await w.ParamExtOpeneduRules.reset();assert.equal(cached,null);d.window.close();
});
test('drag table counters verify DOM containment and serialized answer',()=>{
 const vm=require('vm'),d=setup(),w=d.window;w.document.body.innerHTML='<div id="bank"><span class="dragAnswer" id="a">Same</span><span class="dragAnswer" id="b">Same</span></div><div id="r1"></div><div id="r2"></div><textarea></textarea>';
 const container=w.document.body,cells=[container.querySelector('#r1'),container.querySelector('#r2')],textarea=container.querySelector('textarea');
 const targets=[{cellId:'r1',answerId:'a'},{cellId:'r2',answerId:'b'}];
 const ctx=vm.createContext({HTMLElement:w.HTMLElement,Event:w.Event,escapeSelector:s=>s,getDragMatchingTableData:()=>({container,cells,textarea,answerBank:container.querySelector('#bank')}),resolveDragMatchingTargets:()=>targets,countImportedAnswerTargets:a=>a.length,parseOpenEduDataLiteral:s=>s?JSON.parse(s):{},setNativeInputValue:(i,v)=>i.value=v,notifyQuestionAnswerChanged:()=>{},highlightQuestionBlock:()=>{},debugSync:()=>{}});
 for(const name of ['updateDragMatchingTextarea','dispatchDragMatchingChange','applyDragMatchingTableAnswers'])vm.runInContext(fragment(name),ctx);
 const q={};assert.equal(ctx.applyDragMatchingTableAnswers(container,q,targets,'set-all'),true);assert.equal(q.applyResult.applied,2);assert.equal(q.applyResult.total,2);assert.deepEqual(JSON.parse(textarea.value),{answer:{r1:['a'],r2:['b']}});d.window.close();
});
test('multi-select counts actual state after reactive change handlers',()=>{
 const vm=require('vm'),d=setup(),w=d.window;w.document.body.innerHTML='<select multiple><option value="a">Same</option><option value="b">Other</option></select>';
 const block=w.document.body,select=block.querySelector('select'),targets=[{inputValue:'a',answerText:'Same'},{inputValue:'b',answerText:'Other'}];
 const ctx=vm.createContext({HTMLSelectElement:w.HTMLSelectElement,HTMLOptionElement:w.HTMLOptionElement,Event:w.Event,getAnswerOptions:()=>targets,resolveTargetOptions:()=>targets,resolveOrderedSelectTargets:()=>targets,countRequestedAnswers:a=>a.length,findSelectForOption:()=>select,normalizeText:s=>String(s).trim().toLowerCase(),isSelectPlaceholderOption:()=>false,getSelectOptionAnswerText:o=>o.textContent,notifyQuestionAnswerChanged:()=>{},highlightQuestionBlock:()=>{},debugSync:()=>{}});
 vm.runInContext(fragment('applySelectAnswers'),ctx);const q={};assert.equal(ctx.applySelectAnswers(block,q,targets,'set-all'),true);assert.equal(q.applyResult.applied,1);assert.equal(select.selectedOptions.length,2);
 select.addEventListener('change',()=>{select.options[1].selected=false;});assert.equal(ctx.applySelectAnswers(block,q,targets,'set-all'),false);assert.equal(q.applyResult.applied,0);d.window.close();
});
test('matrix radio application respects independent groups and postconditions',()=>{
 const vm=require('vm'),d=setup(),w=d.window;w.document.body.innerHTML='<table><tr><td><input type="radio" name="r1" value="same"></td></tr><tr><td><input type="radio" name="r2" value="same"></td></tr></table>';
 const block=w.document.body,inputs=[...block.querySelectorAll('input')],answers=[{answerKey:'r1'},{answerKey:'r2'}];
 const ctx=vm.createContext({HTMLInputElement:w.HTMLInputElement,Event:w.Event,locateQuestionBlock:()=>block,getMatchingTableData:()=>null,getDragMatchingTableData:()=>null,getAnswerOptions:()=>answers,resolveTargetOptions:o=>o,questionAllowsMultipleAnswers:()=>false,findInputForOption:(b,t)=>inputs[t.answerKey==='r1'?0:1],countImportedAnswerTargets:a=>a.length,notifyQuestionAnswerChanged:()=>{},debugSync:()=>{}});
 vm.runInContext(fragment('applyAnswersToQuestionInternal'),ctx);const q={options:[]};assert.equal(ctx.applyAnswersToQuestionInternal(q,answers,'set-all'),true);assert.equal(q.applyResult.applied,2);assert.equal(q.applyResult.total,2);
 inputs[1].checked=false;inputs[1].disabled=true;assert.equal(ctx.applyAnswersToQuestionInternal(q,answers,'set-all'),false);assert.equal(q.applyResult.applied,1);d.window.close();
});
test('popup reads rule version and reset updates storage and visible status',async()=>{
 const html=fs.readFileSync('html/popup/popup_new.html','utf8');const d=new JSDOM(html,{runScripts:'outside-only',url:'https://extension.invalid/'}),w=d.window;
 let store={moodushConsentV1:{accepted:true},openeduRulesCache:{rulesVersion:'server-42'}},changeListener;
 w.chrome={runtime:{getManifest:()=>({version:'3.5.4'}),getURL:s=>s,sendMessage:async()=>({}),lastError:null},storage:{local:{get:(key,cb)=>{const value=typeof key==='string'?{[key]:store[key]}:store;cb?.(value);return Promise.resolve(value);},set:(o,cb)=>{Object.assign(store,o);cb?.();return Promise.resolve();},remove:async key=>{delete store[key];}},onChanged:{addListener:fn=>{changeListener=fn;}}},tabs:{query:(q,cb)=>cb([])}};
 w.fetch=async()=>({ok:true,status:200,json:async()=>({stats:{}})});
 for(const name of ['build_config','platform_settings','openedu_rules_client'])w.eval(fs.readFileSync('js/'+name+'.js','utf8'));
 w.eval(fs.readFileSync('js/popup_new.js','utf8'));
 await new Promise(resolve=>setTimeout(resolve,80));
 assert.equal(w.document.getElementById('rulesVersion').textContent,'Правила: server-42');
 w.document.getElementById('btn-reset-rules').click();await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(store.openeduRulesCache,undefined);assert.equal(w.document.getElementById('rulesVersion').textContent,'Встроенные правила');
 store.openeduRulesCache={rulesVersion:'server-43'};changeListener({openeduRulesCache:{}},'local');await new Promise(resolve=>setTimeout(resolve,20));assert.equal(w.document.getElementById('rulesVersion').textContent,'Правила: server-43');
 assert.equal(w.document.querySelectorAll('#setupDescription li').length,3);
 assert.ok(w.document.getElementById('settingsScreen').querySelector('#open-reminders'));
 assert.equal(w.document.getElementById('moodleSettings').querySelector('#open-reminders'),null);
 assert.ok(w.document.getElementById('diagnosticsPanel'));
 d.window.close();
});
test('popup live-refreshes server rules version and dark-mode CSS tokens exist',async()=>{
 const html=fs.readFileSync('html/popup/popup_new.html','utf8');const d=new JSDOM(html,{runScripts:'outside-only',url:'https://extension.invalid/'}),w=d.window;
 let store={moodushConsentV1:{accepted:true}};
 w.chrome={runtime:{getManifest:()=>({version:'3.5.4'}),getURL:s=>s,sendMessage:async msg=>{if(msg?.type==='PARAMEXT_HTTP'&&String(msg.request?.url).includes('/v2/openedu/rules'))return {ok:true,status:200,etag:'"r1"',json:{rulesVersion:1,rules:{schemaVersion:1}}};return {};},lastError:null},storage:{local:{get:(key,cb)=>{const value=typeof key==='string'?{[key]:store[key]}:store;cb?.(value);return Promise.resolve(value);},set:(o,cb)=>{Object.assign(store,o);cb?.();return Promise.resolve();},remove:async key=>{delete store[key];}},onChanged:{addListener:()=>{}}},tabs:{query:(q,cb)=>cb([])}};
 w.fetch=async()=>({ok:true,status:200,json:async()=>({stats:{}})});
 for(const name of ['build_config','core/settings_facade','platform_settings','openedu_rules_client','popup_new'])w.eval(fs.readFileSync('js/'+name+'.js','utf8'));
 await new Promise(resolve=>setTimeout(resolve,80));
 assert.equal(w.document.getElementById('rulesVersion').textContent,'Правила сервера v1');
 assert.equal(w.document.getElementById('openSetupBtn'),null);
 assert.ok(!html.includes('bootstrap.min.css'));
 assert.equal(require('../manifest.json').version,'3.5.4');
 assert.equal(require('../package.json').version,'3.5.4');
 const popupCss=fs.readFileSync('css/popup/popup_new.css','utf8');
 assert.match(popupCss,/@media\s*\(prefers-color-scheme:\s*dark\)/);
 for(const token of ['--surface','--ink','--sub','--accent','color-scheme: only dark','color-scheme: only light','.setup-steps'])assert.ok(popupCss.includes(token),'missing '+token);
 const remindersCss=fs.readFileSync('css/reminders.css','utf8');
 assert.match(remindersCss,/@media\s*\(prefers-color-scheme:\s*dark\)/);
 d.window.close();
});
test('auto navigation stops after partial application on current question',()=>{
 const vm=require('vm');let queried=false;const ctx=vm.createContext({pendingChecks:new Map(),frameChecks:new Map(),lastRenderedQuestions:[{questionKey:'q',correct:false}],failedApplyQuestionKeys:new Set(['q']),isTopFrame:true,document:{querySelector:()=>{queried=true;return null;}}});
 vm.runInContext(fragment('hasPendingChecks'),ctx);
 vm.runInContext(fragment('maybeClickNextOnSequencePage'),ctx);
 ctx.maybeClickNextOnSequencePage();assert.equal(queried,false);ctx.failedApplyQuestionKeys.clear();
 ctx.pendingChecks.set('q',{});ctx.maybeClickNextOnSequencePage();assert.equal(queried,false);
 ctx.pendingChecks.clear();ctx.maybeClickNextOnSequencePage();assert.equal(queried,true);
});
