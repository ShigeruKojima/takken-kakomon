(() => {
  'use strict';

  const QUESTIONS = window.QUESTIONS;
  const BY_ID = new Map(QUESTIONS.map(q => [q.id, q]));
  const EXPLANATIONS = window.EXPLANATIONS || {};
  const EXAMS = window.EXAMS;
  const EXAM_BY_ID = new Map(EXAMS.map((e, i) => [e.id, { ...e, index: i }]));
  const CATS = ['権利関係', '法令上の制限', '宅建業法', '税・その他'];
  // 模試に使える回: 法改正などで外した問題がこの数以下の回だけ
  const MOCK_MAX_OUT = 3;
  // 登録講習修了者は問46〜50が免除になる
  const EXEMPT_FROM = 46;
  const STORE_KEY = 'takken-quiz-v1';
  // sel(選択中) と picked(回答) の値。「分からない」は UNSURE、何もなければ null、選択肢は 0〜3
  const UNSURE = -1;
  const app = document.getElementById('app');

  // ---------- 法改正などで外した問題 ----------
  // 解説データの x が 'out' なら除外（普段は出題しない）、'note' なら注記つきで出題する
  const lawOf = q => (EXPLANATIONS[q.id] && EXPLANATIONS[q.id].x) || '';
  const isOut = q => lawOf(q) === 'out';
  const outCount = exam => QUESTIONS.filter(q => q.exam === exam && isOut(q)).length;

  // ---------- 保存 ----------
  let storageOk = true;
  const DEFAULT_SETTINGS = { showOut: false, showExtra: false, shuffle: false, exempt: false, autoExp: true, onlyNew: false };
  // time: 日付（YYYY-MM-DD）ごとの学習時間（ミリ秒）
  const emptyStore = () => ({ stats: {}, flags: {}, mocks: [], time: {}, settings: {} });
  function load() {
    try {
      const s = Object.assign(emptyStore(), JSON.parse(localStorage.getItem(STORE_KEY) || '{}'));
      s.settings = Object.assign({ ...DEFAULT_SETTINGS }, s.settings);
      return s;
    } catch (e) {
      storageOk = false;
      return Object.assign(emptyStore(), { settings: { ...DEFAULT_SETTINGS } });
    }
  }
  const store = load();
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) {
      storageOk = false;
    }
  }
  function record(id, correct) {
    const s = store.stats[id] || { n: 0, ok: 0 };
    s.n += 1;
    if (correct) s.ok += 1;
    s.last = correct;
    store.stats[id] = s;
  }
  // 追加の年度（exams.json で extra: true の回）は、設定で「追加の年度も使う」にしたときだけ使う
  const EXTRA_EXAMS = EXAMS.filter(e => e.extra);
  const activeExams = () => EXAMS.filter(e => !e.extra || store.settings.showExtra);
  const examOn = id => { const e = EXAM_BY_ID.get(id); return !e.extra || store.settings.showExtra; };
  // 出題の対象にする問題（使う年度の問題のうち、設定で「外した問題も出題する」にしていなければ、外した問題を除く）
  const visible = q => examOn(q.exam) && (store.settings.showOut || !isOut(q));
  const POOL = () => QUESTIONS.filter(visible);
  const wrongIds = () => POOL().filter(q => store.stats[q.id] && !store.stats[q.id].last).map(q => q.id);
  const flagIds = () => POOL().filter(q => store.flags[q.id]).map(q => q.id);
  // まだ解いていない問題: 解答の記録がない問題（模試で未回答のまま終えた問題も含む）
  const isNew = q => !store.stats[q.id];

  // ---------- 状態 ----------
  let view = 'home';
  let session = null; // { type: 'mock' | 'practice', title, items: [{id, order, sel, picked}], index, finished }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  // 個数問題（一つ〜四つ）や組合せ問題（ア、イ など）は、並べ替えると読みにくいので元の順のまま
  const canShuffle = q => !q.body.some(b => b.t === 'list') && q.choices.every(c => c.text.length > 8);
  // 選択肢の並びは出題を始めるときに決め、そのセッション中は変えない
  const makeItem = (id, mix) => ({
    id,
    order: mix && canShuffle(BY_ID.get(id)) ? shuffle([0, 1, 2, 3]) : [0, 1, 2, 3],
    sel: null,
    picked: null,
  });
  // 選んだだけで、まだ回答として確定していない状態
  const isPending = it => it.sel !== null && it.sel !== it.picked;
  // 公式に複数の選択肢が正解とされた問題（出題ミスなど）は alt にも正解がある
  const isAnswer = (q, orig) => orig === q.answer || (q.alt || []).includes(orig);
  const isCorrect = it => it.picked !== null && isAnswer(BY_ID.get(it.id), it.order[it.picked]);

  // ---------- 描画の部品 ----------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rich = s => esc(s).replace(/\^\{(.+?)\}/g, '<sup>$1</sup>');
  const figure = f => `<img class="figure" src="${esc(f.src)}" alt="${esc(f.alt)}" width="${f.w}">`;

  // explain: ア〜エの各記述の解説も出す
  function bodyHtml(q, explain = false) {
    const e = EXPLANATIONS[q.id];
    return q.body.map(b => {
      if (b.t === 'img') return figure(b.v);
      if (b.t === 'quote') return `<blockquote>${rich(b.v)}</blockquote>`;
      if (b.t === 'list') {
        return `<ol class="items">${b.v.map(([k, v], i) => {
          const x = explain && e && e.i && e.i[i];
          return `<li><span class="ik">${esc(k)}</span><span>${rich(v)}${x
            ? `<span class="exp item-exp"><span class="tag">${esc(x[0])}</span>${rich(x[1])}</span>`
            : ''}</span></li>`;
        }).join('')}</ol>`;
      }
      return `<p class="${b.t}">${rich(b.v)}</p>`;
    }).join('');
  }

  function choiceInner(q, c) {
    return `<span class="text">${rich(c.text)}${c.img ? figure(c.img) : ''}</span>`;
  }

  // 文章の正誤を問う問題だけ、各選択肢が正しい記述か誤った記述かを返す(それ以外は空)
  function statementLabel(q, orig) {
    if (q.choices.filter(c => c.text.endsWith('。')).length < 3) return '';
    if (q.alt) return '';  // 複数正解の問題（出題ミス）は正誤の札を付けない
    const stem = q.body[0].v;
    const right = orig === q.answer;
    if (/誤っているものはどれか|誤っているものは次のうちどれか/.test(stem)) return right ? '誤った記述' : '正しい記述';
    if (/正しいものはどれか|正しいものは次のうちどれか/.test(stem)) return right ? '正しい記述' : '誤った記述';
    return '';
  }

  function choiceExplanationHtml(q, orig) {
    const text = EXPLANATIONS[q.id] && EXPLANATIONS[q.id].c && EXPLANATIONS[q.id].c[orig];
    if (!text) return '';
    const label = statementLabel(q, orig);
    const tag = label ? `<span class="tag">${label}</span>` : '';
    return `<div class="exp ${isAnswer(q, orig) ? 'answer' : ''}">${tag}${rich(text)}</div>`;
  }

  const AI_NOTE = '<p class="sub">解説はAI（Claude）が作成したもので、公式の解説ではありません。法令は改正されることがあるので、最新の教材でも確認してください。</p>';

  function pointHtml(q) {
    const e = EXPLANATIONS[q.id];
    return e && e.p ? `<div class="point"><strong>ポイント</strong><p>${rich(e.p)}</p></div>` : '';
  }

  // 法改正などの注記。外した問題は解く前から、注記つきの問題は解いた後に出す
  function lawHtml(q, answered) {
    const e = EXPLANATIONS[q.id];
    if (!e || !e.x) return '';
    if (e.x === 'out') {
      return `<div class="lawnote out"><strong>法改正などにより、現在はこのままでは成り立たない問題です</strong>${e.xn ? `<p>${rich(e.xn)}</p>` : ''}</div>`;
    }
    return answered ? `<div class="lawnote"><strong>法改正などについての注記</strong><p>${rich(e.xn)}</p></div>` : '';
  }

  // reveal: 正誤を表示する / locked: 選び直せない / explain: 選択肢ごとの解説を表示する
  function choicesHtml(item, { reveal = false, locked = false, explain = false } = {}) {
    const q = BY_ID.get(item.id);
    const list = item.order.map((orig, pos) => {
      const picked = item.picked === pos;
      const chosen = reveal ? picked : item.sel === pos;
      const right = isAnswer(q, orig);
      let cls = q.choices[orig].img ? 'choice has-fig' : 'choice';
      let mark = '';
      if (reveal) {
        if (right) { cls += ' correct'; mark = picked ? '正解（あなたの解答）' : '正解'; }
        else if (picked) { cls += ' wrong'; mark = 'あなたの解答'; }
      } else if (chosen) {
        cls += picked ? ' selected' : ' pending';
        mark = picked ? '回答済み' : '選択中';
      } else if (picked) {
        // 模試で選び直している途中は、確定済みの回答がどれかも残して示す
        mark = '回答済み';
      }
      // 文章をドラッグで選んでコピーできるように、選択肢は button ではなく div で作る
      const attrs = locked
        ? 'aria-disabled="true"'
        : `data-act="pick" role="button" tabindex="0" aria-pressed="${chosen}"`;
      // 並べ替えたときは、元の問題での番号も小さく出す
      const origNo = item.order.some((o, i) => o !== i) ? `<small class="orig">元の${orig + 1}</small>` : '';
      return `<div class="${cls}" data-pos="${pos}" ${attrs}>
        <span>（${pos + 1}）${origNo}</span>${choiceInner(q, q.choices[orig])}<span class="mark">${mark}</span></div>${explain ? choiceExplanationHtml(q, orig) : ''}`;
    }).join('');
    return `<div class="answers"><div class="choices">${list}</div></div>`;
  }

  const examLabel = id => EXAM_BY_ID.get(id).label;
  const sourceLabel = q => `${examLabel(q.exam)} 問${q.no}`;

  const kbd = k => `<kbd>${k}</kbd>`;
  const keyHelp = text => `<p class="sub keys">キー操作：${text}</p>`;
  const MENU_HELP = `${kbd('↑')}${kbd('↓')}${kbd('←')}${kbd('→')} で項目を選んで ${kbd('Enter')} で決定`;

  // showKey: F キーが効くボタンにだけキーの表示を付ける
  const flagButton = (id, showKey = true) => `<button class="btn ${store.flags[id] ? 'flagged' : ''}" data-act="flag" data-id="${id}" aria-pressed="${!!store.flags[id]}">${store.flags[id] ? '★ 見直しの印あり' : '☆ あとで見直す'}${showKey ? ' ' + kbd('F') : ''}</button>`;

  // ---------- 画面 ----------
  function homeHtml() {
    // 問題の一覧について、一度でも解いた問題の数と割合、正答率の行を作る
    const statRow = (name, qs, total = false) => {
      let n = 0, ok = 0, seen = 0;
      qs.forEach(q => {
        const s = store.stats[q.id];
        if (s) { n += s.n; ok += s.ok; seen += 1; }
      });
      const rate = n ? Math.round(ok / n * 100) : null;
      // 切り捨てて、全部解くまでは 100% と出さない。1問でも解いていれば 0% とは出さない
      const pct = qs.length ? Math.floor(seen / qs.length * 100) : 0;
      const seenPct = seen && !pct ? '1%未満' : pct + '%';
      return `<tr class="${total ? 'total' : ''}"><td>${name}</td>
        <td class="num">${seen} / ${qs.length}問<span class="seen-pct">（${seenPct}）</span></td>
        <td><div class="bar"><i style="width:${rate || 0}%"></i></div></td>
        <td class="num rate">${rate === null ? '—' : rate + '%'}</td></tr>`;
    };
    // 出題対象（追加の年度や、法改正などで外した問題の設定を反映したもの）で数える
    const pool = POOL();
    const rows = CATS.map((name, c) => statRow(name, pool.filter(q => q.cat === c))).join('')
      + statRow('全体', pool, true);
    const history = store.mocks.slice(-8).reverse().map(m => `<tr>
        <td>${esc(m.date)}</td><td>${esc(m.exam)}</td><td class="num">${m.score} / ${m.max}点</td>
        <td><span class="badge ${m.pass ? 'ok' : 'ng'}">${m.pass ? '合格' : '不合格'}</span></td></tr>`).join('');
    const outs = QUESTIONS.filter(q => examOn(q.exam) && isOut(q)).length;
    const active = activeExams();
    const activeCount = QUESTIONS.filter(q => examOn(q.exam)).length;
    const extraRange = EXTRA_EXAMS.length
      ? `${EXTRA_EXAMS[EXTRA_EXAMS.length - 1].label.replace(/（.*）/, '')}〜${EXTRA_EXAMS[0].label.replace(/（.*）/, '')}、${EXTRA_EXAMS.length}回分` : '';
    return `
      <div class="modes">
        <button class="mode" data-act="go" data-view="mockSetup"><strong>${kbd(1)} 模試</strong><span>1回分の50問を2時間で通しで解いて、その年の合格点と比べます。</span></button>
        <button class="mode" data-act="go" data-view="practiceSetup"><strong>${kbd(2)} 練習</strong><span>科目と年度を選び、1問ずつ正誤を確認しながら解きます。答えたあと、すべての選択肢の解説を読めます。</span></button>
        <button class="mode" data-act="go" data-view="reviewSetup"><strong>${kbd(3)} 復習</strong><span>間違えた問題 ${wrongIds().length}問／見直しの印 ${flagIds().length}問</span></button>
      </div>
      ${keyHelp(`${kbd('1')}〜${kbd('3')} でモードを選択、${MENU_HELP}。どの画面でも ${kbd('esc')} でホームに戻ります`)}
      <h2>科目別の成績</h2>
      <div class="card">
        <table><thead><tr><th>科目</th><th class="num">解いた問題</th><th colspan="2">正答率（棒グラフと数字）</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="sub">「解いた問題」は、一度でも回答した問題の数と、出題対象の問題のうちの割合です。正答率は、これまでに解答した回数のうち正解した割合です。</p>
      </div>
      ${studyHtml()}
      ${history ? `<h2>模試の記録（新しい順に8件まで）</h2><div class="card"><table><tbody>${history}</tbody></table></div>` : ''}
      <h2>設定</h2>
      <div class="card">
        <label class="check"><input type="checkbox" data-act="toggleShowOut" ${store.settings.showOut ? 'checked' : ''}>
          法改正などで外した問題も出題する（${outs}問）</label>
        <p class="sub">法改正などで正解が変わった問題や、古い統計の問題は、普段は練習と復習に出しません。オンにすると、注記つきで出題します。</p>
        ${EXTRA_EXAMS.length ? `<label class="check"><input type="checkbox" data-act="toggleShowExtra" ${store.settings.showExtra ? 'checked' : ''}>
          追加の年度も使う（${extraRange}）</label>
        <p class="sub">オンにすると、練習・模試・復習と科目別の成績に、追加の年度の問題が加わります。オフに戻すと隠れますが、成績は消えません。</p>` : ''}
      </div>
      ${storageOk ? '' : '<p class="warn">このブラウザでは成績を保存できません。ページを閉じると記録は消えます。</p>'}
      <p class="sub">${active.length}回分、全${activeCount}問を使用中${active.length < EXAMS.length ? `（追加の年度を含めると${EXAMS.length}回分）` : ''}。</p>
      <h2>データの保存</h2>
      <div class="card">
        <p class="sub" style="margin-top:0">成績・見直しの印・模試の記録・学習時間・設定は、このブラウザの中だけに保存されます。別のブラウザやパソコンに移すときや、控えを取っておくときは、JSONファイルに書き出して読み込みます。</p>
        <div class="row">
          <button class="btn" data-act="exportData">JSONファイルに書き出す</button>
          <button class="btn" data-act="importData">JSONファイルを読み込む</button>
          <input type="file" id="importFile" accept=".json,application/json" hidden>
          <button class="link" data-act="reset">成績と記録をすべて消す</button>
        </div>
      </div>`;
  }

  const mockExams = () => activeExams().filter(e => outCount(e.id) <= MOCK_MAX_OUT);

  function mockSetupHtml() {
    const exempt = store.settings.exempt;
    const items = mockExams().map((e, i) => {
      const done = store.mocks.filter(m => m.examId === e.id);
      const info = done.length
        ? `受けた回数 ${done.length}回／最高 ${Math.max(...done.map(m => m.score))}点`
        : '未受験';
      const outs = outCount(e.id);
      const line = exempt ? `合格点 45問中${e.pass - 5}問` : `合格点 50問中${e.pass}問`;
      return `<button class="card exam-item" data-act="startMock" data-exam="${esc(e.id)}">
        <span>${kbd(i + 1)} <strong>${esc(e.label)}</strong>　<span class="sub">${line}${outs ? `／正解扱いの問題 ${outs}問` : ''}</span><br><span class="sub">${info}</span></span><span class="btn primary">始める</span></button>`;
    }).join('');
    const hidden = activeExams().length - mockExams().length;
    return `<h1>模試</h1>
      <p>選択肢を選んで「回答」（${kbd('Enter')}）すると、回答として確定します。解答中は正誤を表示しません。採点後の結果画面では、各選択肢の解説も読めます。未回答は不正解として採点します（未回答の問題は、科目別の成績と復習には記録しません）。「分からない」を選んだ問題は、不正解として記録し、復習に入ります。</p>
      <p>法改正などで外した問題は出題せず、本試験の没問と同じように<strong>全員正解として扱います</strong>。外した問題が${MOCK_MAX_OUT + 1}問以上ある回は、合格点と比べられないので模試には出しません${hidden ? `（${hidden}回分）` : ''}。</p>
      <div class="card"><label class="check"><input type="checkbox" data-act="toggleExempt" ${exempt ? 'checked' : ''}>
        ${kbd('E')} 登録講習修了者として受ける（問46〜50が免除、45問・1時間50分）</label></div>
      <div class="exam-list">${items || '<p>模試に使える回がありません。</p>'}</div>
      ${keyHelp(`${kbd('1')}〜${kbd(Math.max(1, mockExams().length))} で回を選んで開始、${kbd('E')} で5問免除の切り替え、${MENU_HELP}、${kbd('esc')} でホーム`)}`;
  }

  // 練習の対象（選んだ科目と年度の問題）
  const practicePool = (cats, exams) => POOL().filter(q => cats.includes(q.cat) && exams.includes(q.exam));
  // 練習の設定画面で、選んだ科目・年度のうち、まだ解いていない問題の数を表示し直す
  function updateNewCount() {
    const form = document.getElementById('practiceForm');
    const el = document.getElementById('newCount');
    if (!form || !el) return;
    const data = new FormData(form);
    el.textContent = practicePool(data.getAll('cat').map(Number), data.getAll('exam')).filter(isNew).length;
  }

  function practiceSetupHtml() {
    const auto = store.settings.autoExp;
    return `<h1>練習</h1>
      <p>1問答えるごとに正誤を表示し、すべての選択肢の解説を読めます。解説はAI（Claude）が作成したもので、公式の解説ではありません。</p>
      <form class="card" id="practiceForm">
        <fieldset><legend>科目</legend><div class="opts">
          ${CATS.map((n, c) => `<label><input type="checkbox" name="cat" value="${c}" checked>${kbd(c + 1)} ${n}</label>`).join('')}
        </div></fieldset>
        <fieldset><legend>年度</legend><div class="opts">
          ${activeExams().map(e => `<label><input type="checkbox" name="exam" value="${esc(e.id)}" checked>${esc(e.label)}</label>`).join('')}
        </div>${activeExams().length > 1 ? `<div class="row" style="margin-top:6px"><button type="button" class="link" data-act="examsAll" data-on="1">すべて選ぶ</button><button type="button" class="link" data-act="examsAll" data-on="">すべて外す</button></div>` : ''}</fieldset>
        <fieldset><legend>対象 ${kbd('N')}</legend><div class="opts">
          <label><input type="radio" name="target" value="" ${store.settings.onlyNew ? '' : 'checked'}>すべての問題</label>
          <label><input type="radio" name="target" value="1" ${store.settings.onlyNew ? 'checked' : ''}>まだ解いていない問題だけ（<span id="newCount">${practicePool(CATS.map((_, c) => c), activeExams().map(e => e.id)).filter(isNew).length}</span>問）</label>
        </div></fieldset>
        <fieldset><legend>出題順 ${kbd('O')}</legend><div class="opts">
          <label><input type="radio" name="order" value="random" checked>ランダム</label>
          <label><input type="radio" name="order" value="seq">年度順・問題番号順</label>
        </div></fieldset>
        <fieldset><legend>問題数 ${kbd('C')}</legend><div class="opts">
          ${[10, 20, 50].map(n => `<label><input type="radio" name="count" value="${n}" ${n === 10 ? 'checked' : ''}>${n}問</label>`).join('')}
          <label><input type="radio" name="count" value="0">すべて</label>
        </div></fieldset>
        <fieldset><legend>選択肢の並び ${kbd('S')}</legend><div class="opts">
          <label><input type="radio" name="shuffle" value="" ${store.settings.shuffle ? '' : 'checked'}>元の問題のまま</label>
          <label><input type="radio" name="shuffle" value="1" ${store.settings.shuffle ? 'checked' : ''}>並べ替える（個数問題・組合せ問題は元のまま）</label>
        </div></fieldset>
        <fieldset><legend>解説 ${kbd('E')}</legend><div class="opts">
          <label><input type="radio" name="explain" value="1" ${auto ? 'checked' : ''}>答えたら自動で開く</label>
          <label><input type="radio" name="explain" value="" ${auto ? '' : 'checked'}>「解説を見る」で開く（${kbd('E')}）</label>
        </div></fieldset>
        <div class="row"><button class="btn primary" type="button" data-act="startPractice">始める ${kbd('Enter')}</button>
        <span class="warn" id="formError" role="alert"></span></div>
      </form>
      ${keyHelp(`${kbd('1')}〜${kbd('4')} で科目の選択を切り替え、${kbd('N')} で対象、${kbd('O')} で出題順、${kbd('C')} で問題数、${kbd('S')} で選択肢の並び、${kbd('E')} で解説の開き方を切り替え、${kbd('Enter')} で開始、${kbd('esc')} でホーム`)}`;
  }

  function reviewSetupHtml() {
    const w = wrongIds(), f = flagIds();
    const both = new Set([...w, ...f]);
    const btn = (num, kind, label, n) => `<button class="card exam-item" data-act="startReview" data-kind="${kind}" ${n ? '' : 'disabled'}>
      <span>${kbd(num)} <strong>${label}</strong></span><span>${n}問</span></button>`;
    return `<h1>復習</h1>
      <p>「間違えた問題」は、直近の解答が不正解だった問題です。正解すると一覧から外れます。見直しの印は、自分で外すまで残ります。出題順はランダムです。1問答えるごとに、各選択肢の解説を表示します。</p>
      <div class="exam-list">
        ${btn(1, 'wrong', '間違えた問題', w.length)}
        ${btn(2, 'flag', '見直しの印を付けた問題', f.length)}
        ${btn(3, 'both', '両方まとめて', both.size)}
      </div>
      ${keyHelp(`${kbd('1')}〜${kbd('3')} で選んで開始、${MENU_HELP}、${kbd('esc')} でホーム`)}`;
  }

  function quizHtml() {
    const it = session.items[session.index];
    const q = BY_ID.get(it.id);
    const mock = session.type === 'mock';
    const answered = it.picked !== null;
    const last = session.index === session.items.length - 1;
    // 解説なしの練習でも、解答後に「解説を見る」で開ける
    const explainNow = answered && !mock && (session.explain || it.showExp);
    const canShowExp = answered && !mock && !explainNow && !!EXPLANATIONS[q.id];
    let foot = '';
    if (mock) {
      const count = session.items.filter(x => x.picked !== null).length;
      foot = `
        <div class="row" style="justify-content:flex-end;margin-bottom:10px">
          <button class="btn primary submit" data-act="submit" ${isPending(it) ? '' : 'disabled'}>${last ? '回答する' : '回答して次へ'} ${kbd('Enter')}</button>
        </div>
        <div class="row between">
          <button class="btn" data-act="prev" ${session.index === 0 ? 'disabled' : ''}>${kbd('←')} 前の問題</button>
          ${flagButton(q.id)}
          <button class="btn" data-act="next" ${last ? 'disabled' : ''}>次の問題 ${kbd('→')}</button>
        </div>
        <div class="card" style="margin-top:16px">
          <div class="grid">${session.items.map((x, i) => {
            const state = x.picked === null ? '' : x.picked === UNSURE ? 'unsure' : 'done';
            const label = { '': '', done: ' 解答済み', unsure: ' 分からない' }[state];
            const no = BY_ID.get(x.id).no;
            return `<button data-act="jump" data-i="${i}" class="${state} ${i === session.index ? 'current' : ''} ${store.flags[x.id] ? 'flag' : ''}" aria-label="問${no}${label}">${no}</button>`;
          }).join('')}</div>
          <div class="row between" style="margin-top:12px">
            <span class="sub">解答済み ${count} / ${session.items.length}問（点線は分からない、橙の点は見直しの印）${session.outs ? `。問${session.outNos.join('・')}は法改正などで外したので、正解扱いです` : ''}</span>
            <button class="btn primary" data-act="grade">採点する ${kbd('G')}</button>
          </div>
        </div>`;
    } else {
      foot = `
        <div class="row between" style="margin-top:14px">
          <span class="row">${flagButton(q.id)}${canShowExp ? `<button class="btn" data-act="showExp">解説を見る ${kbd('E')}</button>` : ''}</span>
          ${answered
            ? `<button class="btn primary" data-act="advance">${last ? '結果を見る' : '次の問題'} ${kbd('Enter')}</button>`
            : `<button class="btn primary submit" data-act="submit" ${isPending(it) ? '' : 'disabled'}>回答する ${kbd('Enter')}</button>`}
        </div>`;
    }
    const answerNo = it.order.map((o, pos) => isAnswer(q, o) ? `（${pos + 1}）` : '').join('');
    // 「分からない」を選んだときは、○×を付けず、正しい答えだけを示す
    const gaveUp = it.picked === UNSURE;
    const verdict = !mock && answered
      ? `<p class="verdict ${isCorrect(it) ? 'ok' : gaveUp ? '' : 'ng'}" role="status">${isCorrect(it) ? '○ 正解' : `${gaveUp ? '' : '× 不正解　'}正しい答えは${answerNo}`}</p>`
      : '';
    // 練習では解答後にボタンを消す。模試では、もう一度押すと取り消せる
    const unsure = mock || !answered
      ? `<button class="btn unsure ${it.sel !== UNSURE ? '' : it.picked === UNSURE ? 'selected' : 'pending'}" data-act="unsure" aria-pressed="${it.sel === UNSURE}">分からない ${kbd('0')}${it.picked === UNSURE ? '（回答済み）' : it.sel === UNSURE ? '（選択中）' : ''}</button>`
      : '';
    return `
      <div class="qmeta"><span>${esc(session.title)}　${session.index + 1} / ${session.items.length}問目${mock ? '　<span id="timer"></span>' : ''}</span><span>${CATS[q.cat]}・${esc(sourceLabel(q))}</span></div>
      <div class="card">
        ${lawHtml(q, !mock && answered)}
        <div class="qbody">${bodyHtml(q, explainNow)}</div>
        ${choicesHtml(it, { reveal: !mock && answered, locked: !mock && answered, explain: explainNow })}
        ${unsure}
        ${verdict}
        ${explainNow ? pointHtml(q) + AI_NOTE : ''}
      </div>
      ${foot}
      ${keyHelp(mock
        ? `${kbd('1')}〜${kbd('4')} で選択、${kbd('0')} で分からないを選択、${kbd('Enter')} で回答して次へ（何も選んでいなければ次の問題へ）、${kbd('←')}${kbd('→')} で前後の問題（${kbd('shift')} を押しながらで10問移動）、${kbd('N')} で次の未回答、${kbd('F')} で見直しの印、${kbd('G')} で採点、${kbd('esc')} でホーム`
        : `${kbd('1')}〜${kbd('4')} で選択、${kbd('0')} で分からないを選択、${kbd('Enter')} で回答、回答後は ${kbd('Enter')} か ${kbd('→')} で次へ、${session.explain ? '' : `${kbd('E')} で解説を表示、`}${kbd('↑')}${kbd('↓')} でスクロール、${kbd('F')} で見直しの印、${kbd('esc')} でホーム`)}`;
  }

  function mockScore() {
    const cats = CATS.map((_, c) => {
      const items = session.items.filter(x => BY_ID.get(x.id).cat === c);
      return { ok: items.filter(isCorrect).length, n: items.length };
    });
    const ok = session.items.filter(isCorrect).length;
    // 外した問題は没問と同じく全員正解として加点する
    const score = ok + session.outs;
    const pass = score >= session.passLine;
    return { cats, ok, score, max: session.max, pass };
  }


  function reviewItemHtml(it, i) {
    const q = BY_ID.get(it.id);
    const gaveUp = it.picked === UNSURE;
    const state = isCorrect(it) ? '　○ 正解' : it.picked === null ? '　× 未回答' : gaveUp ? '' : '　× 不正解';
    return `<div class="card ${session.cursor === i ? 'cursor' : ''}" id="r${i}">
      <div class="qmeta"><span class="verdict ${isCorrect(it) ? 'ok' : gaveUp ? '' : 'ng'}" style="margin:0">${session.type === 'mock' ? `問${q.no}` : `${i + 1}問目`}${state}</span><span>${CATS[q.cat]}・${esc(sourceLabel(q))}</span></div>
      ${lawHtml(q, true)}
      <div class="qbody">${bodyHtml(q, true)}</div>
      ${choicesHtml(it, { reveal: true, locked: true, explain: true })}
      ${pointHtml(q)}
      <div class="row" style="margin-top:12px">${flagButton(q.id, session.cursor === i)}</div>
    </div>`;
  }

  function resultHtml() {
    const mock = session.type === 'mock';
    const ok = session.items.filter(isCorrect).length;
    let summary;
    if (mock) {
      const r = mockScore();
      summary = `<div class="card">
        <span class="score">${r.score}</span> / ${r.max}点
        <span class="badge ${r.pass ? 'ok' : 'ng'}">${r.pass ? '合格' : '不合格'}</span>
        <span class="sub">（この回の合格点は${r.max}問中${session.passLine}問${session.outs ? `。外した${session.outs}問を正解扱いで含みます` : ''}）</span>
        <table style="margin-top:10px"><thead><tr><th>科目</th><th class="num">正解</th><th class="num">正答率</th></tr></thead><tbody>
        ${r.cats.map((c, i) => c.n ? `<tr><td>${CATS[i]}</td><td class="num">${c.ok} / ${c.n}問</td><td class="num">${Math.round(c.ok / c.n * 100)}%</td></tr>` : '').join('')}
        </tbody></table>
        <p class="sub">所要時間 ${fmt(session.endedAt - session.startedAt)}（制限時間 ${fmt(session.limit)}）</p></div>`;
    } else {
      summary = `<div class="card"><span class="score">${ok}</span> / ${session.items.length}問 正解
        <span class="sub">（${Math.round(ok / session.items.length * 100)}%）</span>
        <p class="sub">取り組んだ時間 ${Math.floor((session.studyMs || 0) / 60000)}分${Math.floor((session.studyMs || 0) / 1000) % 60}秒（5分以上操作がなかった時間は除く）</p></div>`;
    }
    const shown = session.items
      .map((it, i) => ({ it, i }))
      .filter(x => session.showAll || !isCorrect(x.it));
    return `<h1>${esc(session.title)}の結果</h1>
      ${summary}
      <div class="card"><div class="grid">${session.items.map((it, i) => {
        const label = mock ? BY_ID.get(it.id).no : i + 1;
        return `<button data-act="scrollTo" data-i="${i}" class="${isCorrect(it) ? 'good' : 'bad'}" aria-label="${mock ? '問' : ''}${label}${mock ? '' : '問目'} ${isCorrect(it) ? '正解' : '不正解'}">${label}</button>`;
      }).join('')}</div></div>
      <div class="row between">
        <h2 style="margin:6px 0">${session.showAll ? 'すべての問題' : '間違えた問題'}</h2>
        <button class="btn" data-act="toggleAll">${session.showAll ? '間違えた問題だけ表示' : 'すべての問題を表示'} ${kbd('A')}</button>
      </div>
      ${keyHelp(`${kbd('←')}${kbd('→')} で前後の問題へ移動、${kbd('↑')}${kbd('↓')} でスクロール、${kbd('A')} で表示を切り替え、${kbd('F')} で枠の付いた問題に見直しの印、${kbd('esc')} でホーム`)}
      ${shown.length ? AI_NOTE : ''}
      ${shown.length ? shown.map(x => reviewItemHtml(x.it, x.i)).join('') : '<p>全問正解です。</p>'}
      <div class="row"><button class="btn primary" data-act="home">ホームに戻る ${kbd('esc')}</button></div>`;
  }

  const VIEWS = {
    home: homeHtml,
    mockSetup: mockSetupHtml,
    practiceSetup: practiceSetupHtml,
    reviewSetup: reviewSetupHtml,
    quiz: quizHtml,
    result: resultHtml,
  };

  // ---------- 模試の時間 ----------
  const fmt = ms => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  function updateTimer() {
    const el = document.getElementById('timer');
    if (!el || !session || session.type !== 'mock' || session.finished) return;
    const left = session.limit - (Date.now() - session.startedAt);
    el.textContent = left > 0 ? `残り ${fmt(left)}` : `時間切れ（${fmt(-left)} 超過）`;
    el.classList.toggle('warn', left <= 0);
  }
  setInterval(updateTimer, 1000);

  // ---------- 学習時間 ----------
  // 模試・練習・復習の画面（quiz と result）を開いている間だけ数える。
  // タブが裏にあるときと、最後の操作から IDLE_MS 以上たったときは数えない。
  // 操作がないまま IDLE_MS たったら、最後の操作より後に数えた分を取り消す（席を離れた時間を入れないため）
  const IDLE_MS = 5 * 60 * 1000;
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let lastInput = Date.now();
  let lastTick = Date.now();
  let sinceInput = {}; // 最後の操作より後に数えた分（日付ごと、セッション分は _session）
  let unsaved = 0;
  const studying = () => (view === 'quiz' || view === 'result') && session && !document.hidden;
  function addTime(day, ms) {
    store.time[day] = Math.max(0, (store.time[day] || 0) + ms);
    if (!store.time[day]) delete store.time[day];
  }
  function tickStudy() {
    const now = Date.now();
    // スリープ明けなどで間が空いたときは、その間を数えない
    const dt = Math.min(now - lastTick, 2000);
    lastTick = now;
    if (!studying()) return;
    if (now - lastInput >= IDLE_MS) {
      const undo = Object.entries(sinceInput);
      if (undo.length) {
        undo.forEach(([day, ms]) => {
          if (day === '_session') session.studyMs = Math.max(0, (session.studyMs || 0) - ms);
          else addTime(day, -ms);
        });
        sinceInput = {};
        save();
      }
      return;
    }
    const day = dayKey();
    addTime(day, dt);
    sinceInput[day] = (sinceInput[day] || 0) + dt;
    if (!session.finished) {
      session.studyMs = (session.studyMs || 0) + dt;
      sinceInput._session = (sinceInput._session || 0) + dt;
    }
    unsaved += dt;
    if (unsaved >= 10000) { unsaved = 0; save(); }
  }
  setInterval(tickStudy, 1000);
  const noteInput = () => { lastInput = Date.now(); sinceInput = {}; };
  ['keydown', 'pointerdown', 'pointermove', 'wheel', 'scroll', 'touchstart'].forEach(t =>
    window.addEventListener(t, noteInput, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', () => {
    lastTick = Date.now();
    if (document.hidden) save();
    else noteInput();
  });
  window.addEventListener('pagehide', save);

  // 学習時間の表示（例: 1時間23分、45分、0分）
  const fmtStudy = ms => {
    const m = Math.floor(ms / 60000);
    return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`;
  };
  function studyHtml() {
    const today = new Date();
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      days.push({ d, ms: store.time[dayKey(d)] || 0 });
    }
    const week = days.slice(-7).reduce((a, x) => a + x.ms, 0);
    const total = Object.values(store.time).reduce((a, x) => a + x, 0);
    const top = Math.max(...days.map(x => x.ms), 1);
    const bars = days.map(x => {
      const label = `${x.d.getMonth() + 1}/${x.d.getDate()}`;
      return `<div class="day" title="${label} ${fmtStudy(x.ms)}"><span class="v">${x.ms >= 60000 ? Math.floor(x.ms / 60000) : ''}</span><span class="col"><i style="height:${Math.round(x.ms / top * 100)}%"></i></span><span class="d">${x.d.getDate()}</span></div>`;
    }).join('');
    return `<h2>学習時間</h2>
      <div class="card">
        <div class="study-sum"><div><span class="sub">今日</span><strong>${fmtStudy(days[13].ms)}</strong></div>
          <div><span class="sub">直近7日</span><strong>${fmtStudy(week)}</strong></div>
          <div><span class="sub">合計</span><strong>${fmtStudy(total)}</strong></div></div>
        <div class="days" aria-label="直近14日の学習時間（分）">${bars}</div>
        <p class="sub">直近14日の学習時間です（棒の上の数字は分、下は日付）。模試・練習・復習の画面を開いている時間を数えます。タブが裏にあるときと、5分以上操作がないときは数えません。</p>
      </div>`;
  }

  // 描き直した後に同じボタンを見つけるためのセレクタ
  const selectorOf = el => `[data-act="${el.dataset.act}"]` + ['view', 'exam', 'kind', 'pos', 'id', 'i']
    .filter(k => el.dataset[k] !== undefined)
    .map(k => `[data-${k}="${el.dataset[k]}"]`).join('');

  // keepScroll: 同じ問題を描き直すときはスクロール位置と、キー操作で選んでいたボタンを保つ
  function render(keepScroll = false) {
    const y = window.scrollY;
    const focused = document.activeElement;
    const keep = keepScroll && focused && focused.dataset.act && app.contains(focused)
      && focused.matches(':focus-visible') ? selectorOf(focused) : null;
    app.innerHTML = VIEWS[view]();
    window.scrollTo(0, keepScroll ? y : 0);
    const again = keep && app.querySelector(keep);
    if (again && !again.disabled) again.focus({ preventScroll: true });
    updateTimer();
  }

  function go(v) {
    view = v;
    render();
  }

  function start(type, title, ids, { explain = false, mix = false, mock = null } = {}) {
    // cursor: 結果画面で、キー操作の対象になっている問題(-1 は未選択)
    session = { type, title, explain, items: ids.map(id => makeItem(id, mix)), index: 0, finished: false, showAll: false, cursor: -1, ...mock };
    go('quiz');
  }

  const mockInProgress = () => view === 'quiz' && session && session.type === 'mock'
    && !session.finished && session.items.some(x => x.picked !== null || x.sel !== null);

  // 選ぶだけで、回答はまだ確定しない
  function select(value) {
    if (view !== 'quiz') return;
    const it = session.items[session.index];
    if (session.type === 'practice' && it.picked !== null) return;
    // 同じものを選び直したときは描き直さない(ダブルクリックで選んだ文字が消えないように)
    if (it.sel === value) return;
    it.sel = value;
    render(true);
  }

  // 選択中のものを回答として確定する。模試では続けて次の問題へ進む
  function submit() {
    const it = session.items[session.index];
    if (!isPending(it)) return;
    it.picked = it.sel;
    if (session.type === 'practice') {
      record(it.id, isCorrect(it));
      save();
      render(true);
    } else if (session.index < session.items.length - 1) {
      move(session.index + 1);
    } else {
      render(true);
    }
  }

  function move(i) {
    if (i < 0 || i >= session.items.length) return;
    session.index = i;
    render();
  }

  function advance() {
    if (session.items[session.index].picked === null) return;
    if (session.index === session.items.length - 1) {
      session.finished = true;
      go('result');
    } else {
      move(session.index + 1);
    }
  }

  function grade() {
    const rest = session.items.filter(x => x.picked === null).length;
    const pending = session.items.filter(isPending).length;
    const note = pending ? `選んだだけで回答していない問題が${pending}問あります。その選択は採点に反映されません。\n` : '';
    const msg = note + (rest ? `未回答が${rest}問あります。このまま採点しますか？` : '採点しますか？');
    if (!window.confirm(msg)) return;
    session.finished = true;
    session.endedAt = Date.now();
    session.items.forEach(it => {
      if (it.picked !== null) record(it.id, isCorrect(it));
    });
    const r = mockScore();
    const d = new Date();
    store.mocks.push({
      examId: session.examId,
      exam: session.title,
      date: `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`,
      score: r.score,
      max: r.max,
      pass: r.pass,
    });
    save();
    go('result');
  }

  function toggleFlag(id) {
    if (store.flags[id]) delete store.flags[id];
    else store.flags[id] = true;
    save();
    render(true);
  }

  function startMock(examId) {
    const exam = EXAM_BY_ID.get(examId);
    const exempt = store.settings.exempt;
    const all = QUESTIONS.filter(q => q.exam === examId && !(exempt && q.no >= EXEMPT_FROM));
    const outs = all.filter(isOut);
    start('mock', `${exam.label}${exempt ? '（5問免除）' : ''}`, all.filter(q => !isOut(q)).map(q => q.id), {
      mock: {
        examId,
        max: all.length,
        passLine: exempt ? exam.pass - 5 : exam.pass,
        outs: outs.length,
        outNos: outs.map(q => q.no),
        startedAt: Date.now(),
        limit: (exempt ? 110 : 120) * 60 * 1000,
      },
    });
  }

  const ACTIONS = {
    home() {
      if (mockInProgress() && !window.confirm('模試の解答は保存されません。中断してホームに戻りますか？')) return;
      session = null;
      go('home');
    },
    go: el => go(el.dataset.view),
    startMock: el => startMock(el.dataset.exam),
    toggleExempt() {
      store.settings.exempt = !store.settings.exempt;
      save();
      render(true);
    },
    toggleShowExtra() {
      store.settings.showExtra = !store.settings.showExtra;
      save();
      render(true);
    },
    toggleShowOut() {
      store.settings.showOut = !store.settings.showOut;
      save();
      render(true);
    },
    examsAll(el) {
      app.querySelectorAll('[name=exam]').forEach(b => { b.checked = !!el.dataset.on; });
      updateNewCount();
    },
    startPractice(el) {
      const form = document.getElementById('practiceForm');
      const data = new FormData(form);
      const cats = data.getAll('cat').map(Number);
      const exams = data.getAll('exam');
      const error = document.getElementById('formError');
      if (!cats.length) { error.textContent = '科目を1つ以上選んでください。'; return; }
      if (!exams.length) { error.textContent = '年度を1つ以上選んでください。'; return; }
      const onlyNew = !!data.get('target');
      let ids = practicePool(cats, exams).filter(q => !onlyNew || isNew(q)).map(q => q.id);
      if (!ids.length) {
        error.textContent = onlyNew ? 'この条件で、まだ解いていない問題はありません。' : '条件に合う問題がありません。';
        return;
      }
      store.settings.onlyNew = onlyNew;
      if (data.get('order') === 'random') shuffle(ids);
      // 年度順・問題番号順の場合は、新しい年度から
      else ids.sort((a, b) => EXAM_BY_ID.get(BY_ID.get(a).exam).index - EXAM_BY_ID.get(BY_ID.get(b).exam).index || BY_ID.get(a).no - BY_ID.get(b).no);
      const count = Number(data.get('count'));
      if (count) ids = ids.slice(0, count);
      const mix = !!data.get('shuffle');
      store.settings.shuffle = mix;
      save();
      const explain = !!data.get('explain');
      store.settings.autoExp = explain;
      save();
      start('practice', onlyNew ? '練習（まだ解いていない問題）' : '練習', ids, { explain, mix });
    },
    startReview(el) {
      const kind = el.dataset.kind;
      const ids = kind === 'wrong' ? wrongIds() : kind === 'flag' ? flagIds() : [...new Set([...wrongIds(), ...flagIds()])];
      if (ids.length) start('practice', '復習', shuffle(ids), { explain: true, mix: store.settings.shuffle });
    },
    pick: el => select(Number(el.dataset.pos)),
    unsure() {
      const it = session.items[session.index];
      if (it.sel !== UNSURE) {
        select(UNSURE);
        return;
      }
      // もう一度押すと取り消す。模試で回答済みだった場合は、未回答に戻る
      if (session.type === 'mock' && it.picked === UNSURE) it.picked = null;
      else if (session.type === 'practice' && it.picked !== null) return;
      it.sel = it.picked;
      render(true);
    },
    submit,
    showExp() {
      const it = session.items[session.index];
      if (it.picked === null || !EXPLANATIONS[it.id]) return;
      it.showExp = true;
      render(true);
    },
    flag: el => toggleFlag(el.dataset.id),
    prev: () => move(session.index - 1),
    next: () => move(session.index + 1),
    jump: el => move(Number(el.dataset.i)),
    advance,
    grade,
    toggleAll() {
      session.showAll = !session.showAll;
      render(true);
    },
    scrollTo(el) {
      showCard(Number(el.dataset.i));
    },
    exportData() {
      const d = new Date();
      const stamp = `${dayKey(d).replace(/-/g, '')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      const blob = new Blob([JSON.stringify({ app: EXPORT_APP, version: 1, exportedAt: d.toISOString(), data: store }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `宅建過去問-記録-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    importData() {
      const input = document.getElementById('importFile');
      input.value = '';
      input.click();
    },
    reset() {
      if (!window.confirm('成績・模試の記録・見直しの印・学習時間をすべて消します（設定は残ります）。元に戻せません。よろしいですか？')) return;
      Object.assign(store, emptyStore(), { settings: store.settings });
      save();
      render();
    },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    // マウスで押したボタンに選択が残ると、次の Enter がそのボタンに効いてしまうので外す
    if (e.detail > 0) el.blur();
    // 選択肢の文字をドラッグやダブルクリックで選んだときは、回答の選択にしない
    const text = window.getSelection();
    if (e.detail > 0 && el.matches('.choice') && !text.isCollapsed && text.containsNode(el, true)) return;
    ACTIONS[el.dataset.act](el);
  });
  // ドラッグを選択肢の外で終えると click が起きないので、ここでも選択肢からフォーカスを外す
  document.addEventListener('mouseup', () => {
    const focused = document.activeElement;
    if (focused && focused.matches('.choice')) focused.blur();
  });

  // ---------- データの書き出し・読み込み ----------
  const EXPORT_APP = 'takken-quiz';
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  // 読み込んだJSONを確かめ、使える形に整える。おかしければ理由を文字列で返す
  function parseImport(text) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return 'JSONとして読めませんでした。'; }
    if (!isObj(j) || j.app !== EXPORT_APP || !isObj(j.data)) return 'このアプリから書き出したファイルではありません。';
    const d = j.data;
    const out = emptyStore();
    if (isObj(d.stats)) {
      Object.entries(d.stats).forEach(([id, v]) => {
        if (isObj(v) && Number.isFinite(v.n) && Number.isFinite(v.ok)) out.stats[id] = { n: v.n, ok: v.ok, last: !!v.last };
      });
    }
    if (isObj(d.flags)) Object.keys(d.flags).forEach(id => { if (d.flags[id]) out.flags[id] = true; });
    if (Array.isArray(d.mocks)) out.mocks = d.mocks.filter(m => isObj(m) && Number.isFinite(m.score) && Number.isFinite(m.max));
    if (isObj(d.time)) {
      Object.entries(d.time).forEach(([day, ms]) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(ms) && ms > 0) out.time[day] = ms;
      });
    }
    out.settings = Object.assign({ ...DEFAULT_SETTINGS }, isObj(d.settings) ? d.settings : {});
    return { data: out, exportedAt: j.exportedAt };
  }
  const summary = d => `成績 ${Object.keys(d.stats).length}問分・見直しの印 ${Object.keys(d.flags).length}問・模試 ${d.mocks.length}回・学習時間 ${fmtStudy(Object.values(d.time).reduce((a, x) => a + x, 0))}`;

  document.addEventListener('change', e => {
    if (e.target.closest('#practiceForm')) { updateNewCount(); return; }
    if (e.target.id !== 'importFile' || !e.target.files.length) return;
    const file = e.target.files[0];
    file.text().then(text => {
      const r = parseImport(text);
      if (typeof r === 'string') { window.alert(`読み込めませんでした。${r}`); return; }
      const when = r.exportedAt ? new Date(r.exportedAt) : null;
      const msg = `「${file.name}」を読み込みます。\n\n`
        + `ファイルの内容${when && !isNaN(when) ? `（${when.toLocaleString()}に書き出し）` : ''}：\n${summary(r.data)}\n\n`
        + `今のデータ：\n${summary(store)}\n\n`
        + '今のデータはすべて、ファイルの内容に置き換わります。元に戻せないので、必要なら先に今のデータを書き出してください。読み込みますか？';
      if (!window.confirm(msg)) return;
      Object.keys(store).forEach(k => delete store[k]);
      Object.assign(store, r.data);
      sinceInput = {};
      save();
      render();
      window.alert(storageOk ? '読み込みました。' : '読み込みましたが、このブラウザでは保存できないため、ページを閉じると消えます。');
    });
  });

  // ---------- キー操作 ----------
  // 結果画面の i 番目の問題を、キー操作の対象にして表示する
  function showCard(i) {
    session.cursor = i;
    if (!document.getElementById('r' + i)) session.showAll = true;
    render(true);
    document.getElementById('r' + i).scrollIntoView({ block: 'start' });
  }

  function clickIn(selector, index = 0) {
    const el = app.querySelectorAll(selector)[index];
    if (el && !el.disabled) el.click();
    return !!el;
  }

  // メニュー画面で、矢印キーを使って選ぶ項目を移動する
  function moveFocus(key) {
    const list = [...app.querySelectorAll('.mode, .exam-item:not(:disabled), .link')];
    if (!list.length) return false;
    const now = list.indexOf(document.activeElement);
    const back = key === 'ArrowUp' || key === 'ArrowLeft';
    // ホームのモードは2列なので、上下は1段分(2つ)動かす
    const twoColumns = view === 'home' && window.matchMedia('(min-width: 641px)').matches
      && now >= 0 && list[now].classList.contains('mode');
    const step = twoColumns && (key === 'ArrowUp' || key === 'ArrowDown') ? 2 : 1;
    const next = now < 0 ? 0 : Math.min(list.length - 1, Math.max(0, now + (back ? -step : step)));
    list[next].focus();
    return true;
  }

  const digit = key => (/^[1-9]$/.test(key) ? Number(key) - 1 : -1);

  function menuKeys(selector) {
    return (key, e) => {
      if (key.startsWith('Arrow')) return moveFocus(key);
      const n = digit(key);
      return n >= 0 && !e.repeat && clickIn(selector, n);
    };
  }

  function mockSetupKeys(key, e) {
    if (key === 'e' && !e.repeat) { ACTIONS.toggleExempt(); return true; }
    return menuKeys('[data-act=startMock]')(key, e);
  }

  function setupKeys(key, e) {
    if (e.repeat) return false;
    const n = digit(key);
    if (n >= 0 && n < CATS.length) {
      const box = app.querySelectorAll('[name=cat]')[n];
      box.checked = !box.checked;
      updateNewCount();
      return true;
    }
    const cycle = name => {
      const radios = [...app.querySelectorAll(`[name=${name}]`)];
      radios[(radios.findIndex(r => r.checked) + 1) % radios.length].checked = true;
      return true;
    };
    if (key === 'n') return cycle('target');
    if (key === 'o') return cycle('order');
    if (key === 'c') return cycle('count');
    if (key === 's') return cycle('shuffle');
    if (key === 'e') return cycle('explain');
    return key === 'Enter' && clickIn('[data-act=startPractice]');
  }

  function quizKeys(key, e) {
    if (e.repeat) return false;
    const n = digit(key);
    if (n >= 0 && n < 4) { select(n); return true; }
    if (key === '0') { ACTIONS.unsure(); return true; }
    if (key === 'f') { toggleFlag(session.items[session.index].id); return true; }
    if (session.type === 'practice') {
      if (key === 'e') { ACTIONS.showExp(); return true; }
      if (key !== 'Enter' && key !== 'ArrowRight') return false;
      // 回答前の Enter は回答の確定。→ は回答を確定しない
      if (session.items[session.index].picked !== null) advance();
      else if (key === 'Enter') submit();
      return true;
    }
    const last = session.items.length - 1;
    const step = e.shiftKey ? 10 : 1;
    if (key === 'ArrowLeft') { move(Math.max(0, session.index - step)); return true; }
    if (key === 'ArrowRight') { move(Math.min(last, session.index + step)); return true; }
    if (key === 'Enter') {
      if (isPending(session.items[session.index])) submit();
      else move(session.index + 1);
      return true;
    }
    if (key === 'g') { grade(); return true; }
    if (key === 'n') {
      // 今の問題より後ろの未回答へ。なければ先頭から探す
      const open = session.items.map((it, i) => i).filter(i => session.items[i].picked === null);
      const target = open.find(i => i > session.index) ?? open[0];
      if (target !== undefined) move(target);
      return true;
    }
    return false;
  }

  function resultKeys(key, e) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const shown = [...app.querySelectorAll('[id^=r]')].map(el => Number(el.id.slice(1)));
      const target = key === 'ArrowRight'
        ? shown.find(i => i > session.cursor)
        : shown.filter(i => i < session.cursor).pop();
      if (target !== undefined) showCard(target);
      return true;
    }
    if (e.repeat) return false;
    if (key === 'a') return clickIn('[data-act=toggleAll]');
    if (key === 'f' && document.getElementById('r' + session.cursor)) {
      toggleFlag(session.items[session.cursor].id);
      return true;
    }
    return false;
  }

  const KEYS = {
    home: menuKeys('.mode'),
    mockSetup: mockSetupKeys,
    reviewSetup: menuKeys('[data-act=startReview]'),
    practiceSetup: setupKeys,
    quiz: quizKeys,
    result: resultKeys,
  };

  // Esc は押し間違いに備えて、途中の画面から離れる前に確認する(模試の確認は home 側で行う)
  function leaveByKey() {
    if (view === 'home') return;
    if (view === 'result' && !window.confirm('結果画面を閉じてホームに戻りますか？')) return;
    if (view === 'quiz' && session.type === 'practice' && session.items.some(x => x.picked !== null)
      && !window.confirm('中断してホームに戻りますか？（ここまでの成績は保存されています）')) return;
    ACTIONS.home();
  }

  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    let key = e.key.normalize('NFKC');
    if (key.length === 1) key = key.toLowerCase();
    // ボタンを選んでいるときの Enter と Space は、そのボタンを押すブラウザ標準の動作に任せる。
    // ただし、選択中の選択肢の上で Enter を押した場合は、回答の確定にする
    const focused = document.activeElement;
    const confirming = key === 'Enter' && view === 'quiz' && focused
      && focused.matches('.choice[aria-pressed="true"], .unsure[aria-pressed="true"]');
    if (!confirming && (key === 'Enter' || key === ' ') && focused && focused.matches('button, a')) {
      if (e.repeat) e.preventDefault();
      return;
    }
    // 選択肢は div なので、Enter と Space で押す動作はここで行う
    if (!confirming && (key === 'Enter' || key === ' ') && focused && focused.matches('.choice[role="button"]')) {
      e.preventDefault();
      if (!e.repeat) focused.click();
      return;
    }
    if (key === 'Escape') {
      if (!e.repeat) leaveByKey();
      return;
    }
    if (KEYS[view](key, e)) e.preventDefault();
  });

  window.addEventListener('beforeunload', e => {
    if (mockInProgress()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  render();
})();
