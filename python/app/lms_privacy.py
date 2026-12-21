"""Lossy diagnostics. Never keep raw HTML, free-form attributes or text nodes."""
import json
import re
from html.parser import HTMLParser

_SECRET = re.compile(
    r'(?i)(?:sesskey|csrf|cookie|password|authorization|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key)'
    r'["\s]*[:=]["\s]*(?:bearer\s+)?[^\s,;]+|bearer\s+\S+|'
    r'eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{8,}|'
    # Do not mistake a media filename or an ordinary word for an opaque token.
    r'(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}'
    r'(?![A-Za-z0-9_-]|\.(?:mp3|mp4|ogg|wav|webm|m4a|png|jpe?g|gif|webp|svg)\b)|'
    r'[^\s<>@]{1,128}@[^\s<>@]+|[?&][\w.-]+=[^\s<>]*|'
    # A local number needs phone separators or the Russian trunk prefix.
    r'(?<!\w)(?:\+\d(?:[ ().-]*\d){8,14}|8\d{10}|'
    r'(?=\d{1,10}[ ().-])\d(?:[ ().-]*\d){9,10})(?!\w)|'
    r'[\x00-\x08\x0b\x0c\x0e-\x1f]'
)
_TAGS = set('form section article fieldset legend div span label p b i em strong br input button select option '
            'optgroup textarea img video audio source canvas ul ol li table tr th td tbody thead h1 h2 h3 h4 a '
            'math svg pre code sub sup details summary'.split())
_NAME = re.compile(r'[a-zA-Z_][a-zA-Z0-9_-]{0,30}')
PRIVATE_IDENTIFIER = re.compile(r'sesskey|csrf|token|password|cookie|secret|api[_-]?key|authorization', re.I)
_PRIVATE = re.compile(PRIVATE_IDENTIFIER.pattern + r'|hidden|userid|\d{5}', re.I)


def redact(text):
    return _SECRET.sub('[redacted]', text)


def _name(value):
    return isinstance(value, str) and _NAME.fullmatch(value) and not _PRIVATE.search(value)


class _Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.nodes = []

    def handle_starttag(self, tag, attrs):
        if len(self.nodes) < 256 and tag in _TAGS:
            self.nodes.append({**dict(attrs), 'tag': tag})


def skeleton(raw):
    if isinstance(raw, str):
        if len(raw) > 32768:
            return None
        try:
            raw = json.loads(raw)
        except (ValueError, RecursionError):
            parser = _Tags()
            try:
                parser.feed(raw)
            except (ValueError, AssertionError):
                return None
            raw = parser.nodes
    remaining = 256

    def clean(node, depth=0):
        nonlocal remaining
        if depth > 12 or remaining <= 0:
            return None
        remaining -= 1
        if isinstance(node, list):
            return [item for child in node[:128] if (item := clean(child, depth + 1))]
        if not isinstance(node, dict):
            return None
        tag = node.get('tag')
        result = {}
        if isinstance(tag, str) and tag.lower() in _TAGS:
            result['tag'] = tag.lower()
        classes = node.get('classes', node.get('class', []))
        if isinstance(classes, str):
            classes = classes.split()
        if isinstance(classes, list):
            names = [name for name in classes[:12] if _name(name)]
            if names:
                result['classes'] = names
        attrs = node.get('attrs')
        for k, v in {**(attrs if isinstance(attrs, dict) else {}), **node}.items():
            if k in ('type', 'role', 'data-qtype', 'aria-checked', 'aria-selected', 'aria-expanded',
                     'aria-disabled', 'aria-required', 'aria-hidden', 'aria-invalid') and _name(v):
                result[k] = v
            if k in ('aria-label', 'label') and isinstance(v, str):
                if len(v) > 256:
                    continue
                text = redact(v).strip()
                if text and '[redacted]' not in text and not _PRIVATE.search(text) and not re.search('[<>=@/?]', text):
                    result[k] = text[:48]
        children = clean(node.get('children'), depth+1) if 'children' in node else None
        if children:
            result['children'] = children
        return result

    data = clean(raw)
    if data and len(json.dumps(data, ensure_ascii=False).encode()) <= 10240:
        return data
    return None
