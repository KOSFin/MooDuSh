from __future__ import annotations

import asyncio
import hashlib
import html
import json
import logging
import re
import uuid
import time
from collections import OrderedDict
from contextlib import contextmanager
from typing import Any

import asyncpg

from .config import settings
from . import devices, lms_runtime
from .admin_lms_users import add_lms_activity
from .lms_v3_db import LMS_SCHEMA, cleanup_lms_events, ensure_actor_indexes, upgrade_rules_profile
from .runtime_rules import (
    DEFAULT_GENERIC_INSTRUCTION_PATTERNS,
    DEFAULT_UI_NOISE_PHRASES,
    get_default_runtime_rules,
    validate_runtime_rules,
)
from .schemas import UNKNOWN_TASK_REASONS, UNKNOWN_TASK_STATUSES, V2_ANSWER_LIMIT, V2_PROMPT_LIMIT
from .telegram import _SECRET_RE, sanitize_log

logger = logging.getLogger(__name__)

_UNKNOWN_DOM_MAX_BYTES = 24000
_UNKNOWN_PROMPT_MAX_CHARS = 400
_UNKNOWN_URL_MAX_CHARS = 1000
_UNKNOWN_SUMMARY_MAX_BYTES = 8192
_JWT_RE = re.compile(r'\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b')
_BEARER_RE = re.compile(r'\bBearer\s+[A-Za-z0-9._~+/=-]{6,}', re.IGNORECASE)
_URL_SECRET_PARAM_RE = re.compile(
    r'([?&](?:token|access_token|api_token|auth|key|session|sessionid|csrf|csrftoken|email|user_id|participant)=)[^&#\s"\'<>]+',
    re.IGNORECASE,
)
_EMAIL_RE = re.compile(r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b')
_LONG_DIGIT_ID_RE = re.compile(r'(?<!\d)\d{7,}(?!\d)')

_NORM_PUNCT_RE = re.compile(r'[^\w\s]', re.UNICODE)
_NORM_WS_RE = re.compile(r'\s+')
_ZERO_WIDTH_RE = re.compile(r'[\u200b-\u200f\ufeff]')
_QUESTION_UI_RE = re.compile(r'(\|\*\~?\??|(?<!\?)\?+\s*(?=MooDuSh|Вставить)|похож\.)', re.IGNORECASE)
_MATCHING_TABLE_VERSION_RE = re.compile(r'\bMatchingTable\s+v\.?\d+(?:\.\d+)*\b', re.IGNORECASE)
_TABLE_ANSWER_BANK_RE = re.compile(r'\bВарианты\s+ответ(?:а|ов)\s*:', re.IGNORECASE)
_TABLE_QUESTION_TYPES = frozenset({'drag_table', 'matching_table', 'drag_order'})
_TABLE_FALLBACK_TYPES = frozenset({'drag_table', 'matching_table'})
_STRUCTURED_CHOICE_TYPES = frozenset({'single_choice', 'multiple_choice', 'select'})
_WHOLE_GROUP_GRADED_TYPES = frozenset({'multiple_choice', 'drag_table', 'matching_table', 'drag_order'})
_TABLE_LABEL_STOPWORDS = frozenset({
    'ячейка', 'ответ', 'ответы', 'вариант', 'варианты', 'значение',
    'пример', 'таблица', 'строка', 'колонка', 'элемент', 'элементы',
    'пункт', 'вопрос', 'задание',
})
_GENERIC_TABLE_PROMPT_RE = re.compile(
    r'^(?:'
    r'(?:вопрос|задание|question|task)\s*#?\d+'
    r'|(?:сопоставьте|соотнесите)(?:\s+(?:элементы|понятия|термины|утверждения|варианты|пары))?'
    r'|установите\s+соответствие'
    r'|расположите\s+в\s+правильном\s+порядке'
    r')$',
    re.IGNORECASE,
)
_CSS_DECLARATION_RE = re.compile(
    r'\b(?:align-items|animation|background(?:-color)?|border(?:-(?:color|radius|top-color))?|box-sizing|color|display|font(?:-size|-weight)?|height|justify-content|line-height|margin(?:-(?:bottom|left|right|top))?|max-width|min-height|opacity|overflow|padding(?:-(?:bottom|left|right|top))?|pointer-events|position|text-align|transform|transition|width|z-index)\s*:',
    re.IGNORECASE,
)
_CSS_SELECTOR_RE = re.compile(r'(^|\s)[.#][a-z_-][\w-]*(?:[.#][a-z_-][\w-]*)?(?=\s|[,{:.#])', re.IGNORECASE)
_OPENEDU_CSS_MARKER_RE = re.compile(r'\b(?:answerPlaceStudent|allAnswers|loadingspinner|ui-sortable|btn-brand|submit-attempt-container|problem-action-buttons-wrapper)\b', re.IGNORECASE)
OPENEDU_V2_UNMAPPED_COURSE_ID = '__unmapped__'
_TEX_COMMANDS = {
    'Alpha': 'Α',
    'Beta': 'Β',
    'Gamma': 'Γ',
    'Delta': 'Δ',
    'Epsilon': 'Ε',
    'Zeta': 'Ζ',
    'Eta': 'Η',
    'Theta': 'Θ',
    'Iota': 'Ι',
    'Kappa': 'Κ',
    'Lambda': 'Λ',
    'Mu': 'Μ',
    'Nu': 'Ν',
    'Xi': 'Ξ',
    'Omicron': 'Ο',
    'Pi': 'Π',
    'Rho': 'Ρ',
    'Sigma': 'Σ',
    'Tau': 'Τ',
    'Upsilon': 'Υ',
    'Phi': 'Φ',
    'Chi': 'Χ',
    'Psi': 'Ψ',
    'Omega': 'Ω',
    'alpha': 'α',
    'beta': 'β',
    'gamma': 'γ',
    'delta': 'δ',
    'epsilon': 'ε',
    'varepsilon': 'ε',
    'zeta': 'ζ',
    'eta': 'η',
    'theta': 'θ',
    'vartheta': 'θ',
    'iota': 'ι',
    'kappa': 'κ',
    'lambda': 'λ',
    'mu': 'μ',
    'nu': 'ν',
    'xi': 'ξ',
    'omicron': 'ο',
    'pi': 'π',
    'rho': 'ρ',
    'sigma': 'σ',
    'tau': 'τ',
    'upsilon': 'υ',
    'phi': 'φ',
    'varphi': 'φ',
    'chi': 'χ',
    'psi': 'ψ',
    'omega': 'ω',
    'times': '×',
    'cdot': '·',
    'le': '≤',
    'leq': '≤',
    'ge': '≥',
    'geq': '≥',
    'neq': '≠',
    'ne': '≠',
    'pm': '±',
    'infty': '∞',
}
_QUESTION_UI_PHRASES = list(DEFAULT_UI_NOISE_PHRASES)


def truncate_utf8_bytes(text: str, max_bytes: int) -> str:
    raw = str(text or '')
    encoded = raw.encode('utf-8')
    if len(encoded) <= max_bytes:
        return raw
    return encoded[:max_bytes].decode('utf-8', errors='ignore')


def redact_unknown_task_text(
    value: Any,
    *,
    max_chars: int | None = None,
    max_bytes: int | None = None,
) -> str:
    text = str(value or '')
    if not text:
        return ''
    text = _SECRET_RE.sub(r'\1=<redacted>', text)
    text = _JWT_RE.sub('<redacted_jwt>', text)
    text = _BEARER_RE.sub('Bearer <redacted>', text)
    text = _URL_SECRET_PARAM_RE.sub(r'\1<redacted>', text)
    text = _EMAIL_RE.sub('<email>', text)
    text = _LONG_DIGIT_ID_RE.sub('<id>', text)
    if max_chars is not None and len(text) > max_chars:
        text = text[:max_chars]
    if max_bytes is not None:
        text = truncate_utf8_bytes(text, max_bytes)
    return text


def sanitize_unknown_task_summary(value: Any, *, depth: int = 0) -> Any:
    if depth >= 4:
        return {}
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for idx, (k, v) in enumerate(value.items()):
            if idx >= 60:
                break
            key = str(k or '').strip()[:64]
            if not key:
                continue
            result[key] = sanitize_unknown_task_summary(v, depth=depth + 1)
        return result
    if isinstance(value, list):
        return [sanitize_unknown_task_summary(item, depth=depth + 1) for item in value[:60]]
    if isinstance(value, (bool, int, float)) or value is None:
        return value
    return redact_unknown_task_text(value, max_chars=200)


def prepare_unknown_task_record(
    item: dict[str, Any],
    *,
    user_id: int | None = None,
    client: dict[str, Any] | None = None,
) -> dict[str, Any]:
    client_meta = client if isinstance(client, dict) else {}
    platform = str(item.get('platform') or client_meta.get('platform') or 'openedu').strip().lower()
    if platform not in {'openedu', 'moodle', 'unknown'}:
        platform = 'openedu'
    course_id = str(item.get('courseId') or '').strip()[:256]
    vertical_id = str(item.get('verticalId') or '').strip()[:256]
    test_key = str(item.get('testKey') or '').strip()[:256]
    block_type = str(item.get('blockType') or '').strip()[:128]
    reason = str(item.get('reason') or 'unknown').strip().lower()
    if reason not in UNKNOWN_TASK_REASONS:
        reason = 'unknown'
    parser_version = str(item.get('parserVersion') or client_meta.get('parserVersion') or '').strip()[:64]
    extension_version = str(item.get('extensionVersion') or client_meta.get('extensionVersion') or '').strip()[:32]
    sample_url = redact_unknown_task_text(item.get('sampleUrl') or '', max_chars=_UNKNOWN_URL_MAX_CHARS).strip()
    prompt_preview = redact_unknown_task_text(
        collapse_whitespace(item.get('promptPreview') or ''),
        max_chars=_UNKNOWN_PROMPT_MAX_CHARS,
    ).strip()
    sanitized_dom = redact_unknown_task_text(
        item.get('sanitizedDom') or '',
        max_bytes=_UNKNOWN_DOM_MAX_BYTES,
    )
    raw_summary = item.get('structureSummary')
    summary_obj = sanitize_unknown_task_summary(raw_summary) if isinstance(raw_summary, dict) else {}
    summary_json = json.dumps(summary_obj, ensure_ascii=False, sort_keys=True, default=str)
    if len(summary_json.encode('utf-8')) > _UNKNOWN_SUMMARY_MAX_BYTES:
        summary_obj = {'truncated': True, 'keys': list(summary_obj.keys())[:25]}
        summary_json = json.dumps(summary_obj, ensure_ascii=False, sort_keys=True, default=str)

    structure_hash = str(item.get('structureHash') or '').strip()[:128]
    if not structure_hash:
        basis = '|'.join([
            platform,
            course_id,
            block_type,
            reason,
            sanitized_dom or summary_json or prompt_preview or sample_url,
        ])
        structure_hash = hashlib.sha256(basis.encode('utf-8')).hexdigest()[:32]

    return {
        'structure_hash': structure_hash,
        'platform': platform,
        'course_id': course_id,
        'vertical_id': vertical_id,
        'test_key': test_key,
        'block_type': block_type,
        'reason': reason,
        'parser_version': parser_version,
        'extension_version': extension_version,
        'sample_url': sample_url,
        'prompt_preview': prompt_preview,
        'sanitized_dom': sanitized_dom,
        'structure_summary': summary_obj,
        'structure_summary_json': summary_json,
        'last_user_id': int(user_id) if user_id is not None else None,
    }


_admin_query_slots = asyncio.Semaphore(2)


def limited_admin_query(func):
    from functools import wraps

    @wraps(func)
    async def wrapped(*args, **kwargs):
        from fastapi import HTTPException
        try:
            await asyncio.wait_for(_admin_query_slots.acquire(), timeout=1.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=503, detail='Admin queries busy; retry shortly')
        try:
            return await func(*args, **kwargs)
        finally:
            _admin_query_slots.release()
    return wrapped


def is_generic_fallback_prompt(value: str) -> bool:
    text = value.strip().rstrip('.!?:;…').strip().lower()
    return text in {
        'учебное задание', 'дополнительная информация', 'тест', 'контрольный тест',
        'контрольное задание', 'итоговый тест', 'итоговое задание', 'оцениваемое задание',
        'практическое задание', 'вопрос без текста', 'информация', 'задание', 'вопрос',
    } or any(re.search(pattern, text, re.I) for pattern in DEFAULT_GENERIC_INSTRUCTION_PATTERNS)


def fallback_types_compatible(incoming: str, stored: str, fingerprint_hit: bool) -> bool:
    if incoming == 'unknown':
        return fingerprint_hit
    tables = {'drag_table', 'matching_table', 'drag_order'}
    return incoming == stored or (incoming in tables and stored in tables)


def fallback_answers_compatible(item: dict[str, Any], entry: dict[str, Any]) -> bool:
    kind = item['questionType']
    if kind in {'text_input', 'drag_table', 'matching_table', 'drag_order'}:
        return True
    if 'normalizedOptions' not in item:
        item['normalizedOptions'] = {value for a in item['answersRaw'] if (value := normalize_answer_text(a))}
    options = item['normalizedOptions']
    if not options:
        return True
    verified = entry['verifiedAnswers']
    answers = verified or entry['fallbackAnswers'][:1]
    if not answers:
        return False
    if kind == 'select':
        def option(value):
            return normalize_answer_text(value.split(':', 1)[-1])
        if 'selectOptions' not in item:
            item['selectOptions'] = options | {opt for a in item['answersRaw'] if (opt := option(a))}
        options = item['selectOptions']
        hits = sum(normalize_answer_text(a['answerText']) in options or option(a['answerText']) in options for a in answers)
        return hits >= max(1, (len(answers) + 1) // 2)
    if kind == 'single_choice':
        return normalize_answer_text(answers[0]['answerText']) in options
    hits = sum(normalize_answer_text(a['answerText']) in options for a in answers)
    if len(answers) <= 2:
        return hits == len(answers)
    return hits >= 2 and hits / len(answers) >= .8


def collapse_whitespace(value: Any) -> str:
    return _NORM_WS_RE.sub(' ', html.unescape(str(value or ''))).strip()


def _unwrap_math(text: str, opening: str, closing: str) -> str:
    # A lazy wildcard retries every unmatched opener against the entire suffix.
    parts = []
    pos = 0
    while (start := text.find(opening, pos)) >= 0:
        end = text.find(closing, start + len(opening))
        if end < 0:
            break
        parts.extend((text[pos:start], text[start + len(opening):end]))
        pos = end + len(closing)
    parts.append(text[pos:])
    return ''.join(parts)


def normalize_tex_math_text(value: Any) -> str:
    text = html.unescape(str(value or ''))
    stripped = text.strip()
    if (stripped.startswith('{') and stripped.endswith('}')) or (stripped.startswith('[') and stripped.endswith(']')):
        try:
            json.loads(stripped)
        except (ValueError, TypeError):
            pass
        else:
            return stripped
    has_tex = any(marker in text for marker in ('\\', '$', '^', '_'))
    for _ in range(3):
        next_text = _unwrap_math(text, r'\(', r'\)')
        next_text = _unwrap_math(next_text, r'\[', r'\]')
        next_text = _unwrap_math(next_text, '$$', '$$')
        next_text = re.sub(r'(^|[^\w$])\$([^$\n]+)\$', r'\1\2', next_text)
        if next_text == text:
            break
        text = next_text

    for _ in range(4):
        next_text = re.sub(r'\\(?:text|mathrm|mathbf|mathit|mathsf|textrm)\s*\{([^{}]*)\}', r'\1', text)
        if has_tex:
            next_text = re.sub(r'\{([^{}]*)\}', r'\1', next_text)
        if next_text == text:
            break
        text = next_text

    text = re.sub(r'\\[,;:! ]', ' ', text)
    text = re.sub(
        r'\\([A-Za-z]+)\b',
        lambda match: _TEX_COMMANDS.get(match.group(1), match.group(1)),
        text,
    )
    text = re.sub(r'\\([{}()[\],.;:+\-*/=])', r'\1', text)
    text = re.sub(r'(?<!\s)\s+([)\],.;:])', r'\1', text)
    text = re.sub(r'([([])\s+', r'\1', text)
    return collapse_whitespace(text)


def _strip_question_ui_phrases(value: str) -> str:
    text = _ZERO_WIDTH_RE.sub(' ', str(value or ''))
    text = _QUESTION_UI_RE.sub(' ', text)
    text = _MATCHING_TABLE_VERSION_RE.sub(' ', text)
    for phrase in _QUESTION_UI_PHRASES:
        text = re.sub(re.escape(phrase), ' ', text, flags=re.IGNORECASE)
    return text


def _has_question_ui_artifact(value: str) -> bool:
    text = str(value or '')
    if _QUESTION_UI_RE.search(text) or _MATCHING_TABLE_VERSION_RE.search(text):
        return True
    lowered = text.lower()
    return any(phrase.lower() in lowered for phrase in _QUESTION_UI_PHRASES)


_MAX_PROMPT_STRIP_ANSWERS = 40
_MATRIX_QUESTION_TYPE_TOKENS = (
    'match',
    'drag',
    'select',
    'dropdown',
    'table',
    'matrix',
    'grid',
    'order',
    'sort',
)


def _is_numeric_only_answer(text: str) -> bool:
    stripped = re.sub(r'[\s.,+-]+', '', str(text or ''))
    return bool(stripped) and stripped.isdigit()


def _strip_answer_text_artifacts(
    text: str,
    answer_texts: list[str] | None,
    *,
    allow_pair_strings: bool = False,
) -> str:
    result = str(text or '')
    raw_list = answer_texts or []
    if len(raw_list) > _MAX_PROMPT_STRIP_ANSWERS:
        return result

    seen: set[str] = set()
    answers: list[str] = []
    min_len = 4 if allow_pair_strings else 8
    for answer_text in raw_list:
        answer = collapse_whitespace(answer_text)
        answer_norm = answer.lower()
        if not answer or len(answer_norm) < min_len or answer_norm in seen:
            continue
        if not allow_pair_strings and _is_numeric_only_answer(answer):
            continue
        if not allow_pair_strings and (': ' in answer or ' -> ' in answer or ' → ' in answer):
            continue
        seen.add(answer_norm)
        answers.append(answer)
        if len(answers) >= _MAX_PROMPT_STRIP_ANSWERS:
            break

    for answer in sorted(answers, key=len, reverse=True):
        result = re.sub(
            re.escape(answer) + r'(?=\s|$|\D)',
            ' ',
            result,
            flags=re.IGNORECASE,
        )
    return result


def sanitize_question_prompt(prompt: str, answer_texts: list[str] | None = None) -> str:
    raw = normalize_tex_math_text(prompt)
    if not raw:
        return ''

    had_ui_artifact = _has_question_ui_artifact(raw)
    text = _strip_question_ui_phrases(raw)

    answers = answer_texts or []
    answer_hits = 0
    if len(answers) <= _MAX_PROMPT_STRIP_ANSWERS:
        for answer_text in answers:
            answer = collapse_whitespace(answer_text)
            if len(answer) >= 8 and not _is_numeric_only_answer(answer) and answer in text:
                answer_hits += 1
                if answer_hits >= 2:
                    break

    should_strip_answers = had_ui_artifact or answer_hits >= 2
    if should_strip_answers and len(answers) <= _MAX_PROMPT_STRIP_ANSWERS:
        text = _strip_answer_text_artifacts(text, answers, allow_pair_strings=had_ui_artifact)

    text = re.sub(
        r'\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\s*:\s*',
        ' ',
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r'\b(верно|неверно|правильно|неправильно|correct|incorrect|true|false)\b\s*$',
        ' ',
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r'(?<!\s)\s+([?.!,;:])', r'\1', text)

    cleaned = collapse_whitespace(text)
    if not cleaned and _MATCHING_TABLE_VERSION_RE.search(raw):
        return ''
    return cleaned or raw


def sanitize_table_prompt(prompt: str, answer_texts: list[str] | None = None) -> str:
    raw = normalize_tex_math_text(prompt)
    if not raw:
        return ''
    stripped = _MATCHING_TABLE_VERSION_RE.sub(' ', raw)
    stripped = _TABLE_ANSWER_BANK_RE.sub(' ', stripped)
    stripped = collapse_whitespace(stripped)
    if not stripped:
        return ''
    return sanitize_question_prompt(stripped, answer_texts)


def extract_table_cell_labels(answer_texts: list[str]) -> list[str]:
    by_norm: dict[str, str] = {}
    for raw_text in answer_texts or []:
        cleaned = sanitize_answer_text(str(raw_text or ''))
        if ':' not in cleaned:
            continue
        prefix = collapse_whitespace(cleaned.split(':', 1)[0])
        if len(prefix) < 2:
            continue
        norm = normalize_answer_text(prefix)
        if not norm or norm.isdigit() or norm in _TABLE_LABEL_STOPWORDS:
            continue
        if norm not in by_norm:
            by_norm[norm] = prefix
    return [by_norm[k] for k in sorted(by_norm.keys())]


def extract_table_label_units(answer_texts: list[str]) -> set[str]:
    units: set[str] = set()
    for raw_text in answer_texts or []:
        cleaned = sanitize_answer_text(str(raw_text or ''))
        if ':' not in cleaned:
            continue
        prefix = collapse_whitespace(cleaned.split(':', 1)[0])
        if not prefix:
            continue
        parts = [collapse_whitespace(part) for part in re.split(r'\s*[/|]\s*', prefix) if collapse_whitespace(part)]
        added = False
        for part in parts:
            norm = normalize_prompt(part)
            if len(norm) >= 3 and not norm.isdigit() and norm not in _TABLE_LABEL_STOPWORDS:
                units.add(norm)
                added = True
        if not added:
            norm_full = normalize_prompt(prefix)
            if len(norm_full) >= 3 and not norm_full.isdigit() and norm_full not in _TABLE_LABEL_STOPWORDS:
                units.add(norm_full)
    return units


def extract_table_answer_mappings(answer_texts: list[str]) -> dict[str, set[str]]:
    mappings: dict[str, set[str]] = {}
    for raw_text in answer_texts or []:
        cleaned = sanitize_answer_text(str(raw_text or ''))
        if ':' not in cleaned:
            continue
        left, right = cleaned.split(':', 1)
        left_norm = normalize_prompt(left)
        right_norm = normalize_answer_text(right)
        if not left_norm or not right_norm:
            continue
        mappings.setdefault(left_norm, set()).add(right_norm)
    return mappings


def is_generic_or_empty_table_prompt(prompt: str) -> bool:
    norm = normalize_prompt(sanitize_table_prompt(prompt, []))
    if not norm:
        return True
    return bool(_GENERIC_TABLE_PROMPT_RE.match(norm))


def infer_v2_question_type(raw_question_type: str, raw_answer_entries: list[dict[str, Any]]) -> str:
    qtype = str(raw_question_type or 'unknown').strip().lower()
    if qtype not in {'', 'unknown', 'unsupported'}:
        return qtype
    entries = [e for e in (raw_answer_entries or []) if isinstance(e, dict)]
    if not entries:
        return qtype or 'unknown'
    input_types = {str(e.get('input_type') or e.get('inputType') or '').strip().lower() for e in entries}
    input_types.discard('')
    if input_types & {'drag-table', 'matching-table'}:
        return 'drag_table'
    if 'drag-order' in input_types:
        return 'drag_order'
    if 'checkbox' in input_types:
        return 'multiple_choice'
    if 'radio' in input_types:
        return 'single_choice'
    if 'select' in input_types:
        return 'select'
    if 'text' in input_types and any(collapse_whitespace(e.get('answer_text') or e.get('answerText') or '') for e in entries):
        return 'text_input'
    if input_types == {'label'}:
        return 'unknown'
    pair_entries = [
        e for e in entries
        if ':' in str(e.get('answer_text') or e.get('answerText') or '')
        and all(
            collapse_whitespace(part)
            for part in str(e.get('answer_text') or e.get('answerText') or '').split(':', 1)
        )
    ]
    if len(pair_entries) >= 2 and len(pair_entries) == len(entries) and any(
        bool(e.get('selected')) or bool(e.get('correct')) for e in pair_entries
    ):
        return 'drag_table'
    return qtype or 'unknown'


def synthesize_v2_prompt(
    question_key: str,
    question_type: str,
    raw_answer_entries: list[dict[str, Any]],
    *,
    is_correct: bool = False,
    verified: bool = False,
    completed: bool = False,
) -> tuple[str, str, bool]:
    qkey = str(question_key or '').strip()
    qtype = str(question_type or 'unknown').strip().lower()
    entries = [e for e in (raw_answer_entries or []) if isinstance(e, dict)]
    non_empty_texts = [
        sanitize_answer_text(str(e.get('answer_text') or e.get('answerText') or ''))
        for e in entries
    ]
    non_empty_texts = [t for t in non_empty_texts if t and not looks_like_css_noise_text(t)]
    if not qkey or len(qkey) < 3 or not non_empty_texts:
        return '', '', False

    has_positive_signal = bool(is_correct or verified or completed)
    has_selected = any(bool(e.get('selected')) or bool(e.get('correct')) for e in entries)
    unique_answers = sorted(
        {t for t in non_empty_texts},
        key=lambda t: (normalize_answer_text(t), t),
    )

    if qtype in _TABLE_QUESTION_TYPES:
        cell_labels = extract_table_cell_labels(non_empty_texts)
        if cell_labels:
            prompt = ('Таблица соответствия: ' + ' | '.join(cell_labels))[:240].rstrip(' |')
            prompt_norm = normalize_prompt(prompt) if len(cell_labels) >= 2 else ''
            return prompt, prompt_norm, True
        if has_positive_signal or has_selected or len(unique_answers) >= 2:
            prefix = 'Порядок элементов: ' if qtype == 'drag_order' else 'Таблица соответствия: '
            prompt = (prefix + ' | '.join(unique_answers))[:240].rstrip(' |')
            prompt_norm = normalize_prompt(prompt) if len(unique_answers) >= 2 else ''
            return prompt, prompt_norm, True
        return '', '', False

    if qtype in _STRUCTURED_CHOICE_TYPES:
        if len(qkey) >= 6 and (has_positive_signal or has_selected or len(unique_answers) >= 2):
            return f'Вопрос без текста ({qkey[:16]})', '', True
        return '', '', False

    if qtype == 'text_input':
        if len(qkey) >= 6 and has_positive_signal:
            return f'Текстовый ввод ({qkey[:16]})', '', True
        return '', '', False

    return '', '', False


def sanitize_answer_text(answer_text: str) -> str:
    text = normalize_tex_math_text(_strip_question_ui_phrases(answer_text))
    return re.sub(r'(?<!\s)\s+([?.!,;:])', r'\1', text)


def looks_like_css_noise_text(value: str) -> bool:
    text = collapse_whitespace(value)
    if not text:
        return False

    declarations = _CSS_DECLARATION_RE.findall(text)
    if not declarations:
        return False

    has_css_syntax = bool(re.search(r'[{};]', text) or re.search(r'!important\b', text, re.IGNORECASE))
    if _OPENEDU_CSS_MARKER_RE.search(text) and (has_css_syntax or len(declarations) >= 1):
        return True
    if _CSS_SELECTOR_RE.search(text) and (has_css_syntax or len(declarations) >= 2):
        return True
    return len(declarations) >= 3 and has_css_syntax


def normalize_prompt(prompt: str) -> str:
    text = _NORM_PUNCT_RE.sub('', sanitize_question_prompt(prompt))
    return _NORM_WS_RE.sub(' ', text).strip().lower()


def normalize_answer_text(answer_text: str) -> str:
    text = _NORM_PUNCT_RE.sub('', sanitize_answer_text(answer_text))
    return _NORM_WS_RE.sub(' ', text).strip().lower()


def compute_question_fingerprint(prompt: str, answer_texts: list[str]) -> str:
    prompt_norm = normalize_prompt(sanitize_question_prompt(prompt, answer_texts))
    normalized_answers: list[str] = []
    seen: set[str] = set()

    for answer_text in answer_texts:
        answer_norm = normalize_answer_text(answer_text)
        if not answer_norm or answer_norm in seen:
            continue
        seen.add(answer_norm)
        normalized_answers.append(answer_norm)

    normalized_answers.sort()
    if not prompt_norm and not normalized_answers:
        return ''

    blob = json.dumps(
        {'prompt': prompt_norm, 'answers': normalized_answers},
        ensure_ascii=False,
        sort_keys=True,
        separators=(',', ':'),
    )
    return hashlib.sha256(blob.encode('utf-8')).hexdigest()[:32]


def is_exact_question_content_match(
    stored_prompt_norm: str,
    stored_question_fingerprint: str,
    prompt: str,
    answer_texts: list[str],
) -> bool:
    prompt_norm = normalize_prompt(prompt)
    if not prompt_norm:
        return True

    normalized_answers = [
        normalize_answer_text(answer_text)
        for answer_text in (answer_texts or [])
    ]
    normalized_answers = [answer for answer in normalized_answers if answer]

    stored_prompt_norm = str(stored_prompt_norm or '').strip()
    stored_question_fingerprint = str(stored_question_fingerprint or '').strip()

    if normalized_answers and stored_question_fingerprint:
        return stored_question_fingerprint == compute_question_fingerprint(prompt, answer_texts)

    if stored_prompt_norm:
        return stored_prompt_norm == prompt_norm

    return True


def merge_key_order(primary: list[str], extra: list[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for key in [*primary, *extra]:
        value = str(key or '').strip()
        if not value or value in seen:
            continue
        seen.add(value)
        ordered.append(value)
    return ordered


class Database:
    def __init__(self) -> None:
        self.pool: asyncpg.Pool | None = None
        self._active_until: OrderedDict[int, float] = OrderedDict()
        self._active_pending: set[int] = set()
        self._client_meta: OrderedDict[int, tuple[float, tuple[str, ...]]] = OrderedDict()
        self.skipped_activity_touches = 0
        self._last_touch_warning = float("-inf")

    def _skip_touch(self, exc: Exception) -> None:
        self.skipped_activity_touches += 1
        now = time.monotonic()
        if now - self._last_touch_warning >= 60:
            self._last_touch_warning = now
            logger.warning("Skipped user metadata touch type=%s count=%d", type(exc).__name__, self.skipped_activity_touches)

    @contextmanager
    def _sql_timer(self, name: str, **counts):
        started = time.monotonic()
        try:
            yield
        finally:
            elapsed = (time.monotonic() - started) * 1000
            if elapsed >= 2000:
                logger.warning("Slow SQL query=%s elapsed_ms=%.1f counts=%s pool_size=%s pool_idle=%s",
                               name, elapsed, counts, getattr(self.pool, 'get_size', lambda: None)(), getattr(self.pool, 'get_idle_size', lambda: None)())

    @staticmethod
    def _command_count(status: str) -> int:
        try:
            return int(str(status or '').rsplit(' ', 1)[-1])
        except (TypeError, ValueError):
            return 0

    @staticmethod
    def _v2_admin_course_filter(course_id: str) -> str:
        return '' if course_id == OPENEDU_V2_UNMAPPED_COURSE_ID else str(course_id or '')

    @staticmethod
    def _client_meta_value(value: Any) -> str:
        text = str(value or '').strip()
        return '' if text.lower() in {'unknown', 'undefined', 'null'} else text

    @staticmethod
    def _remember(cache: OrderedDict, user_id: int, value: Any) -> None:
        cache[user_id] = value
        cache.move_to_end(user_id)
        if len(cache) > 4096:
            cache.popitem(last=False)

    def _pending_meta(self, user_id: int | None, client: dict[str, Any]) -> tuple[str, ...] | None:
        if user_id is None:
            return None
        values = tuple(self._client_meta_value(client.get(k)) for k in (
            'extensionVersion', 'buildId', 'parserVersion', 'platform', 'clientId',
        ))
        if not any(values):
            return None
        cached = self._client_meta.get(user_id)
        if cached and cached[0] > time.monotonic() and all(
            not new or new == old for new, old in zip(values, cached[1])
        ):
            return None
        return values

    async def _touch_user_client_meta(self, conn, user_id: int | None, client: dict[str, Any]) -> None:
        values = self._pending_meta(user_id, client)
        if not values:
            return
        previous = self._client_meta.pop(user_id, None)
        try:
            async with conn.transaction():
                status = await conn.execute(
                    """
                    UPDATE users
                    SET latest_extension_version = COALESCE(NULLIF($2, ''), latest_extension_version),
                        latest_build_id = COALESCE(NULLIF($3, ''), latest_build_id),
                        latest_parser_version = COALESCE(NULLIF($4, ''), latest_parser_version),
                        latest_client_platform = COALESCE(NULLIF($5, ''), latest_client_platform),
                        latest_client_id = COALESCE(NULLIF($6, ''), latest_client_id),
                        latest_client_seen_at = NOW()
                    WHERE id IN (SELECT id FROM users WHERE id = $1 AND ((NULLIF($2, '') IS NOT NULL AND latest_extension_version IS DISTINCT FROM $2) OR (NULLIF($3, '') IS NOT NULL AND latest_build_id IS DISTINCT FROM $3) OR (NULLIF($4, '') IS NOT NULL AND latest_parser_version IS DISTINCT FROM $4) OR (NULLIF($5, '') IS NOT NULL AND latest_client_platform IS DISTINCT FROM $5) OR (NULLIF($6, '') IS NOT NULL AND latest_client_id IS DISTINCT FROM $6)) FOR UPDATE SKIP LOCKED)
                    """,
                    user_id,
                    values[0], values[1], values[2], values[3], values[4],
                    timeout=1.0,
                )
            # UPDATE 0 can mean SKIP LOCKED. Never cache a skipped or uncommitted write.
            if status == 'UPDATE 1' and not conn.is_in_transaction():
                if previous:
                    values = tuple(new or old for new, old in zip(values, previous[1]))
                self._remember(self._client_meta, user_id, (time.monotonic() + 300, values))
        except (asyncpg.exceptions.LockNotAvailableError, asyncpg.exceptions.QueryCanceledError, TimeoutError) as exc:
            self._skip_touch(exc)

    async def connect(self) -> None:
        self.pool = await asyncpg.create_pool(
            host=settings.database_host,
            port=settings.database_port,
            user=settings.database_user,
            password=settings.database_password,
            database=settings.database_name,
            min_size=settings.database_min_connections,
            max_size=settings.database_max_connections,
            # PostgreSQL enforces 12s normally; allow explicit 60s maintenance overrides.
            command_timeout=65,
            server_settings={"lock_timeout": "3000ms", "statement_timeout": "12000ms",
                             "idle_in_transaction_session_timeout": "15000ms"},
        )
        await self._init_schema()

    async def disconnect(self) -> None:
        if self.pool:
            await self.pool.close()

    async def check_health(self, timeout: float = 2.0) -> bool:
        if self.pool is None:
            return False

        stage = 'acquire'
        started = time.monotonic()
        async def _probe() -> bool:
            nonlocal stage
            async with self.pool.acquire() as conn:
                stage = 'select1'
                return await conn.fetchval('SELECT 1') == 1
        try:
            return await asyncio.wait_for(_probe(), timeout=timeout)
        except Exception as exc:
            logger.warning('Database healthcheck failed type=%s error=%r stage=%s elapsed_ms=%.1f pool_size=%s pool_idle=%s pool_max=%s',
                           type(exc).__name__, exc, stage, (time.monotonic() - started) * 1000,
                           getattr(self.pool, 'get_size', lambda: None)(), getattr(self.pool, 'get_idle_size', lambda: None)(), getattr(self.pool, 'get_max_size', lambda: None)())
            return False

    async def _execute_schema_step(self, conn, sql: str, *args) -> None:
        # Schema SQL contains only ordinary SQL string literals. Split outside quotes:
        # each DDL commits immediately, releasing table locks before the next step.
        for statement in re.split(r";(?=(?:[^']*'[^']*')*[^']*$)", sql):
            statement = statement.strip()
            if not statement:
                continue
            column = re.match(r'ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)', statement, re.I)
            if column and await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2)",
                column.group(1), column.group(2),
            ):
                continue
            await conn.execute(statement, *args)

    async def _init_schema(self) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            await conn.execute("SET statement_timeout = '60000ms'")
            try:
                await self._execute_schema_step(conn,
                    """
                    CREATE TABLE IF NOT EXISTS users (
                        id BIGSERIAL PRIMARY KEY,
                        telegram_id BIGINT UNIQUE NOT NULL,
                        telegram_username TEXT NOT NULL DEFAULT '',
                        telegram_first_name TEXT NOT NULL DEFAULT '',
                        api_token TEXT UNIQUE NOT NULL,
                        is_active BOOLEAN NOT NULL DEFAULT TRUE,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_tests (
                        test_key TEXT PRIMARY KEY,
                        host TEXT NOT NULL,
                        path TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_questions (
                        test_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        prompt TEXT NOT NULL DEFAULT '',
                        completed_count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, question_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_answer_stats (
                        test_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        answer_key TEXT NOT NULL,
                        answer_text TEXT NOT NULL,
                        verified_count BIGINT NOT NULL DEFAULT 0,
                        incorrect_count BIGINT NOT NULL DEFAULT 0,
                        fallback_count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, question_key, answer_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_participant_question_state (
                        test_key TEXT NOT NULL,
                        participant_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        selected_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        verified_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        incorrect_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        is_correct BOOLEAN NOT NULL DEFAULT FALSE,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, participant_key, question_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_attempts (
                        id BIGSERIAL PRIMARY KEY,
                        test_key TEXT NOT NULL,
                        completed BOOLEAN NOT NULL DEFAULT FALSE,
                        source TEXT NOT NULL DEFAULT 'extension',
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS extension_logs (
                        id BIGSERIAL PRIMARY KEY,
                        kind TEXT NOT NULL,
                        payload JSONB NOT NULL,
                        system JSONB NOT NULL,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE INDEX IF NOT EXISTS idx_openedu_attempts_test_key ON openedu_attempts (test_key);
                    CREATE INDEX IF NOT EXISTS idx_openedu_questions_test_key ON openedu_questions (test_key);
                    CREATE INDEX IF NOT EXISTS idx_openedu_stats_test_key ON openedu_answer_stats (test_key);
                    CREATE INDEX IF NOT EXISTS idx_openedu_participant_state_test_key ON openedu_participant_question_state (test_key);
                    CREATE INDEX IF NOT EXISTS idx_extension_logs_kind ON extension_logs (kind);
                    """
                )

                # Schema evolution — add columns / indexes that may not exist yet.
                for stmt in [
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_extension_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_build_id TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_parser_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_client_platform TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_client_id TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS latest_client_seen_at TIMESTAMPTZ DEFAULT NULL",
                    "ALTER TABLE openedu_attempts ADD COLUMN IF NOT EXISTS fingerprint TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_attempts ADD COLUMN IF NOT EXISTS user_id BIGINT DEFAULT NULL",
                    "ALTER TABLE openedu_participant_question_state ADD COLUMN IF NOT EXISTS user_id BIGINT DEFAULT NULL",
                    "ALTER TABLE openedu_questions ADD COLUMN IF NOT EXISTS prompt_norm TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_questions ADD COLUMN IF NOT EXISTS question_fingerprint TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_answer_stats ADD COLUMN IF NOT EXISTS answer_norm TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_answer_stats ADD COLUMN IF NOT EXISTS incorrect_count BIGINT NOT NULL DEFAULT 0",
                    "ALTER TABLE openedu_participant_question_state ADD COLUMN IF NOT EXISTS incorrect_answer_keys TEXT[] NOT NULL DEFAULT '{}'",
                ]:
                    await self._execute_schema_step(conn, stmt)

                await self._execute_schema_step(conn,
                    """
                    CREATE UNIQUE INDEX IF NOT EXISTS idx_openedu_attempts_fingerprint
                        ON openedu_attempts (fingerprint) WHERE fingerprint != ''
                    """
                )
                await self._execute_schema_step(conn,
                    """
                    CREATE INDEX IF NOT EXISTS idx_openedu_questions_prompt_norm
                        ON openedu_questions (test_key, prompt_norm) WHERE prompt_norm != ''
                    """
                )
                await self._execute_schema_step(conn,
                    """
                    CREATE INDEX IF NOT EXISTS idx_openedu_questions_fingerprint
                        ON openedu_questions (test_key, question_fingerprint) WHERE question_fingerprint != ''
                    """
                )
                await self._execute_schema_step(conn,
                    """
                    CREATE INDEX IF NOT EXISTS idx_openedu_stats_answer_norm
                        ON openedu_answer_stats (test_key, question_key, answer_norm) WHERE answer_norm != ''
                    """
                )

                await self._execute_schema_step(conn,
                    """
                    CREATE TABLE IF NOT EXISTS openedu_v2_courses (
                        course_id TEXT PRIMARY KEY,
                        host TEXT NOT NULL DEFAULT '',
                        title TEXT NOT NULL DEFAULT '',
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_chapters (
                        course_id TEXT NOT NULL,
                        chapter_id TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        order_index INTEGER NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (course_id, chapter_id)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_sequentials (
                        course_id TEXT NOT NULL,
                        chapter_id TEXT NOT NULL DEFAULT '',
                        sequential_id TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        order_index INTEGER NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (course_id, sequential_id)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_verticals (
                        course_id TEXT NOT NULL,
                        chapter_id TEXT NOT NULL DEFAULT '',
                        sequential_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        order_index INTEGER NOT NULL DEFAULT 0,
                        graded BOOLEAN NOT NULL DEFAULT FALSE,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (course_id, vertical_id)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_tests (
                        test_key TEXT PRIMARY KEY,
                        host TEXT NOT NULL,
                        path TEXT NOT NULL,
                        title TEXT NOT NULL DEFAULT '',
                        course_id TEXT NOT NULL DEFAULT '',
                        chapter_id TEXT NOT NULL DEFAULT '',
                        sequential_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL DEFAULT '',
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_frames (
                        frame_key TEXT PRIMARY KEY,
                        test_key TEXT NOT NULL DEFAULT '',
                        course_id TEXT NOT NULL DEFAULT '',
                        chapter_id TEXT NOT NULL DEFAULT '',
                        sequential_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL DEFAULT '',
                        problem_id TEXT NOT NULL DEFAULT '',
                        frame_url TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        parser_source TEXT NOT NULL DEFAULT '',
                        question_count INTEGER NOT NULL DEFAULT 0,
                        parse_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_questions (
                        test_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        course_id TEXT NOT NULL DEFAULT '',
                        chapter_id TEXT NOT NULL DEFAULT '',
                        sequential_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL DEFAULT '',
                        problem_id TEXT NOT NULL DEFAULT '',
                        prompt TEXT NOT NULL DEFAULT '',
                        prompt_norm TEXT NOT NULL DEFAULT '',
                        question_type TEXT NOT NULL DEFAULT 'unknown',
                        question_fingerprint TEXT NOT NULL DEFAULT '',
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        parser_source TEXT NOT NULL DEFAULT '',
                        raw_type TEXT NOT NULL DEFAULT '',
                        parse_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
                        completed_count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, question_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_answers (
                        test_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        answer_key TEXT NOT NULL,
                        answer_text TEXT NOT NULL DEFAULT '',
                        answer_norm TEXT NOT NULL DEFAULT '',
                        answer_fingerprint TEXT NOT NULL DEFAULT '',
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        verified_count BIGINT NOT NULL DEFAULT 0,
                        incorrect_count BIGINT NOT NULL DEFAULT 0,
                        fallback_count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, question_key, answer_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_participant_question_state (
                        test_key TEXT NOT NULL,
                        participant_key TEXT NOT NULL,
                        question_key TEXT NOT NULL,
                        user_id BIGINT DEFAULT NULL,
                        selected_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        verified_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        incorrect_answer_keys TEXT[] NOT NULL DEFAULT '{}',
                        is_correct BOOLEAN NOT NULL DEFAULT FALSE,
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (test_key, participant_key, question_key)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_attempts (
                        id BIGSERIAL PRIMARY KEY,
                        test_key TEXT NOT NULL,
                        user_id BIGINT DEFAULT NULL,
                        completed BOOLEAN NOT NULL DEFAULT FALSE,
                        source TEXT NOT NULL DEFAULT 'extension',
                        fingerprint TEXT NOT NULL DEFAULT '',
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        platform TEXT NOT NULL DEFAULT 'openedu',
                        client_id TEXT NOT NULL DEFAULT '',
                        session_id TEXT NOT NULL DEFAULT '',
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_parse_reports (
                        id BIGSERIAL PRIMARY KEY,
                        test_key TEXT NOT NULL DEFAULT '',
                        question_key TEXT NOT NULL DEFAULT '',
                        course_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL DEFAULT '',
                        reason TEXT NOT NULL DEFAULT '',
                        prompt_preview TEXT NOT NULL DEFAULT '',
                        question_type TEXT NOT NULL DEFAULT 'unknown',
                        parser_version TEXT NOT NULL DEFAULT '',
                        parser_source TEXT NOT NULL DEFAULT '',
                        parse_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
                        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS client_logs (
                        id BIGSERIAL PRIMARY KEY,
                        user_id BIGINT DEFAULT NULL,
                        kind TEXT NOT NULL,
                        severity TEXT NOT NULL DEFAULT 'error',
                        platform TEXT NOT NULL DEFAULT '',
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        parser_version TEXT NOT NULL DEFAULT '',
                        scope TEXT NOT NULL DEFAULT '',
                        url TEXT NOT NULL DEFAULT '',
                        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
                        system JSONB NOT NULL DEFAULT '{}'::jsonb,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );

                    CREATE TABLE IF NOT EXISTS extension_event_counters (
                        event_date DATE NOT NULL DEFAULT CURRENT_DATE,
                        event_name TEXT NOT NULL,
                        extension_version TEXT NOT NULL DEFAULT '',
                        build_id TEXT NOT NULL DEFAULT '',
                        channel TEXT NOT NULL DEFAULT '',
                        platform TEXT NOT NULL DEFAULT '',
                        auth_mode TEXT NOT NULL DEFAULT '',
                        count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (event_date, event_name, extension_version, build_id, channel, platform, auth_mode)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_query_metrics_daily (
                        metric_date DATE NOT NULL DEFAULT CURRENT_DATE,
                        course_id TEXT NOT NULL DEFAULT '',
                        question_type TEXT NOT NULL DEFAULT 'unknown',
                        queries_total BIGINT NOT NULL DEFAULT 0,
                        verified_hits BIGINT NOT NULL DEFAULT 0,
                        fallback_hits BIGINT NOT NULL DEFAULT 0,
                        incorrect_only_hits BIGINT NOT NULL DEFAULT 0,
                        misses BIGINT NOT NULL DEFAULT 0,
                        max_answers_len INTEGER NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (metric_date, course_id, question_type)
                    );

                    CREATE TABLE IF NOT EXISTS user_daily_activity (
                        activity_date DATE NOT NULL DEFAULT CURRENT_DATE,
                        user_id BIGINT NOT NULL,
                        queries_count BIGINT NOT NULL DEFAULT 0,
                        attempts_count BIGINT NOT NULL DEFAULT 0,
                        verified_contributions BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (activity_date, user_id)
                    );

                    CREATE TABLE IF NOT EXISTS api_error_metrics_daily (
                        metric_date DATE NOT NULL DEFAULT CURRENT_DATE,
                        endpoint TEXT NOT NULL DEFAULT '',
                        status_code INTEGER NOT NULL,
                        error_type TEXT NOT NULL DEFAULT '',
                        count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (metric_date, endpoint, status_code, error_type)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_unknown_tasks (
                        structure_hash TEXT PRIMARY KEY,
                        platform TEXT NOT NULL DEFAULT 'openedu',
                        course_id TEXT NOT NULL DEFAULT '',
                        vertical_id TEXT NOT NULL DEFAULT '',
                        test_key TEXT NOT NULL DEFAULT '',
                        block_type TEXT NOT NULL DEFAULT '',
                        reason TEXT NOT NULL DEFAULT 'unknown',
                        parser_version TEXT NOT NULL DEFAULT '',
                        extension_version TEXT NOT NULL DEFAULT '',
                        sample_url TEXT NOT NULL DEFAULT '',
                        prompt_preview TEXT NOT NULL DEFAULT '',
                        sanitized_dom TEXT NOT NULL DEFAULT '',
                        structure_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
                        occurrence_count INTEGER NOT NULL DEFAULT 1,
                        status TEXT NOT NULL DEFAULT 'new',
                        last_user_id INTEGER,
                        first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );



                    CREATE TABLE IF NOT EXISTS openedu_runtime_rules (
                        id INTEGER PRIMARY KEY CHECK (id = 1),
                        rules_version INTEGER NOT NULL DEFAULT 1,
                        rules_json JSONB NOT NULL,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        updated_by TEXT NOT NULL DEFAULT 'system'
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_apply_diagnostics_daily (
                        metric_date DATE NOT NULL,
                        extension_version TEXT NOT NULL DEFAULT '' CHECK (length(extension_version) <= 32),
                        question_type TEXT NOT NULL DEFAULT 'unknown' CHECK (length(question_type) <= 96),
                        match_source TEXT NOT NULL DEFAULT 'unknown' CHECK (length(match_source) <= 64),
                        status TEXT NOT NULL DEFAULT 'failed' CHECK (length(status) <= 16),
                        failure_reason TEXT NOT NULL DEFAULT '' CHECK (length(failure_reason) <= 64),
                        events_count BIGINT NOT NULL DEFAULT 0,
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        PRIMARY KEY (metric_date, extension_version, question_type, match_source, status, failure_reason)
                    );

                    CREATE TABLE IF NOT EXISTS openedu_v2_apply_metrics_daily (
                        metric_date DATE NOT NULL DEFAULT CURRENT_DATE,
                        course_id TEXT NOT NULL DEFAULT '',
                        question_type TEXT NOT NULL DEFAULT 'unknown',
                        match_source TEXT NOT NULL DEFAULT 'exact',
                        apply_mode TEXT NOT NULL DEFAULT 'manual',
                        attempts_count INTEGER NOT NULL DEFAULT 0,
                        full_success_count INTEGER NOT NULL DEFAULT 0,
                        partial_count INTEGER NOT NULL DEFAULT 0,
                        failed_count INTEGER NOT NULL DEFAULT 0,
                        PRIMARY KEY (metric_date, course_id, question_type, match_source, apply_mode)
                    );

                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_tests_course ON openedu_v2_tests (course_id, chapter_id, sequential_id, vertical_id);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_course ON openedu_v2_questions (course_id, chapter_id, sequential_id, vertical_id);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_fingerprint ON openedu_v2_questions (test_key, question_fingerprint) WHERE question_fingerprint != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_course_fingerprint ON openedu_v2_questions (course_id, question_fingerprint) WHERE course_id != '' AND question_fingerprint != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_test_prompt_norm ON openedu_v2_questions (test_key, md5(prompt_norm)) WHERE prompt_norm != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_course_prompt_norm ON openedu_v2_questions (course_id, md5(prompt_norm)) WHERE course_id != '' AND prompt_norm != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_test_type ON openedu_v2_questions (test_key, question_type);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_questions_course_type ON openedu_v2_questions (course_id, question_type) WHERE course_id != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_answers_norm ON openedu_v2_answers (test_key, question_key, answer_norm) WHERE answer_norm != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_attempts_test ON openedu_v2_attempts (test_key, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_attempts_user_created ON openedu_v2_attempts (user_id, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_attempts_created_at ON openedu_v2_attempts (created_at DESC);
                    CREATE UNIQUE INDEX IF NOT EXISTS idx_openedu_v2_attempts_fingerprint ON openedu_v2_attempts (fingerprint) WHERE fingerprint != '';
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_participant_user_updated ON openedu_v2_participant_question_state (user_id, updated_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_participant_test_question_updated ON openedu_v2_participant_question_state (test_key, question_key, updated_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_courses_updated ON openedu_v2_courses (updated_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_parse_reports_course_created ON openedu_v2_parse_reports (course_id, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_parse_reports_created ON openedu_v2_parse_reports (created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_parse_reports_reason ON openedu_v2_parse_reports (reason);
                    CREATE INDEX IF NOT EXISTS idx_openedu_participant_state_user_id ON openedu_participant_question_state (user_id);
                    CREATE INDEX IF NOT EXISTS idx_users_last_active_at ON users (last_active_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_client_logs_user_created ON client_logs (user_id, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_client_logs_kind_created ON client_logs (kind, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_client_logs_created_at ON client_logs (created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_extension_event_counters_event_date ON extension_event_counters (event_name, event_date DESC);
                    CREATE INDEX IF NOT EXISTS idx_user_daily_activity_date ON user_daily_activity (activity_date DESC);
                    CREATE INDEX IF NOT EXISTS idx_api_error_metrics_date ON api_error_metrics_daily (metric_date DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_unknown_tasks_last_seen ON openedu_v2_unknown_tasks (last_seen_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_unknown_tasks_status ON openedu_v2_unknown_tasks (status);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_unknown_tasks_reason ON openedu_v2_unknown_tasks (reason);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_unknown_tasks_course_id ON openedu_v2_unknown_tasks (course_id);
                    CREATE INDEX IF NOT EXISTS idx_openedu_v2_apply_metrics_date ON openedu_v2_apply_metrics_daily (metric_date DESC);
                    """
                )

                await self._execute_schema_step(conn,
                    """
                    INSERT INTO openedu_runtime_rules (id, rules_version, rules_json, updated_by)
                    VALUES (1, 1, $1::jsonb, 'system')
                    ON CONFLICT (id) DO NOTHING
                    """,
                    self._safe_json(get_default_runtime_rules()),
                )

                await upgrade_rules_profile(conn)
                await self._execute_schema_step(conn, LMS_SCHEMA)
                await self._execute_schema_step(conn, devices.SCHEMA)
                from .announcements import ANNOUNCEMENTS_SCHEMA
                await self._execute_schema_step(conn, ANNOUNCEMENTS_SCHEMA)
                await self._execute_schema_step(conn, """
                    INSERT INTO lms_runtime_rules(id,rules_json) VALUES(1,$1::jsonb)
                    ON CONFLICT(id) DO NOTHING
                """, self._safe_json(lms_runtime.baseline()))

                for stmt in [
                    "ALTER TABLE openedu_v2_questions ADD COLUMN IF NOT EXISTS extension_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_questions ADD COLUMN IF NOT EXISTS build_id TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_questions ADD COLUMN IF NOT EXISTS parser_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_answers ADD COLUMN IF NOT EXISTS extension_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_answers ADD COLUMN IF NOT EXISTS build_id TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_answers ADD COLUMN IF NOT EXISTS parser_version TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE openedu_v2_parse_reports ADD COLUMN IF NOT EXISTS recovered_at TIMESTAMPTZ DEFAULT NULL",
                    "CREATE INDEX IF NOT EXISTS idx_openedu_v2_parse_reports_unrecovered ON openedu_v2_parse_reports (reason, question_type, id) WHERE recovered_at IS NULL",
                ]:
                    await self._execute_schema_step(conn, stmt)

                await ensure_actor_indexes(conn)
                await conn.execute('CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_openedu_v2_answers_contradictions ON openedu_v2_answers (test_key, question_key) WHERE verified_count > 0 AND incorrect_count > 0;')
                await conn.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_openedu_v2_questions_vertical_unmapped ON openedu_v2_questions (vertical_id) WHERE vertical_id != '' AND (course_id = '' OR chapter_id = '' OR sequential_id = '');")
            finally:
                await conn.execute("RESET statement_timeout")

    async def _backfill_prompt_norms(self) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            # Include whitespace-only values produced by the old SQL backfill.
            # Read and normalize before opening the short write transaction.
            rows = await conn.fetch(
                """
                SELECT test_key, question_key, prompt, prompt_norm
                FROM openedu_questions
                WHERE (prompt_norm = '' AND prompt != '')
                   OR (prompt_norm != '' AND btrim(prompt_norm) = '')
                LIMIT 5000
                """
            )
            updates = []
            for index, row in enumerate(rows):
                if index % 32 == 0:
                    await asyncio.sleep(0)
                prompt_norm = normalize_prompt(row['prompt'])
                if prompt_norm or row['prompt_norm']:
                    updates.append((prompt_norm, row['test_key'], row['question_key']))
            if updates:
                async with conn.transaction():
                    await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                    await conn.executemany(
                        "UPDATE openedu_questions SET prompt_norm = $1 WHERE test_key = $2 AND question_key = $3",
                        updates,
                    )

    async def _backfill_question_fingerprints(self) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT
                    q.test_key,
                    q.question_key,
                    q.prompt,
                    COALESCE(array_agg(s.answer_text) FILTER (WHERE s.answer_text != ''), '{}') AS answer_texts
                FROM openedu_questions q
                LEFT JOIN openedu_answer_stats s
                    ON s.test_key = q.test_key
                    AND s.question_key = q.question_key
                WHERE q.question_fingerprint = ''
                GROUP BY q.test_key, q.question_key, q.prompt
                LIMIT 5000
                """
            )
            if not rows:
                return

            updates = []
            for index, row in enumerate(rows):
                if index % 32 == 0:
                    await asyncio.sleep(0)
                fingerprint = compute_question_fingerprint(
                    str(row['prompt'] or ''),
                    list(row['answer_texts'] or []),
                )
                if not fingerprint:
                    continue
                updates.append((fingerprint, row['test_key'], row['question_key']))

            if updates:
                async with conn.transaction():
                    await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                    await conn.executemany(
                        "UPDATE openedu_questions SET question_fingerprint = $1 WHERE test_key = $2 AND question_key = $3",
                        updates,
                    )

    async def _sanitize_openedu_questions(self, limit: int = 10000) -> int:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT
                    q.test_key,
                    q.question_key,
                    q.prompt,
                    COALESCE(array_agg(s.answer_text) FILTER (WHERE s.answer_text != ''), '{}') AS answer_texts
                FROM openedu_questions q
                LEFT JOIN openedu_answer_stats s
                    ON s.test_key = q.test_key
                    AND s.question_key = q.question_key
                WHERE q.prompt != ''
                  AND (
                    q.prompt ILIKE '%MooDuSh%'
                    OR q.prompt ILIKE '%Вставить%'
                    OR q.prompt ILIKE '%Нет статистики%'
                    OR q.prompt ILIKE '%Ответы%'
                    OR POSITION(chr(92) IN q.prompt) > 0
                    OR q.prompt LIKE '%$%'
                    OR length(q.prompt) > 240
                  )
                GROUP BY q.test_key, q.question_key, q.prompt
                ORDER BY MAX(q.updated_at) DESC
                LIMIT $1
                """,
                limit,
            )
            updates = []
            for index, row in enumerate(rows):
                if index % 32 == 0:
                    await asyncio.sleep(0)
                answer_texts = [sanitize_answer_text(str(item or '')) for item in (row['answer_texts'] or [])]
                clean_prompt = sanitize_question_prompt(str(row['prompt'] or ''), answer_texts)
                if not clean_prompt or clean_prompt == str(row['prompt'] or ''):
                    continue
                updates.append(
                    (
                        clean_prompt,
                        normalize_prompt(clean_prompt),
                        compute_question_fingerprint(clean_prompt, answer_texts),
                        row['test_key'],
                        row['question_key'],
                    )
                )

            if not updates:
                return 0

            async with conn.transaction():
                await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                await conn.executemany(
                    """
                    UPDATE openedu_questions
                    SET prompt = $1,
                        prompt_norm = $2,
                        question_fingerprint = $3,
                        updated_at = NOW()
                    WHERE test_key = $4 AND question_key = $5
                    """,
                    updates,
                )
            return len(updates)

    async def _sanitize_openedu_answer_stats(self, limit: int = 10000) -> int:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT test_key, question_key, answer_key, answer_text, answer_norm
                FROM openedu_answer_stats
                WHERE answer_norm = ''
                   OR answer_text ILIKE '%MooDuSh%'
                   OR answer_text ILIKE '%Вставить%'
                   OR POSITION(chr(92) IN answer_text) > 0
                   OR answer_text LIKE '%$%'
                ORDER BY updated_at DESC
                LIMIT $1
                """,
                limit,
            )
            updates = []
            for index, row in enumerate(rows):
                if index % 32 == 0:
                    await asyncio.sleep(0)
                answer_text = sanitize_answer_text(str(row['answer_text'] or ''))
                answer_norm = normalize_answer_text(answer_text)
                if answer_text == str(row['answer_text'] or '') and answer_norm == str(row['answer_norm'] or ''):
                    continue
                updates.append(
                    (
                        answer_text,
                        answer_norm,
                        row['test_key'],
                        row['question_key'],
                        row['answer_key'],
                    )
                )

            if not updates:
                return 0

            async with conn.transaction():
                await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                await conn.executemany(
                    """
                    UPDATE openedu_answer_stats
                    SET answer_text = $1,
                        answer_norm = $2,
                        updated_at = NOW()
                    WHERE test_key = $3 AND question_key = $4 AND answer_key = $5
                    """,
                    updates,
                )
            return len(updates)

    async def _backfill_answer_norms(self) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT test_key, question_key, answer_key, answer_text
                FROM openedu_answer_stats
                WHERE answer_norm = '' AND answer_text != ''
                LIMIT 5000
                """
            )
            updates = []
            for index, row in enumerate(rows):
                if index % 32 == 0:
                    await asyncio.sleep(0)
                answer_norm = normalize_answer_text(str(row['answer_text'] or ''))
                if not answer_norm:
                    continue
                updates.append(
                    (
                        answer_norm,
                        row['test_key'],
                        row['question_key'],
                        row['answer_key'],
                    )
                )
            if updates:
                async with conn.transaction():
                    await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                    await conn.executemany(
                        """
                        UPDATE openedu_answer_stats
                        SET answer_norm = $1
                        WHERE test_key = $2 AND question_key = $3 AND answer_key = $4
                        """,
                        updates,
                    )

    def _pick_answer_text(self, current: str, candidate: str) -> str:
        current_text = sanitize_answer_text(current)
        candidate_text = sanitize_answer_text(candidate)
        if not current_text:
            return candidate_text
        if not candidate_text:
            return current_text
        if _has_question_ui_artifact(current_text) and not _has_question_ui_artifact(candidate_text):
            return candidate_text
        if len(candidate_text) > len(current_text) and len(current_text) < 4:
            return candidate_text
        return current_text

    async def _merge_duplicate_openedu_answers(self) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL lock_timeout = '1000ms'")
            groups = await conn.fetch(
                """
                SELECT test_key, question_key, answer_norm, array_agg(answer_key ORDER BY answer_key) AS answer_keys
                FROM openedu_answer_stats
                WHERE answer_norm != ''
                GROUP BY test_key, question_key, answer_norm
                HAVING COUNT(*) > 1
                LIMIT 300
                """
            )
            if not groups:
                return

            async with conn.transaction():
                for group in groups:
                    test_key = group['test_key']
                    question_key = group['question_key']
                    answer_norm = group['answer_norm']
                    rows = await conn.fetch(
                        """
                        SELECT answer_key, answer_text, verified_count, incorrect_count, fallback_count, updated_at
                        FROM openedu_answer_stats
                        WHERE test_key = $1 AND question_key = $2 AND answer_norm = $3
                        ORDER BY (verified_count + incorrect_count + fallback_count) DESC, updated_at DESC, answer_key ASC
                        """,
                        test_key,
                        question_key,
                        answer_norm,
                    )
                    if len(rows) < 2:
                        continue

                    canonical = rows[0]
                    canonical_key = canonical['answer_key']
                    answer_text = str(canonical['answer_text'] or '')

                    for duplicate in rows[1:]:
                        duplicate_key = duplicate['answer_key']
                        if duplicate_key == canonical_key:
                            continue

                        answer_text = self._pick_answer_text(answer_text, str(duplicate['answer_text'] or ''))
                        await conn.execute(
                            """
                            UPDATE openedu_answer_stats
                            SET verified_count = verified_count + $4,
                                incorrect_count = incorrect_count + $5,
                                fallback_count = fallback_count + $6,
                                answer_text = $7,
                                answer_norm = $8,
                                updated_at = NOW()
                            WHERE test_key = $1 AND question_key = $2 AND answer_key = $3
                            """,
                            test_key,
                            question_key,
                            canonical_key,
                            int(duplicate['verified_count'] or 0),
                            int(duplicate['incorrect_count'] or 0),
                            int(duplicate['fallback_count'] or 0),
                            answer_text,
                            answer_norm,
                        )
                        await conn.execute(
                            """
                            UPDATE openedu_participant_question_state
                            SET selected_answer_keys = ARRAY(
                                    SELECT DISTINCT item
                                    FROM unnest(array_replace(selected_answer_keys, $4, $3)) AS item
                                    WHERE item != ''
                                    ORDER BY item
                                ),
                                verified_answer_keys = ARRAY(
                                    SELECT DISTINCT item
                                    FROM unnest(array_replace(verified_answer_keys, $4, $3)) AS item
                                    WHERE item != ''
                                    ORDER BY item
                                ),
                                incorrect_answer_keys = ARRAY(
                                    SELECT DISTINCT item
                                    FROM unnest(array_replace(incorrect_answer_keys, $4, $3)) AS item
                                    WHERE item != ''
                                    ORDER BY item
                                ),
                                updated_at = NOW()
                            WHERE test_key = $1 AND question_key = $2
                              AND ($4 = ANY(selected_answer_keys) OR $4 = ANY(verified_answer_keys) OR $4 = ANY(incorrect_answer_keys))
                            """,
                            test_key,
                            question_key,
                            canonical_key,
                            duplicate_key,
                        )
                        await conn.execute(
                            """
                            DELETE FROM openedu_answer_stats
                            WHERE test_key = $1 AND question_key = $2 AND answer_key = $3
                            """,
                            test_key,
                            question_key,
                            duplicate_key,
                        )

    async def repair_openedu_data(self) -> dict[str, int]:
        """Normalize old OpenEdu rows and collapse safe duplicates."""
        fixed_questions = await self._sanitize_openedu_questions()
        fixed_answers = await self._sanitize_openedu_answer_stats()
        await self._backfill_prompt_norms()
        await self._backfill_answer_norms()
        await self._backfill_question_fingerprints()
        await self._merge_duplicate_openedu_answers()
        await self._merge_duplicate_openedu_questions()
        await self._merge_duplicate_openedu_answers()
        await self._repair_openedu_v2_hierarchy()
        return {'questions': fixed_questions, 'answers': fixed_answers}

    async def _repair_openedu_v2_hierarchy(self) -> None:
        """Backfill V2 hierarchy on rows that were saved before course metadata arrived."""
        assert self.pool is not None
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL lock_timeout = '1000ms'")
            await conn.execute(
                """
                UPDATE openedu_v2_tests t
                SET chapter_id = COALESCE(NULLIF(t.chapter_id, ''), NULLIF(v.chapter_id, ''), t.chapter_id),
                    sequential_id = COALESCE(NULLIF(t.sequential_id, ''), NULLIF(v.sequential_id, ''), t.sequential_id),
                    updated_at = NOW()
                FROM openedu_v2_verticals v
                WHERE t.course_id = v.course_id
                  AND t.vertical_id = v.vertical_id
                  AND t.vertical_id != ''
                  AND (t.chapter_id = '' OR t.sequential_id = '')
                """
            )
            await conn.execute(
                """
                UPDATE openedu_v2_questions q
                SET course_id = COALESCE(NULLIF(q.course_id, ''), NULLIF(v.course_id, ''), q.course_id),
                    chapter_id = COALESCE(NULLIF(q.chapter_id, ''), NULLIF(v.chapter_id, ''), q.chapter_id),
                    sequential_id = COALESCE(NULLIF(q.sequential_id, ''), NULLIF(v.sequential_id, ''), q.sequential_id),
                    updated_at = NOW()
                FROM openedu_v2_verticals v
                WHERE q.vertical_id = v.vertical_id
                  AND q.vertical_id != ''
                  AND (q.course_id = '' OR q.course_id = v.course_id)
                  AND (q.course_id = '' OR q.chapter_id = '' OR q.sequential_id = '')
                """
            )
            await conn.execute(
                """
                UPDATE openedu_v2_questions q
                SET course_id = COALESCE(NULLIF(q.course_id, ''), NULLIF(t.course_id, ''), q.course_id),
                    chapter_id = COALESCE(NULLIF(q.chapter_id, ''), NULLIF(t.chapter_id, ''), q.chapter_id),
                    sequential_id = COALESCE(NULLIF(q.sequential_id, ''), NULLIF(t.sequential_id, ''), q.sequential_id),
                    vertical_id = COALESCE(NULLIF(q.vertical_id, ''), NULLIF(t.vertical_id, ''), q.vertical_id),
                    updated_at = NOW()
                FROM openedu_v2_tests t
                WHERE q.test_key = t.test_key
                  AND (q.course_id = '' OR q.chapter_id = '' OR q.sequential_id = '' OR q.vertical_id = '')
                """
            )

    async def cleanup_old_records(self) -> dict[str, int]:
        assert self.pool is not None
        counts = {'client_logs': 0, 'parse_reports': 0, 'unknown_tasks_ignored': 0}
        operations = [
            ('client_logs', "DELETE FROM client_logs WHERE id IN (SELECT id FROM client_logs WHERE created_at < NOW() - ($1::int * INTERVAL '1 day') LIMIT 5000)", (max(1, int(settings.client_logs_retention_days or 30)),)),
            ('parse_reports', "DELETE FROM openedu_v2_parse_reports WHERE id IN (SELECT id FROM openedu_v2_parse_reports WHERE created_at < NOW() - ($1::int * INTERVAL '1 day') LIMIT 5000)", (max(1, int(settings.parse_reports_retention_days or 30)),)),
            ('unknown_tasks_ignored', "DELETE FROM openedu_v2_unknown_tasks WHERE structure_hash IN (SELECT structure_hash FROM openedu_v2_unknown_tasks WHERE status = 'ignored' AND last_seen_at < NOW() - INTERVAL '60 days' LIMIT 5000)", ()),
        ]
        async with self.pool.acquire() as conn:
            for name, sql, args in operations:
                try:
                    async with conn.transaction():
                        await conn.execute("SET LOCAL lock_timeout = '1000ms'")
                        count = self._command_count(await conn.execute(sql, *args))
                    counts[name] = count
                except asyncpg.LockNotAvailableError:
                    logger.warning('Retention cleanup lock timeout: %s', name)
            # Keep the existing retention counters and lock boundaries intact.
            await cleanup_lms_events(conn)
        return counts

    async def run_repair_worker(self) -> None:
        interval = max(900, int(settings.database_repair_interval_seconds or 900))
        while True:
            try:
                await self.repair_openedu_data()
            except Exception:
                logger.exception('OpenEdu repair worker failed')
            try:
                removed = await self.cleanup_old_records()
                if (
                    removed['client_logs']
                    or removed['parse_reports']
                    or removed.get('unknown_tasks_ignored')
                ):
                    logger.info(
                        'Retention cleanup removed client_logs=%s parse_reports=%s unknown_tasks_ignored=%s',
                        removed['client_logs'],
                        removed['parse_reports'],
                        removed.get('unknown_tasks_ignored', 0),
                    )
            except Exception:
                logger.exception('Retention cleanup failed')
            await asyncio.sleep(interval)

    async def _merge_duplicate_openedu_questions(self) -> None:
        """Collapse old OpenEdu rows that only differ by unstable question keys."""
        assert self.pool is not None
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL lock_timeout = '1000ms'")
            groups = await conn.fetch(
                """
                SELECT test_key, array_agg(question_key ORDER BY question_key) AS question_keys
                FROM openedu_questions
                WHERE question_fingerprint != '' AND question_key LIKE 'q2_%'
                GROUP BY test_key, question_fingerprint
                HAVING COUNT(*) > 1
                UNION
                SELECT test_key, array_agg(question_key ORDER BY question_key) AS question_keys
                FROM openedu_questions
                WHERE prompt_norm != '' AND question_key LIKE 'q2_%'
                GROUP BY test_key, prompt_norm
                HAVING COUNT(*) > 1
                LIMIT 200
                """
            )
            if not groups:
                return

            async with conn.transaction():
                for group in groups:
                    test_key = group['test_key']
                    question_keys = [str(key) for key in (group['question_keys'] or []) if str(key)]
                    existing_rows = await conn.fetch(
                        """
                        SELECT question_key
                        FROM openedu_questions
                        WHERE test_key = $1 AND question_key = ANY($2::text[])
                        """,
                        test_key,
                        question_keys,
                    )
                    question_keys = [str(row['question_key']) for row in existing_rows]
                    if len(question_keys) < 2:
                        continue

                    canonical_key = sorted(
                        question_keys,
                        key=lambda key: (0 if '_' not in key[3:] else 1, len(key), key),
                    )[0]
                    duplicate_keys = [key for key in question_keys if key != canonical_key]
                    if not duplicate_keys:
                        continue

                    for duplicate_key in duplicate_keys:
                        stat_rows = await conn.fetch(
                            """
                            SELECT answer_key, answer_text, answer_norm, verified_count, incorrect_count, fallback_count
                            FROM openedu_answer_stats
                            WHERE test_key = $1 AND question_key = $2
                            """,
                            test_key,
                            duplicate_key,
                        )
                        for row in stat_rows:
                            await conn.execute(
                                """
                                INSERT INTO openedu_answer_stats
                                    (test_key, question_key, answer_key, answer_text, answer_norm, verified_count, incorrect_count, fallback_count, updated_at)
                                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
                                ON CONFLICT (test_key, question_key, answer_key)
                                DO UPDATE SET answer_text = COALESCE(NULLIF(openedu_answer_stats.answer_text, ''), EXCLUDED.answer_text),
                                              answer_norm = COALESCE(NULLIF(openedu_answer_stats.answer_norm, ''), EXCLUDED.answer_norm),
                                              verified_count = openedu_answer_stats.verified_count + EXCLUDED.verified_count,
                                              incorrect_count = openedu_answer_stats.incorrect_count + EXCLUDED.incorrect_count,
                                              fallback_count = openedu_answer_stats.fallback_count + EXCLUDED.fallback_count,
                                              updated_at = NOW()
                                """,
                                test_key,
                                canonical_key,
                                row['answer_key'],
                                row['answer_text'],
                                row['answer_norm'] or normalize_answer_text(str(row['answer_text'] or '')),
                                int(row['verified_count'] or 0),
                                int(row['incorrect_count'] or 0),
                                int(row['fallback_count'] or 0),
                            )

                        await conn.execute(
                            "DELETE FROM openedu_answer_stats WHERE test_key = $1 AND question_key = $2",
                            test_key,
                            duplicate_key,
                        )
                        await conn.execute(
                            """
                            INSERT INTO openedu_participant_question_state
                                (test_key, participant_key, question_key, selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct, user_id, updated_at)
                            SELECT test_key, participant_key, $1, selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct, user_id, NOW()
                            FROM openedu_participant_question_state
                            WHERE test_key = $2 AND question_key = $3
                            ON CONFLICT (test_key, participant_key, question_key)
                            DO UPDATE SET selected_answer_keys = ARRAY(
                                              SELECT DISTINCT item
                                              FROM unnest(openedu_participant_question_state.selected_answer_keys || EXCLUDED.selected_answer_keys) AS item
                                              WHERE item != ''
                                              ORDER BY item
                                          ),
                                          verified_answer_keys = ARRAY(
                                              SELECT DISTINCT item
                                              FROM unnest(openedu_participant_question_state.verified_answer_keys || EXCLUDED.verified_answer_keys) AS item
                                              WHERE item != ''
                                              ORDER BY item
                                          ),
                                          incorrect_answer_keys = ARRAY(
                                              SELECT DISTINCT item
                                              FROM unnest(openedu_participant_question_state.incorrect_answer_keys || EXCLUDED.incorrect_answer_keys) AS item
                                              WHERE item != ''
                                              ORDER BY item
                                          ),
                                          is_correct = openedu_participant_question_state.is_correct OR EXCLUDED.is_correct,
                                          user_id = COALESCE(EXCLUDED.user_id, openedu_participant_question_state.user_id),
                                          updated_at = NOW()
                            """,
                            canonical_key,
                            test_key,
                            duplicate_key,
                        )
                        await conn.execute(
                            "DELETE FROM openedu_participant_question_state WHERE test_key = $1 AND question_key = $2",
                            test_key,
                            duplicate_key,
                        )
                        await conn.execute(
                            """
                            UPDATE openedu_questions canonical
                            SET completed_count = canonical.completed_count + duplicate.completed_count,
                                updated_at = GREATEST(canonical.updated_at, duplicate.updated_at)
                            FROM openedu_questions duplicate
                            WHERE canonical.test_key = $1
                              AND canonical.question_key = $2
                              AND duplicate.test_key = $1
                              AND duplicate.question_key = $3
                            """,
                            test_key,
                            canonical_key,
                            duplicate_key,
                        )
                        await conn.execute(
                            "DELETE FROM openedu_questions WHERE test_key = $1 AND question_key = $2",
                            test_key,
                            duplicate_key,
                        )

    # ── Users ──────────────────────────────────────────────────────

    async def get_user_by_token(self, token: str) -> asyncpg.Record | None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            user = await conn.fetchrow(
                """SELECT *, EXTRACT(EPOCH FROM last_active_at + INTERVAL '60 seconds' - NOW()) AS active_for
                   FROM users WHERE api_token = $1 AND is_active = TRUE""",
                token,
            )
        # Reuse the authenticated snapshot even just after a restart. No token is cached.
        if user:
            remaining = min(60, float(user['active_for'] or 0))
            if remaining > 0:
                self._remember(self._active_until, user['id'], time.monotonic() + remaining)
            values = tuple(user[k] or '' for k in (
                'latest_extension_version', 'latest_build_id', 'latest_parser_version',
                'latest_client_platform', 'latest_client_id',
            ))
            self._remember(self._client_meta, user['id'], (time.monotonic() + 300, values))
        return user

    async def get_user_by_telegram_id(self, telegram_id: int) -> asyncpg.Record | None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            return await conn.fetchrow(
                "SELECT * FROM users WHERE telegram_id = $1",
                telegram_id,
            )

    async def create_user(self, telegram_id: int, username: str, first_name: str) -> asyncpg.Record:
        assert self.pool is not None
        token = str(uuid.uuid4())
        async with self.pool.acquire() as conn:
            return await conn.fetchrow(
                """
                INSERT INTO users (telegram_id, telegram_username, telegram_first_name, api_token)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (telegram_id)
                DO UPDATE SET
                    telegram_username = COALESCE(NULLIF(EXCLUDED.telegram_username, ''), users.telegram_username),
                    telegram_first_name = COALESCE(NULLIF(EXCLUDED.telegram_first_name, ''), users.telegram_first_name),
                    last_active_at = NOW()
                RETURNING *
                """,
                telegram_id,
                username,
                first_name,
                token,
            )

    async def regenerate_user_token(self, user_id: int) -> str:
        assert self.pool is not None
        new_token = str(uuid.uuid4())
        async with self.pool.acquire() as conn:
            await conn.execute(
                "UPDATE users SET api_token = $1 WHERE id = $2",
                new_token,
                user_id,
            )
        return new_token

    async def touch_user_activity(self, user_id: int) -> None:
        assert self.pool is not None
        now = time.monotonic()
        if user_id in self._active_pending or self._active_until.get(user_id, 0) > now:
            return
        self._active_pending.add(user_id)
        try:
            async with self.pool.acquire(timeout=1.0) as conn:
                status = await conn.execute(
                    """UPDATE users SET last_active_at = NOW()
                    WHERE id IN (SELECT id FROM users WHERE id = $1
                    AND (last_active_at IS NULL OR last_active_at < NOW() - INTERVAL '60 seconds')
                    FOR UPDATE SKIP LOCKED)""", user_id, timeout=1.0)
                if status == 'UPDATE 1':
                    self._remember(self._active_until, user_id, time.monotonic() + 60)
        except (asyncpg.exceptions.LockNotAvailableError, asyncpg.exceptions.QueryCanceledError, TimeoutError) as exc:
            self._skip_touch(exc)
        finally:
            self._active_pending.discard(user_id)

    async def update_user_client_meta(self, user_id: int | None, client: dict[str, Any]) -> None:
        assert self.pool is not None
        if not self._pending_meta(user_id, client):
            return
        async with self.pool.acquire() as conn:
            await self._touch_user_client_meta(conn, user_id, client)

    async def get_user_stats(self, telegram_id: int) -> dict[str, Any]:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            user = await conn.fetchrow(
                "SELECT id FROM users WHERE telegram_id = $1",
                telegram_id,
            )
            if not user:
                return {'courses': 0, 'tests': 0, 'questions': 0, 'completions': 0, 'attempts': 0, 'source': 'v2'}

            v2_row = await conn.fetchrow(
                """
                SELECT
                    COUNT(DISTINCT ps.test_key) AS tests,
                    COUNT(DISTINCT q.course_id) FILTER (WHERE q.course_id != '') AS courses,
                    COUNT(*) AS questions,
                    COUNT(*) FILTER (WHERE ps.is_correct) AS completions,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE user_id = $1) AS attempts
                FROM openedu_v2_participant_question_state ps
                LEFT JOIN openedu_v2_questions q
                    ON q.test_key = ps.test_key
                    AND q.question_key = ps.question_key
                WHERE ps.user_id = $1
                """,
                user['id'],
            )
            v2_stats = {
                'courses': int(v2_row['courses'] or 0) if v2_row else 0,
                'tests': int(v2_row['tests'] or 0) if v2_row else 0,
                'questions': int(v2_row['questions'] or 0) if v2_row else 0,
                'completions': int(v2_row['completions'] or 0) if v2_row else 0,
                'attempts': int(v2_row['attempts'] or 0) if v2_row else 0,
                'source': 'v2',
            }
            if v2_stats['questions'] > 0 or v2_stats['attempts'] > 0:
                return v2_stats

            v1_row = await conn.fetchrow(
                """
                SELECT
                    COUNT(DISTINCT test_key) AS tests,
                    COUNT(*) AS questions,
                    COUNT(*) FILTER (WHERE is_correct) AS completions,
                    (SELECT COUNT(*) FROM openedu_attempts WHERE user_id = $1) AS attempts
                FROM openedu_participant_question_state
                WHERE user_id = $1
                """,
                user['id'],
            )
            if v1_row and (int(v1_row['questions'] or 0) > 0 or int(v1_row['attempts'] or 0) > 0):
                return {
                    'courses': 0,
                    'tests': int(v1_row['tests'] or 0),
                    'questions': int(v1_row['questions'] or 0),
                    'completions': int(v1_row['completions'] or 0),
                    'attempts': int(v1_row['attempts'] or 0),
                    'source': 'v1_fallback',
                }
            return v2_stats

    # ── OpenEdu attempts ───────────────────────────────────────────

    @staticmethod
    def _compute_attempt_fingerprint(
        context: dict,
        questions: list,
        actor_key: str,
        *,
        completed: bool = False,
        include_v2_meta: bool = False,
    ) -> str:
        normalized_questions = []
        for q in questions:
            raw_answers = q.get('answers', []) if isinstance(q, dict) else []
            answer_texts = [
                sanitize_answer_text(str(a.get('answerText') or ''))
                for a in raw_answers
                if isinstance(a, dict) and str(a.get('inputType') or '') != 'text'
            ]
            question_identity = compute_question_fingerprint(
                str(q.get('prompt') or '') if isinstance(q, dict) else '',
                answer_texts,
            ) or (str(q.get('questionKey') or '') if isinstance(q, dict) else '')
            q_entry: dict[str, Any] = {
                'questionIdentity': question_identity,
                'isCorrect': bool(q.get('isCorrect')) if isinstance(q, dict) else False,
                'answers': sorted(
                    [
                        {
                            'answerIdentity': normalize_answer_text(str(a.get('answerText') or '')) or str(a.get('answerKey') or ''),
                            'selected': bool(a.get('selected')),
                            'correct': bool(a.get('correct')),
                            'incorrect': bool(a.get('incorrect')),
                            'inputType': str(a.get('inputType') or ''),
                        }
                        for a in raw_answers
                        if isinstance(a, dict)
                    ],
                    key=lambda a: a['answerIdentity'],
                ),
            }
            if include_v2_meta and isinstance(q, dict):
                q_entry['questionType'] = str(q.get('questionType') or 'unknown').strip().lower()
                q_entry['parseConfidence'] = round(float(q.get('parseConfidence') or 0.0), 2)
                course = q.get('course') or {}
                q_entry['courseId'] = str(course.get('courseId') or '') if isinstance(course, dict) else ''
            normalized_questions.append(q_entry)

        blob = json.dumps({
            'actorKey': actor_key,
            'testKey': context.get('testKey', ''),
            'path': context.get('path', ''),
            'completed': bool(completed),
            'questions': sorted(normalized_questions, key=lambda q: q['questionIdentity']),
        }, sort_keys=True)
        return hashlib.sha256(blob.encode()).hexdigest()[:32]

    async def _resolve_storage_question_key(
        self,
        conn,
        test_key: str,
        question_key: str,
        prompt_norm: str,
        question_fingerprint: str,
        stable_answer_count: int = 0,
    ) -> str:
        if question_fingerprint:
            existing_by_content = await conn.fetchrow(
                """
                SELECT question_key
                FROM openedu_questions
                WHERE test_key = $1
                  AND question_fingerprint = $2
                  AND question_fingerprint != ''
                ORDER BY completed_count DESC, updated_at DESC, question_key ASC
                LIMIT 1
                """,
                test_key,
                question_fingerprint,
            )
            if existing_by_content:
                return str(existing_by_content['question_key'])

        if stable_answer_count == 0 and prompt_norm:
            existing_by_prompt = await conn.fetchrow(
                """
                SELECT question_key
                FROM openedu_questions
                WHERE test_key = $1
                  AND prompt_norm = $2
                  AND prompt_norm != ''
                ORDER BY completed_count DESC, updated_at DESC, question_key ASC
                LIMIT 1
                """,
                test_key,
                prompt_norm,
            )
            if existing_by_prompt:
                return str(existing_by_prompt['question_key'])

        existing_by_key = await conn.fetchrow(
            """
            SELECT prompt_norm, question_fingerprint
            FROM openedu_questions
            WHERE test_key = $1 AND question_key = $2
            """,
            test_key,
            question_key,
        )
        if not existing_by_key:
            return question_key

        stored_fingerprint = str(existing_by_key['question_fingerprint'] or '')
        stored_prompt_norm = str(existing_by_key['prompt_norm'] or '')
        fingerprint_conflict = bool(
            question_fingerprint
            and stored_fingerprint
            and stored_fingerprint != question_fingerprint
        )
        prompt_conflict = bool(
            question_fingerprint
            and prompt_norm
            and stored_prompt_norm
            and stored_prompt_norm != prompt_norm
        )
        if not fingerprint_conflict and not prompt_conflict:
            return question_key

        suffix = (question_fingerprint or hashlib.sha256(prompt_norm.encode('utf-8')).hexdigest())[:10]
        return f'{question_key}_fp_{suffix}'

    async def _resolve_storage_answer_key(
        self,
        conn,
        test_key: str,
        question_key: str,
        answer_key: str,
        answer_norm: str,
    ) -> str:
        if not answer_norm:
            return answer_key

        existing = await conn.fetchrow(
            """
            SELECT answer_key
                FROM openedu_answer_stats
                WHERE test_key = $1
                  AND question_key = $2
                  AND answer_norm = $3
                  AND answer_norm != ''
            ORDER BY (verified_count + incorrect_count + fallback_count) DESC, updated_at DESC, answer_key ASC
            LIMIT 1
            """,
            test_key,
            question_key,
            answer_norm,
        )
        if existing:
            return str(existing['answer_key'])
        return answer_key

    async def upsert_openedu_attempt(self, payload: dict[str, Any], user_id: int | None = None) -> None:
        assert self.pool is not None
        context = payload['context']
        questions = payload.get('questions', [])
        completed = bool(payload.get('completed', False))
        participant_key = str(context.get('participantKey') or '').strip() or 'anonymous'
        actor_key = f'user:{user_id}' if user_id is not None else f'participant:{participant_key}'
        fingerprint = self._compute_attempt_fingerprint(
            context,
            questions,
            actor_key,
            completed=completed,
        )

        async with self.pool.acquire() as conn:
            if fingerprint and await conn.fetchrow(
                "SELECT 1 FROM openedu_attempts WHERE fingerprint = $1 AND fingerprint != ''", fingerprint,
            ):
                return
            async with conn.transaction():
                if fingerprint and not await conn.fetchval(
                    "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0))",
                    'openedu_attempt:' + fingerprint,
                ):
                    return
                await conn.execute(
                    """
                    INSERT INTO openedu_tests (test_key, host, path, title, updated_at)
                    VALUES ($1, $2, $3, $4, NOW())
                    ON CONFLICT (test_key)
                    DO UPDATE SET host = EXCLUDED.host, path = EXCLUDED.path, title = EXCLUDED.title, updated_at = NOW()
                    """,
                    context['testKey'],
                    context['host'],
                    context['path'],
                    context.get('title', ''),
                )

                attempt_id = await conn.fetchval(
                    """
                    INSERT INTO openedu_attempts (test_key, completed, source, fingerprint, user_id)
                    VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (fingerprint) WHERE fingerprint != ''
                    DO NOTHING
                    RETURNING id
                    """,
                    context['testKey'],
                    completed,
                    payload.get('source', 'extension'),
                    fingerprint,
                    user_id,
                )

                if attempt_id is None:
                    await conn.execute(
                        """
                        UPDATE openedu_attempts
                        SET completed = $2,
                            user_id = COALESCE($3, user_id)
                        WHERE fingerprint = $1
                          AND fingerprint != ''
                        """,
                        fingerprint,
                        completed,
                        user_id,
                    )
                    return

                for question in questions:
                    question_key = str(question.get('questionKey') or '').strip()
                    if not question_key:
                        continue

                    question_correct = bool(question.get('isCorrect'))
                    answers = question.get('answers', [])
                    selected_answers_count = sum(1 for a in answers if bool(a.get('selected')))
                    explicit_correct_answers_count = sum(1 for a in answers if bool(a.get('correct')))
                    has_explicit_correct_answers = explicit_correct_answers_count > 0

                    if has_explicit_correct_answers and selected_answers_count <= 1 and explicit_correct_answers_count > 1:
                        has_explicit_correct_answers = False

                    raw_answer_entries: list[dict[str, Any]] = []
                    for answer in answers:
                        answer_key = str(answer.get('answerKey') or '').strip()
                        if not answer_key:
                            continue
                        answer_text = sanitize_answer_text(str(answer.get('answerText') or ''))
                        answer_norm = normalize_answer_text(answer_text)
                        raw_answer_entries.append(
                            {
                                'answer_key': answer_key,
                                'answer_text': answer_text,
                                'answer_norm': answer_norm,
                                'selected': bool(answer.get('selected')),
                                'correct': bool(answer.get('correct')),
                                'incorrect': bool(answer.get('incorrect')),
                                'input_type': str(answer.get('inputType') or ''),
                            }
                        )

                    answer_texts = [
                        entry['answer_text']
                        for entry in raw_answer_entries
                        if entry['answer_text'] and entry['input_type'] != 'text'
                    ]
                    prompt_raw = sanitize_question_prompt(str(question.get('prompt') or ''), answer_texts)
                    prompt_norm = normalize_prompt(prompt_raw)
                    question_fingerprint = compute_question_fingerprint(prompt_raw, answer_texts)
                    question_key = await self._resolve_storage_question_key(
                        conn,
                        context['testKey'],
                        question_key,
                        prompt_norm,
                        question_fingerprint,
                        len(answer_texts),
                    )
                    await conn.execute(
                        "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
                        context['testKey'],
                        participant_key + '|' + question_key,
                    )

                    answer_text_by_key: dict[str, str] = {}
                    answer_norm_by_key: dict[str, str] = {}
                    selected_answer_keys: set[str] = set()
                    current_verified_answer_keys: set[str] = set()
                    current_incorrect_answer_keys: set[str] = set()

                    for entry in raw_answer_entries:
                        answer_key = await self._resolve_storage_answer_key(
                            conn,
                            context['testKey'],
                            question_key,
                            entry['answer_key'],
                            entry['answer_norm'],
                        )
                        answer_text_by_key[answer_key] = self._pick_answer_text(
                            answer_text_by_key.get(answer_key, ''),
                            entry['answer_text'],
                        )
                        answer_norm_by_key[answer_key] = entry['answer_norm']
                        if entry['selected']:
                            selected_answer_keys.add(answer_key)
                        if (
                            question_correct
                            and has_explicit_correct_answers
                            and entry['selected']
                            and entry['correct']
                        ):
                            current_verified_answer_keys.add(answer_key)
                        if entry['selected'] and entry['incorrect']:
                            current_incorrect_answer_keys.add(answer_key)

                    with self._sql_timer("previous_state"):
                        previous_state = await conn.fetchrow(
                            """
                            SELECT selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct
                            FROM openedu_participant_question_state
                            WHERE test_key = $1 AND participant_key = $2 AND question_key = $3
                            """,
                            context['testKey'],
                            participant_key,
                            question_key,
                        )

                    prev_selected_keys = set(previous_state['selected_answer_keys'] or []) if previous_state else set()
                    prev_verified_keys = set(previous_state['verified_answer_keys'] or []) if previous_state else set()
                    prev_incorrect_keys = set(previous_state['incorrect_answer_keys'] or []) if previous_state else set()
                    prev_is_correct = bool(previous_state['is_correct']) if previous_state else False

                    # Verified answers are permanent: merge with previous,
                    # never remove, never decrement.
                    verified_answer_keys = current_verified_answer_keys | prev_verified_keys
                    incorrect_answer_keys = current_incorrect_answer_keys | prev_incorrect_keys

                    # Once marked correct, stay correct permanently.
                    if prev_is_correct:
                        question_correct = True

                    completed_delta = 0
                    if question_correct and not prev_is_correct:
                        completed_delta = 1

                    await conn.execute(
                        """
                        INSERT INTO openedu_questions (test_key, question_key, prompt, prompt_norm, question_fingerprint, completed_count, updated_at)
                        VALUES ($1, $2, $3, $4, $5, $6, NOW())
                        ON CONFLICT (test_key, question_key)
                        DO UPDATE SET prompt = CASE
                                          WHEN EXCLUDED.prompt != '' THEN EXCLUDED.prompt
                                          ELSE openedu_questions.prompt
                                      END,
                                      prompt_norm = COALESCE(NULLIF(EXCLUDED.prompt_norm, ''), openedu_questions.prompt_norm),
                                      question_fingerprint = COALESCE(NULLIF(EXCLUDED.question_fingerprint, ''), openedu_questions.question_fingerprint),
                                      completed_count = GREATEST(0, openedu_questions.completed_count + $6),
                                      updated_at = NOW()
                        """,
                        context['testKey'],
                        question_key,
                        prompt_raw,
                        prompt_norm,
                        question_fingerprint,
                        completed_delta,
                    )

                    # Counts are per participant-state delta. The same actor can
                    # send several slightly different DOM snapshots for one
                    # submit, so repeated identical answer facts must be idempotent.
                    selected_increment_keys = selected_answer_keys - prev_selected_keys
                    verified_increment_keys = current_verified_answer_keys - prev_verified_keys
                    incorrect_increment_keys = current_incorrect_answer_keys - prev_incorrect_keys
                    stored_selected_answer_keys = selected_answer_keys | prev_selected_keys

                    for answer_key in (selected_increment_keys | verified_increment_keys | incorrect_increment_keys):
                        selected_inc = 1 if answer_key in selected_increment_keys else 0
                        verified_inc = 1 if answer_key in verified_increment_keys else 0
                        incorrect_inc = 1 if answer_key in incorrect_increment_keys else 0
                        if selected_inc == 0 and verified_inc == 0 and incorrect_inc == 0:
                            continue
                        await conn.execute(
                            """
                            INSERT INTO openedu_answer_stats (test_key, question_key, answer_key, answer_text, answer_norm, verified_count, incorrect_count, fallback_count, updated_at)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
                            ON CONFLICT (test_key, question_key, answer_key)
                            DO UPDATE SET answer_text = COALESCE(NULLIF(EXCLUDED.answer_text, ''), openedu_answer_stats.answer_text),
                                          answer_norm = COALESCE(NULLIF(EXCLUDED.answer_norm, ''), openedu_answer_stats.answer_norm),
                                          verified_count = openedu_answer_stats.verified_count + EXCLUDED.verified_count,
                                          incorrect_count = openedu_answer_stats.incorrect_count + EXCLUDED.incorrect_count,
                                          fallback_count = openedu_answer_stats.fallback_count + EXCLUDED.fallback_count,
                                          updated_at = NOW()
                            """,
                            context['testKey'], question_key, answer_key,
                            answer_text_by_key.get(answer_key, ''),
                            answer_norm_by_key.get(answer_key, ''),
                            verified_inc, incorrect_inc, selected_inc,
                        )

                    await conn.execute(
                        """
                        INSERT INTO openedu_participant_question_state
                            (test_key, participant_key, question_key, selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct, user_id, updated_at)
                        VALUES ($1, $2, $3, $4::text[], $5::text[], $6::text[], $7, $8, NOW())
                        ON CONFLICT (test_key, participant_key, question_key)
                        DO UPDATE SET selected_answer_keys = EXCLUDED.selected_answer_keys,
                                      verified_answer_keys = EXCLUDED.verified_answer_keys,
                                      incorrect_answer_keys = EXCLUDED.incorrect_answer_keys,
                                      is_correct = EXCLUDED.is_correct,
                                      user_id = COALESCE(EXCLUDED.user_id, openedu_participant_question_state.user_id),
                                      updated_at = NOW()
                        """,
                        context['testKey'], participant_key, question_key,
                        sorted(stored_selected_answer_keys), sorted(verified_answer_keys), sorted(incorrect_answer_keys),
                        question_correct, user_id,
                    )

    # ── OpenEdu V2 attempts ───────────────────────────────────────

    def _prepare_v2_question_for_storage(
        self,
        question: dict[str, Any],
        raw_answer_entries: list[dict[str, Any]],
        *,
        completed: bool = False,
    ) -> dict[str, Any]:
        question_key = str(question.get('questionKey') or '').strip()
        raw_type = str(question.get('questionType') or 'unknown').strip().lower()
        question_type = infer_v2_question_type(raw_type, raw_answer_entries)
        answer_texts = [
            entry['answer_text']
            for entry in raw_answer_entries
            if entry['answer_text'] and entry['input_type'] != 'text'
        ]
        raw_prompt_str = str(question.get('prompt') or '')
        if question_type in _TABLE_QUESTION_TYPES or _MATCHING_TABLE_VERSION_RE.search(raw_prompt_str):
            prompt_raw = sanitize_table_prompt(raw_prompt_str, answer_texts)
        else:
            prompt_raw = sanitize_question_prompt(raw_prompt_str, answer_texts)

        prompt_synthesized = False
        if not prompt_raw:
            synth_prompt, synth_norm, rescued = synthesize_v2_prompt(
                question_key,
                question_type,
                raw_answer_entries,
                is_correct=bool(question.get('isCorrect')),
                verified=bool(question.get('verified')),
                completed=completed,
            )
            if rescued:
                prompt_raw = synth_prompt
                prompt_norm = synth_norm
                prompt_synthesized = True
            else:
                prompt_norm = ''
        else:
            prompt_norm = normalize_prompt(prompt_raw)

        return {
            'question_type': question_type,
            'answer_texts': answer_texts,
            'prompt_raw': prompt_raw,
            'prompt_norm': prompt_norm,
            'prompt_synthesized': prompt_synthesized,
        }

    def _v2_question_quarantine_reason(
        self,
        question: dict[str, Any],
        answer_texts: list[str],
        *,
        prompt_synthesized: bool = False,
        completed: bool = False,
    ) -> str:
        prompt = collapse_whitespace(question.get('prompt', ''))
        confidence = float(question.get('parseConfidence') or 0)
        raw_answers = question.get('answers') or []
        question_type = infer_v2_question_type(
            str(question.get('questionType') or 'unknown').strip().lower(),
            raw_answers,
        )
        rescued_promptless = prompt_synthesized
        if not prompt:
            synth_prompt, _, rescued = synthesize_v2_prompt(
                str(question.get('questionKey') or '').strip(),
                question_type,
                raw_answers,
                is_correct=bool(question.get('isCorrect')),
                verified=bool(question.get('verified')),
                completed=completed,
            )
            if rescued and synth_prompt:
                prompt = synth_prompt
                rescued_promptless = True
            else:
                return 'empty_prompt'
        if looks_like_css_noise_text(prompt):
            return 'css_prompt_noise'
        if len(prompt) > V2_PROMPT_LIMIT:
            return 'prompt_too_large'
        if question_type in {'', 'unknown', 'unsupported'}:
            return 'unknown_question_type'
        min_confidence = 0.20 if rescued_promptless else 0.45
        if confidence < min_confidence:
            return 'low_confidence'
        if len(answer_texts) > V2_ANSWER_LIMIT:
            return 'too_many_answers'
        selected_count = sum(
            1
            for item in raw_answers
            if isinstance(item, dict) and bool(item.get('selected'))
        )
        is_matrix_type = any(token in question_type for token in _MATRIX_QUESTION_TYPE_TOKENS)
        max_selected = 120 if is_matrix_type else 80
        if selected_count > max_selected:
            return 'too_many_selected_answers'
        return ''

    @staticmethod
    def _safe_json(value: Any) -> str:
        return json.dumps(value or {}, ensure_ascii=False, sort_keys=True, default=str)

    @staticmethod
    def _dedupe_v2_answer_entries(
        answers: list[dict[str, Any]],
        pick_answer_text,
    ) -> list[dict[str, Any]]:
        deduped_by_key: dict[str, dict[str, Any]] = {}
        ordered_keys: list[str] = []
        for answer_index, answer in enumerate(answers or []):
            if not isinstance(answer, dict):
                continue
            answer_key = str(answer.get('answerKey') or answer.get('answerFingerprint') or '').strip()
            if not answer_key:
                continue
            answer_text = sanitize_answer_text(str(answer.get('answerText') or ''))
            answer_norm = normalize_answer_text(answer_text)
            answer_fingerprint = str(answer.get('answerFingerprint') or '')
            input_type = str(answer.get('inputType') or '')
            selected = bool(answer.get('selected'))
            correct = bool(answer.get('correct'))
            incorrect = bool(answer.get('incorrect'))

            existing = deduped_by_key.get(answer_key)
            if existing is None:
                deduped_by_key[answer_key] = {
                    'answer_key': answer_key,
                    'answer_text': answer_text,
                    'answer_norm': answer_norm,
                    'answer_fingerprint': answer_fingerprint,
                    'selected': selected,
                    'correct': correct,
                    'incorrect': incorrect,
                    'input_type': input_type,
                    'order_index': answer_index,
                }
                ordered_keys.append(answer_key)
                continue

            merged_text = pick_answer_text(existing['answer_text'], answer_text)
            existing['answer_text'] = merged_text
            existing['answer_norm'] = normalize_answer_text(merged_text) or existing['answer_norm'] or answer_norm
            if not existing['answer_fingerprint'] and answer_fingerprint:
                existing['answer_fingerprint'] = answer_fingerprint
            if not existing['input_type'] and input_type:
                existing['input_type'] = input_type
            existing['selected'] = existing['selected'] or selected
            existing['correct'] = existing['correct'] or correct
            existing['incorrect'] = existing['incorrect'] or incorrect

        return [deduped_by_key[key] for key in ordered_keys]

    async def _upsert_openedu_v2_hierarchy(
        self,
        conn,
        context: dict[str, Any],
        course: dict[str, Any],
        cache: dict[str, set[tuple[str, ...]]] | None = None,
    ) -> None:
        course_id = str(course.get('courseId') or context.get('courseId') or '').strip()
        if not course_id:
            return

        host = str(context.get('host') or '')
        course_title = str(course.get('courseTitle') or context.get('title') or '')
        course_cache_key = (course_id, host, course_title)
        if cache is None or course_cache_key not in cache['courses']:
            await conn.execute(
                """
                INSERT INTO openedu_v2_courses (course_id, host, title, updated_at)
                VALUES ($1, $2, $3, NOW())
                ON CONFLICT (course_id)
                DO NOTHING
                """,
                course_id,
                host,
                course_title,
            )
            await conn.execute(
                """
                UPDATE openedu_v2_courses SET  host = COALESCE(NULLIF($2, ''), openedu_v2_courses.host),
                              title = COALESCE(NULLIF($3, ''), openedu_v2_courses.title),
                              updated_at = NOW()
                    WHERE course_id = $1 AND (openedu_v2_courses.host IS DISTINCT FROM COALESCE(NULLIF($2, ''), openedu_v2_courses.host) OR openedu_v2_courses.title IS DISTINCT FROM COALESCE(NULLIF($3, ''), openedu_v2_courses.title))
                """,
                course_id,
                host,
                course_title,
            )
            if cache is not None:
                cache['courses'].add(course_cache_key)

        chapter_id = str(course.get('chapterId') or '').strip()
        if chapter_id:
            chapter_title = str(course.get('chapterTitle') or '')
            chapter_cache_key = (course_id, chapter_id, chapter_title)
            if cache is None or chapter_cache_key not in cache['chapters']:
                await conn.execute(
                    """
                    INSERT INTO openedu_v2_chapters (course_id, chapter_id, title, updated_at)
                    VALUES ($1, $2, $3, NOW())
                    ON CONFLICT (course_id, chapter_id)
                    DO NOTHING
                    """,
                    course_id,
                    chapter_id,
                    chapter_title,
                )
                await conn.execute(
                    """
                    UPDATE openedu_v2_chapters SET  title = COALESCE(NULLIF($3, ''), openedu_v2_chapters.title),
                                  updated_at = NOW()
                    WHERE course_id = $1 AND chapter_id = $2 AND (openedu_v2_chapters.title IS DISTINCT FROM COALESCE(NULLIF($3, ''), openedu_v2_chapters.title))
                    """,
                    course_id,
                    chapter_id,
                    chapter_title,
                )
                if cache is not None:
                    cache['chapters'].add(chapter_cache_key)

        sequential_id = str(course.get('sequentialId') or '').strip()
        if sequential_id:
            sequential_title = str(course.get('sequentialTitle') or '')
            sequential_cache_key = (course_id, chapter_id, sequential_id, sequential_title)
            if cache is None or sequential_cache_key not in cache['sequentials']:
                await conn.execute(
                    """
                    INSERT INTO openedu_v2_sequentials (course_id, chapter_id, sequential_id, title, updated_at)
                    VALUES ($1, $2, $3, $4, NOW())
                    ON CONFLICT (course_id, sequential_id)
                    DO NOTHING
                    """,
                    course_id,
                    chapter_id,
                    sequential_id,
                    sequential_title,
                )
                await conn.execute(
                    """
                    UPDATE openedu_v2_sequentials SET  chapter_id = COALESCE(NULLIF($2, ''), openedu_v2_sequentials.chapter_id),
                                  title = COALESCE(NULLIF($4, ''), openedu_v2_sequentials.title),
                                  updated_at = NOW()
                    WHERE course_id = $1 AND sequential_id = $3 AND (openedu_v2_sequentials.chapter_id IS DISTINCT FROM COALESCE(NULLIF($2, ''), openedu_v2_sequentials.chapter_id) OR openedu_v2_sequentials.title IS DISTINCT FROM COALESCE(NULLIF($4, ''), openedu_v2_sequentials.title))
                    """,
                    course_id,
                    chapter_id,
                    sequential_id,
                    sequential_title,
                )
                if cache is not None:
                    cache['sequentials'].add(sequential_cache_key)

        vertical_id = str(course.get('verticalId') or '').strip()
        if vertical_id:
            vertical_title = str(course.get('verticalTitle') or '')
            vertical_cache_key = (course_id, chapter_id, sequential_id, vertical_id, vertical_title)
            if cache is None or vertical_cache_key not in cache['verticals']:
                await conn.execute(
                    """
                    INSERT INTO openedu_v2_verticals (course_id, chapter_id, sequential_id, vertical_id, title, updated_at)
                    VALUES ($1, $2, $3, $4, $5, NOW())
                    ON CONFLICT (course_id, vertical_id)
                    DO NOTHING
                    """,
                    course_id,
                    chapter_id,
                    sequential_id,
                    vertical_id,
                    vertical_title,
                )
                await conn.execute(
                    """
                    UPDATE openedu_v2_verticals SET  chapter_id = COALESCE(NULLIF($2, ''), openedu_v2_verticals.chapter_id),
                                  sequential_id = COALESCE(NULLIF($3, ''), openedu_v2_verticals.sequential_id),
                                  title = COALESCE(NULLIF($5, ''), openedu_v2_verticals.title),
                                  updated_at = NOW()
                    WHERE course_id = $1 AND vertical_id = $4 AND (openedu_v2_verticals.chapter_id IS DISTINCT FROM COALESCE(NULLIF($2, ''), openedu_v2_verticals.chapter_id) OR openedu_v2_verticals.sequential_id IS DISTINCT FROM COALESCE(NULLIF($3, ''), openedu_v2_verticals.sequential_id) OR openedu_v2_verticals.title IS DISTINCT FROM COALESCE(NULLIF($5, ''), openedu_v2_verticals.title))
                    """,
                    course_id,
                    chapter_id,
                    sequential_id,
                    vertical_id,
                    vertical_title,
                )
                if cache is not None:
                    cache['verticals'].add(vertical_cache_key)

    async def upsert_openedu_v2_attempt(self, payload: dict[str, Any], user_id: int | None = None) -> dict[str, int]:
        assert self.pool is not None
        context = payload['context']
        client = payload.get('client') or {}
        questions = payload.get('questions', [])
        completed = bool(payload.get('completed', False))
        participant_key = str(context.get('participantKey') or '').strip() or 'anonymous'
        actor_key = f'user:{user_id}' if user_id is not None else f'participant:{participant_key}'
        fingerprint = await asyncio.to_thread(
            self._compute_attempt_fingerprint,
            context,
            questions,
            actor_key,
            completed=completed,
            include_v2_meta=True,
        )
        accepted = 0
        quarantined = 0
        verified_contributions = 0

        # Sort questions deterministically by question_key to avoid pg_advisory_xact_lock deadlocks.
        ordered_questions = sorted(
            [q for q in questions if isinstance(q, dict) and str(q.get('questionKey') or '').strip()],
            key=lambda q: str(q.get('questionKey') or '').strip(),
        )

        async with self.pool.acquire() as conn:
            if fingerprint and await conn.fetchrow(
                "SELECT 1 FROM openedu_v2_attempts WHERE fingerprint = $1 AND fingerprint != ''", fingerprint,
            ):
                return {'accepted': 0, 'quarantined': 0, 'duplicate': 1}
            prepared_questions = []
            actor_hash = hashlib.sha256(actor_key.encode('utf-8')).hexdigest()
            for original in ordered_questions:
                await asyncio.sleep(0)
                question = dict(original)
                entries = self._dedupe_v2_answer_entries(
                    question.get('answers', []), self._pick_answer_text,
                )
                prepared = self._prepare_v2_question_for_storage(question, entries, completed=completed)
                question['prompt'] = prepared['prompt_raw']
                question['questionType'] = prepared['question_type']
                reason = self._v2_question_quarantine_reason(
                    question, prepared['answer_texts'],
                    prompt_synthesized=prepared['prompt_synthesized'], completed=completed,
                )
                question_fp = str(question.get('questionFingerprint') or '') or compute_question_fingerprint(
                    prepared['prompt_raw'], prepared['answer_texts'],
                )
                report = self._safe_json({'question': question, 'client': client, 'actorHash': actor_hash}) if reason else ''
                prepared_questions.append((question, entries, prepared, reason, question_fp, report))

            hierarchy_cache: dict[str, set[tuple[str, ...]]] = {
                'courses': set(),
                'chapters': set(),
                'sequentials': set(),
                'verticals': set(),
            }
            first_course = (ordered_questions[0].get('course') if ordered_questions else {}) or {}
            await self._upsert_openedu_v2_hierarchy(conn, context, first_course, cache=hierarchy_cache)
            await conn.execute(
                """
                INSERT INTO openedu_v2_tests
                    (test_key, host, path, title, course_id, chapter_id, sequential_id, vertical_id, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
                ON CONFLICT (test_key)
                DO NOTHING
                """,
                context['testKey'],
                context['host'],
                context['path'],
                context.get('title', ''),
                first_course.get('courseId', ''),
                first_course.get('chapterId', ''),
                first_course.get('sequentialId', ''),
                first_course.get('verticalId', ''),
            )
            await conn.execute(
                """
                UPDATE openedu_v2_tests SET  host = $2,
                              path = $3,
                              title = COALESCE(NULLIF($4, ''), openedu_v2_tests.title),
                              course_id = COALESCE(NULLIF($5, ''), openedu_v2_tests.course_id),
                              chapter_id = COALESCE(NULLIF($6, ''), openedu_v2_tests.chapter_id),
                              sequential_id = COALESCE(NULLIF($7, ''), openedu_v2_tests.sequential_id),
                              vertical_id = COALESCE(NULLIF($8, ''), openedu_v2_tests.vertical_id),
                              updated_at = NOW()
                WHERE test_key = $1 AND (openedu_v2_tests.host IS DISTINCT FROM $2 OR openedu_v2_tests.path IS DISTINCT FROM $3 OR openedu_v2_tests.title IS DISTINCT FROM COALESCE(NULLIF($4, ''), openedu_v2_tests.title) OR openedu_v2_tests.course_id IS DISTINCT FROM COALESCE(NULLIF($5, ''), openedu_v2_tests.course_id) OR openedu_v2_tests.chapter_id IS DISTINCT FROM COALESCE(NULLIF($6, ''), openedu_v2_tests.chapter_id) OR openedu_v2_tests.sequential_id IS DISTINCT FROM COALESCE(NULLIF($7, ''), openedu_v2_tests.sequential_id) OR openedu_v2_tests.vertical_id IS DISTINCT FROM COALESCE(NULLIF($8, ''), openedu_v2_tests.vertical_id))
                """,
                context['testKey'],
                context['host'],
                context['path'],
                context.get('title', ''),
                first_course.get('courseId', ''),
                first_course.get('chapterId', ''),
                first_course.get('sequentialId', ''),
                first_course.get('verticalId', ''),
            )

            for question in ordered_questions:
                await self._upsert_openedu_v2_hierarchy(conn, context, question.get('course') or {}, cache=hierarchy_cache)

            with self._sql_timer("upsert_openedu_v2_attempt_transaction"):
                async with conn.transaction():
                    # The partial unique index is on fingerprint alone, across all tests.
                    # Never wait for an uncommitted duplicate's index tuple.
                    if fingerprint and not await conn.fetchval(
                        "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0))",
                        'openedu_v2_attempt:' + fingerprint,
                    ):
                        return {'accepted': 0, 'quarantined': 0, 'duplicate': 1}
                    inserted_attempt = await conn.fetchval(
                        """
                        INSERT INTO openedu_v2_attempts
                            (test_key, completed, source, fingerprint, user_id, extension_version, build_id, parser_version, platform, client_id, session_id)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                        ON CONFLICT DO NOTHING
                        RETURNING id
                        """,
                        context['testKey'],
                        completed,
                        str(payload.get('source') or 'extension'),
                        fingerprint,
                        user_id,
                        str(client.get('extensionVersion') or ''),
                        str(client.get('buildId') or ''),
                        str(client.get('parserVersion') or ''),
                        str(client.get('platform') or 'openedu'),
                        str(client.get('clientId') or ''),
                        str(client.get('sessionId') or ''),
                    )
                    if not inserted_attempt:
                        return {'accepted': 0, 'quarantined': 0, 'duplicate': 1}

                    keys = [str(q['questionKey']).strip() for q, _, _, reason, _, _ in prepared_questions if not reason]
                    unique_keys = list(dict.fromkeys(keys))
                    previous_by_key = {}
                    if unique_keys:
                        # Keep Python sort order. Read in a separate statement AFTER all locks
                        # so READ COMMITTED observes the preceding writer's commit.
                        await conn.execute(
                            """SELECT pg_advisory_xact_lock(hashtext($1), hashtext(k))
                               FROM unnest($2::text[]) WITH ORDINALITY AS locks(k, n) ORDER BY n""",
                            context['testKey'], [participant_key + '|' + key for key in unique_keys],
                        )
                        if len(unique_keys) > 1:
                            with self._sql_timer("previous_state", questions=len(unique_keys)):
                                states = await conn.fetch(
                                    """SELECT question_key, selected_answer_keys, verified_answer_keys,
                                              incorrect_answer_keys, is_correct
                                       FROM openedu_v2_participant_question_state
                                       WHERE test_key = $1 AND participant_key = $2 AND question_key = ANY($3::text[])""",
                                    context['testKey'], participant_key, unique_keys,
                                )
                            previous_by_key = dict.fromkeys(unique_keys)
                            previous_by_key.update((row['question_key'], row) for row in states)

                    for question, raw_answer_entries, prepared_q, quarantine_reason, question_fp, report in prepared_questions:
                        question_key = str(question.get('questionKey') or '').strip()
                        if not question_key:
                            continue

                        course = question.get('course') or {}
                        question_type = prepared_q['question_type']
                        answer_texts = prepared_q['answer_texts']
                        prompt_raw = prepared_q['prompt_raw']
                        prompt_norm = prepared_q['prompt_norm']
                        prompt_synthesized = prepared_q['prompt_synthesized']
                        if quarantine_reason:
                            quarantined += 1
                            await conn.execute(
                                """
                                INSERT INTO openedu_v2_parse_reports
                                    (test_key, question_key, course_id, vertical_id, reason, prompt_preview, question_type, parser_version, parser_source, parse_confidence, payload)
                                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
                                """,
                                context['testKey'],
                                question_key,
                                str(course.get('courseId') or ''),
                                str(course.get('verticalId') or ''),
                                quarantine_reason,
                                prompt_raw[:500],
                                question_type,
                                str(client.get('parserVersion') or ''),
                                str(question.get('parserSource') or ''),
                                float(question.get('parseConfidence') or 0),
                                report,
                            )
                            continue

                        accepted += 1
                        question_correct = bool(question.get('isCorrect'))
                        is_group_graded = question_type in _WHOLE_GROUP_GRADED_TYPES
                        selected_key_list = merge_key_order([
                            entry['answer_key'] for entry in raw_answer_entries if entry['selected']
                        ], [])
                        current_verified_list = merge_key_order([
                            entry['answer_key']
                            for entry in raw_answer_entries
                            if question_correct and entry['selected'] and entry['correct']
                        ], [])
                        # Group-graded questions (multiple_choice, drag_table, matching_table, drag_order)
                        # are scored atomically by OpenEdu: marking all selected choices as incorrect
                        # when a submission fails poisons genuinely correct individual options.
                        current_incorrect_list = (
                            []
                            if is_group_graded
                            else merge_key_order([
                                entry['answer_key'] for entry in raw_answer_entries if entry['selected'] and entry['incorrect']
                            ], [])
                        )
                        selected_keys = set(selected_key_list)
                        current_verified = set(current_verified_list)
                        current_incorrect = set(current_incorrect_list)

                        # A repeated key in one payload must see the preceding write.
                        if question_key in previous_by_key:
                            previous_state = previous_by_key.pop(question_key)
                        else:
                            with self._sql_timer("previous_state"):
                                previous_state = await conn.fetchrow(
                                    """
                                    SELECT selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct
                                    FROM openedu_v2_participant_question_state
                                    WHERE test_key = $1 AND participant_key = $2 AND question_key = $3
                                    """,
                                    context['testKey'],
                                    participant_key,
                                    question_key,
                                )
                        prev_selected = set(previous_state['selected_answer_keys'] or []) if previous_state else set()
                        prev_verified = set(previous_state['verified_answer_keys'] or []) if previous_state else set()
                        prev_incorrect = set(previous_state['incorrect_answer_keys'] or []) if previous_state else set()
                        prev_correct = bool(previous_state['is_correct']) if previous_state else False
                        verified_key_list = merge_key_order(current_verified_list, list(previous_state['verified_answer_keys'] or []) if previous_state else [])
                        incorrect_key_list = [] if is_group_graded else merge_key_order(current_incorrect_list, list(previous_state['incorrect_answer_keys'] or []) if previous_state else [])
                        if prev_correct:
                            question_correct = True
                        completed_delta = 1 if question_correct and not prev_correct else 0

                        await conn.execute(
                            """
                            INSERT INTO openedu_v2_questions
                                (test_key, question_key, course_id, chapter_id, sequential_id, vertical_id, problem_id, prompt, prompt_norm,
                                 question_type, question_fingerprint, extension_version, build_id, parser_version, parser_source, raw_type, parse_confidence, completed_count, updated_at)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW())
                            ON CONFLICT (test_key, question_key)
                            DO UPDATE SET course_id = COALESCE(NULLIF(EXCLUDED.course_id, ''), openedu_v2_questions.course_id),
                                          chapter_id = COALESCE(NULLIF(EXCLUDED.chapter_id, ''), openedu_v2_questions.chapter_id),
                                          sequential_id = COALESCE(NULLIF(EXCLUDED.sequential_id, ''), openedu_v2_questions.sequential_id),
                                          vertical_id = COALESCE(NULLIF(EXCLUDED.vertical_id, ''), openedu_v2_questions.vertical_id),
                                          problem_id = COALESCE(NULLIF(EXCLUDED.problem_id, ''), openedu_v2_questions.problem_id),
                                          prompt = CASE
                                              WHEN $19::boolean AND openedu_v2_questions.prompt != '' THEN openedu_v2_questions.prompt
                                              ELSE COALESCE(NULLIF(EXCLUDED.prompt, ''), openedu_v2_questions.prompt)
                                          END,
                                          prompt_norm = CASE
                                              WHEN $19::boolean AND openedu_v2_questions.prompt_norm != '' THEN openedu_v2_questions.prompt_norm
                                              ELSE COALESCE(NULLIF(EXCLUDED.prompt_norm, ''), openedu_v2_questions.prompt_norm)
                                          END,
                                          question_type = COALESCE(NULLIF(EXCLUDED.question_type, ''), openedu_v2_questions.question_type),
                                          question_fingerprint = COALESCE(NULLIF(EXCLUDED.question_fingerprint, ''), openedu_v2_questions.question_fingerprint),
                                          extension_version = COALESCE(NULLIF(EXCLUDED.extension_version, ''), openedu_v2_questions.extension_version),
                                          build_id = COALESCE(NULLIF(EXCLUDED.build_id, ''), openedu_v2_questions.build_id),
                                          parser_version = COALESCE(NULLIF(EXCLUDED.parser_version, ''), openedu_v2_questions.parser_version),
                                          parser_source = COALESCE(NULLIF(EXCLUDED.parser_source, ''), openedu_v2_questions.parser_source),
                                          raw_type = COALESCE(NULLIF(EXCLUDED.raw_type, ''), openedu_v2_questions.raw_type),
                                          parse_confidence = GREATEST(openedu_v2_questions.parse_confidence, EXCLUDED.parse_confidence),
                                          completed_count = openedu_v2_questions.completed_count + $18,
                                          updated_at = NOW()
                            """,
                            context['testKey'],
                            question_key,
                            str(course.get('courseId') or ''),
                            str(course.get('chapterId') or ''),
                            str(course.get('sequentialId') or ''),
                            str(course.get('verticalId') or ''),
                            str(course.get('problemId') or ''),
                            prompt_raw,
                            prompt_norm,
                            question_type,
                            question_fp,
                            str(client.get('extensionVersion') or ''),
                            str(client.get('buildId') or ''),
                            str(client.get('parserVersion') or ''),
                            str(question.get('parserSource') or ''),
                            str(question.get('rawType') or ''),
                            float(question.get('parseConfidence') or 0),
                            completed_delta,
                            prompt_synthesized,
                        )

                        selected_increment_keys = selected_keys - prev_selected
                        verified_increment_keys = current_verified - prev_verified
                        incorrect_increment_keys = current_incorrect - prev_incorrect
                        verified_contributions += len(verified_increment_keys)
                        stored_selected_key_list = merge_key_order(selected_key_list, list(previous_state['selected_answer_keys'] or []) if previous_state else [])

                        answer_rows = []
                        for entry in sorted(raw_answer_entries, key=lambda entry: entry['answer_key']):
                            selected_inc = 1 if entry['answer_key'] in selected_increment_keys else 0
                            verified_inc = 1 if entry['answer_key'] in verified_increment_keys else 0
                            incorrect_inc = 1 if entry['answer_key'] in incorrect_increment_keys else 0
                            if selected_inc == 0 and verified_inc == 0 and incorrect_inc == 0 and not (is_group_graded and entry['answer_key'] in prev_verified):
                                continue
                            answer_rows.append((
                                context['testKey'],
                                question_key,
                                entry['answer_key'],
                                entry['answer_text'],
                                entry['answer_norm'],
                                entry['answer_fingerprint'],
                                str(client.get('extensionVersion') or ''),
                                str(client.get('buildId') or ''),
                                str(client.get('parserVersion') or ''),
                                verified_inc,
                                incorrect_inc,
                                selected_inc,
                                is_group_graded,
                            ))
                        if answer_rows:
                            await conn.executemany(
                                """
                                INSERT INTO openedu_v2_answers
                                    (test_key, question_key, answer_key, answer_text, answer_norm, answer_fingerprint,
                                     extension_version, build_id, parser_version, verified_count, incorrect_count, fallback_count, updated_at)
                                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
                                ON CONFLICT (test_key, question_key, answer_key)
                                DO UPDATE SET answer_text = COALESCE(NULLIF(EXCLUDED.answer_text, ''), openedu_v2_answers.answer_text),
                                              answer_norm = COALESCE(NULLIF(EXCLUDED.answer_norm, ''), openedu_v2_answers.answer_norm),
                                              answer_fingerprint = COALESCE(NULLIF(EXCLUDED.answer_fingerprint, ''), openedu_v2_answers.answer_fingerprint),
                                              extension_version = COALESCE(NULLIF(EXCLUDED.extension_version, ''), openedu_v2_answers.extension_version),
                                              build_id = COALESCE(NULLIF(EXCLUDED.build_id, ''), openedu_v2_answers.build_id),
                                              parser_version = COALESCE(NULLIF(EXCLUDED.parser_version, ''), openedu_v2_answers.parser_version),
                                              verified_count = openedu_v2_answers.verified_count + EXCLUDED.verified_count,
                                              incorrect_count = CASE WHEN $13 AND (openedu_v2_answers.verified_count + EXCLUDED.verified_count) > 0 THEN 0 ELSE openedu_v2_answers.incorrect_count + EXCLUDED.incorrect_count END,
                                              fallback_count = openedu_v2_answers.fallback_count + EXCLUDED.fallback_count,
                                              updated_at = NOW()
                                """,
                                answer_rows,
                            )

                        await conn.execute(
                            """
                            INSERT INTO openedu_v2_participant_question_state
                                (test_key, participant_key, question_key, user_id, selected_answer_keys, verified_answer_keys,
                                 incorrect_answer_keys, is_correct, extension_version, build_id, parser_version, updated_at)
                            VALUES ($1, $2, $3, $4, $5::text[], $6::text[], $7::text[], $8, $9, $10, $11, NOW())
                            ON CONFLICT (test_key, participant_key, question_key)
                            DO UPDATE SET selected_answer_keys = EXCLUDED.selected_answer_keys,
                                          verified_answer_keys = EXCLUDED.verified_answer_keys,
                                          incorrect_answer_keys = EXCLUDED.incorrect_answer_keys,
                                          is_correct = EXCLUDED.is_correct,
                                          user_id = COALESCE(EXCLUDED.user_id, openedu_v2_participant_question_state.user_id),
                                          extension_version = EXCLUDED.extension_version,
                                          build_id = EXCLUDED.build_id,
                                          parser_version = EXCLUDED.parser_version,
                                          updated_at = NOW()
                            """,
                            context['testKey'],
                            participant_key,
                            question_key,
                            user_id,
                            stored_selected_key_list,
                            verified_key_list,
                            incorrect_key_list,
                            question_correct,
                            str(client.get('extensionVersion') or ''),
                            str(client.get('buildId') or ''),
                            str(client.get('parserVersion') or ''),
                        )

                    if user_id is not None:
                        await conn.execute(
                            """
                            INSERT INTO user_daily_activity
                                (activity_date, user_id, queries_count, attempts_count, verified_contributions, updated_at)
                            VALUES (CURRENT_DATE, $1, 0, 1, $2, NOW())
                            ON CONFLICT (activity_date, user_id)
                            DO UPDATE SET attempts_count = user_daily_activity.attempts_count + 1,
                                          verified_contributions = user_daily_activity.verified_contributions + EXCLUDED.verified_contributions,
                                          updated_at = NOW()
                            """,
                            user_id,
                            verified_contributions,
                        )

            await self._touch_user_client_meta(conn, user_id, client)
        return {'accepted': accepted, 'quarantined': quarantined, 'duplicate': 0}

    @staticmethod
    def _sort_v2_answer_list(items: list[dict[str, Any]]) -> None:
        items.sort(
            key=lambda item: (
                -int(item.get('count') or 0),
                item.get('orderIndex') is None,
                int(item.get('orderIndex') if item.get('orderIndex') is not None else 0),
                str(item.get('answerKey') or ''),
            )
        )

    @staticmethod
    def _row_get(row: Any, key: str, default: Any = None) -> Any:
        try:
            return row[key] if key in row else default
        except TypeError:
            return getattr(row, key, default)

    @classmethod
    def _build_v2_stats_entry(
        cls,
        completed_count: int,
        stat_rows: list[Any],
        order_lookup: dict[str, int] | None = None,
        *,
        match_source: str | None = None,
        question_type: str = '',
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        entry: dict[str, Any] = {
            'completedCount': int(completed_count or 0),
            'verifiedAnswers': [],
            'incorrectAnswers': [],
            'fallbackAnswers': [],
        }
        orders = order_lookup or {}
        is_group_graded = str(question_type or '').strip().lower() in _WHOLE_GROUP_GRADED_TYPES
        for row in stat_rows:
            v = int(row['verified_count'] or 0)
            i = int(row['incorrect_count'] or 0)
            f = int(row['fallback_count'] or 0)
            order_index = orders.get(row['answer_key'])
            order_payload = {'orderIndex': order_index} if order_index is not None else {}
            if v > 0:
                entry['verifiedAnswers'].append(
                    {'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': v, **order_payload}
                )
            include_incorrect = False
            if i > 0:
                if is_group_graded:
                    include_incorrect = (v == 0)
                else:
                    include_incorrect = not (v > 0 and v > i)
            if include_incorrect:
                entry['incorrectAnswers'].append(
                    {'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': i, **order_payload}
                )
            if f > 0:
                entry['fallbackAnswers'].append(
                    {'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': f, **order_payload}
                )
        for key in ('verifiedAnswers', 'incorrectAnswers', 'fallbackAnswers'):
            cls._sort_v2_answer_list(entry[key])
        has_any = bool(entry['verifiedAnswers'] or entry['incorrectAnswers'] or entry['fallbackAnswers'])
        if has_any and match_source:
            entry['matchSource'] = match_source
        if extra:
            entry.update(extra)
        return entry

    async def _fetch_v2_stats_for_pairs(
        self,
        conn,
        pairs: list[tuple[str, str]],
    ) -> tuple[dict[tuple[str, str], list[Any]], dict[tuple[str, str], dict[str, int]]]:
        if not pairs:
            return {}, {}
        unique_pairs = list(dict.fromkeys(pairs))
        test_keys = [p[0] for p in unique_pairs]
        question_keys = [p[1] for p in unique_pairs]

        stat_rows = await conn.fetch(
            """
            SELECT a.test_key, a.question_key, a.answer_key, a.answer_text,
                   a.verified_count, a.incorrect_count, a.fallback_count
            FROM openedu_v2_answers a
            JOIN unnest($1::text[], $2::text[]) AS p(test_key, question_key)
                ON a.test_key = p.test_key AND a.question_key = p.question_key
            ORDER BY a.test_key, a.question_key, a.verified_count DESC, a.incorrect_count DESC, a.fallback_count DESC
            """,
            test_keys,
            question_keys,
        )
        order_rows = await conn.fetch(
            """
            SELECT p.test_key, p.question_key, latest.verified_answer_keys
            FROM unnest($1::text[], $2::text[]) AS p(test_key, question_key)
            CROSS JOIN LATERAL (
                SELECT verified_answer_keys
                FROM openedu_v2_participant_question_state ps
                WHERE ps.test_key = p.test_key AND ps.question_key = p.question_key
                  AND ps.is_correct AND array_length(ps.verified_answer_keys, 1) > 0
                ORDER BY ps.updated_at DESC LIMIT 1
            ) latest
            """,
            test_keys,
            question_keys,
        )
        stats_by_pair: dict[tuple[str, str], list[Any]] = {}
        for row in stat_rows:
            stats_by_pair.setdefault((row['test_key'], row['question_key']), []).append(row)
        order_by_pair: dict[tuple[str, str], dict[str, int]] = {}
        for row in order_rows:
            order_by_pair[(row['test_key'], row['question_key'])] = {
                str(answer_key): index
                for index, answer_key in enumerate(row['verified_answer_keys'] or [])
            }
        return stats_by_pair, order_by_pair

    @staticmethod
    def _are_table_candidates_compatible(
        units_a: frozenset[str],
        mappings_a: dict[str, set[str]],
        units_b: frozenset[str],
        mappings_b: dict[str, set[str]],
    ) -> bool:
        if not units_a or units_a != units_b:
            return False
        if not mappings_a or not mappings_b:
            return False
        common_keys = set(mappings_a.keys()) & set(mappings_b.keys())
        if not common_keys:
            return False
        min_keys = min(len(mappings_a), len(mappings_b))
        if len(common_keys) * 2 < min_keys:
            return False
        for key in common_keys:
            vals_a = mappings_a[key]
            vals_b = mappings_b[key]
            if not (vals_a <= vals_b or vals_b <= vals_a):
                return False
        return True

    @classmethod
    def _pick_best_table_label_candidate(
        cls,
        item: dict[str, Any],
        candidates: list[Any],
        *,
        exclude_test_key: str,
        min_matched: int,
        min_coverage: float,
        allow_single_table_fallback: bool,
        total_table_queries_in_test: int = 1,
        matched_question_keys_in_test: set[str] | frozenset[str] | None = None,
        parsed_candidates: dict | None = None,
    ) -> Any | None:
        eligible = [
            cand for cand in (candidates or [])
            if not (cand['test_key'] == exclude_test_key and cand['question_key'] == item['questionKey'])
        ]
        if not eligible:
            return None

        prompt_raw = str(item.get('promptRaw') or '')
        answers_raw = list(item.get('answersRaw') or [])
        has_substantive_prompt = not is_generic_or_empty_table_prompt(prompt_raw)
        incoming_prompt_norm = normalize_prompt(sanitize_table_prompt(prompt_raw, [])) if has_substantive_prompt else ''
        incoming_mappings = extract_table_answer_mappings(answers_raw)
        incoming_answer_norms: set[str] = set()
        for ans in answers_raw:
            ans_clean = sanitize_answer_text(str(ans or ''))
            if not ans_clean:
                continue
            full_norm = normalize_prompt(ans_clean)
            if full_norm:
                incoming_answer_norms.add(full_norm)
            if ':' in ans_clean:
                prefix = collapse_whitespace(ans_clean.split(':', 1)[0])
                prefix_norm = normalize_prompt(prefix)
                if prefix_norm:
                    incoming_answer_norms.add(prefix_norm)
                for part in re.split(r'\s*[/|]\s*', prefix):
                    part_norm = normalize_prompt(part)
                    if len(part_norm) >= 3:
                        incoming_answer_norms.add(part_norm)
            else:
                for part in re.split(r'\s*[/|]\s*', ans_clean):
                    part_norm = normalize_prompt(part)
                    if len(part_norm) >= 3:
                        incoming_answer_norms.add(part_norm)

        scored: list[tuple[tuple[int, float, int, int, int, int, int], frozenset[str], dict[str, set[str]], Any]] = []
        parsed_eligible: list[tuple[frozenset[str], dict[str, set[str]], Any]] = []
        if parsed_candidates is None:
            parsed_candidates = {}
        for cand in eligible:
            pair = cand['test_key'], cand['question_key']
            if pair not in parsed_candidates:
                texts = list(cls._row_get(cand, 'answer_texts', []) or [])
                parsed_candidates[pair] = frozenset(extract_table_label_units(texts)), extract_table_answer_mappings(texts)
            cand_units, cand_mappings = parsed_candidates[pair]
            parsed_eligible.append((cand_units, cand_mappings, cand))
            if not cand_units:
                continue

            matched_units_count = 0
            for unit in cand_units:
                if (
                    unit in incoming_answer_norms
                    or (incoming_prompt_norm and unit in incoming_prompt_norm)
                    or (len(unit) >= 5 and any(unit in a_norm for a_norm in incoming_answer_norms))
                ):
                    matched_units_count += 1
            total_units = len(cand_units)
            unit_coverage = matched_units_count / total_units if total_units > 0 else 0.0

            matched_full_labels = 0
            full_pair_hits = 0
            for left_norm, right_vals in cand_mappings.items():
                if (
                    left_norm in incoming_mappings
                    or left_norm in incoming_answer_norms
                    or (incoming_prompt_norm and left_norm in incoming_prompt_norm)
                ):
                    matched_full_labels += 1
                if left_norm in incoming_mappings and (incoming_mappings[left_norm] & right_vals):
                    full_pair_hits += 1

            # When matching solely from structured partial answers without a substantive prompt,
            # require distinct full cell labels to meet the threshold so a single row + shared
            # column header cannot inflate coverage across a multi-row table.
            if not has_substantive_prompt and incoming_mappings:
                label_total = len(cand_mappings)
                label_coverage = matched_full_labels / label_total if label_total > 0 else 0.0
                qualifies = (
                    (matched_full_labels >= min_matched and label_coverage >= min_coverage)
                    or (allow_single_table_fallback and label_total == 1 and matched_full_labels == 1)
                )
                effective_coverage = label_coverage
                effective_matched = matched_full_labels
            else:
                single_unit_ok = (
                    allow_single_table_fallback
                    and total_units == 1
                    and matched_units_count == 1
                    and len(next(iter(cand_units))) >= 6
                )
                qualifies = (
                    (matched_units_count >= min_matched and unit_coverage >= min_coverage)
                    or single_unit_ok
                )
                effective_coverage = unit_coverage
                effective_matched = matched_units_count

            if qualifies:
                verified_sum = int(cls._row_get(cand, 'verified_sum', 0) or 0)
                completed_cnt = int(cls._row_get(cand, 'completed_count', 0) or 0)
                fallback_sum = int(cls._row_get(cand, 'fallback_sum', 0) or 0)
                rank = (
                    full_pair_hits,
                    round(effective_coverage, 4),
                    effective_matched,
                    1 if verified_sum > 0 else 0,
                    verified_sum,
                    completed_cnt,
                    fallback_sum,
                )
                scored.append((rank, cand_units, cand_mappings, cand))

        if scored:
            scored.sort(key=lambda entry: entry[0], reverse=True)
            top_rank, top_units, top_mappings, top_cand = scored[0]
            # Strict ambiguity guard in BOTH Stage A and Stage B: popularity (verified_sum /
            # completed_count) must NEVER pick between incompatible tables with equal structural match.
            for other_rank, other_units, other_mappings, _ in scored[1:]:
                top_structurally_strictly_better = (
                    top_rank[0] > other_rank[0]
                    or (top_rank[1] > other_rank[1] and top_rank[2] >= other_rank[2])
                    or (top_rank[1] >= other_rank[1] and top_rank[2] > other_rank[2])
                )
                if top_structurally_strictly_better:
                    continue
                if not cls._are_table_candidates_compatible(top_units, top_mappings, other_units, other_mappings):
                    return None
            return top_cand

        if (
            allow_single_table_fallback
            and not has_substantive_prompt
            and not incoming_mappings
            and len(extract_table_label_units(answers_raw)) == 0
            and total_table_queries_in_test <= 1
        ):
            used_keys = set(matched_question_keys_in_test or ())
            if any(
                cand['test_key'] == exclude_test_key and cand['question_key'] in used_keys
                for _, _, cand in parsed_eligible
            ):
                return None
            if len(parsed_eligible) == 1:
                return parsed_eligible[0][2]
            first_units, first_mappings, _ = parsed_eligible[0]
            if all(
                cls._are_table_candidates_compatible(first_units, first_mappings, u, m)
                for u, m, _ in parsed_eligible[1:]
            ):
                return max(
                    eligible,
                    key=lambda cand: (
                        1 if int(cls._row_get(cand, 'verified_sum', 0) or 0) > 0 else 0,
                        int(cls._row_get(cand, 'verified_sum', 0) or 0),
                        int(cls._row_get(cand, 'completed_count', 0) or 0),
                        int(cls._row_get(cand, 'fallback_sum', 0) or 0),
                    ),
                )

        return None

    async def query_openedu_v2_stats(
        self,
        test_key: str,
        question_keys: list[str],
        questions: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        assert self.pool is not None
        if not question_keys:
            return {}
        question_keys = list(dict.fromkeys(question_keys))
        incoming_type_by_qk: dict[str, str] = {}
        for q in (questions or []):
            if isinstance(q, dict):
                qk_item = str(q.get('questionKey') or '').strip()
                qt_item = str(q.get('questionType') or '').strip().lower()
                if qk_item and qt_item:
                    incoming_type_by_qk[qk_item] = qt_item

        async with self.pool.acquire() as conn:
            with self._sql_timer("Stage A questions", questions=len(question_keys)):
                question_rows = await conn.fetch(
                    "SELECT question_key, completed_count, question_type FROM openedu_v2_questions WHERE test_key = $1 AND question_key = ANY($2::text[])",
                    test_key,
                    question_keys,
                )
            with self._sql_timer("Stage A answers", questions=len(question_keys)):
                stat_rows = await conn.fetch(
                    """
                    SELECT question_key, answer_key, answer_text, verified_count, incorrect_count, fallback_count
                    FROM openedu_v2_answers
                    WHERE test_key = $1 AND question_key = ANY($2::text[])
                    ORDER BY question_key, verified_count DESC, incorrect_count DESC, fallback_count DESC
                    """,
                    test_key,
                    question_keys,
                )
            with self._sql_timer("Stage A state", questions=len(question_keys)):
                order_rows = await conn.fetch(
                    """
                    SELECT p.question_key, latest.verified_answer_keys
                    FROM unnest($2::text[]) AS p(question_key)
                    CROSS JOIN LATERAL (
                        SELECT verified_answer_keys
                        FROM openedu_v2_participant_question_state ps
                        WHERE ps.test_key = $1 AND ps.question_key = p.question_key
                          AND ps.is_correct AND array_length(ps.verified_answer_keys, 1) > 0
                        ORDER BY ps.updated_at DESC LIMIT 1
                    ) latest
                    """,
                    test_key,
                    question_keys,
                )

            completed_map = {row['question_key']: int(row['completed_count']) for row in question_rows}
            qtype_map = {
                row['question_key']: str(self._row_get(row, 'question_type', '') or '').strip().lower()
                for row in question_rows
            }
            order_map = {
                row['question_key']: {
                    str(answer_key): index
                    for index, answer_key in enumerate(row['verified_answer_keys'] or [])
                }
                for row in order_rows
            }
            stats_by_qk: dict[str, list[Any]] = {}
            for row in stat_rows:
                stats_by_qk.setdefault(row['question_key'], []).append(row)

            result: dict[str, Any] = {}
            for qk in question_keys:
                effective_qtype = qtype_map.get(qk) or incoming_type_by_qk.get(qk, '')
                result[qk] = self._build_v2_stats_entry(
                    completed_map.get(qk, 0),
                    stats_by_qk.get(qk, []),
                    order_map.get(qk),
                    match_source='exact',
                    question_type=effective_qtype,
                )

            if not questions:
                return result

            # Identify missing questions (including 0-answer or incorrect-only exact rows) for fallback matching.
            # Count ALL incoming table queries in this test_key before filtering out exact hits,
            # and track already-matched question keys so blind single-table fallback cannot reuse them.
            missing_items: list[dict[str, Any]] = []
            total_table_queries_in_test = 0
            matched_same_test_question_keys: set[str] = set()
            for q in questions:
                await asyncio.sleep(0)
                if not isinstance(q, dict):
                    continue
                qk = str(q.get('questionKey') or '').strip()
                if not qk or qk not in result:
                    continue
                answers_raw = [str(a) for a in (q.get('answers') or []) if a is not None]
                qtype = (
                    str(q.get('questionType') or '').strip().lower()
                    or qtype_map.get(qk, '')
                    or 'unknown'
                )
                is_table_query = (
                    qtype in _TABLE_FALLBACK_TYPES
                    or (qtype == 'unknown' and len(extract_table_cell_labels(answers_raw)) >= 2)
                )
                if is_table_query:
                    total_table_queries_in_test += 1
                entry = result[qk]
                if entry['verifiedAnswers'] or entry['fallbackAnswers']:
                    matched_same_test_question_keys.add(qk)
                    continue
                prompt_raw = str(q.get('prompt') or '')
                client_fp = str(q.get('questionFingerprint') or '').strip()
                cleaned_prompt = (
                    sanitize_table_prompt(prompt_raw, answers_raw)
                    if is_table_query or _MATCHING_TABLE_VERSION_RE.search(prompt_raw)
                    else sanitize_question_prompt(prompt_raw, answers_raw)
                )
                server_fp = compute_question_fingerprint(cleaned_prompt or prompt_raw, answers_raw) if (cleaned_prompt or prompt_raw or answers_raw) else ''
                fingerprints = [fp for fp in dict.fromkeys([client_fp, server_fp]) if fp]
                prompt_norm = normalize_prompt(cleaned_prompt) if cleaned_prompt else ''
                if is_generic_fallback_prompt(prompt_norm) and (qtype == 'text_input' or not answers_raw):
                    fingerprints = []
                    server_fp = ''
                prompt_norm_lookup = prompt_norm if len(prompt_norm) >= 12 and not is_generic_fallback_prompt(prompt_norm) and qtype != 'unknown' else ''
                if not fingerprints and not prompt_norm_lookup and not is_table_query:
                    continue
                course = q.get('course') or {}
                course_id = str(course.get('courseId') or '').strip() if isinstance(course, dict) else ''
                missing_items.append({
                    'questionKey': qk,
                    'questionType': qtype,
                    'isTableQuery': is_table_query,
                    'promptRaw': prompt_raw,
                    'answersRaw': answers_raw,
                    'fingerprints': fingerprints,
                    'promptNorm': prompt_norm_lookup,
                    'courseId': course_id,
                    'hadExactIncorrect': bool(entry['incorrectAnswers']),
                })

            if not missing_items:
                return result

            all_fps = list(dict.fromkeys(fp for item in missing_items for fp in item['fingerprints']))
            all_prompts = list(dict.fromkeys(item['promptNorm'] for item in missing_items if item['promptNorm']))

            same_test_candidates: list[Any] = []
            if all_fps or all_prompts:
                with self._sql_timer("same_test_candidates"):
                    same_test_candidates = await conn.fetch(
                        """
                        SELECT q.test_key,
                               q.question_key,
                               q.question_type,
                               q.question_fingerprint,
                               q.prompt_norm,
                               q.completed_count,
                               COALESCE(SUM(a.verified_count), 0) AS verified_sum,
                               COALESCE(SUM(a.incorrect_count), 0) AS incorrect_sum,
                               COALESCE(SUM(a.fallback_count), 0) AS fallback_sum,
                               q.updated_at
                        FROM (
                            (SELECT * FROM openedu_v2_questions WHERE test_key = $1 AND question_fingerprint != '' AND question_fingerprint = ANY($2::text[]) ORDER BY completed_count DESC, updated_at DESC LIMIT 250)
                            UNION ALL
                            (SELECT * FROM openedu_v2_questions WHERE test_key = $1 AND prompt_norm != '' AND md5(prompt_norm) = ANY($4::text[]) AND prompt_norm = ANY($3::text[]) AND NOT (question_fingerprint != '' AND question_fingerprint = ANY($2::text[])) ORDER BY completed_count DESC, updated_at DESC LIMIT 250)
                        ) q
                        JOIN openedu_v2_answers a ON a.test_key = q.test_key AND a.question_key = q.question_key
                        GROUP BY q.test_key, q.question_key, q.question_type, q.question_fingerprint, q.prompt_norm, q.completed_count, q.updated_at
                        HAVING COALESCE(SUM(a.verified_count + a.incorrect_count + a.fallback_count), 0) > 0
                        """,
                        test_key,
                        all_fps,
                        all_prompts,
                        [hashlib.md5(p.encode()).hexdigest() for p in all_prompts],
                    )

            with self._sql_timer("Stage B", candidates=len(same_test_candidates)):
                candidate_stats, candidate_orders = await self._fetch_v2_stats_for_pairs(
                    conn, [(c['test_key'], c['question_key']) for c in same_test_candidates]
                )

            previews = {}

            def _pick_best_candidate(
                item: dict[str, Any],
                candidates: list[Any],
                *,
                exclude_same_pair: bool,
            ) -> Any | None:
                fp_set = set(item['fingerprints'])
                pnorm = item['promptNorm']
                best = None
                best_rank = None
                for cand in candidates:
                    if exclude_same_pair and cand['test_key'] == test_key and cand['question_key'] == item['questionKey']:
                        continue
                    fp_hit = bool(fp_set and cand['question_fingerprint'] in fp_set)
                    prompt_hit = bool(pnorm and cand['prompt_norm'] == pnorm)
                    if not fp_hit and not prompt_hit:
                        continue
                    if not fallback_types_compatible(item['questionType'], str(self._row_get(cand, 'question_type', '') or 'unknown'), fp_hit):
                        continue
                    pair = (cand['test_key'], cand['question_key'])
                    kind = str(self._row_get(cand, 'question_type', '') or item['questionType'])
                    if (pair, kind) not in previews:
                        previews[pair, kind] = self._build_v2_stats_entry(
                            int(cand['completed_count'] or 0), candidate_stats.get(pair, []),
                            candidate_orders.get(pair), question_type=kind,
                        )
                    preview = previews[pair, kind]
                    if not fallback_answers_compatible(item, preview):
                        continue
                    rank = (
                        1 if fp_hit else 0,
                        1 if int(cand['verified_sum'] or 0) > 0 else 0,
                        int(cand['verified_sum'] or 0),
                        int(cand['completed_count'] or 0),
                        int(cand['fallback_sum'] or 0),
                    )
                    if best_rank is None or rank > best_rank:
                        best_rank = rank
                        best = cand
                return best

            fingerprint_matches: dict[str, tuple[dict[str, Any], Any]] = {}
            still_missing: list[dict[str, Any]] = []
            for item in missing_items:
                await asyncio.sleep(0)
                best = _pick_best_candidate(item, same_test_candidates, exclude_same_pair=True)
                if best is not None:
                    fingerprint_matches[item['questionKey']] = (item, best)
                else:
                    still_missing.append(item)

            if fingerprint_matches:
                stats_by_pair, order_by_pair = candidate_stats, candidate_orders
                for qk, (item, matched) in fingerprint_matches.items():
                    pair = (matched['test_key'], matched['question_key'])
                    cand_entry = self._build_v2_stats_entry(
                        int(matched['completed_count'] or 0),
                        stats_by_pair.get(pair, []),
                        order_by_pair.get(pair),
                        match_source='fingerprint',
                        question_type=str(self._row_get(matched, 'question_type', '') or item['questionType']),
                        extra={'matchedQuestionKey': matched['question_key'], 'matchedBy': 'question_fingerprint' if matched['question_fingerprint'] in item['fingerprints'] else 'prompt_fallback'},
                    )
                    if fallback_answers_compatible(item, cand_entry) and (cand_entry['verifiedAnswers'] or cand_entry['fallbackAnswers'] or (cand_entry['incorrectAnswers'] and not item['hadExactIncorrect'])):
                        result[qk] = cand_entry
                        if matched['test_key'] == test_key:
                            matched_same_test_question_keys.add(matched['question_key'])
                    else:
                        still_missing.append(item)

            default_course_id = ''
            course_id_loaded = False

            async def _get_default_course_id() -> str:
                nonlocal default_course_id, course_id_loaded
                if not course_id_loaded:
                    default_course_id = str(
                        await conn.fetchval(
                            "SELECT course_id FROM openedu_v2_tests WHERE test_key = $1",
                            test_key,
                        )
                        or ''
                    ).strip()
                    course_id_loaded = True
                return default_course_id

            if still_missing:
                if any(not item['courseId'] for item in still_missing):
                    await _get_default_course_id()
                course_missing = []
                for item in still_missing:
                    cid = item['courseId'] or default_course_id
                    if cid and (item['fingerprints'] or item['promptNorm']):
                        course_missing.append({**item, 'courseId': cid})

                if course_missing:
                    course_ids = list(dict.fromkeys(item['courseId'] for item in course_missing))
                    rem_fps = list(dict.fromkeys(fp for item in course_missing for fp in item['fingerprints']))
                    rem_prompts = list(dict.fromkeys(item['promptNorm'] for item in course_missing if item['promptNorm']))
                    course_candidates: list[Any] = []
                    if rem_fps or rem_prompts:
                        with self._sql_timer("course_candidates"):
                            course_candidates = await conn.fetch(
                                """
                                SELECT q.course_id,
                                       q.test_key,
                                       q.question_key,
                                       q.question_type,
                                       q.question_fingerprint,
                                       q.prompt_norm,
                                       q.completed_count,
                                       COALESCE(SUM(a.verified_count), 0) AS verified_sum,
                                       COALESCE(SUM(a.incorrect_count), 0) AS incorrect_sum,
                                       COALESCE(SUM(a.fallback_count), 0) AS fallback_sum,
                                       q.updated_at
                                FROM (
                            (SELECT * FROM openedu_v2_questions WHERE course_id = ANY($1::text[]) AND course_id != '' AND question_fingerprint != '' AND question_fingerprint = ANY($2::text[]) ORDER BY completed_count DESC, updated_at DESC LIMIT 250)
                            UNION ALL
                            (SELECT * FROM openedu_v2_questions WHERE course_id = ANY($1::text[]) AND course_id != '' AND prompt_norm != '' AND md5(prompt_norm) = ANY($4::text[]) AND prompt_norm = ANY($3::text[]) AND NOT (question_fingerprint != '' AND question_fingerprint = ANY($2::text[])) ORDER BY completed_count DESC, updated_at DESC LIMIT 250)
                        ) q
                        JOIN openedu_v2_answers a ON a.test_key = q.test_key AND a.question_key = q.question_key
                                GROUP BY q.course_id, q.test_key, q.question_key, q.question_type, q.question_fingerprint, q.prompt_norm, q.completed_count, q.updated_at
                                HAVING COALESCE(SUM(a.verified_count + a.incorrect_count + a.fallback_count), 0) > 0
                                """,
                                course_ids,
                                rem_fps,
                                rem_prompts,
                                [hashlib.md5(p.encode()).hexdigest() for p in rem_prompts],
                            )
                    with self._sql_timer("Stage B course_candidates", candidates=len(course_candidates)):
                        more_stats, more_orders = await self._fetch_v2_stats_for_pairs(
                            conn, [(c['test_key'], c['question_key']) for c in course_candidates]
                        )
                    previews.clear()
                    candidate_stats.update(more_stats)
                    candidate_orders.update(more_orders)
                    candidates_by_course: dict[str, list[Any]] = {}
                    for cand in course_candidates:
                        candidates_by_course.setdefault(cand['course_id'], []).append(cand)

                    course_matches: dict[str, tuple[dict[str, Any], Any]] = {}
                    for item in course_missing:
                        await asyncio.sleep(0)
                        best = _pick_best_candidate(
                            item,
                            candidates_by_course.get(item['courseId'], []),
                            exclude_same_pair=True,
                        )
                        if best is not None:
                            course_matches[item['questionKey']] = (item, best)

                    if course_matches:
                        stats_by_pair, order_by_pair = candidate_stats, candidate_orders
                        resolved_qks: set[str] = set()
                        for qk, (item, matched) in course_matches.items():
                            pair = (matched['test_key'], matched['question_key'])
                            cand_entry = self._build_v2_stats_entry(
                                int(matched['completed_count'] or 0),
                                stats_by_pair.get(pair, []),
                                order_by_pair.get(pair),
                                match_source='course_fallback',
                                question_type=str(self._row_get(matched, 'question_type', '') or item['questionType']),
                                extra={
                                    'matchedQuestionKey': matched['question_key'],
                                    'matchedTestKey': matched['test_key'],
                                    'matchedBy': 'question_fingerprint' if matched['question_fingerprint'] in item['fingerprints'] else 'course_prompt_fallback',
                                },
                            )
                            if fallback_answers_compatible(item, cand_entry) and (cand_entry['verifiedAnswers'] or cand_entry['fallbackAnswers'] or (cand_entry['incorrectAnswers'] and not item['hadExactIncorrect'])):
                                result[qk] = cand_entry
                                resolved_qks.add(qk)
                        still_missing = [item for item in still_missing if item['questionKey'] not in resolved_qks]

            # Smart cell-label fallback for drag_table / matching_table questions still missing answers.
            table_missing = [item for item in still_missing if item.get('isTableQuery')]
            if table_missing:
                same_test_table_candidates = await conn.fetch(
                    """
                    SELECT q.test_key,
                           q.question_key,
                           q.question_type,
                           q.prompt,
                           q.prompt_norm,
                           q.completed_count,
                           COALESCE(SUM(a.verified_count), 0) AS verified_sum,
                           COALESCE(SUM(a.fallback_count), 0) AS fallback_sum,
                           ARRAY_AGG(a.answer_text ORDER BY a.verified_count DESC, a.fallback_count DESC, a.answer_key ASC)
                               FILTER (WHERE a.answer_text != '' AND (a.verified_count > 0 OR a.fallback_count > 0)) AS answer_texts,
                           q.updated_at
                    FROM openedu_v2_questions q
                    JOIN openedu_v2_answers a
                        ON a.test_key = q.test_key AND a.question_key = q.question_key
                    WHERE q.test_key = $1
                      AND q.question_type IN ('drag_table', 'matching_table')
                    GROUP BY q.test_key, q.question_key, q.question_type, q.prompt, q.prompt_norm, q.completed_count, q.updated_at
                    HAVING COALESCE(SUM(a.verified_count + a.fallback_count), 0) > 0
                    ORDER BY COALESCE(SUM(a.verified_count), 0) DESC, q.completed_count DESC, q.updated_at DESC
                    LIMIT 50
                    """,
                    test_key,
                )

                same_test_table_matches: dict[str, tuple[dict[str, Any], Any]] = {}
                remaining_table_missing: list[dict[str, Any]] = []
                parsed_tables = {}
                for item in table_missing:
                    best = await asyncio.to_thread(
                        self._pick_best_table_label_candidate, item,
                        same_test_table_candidates,
                        exclude_test_key=test_key,
                        min_matched=2,
                        min_coverage=0.5,
                        allow_single_table_fallback=True,
                        total_table_queries_in_test=total_table_queries_in_test,
                        matched_question_keys_in_test=matched_same_test_question_keys,
                        parsed_candidates=parsed_tables,
                    )
                    if best is not None:
                        same_test_table_matches[item['questionKey']] = (item, best)
                        if best['test_key'] == test_key:
                            matched_same_test_question_keys.add(best['question_key'])
                    else:
                        remaining_table_missing.append(item)

                if same_test_table_matches:
                    pairs = [(m['test_key'], m['question_key']) for _, m in same_test_table_matches.values()]
                    stats_by_pair, order_by_pair = await self._fetch_v2_stats_for_pairs(conn, pairs)
                    for qk, (item, matched) in same_test_table_matches.items():
                        pair = (matched['test_key'], matched['question_key'])
                        cand_entry = self._build_v2_stats_entry(
                            int(matched['completed_count'] or 0),
                            stats_by_pair.get(pair, []),
                            order_by_pair.get(pair),
                            match_source='fingerprint',
                            question_type=str(self._row_get(matched, 'question_type', '') or item['questionType']),
                            extra={
                                'matchedQuestionKey': matched['question_key'],
                                'matchedBy': 'table_label_fallback',
                            },
                        )
                        if cand_entry['verifiedAnswers'] or cand_entry['fallbackAnswers']:
                            result[qk] = cand_entry
                        else:
                            remaining_table_missing.append(item)

                if remaining_table_missing:
                    if any(not item['courseId'] for item in remaining_table_missing):
                        await _get_default_course_id()
                    course_table_missing = []
                    for item in remaining_table_missing:
                        cid = item['courseId'] or default_course_id
                        if cid:
                            course_table_missing.append({**item, 'courseId': cid})

                    if course_table_missing:
                        course_ids = list(dict.fromkeys(item['courseId'] for item in course_table_missing))
                        course_table_candidates = await conn.fetch(
                            """
                            SELECT q.course_id,
                                   q.test_key,
                                   q.question_key,
                                   q.question_type,
                                   q.prompt,
                                   q.prompt_norm,
                                   q.completed_count,
                                   COALESCE(SUM(a.verified_count), 0) AS verified_sum,
                                   COALESCE(SUM(a.fallback_count), 0) AS fallback_sum,
                                   ARRAY_AGG(a.answer_text ORDER BY a.verified_count DESC, a.fallback_count DESC, a.answer_key ASC)
                                       FILTER (WHERE a.answer_text != '' AND (a.verified_count > 0 OR a.fallback_count > 0)) AS answer_texts,
                                   q.updated_at
                            FROM (SELECT * FROM openedu_v2_questions WHERE course_id = ANY($1::text[]) AND course_id != '' AND completed_count > 0 AND question_type IN ('drag_table', 'matching_table') ORDER BY completed_count DESC LIMIT 200) q
                            JOIN openedu_v2_answers a
                                ON a.test_key = q.test_key AND a.question_key = q.question_key
                            WHERE q.course_id = ANY($1::text[])
                              AND q.question_type IN ('drag_table', 'matching_table')
                            GROUP BY q.course_id, q.test_key, q.question_key, q.question_type, q.prompt, q.prompt_norm, q.completed_count, q.updated_at
                            HAVING COALESCE(SUM(a.verified_count + a.fallback_count), 0) > 0
                            ORDER BY COALESCE(SUM(a.verified_count), 0) DESC, q.completed_count DESC, q.updated_at DESC
                            LIMIT 200
                            """,
                            course_ids,
                        )
                        table_cands_by_course: dict[str, list[Any]] = {}
                        for cand in course_table_candidates:
                            table_cands_by_course.setdefault(cand['course_id'], []).append(cand)

                        course_table_matches: dict[str, tuple[dict[str, Any], Any]] = {}
                        parsed_tables = {}
                        for item in course_table_missing:
                            best = await asyncio.to_thread(
                                self._pick_best_table_label_candidate, item,
                                table_cands_by_course.get(item['courseId'], []),
                                exclude_test_key=test_key,
                                min_matched=3,
                                min_coverage=0.70,
                                allow_single_table_fallback=False,
                                parsed_candidates=parsed_tables,
                            )
                            if best is not None:
                                course_table_matches[item['questionKey']] = (item, best)

                        if course_table_matches:
                            pairs = [(m['test_key'], m['question_key']) for _, m in course_table_matches.values()]
                            stats_by_pair, order_by_pair = await self._fetch_v2_stats_for_pairs(conn, pairs)
                            for qk, (item, matched) in course_table_matches.items():
                                pair = (matched['test_key'], matched['question_key'])
                                cand_entry = self._build_v2_stats_entry(
                                    int(matched['completed_count'] or 0),
                                    stats_by_pair.get(pair, []),
                                    order_by_pair.get(pair),
                                    match_source='course_fallback',
                                    question_type=str(self._row_get(matched, 'question_type', '') or item['questionType']),
                                    extra={
                                        'matchedQuestionKey': matched['question_key'],
                                        'matchedTestKey': matched['test_key'],
                                        'matchedBy': 'table_label_course_fallback',
                                    },
                                )
                                if cand_entry['verifiedAnswers'] or cand_entry['fallbackAnswers']:
                                    result[qk] = cand_entry

        return result

    async def record_v2_query_metrics(
        self,
        test_key: str,
        questions: list[dict[str, Any]],
        stats: dict[str, Any],
        user_id: int | None = None,
    ) -> None:
        if self.pool is None:
            return
        buckets: dict[tuple[str, str], dict[str, int]] = {}
        fallback_course_id = ''

        items_to_measure: list[tuple[str, str, str, int]] = []
        if questions:
            for q in questions:
                if not isinstance(q, dict):
                    continue
                qk = str(q.get('questionKey') or '').strip()
                if not qk:
                    continue
                course = q.get('course') or {}
                cid = str(course.get('courseId') or '').strip() if isinstance(course, dict) else ''
                qtype = str(q.get('questionType') or 'unknown').strip().lower() or 'unknown'
                answers_len = int(q.get('rawAnswersLen') or len(q.get('answers') or []))
                items_to_measure.append((qk, cid, qtype, answers_len))
        else:
            for qk in stats.keys():
                items_to_measure.append((str(qk), '', 'unknown', 0))

        async with self.pool.acquire() as conn:
            if any(not cid for _, cid, _, _ in items_to_measure):
                fallback_course_id = str(
                    await conn.fetchval(
                        "SELECT course_id FROM openedu_v2_tests WHERE test_key = $1",
                        test_key,
                    )
                    or ''
                ).strip()

            for qk, cid, qtype, answers_len in items_to_measure:
                resolved_cid = cid or fallback_course_id
                entry = stats.get(qk) or {}
                has_verified = bool(entry.get('verifiedAnswers'))
                has_fallback = bool(entry.get('fallbackAnswers'))
                has_incorrect = bool(entry.get('incorrectAnswers'))
                key = (resolved_cid, qtype)
                bucket = buckets.setdefault(
                    key,
                    {
                        'queries_total': 0,
                        'verified_hits': 0,
                        'fallback_hits': 0,
                        'incorrect_only_hits': 0,
                        'misses': 0,
                        'max_answers_len': 0,
                    },
                )
                bucket['queries_total'] += 1
                if has_verified:
                    bucket['verified_hits'] += 1
                elif has_fallback:
                    bucket['fallback_hits'] += 1
                elif has_incorrect:
                    bucket['incorrect_only_hits'] += 1
                else:
                    bucket['misses'] += 1
                if answers_len > bucket['max_answers_len']:
                    bucket['max_answers_len'] = answers_len

            for (cid, qtype), counts in sorted(buckets.items()):
                await conn.execute(
                    """
                    INSERT INTO openedu_v2_query_metrics_daily
                        (metric_date, course_id, question_type, queries_total, verified_hits,
                         fallback_hits, incorrect_only_hits, misses, max_answers_len, updated_at)
                    VALUES (CURRENT_DATE, $1, $2, $3, $4, $5, $6, $7, $8, NOW())
                    ON CONFLICT (metric_date, course_id, question_type)
                    DO UPDATE SET queries_total = openedu_v2_query_metrics_daily.queries_total + EXCLUDED.queries_total,
                                  verified_hits = openedu_v2_query_metrics_daily.verified_hits + EXCLUDED.verified_hits,
                                  fallback_hits = openedu_v2_query_metrics_daily.fallback_hits + EXCLUDED.fallback_hits,
                                  incorrect_only_hits = openedu_v2_query_metrics_daily.incorrect_only_hits + EXCLUDED.incorrect_only_hits,
                                  misses = openedu_v2_query_metrics_daily.misses + EXCLUDED.misses,
                                  max_answers_len = GREATEST(openedu_v2_query_metrics_daily.max_answers_len, EXCLUDED.max_answers_len),
                                  updated_at = NOW()
                    """,
                    cid,
                    qtype,
                    counts['queries_total'],
                    counts['verified_hits'],
                    counts['fallback_hits'],
                    counts['incorrect_only_hits'],
                    counts['misses'],
                    counts['max_answers_len'],
                )

            if user_id is not None:
                await conn.execute(
                    """
                    INSERT INTO user_daily_activity
                        (activity_date, user_id, queries_count, attempts_count, verified_contributions, updated_at)
                    VALUES (CURRENT_DATE, $1, 1, 0, 0, NOW())
                    ON CONFLICT (activity_date, user_id)
                    DO UPDATE SET queries_count = user_daily_activity.queries_count + 1,
                                  updated_at = NOW()
                    """,
                    user_id,
                )

    async def record_api_error_metric(
        self,
        endpoint: str,
        status_code: int,
        error_type: str = '',
    ) -> None:
        if self.pool is None:
            return
        clean_endpoint = str(endpoint or '')[:160]
        clean_error_type = str(error_type or '')[:96]
        try:
            async with self.pool.acquire(timeout=0.25) as conn:
                await conn.execute(
                    """
                    INSERT INTO api_error_metrics_daily
                        (metric_date, endpoint, status_code, error_type, count, updated_at)
                    VALUES (CURRENT_DATE, $1, $2, $3, 1, NOW())
                    ON CONFLICT (metric_date, endpoint, status_code, error_type)
                    DO UPDATE SET count = api_error_metrics_daily.count + 1,
                                  updated_at = NOW()
                    """,
                    clean_endpoint,
                    int(status_code),
                    clean_error_type,
                    timeout=0.5,
                )
        except Exception as exc:
            logger.debug('Failed to record api error metric: %s', exc)

    async def write_client_log_v2(self, payload: dict[str, Any], user_id: int | None = None) -> None:
        assert self.pool is not None
        payload = sanitize_log(payload)
        client = payload.get('client') or {}
        system = payload.get('system') or {}
        async with self.pool.acquire() as conn:
            await self._touch_user_client_meta(conn, user_id, client)
            await conn.execute(
                """
                INSERT INTO client_logs
                    (user_id, kind, severity, platform, extension_version, build_id, parser_version, scope, url, payload, system)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb)
                """,
                user_id,
                str(payload.get('kind') or ''),
                str(payload.get('severity') or 'error'),
                str(client.get('platform') or ''),
                str(client.get('extensionVersion') or ''),
                str(client.get('buildId') or ''),
                str(client.get('parserVersion') or ''),
                str(system.get('scope') or ''),
                str(system.get('url') or ''),
                self._safe_json(payload.get('payload') or {}),
                self._safe_json(system),
            )

    async def record_extension_event(self, payload: dict[str, Any]) -> None:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO extension_event_counters
                    (event_date, event_name, extension_version, build_id, channel, platform, auth_mode, count, updated_at)
                VALUES
                    (CURRENT_DATE, $1, $2, $3, $4, $5, $6, 1, NOW())
                ON CONFLICT (event_date, event_name, extension_version, build_id, channel, platform, auth_mode)
                DO UPDATE SET count = extension_event_counters.count + 1,
                              updated_at = NOW()
                """,
                str(payload.get('eventName') or ''),
                str(payload.get('extensionVersion') or ''),
                str(payload.get('buildId') or ''),
                str(payload.get('channel') or ''),
                str(payload.get('platform') or ''),
                str(payload.get('authMode') or ''),
            )

    @staticmethod
    def _parse_json_obj(value: Any) -> dict[str, Any]:
        if isinstance(value, dict):
            return value
        if isinstance(value, str) and value.strip():
            try:
                parsed = json.loads(value)
                if isinstance(parsed, dict):
                    return parsed
            except (TypeError, ValueError):
                return {}
        return {}

    async def upsert_openedu_v2_unknown_tasks(
        self,
        items: list[dict[str, Any]],
        *,
        user_id: int | None = None,
        client: dict[str, Any] | None = None,
    ) -> dict[str, int]:
        assert self.pool is not None
        if not items:
            return {'accepted': 0}

        prepared = [
            prepare_unknown_task_record(item, user_id=user_id, client=client)
            for item in items[:20]
            if isinstance(item, dict)
        ]
        if not prepared:
            return {'accepted': 0}

        async with self.pool.acquire() as conn:
            if client:
                await self._touch_user_client_meta(conn, user_id, client)
            async with conn.transaction():
                for rec in prepared:
                    await conn.execute(
                        """
                        INSERT INTO openedu_v2_unknown_tasks (
                            structure_hash, platform, course_id, vertical_id, test_key,
                            block_type, reason, parser_version, extension_version,
                            sample_url, prompt_preview, sanitized_dom, structure_summary,
                            occurrence_count, status, last_user_id, first_seen_at, last_seen_at
                        )
                        VALUES (
                            $1, $2, $3, $4, $5,
                            $6, $7, $8, $9,
                            $10, $11, $12, $13::jsonb,
                            1, 'new', $14, NOW(), NOW()
                        )
                        ON CONFLICT (structure_hash)
                        DO UPDATE SET
                            occurrence_count = openedu_v2_unknown_tasks.occurrence_count + 1,
                            last_seen_at = NOW(),
                            last_user_id = COALESCE(EXCLUDED.last_user_id, openedu_v2_unknown_tasks.last_user_id),
                            platform = CASE WHEN EXCLUDED.platform != '' THEN EXCLUDED.platform ELSE openedu_v2_unknown_tasks.platform END,
                            course_id = CASE WHEN EXCLUDED.course_id != '' THEN EXCLUDED.course_id ELSE openedu_v2_unknown_tasks.course_id END,
                            vertical_id = CASE WHEN EXCLUDED.vertical_id != '' THEN EXCLUDED.vertical_id ELSE openedu_v2_unknown_tasks.vertical_id END,
                            test_key = CASE WHEN EXCLUDED.test_key != '' THEN EXCLUDED.test_key ELSE openedu_v2_unknown_tasks.test_key END,
                            block_type = CASE WHEN EXCLUDED.block_type != '' THEN EXCLUDED.block_type ELSE openedu_v2_unknown_tasks.block_type END,
                            reason = CASE WHEN EXCLUDED.reason != '' AND EXCLUDED.reason != 'unknown' THEN EXCLUDED.reason ELSE openedu_v2_unknown_tasks.reason END,
                            parser_version = CASE WHEN EXCLUDED.parser_version != '' THEN EXCLUDED.parser_version ELSE openedu_v2_unknown_tasks.parser_version END,
                            extension_version = CASE WHEN EXCLUDED.extension_version != '' THEN EXCLUDED.extension_version ELSE openedu_v2_unknown_tasks.extension_version END,
                            sample_url = CASE WHEN EXCLUDED.sample_url != '' THEN EXCLUDED.sample_url ELSE openedu_v2_unknown_tasks.sample_url END,
                            prompt_preview = CASE WHEN EXCLUDED.prompt_preview != '' THEN EXCLUDED.prompt_preview ELSE openedu_v2_unknown_tasks.prompt_preview END,
                            sanitized_dom = CASE WHEN EXCLUDED.sanitized_dom != '' THEN EXCLUDED.sanitized_dom ELSE openedu_v2_unknown_tasks.sanitized_dom END,
                            structure_summary = CASE WHEN EXCLUDED.structure_summary != '{}'::jsonb THEN EXCLUDED.structure_summary ELSE openedu_v2_unknown_tasks.structure_summary END
                        """,
                        rec['structure_hash'],
                        rec['platform'],
                        rec['course_id'],
                        rec['vertical_id'],
                        rec['test_key'],
                        rec['block_type'],
                        rec['reason'],
                        rec['parser_version'],
                        rec['extension_version'],
                        rec['sample_url'],
                        rec['prompt_preview'],
                        rec['sanitized_dom'],
                        rec['structure_summary_json'],
                        rec['last_user_id'],
                    )
        return {'accepted': len(prepared)}

    async def get_openedu_runtime_rules(self) -> dict[str, Any]:
        default_rules = get_default_runtime_rules()
        if self.pool is None:
            return {
                'rulesVersion': 1,
                'updatedAt': None,
                'updatedBy': 'system',
                'rules': default_rules,
            }
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT rules_version, rules_json, updated_at, updated_by
                FROM openedu_runtime_rules
                WHERE id = 1
                """
            )
        if not row:
            return {
                'rulesVersion': 1,
                'updatedAt': None,
                'updatedBy': 'system',
                'rules': default_rules,
            }
        raw_rules = self._parse_json_obj(row.get('rules_json'))
        try:
            validated_rules = validate_runtime_rules(raw_rules) if raw_rules else default_rules
        except Exception:
            logger.warning('Stored openedu_runtime_rules failed validation; falling back to defaults')
            validated_rules = default_rules
        updated_at = row.get('updated_at')
        updated_at_iso = (
            updated_at.isoformat().replace('+00:00', 'Z')
            if hasattr(updated_at, 'isoformat')
            else (str(updated_at) if updated_at else None)
        )
        return {
            'rulesVersion': int(row.get('rules_version') or 1),
            'updatedAt': updated_at_iso,
            'updatedBy': str(row.get('updated_by') or 'system'),
            'rules': validated_rules,
        }

    async def update_openedu_runtime_rules(
        self,
        rules: dict[str, Any],
        *,
        updated_by: str = 'admin',
    ) -> dict[str, Any]:
        assert self.pool is not None
        validated = validate_runtime_rules(rules)
        clean_actor = str(updated_by or 'admin').strip()[:64] or 'admin'
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                INSERT INTO openedu_runtime_rules (id, rules_version, rules_json, updated_at, updated_by)
                VALUES (1, 1, $1::jsonb, NOW(), $2)
                ON CONFLICT (id)
                DO UPDATE SET rules_version = openedu_runtime_rules.rules_version + 1,
                              rules_json = EXCLUDED.rules_json,
                              updated_at = NOW(),
                              updated_by = EXCLUDED.updated_by
                RETURNING rules_version, rules_json, updated_at, updated_by
                """,
                self._safe_json(validated),
                clean_actor,
            )
        updated_at = row.get('updated_at') if row else None
        updated_at_iso = (
            updated_at.isoformat().replace('+00:00', 'Z')
            if hasattr(updated_at, 'isoformat')
            else (str(updated_at) if updated_at else None)
        )
        return {
            'rulesVersion': int(row.get('rules_version') or 1) if row else 1,
            'updatedAt': updated_at_iso,
            'updatedBy': str(row.get('updated_by') or clean_actor) if row else clean_actor,
            'rules': validated,
        }

    async def record_openedu_v2_apply_events(
        self,
        items: list[dict[str, Any]],
        *,
        user_id: int | None = None,
        client: dict[str, Any] | None = None,
    ) -> dict[str, int]:
        assert self.pool is not None
        if not items:
            return {'accepted': 0}

        buckets: dict[tuple[str, str, str, str], dict[str, int]] = {}
        diagnostics = {}
        accepted = 0
        for item in items[:50]:
            if not isinstance(item, dict):
                continue
            course_id = str(item.get('courseId') or '').strip()[:256]
            question_type = str(item.get('questionType') or 'unknown').strip().lower()[:96] or 'unknown'
            match_source = str(item.get('matchSource') or 'exact').strip().lower()[:64] or 'exact'
            apply_mode = str(item.get('applyMode') or 'manual').strip().lower()
            if apply_mode not in {'manual', 'auto'}:
                apply_mode = 'manual'
            status_val = str(item.get('status') or 'failed').strip().lower()
            if status_val not in {'full', 'partial', 'failed'}:
                status_val = 'failed'

            key = (course_id, question_type, match_source, apply_mode)
            bucket = buckets.setdefault(
                key,
                {
                    'attempts_count': 0,
                    'full_success_count': 0,
                    'partial_count': 0,
                    'failed_count': 0,
                },
            )
            bucket['attempts_count'] += 1
            if status_val == 'full':
                bucket['full_success_count'] += 1
            elif status_val == 'partial':
                bucket['partial_count'] += 1
            else:
                bucket['failed_count'] += 1
            version = str(item.get('extensionVersion') or (client or {}).get('extensionVersion') or '').strip()[:32]
            reason = re.sub(r'[^a-z0-9]+', '_', str(item.get('failureReason') or '').strip().lower()).strip('_')[:64]
            diag_key = (version, question_type, match_source, status_val, reason)
            diagnostics[diag_key] = diagnostics.get(diag_key, 0) + 1
            accepted += 1

        if not buckets:
            return {'accepted': 0}

        async with self.pool.acquire() as conn:
            if client:
                await self._touch_user_client_meta(conn, user_id, client)
            async with conn.transaction():
                for (course_id, question_type, match_source, apply_mode), counts in sorted(buckets.items()):
                    await conn.execute(
                        """
                        INSERT INTO openedu_v2_apply_metrics_daily (
                            metric_date, course_id, question_type, match_source, apply_mode,
                            attempts_count, full_success_count, partial_count, failed_count
                        )
                        VALUES (CURRENT_DATE, $1, $2, $3, $4, $5, $6, $7, $8)
                        ON CONFLICT (metric_date, course_id, question_type, match_source, apply_mode)
                        DO UPDATE SET
                            attempts_count = openedu_v2_apply_metrics_daily.attempts_count + EXCLUDED.attempts_count,
                            full_success_count = openedu_v2_apply_metrics_daily.full_success_count + EXCLUDED.full_success_count,
                            partial_count = openedu_v2_apply_metrics_daily.partial_count + EXCLUDED.partial_count,
                            failed_count = openedu_v2_apply_metrics_daily.failed_count + EXCLUDED.failed_count
                        """,
                        course_id,
                        question_type,
                        match_source,
                        apply_mode,
                        counts['attempts_count'],
                        counts['full_success_count'],
                        counts['partial_count'],
                        counts['failed_count'],
                    )
                for key, count in sorted(diagnostics.items()):
                    await conn.execute(
                        """INSERT INTO openedu_v2_apply_diagnostics_daily
                        (metric_date, extension_version, question_type, match_source, status, failure_reason, events_count)
                        VALUES (CURRENT_DATE, $1, $2, $3, $4, $5, $6)
                        ON CONFLICT (metric_date, extension_version, question_type, match_source, status, failure_reason)
                        DO UPDATE SET events_count = openedu_v2_apply_diagnostics_daily.events_count + EXCLUDED.events_count,
                                      updated_at = NOW()""", key[0], key[1], key[2], key[3], key[4], count)
        return {'accepted': accepted}

    async def get_user_public_stats(self, user_id: int | None) -> dict[str, Any]:
        assert self.pool is not None
        if user_id is None:
            return {'tests': 0, 'courses': 0, 'questions': 0, 'completions': 0, 'attempts': 0}
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT
                    COUNT(DISTINCT ps.test_key) AS tests,
                    COUNT(DISTINCT q.course_id) FILTER (WHERE q.course_id != '') AS courses,
                    COUNT(*) AS questions,
                    COUNT(*) FILTER (WHERE ps.is_correct) AS completions,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE user_id = $1) AS attempts
                FROM openedu_v2_participant_question_state ps
                LEFT JOIN openedu_v2_questions q
                    ON q.test_key = ps.test_key
                    AND q.question_key = ps.question_key
                WHERE ps.user_id = $1
                """,
                user_id,
            )
        return {
            'tests': int(row['tests'] or 0) if row else 0,
            'courses': int(row['courses'] or 0) if row else 0,
            'questions': int(row['questions'] or 0) if row else 0,
            'completions': int(row['completions'] or 0) if row else 0,
            'attempts': int(row['attempts'] or 0) if row else 0,
        }

    # ── Stats query ────────────────────────────────────────────────

    async def query_openedu_stats(self, test_key: str, question_keys: list[str]) -> dict[str, Any]:
        assert self.pool is not None
        if not question_keys:
            return {}

        async with self.pool.acquire() as conn:
            question_rows = await conn.fetch(
                "SELECT question_key, completed_count FROM openedu_questions WHERE test_key = $1 AND question_key = ANY($2::text[])",
                test_key, question_keys,
            )
            stat_rows = await conn.fetch(
                """
                SELECT question_key, answer_key, answer_text, verified_count, incorrect_count, fallback_count
                FROM openedu_answer_stats
                WHERE test_key = $1 AND question_key = ANY($2::text[])
                ORDER BY question_key, verified_count DESC, incorrect_count DESC, fallback_count DESC
                """,
                test_key, question_keys,
            )

        completed_map = {row['question_key']: int(row['completed_count']) for row in question_rows}
        result: dict[str, Any] = {}
        for qk in question_keys:
            result[qk] = {'completedCount': completed_map.get(qk, 0), 'verifiedAnswers': [], 'incorrectAnswers': [], 'fallbackAnswers': []}

        for row in stat_rows:
            entry = result.get(row['question_key'])
            if not entry:
                continue
            v = int(row['verified_count'])
            i = int(row['incorrect_count'])
            f = int(row['fallback_count'])
            if v > 0:
                entry['verifiedAnswers'].append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': v})
            if i > 0:
                entry['incorrectAnswers'].append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': i})
            if f > 0:
                entry['fallbackAnswers'].append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': f})

        return result

    async def query_openedu_question_metadata(self, test_key: str, question_keys: list[str]) -> dict[str, dict[str, str]]:
        assert self.pool is not None
        if not question_keys:
            return {}

        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT question_key, prompt_norm, question_fingerprint
                FROM openedu_questions
                WHERE test_key = $1 AND question_key = ANY($2::text[])
                """,
                test_key,
                question_keys,
            )

        return {
            str(row['question_key']): {
                'promptNorm': str(row['prompt_norm'] or ''),
                'questionFingerprint': str(row['question_fingerprint'] or ''),
            }
            for row in rows
        }

    # ── Similar-question fallback ────────────────────────────────────

    async def find_question_stats_by_fingerprint(
        self, test_key: str, missing: list[dict[str, str]],
    ) -> dict[str, Any]:
        assert self.pool is not None
        if not missing:
            return {}

        original_keys = [m['questionKey'] for m in missing if m.get('questionKey')]
        fingerprints = [m['questionFingerprint'] for m in missing if m.get('questionFingerprint')]
        if not original_keys or not fingerprints or len(original_keys) != len(fingerprints):
            return {}

        async with self.pool.acquire() as conn:
            matched_rows = await conn.fetch(
                """
                SELECT DISTINCT ON (m.original_key)
                    m.original_key,
                    q.question_key AS matched_key,
                    q.completed_count
                FROM unnest($1::text[], $2::text[]) AS m(original_key, question_fingerprint)
                JOIN openedu_questions q
                    ON q.test_key = $3
                    AND q.question_fingerprint = m.question_fingerprint
                    AND q.question_fingerprint != ''
                    AND q.question_key LIKE 'q2_%'
                    AND q.question_key != m.original_key
                ORDER BY m.original_key, q.completed_count DESC
                """,
                original_keys,
                fingerprints,
                test_key,
            )
            if not matched_rows:
                return {}

            matched_map: dict[str, tuple[str, int]] = {}
            matched_keys: list[str] = []
            for row in matched_rows:
                matched_map[row['original_key']] = (row['matched_key'], int(row['completed_count']))
                matched_keys.append(row['matched_key'])

            stat_rows = await conn.fetch(
                """
                SELECT question_key, answer_key, answer_text, verified_count, incorrect_count, fallback_count
                FROM openedu_answer_stats
                WHERE test_key = $1 AND question_key = ANY($2::text[])
                ORDER BY question_key, verified_count DESC, incorrect_count DESC, fallback_count DESC
                """,
                test_key,
                matched_keys,
            )

        stats_by_matched: dict[str, list] = {}
        for row in stat_rows:
            stats_by_matched.setdefault(row['question_key'], []).append(row)

        result: dict[str, Any] = {}
        for original_key, (matched_key, completed_count) in matched_map.items():
            rows = stats_by_matched.get(matched_key, [])
            verified = []
            incorrect = []
            fallback = []
            for row in rows:
                v = int(row['verified_count'])
                i = int(row['incorrect_count'])
                f = int(row['fallback_count'])
                if v > 0:
                    verified.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': v})
                if i > 0:
                    incorrect.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': i})
                if f > 0:
                    fallback.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': f})

            if not verified and not incorrect and not fallback:
                continue

            result[original_key] = {
                'completedCount': completed_count,
                'verifiedAnswers': verified,
                'incorrectAnswers': incorrect,
                'fallbackAnswers': fallback,
                'similarMatch': False,
                'matchedBy': 'content',
                'matchedQuestionKey': matched_key,
            }

        return result

    async def find_similar_question_stats(
        self, test_key: str, missing: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """For questions with no exact stats, find best prompt match by answer overlap."""
        assert self.pool is not None
        if not missing:
            return {}

        prepared: list[dict[str, Any]] = []
        for item in missing:
            question_key = str(item.get('questionKey') or '').strip()
            prompt_norm = str(item.get('promptNorm') or '').strip()
            answer_norms_raw = item.get('answerNorms') or []
            answer_norms = sorted(
                {
                    str(a).strip()
                    for a in answer_norms_raw
                    if str(a).strip()
                }
            )
            if not question_key or not prompt_norm or not answer_norms:
                continue
            prepared.append(
                {
                    'questionKey': question_key,
                    'promptNorm': prompt_norm,
                    'answerNorms': answer_norms,
                }
            )

        if not prepared:
            return {}

        prompt_norms = [m['promptNorm'] for m in prepared]
        original_keys = [m['questionKey'] for m in prepared]
        answer_norms_by_original = {
            m['questionKey']: set(m['answerNorms'])
            for m in prepared
        }

        async with self.pool.acquire() as conn:
            candidate_rows = await conn.fetch(
                """
                SELECT
                    m.original_key,
                    q.question_key AS matched_key,
                    q.completed_count
                FROM unnest($1::text[], $2::text[]) AS m(original_key, prompt_norm)
                JOIN openedu_questions q
                    ON q.test_key = $3
                    AND q.prompt_norm = m.prompt_norm
                    AND q.prompt_norm != ''
                    AND q.question_key LIKE 'q2_%'
                    AND q.question_key != m.original_key
                ORDER BY m.original_key, q.completed_count DESC
                """,
                original_keys,
                prompt_norms,
                test_key,
            )

            if not candidate_rows:
                return {}

            candidate_keys = sorted({row['matched_key'] for row in candidate_rows})
            if not candidate_keys:
                return {}

            answer_rows = await conn.fetch(
                """
                SELECT question_key, answer_text
                FROM openedu_answer_stats
                WHERE test_key = $1 AND question_key = ANY($2::text[])
                """,
                test_key,
                candidate_keys,
            )

            stats_rows = await conn.fetch(
                """
                SELECT question_key, answer_key, answer_text, verified_count, incorrect_count, fallback_count
                FROM openedu_answer_stats
                WHERE test_key = $1 AND question_key = ANY($2::text[])
                ORDER BY question_key, verified_count DESC, incorrect_count DESC, fallback_count DESC
                """,
                test_key,
                candidate_keys,
            )

        answer_norms_by_candidate: dict[str, set[str]] = {}
        for row in answer_rows:
            answer_norm = normalize_answer_text(str(row['answer_text'] or ''))
            if not answer_norm:
                continue
            answer_norms_by_candidate.setdefault(row['question_key'], set()).add(answer_norm)

        best_match: dict[str, tuple[str, int, float]] = {}
        for row in candidate_rows:
            original_key = row['original_key']
            matched_key = row['matched_key']
            completed_count = int(row['completed_count'])

            original_norms = answer_norms_by_original.get(original_key, set())
            candidate_norms = answer_norms_by_candidate.get(matched_key, set())
            if not original_norms or not candidate_norms:
                continue

            overlap_count = len(original_norms & candidate_norms)
            if overlap_count <= 0:
                continue

            overlap_ratio = overlap_count / max(len(original_norms), 1)
            jaccard_ratio = overlap_count / max(len(original_norms | candidate_norms), 1)
            if overlap_ratio < 0.75 or jaccard_ratio < 0.6:
                continue

            current = best_match.get(original_key)
            candidate_tuple = (matched_key, completed_count, overlap_ratio)
            if current is None:
                best_match[original_key] = candidate_tuple
                continue

            _, current_completed, current_ratio = current
            if overlap_ratio > current_ratio or (overlap_ratio == current_ratio and completed_count > current_completed):
                best_match[original_key] = candidate_tuple

        if not best_match:
            return {}

        stats_by_matched: dict[str, list] = {}
        for row in stats_rows:
            stats_by_matched.setdefault(row['question_key'], []).append(row)

        result: dict[str, Any] = {}
        for original_key, (matched_key, completed_count, overlap_ratio) in best_match.items():
            rows = stats_by_matched.get(matched_key, [])
            verified = []
            incorrect = []
            fallback = []
            for row in rows:
                v = int(row['verified_count'])
                i = int(row['incorrect_count'])
                f = int(row['fallback_count'])
                if v > 0:
                    verified.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': v})
                if i > 0:
                    incorrect.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': i})
                if f > 0:
                    fallback.append({'answerKey': row['answer_key'], 'answerText': row['answer_text'], 'count': f})

            if not verified and not incorrect and not fallback:
                continue

            result[original_key] = {
                'completedCount': completed_count,
                'verifiedAnswers': verified,
                'incorrectAnswers': incorrect,
                'fallbackAnswers': fallback,
                'similarMatch': True,
                'matchedBy': 'similar',
                'matchedScore': round(overlap_ratio, 3),
                'matchedQuestionKey': matched_key,
            }

        return result

    # ── Logs (retired — no-op, kept for interface compat) ──────────

    async def write_log(self, kind: str, payload: dict[str, Any], system: dict[str, Any]) -> None:
        pass

    async def get_public_stats(self) -> dict[str, Any]:
        """One aggregate-only snapshot, using the two admin inventories' verification rules."""
        assert self.pool is not None
        async with self.pool.acquire(timeout=2) as conn:
            row = await conn.fetchrow(
                """
                WITH lms AS (
                    SELECT COUNT(*) AS questions,
                           COUNT(DISTINCT (platform, site_host, course_key)) AS courses,
                           COUNT(DISTINCT (platform, site_host, course_key, test_key)) AS tests
                    FROM lms_questions WHERE platform IN ('moodle', 'stepik')
                ), coverage AS (
                    SELECT (SUM(verified_hits) + SUM(fallback_hits)) /
                           NULLIF(SUM(queries_total), 0) AS rate
                    FROM openedu_v2_query_metrics_daily
                    WHERE metric_date BETWEEN CURRENT_DATE - 6 AND CURRENT_DATE
                )
                SELECT (SELECT COALESCE(SUM(verified_count), 0) FROM openedu_v2_answers)
                       + (SELECT COUNT(*) FROM lms_answers a JOIN lms_questions q ON q.id = a.qid
                          WHERE q.platform IN ('moodle', 'stepik') AND a.verified > 0) AS verified_answers,
                       (SELECT COUNT(*) FROM openedu_v2_questions) + lms.questions AS questions,
                       (SELECT COUNT(*) FROM openedu_v2_courses) + lms.courses AS courses,
                       (SELECT COUNT(*) FROM openedu_v2_tests) + lms.tests AS tests,
                       CASE WHEN rate IS NOT NULL THEN LEAST(1, GREATEST(0, rate)) END AS coverage_rate_7d
                FROM lms CROSS JOIN coverage
                """
            )
        return dict(row)

    # ── Admin queries ──────────────────────────────────────────────

    async def get_admin_overview(self) -> dict[str, Any]:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            counters = await conn.fetchrow(
                """
                SELECT
                    (SELECT COUNT(*) FROM users) AS users_count,
                    (SELECT COUNT(*) FROM users WHERE last_active_at > NOW() - INTERVAL '24 hours') AS active_users_24h,
                    (SELECT COUNT(*) FROM users WHERE last_active_at > NOW() - INTERVAL '7 days') AS active_users_7d,
                    (SELECT COUNT(*) FROM openedu_tests) AS tests_count,
                    (SELECT COUNT(*) FROM openedu_questions) AS questions_count,
                    (SELECT COUNT(*) FROM openedu_attempts) AS attempts_count,
                    (SELECT COUNT(*) FROM openedu_attempts WHERE created_at > NOW() - INTERVAL '24 hours') AS attempts_24h,
                    (SELECT COALESCE(SUM(verified_count), 0) FROM openedu_answer_stats) AS verified_answers_count,
                    (SELECT COALESCE(SUM(incorrect_count), 0) FROM openedu_answer_stats) AS incorrect_answers_count,
                    (SELECT COALESCE(SUM(fallback_count), 0) FROM openedu_answer_stats) AS fallback_answers_count,
                    (SELECT COUNT(*) FROM openedu_v2_courses) AS v2_courses_count,
                    (SELECT COUNT(*) FROM openedu_v2_tests) AS v2_tests_count,
                    (SELECT COUNT(*) FROM openedu_v2_questions) AS v2_questions_count,
                    (SELECT COUNT(*) FROM openedu_v2_attempts) AS v2_attempts_count,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE created_at > NOW() - INTERVAL '24 hours') AS v2_attempts_24h,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE created_at > NOW() - INTERVAL '7 days') AS v2_attempts_7d,
                    (SELECT COALESCE(SUM(verified_count), 0) FROM openedu_v2_answers) AS v2_verified_answers_count,
                    (SELECT COALESCE(SUM(incorrect_count), 0) FROM openedu_v2_answers) AS v2_incorrect_answers_count,
                    (SELECT COALESCE(SUM(fallback_count), 0) FROM openedu_v2_answers) AS v2_fallback_answers_count,
                    (SELECT COUNT(*) FROM openedu_v2_parse_reports) AS v2_parse_reports_count,
                    (SELECT COALESCE(SUM(count), 0) FROM extension_event_counters WHERE event_name = 'extension_installed') AS extension_installs_count,
                    (SELECT COALESCE(SUM(count), 0) FROM extension_event_counters WHERE event_name = 'extension_installed' AND auth_mode IN ('anonymous', 'moodle-only')) AS anonymous_extension_installs_count,
                    (SELECT COALESCE(SUM(count), 0) FROM extension_event_counters WHERE event_name = 'moodle_only_enabled') AS moodle_only_count,
                    (SELECT COALESCE(SUM(count), 0) FROM extension_event_counters WHERE event_name = 'popup_opened' AND event_date = CURRENT_DATE) AS popup_opens_today,
                    (SELECT COUNT(*) FROM openedu_v2_unknown_tasks WHERE status = 'new') AS unknown_tasks_new_count,
                    (SELECT COUNT(*) FROM openedu_v2_unknown_tasks) AS unknown_tasks_total_count
                """
            )
            top_v2_courses = await conn.fetch(
                """
                WITH attempt_counts AS (
                    SELECT t.course_id, COUNT(a.id) AS attempts_count
                    FROM openedu_v2_tests t
                    JOIN openedu_v2_attempts a ON a.test_key = t.test_key
                    WHERE t.course_id != ''
                    GROUP BY t.course_id
                ),
                question_counts AS (
                    SELECT course_id,
                           COUNT(*) AS question_count,
                           COALESCE(SUM(completed_count), 0) AS completed_count
                    FROM openedu_v2_questions
                    WHERE course_id != ''
                    GROUP BY course_id
                )
                SELECT c.course_id,
                       c.host,
                       c.title,
                       COALESCE(q.question_count, 0) AS question_count,
                       COALESCE(q.completed_count, 0) AS completed_count,
                       COALESCE(a.attempts_count, 0) AS attempts_count,
                       c.updated_at
                FROM openedu_v2_courses c
                LEFT JOIN question_counts q ON q.course_id = c.course_id
                LEFT JOIN attempt_counts a ON a.course_id = c.course_id
                ORDER BY attempts_count DESC, question_count DESC, c.updated_at DESC
                LIMIT 15
                """
            )
            top_v2_tests = await conn.fetch(
                """
                SELECT t.test_key, t.host, t.path, t.title, t.course_id,
                       COALESCE(SUM(q.completed_count), 0) AS completed_count,
                       COUNT(DISTINCT q.question_key) AS question_count
                FROM openedu_v2_tests t
                LEFT JOIN openedu_v2_questions q ON q.test_key = t.test_key
                GROUP BY t.test_key, t.host, t.path, t.title, t.course_id
                ORDER BY completed_count DESC, question_count DESC, t.updated_at DESC
                LIMIT 15
                """
            )
            latest_v2_attempts = await conn.fetch(
                """
                SELECT a.id, a.test_key, a.completed, a.extension_version, a.parser_version, a.created_at,
                       t.host, t.path, t.title, t.course_id,
                       u.id AS user_id, u.telegram_username, u.telegram_first_name, u.telegram_id
                FROM openedu_v2_attempts a
                LEFT JOIN openedu_v2_tests t ON t.test_key = a.test_key
                LEFT JOIN users u ON u.id = a.user_id
                ORDER BY a.created_at DESC
                LIMIT 15
                """
            )
            top_tests = await conn.fetch(
                """
                SELECT t.test_key, t.host, t.path, t.title,
                       COALESCE(SUM(q.completed_count), 0) AS completed_count,
                       COUNT(DISTINCT q.question_key) AS question_count
                FROM openedu_tests t
                LEFT JOIN openedu_questions q ON q.test_key = t.test_key
                GROUP BY t.test_key, t.host, t.path, t.title
                ORDER BY completed_count DESC, t.updated_at DESC
                LIMIT 20
                """
            )
            latest_users = await conn.fetch(
                """
                SELECT id, telegram_id, telegram_username, telegram_first_name, is_active,
                       latest_extension_version, last_active_at
                FROM users
                ORDER BY last_active_at DESC
                LIMIT 8
                """
            )
            latest_attempts = await conn.fetch(
                """
                SELECT a.id, a.test_key, a.completed, a.created_at, t.host, t.path, t.title,
                       u.id AS user_id, u.telegram_username, u.telegram_first_name, u.telegram_id
                FROM openedu_attempts a
                LEFT JOIN openedu_tests t ON t.test_key = a.test_key
                LEFT JOIN users u ON u.id = a.user_id
                ORDER BY a.created_at DESC
                LIMIT 10
                """
            )
            unknown_top_reasons = await conn.fetch(
                """
                SELECT reason,
                       COUNT(*) AS tasks_count,
                       COALESCE(SUM(occurrence_count), 0) AS occurrences_total
                FROM openedu_v2_unknown_tasks
                GROUP BY reason
                ORDER BY tasks_count DESC, occurrences_total DESC
                LIMIT 10
                """
            )
            unknown_top_block_types = await conn.fetch(
                """
                SELECT block_type,
                       COUNT(*) AS tasks_count,
                       COALESCE(SUM(occurrence_count), 0) AS occurrences_total
                FROM openedu_v2_unknown_tasks
                WHERE block_type != ''
                GROUP BY block_type
                ORDER BY tasks_count DESC, occurrences_total DESC
                LIMIT 10
                """
            )
        counters_dict = dict(counters or {})
        return {
            'counters': counters_dict,
            'top_v2_courses': [dict(r) for r in top_v2_courses],
            'top_v2_tests': [dict(r) for r in top_v2_tests],
            'latest_v2_attempts': [dict(r) for r in latest_v2_attempts],
            'top_tests': [dict(r) for r in top_tests],
            'latest_users': [dict(r) for r in latest_users],
            'latest_attempts': [dict(r) for r in latest_attempts],
            'unknown_tasks_summary': {
                'new_count': int(counters_dict.get('unknown_tasks_new_count') or 0),
                'total_count': int(counters_dict.get('unknown_tasks_total_count') or 0),
                'top_reasons': [dict(r) for r in unknown_top_reasons],
                'top_block_types': [dict(r) for r in unknown_top_block_types],
            },
        }

    @limited_admin_query
    async def get_admin_metrics(self) -> dict[str, Any]:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            hit_rate_daily_rows = await conn.fetch(
                """
                SELECT metric_date,
                       COALESCE(SUM(queries_total), 0) AS queries_total,
                       COALESCE(SUM(verified_hits), 0) AS verified_hits,
                       COALESCE(SUM(fallback_hits), 0) AS fallback_hits,
                       COALESCE(SUM(incorrect_only_hits), 0) AS incorrect_only_hits,
                       COALESCE(SUM(misses), 0) AS misses,
                       COALESCE(MAX(max_answers_len), 0) AS max_answers_len
                FROM openedu_v2_query_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY metric_date
                ORDER BY metric_date DESC
                """
            )
            hit_rate_by_course_rows = await conn.fetch(
                """
                SELECT m.course_id,
                       COALESCE(c.title, '') AS course_title,
                       COALESCE(SUM(m.queries_total), 0) AS queries_total,
                       COALESCE(SUM(m.verified_hits), 0) AS verified_hits,
                       COALESCE(SUM(m.fallback_hits), 0) AS fallback_hits,
                       COALESCE(SUM(m.incorrect_only_hits), 0) AS incorrect_only_hits,
                       COALESCE(SUM(m.misses), 0) AS misses,
                       COALESCE(MAX(m.max_answers_len), 0) AS max_answers_len
                FROM openedu_v2_query_metrics_daily m
                LEFT JOIN openedu_v2_courses c ON c.course_id = m.course_id
                WHERE m.metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY m.course_id, c.title
                ORDER BY queries_total DESC
                LIMIT 30
                """
            )
            hit_rate_by_type_rows = await conn.fetch(
                """
                SELECT question_type,
                       COALESCE(SUM(queries_total), 0) AS queries_total,
                       COALESCE(SUM(verified_hits), 0) AS verified_hits,
                       COALESCE(SUM(fallback_hits), 0) AS fallback_hits,
                       COALESCE(SUM(incorrect_only_hits), 0) AS incorrect_only_hits,
                       COALESCE(SUM(misses), 0) AS misses,
                       COALESCE(MAX(max_answers_len), 0) AS max_answers_len
                FROM openedu_v2_query_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY question_type
                ORDER BY queries_total DESC
                LIMIT 30
                """
            )
            api_error_rows = await conn.fetch(
                """
                SELECT metric_date, endpoint, status_code, error_type, count
                FROM api_error_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '14 days'
                ORDER BY metric_date DESC, count DESC
                LIMIT 200
                """
            )
            api_error_totals = await conn.fetch(
                """
                SELECT status_code, COALESCE(SUM(count), 0) AS total_count
                FROM api_error_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '14 days'
                GROUP BY status_code
                ORDER BY status_code ASC
                """
            )
            quarantine_rows = await conn.fetch(
                """
                SELECT reason,
                       question_type,
                       COUNT(*) AS reports_count,
                       ROUND(AVG(parse_confidence)::numeric, 3) AS avg_confidence,
                       MAX(created_at) AS last_seen
                FROM openedu_v2_parse_reports
                GROUP BY reason, question_type
                ORDER BY reports_count DESC
                LIMIT 30
                """
            )
            dau_wau_rows = await conn.fetch(
                """
                WITH daily AS (
                    SELECT activity_date,
                           COUNT(DISTINCT user_id) AS dau,
                           COALESCE(SUM(queries_count), 0) AS queries_count,
                           COALESCE(SUM(attempts_count), 0) AS attempts_count,
                           COALESCE(SUM(verified_contributions), 0) AS verified_contributions
                    FROM user_daily_activity
                    WHERE activity_date >= CURRENT_DATE - INTERVAL '30 days'
                    GROUP BY activity_date
                )
                SELECT d.activity_date,
                       d.dau,
                       (
                           SELECT COUNT(DISTINCT u.user_id)
                           FROM user_daily_activity u
                           WHERE u.activity_date > d.activity_date - INTERVAL '7 days'
                             AND u.activity_date <= d.activity_date
                       ) AS wau,
                       d.queries_count,
                       d.attempts_count,
                       d.verified_contributions
                FROM daily d
                ORDER BY d.activity_date DESC
                """
            )
            contradiction_summary = await conn.fetchrow(
                """
                SELECT COUNT(*) AS contradictory_answers,
                       COUNT(DISTINCT (a.test_key, a.question_key)) AS contradictory_questions,
                       COUNT(*) FILTER (
                           WHERE COALESCE(q.question_type, 'unknown') NOT IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                       ) AS real_contradictory_answers,
                       COUNT(DISTINCT (a.test_key, a.question_key)) FILTER (
                           WHERE COALESCE(q.question_type, 'unknown') NOT IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                       ) AS real_contradictory_questions,
                       COUNT(*) FILTER (
                           WHERE COALESCE(q.question_type, 'unknown') IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                       ) AS group_graded_artifact_answers,
                       COUNT(DISTINCT (a.test_key, a.question_key)) FILTER (
                           WHERE COALESCE(q.question_type, 'unknown') IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                       ) AS group_graded_artifact_questions
                FROM openedu_v2_answers a
                LEFT JOIN openedu_v2_questions q
                    ON q.test_key = a.test_key AND q.question_key = a.question_key
                WHERE a.verified_count > 0 AND a.incorrect_count > 0
                """
            )
            contradiction_rows = await conn.fetch(
                """
                SELECT a.test_key,
                       a.question_key,
                       COALESCE(q.course_id, '') AS course_id,
                       COALESCE(q.question_type, 'unknown') AS question_type,
                       LEFT(COALESCE(q.prompt, ''), 160) AS prompt_preview,
                       a.answer_text,
                       a.verified_count,
                       a.incorrect_count,
                       a.fallback_count
                FROM openedu_v2_answers a
                LEFT JOIN openedu_v2_questions q
                    ON q.test_key = a.test_key AND q.question_key = a.question_key
                WHERE a.verified_count > 0 AND a.incorrect_count > 0
                ORDER BY (a.verified_count + a.incorrect_count) DESC
                LIMIT 25
                """
            )
            real_contradiction_rows = await conn.fetch(
                """
                SELECT a.test_key,
                       a.question_key,
                       COALESCE(q.course_id, '') AS course_id,
                       COALESCE(q.question_type, 'unknown') AS question_type,
                       LEFT(COALESCE(q.prompt, ''), 160) AS prompt_preview,
                       a.answer_text,
                       a.verified_count,
                       a.incorrect_count,
                       a.fallback_count
                FROM openedu_v2_answers a
                LEFT JOIN openedu_v2_questions q
                    ON q.test_key = a.test_key AND q.question_key = a.question_key
                WHERE a.verified_count > 0
                  AND a.incorrect_count > 0
                  AND COALESCE(q.question_type, 'unknown') NOT IN ('multiple_choice', 'drag_table', 'matching_table', 'drag_order')
                ORDER BY (a.verified_count + a.incorrect_count) DESC
                LIMIT 25
                """
            )
            unknown_status_rows = await conn.fetch(
                """
                SELECT status, COUNT(*) AS tasks_count
                FROM openedu_v2_unknown_tasks
                GROUP BY status
                """
            )
            unknown_reason_rows = await conn.fetch(
                """
                SELECT reason,
                       COUNT(*) AS tasks_count,
                       COALESCE(SUM(occurrence_count), 0) AS occurrences_total
                FROM openedu_v2_unknown_tasks
                GROUP BY reason
                ORDER BY tasks_count DESC, occurrences_total DESC
                LIMIT 15
                """
            )
            unknown_block_type_rows = await conn.fetch(
                """
                SELECT block_type,
                       COUNT(*) AS tasks_count,
                       COALESCE(SUM(occurrence_count), 0) AS occurrences_total
                FROM openedu_v2_unknown_tasks
                WHERE block_type != ''
                GROUP BY block_type
                ORDER BY tasks_count DESC, occurrences_total DESC
                LIMIT 15
                """
            )
            apply_version_rows = await conn.fetch(
                """SELECT extension_version, SUM(events_count) AS attempts_count,
                COALESCE(SUM(events_count) FILTER (WHERE status = 'full'), 0) AS full_success_count,
                COALESCE(SUM(events_count) FILTER (WHERE status = 'partial'), 0) AS partial_count,
                COALESCE(SUM(events_count) FILTER (WHERE status = 'failed'), 0) AS failed_count
                FROM openedu_v2_apply_diagnostics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY extension_version ORDER BY attempts_count DESC LIMIT 50""")
            apply_failure_rows = await conn.fetch(
                """SELECT extension_version, question_type, match_source, status, failure_reason,
                SUM(events_count)::bigint AS events_count FROM openedu_v2_apply_diagnostics_daily
                WHERE status != 'full' AND metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY extension_version, question_type, match_source, status, failure_reason
                ORDER BY events_count DESC LIMIT 20""")
            apply_by_type_rows = await conn.fetch(
                """
                SELECT question_type,
                       COALESCE(SUM(attempts_count), 0) AS attempts_count,
                       COALESCE(SUM(full_success_count), 0) AS full_success_count,
                       COALESCE(SUM(partial_count), 0) AS partial_count,
                       COALESCE(SUM(failed_count), 0) AS failed_count
                FROM openedu_v2_apply_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY question_type
                ORDER BY attempts_count DESC
                LIMIT 30
                """
            )
            apply_by_source_rows = await conn.fetch(
                """
                SELECT match_source,
                       COALESCE(SUM(attempts_count), 0) AS attempts_count,
                       COALESCE(SUM(full_success_count), 0) AS full_success_count,
                       COALESCE(SUM(partial_count), 0) AS partial_count,
                       COALESCE(SUM(failed_count), 0) AS failed_count
                FROM openedu_v2_apply_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY match_source
                ORDER BY attempts_count DESC
                LIMIT 20
                """
            )
            apply_by_type_source_rows = await conn.fetch(
                """
                SELECT question_type,
                       match_source,
                       apply_mode,
                       COALESCE(SUM(attempts_count), 0) AS attempts_count,
                       COALESCE(SUM(full_success_count), 0) AS full_success_count,
                       COALESCE(SUM(partial_count), 0) AS partial_count,
                       COALESCE(SUM(failed_count), 0) AS failed_count
                FROM openedu_v2_apply_metrics_daily
                WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
                GROUP BY question_type, match_source, apply_mode
                ORDER BY attempts_count DESC
                LIMIT 50
                """
            )

        def _enrich_hit_rates(row: Any) -> dict[str, Any]:
            item = dict(row)
            if item.get('metric_date') is not None:
                item['metric_date'] = str(item['metric_date'])
            total = int(item.get('queries_total') or 0)
            verified = int(item.get('verified_hits') or 0)
            fallback = int(item.get('fallback_hits') or 0)
            item['verified_hit_rate'] = round(verified / total, 4) if total > 0 else 0.0
            item['coverage_rate'] = round((verified + fallback) / total, 4) if total > 0 else 0.0
            return item

        def _enrich_apply_rates(row: Any) -> dict[str, Any]:
            item = dict(row)
            attempts = int(item.get('attempts_count') or 0)
            full_cnt = int(item.get('full_success_count') or 0)
            partial_cnt = int(item.get('partial_count') or 0)
            failed_cnt = int(item.get('failed_count') or 0)
            item['attempts_count'] = attempts
            item['full_success_count'] = full_cnt
            item['partial_count'] = partial_cnt
            item['failed_count'] = failed_cnt
            item['full_success_rate'] = round(full_cnt / attempts, 4) if attempts > 0 else 0.0
            item['usable_success_rate'] = round((full_cnt + partial_cnt) / attempts, 4) if attempts > 0 else 0.0
            return item

        def _serialize_dates(row: Any) -> dict[str, Any]:
            item = dict(row)
            for key, val in list(item.items()):
                if hasattr(val, 'isoformat'):
                    item[key] = val.isoformat()
                elif key == 'avg_confidence' and val is not None:
                    item[key] = float(val)
            return item

        unknown_by_status = {str(r['status']): int(r['tasks_count'] or 0) for r in unknown_status_rows}
        unknown_total = sum(unknown_by_status.values())
        apply_by_type = [_enrich_apply_rates(r) for r in apply_by_type_rows]
        apply_by_source = [_enrich_apply_rates(r) for r in apply_by_source_rows]
        apply_by_type_source = [_enrich_apply_rates(r) for r in apply_by_type_source_rows]
        apply_totals = _enrich_apply_rates(
            {
                'attempts_count': sum(x['attempts_count'] for x in apply_by_type),
                'full_success_count': sum(x['full_success_count'] for x in apply_by_type),
                'partial_count': sum(x['partial_count'] for x in apply_by_type),
                'failed_count': sum(x['failed_count'] for x in apply_by_type),
            }
        )

        return {
            'hit_rate_daily': [_enrich_hit_rates(r) for r in hit_rate_daily_rows],
            'hit_rate_by_course': [_enrich_hit_rates(r) for r in hit_rate_by_course_rows],
            'hit_rate_by_question_type': [_enrich_hit_rates(r) for r in hit_rate_by_type_rows],
            'api_errors': {
                'totals_by_status': {str(r['status_code']): int(r['total_count'] or 0) for r in api_error_totals},
                'items': [_serialize_dates(r) for r in api_error_rows],
            },
            'quarantine_reasons': [_serialize_dates(r) for r in quarantine_rows],
            'dau_wau_daily': [_serialize_dates(r) for r in dau_wau_rows],
            'contradictions': {
                'contradictory_answers': int(self._row_get(contradiction_summary, 'contradictory_answers', 0) or 0) if contradiction_summary else 0,
                'contradictory_questions': int(self._row_get(contradiction_summary, 'contradictory_questions', 0) or 0) if contradiction_summary else 0,
                'real_contradictory_answers': int(self._row_get(contradiction_summary, 'real_contradictory_answers', 0) or 0) if contradiction_summary else 0,
                'real_contradictory_questions': int(self._row_get(contradiction_summary, 'real_contradictory_questions', 0) or 0) if contradiction_summary else 0,
                'group_graded_artifact_answers': int(self._row_get(contradiction_summary, 'group_graded_artifact_answers', 0) or 0) if contradiction_summary else 0,
                'group_graded_artifact_questions': int(self._row_get(contradiction_summary, 'group_graded_artifact_questions', 0) or 0) if contradiction_summary else 0,
                'top_items': [dict(r) for r in contradiction_rows],
                'real_top_items': [dict(r) for r in real_contradiction_rows],
            },
            'unknown_tasks': {
                'new_count': int(unknown_by_status.get('new', 0)),
                'total_count': unknown_total,
                'by_status': unknown_by_status,
                'top_reasons': [dict(r) for r in unknown_reason_rows],
                'top_block_types': [dict(r) for r in unknown_block_type_rows],
            },
            'apply_metrics': {
                'totals': apply_totals,
                'by_question_type': apply_by_type,
                'by_match_source': apply_by_source,
                'by_type_and_source': apply_by_type_source,
                'by_extension_version': [_enrich_apply_rates(r) for r in apply_version_rows],
                'top_failure_reasons': [dict(r, events_count=int(r['events_count'])) for r in apply_failure_rows],
            },
        }

    async def get_admin_unknown_tasks_page(
        self,
        *,
        status_filter: str = '',
        reason: str = '',
        course_id: str = '',
        block_type: str = '',
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        assert self.pool is not None
        clean_status = str(status_filter or '').strip().lower()
        if clean_status and clean_status not in UNKNOWN_TASK_STATUSES:
            clean_status = ''
        clean_reason = str(reason or '').strip().lower()
        clean_course_id = str(course_id or '').strip()
        clean_block_type = str(block_type or '').strip()

        async with self.pool.acquire() as conn:
            total = int(
                await conn.fetchval(
                    """
                    SELECT COUNT(*)
                    FROM openedu_v2_unknown_tasks
                    WHERE ($1 = '' OR status = $1)
                      AND ($2 = '' OR reason = $2)
                      AND ($3 = '' OR course_id = $3)
                      AND ($4 = '' OR block_type = $4)
                    """,
                    clean_status,
                    clean_reason,
                    clean_course_id,
                    clean_block_type,
                )
                or 0
            )
            rows = await conn.fetch(
                """
                SELECT structure_hash, platform, course_id, vertical_id, test_key,
                       block_type, reason, parser_version, extension_version,
                       sample_url, prompt_preview, sanitized_dom, structure_summary,
                       occurrence_count, status, last_user_id, first_seen_at, last_seen_at
                FROM openedu_v2_unknown_tasks
                WHERE ($1 = '' OR status = $1)
                  AND ($2 = '' OR reason = $2)
                  AND ($3 = '' OR course_id = $3)
                  AND ($4 = '' OR block_type = $4)
                ORDER BY last_seen_at DESC
                LIMIT $5 OFFSET $6
                """,
                clean_status,
                clean_reason,
                clean_course_id,
                clean_block_type,
                limit,
                offset,
            )
            status_rows = await conn.fetch(
                "SELECT status, COUNT(*) AS cnt FROM openedu_v2_unknown_tasks GROUP BY status"
            )
            reason_rows = await conn.fetch(
                "SELECT DISTINCT reason FROM openedu_v2_unknown_tasks WHERE reason != '' ORDER BY reason ASC LIMIT 100"
            )
            course_rows = await conn.fetch(
                "SELECT DISTINCT course_id FROM openedu_v2_unknown_tasks WHERE course_id != '' ORDER BY course_id ASC LIMIT 100"
            )
            block_type_rows = await conn.fetch(
                "SELECT DISTINCT block_type FROM openedu_v2_unknown_tasks WHERE block_type != '' ORDER BY block_type ASC LIMIT 100"
            )

        status_counts = {'new': 0, 'triaged': 0, 'supported': 0, 'ignored': 0}
        for r in status_rows:
            st = str(r['status'] or '')
            if st in status_counts:
                status_counts[st] = int(r['cnt'] or 0)

        items: list[dict[str, Any]] = []
        for r in rows:
            item = dict(r)
            summary_obj = self._parse_json_obj(item.get('structure_summary'))
            item['structure_summary'] = summary_obj
            item['structure_summary_pretty'] = (
                json.dumps(summary_obj, ensure_ascii=False, indent=2) if summary_obj else '{}'
            )
            items.append(item)

        return {
            'status_filter': clean_status,
            'reason': clean_reason,
            'course_id': clean_course_id,
            'block_type': clean_block_type,
            'total': total,
            'status_counts': status_counts,
            'items': items,
            'available_reasons': [str(r['reason']) for r in reason_rows if r['reason']],
            'available_courses': [str(r['course_id']) for r in course_rows if r['course_id']],
            'available_block_types': [str(r['block_type']) for r in block_type_rows if r['block_type']],
        }

    async def export_unknown_tasks(
        self,
        *,
        status_filter: str = '',
        reason: str = '',
        course_id: str = '',
        block_type: str = '',
        limit: int = 500,
    ) -> list[dict[str, Any]]:
        assert self.pool is not None
        clean_status = str(status_filter or '').strip().lower()
        if clean_status and clean_status not in UNKNOWN_TASK_STATUSES:
            clean_status = ''
        clean_reason = str(reason or '').strip().lower()
        clean_course_id = str(course_id or '').strip()
        clean_block_type = str(block_type or '').strip()
        safe_limit = max(1, min(int(limit or 500), 2000))

        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT structure_hash, platform, course_id, vertical_id, test_key,
                       block_type, reason, parser_version, extension_version,
                       sample_url, prompt_preview, sanitized_dom, structure_summary,
                       occurrence_count, status, last_user_id, first_seen_at, last_seen_at
                FROM openedu_v2_unknown_tasks
                WHERE ($1 = '' OR status = $1)
                  AND ($2 = '' OR reason = $2)
                  AND ($3 = '' OR course_id = $3)
                  AND ($4 = '' OR block_type = $4)
                ORDER BY last_seen_at DESC
                LIMIT $5
                """,
                clean_status,
                clean_reason,
                clean_course_id,
                clean_block_type,
                safe_limit,
            )

        exported: list[dict[str, Any]] = []
        for r in rows:
            item = dict(r)
            item['structure_summary'] = self._parse_json_obj(item.get('structure_summary'))
            for key in ('first_seen_at', 'last_seen_at'):
                val = item.get(key)
                if hasattr(val, 'isoformat'):
                    item[key] = val.isoformat()
            exported.append(item)
        return exported

    async def update_unknown_task_status(self, structure_hash: str, new_status: str) -> bool:
        assert self.pool is not None
        clean_hash = str(structure_hash or '').strip()
        clean_status = str(new_status or '').strip().lower()
        if not clean_hash or clean_status not in UNKNOWN_TASK_STATUSES:
            return False
        async with self.pool.acquire() as conn:
            res = await conn.execute(
                """
                UPDATE openedu_v2_unknown_tasks
                SET status = $2
                WHERE structure_hash = $1
                """,
                clean_hash,
                clean_status,
            )
        return self._command_count(res) > 0

    async def get_admin_logs_page(
        self,
        *,
        tab: str = 'all',
        kind: str = '',
        status_filter: str = '',
        reason: str = '',
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        assert self.pool is not None
        clean_tab = tab if tab in {'all', 'client_logs', 'parse_reports'} else 'all'
        clean_kind = str(kind or '').strip()
        clean_status = str(status_filter or '').strip()
        clean_reason = str(reason or '').strip()

        client_logs: list[dict[str, Any]] = []
        client_logs_total = 0
        parse_reports: list[dict[str, Any]] = []
        parse_reports_total = 0

        async with self.pool.acquire() as conn:
            if clean_tab in {'all', 'client_logs'}:
                client_logs_total = int(
                    await conn.fetchval(
                        """
                        SELECT COUNT(*)
                        FROM client_logs
                        WHERE ($1 = '' OR kind = $1)
                          AND ($2 = '' OR severity = $2 OR payload->>'status' = $2)
                        """,
                        clean_kind,
                        clean_status,
                    )
                    or 0
                )
                log_rows = await conn.fetch(
                    """
                    SELECT l.id, l.user_id, l.kind, l.severity, l.platform,
                           l.extension_version, l.build_id, l.parser_version,
                           l.scope, l.url,
                           COALESCE(l.payload->>'status', '') AS http_status,
                           COALESCE(l.payload->>'path', '') AS api_path,
                           LEFT(COALESCE(l.payload->>'error', l.payload->>'message', l.payload::text), 300) AS summary,
                           l.created_at,
                           u.telegram_username, u.telegram_id
                    FROM client_logs l
                    LEFT JOIN users u ON u.id = l.user_id
                    WHERE ($1 = '' OR l.kind = $1)
                      AND ($2 = '' OR l.severity = $2 OR l.payload->>'status' = $2)
                    ORDER BY l.created_at DESC
                    LIMIT $3 OFFSET $4
                    """,
                    clean_kind,
                    clean_status,
                    limit,
                    offset if clean_tab == 'client_logs' else 0,
                )
                client_logs = [dict(r) for r in log_rows]

            if clean_tab in {'all', 'parse_reports'}:
                parse_reports_total = int(
                    await conn.fetchval(
                        """
                        SELECT COUNT(*)
                        FROM openedu_v2_parse_reports
                        WHERE ($1 = '' OR reason = $1)
                        """,
                        clean_reason,
                    )
                    or 0
                )
                report_rows = await conn.fetch(
                    """
                    SELECT id, test_key, question_key, course_id, vertical_id,
                           reason, prompt_preview, question_type,
                           parser_version, parser_source, parse_confidence,
                           payload, recovered_at, created_at
                    FROM openedu_v2_parse_reports
                    WHERE ($1 = '' OR reason = $1)
                    ORDER BY created_at DESC
                    LIMIT $2 OFFSET $3
                    """,
                    clean_reason,
                    limit,
                    offset if clean_tab == 'parse_reports' else 0,
                )
                parse_reports = []
                for r in report_rows:
                    item = dict(r)
                    payload_obj = self._parse_json_obj(item.get('payload'))
                    q_obj = payload_obj.get('question') if isinstance(payload_obj.get('question'), dict) else {}
                    answers_list = q_obj.get('answers') if isinstance(q_obj.get('answers'), list) else []
                    item['answers_count'] = len(answers_list)
                    pretty = json.dumps(payload_obj, ensure_ascii=False, indent=2) if payload_obj else '{}'
                    if len(pretty) > 6000:
                        pretty = pretty[:6000] + '\n... (truncated)'
                    item['payload_pretty'] = pretty
                    parse_reports.append(item)

            kinds_rows = await conn.fetch(
                "SELECT DISTINCT kind FROM client_logs ORDER BY kind ASC LIMIT 100"
            )
            reasons_rows = await conn.fetch(
                "SELECT DISTINCT reason FROM openedu_v2_parse_reports WHERE reason != '' ORDER BY reason ASC LIMIT 100"
            )

        return {
            'tab': clean_tab,
            'kind': clean_kind,
            'status_filter': clean_status,
            'reason': clean_reason,
            'client_logs': client_logs,
            'client_logs_total': client_logs_total,
            'parse_reports': parse_reports,
            'parse_reports_total': parse_reports_total,
            'available_kinds': [str(r['kind']) for r in kinds_rows if r['kind']],
            'available_reasons': [str(r['reason']) for r in reasons_rows if r['reason']],
        }

    def prepare_quarantine_recovery(self, row):
        """Shared eligibility check. Never classify by the historical reason alone."""
        test_key = str(row['test_key'] or '').strip()
        payload_obj = self._parse_json_obj(row['payload'])
        raw_q = payload_obj.get('question')
        client = payload_obj.get('client') if isinstance(payload_obj.get('client'), dict) else {}
        if not test_key or not isinstance(raw_q, dict):
            return 'invalid_payload', None

        question = dict(raw_q)
        question_key = str(question.get('questionKey') or row['question_key'] or '').strip()
        if not question_key:
            return 'missing_question_key', None
        question['questionKey'] = question_key

        course = dict(question.get('course') or {}) if isinstance(question.get('course'), dict) else {}
        if not course.get('courseId') and row['course_id']:
            course['courseId'] = str(row['course_id'])
        if not course.get('verticalId') and row['vertical_id']:
            course['verticalId'] = str(row['vertical_id'])
        question['course'] = course

        raw_answer_entries = self._dedupe_v2_answer_entries(
            question.get('answers') or [],
            self._pick_answer_text,
        )
        selected_or_correct = [
            entry for entry in raw_answer_entries
            if entry['selected'] or entry['correct']
        ]
        if not selected_or_correct:
            return 'no_selected_answers', None

        completed_hint = bool(question.get('isCorrect') or question.get('verified'))
        prepared_q = self._prepare_v2_question_for_storage(
            question,
            raw_answer_entries,
            completed=completed_hint,
        )
        question['prompt'] = prepared_q['prompt_raw']
        question['questionType'] = prepared_q['question_type']

        q_reason = self._v2_question_quarantine_reason(
            question,
            prepared_q['answer_texts'],
            prompt_synthesized=prepared_q['prompt_synthesized'],
            completed=completed_hint,
        )
        if q_reason:
            key = f'still_quarantined:{q_reason}'
            return key, None

        return '', (test_key, payload_obj, client, question, question_key, course,
                    raw_answer_entries, selected_or_correct, prepared_q)

    async def recover_v2_quarantine(
        self,
        *,
        dry_run: bool = True,
        limit: int = 5000,
        after_id: int = 0,
        reasons: list[str] | None = None,
        question_types: list[str] | None = None,
    ) -> dict[str, Any]:
        assert self.pool is not None
        safe_limit = max(1, min(int(limit or 5000), 5000))
        safe_after_id = max(0, int(after_id or 0))
        clean_reasons = [str(r).strip() for r in (reasons or []) if str(r or '').strip()]
        clean_qtypes = [str(t).strip().lower() for t in (question_types or []) if str(t or '').strip()]

        async with self.pool.acquire() as conn:
            async with conn.transaction(readonly=True):
                await conn.execute("SET LOCAL statement_timeout = '60000ms'")
                rows = await conn.fetch(
                    """
                    SELECT id, test_key, question_key, course_id, vertical_id,
                           reason, prompt_preview, question_type,
                           parser_version, parser_source, parse_confidence,
                           payload, created_at
                    FROM openedu_v2_parse_reports
                    WHERE recovered_at IS NULL
                      AND id > $1
                      AND ($2::text[] = '{}' OR reason = ANY($2::text[]))
                      AND ($3::text[] = '{}' OR question_type = ANY($3::text[]))
                    ORDER BY id ASC
                    LIMIT $4
                    """,
                    safe_after_id,
                    clean_reasons,
                    clean_qtypes,
                    safe_limit,
                )

            max_seen_id = max((int(r['id']) for r in rows), default=safe_after_id)
            has_more = len(rows) == safe_limit
            next_cursor = max_seen_id if has_more else None

            seen_dedup_keys: set[tuple[Any, ...]] = set()
            recoverable_report_ids: list[int] = []
            work_items: list[dict[str, Any]] = []
            unique_questions: set[tuple[str, str]] = set()
            by_question_type: dict[str, int] = {}
            by_original_reason: dict[str, int] = {}
            skipped_by_reason: dict[str, int] = {}
            samples: list[dict[str, Any]] = []
            duplicates_collapsed = 0
            recovered_answers = 0
            verified_answers = 0
            legacy_anonymous_actor_rows = 0

            for row in rows:
                await asyncio.sleep(0)
                row_id = int(row['id'])
                reason, prepared = self.prepare_quarantine_recovery(row)
                if reason:
                    skipped_by_reason[reason] = skipped_by_reason.get(reason, 0) + 1
                    continue
                (test_key, payload_obj, client, question, question_key, course,
                 raw_answer_entries, selected_or_correct, prepared_q) = prepared
                actor_hash_stored = str(payload_obj.get('actorHash') or '').strip()
                client_id_raw = str(client.get('clientId') or '').strip()
                session_id_raw = str(client.get('sessionId') or '').strip()
                if actor_hash_stored:
                    actor_source = 'actor_hash:' + actor_hash_stored
                elif client_id_raw:
                    actor_source = 'client:' + client_id_raw
                elif session_id_raw:
                    actor_source = 'session:' + session_id_raw
                else:
                    actor_source = 'legacy:anonymous'
                    legacy_anonymous_actor_rows += 1
                actor_digest = hashlib.sha256(actor_source.encode('utf-8')).hexdigest()
                participant_key = f'qrec:{actor_digest}'
                is_correct = bool(question.get('isCorrect'))
                answer_sig = tuple(
                    sorted(
                        (entry['answer_key'], bool(entry['selected']), bool(entry['correct']))
                        for entry in selected_or_correct
                    )
                )
                dedup_key = (actor_digest, test_key, question_key, is_correct, answer_sig)
                recoverable_report_ids.append(row_id)

                orig_reason = str(row['reason'] or 'unknown')
                by_original_reason[orig_reason] = by_original_reason.get(orig_reason, 0) + 1

                if dedup_key in seen_dedup_keys:
                    duplicates_collapsed += 1
                    continue
                seen_dedup_keys.add(dedup_key)

                qtype = prepared_q['question_type']
                by_question_type[qtype] = by_question_type.get(qtype, 0) + 1
                unique_questions.add((test_key, question_key))
                selected_cnt = sum(1 for e in raw_answer_entries if e['selected'])
                verified_cnt = sum(1 for e in raw_answer_entries if is_correct and e['selected'] and e['correct'])
                recovered_answers += selected_cnt
                verified_answers += verified_cnt

                work_items.append({
                    'report_id': row_id,
                    'test_key': test_key,
                    'question_key': question_key,
                    'participant_key': participant_key,
                    'course': course,
                    'client': client,
                    'question': question,
                    'raw_answer_entries': raw_answer_entries,
                    'prepared_q': prepared_q,
                })
                if len(samples) < 5:
                    samples.append({
                        'report_id': row_id,
                        'test_key': test_key,
                        'question_key': question_key,
                        'course_id': str(course.get('courseId') or ''),
                        'original_reason': orig_reason,
                        'question_type': qtype,
                        'prompt': prepared_q['prompt_raw'],
                        'prompt_synthesized': prepared_q['prompt_synthesized'],
                        'is_correct': is_correct,
                        'selected_answers_count': selected_cnt,
                        'verified_answers_count': verified_cnt,
                        'answers_preview': [e['answer_text'] for e in selected_or_correct[:4]],
                    })

            applied_questions = 0
            applied_answers = 0
            marked_reports = 0

            if not dry_run and recoverable_report_ids:
                work_items.sort(key=lambda item: (item['test_key'], item['question_key']))
                hierarchy_cache: dict[str, set[tuple[str, ...]]] = {
                    'courses': set(),
                    'chapters': set(),
                    'sequentials': set(),
                    'verticals': set(),
                }
                for item in work_items:
                    course = item['course']
                    if course.get('courseId'):
                        await self._upsert_openedu_v2_hierarchy(
                            conn, {'host': '', 'title': '', 'courseId': course['courseId']},
                            course, cache=hierarchy_cache,
                        )
                async with conn.transaction():
                    await conn.execute("SET LOCAL statement_timeout = '60000ms'")
                    for item in work_items:
                        test_key = item['test_key']
                        question_key = item['question_key']
                        participant_key = item['participant_key']
                        course = item['course']
                        client = item['client']
                        question = item['question']
                        raw_answer_entries = item['raw_answer_entries']
                        prepared_q = item['prepared_q']
                        question_type = prepared_q['question_type']
                        answer_texts = prepared_q['answer_texts']
                        prompt_raw = prepared_q['prompt_raw']
                        prompt_norm = prepared_q['prompt_norm']
                        prompt_synthesized = prepared_q['prompt_synthesized']

                        await conn.execute(
                            "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
                            test_key,
                            participant_key + '|' + question_key,
                        )

                        question_correct = bool(question.get('isCorrect'))
                        is_group_graded = question_type in _WHOLE_GROUP_GRADED_TYPES
                        selected_key_list = merge_key_order([
                            entry['answer_key'] for entry in raw_answer_entries if entry['selected']
                        ], [])
                        current_verified_list = merge_key_order([
                            entry['answer_key']
                            for entry in raw_answer_entries
                            if question_correct and entry['selected'] and entry['correct']
                        ], [])
                        current_incorrect_list = (
                            []
                            if is_group_graded
                            else merge_key_order([
                                entry['answer_key'] for entry in raw_answer_entries if entry['selected'] and entry['incorrect']
                            ], [])
                        )
                        selected_keys = set(selected_key_list)
                        current_verified = set(current_verified_list)
                        current_incorrect = set(current_incorrect_list)

                        with self._sql_timer("previous_state"):
                            previous_state = await conn.fetchrow(
                                """
                                SELECT selected_answer_keys, verified_answer_keys, incorrect_answer_keys, is_correct
                                FROM openedu_v2_participant_question_state
                                WHERE test_key = $1 AND participant_key = $2 AND question_key = $3
                                """,
                                test_key,
                                participant_key,
                                question_key,
                            )
                        prev_selected = set(previous_state['selected_answer_keys'] or []) if previous_state else set()
                        prev_verified = set(previous_state['verified_answer_keys'] or []) if previous_state else set()
                        prev_incorrect = set(previous_state['incorrect_answer_keys'] or []) if previous_state else set()
                        prev_correct = bool(previous_state['is_correct']) if previous_state else False
                        verified_key_list = merge_key_order(
                            current_verified_list,
                            list(previous_state['verified_answer_keys'] or []) if previous_state else [],
                        )
                        incorrect_key_list = [] if is_group_graded else merge_key_order(
                            current_incorrect_list,
                            list(previous_state['incorrect_answer_keys'] or []) if previous_state else [],
                        )
                        if prev_correct:
                            question_correct = True
                        completed_delta = 1 if question_correct and not prev_correct else 0

                        await conn.execute(
                            """
                            INSERT INTO openedu_v2_questions
                                (test_key, question_key, course_id, chapter_id, sequential_id, vertical_id, problem_id, prompt, prompt_norm,
                                 question_type, question_fingerprint, extension_version, build_id, parser_version, parser_source, raw_type, parse_confidence, completed_count, updated_at)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW())
                            ON CONFLICT (test_key, question_key)
                            DO UPDATE SET course_id = COALESCE(NULLIF(EXCLUDED.course_id, ''), openedu_v2_questions.course_id),
                                          chapter_id = COALESCE(NULLIF(EXCLUDED.chapter_id, ''), openedu_v2_questions.chapter_id),
                                          sequential_id = COALESCE(NULLIF(EXCLUDED.sequential_id, ''), openedu_v2_questions.sequential_id),
                                          vertical_id = COALESCE(NULLIF(EXCLUDED.vertical_id, ''), openedu_v2_questions.vertical_id),
                                          problem_id = COALESCE(NULLIF(EXCLUDED.problem_id, ''), openedu_v2_questions.problem_id),
                                          prompt = CASE
                                              WHEN $19::boolean AND openedu_v2_questions.prompt != '' THEN openedu_v2_questions.prompt
                                              ELSE COALESCE(NULLIF(EXCLUDED.prompt, ''), openedu_v2_questions.prompt)
                                          END,
                                          prompt_norm = CASE
                                              WHEN $19::boolean AND openedu_v2_questions.prompt_norm != '' THEN openedu_v2_questions.prompt_norm
                                              ELSE COALESCE(NULLIF(EXCLUDED.prompt_norm, ''), openedu_v2_questions.prompt_norm)
                                          END,
                                          question_type = COALESCE(NULLIF(EXCLUDED.question_type, ''), openedu_v2_questions.question_type),
                                          question_fingerprint = COALESCE(NULLIF(EXCLUDED.question_fingerprint, ''), openedu_v2_questions.question_fingerprint),
                                          extension_version = COALESCE(NULLIF(EXCLUDED.extension_version, ''), openedu_v2_questions.extension_version),
                                          build_id = COALESCE(NULLIF(EXCLUDED.build_id, ''), openedu_v2_questions.build_id),
                                          parser_version = COALESCE(NULLIF(EXCLUDED.parser_version, ''), openedu_v2_questions.parser_version),
                                          parser_source = COALESCE(NULLIF(EXCLUDED.parser_source, ''), openedu_v2_questions.parser_source),
                                          raw_type = COALESCE(NULLIF(EXCLUDED.raw_type, ''), openedu_v2_questions.raw_type),
                                          parse_confidence = GREATEST(openedu_v2_questions.parse_confidence, EXCLUDED.parse_confidence),
                                          completed_count = openedu_v2_questions.completed_count + $18,
                                          updated_at = NOW()
                            """,
                            test_key,
                            question_key,
                            str(course.get('courseId') or ''),
                            str(course.get('chapterId') or ''),
                            str(course.get('sequentialId') or ''),
                            str(course.get('verticalId') or ''),
                            str(course.get('problemId') or ''),
                            prompt_raw,
                            prompt_norm,
                            question_type,
                            str(question.get('questionFingerprint') or '') or compute_question_fingerprint(prompt_raw, answer_texts),
                            str(client.get('extensionVersion') or ''),
                            str(client.get('buildId') or ''),
                            str(client.get('parserVersion') or ''),
                            str(question.get('parserSource') or ''),
                            str(question.get('rawType') or ''),
                            float(question.get('parseConfidence') or 0),
                            completed_delta,
                            prompt_synthesized,
                        )
                        applied_questions += 1

                        selected_increment_keys = selected_keys - prev_selected
                        verified_increment_keys = current_verified - prev_verified
                        incorrect_increment_keys = current_incorrect - prev_incorrect
                        stored_selected_key_list = merge_key_order(
                            selected_key_list,
                            list(previous_state['selected_answer_keys'] or []) if previous_state else [],
                        )

                        for entry in raw_answer_entries:
                            selected_inc = 1 if entry['answer_key'] in selected_increment_keys else 0
                            verified_inc = 1 if entry['answer_key'] in verified_increment_keys else 0
                            incorrect_inc = 1 if entry['answer_key'] in incorrect_increment_keys else 0
                            if selected_inc == 0 and verified_inc == 0 and incorrect_inc == 0 and not (is_group_graded and entry['answer_key'] in prev_verified):
                                continue
                            await conn.execute(
                                """
                                INSERT INTO openedu_v2_answers
                                    (test_key, question_key, answer_key, answer_text, answer_norm, answer_fingerprint,
                                     extension_version, build_id, parser_version, verified_count, incorrect_count, fallback_count, updated_at)
                                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
                                ON CONFLICT (test_key, question_key, answer_key)
                                DO UPDATE SET answer_text = COALESCE(NULLIF(EXCLUDED.answer_text, ''), openedu_v2_answers.answer_text),
                                              answer_norm = COALESCE(NULLIF(EXCLUDED.answer_norm, ''), openedu_v2_answers.answer_norm),
                                              answer_fingerprint = COALESCE(NULLIF(EXCLUDED.answer_fingerprint, ''), openedu_v2_answers.answer_fingerprint),
                                              extension_version = COALESCE(NULLIF(EXCLUDED.extension_version, ''), openedu_v2_answers.extension_version),
                                              build_id = COALESCE(NULLIF(EXCLUDED.build_id, ''), openedu_v2_answers.build_id),
                                              parser_version = COALESCE(NULLIF(EXCLUDED.parser_version, ''), openedu_v2_answers.parser_version),
                                              verified_count = openedu_v2_answers.verified_count + EXCLUDED.verified_count,
                                              incorrect_count = CASE WHEN $13 AND (openedu_v2_answers.verified_count + EXCLUDED.verified_count) > 0 THEN 0 ELSE openedu_v2_answers.incorrect_count + EXCLUDED.incorrect_count END,
                                              fallback_count = openedu_v2_answers.fallback_count + EXCLUDED.fallback_count,
                                              updated_at = NOW()
                                """,
                                test_key,
                                question_key,
                                entry['answer_key'],
                                entry['answer_text'],
                                entry['answer_norm'],
                                entry['answer_fingerprint'],
                                str(client.get('extensionVersion') or ''),
                                str(client.get('buildId') or ''),
                                str(client.get('parserVersion') or ''),
                                verified_inc,
                                incorrect_inc,
                                selected_inc,
                                is_group_graded,
                            )
                            applied_answers += 1

                        await conn.execute(
                            """
                            INSERT INTO openedu_v2_participant_question_state
                                (test_key, participant_key, question_key, user_id, selected_answer_keys, verified_answer_keys,
                                 incorrect_answer_keys, is_correct, extension_version, build_id, parser_version, updated_at)
                            VALUES ($1, $2, $3, $4, $5::text[], $6::text[], $7::text[], $8, $9, $10, $11, NOW())
                            ON CONFLICT (test_key, participant_key, question_key)
                            DO UPDATE SET selected_answer_keys = EXCLUDED.selected_answer_keys,
                                          verified_answer_keys = EXCLUDED.verified_answer_keys,
                                          incorrect_answer_keys = EXCLUDED.incorrect_answer_keys,
                                          is_correct = EXCLUDED.is_correct,
                                          user_id = COALESCE(EXCLUDED.user_id, openedu_v2_participant_question_state.user_id),
                                          extension_version = EXCLUDED.extension_version,
                                          build_id = EXCLUDED.build_id,
                                          parser_version = EXCLUDED.parser_version,
                                          updated_at = NOW()
                            """,
                            test_key,
                            participant_key,
                            question_key,
                            None,
                            stored_selected_key_list,
                            verified_key_list,
                            incorrect_key_list,
                            question_correct,
                            str(client.get('extensionVersion') or ''),
                            str(client.get('buildId') or ''),
                            str(client.get('parserVersion') or ''),
                        )

                    res = await conn.execute(
                        """
                        UPDATE openedu_v2_parse_reports
                        SET recovered_at = NOW()
                        WHERE id = ANY($1::bigint[])
                          AND recovered_at IS NULL
                        """,
                        recoverable_report_ids,
                    )
                    marked_reports = self._command_count(res) or len(recoverable_report_ids)

        return {
            'ok': True,
            'dry_run': bool(dry_run),
            'limit': safe_limit,
            'after_id': safe_after_id,
            'next_cursor': next_cursor,
            'has_more': has_more,
            'scanned': len(rows),
            'recoverable_reports': len(recoverable_report_ids),
            'unique_recoverable_attempts': len(work_items),
            'duplicates_collapsed': duplicates_collapsed,
            'legacy_anonymous_actor_rows': legacy_anonymous_actor_rows,
            'unique_questions': len(unique_questions),
            'recovered_answers': recovered_answers,
            'verified_answers': verified_answers,
            'applied_questions': applied_questions,
            'applied_answers': applied_answers,
            'marked_reports': marked_reports,
            'by_question_type': by_question_type,
            'by_original_reason': by_original_reason,
            'skipped': sum(skipped_by_reason.values()),
            'skipped_by_reason': skipped_by_reason,
            'samples': samples,
        }

    async def cleanup_v2_mc_contradictions(
        self,
        *,
        dry_run: bool = True,
        include_tables: bool = True,
        batch_limit: int | None = None,
    ) -> dict[str, Any]:
        assert self.pool is not None
        target_types = (
            ['multiple_choice', 'drag_table', 'matching_table', 'drag_order']
            if include_tables
            else ['multiple_choice']
        )
        async with self.pool.acquire() as conn, conn.transaction(readonly=dry_run):
            await conn.execute("SET LOCAL statement_timeout = '60000ms'")
            if batch_limit is not None:
                await conn.execute("SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='10s'")
            summary_rows = await conn.fetch(
                """
                SELECT q.question_type,
                       COUNT(*) AS answer_rows,
                       COUNT(DISTINCT (a.test_key, a.question_key)) AS question_count
                FROM openedu_v2_answers a
                JOIN openedu_v2_questions q
                    ON q.test_key = a.test_key AND q.question_key = a.question_key
                WHERE q.question_type = ANY($1::text[])
                  AND a.verified_count > 0
                  AND a.incorrect_count > 0
                GROUP BY q.question_type
                ORDER BY answer_rows DESC
                """,
                target_types,
            )
            sample_rows = await conn.fetch(
                """
                SELECT a.test_key,
                       a.question_key,
                       q.course_id,
                       q.question_type,
                       LEFT(q.prompt, 120) AS prompt_preview,
                       a.answer_text,
                       a.verified_count,
                       a.incorrect_count
                FROM openedu_v2_answers a
                JOIN openedu_v2_questions q
                    ON q.test_key = a.test_key AND q.question_key = a.question_key
                WHERE q.question_type = ANY($1::text[])
                  AND a.verified_count > 0
                  AND a.incorrect_count > 0
                ORDER BY (a.verified_count + a.incorrect_count) DESC
                LIMIT 5
                """,
                target_types,
            )

            by_question_type = {
                str(r['question_type']): {
                    'answer_rows': int(r['answer_rows'] or 0),
                    'question_count': int(r['question_count'] or 0),
                }
                for r in summary_rows
            }
            candidate_answers = sum(v['answer_rows'] for v in by_question_type.values())
            candidate_questions = sum(v['question_count'] for v in by_question_type.values())

            updated_answers = 0
            if not dry_run and candidate_answers > 0:
                skip_locked = 'SKIP LOCKED' if batch_limit is not None else ''
                res = await conn.execute(
                    f"""
                    WITH batch AS (
                        SELECT a.ctid FROM openedu_v2_answers a
                        JOIN openedu_v2_questions q USING (test_key, question_key)
                        WHERE q.question_type = ANY($1::text[])
                          AND a.verified_count > 0 AND a.incorrect_count > 0
                        ORDER BY a.test_key, a.question_key, a.answer_key
                        LIMIT $2 FOR UPDATE OF a {skip_locked}
                    )
                    UPDATE openedu_v2_answers a
                    SET incorrect_count = 0,
                        updated_at = NOW()
                    FROM openedu_v2_questions q
                    WHERE a.ctid IN (SELECT ctid FROM batch)
                      AND q.test_key = a.test_key
                      AND q.question_key = a.question_key
                      AND q.question_type = ANY($1::text[])
                      AND a.verified_count > 0
                      AND a.incorrect_count > 0
                    """,
                    target_types, batch_limit,
                )
                updated_answers = self._command_count(res)

        return {
            'ok': True,
            'dry_run': bool(dry_run),
            'target_types': target_types,
            'candidate_answers': candidate_answers,
            'candidate_questions': candidate_questions,
            'updated_answers': updated_answers,
            'by_question_type': by_question_type,
            'samples': [dict(r) for r in sample_rows],
        }

    async def get_admin_v2_courses_page(self, search: str = '', limit: int = 50, offset: int = 0) -> dict[str, Any]:
        assert self.pool is not None
        search_clean = search.strip()
        needle = '%' + search_clean + '%' if search_clean else ''
        async with self.pool.acquire() as conn:
            total = await conn.fetchval(
                """
                SELECT COUNT(*)
                FROM openedu_v2_courses
                WHERE $1::text = '' OR course_id ILIKE $1 OR title ILIKE $1 OR host ILIKE $1
                """,
                needle,
            )
            rows = await conn.fetch(
                """
                WITH page_courses AS (
                    SELECT c.course_id, c.host, c.title, c.updated_at
                    FROM openedu_v2_courses c
                    WHERE $3::text = '' OR c.course_id ILIKE $3 OR c.title ILIKE $3 OR c.host ILIKE $3
                    ORDER BY c.updated_at DESC
                    LIMIT $1 OFFSET $2
                ),
                chapter_counts AS (
                    SELECT ch.course_id, COUNT(*) AS chapter_count
                    FROM openedu_v2_chapters ch
                    JOIN page_courses p ON p.course_id = ch.course_id
                    GROUP BY ch.course_id
                ),
                sequential_counts AS (
                    SELECT s.course_id, COUNT(*) AS sequential_count
                    FROM openedu_v2_sequentials s
                    JOIN page_courses p ON p.course_id = s.course_id
                    GROUP BY s.course_id
                ),
                vertical_counts AS (
                    SELECT v.course_id, COUNT(*) AS vertical_count
                    FROM openedu_v2_verticals v
                    JOIN page_courses p ON p.course_id = v.course_id
                    GROUP BY v.course_id
                ),
                question_counts AS (
                    SELECT q.course_id, COUNT(*) AS question_count
                    FROM openedu_v2_questions q
                    JOIN page_courses p ON p.course_id = q.course_id
                    GROUP BY q.course_id
                ),
                attempt_counts AS (
                    SELECT t.course_id, COUNT(a.id) AS attempt_count
                    FROM openedu_v2_tests t
                    JOIN page_courses p ON p.course_id = t.course_id
                    JOIN openedu_v2_attempts a ON a.test_key = t.test_key
                    GROUP BY t.course_id
                )
                SELECT p.course_id, p.host, p.title, p.updated_at,
                       COALESCE(ch.chapter_count, 0) AS chapter_count,
                       COALESCE(s.sequential_count, 0) AS sequential_count,
                       COALESCE(v.vertical_count, 0) AS vertical_count,
                       COALESCE(q.question_count, 0) AS question_count,
                       COALESCE(a.attempt_count, 0) AS attempt_count
                FROM page_courses p
                LEFT JOIN chapter_counts ch ON ch.course_id = p.course_id
                LEFT JOIN sequential_counts s ON s.course_id = p.course_id
                LEFT JOIN vertical_counts v ON v.course_id = p.course_id
                LEFT JOIN question_counts q ON q.course_id = p.course_id
                LEFT JOIN attempt_counts a ON a.course_id = p.course_id
                ORDER BY p.updated_at DESC
                """,
                limit, offset, needle,
            )

            if needle:
                unmapped_exists = await conn.fetchval(
                    """
                    SELECT
                        EXISTS (
                            SELECT 1 FROM openedu_v2_tests
                            WHERE course_id = ''
                              AND (test_key ILIKE $1 OR host ILIKE $1 OR path ILIKE $1 OR title ILIKE $1)
                        )
                        OR EXISTS (
                            SELECT 1 FROM openedu_v2_questions
                            WHERE course_id = ''
                              AND (test_key ILIKE $1 OR question_key ILIKE $1 OR prompt ILIKE $1 OR vertical_id ILIKE $1)
                        )
                        OR EXISTS (
                            SELECT 1 FROM openedu_v2_parse_reports
                            WHERE course_id = ''
                              AND (test_key ILIKE $1 OR question_key ILIKE $1 OR prompt_preview ILIKE $1 OR vertical_id ILIKE $1)
                        )
                    """,
                    needle,
                )
            else:
                unmapped_exists = await conn.fetchval(
                    """
                    SELECT
                        EXISTS (SELECT 1 FROM openedu_v2_tests WHERE course_id = '')
                        OR EXISTS (SELECT 1 FROM openedu_v2_questions WHERE course_id = '')
                        OR EXISTS (SELECT 1 FROM openedu_v2_parse_reports WHERE course_id = '')
                    """,
                )

            row_items = [dict(r) for r in rows]
            if unmapped_exists:
                total = int(total or 0) + 1
                if offset == 0:
                    unmapped = await conn.fetchrow(
                        """
                        WITH test_keys AS (
                            SELECT test_key FROM openedu_v2_tests WHERE course_id = ''
                            UNION
                            SELECT test_key FROM openedu_v2_questions WHERE course_id = ''
                            UNION
                            SELECT test_key FROM openedu_v2_parse_reports WHERE course_id = ''
                        ),
                        timestamps AS (
                            SELECT updated_at FROM openedu_v2_tests WHERE course_id = ''
                            UNION ALL
                            SELECT updated_at FROM openedu_v2_questions WHERE course_id = ''
                            UNION ALL
                            SELECT created_at AS updated_at FROM openedu_v2_parse_reports WHERE course_id = ''
                            UNION ALL
                            SELECT created_at AS updated_at FROM openedu_v2_attempts WHERE test_key IN (SELECT test_key FROM test_keys)
                        )
                        SELECT
                            $1::text AS course_id,
                            COALESCE((SELECT host FROM openedu_v2_tests WHERE course_id = '' AND host != '' ORDER BY updated_at DESC LIMIT 1), '') AS host,
                            'Без курса / unmapped' AS title,
                            (SELECT MAX(updated_at) FROM timestamps) AS updated_at,
                            0 AS chapter_count,
                            0 AS sequential_count,
                            COUNT(DISTINCT NULLIF(COALESCE(q.vertical_id, t.vertical_id), '')) AS vertical_count,
                            COUNT(DISTINCT (q.test_key, q.question_key)) FILTER (WHERE q.test_key IS NOT NULL AND q.question_key IS NOT NULL) AS question_count,
                            (SELECT COUNT(*) FROM openedu_v2_attempts WHERE test_key IN (SELECT test_key FROM test_keys)) AS attempt_count
                        FROM openedu_v2_questions q
                        FULL OUTER JOIN openedu_v2_tests t ON t.test_key = q.test_key AND t.course_id = ''
                        WHERE COALESCE(q.course_id, '') = '' OR COALESCE(t.course_id, '') = ''
                        """,
                        OPENEDU_V2_UNMAPPED_COURSE_ID,
                    )
                    if unmapped:
                        row_items.insert(0, dict(unmapped))

        return {'total': int(total or 0), 'courses': row_items, 'search': search_clean}

    @limited_admin_query
    async def get_admin_v2_course_detail(self, course_id: str) -> dict[str, Any]:
        assert self.pool is not None
        course_filter = self._v2_admin_course_filter(course_id)
        async with self.pool.acquire() as conn:
            if course_id == OPENEDU_V2_UNMAPPED_COURSE_ID:
                unmapped_exists = await conn.fetchval(
                    """
                    SELECT
                        EXISTS (SELECT 1 FROM openedu_v2_tests WHERE course_id = '')
                        OR EXISTS (SELECT 1 FROM openedu_v2_questions WHERE course_id = '')
                        OR EXISTS (SELECT 1 FROM openedu_v2_parse_reports WHERE course_id = '')
                    """,
                )
                course = {
                    'course_id': OPENEDU_V2_UNMAPPED_COURSE_ID,
                    'host': await conn.fetchval(
                        "SELECT host FROM openedu_v2_tests WHERE course_id = '' AND host != '' ORDER BY updated_at DESC LIMIT 1",
                    ) or '',
                    'title': 'Без курса / unmapped',
                    'updated_at': await conn.fetchval(
                        """
                        SELECT MAX(updated_at)
                        FROM (
                            SELECT updated_at FROM openedu_v2_tests WHERE course_id = ''
                            UNION ALL
                            SELECT updated_at FROM openedu_v2_questions WHERE course_id = ''
                            UNION ALL
                            SELECT created_at AS updated_at FROM openedu_v2_parse_reports WHERE course_id = ''
                        ) x
                        """,
                    ),
                    'created_at': None,
                } if unmapped_exists else None
            else:
                course = await conn.fetchrow(
                    "SELECT * FROM openedu_v2_courses WHERE course_id = $1",
                    course_filter,
                )
            if not course:
                return {'course': None}
            counters = await conn.fetchrow(
                """
                SELECT
                    (SELECT COUNT(*) FROM openedu_v2_chapters WHERE course_id = $1) AS chapters,
                    (SELECT COUNT(*) FROM openedu_v2_sequentials WHERE course_id = $1) AS sequentials,
                    (SELECT COUNT(*) FROM openedu_v2_verticals WHERE course_id = $1) AS verticals,
                    (SELECT COUNT(*) FROM openedu_v2_questions WHERE course_id = $1) AS questions,
                    (SELECT COUNT(*) FROM openedu_v2_parse_reports WHERE course_id = $1) AS parse_reports
                """,
                course_filter,
            )
            chapters = await conn.fetch(
                """
                WITH sc AS (SELECT chapter_id, COUNT(*) AS n FROM openedu_v2_sequentials WHERE course_id = $1 GROUP BY chapter_id),
                     vc AS (SELECT chapter_id, COUNT(*) AS n FROM openedu_v2_verticals WHERE course_id = $1 GROUP BY chapter_id),
                     qc AS (SELECT chapter_id, COUNT(DISTINCT question_key) AS n FROM openedu_v2_questions WHERE course_id = $1 GROUP BY chapter_id)
                SELECT ch.chapter_id, ch.title, COALESCE(sc.n, 0) AS sequential_count,
                       COALESCE(vc.n, 0) AS vertical_count, COALESCE(qc.n, 0) AS question_count
                FROM openedu_v2_chapters ch
                LEFT JOIN sc USING (chapter_id) LEFT JOIN vc USING (chapter_id) LEFT JOIN qc USING (chapter_id)
                WHERE ch.course_id = $1
                ORDER BY ch.order_index, ch.title, ch.chapter_id
                """,
                course_filter,
            )
            sequentials = await conn.fetch(
                """
                SELECT s.chapter_id, s.sequential_id, s.title,
                       COUNT(DISTINCT v.vertical_id) AS vertical_count,
                       COUNT(DISTINCT q.question_key) AS question_count
                FROM openedu_v2_sequentials s
                LEFT JOIN openedu_v2_verticals v ON v.course_id = s.course_id AND v.sequential_id = s.sequential_id
                LEFT JOIN openedu_v2_questions q ON q.course_id = s.course_id AND q.sequential_id = s.sequential_id
                WHERE s.course_id = $1
                GROUP BY s.chapter_id, s.sequential_id, s.title, s.order_index
                ORDER BY s.order_index, s.title, s.sequential_id
                """,
                course_filter,
            )
            verticals = await conn.fetch(
                """
                SELECT v.chapter_id, v.sequential_id, v.vertical_id, v.title,
                       COUNT(DISTINCT q.question_key) AS question_count,
                       COUNT(DISTINCT t.test_key) AS test_count
                FROM openedu_v2_verticals v
                LEFT JOIN openedu_v2_questions q ON q.course_id = v.course_id AND q.vertical_id = v.vertical_id
                LEFT JOIN openedu_v2_tests t ON t.course_id = v.course_id AND t.vertical_id = v.vertical_id
                WHERE v.course_id = $1
                GROUP BY v.chapter_id, v.sequential_id, v.vertical_id, v.title, v.order_index
                ORDER BY v.order_index, v.title, v.vertical_id
                """,
                course_filter,
            )
            recent_questions = await conn.fetch(
                """
                SELECT q.test_key, q.question_key, q.prompt, q.question_type, q.question_fingerprint,
                       q.extension_version, q.build_id, q.parser_version, q.parser_source,
                       q.parse_confidence, q.chapter_id, q.sequential_id, q.vertical_id,
                       q.updated_at, q.completed_count,
                       COUNT(a.answer_key) AS answer_count,
                       COALESCE(SUM(a.verified_count), 0) AS verified_count,
                       COALESCE(SUM(a.incorrect_count), 0) AS incorrect_count,
                       COALESCE(SUM(a.fallback_count), 0) AS fallback_count
                FROM openedu_v2_questions q
                LEFT JOIN openedu_v2_answers a ON a.test_key = q.test_key AND a.question_key = q.question_key
                WHERE q.course_id = $1
                GROUP BY q.test_key, q.question_key, q.prompt, q.question_type, q.question_fingerprint,
                         q.extension_version, q.build_id, q.parser_version, q.parser_source,
                         q.parse_confidence, q.chapter_id, q.sequential_id, q.vertical_id,
                         q.updated_at, q.completed_count
                ORDER BY q.updated_at DESC
                LIMIT 300
                """,
                course_filter,
            )
            recent_answer_rows = await conn.fetch(
                """
                WITH recent AS (
                    SELECT test_key, question_key
                    FROM openedu_v2_questions
                    WHERE course_id = $1
                    ORDER BY updated_at DESC
                    LIMIT 300
                )
                SELECT a.test_key, a.question_key, a.answer_key, a.answer_text,
                       a.extension_version, a.build_id, a.parser_version,
                       a.verified_count, a.incorrect_count, a.fallback_count, a.updated_at
                FROM openedu_v2_answers a
                JOIN recent r ON r.test_key = a.test_key AND r.question_key = a.question_key
                ORDER BY a.verified_count DESC, a.fallback_count DESC, a.updated_at DESC
                """,
                course_filter,
            )
            version_stats = await conn.fetch(
                """
                SELECT COALESCE(NULLIF(extension_version, ''), 'unknown') AS extension_version,
                       COALESCE(NULLIF(parser_version, ''), 'unknown') AS parser_version,
                       COALESCE(NULLIF(build_id, ''), 'unknown') AS build_id,
                       COUNT(*) AS question_count,
                       AVG(parse_confidence) AS avg_confidence
                FROM openedu_v2_questions
                WHERE course_id = $1
                GROUP BY COALESCE(NULLIF(extension_version, ''), 'unknown'),
                         COALESCE(NULLIF(parser_version, ''), 'unknown'),
                         COALESCE(NULLIF(build_id, ''), 'unknown')
                ORDER BY question_count DESC, extension_version DESC
                LIMIT 30
                """,
                course_filter,
            )
            type_stats = await conn.fetch(
                """
                SELECT question_type,
                       COUNT(*) AS question_count,
                       AVG(parse_confidence) AS avg_confidence,
                       SUM(CASE WHEN parse_confidence < 0.45 THEN 1 ELSE 0 END) AS low_confidence_count
                FROM openedu_v2_questions
                WHERE course_id = $1
                GROUP BY question_type
                ORDER BY question_count DESC, question_type
                """,
                course_filter,
            )
            reports = await conn.fetch(
                """
                SELECT id, question_key, vertical_id, reason, prompt_preview, question_type,
                       parser_version, parser_source, parse_confidence, created_at
                FROM openedu_v2_parse_reports
                WHERE course_id = $1
                ORDER BY created_at DESC
                LIMIT 40
                """,
                course_filter,
            )
        answers_by_question: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for row in recent_answer_rows:
            item = dict(row)
            answers_by_question.setdefault((item['test_key'], item['question_key']), []).append(item)

        recent_question_items: list[dict[str, Any]] = []
        for row in recent_questions:
            item = dict(row)
            item['answers'] = answers_by_question.get((item['test_key'], item['question_key']), [])[:8]
            recent_question_items.append(item)

        questions_by_vertical: dict[str, list[dict[str, Any]]] = {}
        orphan_questions: list[dict[str, Any]] = []
        for item in recent_question_items:
            vertical_id = str(item.get('vertical_id') or '')
            if vertical_id:
                questions_by_vertical.setdefault(vertical_id, []).append(item)
            else:
                orphan_questions.append(item)

        vertical_items = [dict(r) for r in verticals]
        known_vertical_ids = {str(item.get('vertical_id') or '') for item in vertical_items}
        for vertical_id, question_items in questions_by_vertical.items():
            if not vertical_id or vertical_id in known_vertical_ids:
                continue
            first_question = question_items[0] if question_items else {}
            vertical_items.append({
                'chapter_id': str(first_question.get('chapter_id') or ''),
                'sequential_id': str(first_question.get('sequential_id') or ''),
                'vertical_id': vertical_id,
                'title': '',
                'question_count': len(question_items),
                'test_count': len({str(q.get('test_key') or '') for q in question_items if q.get('test_key')}),
            })

        verticals_by_seq: dict[str, list[dict[str, Any]]] = {}
        for item in vertical_items:
            item['questions'] = questions_by_vertical.get(str(item.get('vertical_id') or ''), [])
            verticals_by_seq.setdefault(item.get('sequential_id') or '', []).append(item)

        sequential_items = [dict(r) for r in sequentials]
        known_sequential_ids = {str(item.get('sequential_id') or '') for item in sequential_items}
        for sequential_id, seq_verticals in verticals_by_seq.items():
            if sequential_id in known_sequential_ids:
                continue
            first_vertical = seq_verticals[0] if seq_verticals else {}
            sequential_items.append({
                'chapter_id': str(first_vertical.get('chapter_id') or ''),
                'sequential_id': sequential_id,
                'title': 'Без sequence' if not sequential_id else sequential_id,
                'vertical_count': len(seq_verticals),
                'question_count': sum(int(v.get('question_count') or 0) for v in seq_verticals),
            })

        chapter_items = [dict(r) for r in chapters]
        known_chapter_ids = {str(item.get('chapter_id') or '') for item in chapter_items}
        for item in sequential_items:
            chapter_id = str(item.get('chapter_id') or '')
            if chapter_id in known_chapter_ids:
                continue
            known_chapter_ids.add(chapter_id)
            chapter_items.append({
                'chapter_id': chapter_id,
                'title': 'Без раздела' if not chapter_id else chapter_id,
                'sequential_count': 0,
                'vertical_count': 0,
                'question_count': 0,
            })

        def is_synthetic_hierarchy_id(value: Any) -> bool:
            return str(value or '').startswith(('chapter@', 'sequential@', 'vertical@'))

        def chapter_group_key(item: dict[str, Any]) -> str:
            title = collapse_whitespace(item.get('title') or '')
            if title and title != 'Без раздела':
                return 'title:' + title.casefold()
            return 'id:' + str(item.get('chapter_id') or '')

        chapter_groups: dict[str, dict[str, Any]] = {}
        for item in chapter_items:
            chapter_id = str(item.get('chapter_id') or '')
            key = chapter_group_key(item)
            existing = chapter_groups.get(key)
            if not existing:
                chapter_groups[key] = {
                    'chapter_id': chapter_id,
                    'title': item.get('title') or ('Без раздела' if not chapter_id else chapter_id),
                    'sequential_count': 0,
                    'vertical_count': 0,
                    'question_count': 0,
                    'sequentials': [],
                    '_aliases': [chapter_id],
                }
                continue

            existing_id = str(existing.get('chapter_id') or '')
            existing.setdefault('_aliases', []).append(chapter_id)
            if is_synthetic_hierarchy_id(existing_id) and chapter_id and not is_synthetic_hierarchy_id(chapter_id):
                existing['chapter_id'] = chapter_id
                existing_id = chapter_id
            if not existing.get('title') or str(existing.get('title')) == existing_id:
                existing['title'] = item.get('title') or existing.get('title') or chapter_id

        chapter_aliases: dict[str, str] = {}
        for item in chapter_groups.values():
            canonical_id = str(item.get('chapter_id') or '')
            for alias in item.get('_aliases') or []:
                chapter_aliases[str(alias or '')] = canonical_id

        canonical_chapter_ids = {str(item.get('chapter_id') or '') for item in chapter_groups.values()}
        sequentials_by_chapter: dict[str, list[dict[str, Any]]] = {}
        for item in sequential_items:
            item['verticals'] = verticals_by_seq.get(item.get('sequential_id') or '', [])
            item['vertical_count'] = len(item['verticals'])
            item['question_count'] = sum(int(v.get('question_count') or 0) for v in item['verticals'])
            raw_chapter_id = str(item.get('chapter_id') or '')
            chapter_id = chapter_aliases.get(raw_chapter_id, raw_chapter_id)
            item['chapter_id'] = chapter_id
            for vertical in item['verticals']:
                vertical['chapter_id'] = chapter_id
            if chapter_id not in canonical_chapter_ids:
                chapter_groups['id:' + chapter_id] = {
                    'chapter_id': chapter_id,
                    'title': 'Без раздела' if not chapter_id else chapter_id,
                    'sequential_count': 0,
                    'vertical_count': 0,
                    'question_count': 0,
                    'sequentials': [],
                    '_aliases': [chapter_id],
                }
                canonical_chapter_ids.add(chapter_id)
            sequentials_by_chapter.setdefault(chapter_id, []).append(item)

        chapter_items = list(chapter_groups.values())
        for item in chapter_items:
            item.pop('_aliases', None)
            seqs = sequentials_by_chapter.get(str(item.get('chapter_id') or ''), [])
            item['sequentials'] = seqs
            item['sequential_count'] = len(seqs)
            item['vertical_count'] = sum(int(seq.get('vertical_count') or 0) for seq in seqs)
            item['question_count'] = sum(int(seq.get('question_count') or 0) for seq in seqs)

        counters_dict = dict(counters or {})
        counters_dict['chapters'] = len(chapter_items)
        counters_dict['sequentials'] = len(sequential_items)
        counters_dict['verticals'] = len(vertical_items)

        return {
            'course': dict(course),
            'counters': counters_dict,
            'chapters': chapter_items,
            'sequentials': sequential_items,
            'verticals': vertical_items,
            'recent_questions': recent_question_items,
            'orphan_questions': orphan_questions,
            'version_stats': [dict(r) for r in version_stats],
            'type_stats': [dict(r) for r in type_stats],
            'reports': [dict(r) for r in reports],
        }

    async def delete_admin_v2_question(self, test_key: str, question_key: str) -> dict[str, int]:
        assert self.pool is not None
        test_key = str(test_key or '').strip()
        question_key = str(question_key or '').strip()
        if not test_key or not question_key:
            return {}

        deleted: dict[str, int] = {}
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                deleted['parse_reports'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_parse_reports WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
                deleted['participant_state'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_participant_question_state WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
                deleted['answers'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_answers WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
                deleted['questions'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_questions WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
        return deleted

    async def _delete_admin_v2_scope(self, course_id: str, chapter_id: str = '', sequential_id: str = '') -> dict[str, int]:
        assert self.pool is not None
        course_filter = self._v2_admin_course_filter(course_id)
        chapter_id = str(chapter_id or '').strip()
        sequential_id = str(sequential_id or '').strip()
        if not course_filter or (not chapter_id and not sequential_id):
            return {}

        deleted: dict[str, int] = {}
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                vertical_rows = await conn.fetch(
                    """
                    SELECT vertical_id FROM openedu_v2_verticals
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT vertical_id FROM openedu_v2_tests
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT vertical_id FROM openedu_v2_questions
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT vertical_id FROM openedu_v2_frames
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    """,
                    course_filter, chapter_id, sequential_id,
                )
                vertical_ids = [str(row['vertical_id']) for row in vertical_rows if row['vertical_id']]

                test_rows = await conn.fetch(
                    """
                    SELECT test_key FROM openedu_v2_tests
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT test_key FROM openedu_v2_questions
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT test_key FROM openedu_v2_frames
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    UNION
                    SELECT test_key FROM openedu_v2_parse_reports
                    WHERE course_id = $1 AND vertical_id = ANY($4::text[])
                    """,
                    course_filter, chapter_id, sequential_id, vertical_ids,
                )
                test_keys = [str(row['test_key']) for row in test_rows if row['test_key']]

                deleted['parse_reports'] = self._command_count(await conn.execute(
                    """
                    DELETE FROM openedu_v2_parse_reports
                    WHERE course_id = $1
                      AND (
                          vertical_id = ANY($2::text[])
                          OR test_key = ANY($3::text[])
                      )
                    """,
                    course_filter, vertical_ids, test_keys,
                ))
                deleted['participant_state'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_participant_question_state WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['answers'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_answers WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['questions'] = self._command_count(await conn.execute(
                    """
                    DELETE FROM openedu_v2_questions
                    WHERE test_key = ANY($4::text[])
                       OR (
                           course_id = $1
                           AND ($2 = '' OR chapter_id = $2)
                           AND ($3 = '' OR sequential_id = $3)
                       )
                    """,
                    course_filter, chapter_id, sequential_id, test_keys,
                ))
                deleted['attempts'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_attempts WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['frames'] = self._command_count(await conn.execute(
                    """
                    DELETE FROM openedu_v2_frames
                    WHERE test_key = ANY($4::text[])
                       OR (
                           course_id = $1
                           AND ($2 = '' OR chapter_id = $2)
                           AND ($3 = '' OR sequential_id = $3)
                       )
                    """,
                    course_filter, chapter_id, sequential_id, test_keys,
                ))
                deleted['tests'] = self._command_count(await conn.execute(
                    """
                    DELETE FROM openedu_v2_tests
                    WHERE test_key = ANY($4::text[])
                       OR (
                           course_id = $1
                           AND ($2 = '' OR chapter_id = $2)
                           AND ($3 = '' OR sequential_id = $3)
                       )
                    """,
                    course_filter, chapter_id, sequential_id, test_keys,
                ))
                deleted['verticals'] = self._command_count(await conn.execute(
                    """
                    DELETE FROM openedu_v2_verticals
                    WHERE course_id = $1 AND ($2 = '' OR chapter_id = $2) AND ($3 = '' OR sequential_id = $3)
                    """,
                    course_filter, chapter_id, sequential_id,
                ))
                if sequential_id:
                    deleted['sequentials'] = self._command_count(await conn.execute(
                        "DELETE FROM openedu_v2_sequentials WHERE course_id = $1 AND sequential_id = $2",
                        course_filter, sequential_id,
                    ))
                    deleted['chapters'] = 0
                else:
                    deleted['sequentials'] = self._command_count(await conn.execute(
                        "DELETE FROM openedu_v2_sequentials WHERE course_id = $1 AND chapter_id = $2",
                        course_filter, chapter_id,
                    ))
                    deleted['chapters'] = self._command_count(await conn.execute(
                        "DELETE FROM openedu_v2_chapters WHERE course_id = $1 AND chapter_id = $2",
                        course_filter, chapter_id,
                    ))
        return deleted

    async def delete_admin_v2_chapter(self, course_id: str, chapter_id: str) -> dict[str, int]:
        return await self._delete_admin_v2_scope(course_id, chapter_id=chapter_id)

    async def delete_admin_v2_sequential(self, course_id: str, sequential_id: str) -> dict[str, int]:
        return await self._delete_admin_v2_scope(course_id, sequential_id=sequential_id)

    async def delete_admin_v2_course(self, course_id: str) -> dict[str, int]:
        assert self.pool is not None
        course_filter = self._v2_admin_course_filter(course_id)
        deleted: dict[str, int] = {}
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                test_rows = await conn.fetch(
                    """
                    SELECT test_key FROM openedu_v2_tests WHERE course_id = $1
                    UNION
                    SELECT test_key FROM openedu_v2_questions WHERE course_id = $1
                    UNION
                    SELECT test_key FROM openedu_v2_parse_reports WHERE course_id = $1
                    """,
                    course_filter,
                )
                test_keys = [str(row['test_key']) for row in test_rows if row['test_key']]

                deleted['parse_reports'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_parse_reports WHERE course_id = $1 OR test_key = ANY($2::text[])",
                    course_filter, test_keys,
                ))
                deleted['participant_state'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_participant_question_state WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['answers'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_answers WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['questions'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_questions WHERE course_id = $1 OR test_key = ANY($2::text[])",
                    course_filter, test_keys,
                ))
                deleted['attempts'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_attempts WHERE test_key = ANY($1::text[])",
                    test_keys,
                ))
                deleted['frames'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_frames WHERE course_id = $1 OR test_key = ANY($2::text[])",
                    course_filter, test_keys,
                ))
                deleted['tests'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_tests WHERE course_id = $1 OR test_key = ANY($2::text[])",
                    course_filter, test_keys,
                ))
                deleted['verticals'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_verticals WHERE course_id = $1",
                    course_filter,
                ))
                deleted['sequentials'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_sequentials WHERE course_id = $1",
                    course_filter,
                ))
                deleted['chapters'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_chapters WHERE course_id = $1",
                    course_filter,
                ))
                deleted['courses'] = 0 if course_id == OPENEDU_V2_UNMAPPED_COURSE_ID else self._command_count(await conn.execute(
                    "DELETE FROM openedu_v2_courses WHERE course_id = $1",
                    course_filter,
                ))
        return deleted

    async def delete_admin_v2_all(self) -> dict[str, int]:
        assert self.pool is not None
        deleted: dict[str, int] = {}
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                for table in (
                    'openedu_v2_parse_reports',
                    'openedu_v2_participant_question_state',
                    'openedu_v2_answers',
                    'openedu_v2_questions',
                    'openedu_v2_attempts',
                    'openedu_v2_frames',
                    'openedu_v2_tests',
                    'openedu_v2_verticals',
                    'openedu_v2_sequentials',
                    'openedu_v2_chapters',
                    'openedu_v2_courses',
                ):
                    deleted[table.replace('openedu_v2_', '')] = self._command_count(await conn.execute(f'DELETE FROM {table}'))
        return deleted

    async def get_admin_users_page(self, search: str = '', limit: int = 50, offset: int = 0, suspicious: bool = False) -> dict[str, Any]:
        assert self.pool is not None
        search_clean = search.strip()
        needle = '%' + search_clean + '%' if search_clean else ''
        search_expr_1 = """(u.telegram_username ILIKE $1 OR u.telegram_first_name ILIKE $1
                OR u.telegram_id::text ILIKE $1 OR u.id::text ILIKE $1 OR u.latest_extension_version ILIKE $1)"""
        search_expr_3 = search_expr_1.replace('$1', '$3')
        args = [needle] if needle else []
        if suspicious:
            where_total = f'WHERE {search_expr_1}' if needle else ''
            where_rows = f'WHERE {search_expr_3}' if needle else ''
            total_query = f"""
                WITH {devices.concurrent_stats_ctes(include_totals=False)},
                suspicious_ids AS (
                    SELECT user_id FROM device_peaks
                    WHERE concurrent_devices_7d >= {devices.CONCURRENT_THRESHOLD}
                    UNION
                    SELECT user_id FROM user_subnet_daily
                    WHERE metric_date >= {devices.TODAY} - 6
                    GROUP BY user_id
                    HAVING COUNT(DISTINCT subnet_hash) >= {devices.NETWORK_THRESHOLD}
                )
                SELECT COUNT(*)
                FROM users u
                JOIN suspicious_ids sid ON sid.user_id = u.id
                {where_total}
            """
            users_query = f"""
                WITH {devices.concurrent_stats_ctes()},
                subnet_stats AS (
                    SELECT s.user_id, COUNT(DISTINCT s.subnet_hash)::int AS subnets_7d
                    FROM user_subnet_daily s
                    WHERE s.metric_date >= {devices.TODAY} - 6
                    GROUP BY s.user_id
                ),
                suspicious_ids AS (
                    SELECT user_id FROM device_peaks
                    WHERE concurrent_devices_7d >= {devices.CONCURRENT_THRESHOLD}
                    UNION
                    SELECT user_id FROM subnet_stats
                    WHERE subnets_7d >= {devices.NETWORK_THRESHOLD}
                ),
                page_users AS (
                    SELECT u.id, u.telegram_id, u.telegram_username, u.telegram_first_name,
                           u.is_active, u.created_at, u.last_active_at,
                           u.latest_extension_version, u.latest_build_id, u.latest_parser_version,
                           u.latest_client_platform, u.latest_client_id, u.latest_client_seen_at,
                           COALESCE(dp.concurrent_devices_7d, 0) AS concurrent_devices_7d,
                           COALESCE(dt.total_installs_7d, 0) AS total_installs_7d,
                           COALESCE(sn.subnets_7d, 0) AS subnets_7d
                    FROM suspicious_ids sid
                    JOIN users u ON u.id = sid.user_id
                    LEFT JOIN device_peaks dp ON dp.user_id = u.id
                    LEFT JOIN device_totals dt ON dt.user_id = u.id
                    LEFT JOIN subnet_stats sn ON sn.user_id = u.id
                    {where_rows}
                    ORDER BY COALESCE(dp.concurrent_devices_7d, 0) DESC,
                             COALESCE(sn.subnets_7d, 0) DESC,
                             u.last_active_at DESC
                    LIMIT $1 OFFSET $2
                ),
                v2_state_stats AS (
                    SELECT ps.user_id,
                           COUNT(DISTINCT ps.test_key) AS tests_count,
                           COUNT(*) AS questions_count,
                           COUNT(*) FILTER (WHERE ps.is_correct) AS completions_count
                    FROM openedu_v2_participant_question_state ps
                    JOIN page_users pu ON pu.id = ps.user_id
                    GROUP BY ps.user_id
                ),
                v2_attempt_stats AS (
                    SELECT a.user_id,
                           COUNT(*) AS attempts_count
                    FROM openedu_v2_attempts a
                    JOIN page_users pu ON pu.id = a.user_id
                    GROUP BY a.user_id
                )
                SELECT pu.concurrent_devices_7d,
                       pu.total_installs_7d,
                       pu.subnets_7d,
                       pu.concurrent_devices_7d AS devices,
                       pu.subnets_7d AS networks,
                       pu.id, pu.telegram_id, pu.telegram_username, pu.telegram_first_name,
                       pu.is_active, pu.created_at, pu.last_active_at,
                       pu.latest_extension_version, pu.latest_build_id, pu.latest_parser_version,
                       pu.latest_client_platform, pu.latest_client_id, pu.latest_client_seen_at,
                       COALESCE(s.tests_count, 0) AS tests_count,
                       COALESCE(s.questions_count, 0) AS questions_count,
                       COALESCE(s.completions_count, 0) AS completions_count,
                       COALESCE(a.attempts_count, 0) AS attempts_count
                FROM page_users pu
                LEFT JOIN v2_state_stats s ON s.user_id = pu.id
                LEFT JOIN v2_attempt_stats a ON a.user_id = pu.id
                ORDER BY pu.concurrent_devices_7d DESC,
                         pu.subnets_7d DESC,
                         pu.last_active_at DESC
            """
        else:
            where_total = f'WHERE {search_expr_1}' if needle else ''
            where_rows = f'WHERE {search_expr_3}' if needle else ''
            total_query = 'SELECT COUNT(*) FROM users u ' + where_total
            users_query = f"""
                WITH page_users AS (
                    SELECT u.id, u.telegram_id, u.telegram_username, u.telegram_first_name,
                           u.is_active, u.created_at, u.last_active_at,
                           u.latest_extension_version, u.latest_build_id, u.latest_parser_version,
                           u.latest_client_platform, u.latest_client_id, u.latest_client_seen_at
                    FROM users u
                    {where_rows}
                    ORDER BY u.last_active_at DESC
                    LIMIT $1 OFFSET $2
                ),
                {devices.concurrent_stats_ctes('JOIN page_users pu ON pu.id = d.user_id')},
                subnet_stats AS (
                    SELECT s.user_id, COUNT(DISTINCT s.subnet_hash)::int AS subnets_7d
                    FROM user_subnet_daily s
                    JOIN page_users pu ON pu.id = s.user_id
                    WHERE s.metric_date >= {devices.TODAY} - 6
                    GROUP BY s.user_id
                ),
                v2_state_stats AS (
                    SELECT ps.user_id,
                           COUNT(DISTINCT ps.test_key) AS tests_count,
                           COUNT(*) AS questions_count,
                           COUNT(*) FILTER (WHERE ps.is_correct) AS completions_count
                    FROM openedu_v2_participant_question_state ps
                    JOIN page_users pu ON pu.id = ps.user_id
                    GROUP BY ps.user_id
                ),
                v2_attempt_stats AS (
                    SELECT a.user_id,
                           COUNT(*) AS attempts_count
                    FROM openedu_v2_attempts a
                    JOIN page_users pu ON pu.id = a.user_id
                    GROUP BY a.user_id
                )
                SELECT COALESCE(dp.concurrent_devices_7d, 0) AS concurrent_devices_7d,
                       COALESCE(dt.total_installs_7d, 0) AS total_installs_7d,
                       COALESCE(sn.subnets_7d, 0) AS subnets_7d,
                       COALESCE(dp.concurrent_devices_7d, 0) AS devices,
                       COALESCE(sn.subnets_7d, 0) AS networks,
                       pu.id, pu.telegram_id, pu.telegram_username, pu.telegram_first_name,
                       pu.is_active, pu.created_at, pu.last_active_at,
                       pu.latest_extension_version, pu.latest_build_id, pu.latest_parser_version,
                       pu.latest_client_platform, pu.latest_client_id, pu.latest_client_seen_at,
                       COALESCE(s.tests_count, 0) AS tests_count,
                       COALESCE(s.questions_count, 0) AS questions_count,
                       COALESCE(s.completions_count, 0) AS completions_count,
                       COALESCE(a.attempts_count, 0) AS attempts_count
                FROM page_users pu
                LEFT JOIN device_peaks dp ON dp.user_id = pu.id
                LEFT JOIN device_totals dt ON dt.user_id = pu.id
                LEFT JOIN subnet_stats sn ON sn.user_id = pu.id
                LEFT JOIN v2_state_stats s ON s.user_id = pu.id
                LEFT JOIN v2_attempt_stats a ON a.user_id = pu.id
                ORDER BY pu.last_active_at DESC
            """
        async with self.pool.acquire() as conn:
            total = await conn.fetchval(total_query, *args)
            rows = await conn.fetch(users_query, limit, offset, *args)
            users = [dict(r) for r in rows]
            await add_lms_activity(conn, {u['id']: u for u in users})
        return {'total': int(total or 0), 'users': users, 'search': search_clean}

    async def get_admin_user_detail(self, user_id: int) -> dict[str, Any]:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            user = await conn.fetchrow(
                """
                SELECT id, telegram_id, telegram_username, telegram_first_name,
                       is_active, created_at, last_active_at,
                       latest_extension_version, latest_build_id, latest_parser_version,
                       latest_client_platform, latest_client_id, latest_client_seen_at
                FROM users
                WHERE id = $1
                """,
                user_id,
            )
            if not user:
                return {'user': None}

            observations = await devices.detail(conn, user_id)
            counters = await conn.fetchrow(
                """
                SELECT
                    (SELECT COUNT(DISTINCT test_key) FROM openedu_v2_participant_question_state WHERE user_id = $1) AS tests_count,
                    (SELECT COUNT(*) FROM openedu_v2_participant_question_state WHERE user_id = $1) AS questions_count,
                    (SELECT COUNT(*) FROM openedu_v2_participant_question_state WHERE user_id = $1 AND is_correct) AS completions_count,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE user_id = $1) AS attempts_count,
                    (SELECT COUNT(*) FROM openedu_v2_attempts WHERE user_id = $1 AND created_at > NOW() - INTERVAL '24 hours') AS attempts_24h,
                    (SELECT COUNT(*) FROM openedu_participant_question_state WHERE user_id = $1) AS legacy_questions_count
                """,
                user_id,
            )
            tests = await conn.fetch(
                """
                SELECT t.test_key, t.host, t.path, t.title, t.course_id,
                       COUNT(ps.question_key) AS questions_count,
                       COUNT(*) FILTER (WHERE ps.is_correct) AS completions_count,
                       MAX(ps.updated_at) AS last_activity_at
                FROM openedu_v2_participant_question_state ps
                JOIN openedu_v2_tests t ON t.test_key = ps.test_key
                WHERE ps.user_id = $1
                GROUP BY t.test_key, t.host, t.path, t.title, t.course_id
                ORDER BY last_activity_at DESC
                LIMIT 30
                """,
                user_id,
            )
            attempts = await conn.fetch(
                """
                SELECT a.id, a.test_key, a.completed, a.extension_version, a.created_at,
                       t.host, t.path, t.title, t.course_id
                FROM openedu_v2_attempts a
                LEFT JOIN openedu_v2_tests t ON t.test_key = a.test_key
                WHERE a.user_id = $1
                ORDER BY a.created_at DESC
                LIMIT 30
                """,
                user_id,
            )

            counters = dict(counters or {})
            lms_tests = await add_lms_activity(conn, {user_id: counters}, detail=True)

        return {
            'user': dict(user), 'observations': observations,
            'counters': counters, 'lms_tests': lms_tests,
            'tests': [dict(r) for r in tests],
            'attempts': [dict(r) for r in attempts],
        }

    async def get_admin_tests_page(self, search: str = '', limit: int = 50, offset: int = 0) -> dict[str, Any]:
        assert self.pool is not None
        needle = '%' + search.strip() + '%' if search.strip() else ''
        async with self.pool.acquire() as conn:
            if needle:
                total = await conn.fetchval(
                    """
                    SELECT COUNT(*)
                    FROM openedu_tests
                    WHERE test_key ILIKE $1 OR host ILIKE $1 OR path ILIKE $1 OR title ILIKE $1
                    """,
                    needle,
                )
                where_clause = "WHERE t.test_key ILIKE $3 OR t.host ILIKE $3 OR t.path ILIKE $3 OR t.title ILIKE $3"
                rows = await conn.fetch(
                    f"""
                    SELECT t.test_key, t.host, t.path, t.title, t.updated_at,
                           (SELECT COUNT(*) FROM openedu_questions q WHERE q.test_key = t.test_key) AS question_count,
                           (SELECT COALESCE(SUM(q.completed_count), 0) FROM openedu_questions q WHERE q.test_key = t.test_key) AS completed_count,
                           (SELECT COUNT(DISTINCT a.user_id) FROM openedu_attempts a WHERE a.test_key = t.test_key AND a.user_id IS NOT NULL) AS unique_users,
                           (SELECT COUNT(*) FROM openedu_attempts a WHERE a.test_key = t.test_key) AS attempts_count
                    FROM openedu_tests t
                    {where_clause}
                    ORDER BY t.updated_at DESC
                    LIMIT $1 OFFSET $2
                    """,
                    limit, offset, needle,
                )
                return {'total': total, 'tests': [dict(r) for r in rows], 'search': search.strip()}

            total = await conn.fetchval("SELECT COUNT(*) FROM openedu_tests")
            rows = await conn.fetch(
                """
                SELECT t.test_key, t.host, t.path, t.title, t.updated_at,
                       (SELECT COUNT(*) FROM openedu_questions q WHERE q.test_key = t.test_key) AS question_count,
                       (SELECT COALESCE(SUM(q.completed_count), 0) FROM openedu_questions q WHERE q.test_key = t.test_key) AS completed_count,
                       (SELECT COUNT(DISTINCT a.user_id) FROM openedu_attempts a WHERE a.test_key = t.test_key AND a.user_id IS NOT NULL) AS unique_users,
                       (SELECT COUNT(*) FROM openedu_attempts a WHERE a.test_key = t.test_key) AS attempts_count
                FROM openedu_tests t
                ORDER BY t.updated_at DESC
                LIMIT $1 OFFSET $2
                """,
                limit, offset,
            )
        return {'total': total, 'tests': [dict(r) for r in rows], 'search': search.strip()}

    async def get_admin_test_detail(self, test_key: str, limit: int = 50, offset: int = 0) -> dict[str, Any]:
        assert self.pool is not None
        async with self.pool.acquire() as conn:
            test = await conn.fetchrow(
                "SELECT test_key, host, path, title, created_at, updated_at FROM openedu_tests WHERE test_key = $1",
                test_key,
            )
            if not test:
                return {'test': None}

            counters = await conn.fetchrow(
                """
                SELECT
                    (SELECT COUNT(*) FROM openedu_questions WHERE test_key = $1) AS questions_count,
                    (SELECT COALESCE(SUM(completed_count), 0) FROM openedu_questions WHERE test_key = $1) AS completed_count,
                    (SELECT COUNT(*) FROM openedu_attempts WHERE test_key = $1) AS attempts_count,
                    (SELECT COUNT(DISTINCT user_id) FROM openedu_attempts WHERE test_key = $1 AND user_id IS NOT NULL) AS unique_users
                """,
                test_key,
            )
            total_questions = await conn.fetchval(
                "SELECT COUNT(*) FROM openedu_questions WHERE test_key = $1",
                test_key,
            )
            questions = await conn.fetch(
                """
                SELECT q.test_key, q.question_key, q.prompt, q.completed_count, q.updated_at,
                       COUNT(a.answer_key) AS answers_count,
                       COALESCE(SUM(a.verified_count), 0) AS verified_count,
                       COALESCE(SUM(a.incorrect_count), 0) AS incorrect_count,
                       COALESCE(SUM(a.fallback_count), 0) AS fallback_count
                FROM openedu_questions q
                LEFT JOIN openedu_answer_stats a
                    ON a.test_key = q.test_key AND a.question_key = q.question_key
                WHERE q.test_key = $1
                GROUP BY q.test_key, q.question_key, q.prompt, q.completed_count, q.updated_at
                ORDER BY q.updated_at DESC
                LIMIT $2 OFFSET $3
                """,
                test_key, limit, offset,
            )
            users = await conn.fetch(
                """
                SELECT u.id, u.telegram_id, u.telegram_username, u.telegram_first_name,
                       COUNT(ps.question_key) AS questions_count,
                       COUNT(*) FILTER (WHERE ps.is_correct) AS completions_count,
                       MAX(ps.updated_at) AS last_activity_at
                FROM openedu_participant_question_state ps
                JOIN users u ON u.id = ps.user_id
                WHERE ps.test_key = $1
                GROUP BY u.id
                ORDER BY last_activity_at DESC
                LIMIT 20
                """,
                test_key,
            )

        return {
            'test': dict(test),
            'counters': dict(counters or {}),
            'total_questions': total_questions,
            'questions': [dict(r) for r in questions],
            'users': [dict(r) for r in users],
        }

    async def get_admin_questions_page(self, search: str = '', limit: int = 50, offset: int = 0) -> dict[str, Any]:
        assert self.pool is not None
        needle = '%' + search.strip() + '%' if search.strip() else ''

        async with self.pool.acquire() as conn:
            if needle:
                total = await conn.fetchval(
                    """
                    SELECT COUNT(*)
                    FROM openedu_questions q
                    LEFT JOIN openedu_tests t ON t.test_key = q.test_key
                    WHERE q.prompt ILIKE $1
                       OR q.question_key ILIKE $1
                       OR t.path ILIKE $1
                       OR t.title ILIKE $1
                    """,
                    needle,
                )
                rows = await conn.fetch(
                    """
                    SELECT
                        q.test_key,
                        q.question_key,
                        q.prompt,
                        q.completed_count,
                        q.updated_at,
                        t.host,
                        t.path,
                        t.title,
                        COUNT(a.answer_key) AS answers_count,
                        COALESCE(SUM(a.verified_count), 0) AS verified_count,
                        COALESCE(SUM(a.incorrect_count), 0) AS incorrect_count,
                        COALESCE(SUM(a.fallback_count), 0) AS fallback_count
                    FROM openedu_questions q
                    LEFT JOIN openedu_tests t ON t.test_key = q.test_key
                    LEFT JOIN openedu_answer_stats a
                        ON a.test_key = q.test_key
                        AND a.question_key = q.question_key
                    WHERE q.prompt ILIKE $1
                       OR q.question_key ILIKE $1
                       OR t.path ILIKE $1
                       OR t.title ILIKE $1
                    GROUP BY q.test_key, q.question_key, q.prompt, q.completed_count, q.updated_at, t.host, t.path, t.title
                    ORDER BY q.updated_at DESC
                    LIMIT $2 OFFSET $3
                    """,
                    needle,
                    limit,
                    offset,
                )
            else:
                total = await conn.fetchval("SELECT COUNT(*) FROM openedu_questions")
                rows = await conn.fetch(
                    """
                    SELECT
                        q.test_key,
                        q.question_key,
                        q.prompt,
                        q.completed_count,
                        q.updated_at,
                        t.host,
                        t.path,
                        t.title,
                        COUNT(a.answer_key) AS answers_count,
                        COALESCE(SUM(a.verified_count), 0) AS verified_count,
                        COALESCE(SUM(a.incorrect_count), 0) AS incorrect_count,
                        COALESCE(SUM(a.fallback_count), 0) AS fallback_count
                    FROM openedu_questions q
                    LEFT JOIN openedu_tests t ON t.test_key = q.test_key
                    LEFT JOIN openedu_answer_stats a
                        ON a.test_key = q.test_key
                        AND a.question_key = q.question_key
                    GROUP BY q.test_key, q.question_key, q.prompt, q.completed_count, q.updated_at, t.host, t.path, t.title
                    ORDER BY q.updated_at DESC
                    LIMIT $1 OFFSET $2
                    """,
                    limit,
                    offset,
                )

        return {'total': total, 'questions': [dict(r) for r in rows], 'search': search.strip()}

    async def delete_admin_question(self, test_key: str, question_key: str) -> dict[str, int]:
        assert self.pool is not None
        test_key = str(test_key or '').strip()
        question_key = str(question_key or '').strip()
        if not test_key or not question_key:
            return {}

        deleted: dict[str, int] = {}
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                deleted['participant_state'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_participant_question_state WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
                deleted['answers'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_answer_stats WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
                deleted['questions'] = self._command_count(await conn.execute(
                    "DELETE FROM openedu_questions WHERE test_key = $1 AND question_key = $2",
                    test_key, question_key,
                ))
        return deleted


database = Database()
