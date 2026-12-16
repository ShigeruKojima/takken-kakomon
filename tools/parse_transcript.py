"""スキャン版PDFを目で読んで起こしたテキストを、parse_text_pdf.py と同じ形の JSON にする。

使い方: python3 parse_transcript.py <transcripts/XX.txt> <回のID> <出力JSON>

書式（1行1要素。折り返さない）:
  @answers 3 3 4 1 ...   正解番号50個（正解なしは 0、複数正解は 2/3）
  @pass 36               合格点
  @page 5                以降の問題の冊子ページ（PDFのページ番号）
  #12                    問12の始まり。続く行は問題文
  > ...                  判決文などの引用
  ア ...                 ア〜オの記述
  1 ...                  選択肢1〜4
半角の大文字（Ａ、Ｂなどの人物記号）は全角に直す。
"""
import json
import re
import sys

src, exam, out = sys.argv[1:4]
FW = str.maketrans({chr(c): chr(c + 0xFEE0) for c in range(ord('A'), ord('Z') + 1)})
answers, pass_line, page, qs, cur = [], None, None, [], None
for raw in open(src, encoding='utf-8'):
    line = raw.rstrip('\n').strip()
    if not line:
        continue
    if line.startswith('@answers'):
        # 複数正解は「2/3」のように書く
        answers = [[int(y) for y in x.split('/')] for x in line.split()[1:]]
        continue
    if line.startswith('@pass'):
        pass_line = int(line.split()[1])
        continue
    if line.startswith('@page'):
        page = int(line.split()[1])
        continue
    m = re.match(r'#(\d+)$', line)
    if m:
        cur = {'no': int(m.group(1)), 'page': page, 'stem': '', 'quote': '', 'items': [], 'choices': []}
        qs.append(cur)
        continue
    line = line.translate(FW)
    if line.startswith('>'):
        cur['quote'] += line[1:].strip()
        continue
    m = re.match(r'([アイウエオ]) (.+)$', line)
    if m and not cur['choices']:
        cur['items'].append([m.group(1), m.group(2)])
        continue
    m = re.match(r'([1-4]) (.+)$', line)
    if m and int(m.group(1)) == len(cur['choices']) + 1:
        cur['choices'].append(m.group(2))
        continue
    if cur['choices'] or cur['items'] or cur['quote']:
        sys.exit(f"問{cur['no']}: 置き場所の分からない行: {line}")
    cur['stem'] += line

result = []
for q in qs:
    body = [{'t': 'p', 'v': q['stem']}]
    if q['quote']:
        body.append({'t': 'quote', 'v': q['quote']})
    if q['items']:
        body.append({'t': 'list', 'v': q['items']})
    a = answers[q['no'] - 1] if len(answers) >= q['no'] else [0]
    item = {'id': f"{exam}-{q['no']:02d}", 'exam': exam, 'no': q['no'], 'body': body,
            'choices': [{'text': c} for c in q['choices']],
            'answer': a[0] - 1 if a[0] else None, 'page': q['page']}
    if len(a) > 1:
        item['alt'] = [x - 1 for x in a[1:]]  # 公式に正解とされた別の選択肢
    result.append(item)

nos = [q['no'] for q in result]
problems = [f"問{q['no']}: 選択肢{len(q['choices'])}個" for q in result if len(q['choices']) != 4]
if nos != list(range(1, len(nos) + 1)):
    problems.append(f'問題番号が連番でない: {nos}')
print(f'{len(result)}問、正解 {len(answers)}個、合格点 {pass_line}', *problems, sep='\n')
json.dump(result, open(out, 'w'), ensure_ascii=False, indent=1)
