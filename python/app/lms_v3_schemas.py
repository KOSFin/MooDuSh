"""Wire format for the first LMS profiles. Technical identifiers are ASCII."""
import ipaddress
import re
import unicodedata
from typing import Annotated, Generic, Literal, TypeVar
from uuid import UUID

import idna
from pydantic import AfterValidator, AliasChoices, BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

from .config import settings
from .lms_privacy import skeleton


def canonical_host(value: str) -> str:
    match = re.fullmatch(r'(\[[0-9a-fA-F:]+\]|[^\s:/?#@\\]+)(?::([0-9]{1,5}))?', value)
    if not match:
        raise ValueError('Expected HTTPS host without scheme or path')
    host, port = match.groups()
    if host.startswith('['):
        host = f'[{ipaddress.IPv6Address(host[1:-1])}]'
    else:
        host = idna.encode(host, uts46=True, std3_rules=True).decode().removesuffix('.')
    if port and not 1 <= int(port) <= 65535:
        raise ValueError('Invalid port')
    return host if not port or int(port) == 443 else f'{host}:{int(port)}'


def normalize(value: str) -> str:
    if not value.strip() or '\x00' in value:
        raise ValueError('Empty or invalid text')
    return unicodedata.normalize('NFC', value.replace('\xa0', ' '))


Host = Annotated[str, Field(max_length=260), AfterValidator(canonical_host)]
Platform = Annotated[str, Field(pattern=r'^[a-z][a-z0-9_-]{0,31}$')]
Code = Annotated[str, Field(pattern=r'^[a-z][a-z0-9_-]{0,63}$')]
Version = Annotated[str, Field(pattern=r'^[a-zA-Z0-9_.+-]{1,64}$')]
ScopeKey = Annotated[str, Field(pattern=r'^[a-zA-Z0-9._:|/+-]{1,160}$')]
Key = Annotated[str, Field(pattern=r'^[a-zA-Z0-9._:|-]{1,96}$')]
Digest = Annotated[str, Field(pattern=r'^[a-f0-9]{64}$')]
Text = Annotated[str, Field(max_length=4096), AfterValidator(normalize)]
Values = Annotated[list[Text], Field(max_length=128)]
ResponseValue = Text | Annotated[Values, Field(min_length=1)] | Annotated[
    dict[Key, Text | Values], Field(min_length=1, max_length=128)
]
Mode = Literal['stick', 'auto', 'manual', 'shadow', 'legacy']
Count = Annotated[StrictInt, Field(ge=0, le=10000)]


class Model(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class Site(Model):
    platform: Platform
    siteHost: Host


class Scope(Site):
    courseKey: ScopeKey
    testKey: ScopeKey

    def params(self):
        return self.platform, self.siteHost, self.courseKey, self.testKey


class Client(Model):
    extensionVersion: Version
    parserVersion: Version
    profileVersion: Version


class Question(Model):
    qtype: Code
    questionKey: Key
    fingerprint: Digest
    variant: Digest | Literal[''] = ''
    segments: list[Annotated[str, Field(max_length=16000), AfterValidator(normalize)]] = Field(
        min_length=1, max_length=128
    )
    options: Values = Field(default_factory=list)
    slots: list[Key] = Field(default_factory=list, max_length=128)
    multi: bool = Field(False, strict=True)
    bankId: Key | None = None


class QueryItem(Question):
    ref: Key
    eventId: UUID
    mode: Mode = 'stick'


class Evidence(Model):
    scope: Literal['question', 'group', 'slot', 'option']
    kind: Literal['rightanswer', 'state', 'grade', 'feedback']
    verdict: Literal['unknown', 'correct', 'partial', 'incorrect', 'conflict']
    response: ResponseValue | None = None
    grade: float | None = Field(None, strict=True, ge=0, le=1)


class Attempt(Model):
    ref: Key
    attemptRef: Key
    slot: Key
    stage: Literal['attempt', 'review']
    question: Question
    selected: ResponseValue | None = None
    evidence: list[Evidence] = Field(default_factory=list, max_length=64)
    revision: StrictInt = Field(ge=0, le=2**63 - 1)
    selectionOrigin: Literal['none', 'independent_submitted', 'assisted'] | None = None
    attemptSubmitted: StrictBool | None = None


class FieldSchema(Model):
    radio: Count = 0
    checkbox: Count = 0
    select: Count = 0
    text: Count = 0
    textarea: Count = 0
    number: Count = 0
    slots: Count = 0
    options: Count = 0
    images: Count = 0
    other: Count = 0


class Diagnostic(Model):
    domSkeleton: Annotated[dict | list | str | None, AfterValidator(skeleton)] = Field(
        None, validation_alias=AliasChoices('domSkeleton', 'dom_skeleton'))


class UnknownTask(Diagnostic):
    ref: Key
    eventId: UUID
    qtype: Code
    reason: Code
    structureHash: Digest
    fieldSchema: FieldSchema


class ApplyEvent(Model):
    ref: Key
    eventId: UUID
    questionKey: Key
    mode: Mode
    matchSource: Literal['exact', 'fingerprint', 'prompt_only', 'miss']
    applied: Count
    total: Count = Field(gt=0)
    result: Literal['full', 'partial', 'failed']
    reason: Code | Literal[''] = ''
    durationMs: StrictInt = Field(default=0, ge=0, le=86400000)

    @model_validator(mode='after')
    def check_counts(self):
        if self.applied > self.total or (self.result == 'full' and self.applied != self.total):
            raise ValueError('Invalid applied count')
        return self


T = TypeVar('T')


class Batch(Model, Generic[T]):
    scope: Scope
    client: Client
    items: list[T] = Field(min_length=1, max_length=50)

    @model_validator(mode='after')
    def check_limit(self):
        if len(self.items) > settings.lms_v3_max_batch_items:
            raise ValueError('Batch exceeds configured limit')
        return self


class RulesQuery(Site):
    profileVersion: Version


class Features(Model):
    collect: bool = Field(strict=True)
    apply: bool = Field(strict=True)


# Deliberately small grammar. No attributes, escapes, lists, sibling or pseudo selectors.
_TAG = r'(?:form|div|section|fieldset|label|legend|span|p|ul|ol|li|table|tbody|tr|td|strong)'
_CLASS = r'\.[a-zA-Z_][\w-]*'
_PART = rf'(?:{_TAG}(?:{_CLASS})*|(?:{_CLASS})+)'
_SELECTOR = re.compile(rf'{_PART}(?: *> *{_PART})*', re.ASCII)


class Rules(Site):
    schema_version: Literal[1] = Field(alias='schema')
    revision: StrictInt = Field(ge=1)
    pathPrefix: str = Field(pattern=r'^/(?:[A-Za-z0-9_-]+/)*$', max_length=128)
    profile: Version
    selectors: dict[Literal[
        'root', 'question', 'prompt', 'choices', 'choice', 'feedback', 'right', 'label',
        'answer', 'correct', 'incorrect', 'partial', 'grade', 'slot', 'row', 'group',
    ], Annotated[str, Field(max_length=128)]] = Field(min_length=1, max_length=16)
    features: Features
    ttlSeconds: StrictInt = Field(ge=1, le=86400)

    @model_validator(mode='after')
    def safe_selectors(self):
        if not re.fullmatch(r'form(?:\.[a-zA-Z_][\w-]*)+', self.selectors.get('root', ''), re.ASCII):
            raise ValueError('Expected a scoped form')
        for selector in self.selectors.values():
            if not _SELECTOR.fullmatch(selector) or re.search(
                r'hidden|password|token|sesskey|csrf|cookie|javascript|https?|(?:^|[^a-z0-9])(?:script|url)(?![a-z0-9])',
                selector, re.I
            ):
                raise ValueError('Unsafe selector')
        return self
