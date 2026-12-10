const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
// Adapted from PR #6: supported questions are retained while simulator controls are excluded.
test('unsupported detection covers delayed data-content without excluding ordinary CAPA',()=>{
 const dom=new JSDOM('<div class="problems-wrapper" id="ordinary"><input type="radio"></div><div class="problems-wrapper" id="unsupported"></div>',{runScripts:'outside-only'});
 try{
 const w=dom.window;
 w.eval(fs.readFileSync(require.resolve('../js/openedu_shared.js'),'utf8'));
 w.document.getElementById('unsupported').setAttribute('data-content','<div class="jsinput"><input type="radio"></div>');
 assert.deepEqual(Array.from(w.ParamExtOpeneduShared.findUnsupportedTasks(w.document),n=>n.id),['unsupported']);
 }finally{dom.window.close();}
});
