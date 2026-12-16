"""文字データ入りの過去問PDFから問題と正解を取り出し、JSON にする。

使い方: python3 parse_text_pdf.py <PDF> <回のID(例 R7)> <出力JSON>
pdftotext -layout の出力を行単位で読む。抽出結果は必ず目で確認すること。
"""
import json
import re
import subprocess
import sys
import unicodedata

pdf, exam, out = sys.argv[1:4]
text = subprocess.run(['pdftotext', '-layout', pdf, '-'], capture_output=True, text=True).stdout
pages = text.split('\f')

HEAD = re.compile(r'^\s*【問\s*(\d+)】\s*(.*)$')
CHOICE = re.compile(r'^\s*([1-4１-４])(?:\s{2,}|\s(?=「))(\S.*)$')
ITEM = re.compile(r'^\s*([アイウエオ])\s+(\S.*)$')
NOISE = re.compile(r'^\s*(AB\.indd.*|\d+|以下の【問 46】.*|受理された方は、免除.*)\s*$')

CJK = r'[　-ヿ㐀-鿿＀-￯（）「」、。・]'


def clean(s):
    s = re.sub(r'[ \t]+', ' ', s.strip())
    # 日本語の前後の空白を消す。英数字どうしの間の空白だけ残す
    s = re.sub(rf'(?<={CJK}) | (?={CJK})', '', s)
    s = re.sub(r'(?<=[\d,]) (?=[\dm])', lambda m: '' if True else ' ', s)
    s = re.sub(r'(?<=\d)m2', 'm^{2}', s)
    return s


# 正解番号表のページ: 「問ＮＮ」が並ぶ行の次の、数字だけが並ぶ行を拾う
answer_page = next((p for p in reversed(pages) if '正解番号' in p), None)
nums = []
if answer_page is not None:
    rows = [l for l in answer_page.split('\n') if l.strip()]
    for a, b in zip(rows, rows[1:]):
        if a.strip().startswith('問') and re.fullmatch(r'[\s1-4１-４]+', b):
            nums += [unicodedata.normalize('NFKC', x) for x in b.split()]
else:
    # 見出しの文字がない正解表（R6など）: 最後のページの、1〜4が10個並ぶ行
    answer_page = next(p for p in reversed(pages) if p.strip())
    for l in answer_page.split('\n'):
        if re.fullmatch(r'\s*([1-4]\s+){9}[1-4]\s*', l):
            nums += l.split()
m = re.search(r'５０問中([０-９\d]+)問以上', answer_page)
pass_line = int(unicodedata.normalize('NFKC', m.group(1))) if m else None

questions = []
cur = None
part = None  # 今書き足している先: ('body',) / ('item', i) / ('choice', i)
for page_no, page in enumerate(pages, 1):
    if page is answer_page:
        break
    for line in page.split('\n'):
        if not line.strip() or NOISE.match(line):
            continue
        # 裏表紙（受験番号の記入欄）以降は問題ではない
        if '受験番号' in re.sub(r'\s', '', line):
            break
        m = HEAD.match(line)
        if m:
            cur = {'no': int(m.group(1)), 'page': page_no, 'stem': m.group(2), 'items': [], 'choices': []}
            questions.append(cur)
            part = ('stem',)
            continue
        if cur is None:
            continue
        # 「1 一つ  2 二つ ...」のように1行に複数の選択肢が並ぶ場合
        multi = re.findall(r'(?:^|\s{2,})([1-4])\s{2,}(\S+?)(?=\s{2,}[1-4]\s{2,}|\s*$)', line)
        if len(multi) >= 2 and len(cur['choices']) + len(multi) <= 4:
            for _, t in multi:
                cur['choices'].append(t)
            part = ('choice', len(cur['choices']) - 1)
            continue
        m = CHOICE.match(line)
        if m and int(unicodedata.normalize('NFKC', m.group(1))) == len(cur['choices']) + 1:
            cur['choices'].append(m.group(2))
            part = ('choice', len(cur['choices']) - 1)
            continue
        m = ITEM.match(line)
        # 記号のあとの空白が1つだけの行もあるので、次に来るはずの記号のときだけ記述の始まりとみなす
        if m and not cur['choices'] and m.group(1) == 'アイウエオ'[len(cur['items'])]:
            cur['items'].append([m.group(1), m.group(2)])
            part = ('item', len(cur['items']) - 1)
            continue
        t = line.strip()
        if part[0] == 'stem':
            cur['stem'] += t
        elif part[0] == 'item':
            cur['items'][part[1]][1] += t
        else:
            cur['choices'][part[1]] += t

# 記号の前に空白がなく、前の記述に続けて抽出されたもの（R6問37のイなど）を分ける
for q in questions:
    fixed = []
    for k, v in q['items']:
        if fixed:
            nxt = chr(ord(fixed[-1][0]) + 1)
            m = re.search(r'。\s*' + nxt + r'\s*', fixed[-1][1]) if k != nxt else None
            if m:
                fixed.append([nxt, fixed[-1][1][m.end():]])
                fixed[-2][1] = fixed[-2][1][:m.start() + 1]
        fixed.append([k, v])
    q['items'] = fixed

result = []
for q in questions:
    stem = clean(q['stem'])
    # 判決文は引用として分ける
    head, sep, quote = stem.partition('（判決文）')
    body = [{'t': 'p', 'v': head}] + ([{'t': 'quote', 'v': quote}] if sep else [])
    if q['items']:
        body.append({'t': 'list', 'v': [[k, clean(v)] for k, v in q['items']]})
    result.append({
        'id': f"{exam}-{q['no']:02d}", 'exam': exam, 'no': q['no'],
        'body': body, 'choices': [{'text': clean(c)} for c in q['choices']],
        'answer': int(nums[q['no'] - 1]) - 1 if len(nums) >= q['no'] else None,
        'page': q['page'],
    })

problems = [f"問{q['no']}: 選択肢{len(q['choices'])}個" for q in result if len(q['choices']) != 4]
print(f'{len(result)}問、正解 {len(nums)}個、合格点 {pass_line}', *problems, sep='\n')
json.dump(result, open(out, 'w'), ensure_ascii=False, indent=1)
