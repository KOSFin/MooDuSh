const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
test('manifest loads Shadow UI before both LMS adapters without broader host permissions', () => {
 const m = require('../manifest.json');
 for (const adapter of ['js/openedu_content.js','js/content_logic.js']) {
 const scripts = m.content_scripts.find(cs => cs.js.includes(adapter)).js;
 assert.ok(scripts.indexOf('js/ui/moodush_stick_ui.js') < scripts.indexOf(adapter));
 }
 assert.deepEqual(m.host_permissions, ['*://*/*']);
});
test('OpenEdu adapter mounts Shadow UI, reports missing auth and restores hidden interface', () => {
 const dom = new JSDOM('<body></body>', {url:'https://courses.openedu.ru/xblock/test',runScripts:'outside-only'});
 const w=dom.window;
 w.chrome={runtime:{onMessage:{addListener(){}}}};
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 try {
 for (const file of ['platform_settings','openedu_shared','openedu_course_api','openedu_parser','ui/moodush_stick_ui','openedu_content']) {
 let code=fs.readFileSync(require.resolve('../js/'+file+'.js'),'utf8');
 if(file==='openedu_content')code=code.replace('    boot();', 'settings = window.ParamExtSettings.normalizeSettings({}); window.__adapter = {renderShadowStick, setWandsHidden};');
 w.eval(code);
 }
 w.__adapter.renderShadowStick({},[]);
 const host=w.document.querySelector('[data-moodush-host="root"]');
 assert.ok(host.shadowRoot);
 assert.equal(host.shadowRoot.querySelector('[data-state]').getAttribute('data-state'),'auth-required');
 w.__adapter.setWandsHidden(true,false);
 assert.ok(host.shadowRoot.querySelector('[data-testid="restore-wands-pill"]'));
 w.MoodushStickUI.getRegistry().restoreAll();
 host.remove();
 w.MoodushStickUI.getRegistry().ensureAllMounted();
 assert.ok(host.isConnected);
 } finally {w.MoodushStickUI?.getRegistry().getInstances().forEach(ui=>ui.destroy());dom.window.close();}
});
