from __future__ import annotations

import copy
import hashlib
import json
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

DEFAULT_UI_NOISE_PHRASES: list[str] = sorted(
    [
        'Вставить популярные ответы похожего вопроса',
        'Вставить популярный ответ похожего вопроса',
        'Вставить правильные ответы',
        'Вставить правильный ответ',
        'Вставить популярные ответы',
        'Вставить популярный ответ',
        'Вставить ответы похожего вопроса',
        'Вставить ответ похожего вопроса',
        'Нет точных ответов, только похожие данные.',
        'Нет статистики по этому вопросу.',
        'Для этого вопроса пока нет своей статистики.',
        'Точный ответ для этого вопроса не найден.',
        'Показаны данные похожего вопроса.',
        'Похожий вопрос',
        'Этот вопрос',
        'Набрано баллов',
        'Использовано попыток',
        'Вы использовали',
        'Разместите ответ здесь',
        'MooDuSh OpenEdu',
        'MooDuSh',
        'MatchingTable v.1.0.4',
        'MatchingTable v.1.0.3',
        'MatchingTable v.1.0.2',
        'MatchingTable v.1.0.1',
        'MatchingTable v.1.0.0',
        'MatchingTable',
        'Пока нет ответов.',
        'Ответы',
    ],
    key=len,
    reverse=True,
)

DEFAULT_GENERIC_INSTRUCTION_PATTERNS: list[str] = [
    r'^\s*учебное\s+задание\s*$',
    r'^\s*дополнительная\s+информация\s*$',
    r'^\s*оцениваемое\s+задание\s*$',
    r'^\s*(?:контрольн(?:ый|ое)|итогов(?:ый|ое)|практическ(?:ий|ое))\s+(?:тест|задание)\s*$',
    r'^\s*(?:выберите|укажите|отметьте)\s+(?:один|несколько|все)\s+(?:правильн[а-яё]+|верн[а-яё]+)\s+(?:вариант[а-яё]*(?:\s+ответ[а-яё]*)?|ответ[а-яё]*)\s*$',
    r'^\s*(?:выберите|укажите|отметьте)\s+(?:правильн[а-яё]+|верн[а-яё]+)\s+(?:вариант[а-яё]*|ответ[а-яё]*)\s*$',
    r'^\s*(?:сопоставьте|соотнесите)\s*(?:элементы|понятия|термины|утверждения|варианты|пары)?\s*$',
    r'^\s*(?:установите\s+соответствие|расположите\s+в\s+правильном\s+порядке)\s*$',
    r'^\s*(?:введите|вставьте|заполните|впишите)\s+(?:пропущенн[а-яё]+\s+слов[а-яё]*|пропуск[а-яё]*|ответ|значение|число|слов[а-яё]+)\s*$',
    r'^\s*(?:select|choose|match|order|enter|fill\s+in)\s+(?:one|all|the\s+correct|your\s+answer|the\s+blanks?|missing\s+words?)\s*$',
    r'^\s*(?:вопрос|задание|question|task)\s*#?\d+\s*[:.)-]?\s*$',
]

DEFAULT_PLACEHOLDER_OPTION_PATTERNS: list[str] = [
    r'^\s*(?:-+|—+|\.\.\.|выберите(?:\s+вариант|\s+ответ|\s+значение)?|не\s+выбрано)\s*$',
    r'^\s*(?:select(?:\s+an?\s+option|\s+answer)?|choose(?:\s+an?\s+option)?|none)\s*$',
]

DEFAULT_OPENEDU_RUNTIME_RULES: dict[str, Any] = {
    'schemaVersion': 1,
    'selectors': {
        'extraQuestionRoots': [],
        'extraPromptSelectors': [],
        'extraUnsupportedSelectors': [],
        'extraTableRootSelectors': [],
    },
    'uiNoisePhrases': list(DEFAULT_UI_NOISE_PHRASES),
    'genericInstructionPatterns': list(DEFAULT_GENERIC_INSTRUCTION_PATTERNS),
    'placeholderOptionPatterns': list(DEFAULT_PLACEHOLDER_OPTION_PATTERNS),
    'limits': {
        'maxAnswersPerQuestion': 80,
        'maxQuestionsPerBatch': 100,
        'unknownCaptureMaxBytes': 24000,
    },
    'flags': {
        'unknownCaptureEnabled': True,
        'applyTelemetryEnabled': True,
        'courseFallbackEnabled': True,
        'autoSolveVerifiedOnlyDefault': True,
    },
    'notice': {
        'enabled': False,
        'level': 'info',
        'text': '',
    },
}

_MAX_SELECTOR_COUNT = 50
_MAX_SELECTOR_LEN = 240
_MAX_PHRASE_COUNT = 200
_MAX_PHRASE_LEN = 200
_MAX_REGEX_COUNT = 60
_MAX_REGEX_LEN = 200

_FORBIDDEN_SELECTOR_RE = re.compile(r'(?:<script|javascript:|[{};`\n\r\x00])', re.IGNORECASE)
_NESTED_QUANTIFIER_RE = re.compile(r'\([^()]*[+*][^()]*\)[+*{]')
_DOUBLE_QUANTIFIER_RE = re.compile(r'(?<!\\)[+*]\s*[+*]')
_BACKREFERENCE_RE = re.compile(r'(?<!\\)\\[1-9]')


def _validate_selector_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        raise ValueError('must be a list of CSS selector strings')
    if len(value) > _MAX_SELECTOR_COUNT:
        raise ValueError(f'too many selectors (max {_MAX_SELECTOR_COUNT})')
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            raise ValueError('selector must be a string')
        selector = item.strip()
        if not selector:
            continue
        if len(selector) > _MAX_SELECTOR_LEN:
            raise ValueError(f'selector exceeds max length {_MAX_SELECTOR_LEN}')
        if _FORBIDDEN_SELECTOR_RE.search(selector):
            raise ValueError(f'unsafe characters in selector: {selector[:60]}')
        if selector not in seen:
            seen.add(selector)
            cleaned.append(selector)
    return cleaned


def validate_safe_regex_pattern(pattern: str) -> str:
    if not isinstance(pattern, str):
        raise ValueError('regex pattern must be a string')
    text = pattern.strip()
    if not text:
        raise ValueError('regex pattern cannot be empty')
    if len(text) > _MAX_REGEX_LEN:
        raise ValueError(f'regex pattern exceeds max length {_MAX_REGEX_LEN}')
    if '\x00' in text or '\n' in text or '\r' in text:
        raise ValueError('regex pattern cannot contain control or newline characters')
    if _NESTED_QUANTIFIER_RE.search(text) or _DOUBLE_QUANTIFIER_RE.search(text):
        raise ValueError(f'potentially unsafe nested quantifier in regex: {text[:80]}')
    if _BACKREFERENCE_RE.search(text):
        raise ValueError(f'backreferences are not allowed in regex: {text[:80]}')
    if '(?<=' in text or '(?<!' in text:
        raise ValueError(f'lookbehind assertions are not allowed in regex: {text[:80]}')
    try:
        re.compile(text)
    except re.error as exc:
        raise ValueError(f'invalid regex "{text[:80]}": {exc}') from exc
    return text


def _validate_regex_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        raise ValueError('must be a list of regex strings')
    if len(value) > _MAX_REGEX_COUNT:
        raise ValueError(f'too many regex patterns (max {_MAX_REGEX_COUNT})')
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in value:
        compiled = validate_safe_regex_pattern(item)
        if compiled not in seen:
            seen.add(compiled)
            cleaned.append(compiled)
    return cleaned


class OpenEduRuntimeRulesSelectors(BaseModel):
    model_config = ConfigDict(extra='forbid')

    extraQuestionRoots: list[str] = Field(default_factory=list)
    extraPromptSelectors: list[str] = Field(default_factory=list)
    extraUnsupportedSelectors: list[str] = Field(default_factory=list)
    extraTableRootSelectors: list[str] = Field(default_factory=list)

    @field_validator(
        'extraQuestionRoots',
        'extraPromptSelectors',
        'extraUnsupportedSelectors',
        'extraTableRootSelectors',
    )
    @classmethod
    def check_selectors(cls, value: list[str]) -> list[str]:
        return _validate_selector_list(value)


class OpenEduRuntimeRulesLimits(BaseModel):
    model_config = ConfigDict(extra='forbid')

    maxAnswersPerQuestion: int = Field(default=80, ge=10, le=500)
    maxQuestionsPerBatch: int = Field(default=100, ge=1, le=200)
    unknownCaptureMaxBytes: int = Field(default=24000, ge=1024, le=65536)


class OpenEduRuntimeRulesFlags(BaseModel):
    model_config = ConfigDict(extra='forbid')

    unknownCaptureEnabled: bool = True
    applyTelemetryEnabled: bool = True
    courseFallbackEnabled: bool = True
    autoSolveVerifiedOnlyDefault: bool = True


class OpenEduRuntimeRulesNotice(BaseModel):
    model_config = ConfigDict(extra='forbid')

    enabled: bool = False
    level: Literal['info', 'warning', 'danger'] = 'info'
    text: str = Field(default='', max_length=500)

    @field_validator('text')
    @classmethod
    def clean_notice_text(cls, value: str) -> str:
        return str(value or '').strip()


class OpenEduRuntimeRules(BaseModel):
    model_config = ConfigDict(extra='forbid')

    schemaVersion: Literal[1] = 1
    selectors: OpenEduRuntimeRulesSelectors = Field(default_factory=OpenEduRuntimeRulesSelectors)
    uiNoisePhrases: list[str] = Field(default_factory=lambda: list(DEFAULT_UI_NOISE_PHRASES))
    genericInstructionPatterns: list[str] = Field(
        default_factory=lambda: list(DEFAULT_GENERIC_INSTRUCTION_PATTERNS)
    )
    placeholderOptionPatterns: list[str] = Field(
        default_factory=lambda: list(DEFAULT_PLACEHOLDER_OPTION_PATTERNS)
    )
    limits: OpenEduRuntimeRulesLimits = Field(default_factory=OpenEduRuntimeRulesLimits)
    flags: OpenEduRuntimeRulesFlags = Field(default_factory=OpenEduRuntimeRulesFlags)
    notice: OpenEduRuntimeRulesNotice = Field(default_factory=OpenEduRuntimeRulesNotice)

    @field_validator('uiNoisePhrases')
    @classmethod
    def check_ui_noise_phrases(cls, value: list[str]) -> list[str]:
        if len(value) > _MAX_PHRASE_COUNT:
            raise ValueError(f'too many uiNoisePhrases (max {_MAX_PHRASE_COUNT})')
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            if not isinstance(item, str):
                raise ValueError('uiNoisePhrases items must be strings')
            text = item.strip()
            if not text:
                continue
            if len(text) > _MAX_PHRASE_LEN:
                raise ValueError(f'uiNoisePhrase exceeds max length {_MAX_PHRASE_LEN}')
            if text not in seen:
                seen.add(text)
                cleaned.append(text)
        return cleaned

    @field_validator('genericInstructionPatterns', 'placeholderOptionPatterns')
    @classmethod
    def check_regex_patterns(cls, value: list[str]) -> list[str]:
        return _validate_regex_list(value)


def get_default_runtime_rules() -> dict[str, Any]:
    return copy.deepcopy(DEFAULT_OPENEDU_RUNTIME_RULES)


def validate_runtime_rules(raw: dict[str, Any]) -> dict[str, Any]:
    validated = OpenEduRuntimeRules.model_validate(raw)
    return validated.model_dump()


def compute_rules_etag(rules_version: int, rules: dict[str, Any]) -> str:
    canonical = json.dumps(rules, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    sha12 = hashlib.sha256(canonical.encode('utf-8')).hexdigest()[:12]
    return f'"rules-v{int(rules_version)}-{sha12}"'


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    raw = str(if_none_match or '').strip()
    if not raw:
        return False
    if raw == '*':
        return True
    target = etag.strip()
    target_weak = target[2:] if target.startswith('W/') else target
    for candidate in raw.split(','):
        token = candidate.strip()
        if not token:
            continue
        token_weak = token[2:] if token.startswith('W/') else token
        if token == target or token_weak == target_weak:
            return True
    return False
