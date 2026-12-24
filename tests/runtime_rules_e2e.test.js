const { observeShadowRoots } = require('./stick_ui_dom_helpers.js');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const source=n=>fs.readFileSync('js/openedu_'+n+'.js','utf8');
function setup(html=''){const d=new JSDOM('<body>'+html,{runScripts:'outside-only',url:'https://courses.openedu.ru/test'});d.window.TextEncoder=TextEncoder;return d;}
function fragment(name){const s=source('content'),a=s.indexOf('    function '+name+'(');return s.slice(a,s.indexOf('\n    }',a)+6);}
test('rules storage sync, force refresh removes etag and notice level propagates',async()=>{
 const d=setup(),w=d.window;const roots=observeShadowRoots(w);let listener,stored,headers;
 w.chrome={storage:{onChanged:{addListener:fn=>listener=fn},local:{get:async()=>({}),set:async value=>stored=value.openeduRulesCache}},runtime:{sendMessage:async m=>{headers=m.request.headers;return {status:200,etag:'fresh',json:{schemaVersion:1,notice:{enabled:true,level:'error',text:'Notice'}}};}}};
 w.eval(source('rules_client'));const api=w.ParamExtOpeneduRules;let changes=0;api.onChange(()=>changes++);
 listener({openeduRulesCache:{newValue:{etag:'old',rules:{schemaVersion:1,limits:{maxAnswersPerQuestion:7}}}}},'local');
 assert.equal(api.get().limits.maxAnswersPerQuestion,7);assert.equal(changes,1);
 await api.forceRefresh('https://api');assert.equal(headers['If-None-Match'],undefined);assert.equal(stored.etag,'fresh');assert.equal(roots[0].querySelector('aside').dataset.level,'error');d.window.close();
});
test('custom unsupported selector is sufficient and standalone LTI captures without questions',async()=>{
 const d=setup('<div class="new-unsupported"><input></div><div data-block-type="lti"><iframe></iframe></div>'),w=d.window;
 w.eval(source('rules_client'));w.ParamExtOpeneduRules.get=()=>({selectors:{extraUnsupportedSelectors:['[','.new-unsupported']},flags:{},limits:{}});w.eval(source('shared'));w.eval(source('unknown_capture'));w.setTimeout=()=>0;
 let sent;w.ParamExtOpeneduRules.request=async r=>{sent=JSON.parse(r.body);return {status:200};};
 const roots=w.ParamExtOpeneduShared.findUnsupportedTasks(w.document);assert.equal(roots.length,2);
 for(const el of roots)w.ParamExtOpeneduUnknownCapture.capture(el,'unsupported_xblock',{apiBaseUrl:'https://api'});
 await w.ParamExtOpeneduUnknownCapture.flush('unknown-tasks',{apiBaseUrl:'https://api'});assert.equal(sent.items.length,2);
 assert.ok(source('content').indexOf('for (const doc of getSearchDocuments()) {\n            unsupportedByDocument')<source('content').indexOf('rawQuestions.forEach((question) => {\n            const doc'));
 d.window.close();
});
test('unknown and apply queues retry 500 once and acknowledge only successful delivery',async()=>{
 for(const endpoint of ['unknown-tasks','apply-events']){
 const d=setup('<input>'),w=d.window;w.eval(source('rules_client'));w.eval(source('unknown_capture'));w.setTimeout=()=>0;let calls=0;
 w.ParamExtOpeneduRules.request=async()=>({status:++calls===1?500:200});const api=w.ParamExtOpeneduUnknownCapture,config={apiBaseUrl:'https://api'};
 if(endpoint==='unknown-tasks')api.capture(w.document.body,'parse_failed',config);else api.enqueue(endpoint,{status:'failed'},config);
 await api.flush(endpoint,config);assert.equal(w.sessionStorage.length,0);await api.flush(endpoint,config);await api.flush(endpoint,config);assert.equal(calls,2);if(endpoint==='unknown-tasks'){assert.equal(w.sessionStorage.length,0);api.capture(w.document.body,'parse_failed',config);await api.flush(endpoint,config);assert.equal(calls,2);}d.window.close();
 }
});
test('runtime prompt, table and question selectors work with invalid selectors',()=>{
 const d=setup('<section class="custom"><header class="prompt">Custom question text?</header><input></section>'),w=d.window;
 w.ParamExtOpeneduRules={get:()=>({selectors:{extraPromptSelectors:['[','.prompt'],extraTableRootSelectors:['[','.custom'],extraQuestionRoots:['[','.custom']},limits:{maxAnswersPerQuestion:100}})};
 const c=vm.createContext({window:w,HTMLElement:w.HTMLElement,Element:w.Element,normalizePromptCandidateText:s=>s,promptTextOf:n=>n.textContent,mergePromptWithAdjacentContext:(_,s)=>s});
 for(const n of ['runtimeMatches','getFirstPromptCandidate','getQuestionPrompt','findTableQuestionRoot','isQuestionRootCandidate'])vm.runInContext(fragment(n),c);
 const el=w.document.querySelector('section');assert.equal(c.getQuestionPrompt(el),'Custom question text?');assert.equal(c.findTableQuestionRoot(el.querySelector('input')),el);assert.equal(c.isQuestionRootCandidate(el),true);d.window.close();
});
test('verified-only server default and explicit fallback opt-in',()=>{
 const c=vm.createContext({window:{ParamExtOpeneduRules:{get:()=>({flags:{autoSolveVerifiedOnlyDefault:true,courseFallbackEnabled:true}})}},settings:{openedu:{}},getQuestionPresentationState:s=>s});vm.runInContext(fragment('getAutoAnswerCandidates'),c);
 const stats={verifiedAnswers:[],fallbackAnswers:['fallback']};assert.equal(c.getAutoAnswerCandidates(stats).length,0);c.settings.openedu={autoUseSimilarAnswers:true,autoUseFallbackAnswers:true};assert.equal(c.getAutoAnswerCandidates(stats)[0],'fallback');stats.verifiedAnswers=['verified'];assert.equal(c.getAutoAnswerCandidates(stats)[0],'verified');
});
test('rules retry is bounded and periodic tick refreshes stale rules',async()=>{
 const d=setup(),w=d.window;let tick,calls=0,now=1000000;w.Date.now=()=>now;w.setInterval=fn=>{tick=fn;return 1;};
 w.chrome={storage:{local:{get:async()=>({}),set:async()=>{}}},runtime:{sendMessage:async()=>{calls++;return {status:calls===1?500:200,json:{schemaVersion:1}};}}};w.eval(source('rules_client'));
 await w.ParamExtOpeneduRules.start('https://api');await w.ParamExtOpeneduRules.refresh('https://api');tick();assert.equal(calls,1);now+=300000;tick();await w.ParamExtOpeneduRules.refresh('https://api');assert.equal(calls,2);d.window.close();
});
test('runtime noise and instructions sanitize shared prompts',()=>{
 const d=setup(),w=d.window;w.ParamExtOpeneduRules={get:()=>({uiNoisePhrases:['New noise'],genericInstructionPatterns:['^Choose carefully:']})};w.eval(source('shared'));assert.equal(w.ParamExtOpeneduShared.sanitizeQuestionPrompt('Choose carefully: Real question? New noise'),'Real question?');d.window.close();
});
test('search includes same-origin frames even with no ordinary questions',()=>{
 const d=setup('<iframe></iframe>'),w=d.window;w.document.querySelector('iframe').contentDocument.body.innerHTML='<div data-block-type="lti"></div>';
 const c=vm.createContext({document:w.document,isTopFrame:true,collectVirtualContentDocuments:()=>{}});for(const n of ['collectSameOriginDocuments','getSearchDocuments'])vm.runInContext(fragment(n),c);
 const docs=c.getSearchDocuments();assert.equal(docs.length,2);assert.ok(docs[1].querySelector('[data-block-type="lti"]'));d.window.close();
});
