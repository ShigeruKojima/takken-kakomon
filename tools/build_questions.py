"""tools/extracted/*.json と tools/exams.json から questions.js を作る。

使い方: python3 tools/build_questions.py （アプリのフォルダで実行）
"""
import json
import pathlib

root = pathlib.Path(__file__).resolve().parent.parent
exams = json.loads((root / 'tools/exams.json').read_text())


def cat_by_number(no):
    # 平成21年度以降の出題構成: 問1〜14 権利関係、問15〜22 法令上の制限、
    # 問23〜25 と 問46〜50 税・その他、問26〜45 宅建業法
    if no <= 14:
        return 0
    if no <= 22:
        return 1
    if 26 <= no <= 45:
        return 2
    return 3


questions = []
for exam in exams:
    data = json.loads((root / f"tools/extracted/{exam['id']}.json").read_text())
    if len(data) != 50:
        raise SystemExit(f"{exam['id']}: {len(data)}問しかありません")
    for q in data:
        if len(q['choices']) != 4 or q['answer'] is None:
            raise SystemExit(f"{q['id']}: 選択肢か正解が不足しています")
        q.setdefault('cat', cat_by_number(q['no']))
        questions.append(q)

lines = ',\n'.join(json.dumps(q, ensure_ascii=False) for q in questions)
meta = json.dumps(exams, ensure_ascii=False, indent=1)
(root / 'questions.js').write_text(
    '// 過去問PDFから作成した問題データ（tools/build_questions.py で生成。直接編集しない）。\n'
    '// answer は choices の何番目が正答か(0始まり)。\n'
    f'window.EXAMS = {meta};\nwindow.QUESTIONS = [\n{lines}\n];\n')
print(f'{len(exams)}回分、{len(questions)}問')
