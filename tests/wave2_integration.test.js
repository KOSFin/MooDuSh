const { hostSelector, stickShadow } = require('./stick_ui_dom_helpers.js');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
test('manifest loads Shadow UI before both LMS adapters without broader host permissions', () => {
 const m = require('../manifest.json');
 for (const adapter of ['js/openedu_content.js','js/adapters/moodle_v2_content.js']) {
 const scripts = m.content_scripts.find(cs => cs.js.includes(adapter)).js;
 assert.ok(scripts.indexOf('js/ui/moodush_stick_ui.js') < scripts.indexOf(adapter));
 }
 assert.deepEqual(m.host_permissions, ['<all_urls>']);
});
test('OpenEdu adapter mounts Shadow UI, reports missing auth and restores hidden interface', () => {
 const dom = new JSDOM('<body></body>', {url:'https://courses.openedu.ru/xblock/test',runScripts:'outside-only'});
 const w=dom.window;
 w.chrome={runtime:{onMessage:{addListener(){}}}};
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 try {
 for (const file of ['platform_settings','openedu_shared','openedu_course_api','openedu_parser','ui/moodush_stick_ui','openedu_content']) {
 let code=fs.readFileSync(require.resolve('../js/'+file+'.js'),'utf8');
 if(file==='openedu_content')code=code.replace('    boot();', 'dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({}); window.__adapter = {renderShadowStick, setWandsHidden};');
 w.eval(code);
 }
 w.__adapter.renderShadowStick({},[]);
 const host=w.document.querySelector(hostSelector(w.document, 'root'));
 assert.ok(stickShadow(host));
 assert.equal(stickShadow(host).querySelector('[data-state]').getAttribute('data-state'),'auth-required');
 w.__adapter.setWandsHidden(true,false);
 assert.ok(stickShadow(host).querySelector('[data-testid="restore-wands-pill"]'));
 w.MoodushStickUI.getRegistry().restoreAll();
 host.remove();
 w.MoodushStickUI.getRegistry().ensureAllMounted();
 assert.ok(host.isConnected);
 } finally {w.MoodushStickUI?.getRegistry().getInstances().forEach(ui=>ui.destroy());dom.window.close();}
});

function adapter(frame = false) {
 const dom = new JSDOM('<body><div id="question"></div></body>', {url:'https://courses.openedu.ru/xblock/test',runScripts:'outside-only'});
 const w=dom.window;
 w.chrome={runtime:{onMessage:{addListener(){}}}};
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 for(const file of ['platform_settings','openedu_shared','openedu_course_api','openedu_parser','ui/moodush_stick_ui','openedu_content']){
 let code=fs.readFileSync(require.resolve('../js/'+file+'.js'),'utf8');
 if(file==='openedu_content'){
 if(frame) code=code.replace('const isTopFrame = window === window.top;', 'const isTopFrame = false;');
 code=code.replace('    boot();', `dataConsent = true; settings = window.ParamExtSettings.normalizeSettings({backend:{openedu:{apiToken:'test'}}});
 window.__adapter={renderShadowStick, mergeStatsByQuestion, getQuestionPresentationState, buildMergedStatsEntry, mergeStatsEntryForIframeAggregate, getAutoAnswerCandidates, postWithRetry, updateTopFrameIframeSnapshot,
 setSimilar: value => settings.openedu.autoUseSimilarAnswers=value,
 configure: ({result=null, retryAt=0}={}) => {shadowResult=result; rateLimitUntil=retryAt;},
 applyStub: fn => requestApplyAnswers=fn,
 requestStub: fn => requestJson=fn,
 refreshShadowStick,
 refreshSetup: fn => {cyclesStopped=true; consecutiveCycleFailures=5; runStickCycle=fn;},
 stopped: () => cyclesStopped,
 state: () => ({shadowResult, shadowCachedAt, shadowUnsupported}),
 };`);
 }
 w.eval(code);
 }
 return {w, api:w.__adapter, root:()=>stickShadow(w.document.querySelector(hostSelector(w.document, 'root'))),
 close(){w.MoodushStickUI.getRegistry().getInstances().forEach(ui=>ui.destroy());dom.window.close();}};
}
const question = () => ({questionKey:'q1',prompt:'Question',allowsMultipleAnswers:true, options:[{selected:true}]});
const entry = () => ({matchSource:'course_fallback',verifiedAnswers:[{answerKey:'a',answerText:'Answer',count:3}]});
test('course fallback survives merge/iframe aggregation, marks similar UI and respects auto-use preference',()=>{
 const p=adapter();try{
 const q=question();
 const merged=p.api.mergeStatsByQuestion({q1:entry()}, {}, [q]);
 assert.equal(merged.q1.matchSource,'course_fallback');
 assert.equal(p.api.getQuestionPresentationState(merged.q1).isSimilar,true);
 assert.equal(p.api.getAutoAnswerCandidates(merged.q1).length,0);
 p.api.setSimilar(true);
 assert.equal(p.api.getAutoAnswerCandidates(merged.q1).length,1);
 assert.equal(p.api.mergeStatsEntryForIframeAggregate(merged.q1,entry()).matchSource,'course_fallback');
 assert.equal(p.api.getQuestionPresentationState({matchSource:'fingerprint'}).matchKind,'fingerprint');
 p.api.renderShadowStick(merged,[q]);
 assert.ok(p.root().textContent.includes('похожий'));
 }finally{p.close();}
});
test('checkbox answers use add and stale application counters are cleared',()=>{
 const p=adapter();try{
 const q=question();q.applyResult={applied:8,total:9};
 let mode;
 p.api.applyStub((question,answers,value)=>{assert.equal(question.applyResult,undefined);mode=value;return false;});
 p.api.renderShadowStick({q1:entry()},[q]);
 const btn=p.root().querySelector('[data-testid="apply-answer-btn"]');
 assert.ok(btn.textContent.includes('Answer'));btn.click();assert.equal(mode,'add');
 assert.ok(!p.root().textContent.includes('8 из 9'));
 }finally{p.close();}
});
test('429 cooldown returns actual remaining seconds and UI displays that countdown', async()=>{
 const p=adapter();try{
 p.api.configure({result:{ok:false,status:429},retryAt:Date.now()+9000});
 const result=await p.api.postWithRetry('/test',{},0);
 assert.equal(result.status,429);assert.ok(result.retryAfterSec>=8);
 p.api.renderShadowStick({},[question()]);
 assert.ok(p.root().textContent.includes('9 с') || p.root().textContent.includes('8 с'));
 }finally{p.close();}
});
test('isolated question errors survive merge and appear on cards and error filter',()=>{
 const p=adapter();try{
 const merged=p.api.mergeStatsByQuestion({q1:{error:'Too many options',status:'isolated'}},{q1:entry()},[question()]);
 assert.equal(merged.q1.status,'isolated');
 p.api.renderShadowStick(merged,[question()]);
 assert.ok(p.root().textContent.includes('Too many options'));
 assert.match(p.root().textContent,/Ошибки\s*1/);
 }finally{p.close();}
});
test('top frame keeps keyed cards when empty local render follows iframe snapshot and imports error state',()=>{
 const p=adapter();try{
 p.api.updateTopFrameIframeSnapshot({source:p.w,data:{frameId:'child',questions:[question()],stats:{q1:entry()},result:{ok:false,status:429,retryAfterSec:12},rateLimitUntil:Date.now()+12000,cachedAt:new Date().toISOString(),unsupported:true}});
 p.api.renderShadowStick({},[]);
 const first=p.root().querySelector('[data-testid="apply-answer-btn"]');
 assert.ok(first);p.api.renderShadowStick({},[]);
 assert.equal(p.root().querySelector('[data-testid="apply-answer-btn"]'),first);
 assert.equal(p.api.state().shadowResult.status,429);
 assert.equal(p.api.state().shadowUnsupported,true);
 assert.ok(p.api.state().shadowCachedAt);
 }finally{p.close();}
});
test('child frame renders inline portal but hides floating toggle and panel',()=>{
 const p=adapter(true);try{
 p.api.renderShadowStick({q1:entry()},[question()]);
 assert.equal(p.root().querySelector('[data-testid="stick-toggle"]').getAttribute('data-hidden'),'true');
 }finally{p.close();}
});

test('429 initial response and subsequent cooldown share the effective backoff deadline', async()=>{
 const p=adapter();try{
 p.api.requestStub(async()=>({ok:false,status:429,retryAfter:'0'}));
 const first=await p.api.postWithRetry('/test',{},0);
 const second=await p.api.postWithRetry('/test',{},0);
 assert.ok(first.retryAfterSec>=5);
 assert.ok(second.retryAfterSec>=4 && second.retryAfterSec<=first.retryAfterSec);
 }finally{p.close();}
});
test('refresh clears stopped cycles and requests sync from child frames', async()=>{
 const p=adapter();try{
 const frame=p.w.document.createElement('iframe');p.w.document.body.appendChild(frame);
 const messages=[];frame.contentWindow.postMessage=m=>messages.push(m);
 let force;
 p.api.refreshSetup(value=>{force=value;});
 await p.api.refreshShadowStick();
 assert.equal(p.api.stopped(),false);assert.equal(force,true);
 assert.equal(messages[0].type,'PARAMEXT_OPENEDU_FORCE_SYNC');
 }finally{p.close();}
});
