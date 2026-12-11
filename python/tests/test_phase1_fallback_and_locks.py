import ast
import json
from pathlib import Path
import re
import subprocess

import pytest
from app.database import (fallback_answers_compatible, fallback_types_compatible,
                          is_generic_fallback_prompt, normalize_tex_math_text)
from app.runtime_rules import get_default_runtime_rules

ROOT = Path(__file__).resolve().parents[2]

@pytest.mark.parametrize('title', ['Учебное задание', 'Дополнительная информация', 'Контрольный тест!', 'Выберите правильный ответ.'])
def test_generic(title):
    assert is_generic_fallback_prompt(title)

@pytest.mark.parametrize('text', ['{"answer":{"a1":["b1"]}}', '{"answer":{"id_a":"id_b"}}', '{}'])
def test_json(text):
    assert normalize_tex_math_text(text) == text
    json.loads(normalize_tex_math_text(text))


def test_tex():
    assert normalize_tex_math_text(r'\frac{1}{2}') == 'frac12'
    assert normalize_tex_math_text(r'\(A\)') == 'A'
    assert normalize_tex_math_text('set {a,b}') == 'set {a,b}'

@pytest.mark.parametrize('incoming,stored,expected', [('single_choice','multiple_choice',False), ('multiple_choice','text_input',False), ('drag_order','matching_table',True), ('multiple_choice','multiple_choice',True)])
def test_types(incoming, stored, expected):
    assert fallback_types_compatible(incoming,stored,True) is expected
    assert not fallback_types_compatible('unknown',stored,False)

@pytest.mark.parametrize('kind,answers,options,expected', [
    ('multiple_choice',['a','b'],['a','c'],False),
    ('multiple_choice',['a','b'],['a','b','c'],True),
    ('multiple_choice',['a','b','c','d','e'],['a','b','c','d'],True),
    ('multiple_choice',['a','b','c'],['a','b'],False),
    ('single_choice',['a','b'],['b'],False),
    ('select',['Label: a','Other: b'],['a','z'],True),
])
def test_options(kind,answers,options,expected):
    entry={'verifiedAnswers':[{'answerText': a} for a in answers], 'fallbackAnswers':[]}
    assert fallback_answers_compatible({'questionType':kind,'answersRaw':options},entry) is expected


def test_real_js_runtime_rules_contract():
    source=(ROOT/'js/openedu_content.js').read_text()
    start=source.index('    function isGenericQuestionInstructionText(')
    end=source.index('\n    function ',start+10)
    script='const window={ParamExtOpeneduRules:{get:()=>('+json.dumps(get_default_runtime_rules(),ensure_ascii=False)+')}};\n'
    script+='const normalizeText=x=>x.replace(/\\s+/g," ").trim().toLowerCase();\n'+source[start:end]
    script+='\nconst assert=require("node:assert/strict");\n'
    for value, expected in [('Учебное задание',True),('Дополнительная информация!',True),('Оцениваемое задание',True),('Итоговый тест',True),('Учебное задание по теме 3: выберите...',False),('Дополнительная информация о протоколе TCP...',False)]:
        script+='assert.equal(isGenericQuestionInstructionText('+json.dumps(value,ensure_ascii=False)+'),'+str(expected).lower()+');\n'
    subprocess.run(['node','-e',script],check=True)


def test_sql_parameter_alignment_and_safe_indexes():
    tree=ast.parse((ROOT/'python/app/database.py').read_text())
    for node in ast.walk(tree):
        if not isinstance(node,ast.Call) or not isinstance(node.func,ast.Attribute) or node.func.attr not in {'execute','fetch','fetchrow','fetchval'} or not node.args:
            continue
        sql=node.args[0]
        if not isinstance(sql,ast.Constant) or not isinstance(sql.value,str):
            continue
        nums={int(n) for n in re.findall(r'\$(\d+)',sql.value)}
        if nums:
            assert nums == set(range(1,len(node.args))), (node.lineno,nums,len(node.args)-1)
        for cols in re.findall(r'CREATE (?:UNIQUE )?INDEX.*? ON \w+\s*\(([^;]+)',sql.value,re.I):
            assert not re.search(r'(?<!\w)(?:prompt|prompt_norm|answer_text|sanitized_dom)\s*[,)]',cols) or 'md5(' in cols


def test_maintenance_and_lock_contracts():
    from app.admin import templates
    from jinja2 import StrictUndefined
    assert templates.env.undefined is StrictUndefined
    for name in templates.env.list_templates():
        templates.env.get_template(name)
    source=(ROOT/'python/app/database.py').read_text()
    assert 'sorted(buckets.items())' in source
    assert '"lock_timeout": "3000"' in source
    assert '"statement_timeout": "12000"' in source
    assert '"idle_in_transaction_session_timeout": "15000"' in source
    assert "SET LOCAL statement_timeout = '60000'" in source
    assert "SET LOCAL lock_timeout = '1000'" in source
    assert "INTERVAL '60 seconds'" in source
    assert source.count('LIMIT 5000)') >= 3
    assert source.count('UNION ALL') >= 2
    assert '_admin_query_slots = asyncio.Semaphore(2)' in source
    start=source.index('    async def upsert_openedu_v2_attempt')
    end=source.index('    @staticmethod',start)
    attempt=source[start:end]
    assert attempt.index('INSERT INTO openedu_v2_attempts') < attempt.index('await self._upsert_openedu_v2_hierarchy')
    assert "\n            await self._touch_user_client_meta" in attempt
    for table in ['courses','chapters','sequentials','verticals','tests']:
        assert 'WHERE openedu_v2_'+table+'.' in source


@pytest.mark.asyncio
async def test_duplicate_attempt_exits_before_hierarchy_or_user_write():
    from app.database import Database
    from conftest import FakeConnection, FakePool
    conn=FakeConnection(lambda op, sql, args: 0 if op == 'fetchval' else None)
    db=Database()
    db.pool=FakePool(conn)
    result=await db.upsert_openedu_v2_attempt({'context':{'testKey':'t','host':'h','path':'/'},'questions':[]})
    assert result['duplicate'] == 1
    assert not conn.executed
    assert len(conn.fetchvaled) == 1
    assert 'INSERT INTO openedu_v2_attempts' in conn.fetchvaled[0][0]


@pytest.mark.asyncio
@pytest.mark.parametrize('prompt,stored_type,options,hit', [
    ('Учебное задание','multiple_choice',['a','b'],False),
    ('Дополнительная информация','multiple_choice',['a','b'],False),
    ('Содержательный одинаковый вопрос','multiple_choice',['x','y'],False),
    ('Содержательный одинаковый вопрос','multiple_choice',['a','b','c'],True),
    ('Содержательный одинаковый вопрос','single_choice',['a','b'],False),
    ('Содержательный одинаковый вопрос','text_input',['a','b'],False),
])
async def test_query_prompt_fallback_contract(prompt,stored_type,options,hit):
    from app.database import Database, normalize_prompt
    from conftest import FakeConnection, FakePool
    def handler(op,sql,args):
        if op == 'fetchval':
            return 0
        if op == 'fetch' and 'UNION ALL' in sql:
            return [{'test_key':'test','question_key':'old','question_type':stored_type,
                     'question_fingerprint':'different','prompt_norm':normalize_prompt(prompt),
                     'completed_count':3,'verified_sum':4,'fallback_sum':0,'incorrect_sum':0}]
        if op == 'fetch' and 'JOIN unnest' in sql and 'openedu_v2_answers' in sql:
            return [{'test_key':'test','question_key':'old','answer_key':a,'answer_text':a,
                     'verified_count':2,'incorrect_count':0,'fallback_count':0} for a in ['a','b']]
        return None
    db=Database(); db.pool=FakePool(FakeConnection(handler))
    result=await db.query_openedu_v2_stats('test',['new'],questions=[{
        'questionKey':'new','questionType':'multiple_choice','prompt':prompt,'answers':options}])
    assert bool(result['new']['verifiedAnswers']) is hit
    if hit:
        assert result['new']['matchSource'] == 'fingerprint'
        assert result['new']['matchedBy'] == 'prompt_fallback'
