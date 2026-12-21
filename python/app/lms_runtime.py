"""Public LMS parser configuration. Profile-specific signed rules remain separate."""
import asyncio
import json
import re
import time
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from .lms_v3_schemas import canonical_host
from .lms_v3_service import digest


def safe_pattern(value: str):
    # A shared JS/Python subset. Only single, disjoint character sets can repeat.
    # Require a literal separator outside every preceding repeated set before
    # another overlapping repetition. No groups, alternation or backreferences.
    tokens = re.findall(r'\\.|\[[^\]]+\]|.', value)
    pending = set()
    sets = {r'\s': ' \t\n\r', r'\d': '0123456789', r'[\d,.]': '0123456789,.',
            '[0-9]': '0123456789', '[a-zA-Z0-9_-]': 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'}
    invalid = ValueError('Недопустимый шаблон. Используйте текст и простые классы символов без групп.')
    if not value.isprintable() or not tokens or tokens[0] in sets or tokens[0].startswith('['):
        raise invalid
    first = tokens[0][-1]
    for i, token in enumerate(tokens):
        if token in ('+', '*'):
            if not i or tokens[i-1] not in sets or pending.intersection(sets[tokens[i-1]]):
                raise invalid
            chars = sets[tokens[i-1]]
            if first in chars or (first.isspace() and ' ' in chars) or (first.isdigit() and '0' in chars):
                raise invalid
            if token == '+':
                pending.clear()
            pending.update(sets[tokens[i-1]])
        elif token in sets or token in ('^', '$'):
            continue
        elif (len(token) == 1 and token not in r'\.?(){}[]|') or token in (
                r'\.', r'\?', r'\+', r'\(', r'\)', r'\/', r'\$', r'\*'):
            if token[-1] not in pending and not token[-1].isspace() and not token[-1].isdigit():
                pending.clear()
        else:
            raise invalid
    try:
        if re.search(value, '') is not None or not any(c.isalpha() for c in value):
            raise invalid
    except re.error:
        raise invalid from None
    return value


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


Pattern = Annotated[str, Field(min_length=1, max_length=160), AfterValidator(safe_pattern)]
Patterns = Annotated[list[Pattern], Field(max_length=32)]
_PART = r'(?:[.#]?[a-zA-Z_][a-zA-Z0-9_-]*)(?:[.#][a-zA-Z_][a-zA-Z0-9_-]*)*'
Selector = Annotated[str, Field(max_length=128, pattern=rf'^{_PART}(?:(?: +| *> *){_PART})*$')]
Selectors = Annotated[list[Selector], Field(max_length=48)]


class Normalizer(Strict):
    pattern: Pattern
    replace: str = Field(max_length=64, pattern=r'^[^$\\\x00-\x1f]*$')


MAX_STEM_LENGTH = 24576


class Limits(Strict):
    maxStemLength: int = Field(MAX_STEM_LENGTH, ge=1, le=MAX_STEM_LENGTH)
    maxOptions: int = Field(128, ge=1, le=128)
    maxSubquestions: int = Field(128, ge=1, le=128)


class Privacy(Strict):
    enabled: bool = True
    allowPatterns: Patterns = []
    extraBlockPatterns: Patterns = []


class Extras(Strict):
    extraOptionLabelSelectors: Selectors = []
    extraCorrectSelectors: Selectors = []
    extraRightAnswerSelectors: Selectors = []
    extraUserIdSelectors: Selectors = []
    extraCourseIdSelectors: Selectors = []


class Layer(Strict):
    stripSelectors: Selectors = []
    stripTextPatterns: Patterns = []
    urlNormalizers: list[Normalizer] = Field(default_factory=list, max_length=16)
    limits: Limits = Limits()
    piiRules: Privacy = Privacy()
    selectors: Extras = Extras()


class Platforms(Strict):
    moodle: Layer
    stepik: Layer


class Document(Strict):
    schemaVersion: int = Field(ge=1, le=1)
    version: int = Field(ge=1, le=2147483647)
    defaults: Layer
    platforms: Platforms
    siteOverrides: dict[str, Layer] = Field(max_length=64)

    @model_validator(mode='after')
    def validate_size(self):
        for host in self.siteOverrides:
            if len(host) > 260 or host != canonical_host(host):
                raise ValueError('Укажите каноническое имя портала в нижнем регистре')
        if len(self.model_dump_json(exclude_unset=True).encode()) > 65536:
            raise ValueError('Максимальный размер правил 64 КиБ')
        return self


def baseline():
    moodle = Layer(
        # Media elements inside the player wrappers contribute to question identity.
        stripSelectors=[
            '.vjs-control-bar', '.vjs-modal-dialog', '.vjs-text-track-display', '.vjs-loading-spinner',
            '.vjs-error-display', '.vjs-poster', '.vjs-big-play-button', '.vjs-control-text',
            '.mejs-controls', '.mejs__controls', '.mejs-layers', '.mejs__layers', '.feedbackspan',
        ],
        stripTextPatterns=[r'Баллов:\s*[\d,.]+\s*из\s*[\d,.]+', r'Mark\s+[\d,.]+\s+out\s+of\s+[\d,.]+'],
        # The parser already canonicalizes pluginfile paths and preserves context IDs.
        urlNormalizers=[],
    )
    return dict(schemaVersion=1, version=1, defaults=Layer().model_dump(),
                platforms=dict(moodle=moodle.model_dump(exclude_unset=True), stepik={}), siteOverrides={})


def validate(raw):
    if len(raw.encode()) > 65536:
        raise ValueError('Максимальный размер правил 64 КиБ')
    doc = Document.model_validate_json(raw)
    result = doc.model_dump(exclude_unset=True)
    result['defaults'] = doc.defaults.model_dump()
    if len(json.dumps(result, ensure_ascii=False).encode()) > 65536:
        raise ValueError('Максимальный размер правил 64 КиБ')
    return result


_cache = None
_lock = asyncio.Lock()


async def read(pool, *, fresh=False):
    global _cache
    async with _lock:
        if not fresh and _cache and _cache[0] is pool and _cache[1] > time.monotonic():
            return _cache[2]
        async with pool.acquire(timeout=2) as conn:
            row = await conn.fetchrow('SELECT rules_json, updated_at FROM lms_runtime_rules WHERE id=1')
        doc = json.loads(row['rules_json']) if row else baseline()
        result = doc, f'"lms-{digest(doc)}"', row['updated_at'] if row else None
        _cache = pool, time.monotonic() + 120, result
        return result


async def save(pool, doc):
    global _cache
    async with _lock:
        async with pool.acquire(timeout=2) as conn:
            await conn.execute("""
                INSERT INTO lms_runtime_rules AS r (id, version, rules_json)
                VALUES (1, 1, jsonb_set($1::jsonb, '{version}', '1'::jsonb))
                ON CONFLICT (id) DO UPDATE SET version=r.version+1, updated_at=now(),
                    rules_json=jsonb_set(EXCLUDED.rules_json, '{version}', to_jsonb(r.version+1))
            """, json.dumps(doc))
        _cache = None
