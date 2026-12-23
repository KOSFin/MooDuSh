const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const shared = require('../js/openedu_shared');
const source = fs.readFileSync(require.resolve('../js/openedu_content.js'), 'utf8');
function fn(name) {
 const start = source.indexOf('    ' + (name === 'errorMessageFromPayload' ? 'function ' : 'async function ') + name + '(');
 const end = source.indexOf('\n    }', start) + 6;
 return source.slice(start, end);
}
for (const [m,n,duplicate] of [[6,27,false],[3,31,false],[5,20,true]]) {
 test(`wire compaction ${m}x${n}, duplicate=${duplicate}`, () => {
  const options = Array.from({length:m*n}, (_,i) => ({answerKey:`id:${i}`, answerText:`${Math.floor(i/n)}: title${i%n%(duplicate?10:n)}`, answerAliases:[`cell${Math.floor(i/n)}`,`title${i%n%(duplicate?10:n)}`], inputType:'matching-table', selected:i%n===0}));
  const before = JSON.stringify(options);
  assert.ok(shared.queryAnswers(options).length <= 80);
  assert.equal(new Set(shared.queryAnswers(options)).size,shared.queryAnswers(options).length);
  assert.equal(shared.compactAnswers(options,true).length,m);
  assert.equal(JSON.stringify(options),before);
 });
}
test('preflight isolates one question and chunks 121 questions', () => {
 const good = i => ({questionKey:`q${i}`,answers:['x']});
 const result = shared.preflightQuestions([...Array.from({length:4},(_,i)=>good(i)),{questionKey:'bad', answers:Array(81).fill('x')}]);
 assert.equal(result.isolated.length,1);
 assert.equal(result.chunks[0].length,4);
 assert.deepEqual(shared.preflightQuestions(Array.from({length:121},(_,i)=>good(i))).chunks.map(c=>c.length),[100,21]);
});
test('Pydantic errors are readable and bounded', () => {
 const ctx = vm.createContext({}); vm.runInContext(fn('errorMessageFromPayload'),ctx);
 assert.equal(ctx.errorMessageFromPayload({detail:[{loc:['body','answers'],msg:'Too long',type:'too_long'}]}),'body.answers: Too long');
});
for (const status of [401,403,422,429]) test(`transport suppresses retries for ${status}`,async()=>{
 let calls=0;
 const ctx=vm.createContext({getAuthHeaders:()=>({Authorization:'Bearer token'}),hash:x=>x,invalidPayloads:new Map(),rejectedAuthToken:null,rateLimitUntil:0,rateLimitCount:0,isSyncBlocked:()=>false,requestJson:async()=>{calls++;return {ok:false,status,retryAfter:'60'}},blockSync:()=>{},AUTH_FAILURE_COOLDOWN_MS:1000,Date,Math,Number,RETRY_DELAYS_MS:[1],delay:async()=>{}});
 vm.runInContext(fn('postWithRetry'),ctx);
 await ctx.postWithRetry('/test',{a:1},2);assert.equal(calls,1);
 if(status!==403){await ctx.postWithRetry('/test',{a:1},2); assert.equal(calls,1);}
 if(status===429) assert.ok(ctx.rateLimitUntil>Date.now()+59000);
});
test('telemetry sends nothing without token or with rejected token', async()=>{
 let calls=0,token='',accepted=true;
 const ctx=vm.createContext({window:{addEventListener(){}},navigator:{},location:{},chrome:{runtime:{getManifest:()=>({version:'1'}),sendMessage:(msg,cb)=>{calls++;cb({ok:false,status:401})}}},ParamExtSettings:{hasConsent:async()=>accepted,getSettings:async()=>({backend:{apiBaseUrl:'https://test',apiToken:token}})},setTimeout,clearTimeout,AbortController,console});
 vm.runInContext(fs.readFileSync(require.resolve('../js/telemetry'),'utf8'),ctx);
 const push=()=>ctx.ParamExtTelemetry.push('test',{},'openedu');
 push();await new Promise(setImmediate);assert.equal(calls,0);
 token='a';accepted=false;push();await new Promise(setImmediate);assert.equal(calls,0);
 accepted=true;push();await new Promise(setImmediate);assert.equal(calls,1);
 push();await new Promise(setImmediate);assert.equal(calls,1);
 token='b';push();await new Promise(setImmediate);assert.equal(calls,2);
});
const {JSDOM}=require('jsdom');
async function moodleHarness() {
 const dom=new JSDOM('<body><div class="que"><input type="text" value="one"><input type="text"></div><div id="host"></div></body>',{runScripts:'outside-only',url:'https://moodle.test'});
 const w=dom.window;let listener, timer, cancelled=false, matches=0;
 w.chrome={runtime:{onMessage:{addListener:fn=>listener=fn}}};
 w.ParamExtSettings={getSettings:async()=>({moodle:{mode:'autoSolve',autoSolving:true}}),hotkeyMatches:()=>{matches++;return true}};
 w.setTimeout=fn=>{timer=fn;return 12};w.clearTimeout=id=>{if(id===12)cancelled=true};
 const host=w.document.querySelector('#host'),root=host.attachShadow({mode:'closed'});
 root.innerHTML='<button class="icon magic"></button>';w.ParamExtMoodleShadowRoots=new Set([root]);
 let code=fs.readFileSync(require.resolve('../js/content_logic'),'utf8');
 code=code.replace('    const bootGen = moodleRuntimeGeneration;','    window.testApi = { getMagicButtons, toggleWands, hasAnsweredDataOnPage };\n    const bootGen = moodleRuntimeGeneration;');
 w.eval(code);await new Promise(setImmediate);
 return {w,root,listener,timer,get cancelled(){return cancelled},get matches(){return matches}};
}
test('closed shadow buttons are found and toggled',async()=>{
 const h=await moodleHarness(); assert.equal(h.w.testApi.getMagicButtons().length,1);
 h.w.testApi.toggleWands();assert.equal(h.root.querySelector('button').style.display,'none');h.w.close();
});
test('Moodle requires all controls and STOP cancels navigation timer',async()=>{
 const h=await moodleHarness();assert.equal(h.w.testApi.hasAnsweredDataOnPage(),false);
 h.w.document.querySelectorAll('input')[1].value='two';assert.equal(h.w.testApi.hasAnsweredDataOnPage(),true);
 h.listener({type:'START_AUTO_SOLVE'});
 h.listener({type:'STOP_AUTO_SOLVE'});assert.equal(h.cancelled,true);h.w.close();
});
test('Moodle ignores hotkeys in editable fields',async()=>{
 const h=await moodleHarness();
 for(const tag of ['input','textarea','select','div']){
 const node=h.w.document.createElement(tag);if(tag==='div')node.setAttribute('contenteditable','true');h.w.document.body.append(node);
 node.dispatchEvent(new h.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,composed:true}));
 }
 assert.equal(h.matches,0);h.w.close();
});
test('Moodle recognizes partiallycorrect state',()=>{
 const code=fs.readFileSync(require.resolve('../js/quiz_attempt'),'utf8');
 const fragment=code.match(/t.getStateFromClassList=function\(e\)\{[^}]+\}/)[0];
 const ctx=vm.createContext({t:{},p:{State:{Incorrect:0,PartiallyCorrect:1,Correct:2,Unknown:3}}});vm.runInContext(fragment,ctx);
 assert.equal(ctx.t.getStateFromClassList({classList:{contains:x=>x==='partiallycorrect'}}),1);
});
test('preflight sends four valid questions despite one oversized question',async()=>{
 const calls=[];
 const ctx=vm.createContext({openeduShared:shared,postWithRetry:async(path,payload)=>{calls.push(payload.questions);return {ok:true,status:200,data:{statsByQuestion:{ok:{}}}}}});
 vm.runInContext(fn('postQuestionBatches'),ctx);
 const questions=Array.from({length:5},(_,i)=>({questionKey:`q${i}`,answers:Array(i===2?81:1).fill('a')}));
 const result=await ctx.postQuestionBatches('/query',{questions,questionKeys:questions.map(q=>q.questionKey)},1);
 assert.equal(calls.length,1);assert.equal(calls[0].length,4);assert.equal(result.isolated.length,1);assert.equal(result.ok,true);
});
test('text apply fills number and textarea fields and reports partial application',()=>{
 const dom=new JSDOM('<div id="q"><input type="number"><textarea></textarea></div>',{runScripts:'outside-only'});
 const w=dom.window,block=w.document.querySelector('#q');let events=0;
 block.addEventListener('change',()=>events++);
 const ctx=vm.createContext({locateQuestionBlock:()=>block,getMatchingTableData:()=>null,getDragMatchingTableData:()=>null,debugSync:()=>{},setNativeInputValue:(i,v)=>i.value=v,notifyQuestionAnswerChanged:()=>{},Event:w.Event});
 const start=source.indexOf('    function applyAnswersToQuestion('),end=source.indexOf('\n    function applyAnswerToQuestion(',start);
 vm.runInContext(source.slice(start,end),ctx);
 const q={options:[]};assert.equal(ctx.applyAnswersToQuestion(q,[{answerText:'12'}]),false);assert.equal(q.applyResult.applied,1);assert.equal(q.applyResult.total,2);
 assert.equal(ctx.applyAnswersToQuestion(q,[{answerText:'12'},{answerText:'hello'}]),true);assert.equal(events,3);dom.window.close();
});
