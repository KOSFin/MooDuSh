from __future__ import annotations

import re
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, PrivateAttr, field_validator, model_validator

V2_PROMPT_LIMIT = 16000
V2_ANSWER_LIMIT = 1000

_EVENT_VERSION_RE = re.compile(r'^(?:unknown|[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}(?:-[0-9A-Za-z.]{1,12})?)$')
_EVENT_BUILD_ID_RE = re.compile(r'^[0-9A-Za-z._-]{0,64}$')
_SAFE_TOKEN_RE = re.compile(r'^[0-9A-Za-z._:-]{0,128}$')

UNKNOWN_TASK_REASONS = frozenset(
    {
        'unsupported_xblock',
        'parse_failed',
        'apply_failed',
        'low_confidence',
        'complex_table',
        'isolated_oversized',
        'custom_widget',
        'unknown',
    }
)
UNKNOWN_TASK_STATUSES = frozenset({'new', 'triaged', 'supported', 'ignored'})


class ContextModel(BaseModel):
    host: str
    path: str
    fullUrl: str
    title: str = ''
    testKey: str
    participantKey: str = ''


class OpenEduAnswerIn(BaseModel):
    answerKey: str
    answerText: str
    selected: bool = False
    correct: bool = False
    incorrect: bool = False
    inputType: str = ''


class OpenEduQuestionIn(BaseModel):
    questionKey: str
    prompt: str = ''
    verified: bool = False
    isCorrect: bool = False
    answers: list[OpenEduAnswerIn] = Field(default_factory=list)


class OpenEduAttemptIn(BaseModel):
    source: str = 'extension'
    context: ContextModel
    completed: bool = False
    questions: list[OpenEduQuestionIn] = Field(default_factory=list)


class QuestionQueryItem(BaseModel):
    questionKey: str
    prompt: str = ''
    answers: list[str] = Field(default_factory=list)


class OpenEduSolutionsQueryIn(BaseModel):
    context: ContextModel
    questionKeys: list[str] = Field(default_factory=list)
    questions: list[QuestionQueryItem] = Field(default_factory=list)


class LogPayloadIn(BaseModel):
    kind: str
    payload: dict[str, Any] = Field(default_factory=dict)
    system: dict[str, Any] = Field(default_factory=dict)


class ClientMeta(BaseModel):
    platform: Literal['openedu', 'moodle', 'popup', 'unknown'] = 'unknown'
    extensionVersion: str = Field(..., min_length=1, max_length=32)
    buildId: str = Field(..., min_length=1, max_length=96)
    parserVersion: str = Field(..., min_length=1, max_length=64)
    clientId: str = Field(..., min_length=1, max_length=128)
    sessionId: str = Field(default='', max_length=128)
    channel: str = Field(default='stable', max_length=32)


class OpenEduV2CourseRef(BaseModel):
    courseId: str = Field(default='', max_length=256)
    courseTitle: str = Field(default='', max_length=512)
    chapterId: str = Field(default='', max_length=256)
    chapterTitle: str = Field(default='', max_length=512)
    sequentialId: str = Field(default='', max_length=256)
    sequentialTitle: str = Field(default='', max_length=512)
    verticalId: str = Field(default='', max_length=256)
    verticalTitle: str = Field(default='', max_length=512)
    problemId: str = Field(default='', max_length=256)
    frameUrl: str = Field(default='', max_length=2048)


class OpenEduV2AnswerIn(BaseModel):
    answerKey: str = Field(default='', max_length=256)
    answerText: str = Field(default='', max_length=4000)
    selected: bool = False
    correct: bool = False
    incorrect: bool = False
    inputType: str = Field(default='', max_length=64)
    answerFingerprint: str = Field(default='', max_length=128)


class OpenEduV2QuestionIn(BaseModel):
    questionKey: str = Field(..., min_length=1, max_length=256)
    prompt: str = Field(default='', max_length=V2_PROMPT_LIMIT)
    questionType: str = Field(default='unknown', max_length=96)
    questionFingerprint: str = Field(default='', max_length=128)
    parserSource: str = Field(default='dom', max_length=64)
    parseConfidence: float = Field(default=0.0, ge=0.0, le=1.0)
    rawType: str = Field(default='', max_length=128)
    verified: bool = False
    isCorrect: bool = False
    answers: list[OpenEduV2AnswerIn] = Field(default_factory=list, max_length=V2_ANSWER_LIMIT)
    course: OpenEduV2CourseRef = Field(default_factory=OpenEduV2CourseRef)


class OpenEduV2AttemptIn(BaseModel):
    source: str = Field(default='extension', max_length=64)
    context: ContextModel
    client: ClientMeta
    completed: bool = False
    questions: list[OpenEduV2QuestionIn] = Field(default_factory=list, max_length=200)


class OpenEduV2QuestionQueryItem(BaseModel):
    questionKey: str = Field(..., min_length=1, max_length=256)
    prompt: str = Field(default='', max_length=V2_PROMPT_LIMIT)
    answers: list[str] = Field(default_factory=list, max_length=1000)
    questionType: str = Field(default='unknown', max_length=96)
    questionFingerprint: str = Field(default='', max_length=128)
    parserSource: str = Field(default='dom', max_length=64)
    parseConfidence: float = Field(default=0.0, ge=0.0, le=1.0)
    course: OpenEduV2CourseRef = Field(default_factory=OpenEduV2CourseRef)
    _raw_answers_len: int = PrivateAttr(default=0)

    def __init__(self, **data: Any) -> None:
        raw_answers = data.get('answers')
        raw_len = len(raw_answers) if isinstance(raw_answers, list) else 0
        super().__init__(**data)
        self._raw_answers_len = max(raw_len, len(self.answers))

    @property
    def raw_answers_len(self) -> int:
        return self._raw_answers_len

    @field_validator('answers', mode='before')
    @classmethod
    def dedupe_and_cap_answers(cls, value: Any) -> Any:
        if not isinstance(value, list):
            return value
        seen: set[str] = set()
        deduped: list[str] = []
        for item in value:
            if item is None:
                continue
            text = str(item)
            if text in seen:
                continue
            seen.add(text)
            deduped.append(text[:4000])
            if len(deduped) >= 1000:
                break
        return deduped


class OpenEduV2SolutionsQueryIn(BaseModel):
    context: ContextModel
    client: ClientMeta
    questionKeys: list[str] = Field(default_factory=list, max_length=200)
    questions: list[OpenEduV2QuestionQueryItem] = Field(default_factory=list, max_length=200)


class LogPayloadV2In(BaseModel):
    kind: str = Field(..., min_length=1, max_length=120)
    payload: dict[str, Any] = Field(default_factory=dict)
    system: dict[str, Any] = Field(default_factory=dict)
    client: Optional[ClientMeta] = None
    severity: Literal['debug', 'info', 'warning', 'error', 'critical'] = 'error'

    @field_validator('payload', 'system')
    @classmethod
    def limit_jsonish_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(str(value)) > 20000:
            return {'truncated': True, 'preview': str(value)[:2000]}
        return value


class ExtensionEventIn(BaseModel):
    eventName: Literal['extension_installed', 'popup_opened', 'moodle_only_enabled', 'openedu_connected']
    extensionVersion: str = Field(default='unknown', max_length=24)
    buildId: str = Field(default='', max_length=64)
    channel: Literal['stable', 'dev', 'beta', 'local', 'unknown'] = 'local'
    platform: Literal['openedu', 'moodle', 'unknown'] = 'unknown'
    authMode: Literal['anonymous', 'moodle-only', 'openedu-token'] = 'anonymous'

    @field_validator('extensionVersion', mode='before')
    @classmethod
    def validate_extension_version(cls, value: Any) -> str:
        text = str(value or 'unknown').strip()
        if not text:
            return 'unknown'
        if not _EVENT_VERSION_RE.match(text):
            raise ValueError('invalid extensionVersion format')
        return text

    @field_validator('buildId', mode='before')
    @classmethod
    def validate_build_id(cls, value: Any) -> str:
        text = str(value or '').strip()
        if not _EVENT_BUILD_ID_RE.match(text):
            raise ValueError('invalid buildId format')
        return text

    @field_validator('channel', mode='before')
    @classmethod
    def normalize_channel(cls, value: Any) -> str:
        text = str(value or 'local').strip().lower()
        if text in {'stable', 'dev', 'beta', 'local', 'unknown'}:
            return text
        return 'unknown'


class UnknownTaskIn(BaseModel):
    structureHash: str = Field(default='', max_length=128)
    platform: Literal['openedu', 'moodle', 'unknown'] = 'openedu'
    courseId: str = Field(default='', max_length=256)
    verticalId: str = Field(default='', max_length=256)
    testKey: str = Field(default='', max_length=256)
    blockType: str = Field(default='', max_length=128)
    reason: str = Field(default='unknown', max_length=64)
    parserVersion: str = Field(default='', max_length=64)
    extensionVersion: str = Field(default='', max_length=32)
    sampleUrl: str = Field(default='', max_length=2048)
    promptPreview: str = Field(default='', max_length=2000)
    sanitizedDom: str = Field(default='', max_length=120000)
    structureSummary: dict[str, Any] = Field(default_factory=dict)

    @field_validator('platform', mode='before')
    @classmethod
    def normalize_platform(cls, value: Any) -> str:
        text = str(value or 'openedu').strip().lower()
        if text in {'openedu', 'moodle', 'unknown'}:
            return text
        return 'openedu'

    @field_validator('reason', mode='before')
    @classmethod
    def normalize_reason(cls, value: Any) -> str:
        text = str(value or 'unknown').strip().lower()
        if text in UNKNOWN_TASK_REASONS:
            return text
        return 'unknown'

    @field_validator('structureHash', mode='before')
    @classmethod
    def normalize_structure_hash(cls, value: Any) -> str:
        text = str(value or '').strip()
        if not text:
            return ''
        if not _SAFE_TOKEN_RE.match(text):
            return ''
        return text[:128]


class UnknownTasksBatchIn(BaseModel):
    client: Optional[ClientMeta] = None
    items: list[UnknownTaskIn] = Field(default_factory=list, min_length=1, max_length=20)


class ApplyEventIn(BaseModel):
    extensionVersion: str = Field(default='', max_length=32)
    failureReason: str = Field(default='', max_length=64)

    @field_validator('extensionVersion', mode='before')
    @classmethod
    def normalize_extension_version(cls, value: Any) -> str:
        return str(value or '').strip()[:32]

    @field_validator('failureReason', mode='before')
    @classmethod
    def normalize_failure_reason(cls, value: Any) -> str:
        return re.sub(r'[^a-z0-9]+', '_', str(value or '').strip().lower()).strip('_')[:64]

    courseId: str = Field(default='', max_length=256)
    questionType: str = Field(default='unknown', max_length=96)
    matchSource: str = Field(default='exact', max_length=64)
    applyMode: Literal['manual', 'auto'] = 'manual'
    status: Literal['full', 'partial', 'failed'] = 'failed'
    appliedCount: int = Field(default=0, ge=0, le=5000)
    totalCount: int = Field(default=0, ge=0, le=5000)

    @field_validator('questionType', mode='before')
    @classmethod
    def normalize_question_type(cls, value: Any) -> str:
        text = str(value or 'unknown').strip().lower()[:96]
        return text or 'unknown'

    @field_validator('matchSource', mode='before')
    @classmethod
    def normalize_match_source(cls, value: Any) -> str:
        text = str(value or 'exact').strip().lower()[:64]
        return text or 'exact'

    @field_validator('applyMode', mode='before')
    @classmethod
    def normalize_apply_mode(cls, value: Any) -> str:
        text = str(value or 'manual').strip().lower()
        if text in {'manual', 'auto'}:
            return text
        raise ValueError('applyMode must be manual or auto')

    @field_validator('status', mode='before')
    @classmethod
    def normalize_status(cls, value: Any) -> str:
        text = str(value or 'failed').strip().lower()
        if text in {'full', 'partial', 'failed'}:
            return text
        raise ValueError('status must be full, partial, or failed')


class ApplyEventsBatchIn(BaseModel):
    client: Optional[ClientMeta] = None
    items: list[ApplyEventIn] = Field(default_factory=list, min_length=1, max_length=50)

    @model_validator(mode='before')
    @classmethod
    def accept_events_alias(cls, data: Any) -> Any:
        if isinstance(data, dict) and 'items' not in data and 'events' in data:
            copied = dict(data)
            copied['items'] = copied.pop('events')
            return copied
        return data
