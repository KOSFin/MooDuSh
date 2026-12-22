const commonUI = require('../js/ui/moodush_stick_ui.js');

function uiFor(node) {
    return (node.ownerDocument || node).defaultView?.MoodushStickUI || commonUI;
}

function hostSelector(node, kind) {
    const ui = uiFor(node);
    return kind ? '[' + ui.HOST_ATTRIBUTE + '="' + kind + '"]' : ui.HOST_SELECTOR;
}

function stickShadow(host) {
    return uiFor(host).getRegistry().getInstances().find(ui => ui.getRootHost() === host)?.getShadowRoot()
        || uiFor(host).getRegistry().getInlineTriggers().find(trigger => trigger.host === host)?.shadowRoot;
}

function observeShadowRoots(window) {
    const roots = [];
    const attachShadow = window.Element.prototype.attachShadow;
    window.Element.prototype.attachShadow = function (options) {
        const shadow = attachShadow.call(this, options);
        roots.push(shadow);
        return shadow;
    };
    return roots;
}

module.exports = { uiFor, hostSelector, stickShadow, observeShadowRoots };
