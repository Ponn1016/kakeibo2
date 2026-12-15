/* 家計簿 PWA - 画面の制御 */
(function () {
  'use strict';

  const L = window.KakeiboLogic;
  const I = window.KakeiboIcons;
  const STORAGE_KEY = 'kakeibo2:v2';
  const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  const MAX_AMOUNT = 999999; // 1回の入出金は6桁まで

  // ---------- データ ----------

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function defaultCategories() {
    return {
      expense: [
        { id: 'food', name: '食費', icon: 'food', color: '#f29a38' },
        { id: 'daily', name: '日用品', icon: 'bottle', color: '#4cb86b' },
        { id: 'beauty', name: '美容', icon: 'lipstick', color: '#e86aa6' },
        { id: 'social', name: '交際費', icon: 'cheers', color: '#e2bd2a' },
        { id: 'fixed', name: '固定費', icon: 'house', color: '#49b5e6' },
        { id: 'other', name: 'その他', icon: 'box', color: '#a08fd0' }
      ],
      income: [
        { id: 'salary', name: '給与', icon: 'wallet', color: '#e2a72a' },
        { id: 'transport-inc', name: '交通費', icon: 'train', color: '#9a6a4a' },
        { id: 'extra', name: '臨時収入', icon: 'sparkle', color: '#49b5e6' },
        { id: 'inc-other', name: 'その他', icon: 'coins', color: '#a08fd0' },
        // 貯蓄(B銀行など)への入金。使えるお金には入れず、貯蓄の合計にだけ足す
        { id: 'savings', name: '貯蓄', icon: 'bank', color: '#5a8fd8' }
      ]
    };
  }

  function defaultState() {
    return {
      version: 2,
      settings: {
        savingsGoal: 0,
        savingsPlan: 0, // 毎月貯蓄に回したい額。あと使えるお金からは引かず、ホームでグレーで見せる
        basis: 'accrual',
        hourlyRates: [1830, 1530, 1380, 1280],
        transportPresets: [1372, 1116], // 収入「交通費」でボタンから選べる金額
        pointRate: 7, // 還元率を設定していないカードの初期値(%)
        nlPointMode: 'monthly', // 三井住友NL のポイント:'monthly'(月合計で 200円単位)/ 'perTx'(1回ごと)
        payday: { day: 25, holidayAdjust: 'prev' }, // 給料がメイン口座に振り込まれる日(口座から出せるお金の区切り)
        incomeMode: 'hourly' // 収入の入力方法:'hourly'(時給×時間)/ 'amount'(金額)
      },
      cards: [
        // pointRate:還元率の初期値(%)、pointUnit:何円ごとにポイントが付くか(0 なら 1円単位で計算)
        // pointScheme 'smbc' のカード(三井住友NL)は、基本 0.5% を自動で数え、7%対象店と Vクーポンを入力で選ぶ
        // brand 'jal' はお店ごとの還元ランキングで JAL カードとして扱う
        { id: 'cardA', name: 'JALカード', closingDay: 15, paymentMonthOffset: 1, paymentDay: 10, holidayAdjust: 'next', monthlyLimit: 0, pointRate: 1, pointUnit: 100, brand: 'jal' },
        { id: 'cardB', name: '三井住友NL', closingDay: 31, paymentMonthOffset: 1, paymentDay: 26, holidayAdjust: 'next', monthlyLimit: 0, pointRate: 0, pointUnit: 0, pointScheme: 'smbc' }
      ],
      // コード決済・電子マネー。口座からチャージして使うので、使った日に支払ったものとして扱う
      // chargeFrom にカードの id があると、そのカードからチャージする(チャージした時点で支出)。なければメイン口座から
      // chargeFrom が 'bank' なら、メイン口座から引き出した時点で支出(現金。財布の残高を入れてから管理を始める)
      // chargeFrom が 'cash' なら、財布の現金からチャージする(PASMO など。チャージは現金での支払いとして記録)
      // pointRate があると、その支払いを「還元の対象」にできる(Suica は 50円ごとに 1P = 2%)
      wallets: [{ id: 'paypay', name: 'PayPay' }, { id: 'suica', name: 'Suica', chargeFrom: 'cardB', pointRate: 2, pointUnit: 50 }, { id: 'cash', name: '現金', chargeFrom: 'bank' }],
      // 毎月決まった額の収入。金額 0 のあいだは使わない
      incomes: [{ id: 'fixed-income', name: '固定収入', amount: 0, day: 25, holidayAdjust: 'prev' }],
      incomeOverrides: {},
      withdrawalOverrides: {}, // カードの請求額の確定 { "カード|引落日": 額 }
      // 毎月の支出(サブスク・固定費)。その日が来たら自動で記録する(L.recurringExpensesDue)
      recurringExpenses: [],
      categories: defaultCategories(),
      transactions: []
    };
  }

  // 今日を基準にした、お試し用のサンプルデータ
  function demoState() {
    const s = defaultState();
    const t = L.today();
    s.settings.savingsGoal = 10000;
    s.settings.savingsPlan = 10000;
    // 口座の残高は記録より後に入れたことにする(チャージ・引き出しは残高に反映済み)
    s.settings.bank = { balance: 98000, asOf: t, updatedAt: '2000-01-02T00:00:00.000Z' };
    // 財布の管理は最初から(残高 2,000円 から)
    const cash = s.wallets.find((w) => w.id === 'cash');
    cash.since = '2000-01-01T00:00:00.000Z';
    cash.balanceAdjust = 2000;
    const monthStart = t.slice(0, 8) + '01';
    const shift = [
      { rate: 1830, minutes: 48 * 60 },
      { rate: 1530, minutes: 20 * 60 + 30 },
      { rate: 1280, minutes: 16 * 60 + 15 }
    ];
    const rows = [
      [monthStart, 'income', L.hourlyTotal(shift), 'salary', 'cash', '先月分', shift],
      [-45, 'income', 30000, 'extra', 'cash', '先月の手元のお金'],
      [-40, 'expense', 12000, 'social', 'cardA', '旅行', null, { pointRate: 1, pointUnit: 100 }],
      [-15, 'income', 8000, 'extra', 'cash', 'フリマ'],
      [-20, 'expense', 4800, 'fixed', 'cardB', '電気'],
      [-19, 'expense', 3200, 'fixed', 'cardB', 'スマホ'],
      [-16, 'expense', 10000, 'other', 'bank', 'ATM引き出し', null, { chargeTo: 'cash' }],
      [-14, 'expense', 1065, 'food', 'cash', ''],
      [-12, 'expense', 1140, 'daily', 'cardB', '洗剤'],
      [-10, 'expense', 3000, 'other', 'cardB', 'Suicaチャージ', null, { chargeTo: 'suica' }],
      [-9, 'expense', 6300, 'social', 'cardB', '飲み会'],
      [-7, 'expense', 690, 'food', 'cardB', 'マクドナルド', null, { nl7: true, coupon: 'mcd-mo' }],
      [-8, 'expense', 178, 'other', 'suica', '電車', null, { pointRate: 2, pointUnit: 50 }],
      [-8, 'expense', 178, 'other', 'suica', '電車', null, { pointRate: 2, pointUnit: 50 }],
      [-6, 'expense', 2400, 'beauty', 'cardA', ''],
      [-4, 'expense', 740, 'food', 'cash', ''],
      [-2, 'expense', 1000, 'social', 'cash', ''],
      [-1, 'expense', 750, 'food', 'cash', 'ランチ'],
      [-1, 'expense', 780, 'food', 'cardB', 'コンビニ', null, { nl7: true }],
      [-3, 'expense', 1480, 'daily', 'paypay', 'ドラッグストア'],
      [-5, 'expense', 650, 'food', 'paypay', 'カフェ'],
      [-5, 'charge', 1000, null, 'paypay', ''],
      [-3, 'charge', 2000, null, 'paypay', '']
    ];
    s.transactions = rows.map(([d, type, amount, category, method, memo, hours, extra], i) => ({
      id: 'demo' + i,
      createdAt: '2000-01-01T00:00:' + L.pad(i),
      date: typeof d === 'string' ? d : L.addDays(t, d),
      type,
      amount,
      category,
      method,
      memo,
      ...(hours ? { hours } : {}),
      ...(extra || {})
    }));
    return s;
  }

  // 保存されていたデータ(端末・サーバー・読み込んだファイル)を今の形にそろえる
  function normalize(data) {
    if (!data || typeof data !== 'object') return defaultState();
    const base = defaultState();
      const cats = data.categories || {};
      // 初期名のままのカードは実際のカード名にする
      const rename = { cardA: ['カードA', 'JALカード'], cardB: ['カードB', '三井住友NL'] };
      (data.cards || []).forEach((c) => {
        if (rename[c.id] && c.name === rename[c.id][0]) c.name = rename[c.id][1];
      });
      const settings = { ...base.settings, ...(data.settings || {}) };
      let income = withSavingsCategory(Array.isArray(cats.income) && typeof cats.income[0] === 'object' ? cats.income : base.categories.income);
      // 収入の「交通費」は、以前のデータにも1回だけ足す(あとで消したら足し直さない)
      if (!settings.addedIncomeTransport) {
        income = withCategoryAfter(income, 'transport-inc', 'salary');
        settings.addedIncomeTransport = true;
      }
      // Suica(三井住友NLからチャージ)も、以前のデータに1回だけ足す
      let wallets = Array.isArray(data.wallets) ? data.wallets : base.wallets;
      if (!settings.addedSuica) {
        if (!wallets.some((w) => w.id === 'suica')) wallets = wallets.concat(base.wallets.filter((w) => w.id === 'suica'));
        settings.addedSuica = true;
      }
      // Suica の還元率(2%)も、以前のデータに1回だけ入れる
      if (!settings.addedSuicaPoint) {
        wallets = wallets.map((w) => (w.id === 'suica' && w.pointRate === undefined ? { ...w, pointRate: 2 } : w));
        settings.addedSuicaPoint = true;
      }
      // 現金(財布)は支払方法の「現金」と同じ id。管理を始めるまでは今までどおり使ったときに支出
      if (!wallets.some((w) => w.id === 'cash')) wallets = wallets.concat(base.wallets.filter((w) => w.id === 'cash'));
      // ポイントの付き方を支払方法ごとにする(1回だけ):JAL は 100円ごと 1%、Suica は 50円ごと 2%、
      // ほかのカードは今までの初期値。それまでの JAL・Suica の記録も同じ単位で数え直す(率はそのまま)
      let cards = Array.isArray(data.cards) ? data.cards : base.cards;
      let transactions = data.transactions;
      if (!settings.pointsPerMethod) {
        const units = { cardA: 100, suica: 50 };
        cards = cards.map((c) =>
          c.pointRate !== undefined ? c : c.id === 'cardA' ? { ...c, pointRate: 1, pointUnit: 100 } : { ...c, pointRate: Number(settings.pointRate) || 0, pointUnit: 0 }
        );
        wallets = wallets.map((w) => (w.id === 'suica' && w.pointUnit === undefined ? { ...w, pointUnit: 50 } : w));
        if (Array.isArray(transactions)) {
          transactions = transactions.map((t) => (Number(t.pointRate) > 0 && t.pointUnit === undefined && units[t.method] ? { ...t, pointUnit: units[t.method] } : t));
        }
        settings.pointsPerMethod = true;
      }
      // 三井住友NL を「基本 0.5% は自動 + 7%対象店を選ぶ」計算にする(1回だけ)。
      // それまで手で率を付けていた NL の記録は 7%対象店として残し、率は消す
      if (!settings.smbcScheme) {
        cards = cards.map((c) => {
          if (c.id === 'cardA' && !c.brand) return { ...c, brand: 'jal' };
          if (c.id === 'cardB' && !c.pointScheme) return { ...c, pointScheme: 'smbc' };
          return c;
        });
        const smbcIds = cards.filter((c) => c.pointScheme === 'smbc').map((c) => c.id);
        if (Array.isArray(transactions)) {
          transactions = transactions.map((t) => {
            if (!smbcIds.includes(t.method) || t.pointRate === undefined) return t;
            const { pointRate, pointUnit, ...rest } = t;
            return Number(pointRate) >= 7 ? { ...rest, nl7: true } : rest;
          });
        }
        settings.smbcScheme = true;
      }
      return {
        ...base,
        ...data,
        settings,
        cards,
        wallets,
        ...(transactions ? { transactions } : {}),
        categories: {
          expense: Array.isArray(cats.expense) && typeof cats.expense[0] === 'object' ? cats.expense : base.categories.expense,
          income
        }
      };
  }

  // 初期のカテゴリー id を、afterId の次(なければ最後)に足す
  function withCategoryAfter(list, id, afterId) {
    if (list.some((c) => c.id === id)) return list;
    const cat = defaultCategories().income.find((c) => c.id === id);
    const i = list.findIndex((c) => c.id === afterId);
    const copy = list.slice();
    copy.splice(i < 0 ? copy.length : i + 1, 0, cat);
    return copy;
  }

  // 以前のデータにも「貯蓄」のカテゴリーを足す
  function withSavingsCategory(list) {
    if (list.some((c) => c.id === 'savings')) return list;
    return list.concat(defaultCategories().income.filter((c) => c.id === 'savings'));
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalize(JSON.parse(raw)) : defaultState();
    } catch (e) {
      console.error(e);
      return defaultState();
    }
  }

  let state = load();
  // お試し版(window.KAKEIBO_DEMO)では、記録が空ならサンプルを入れた状態で開く
  if (window.KAKEIBO_DEMO && !state.transactions.length) state = demoState();

  // この端末にだけ保存する
  function writeLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('保存に失敗しました');
    }
  }

  // 変更を保存する(ログイン中なら少しあとにサーバーへも送る)
  function save() {
    writeLocal();
    markDirty();
  }

  // 毎月の支出で、その日が来たのにまだ記録していない分を記録する。記録したら true
  function applyRecurring() {
    const due = L.recurringExpensesDue(state);
    if (!due.length) return false;
    state.transactions = state.transactions.concat(due);
    save();
    return true;
  }

  // ---------- 表示ユーティリティ ----------

  const $ = (sel) => document.querySelector(sel);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function num(n) {
    return Math.round(Number(n) || 0).toLocaleString('ja-JP');
  }

  // 1,234円 / -1,234円
  function en(n) {
    const v = Math.round(Number(n) || 0);
    return (v < 0 ? '-' : '') + num(Math.abs(v)) + '円';
  }

  function mdw(s) {
    return L.formatMD(s) + '(' + WEEK[L.weekday(s)] + ')';
  }

  function longDate(s) {
    const { y, m, d } = L.parse(s);
    return y + '年' + m + '月' + d + '日(' + WEEK[L.weekday(s)] + ')';
  }

  function activeCards() {
    return state.cards.filter((c) => !c.archived);
  }

  function findCard(id) {
    return state.cards.find((c) => c.id === id) || null;
  }

  // 財布(現金)の残高を管理しているか(メニューで財布の残高を入れると始まる)
  function cashTracked() {
    const w = findWallet('cash');
    return !!(w && w.since);
  }

  function activeWallets() {
    return (state.wallets || []).filter((w) => !w.archived);
  }

  function findWallet(id) {
    return (state.wallets || []).find((w) => w.id === id) || null;
  }

  function methodName(id) {
    if (id === 'cash') return '現金';
    if (id === 'bank') return 'メイン口座';
    const c = findCard(id) || findWallet(id);
    return c ? c.name : '不明';
  }

  function findCategory(id) {
    return (
      state.categories.expense.find((c) => c.id === id) ||
      state.categories.income.find((c) => c.id === id) ||
      (id === 'savings-out' ? { id, name: '貯蓄へ移した', icon: 'bank', color: '#5a8fd8' } : { id, name: '未分類', icon: 'box', color: '#a59f93' })
    );
  }

  function catIcon(cat, size) {
    return I.category(cat.icon, cat.color, size);
  }

  // アプリ内の確認ダイアログ(withInput のときは金額を入力してもらう)
  function ask(message, opts) {
    const o = opts || {};
    const modal = $('#modal');
    const input = $('#modal-input');
    const ok = $('#modal-ok');
    $('#modal-msg').textContent = message;
    ok.textContent = o.okLabel || 'OK';
    $('#modal-cancel').textContent = o.cancelLabel || 'キャンセル';
    ok.classList.toggle('danger-fill', !!o.danger);
    input.hidden = !o.withInput;
    modalMaxDigits = o.maxDigits || String(MAX_AMOUNT).length;
    input.value = o.value != null ? num(o.value) : '';
    modal.hidden = false;
    if (o.withInput) input.focus();
    else ok.focus();
    return new Promise((resolve) => {
      const done = (result) => {
        modal.hidden = true;
        ok.onclick = $('#modal-cancel').onclick = modal.onclick = input.onkeydown = null;
        resolve(result);
      };
      const accept = () => done(o.withInput ? Number(input.value.replace(/[^\d]/g, '')) : true);
      ok.onclick = accept;
      $('#modal-cancel').onclick = () => done(o.withInput ? null : false);
      modal.onclick = (e) => {
        if (e.target === modal && !o.mustChoose) done(o.withInput ? null : false);
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') accept();
      };
    });
  }

  // 入力された文字から金額の数字だけを取り出す。上限の桁数(入出金は6桁)を超えた分は捨てて知らせる
  function amountDigits(text, maxDigits) {
    const max = maxDigits || String(MAX_AMOUNT).length;
    const d = String(text).replace(/[^\d]/g, '').replace(/^0+/, '');
    if (d.length <= max) return d;
    toast(max === String(MAX_AMOUNT).length ? '金額は ' + num(MAX_AMOUNT) + '円 までです' : '金額が大きすぎます');
    return d.slice(0, max);
  }

  let modalMaxDigits = String(MAX_AMOUNT).length; // 確認ダイアログの金額欄の桁数(口座残高は 9 桁まで)

  $('#modal-input').addEventListener('input', (e) => {
    const d = amountDigits(e.target.value, modalMaxDigits);
    e.target.value = d ? num(d) : '';
  });

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  // ---------- 画面切り替え ----------

  const TABS = [
    ['home', 'home', 'ホーム'],
    ['input', 'pencil', '入力'],
    ['calendar', 'calendar', 'カレンダー'],
    ['report', 'pie', 'レポート'],
    ['menu', 'dots', 'メニュー']
  ];
  const TITLES = { home: 'ホーム', calendar: 'カレンダー', report: 'レポート', menu: 'メニュー' };

  TABS.forEach(([view, ic, label]) => {
    const b = document.querySelector('.tabbar [data-view="' + view + '"]');
    b.innerHTML = I.ui(ic, 26, 1.6) + '<span>' + label + '</span>';
    b.addEventListener('click', () => {
      if (view === 'input' && currentView !== 'input') resetForm();
      show(view);
    });
  });

  $('#date-prev').innerHTML = I.ui('chevL', 22, 1.6);
  $('#date-next').innerHTML = I.ui('chevR', 22, 1.6);
  $('#cal-prev').innerHTML = I.ui('chevL', 24, 1.6);
  $('#cal-next').innerHTML = I.ui('chevR', 24, 1.6);
  $('#delete-btn').innerHTML = I.ui('trash', 24, 1.6);

  let currentView = 'home';

  function show(view) {
    currentView = view;
    document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== 'view-' + view));
    document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('#submit-bar').hidden = view !== 'input';
    document.body.classList.toggle('has-submit', view === 'input');
    renderAppbar();
    render();
    window.scrollTo(0, 0);
  }

  function renderAppbar() {
    const center = $('#appbar-center');
    const action = $('#appbar-action');
    action.hidden = true;
    if (currentView === 'input') {
      center.innerHTML = `<div class="seg" id="type-seg">
        <button type="button" data-type="expense" class="${form.type === 'expense' ? 'active' : ''}">支出</button>
        <button type="button" data-type="income" class="${form.type === 'income' ? 'active' : ''}">収入</button></div>`;
      action.hidden = false;
      action.innerHTML = I.ui('pencil', 24, 1.8);
      action.setAttribute('aria-label', 'カテゴリーを編集');
    } else {
      center.innerHTML = `<div class="appbar-title">${TITLES[currentView]}</div>`;
      if (currentView === 'calendar') {
        action.hidden = false;
        action.innerHTML = I.ui(searchOpen ? 'close' : 'search', 24, 2);
        action.setAttribute('aria-label', searchOpen ? '検索を閉じる' : '検索');
      }
    }
  }

  $('#appbar-action').addEventListener('click', () => {
    if (currentView === 'input') {
      catEditType = form.type;
      show('menu');
      const el = $('#cat-settings');
      if (el) el.scrollIntoView();
    } else if (currentView === 'calendar') {
      searchOpen = !searchOpen;
      if (!searchOpen) $('#search-input').value = '';
      renderAppbar();
      renderCalendar();
      if (searchOpen) $('#search-input').focus();
    }
  });

  $('#appbar-center').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b || b.dataset.type === form.type) return;
    form.type = b.dataset.type;
    form.category = null;
    form.work = {};
    renderAppbar();
    renderInput();
  });

  function render() {
    if (currentView === 'home') renderHome();
    if (currentView === 'input') renderInput();
    if (currentView === 'calendar') renderCalendar();
    if (currentView === 'report') renderReport();
    if (currentView === 'menu') renderMenu();
  }

  // 記録をタップしたら編集
  document.addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return startEdit(ed.dataset.edit);
    const go = e.target.closest('[data-go]');
    if (go) show(go.dataset.go);
  });

  // iOS はビューポートの指定だけではピンチでの拡大を止められないので、ジェスチャーを止める
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => document.addEventListener(type, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false }
  );

  // ---------- ホーム ----------
  // 「今月あといくら使えるか」だけを大きく見せる

  function renderHome() {
    const t = L.today();
    const mk = L.monthKey(t);
    const s = L.monthSummary(state, mk, t);
    const m = Number(mk.slice(5));
    const el = $('#view-home');
    const demo = window.KAKEIBO_DEMO
      ? '<p class="demo-note">お試し版です。サンプルの記録が入っています。メニューの「全データ削除」で空にできます。</p>'
      : '';

    if (s.income <= 0 && s.carry === 0) {
      el.innerHTML = `
        <section class="focus">
          <div class="focus-label">${m}月 あと使えるお金</div>
          <p class="focus-empty">収入を記録すると、<br>あといくら使えるかがここに出ます。</p>
          <button type="button" class="btn primary" data-add-income>収入を記録する</button>
          <p class="small muted">使い始めは、今の手元のお金(メイン口座 + PayPay + 財布の現金)を収入の「その他」で記録してください。</p>
          ${s.spent ? `<p class="small muted">今月使ったお金:${en(s.spent)}</p>` : ''}
        </section>${couponBanner()}${bankCard()}${demo}`;
      return;
    }

    const budget = Math.max(s.budget, 0);
    const usedPct = budget ? Math.min(100, (s.spent / budget) * 100) : 100;
    const expectedPct = budget ? Math.min(100, (s.expectedSpent / budget) * 100) : 0;
    let pace;
    if (s.remaining < 0) pace = { cls: 'bad', label: '予算オーバー', note: en(-s.remaining) + ' 使いすぎています' };
    else if (s.paceDiff >= 0) pace = { cls: 'good', label: 'ペース順調', note: '予定より ' + en(s.paceDiff) + ' 少なめ' };
    else pace = { cls: 'warn', label: '使いすぎ注意', note: '予定より ' + en(-s.paceDiff) + ' 多め' };
    // 貯蓄に回したい分:あと使えるお金のうちこの額をグレーで見せる(計算からは引かない)
    const plan = Math.max(0, Number(state.settings.savingsPlan) || 0);
    const planPct = budget && plan ? Math.min(100, (plan / budget) * 100) : 0;
    const held = Math.min(plan, Math.max(s.remaining, 0));
    let planLine = '';
    if (plan && s.remaining >= plan) {
      planLine = `<div class="plan-line"><span>自由に使える <b>${en(s.remaining - plan)}</b></span><span class="held">貯蓄に回す分 ${en(plan)}</span></div>`;
    } else if (plan) {
      planLine = `<div class="plan-line over"><span>貯蓄に回したい ${en(plan)} のうち <b>${en(plan - held)}</b> に食い込んでいます</span></div>`;
    }

    el.innerHTML = `
      <section class="focus">
        <div class="focus-label">${m}月 あと使えるお金</div>
        <div class="focus-big ${s.remaining < 0 ? 'minus' : ''}">${s.remaining < 0 ? '-' : ''}${num(Math.abs(s.remaining))}<span>円</span></div>
        ${planLine}
        <div class="pace ${pace.cls}"><b>${pace.label}</b>${pace.note}</div>
        <div class="meter" role="img" aria-label="予算${en(budget)}のうち${en(s.spent)}使用${plan ? '、貯蓄に回す分' + en(plan) : ''}">
          ${planPct ? `<span class="plan" style="width:${planPct.toFixed(1)}%"></span>` : ''}
          <span class="used ${pace.cls}" style="width:${usedPct.toFixed(1)}%"></span>
          <span class="expected" style="left:${expectedPct.toFixed(1)}%" title="今日までの目安"></span>
        </div>
        <div class="meter-labels"><span>使った ${en(s.spent)}</span><span>予算 ${en(budget)}</span></div>
        <p class="budget-line">予算 = ${s.carry ? '先月からの繰越 ' + en(s.carry) + ' + ' : ''}今月の収入 ${en(s.income)}${s.savings ? ' − 残しておく ' + en(s.savings) : ''}</p>
      </section>
      ${cardHint(Math.max(0, s.remaining - plan))}
      ${couponBanner()}
      ${bankCard()}
      <button type="button" class="link-row" data-go="report">内訳・引落予定を見る${I.ui('chevR', 18, 1.8)}</button>
      ${demo}`;
  }

  // カードで使うなら:いくらまでなら来月以降の支払いが回るかと、今日使った分がいつ引き落とされるか
  function cardHint(free) {
    const t = L.cardTimingToday(state);
    if (!t.cards.length) return '';
    const after = t.cards.filter((c) => !c.beforePayday);
    const before = t.cards.filter((c) => c.beforePayday);
    return `<section class="card-hint">
      <div class="hint-head"><span>カードなら</span><b>${en(free)}</b><span>まで使えます</span></div>
      ${after.length ? `<p class="small" style="margin:4px 0 0">今日使うと ${after.map((c) => esc(c.name) + ' → ' + mdw(c.date)).join('・')} 引落(${mdw(t.payday)}の給料の後)</p>` : ''}
      ${before.length ? `<p class="small" style="margin:4px 0 0;color:var(--warn)">${before.map((c) => esc(c.name) + ' は ' + mdw(c.date)).join('・')} 引落で、${mdw(t.payday)}の給料より前です</p>` : ''}
    </section>`;
  }

  // 月初の「Vクーポン再獲得」(月ごとに獲得し直すクーポンが今月有効なあいだ、「獲得した」を押すまで出す)
  function couponBanner() {
    const list = L.couponReminders(state);
    if (!list.length) return '';
    return `<section class="coupon-banner"><div class="grow"><b>Vクーポンを今月も獲得しましたか？</b><div class="small">${list
      .map((c) => esc(c.name) + ' +' + c.rate + '%(〜' + mdw(c.to) + ')')
      .join('<br>')}<br>月ごとに獲得し直す必要があります。</div></div><button type="button" class="btn small primary" data-coupon-ack>獲得した</button></section>`;
  }

  // メイン口座から出せるお金(残高 − 次の給料日までの引落 − チャージ − 残しておく額)
  function bankCard() {
    const b = L.bankOutlook(state);
    if (!b) {
      return `<section class="bank-card">
        <div class="bank-label">メイン口座から出せるお金</div>
        <p class="small" style="margin:6px 0 10px">銀行アプリで見た残高を入れると、次の給料日までのカードの引落を除いて、PayPay へのチャージや ATM で出していい額がわかります。</p>
        <button type="button" class="btn small primary" data-bank-update>口座の残高を入れる</button>
      </section>`;
    }
    return `<section class="bank-card">
      <div class="bank-head"><span class="bank-label">メイン口座から出せるお金</span><button type="button" class="btn small" data-bank-update>残高を更新</button></div>
      <div class="bank-big ${b.available < 0 ? 'minus' : ''}">${b.available < 0 ? '-' : ''}${num(Math.abs(b.available))}<span>円</span></div>
      <p class="budget-line" style="text-align:left">残高 ${en(b.balance)}(${mdw(b.asOf)}時点)− ${mdw(b.payday)}の給料日までの引落 ${en(b.pendingWithdrawals)}${b.chargesSince ? ' − チャージ・引き出し ' + en(b.chargesSince) : ''}${b.reserve ? ' − 残しておく ' + en(b.reserve) : ''}</p>
      ${b.shortfall ? `<p class="small" style="margin:6px 0 0;color:var(--danger)"><b>${mdw(b.shortfall.date)}の${esc(b.shortfall.name)}の引落で ${en(b.shortfall.amount)} 足りません</b>(${mdw(b.payday)}の給料までに用意が必要)</p>` : ''}
      ${b.stale ? '<p class="small" style="margin:6px 0 0;color:var(--warn)">残高を入れた後に給料日が過ぎています。給料が入った残高に更新してください。</p>' : ''}
    </section>`;
  }

  async function updateBankBalance() {
    const cur = (state.settings.bank || {}).balance;
    const n = await ask('メイン口座の今の残高(銀行アプリで見た額)', { withInput: true, value: cur || '', okLabel: '更新する', maxDigits: 9 });
    if (n === null) return;
    const bank = { balance: n, asOf: L.today(), updatedAt: new Date().toISOString() };
    // 今日がカードの引落日なら、入れた残高が引き落とされた後かを聞く(後なら今日の分は引かない)
    const o = L.bankOutlook({ ...state, settings: { ...state.settings, bank } });
    const todays = o ? o.withdrawals.concat(o.laterWithdrawals).filter((w) => w.date === bank.asOf) : [];
    if (todays.length) {
      bank.afterWithdrawals = await ask(
        `今日(${mdw(bank.asOf)})は ${todays.map((w) => w.name + ' ' + en(w.amount)).join('・')} の引落日です。\n入れた残高は、もう引き落とされた後の額ですか？`,
        { okLabel: '引き落とし後', cancelLabel: 'まだ前', mustChoose: true }
      );
    }
    state.settings.bank = bank;
    save();
    render();
    toast('口座の残高を更新しました');
  }

  $('#view-home').addEventListener('click', (e) => {
    if (e.target.closest('[data-bank-update]')) return updateBankBalance();
    if (e.target.closest('[data-coupon-ack]')) {
      const mk = L.monthKey(L.today());
      const ack = (state.settings.couponAck = state.settings.couponAck || {});
      ack[mk] = [...new Set((ack[mk] || []).concat(L.couponReminders(state).map((c) => c.id)))];
      save();
      return render();
    }
    if (!e.target.closest('[data-add-income]')) return;
    resetForm();
    form.type = 'income';
    show('input');
  });

  // カードの引落:タップで請求額を確定できるようにする
  function wdAttrs(w) {
    return `data-wd="${esc(w.key)}" data-amount="${w.amount}" data-computed="${w.confirmed ? w.computed : w.amount}" data-name="${esc(w.name)}" data-date="${esc(w.date)}"`;
  }

  function wdNote(w) {
    if (!w.confirmed) return '利用時に記録済み・合計には含みません。タップで請求額を確定';
    const diff = w.amount - w.computed;
    return `請求額で確定(記録 ${en(w.computed)}${diff ? '、差額 ' + (diff > 0 ? '+' : '-') + en(Math.abs(diff)) + ' を支出に反映' : ''})`;
  }

  async function confirmWithdrawal(el) {
    const computed = Number(el.dataset.computed);
    const n = await ask(`${el.dataset.name} ${mdw(el.dataset.date)} の請求額(カード会社のメールなどで届いた額)\n記録から計算した額:${en(computed)}\n記録と違う分は、引落の月の支出として反映します。`, {
      withInput: true,
      value: el.dataset.amount,
      okLabel: '確定する',
      maxDigits: 7
    });
    if (n === null) return false;
    state.withdrawalOverrides = state.withdrawalOverrides || {};
    if (n === computed) {
      delete state.withdrawalOverrides[el.dataset.wd];
      toast('記録どおりの額にしました');
    } else {
      state.withdrawalOverrides[el.dataset.wd] = n;
      toast(`請求額を ${en(n)} で確定しました`);
    }
    save();
    return true;
  }

  function scheduleItems(s, t) {
    const items = [];
    s.withdrawals.forEach((w) =>
      items.push({ date: w.date, attrs: wdAttrs(w), label: esc(w.name) + ' 引落' + (w.confirmed ? ' <span class="tag good">確定</span>' : ''), amount: `<span class="expense">-${en(w.amount)}</span>` })
    );
    s.recurring.forEach((r) => items.push({ date: r.date, label: esc(r.name), amount: `<span class="income">${en(r.amount)}</span>` }));
    return items
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(
        (i) => `<li class="${i.date < t ? 'muted' : ''} ${i.attrs ? 'tap' : ''}" ${i.attrs || ''}><div class="small" style="width:66px">${mdw(i.date)}</div>
          <div class="grow">${i.label}${i.date < t ? ' <span class="tag">済</span>' : ''}</div><div>${i.amount}</div></li>`
      )
      .join('');
  }

  // 「7時間30分」の形
  function durationText(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return (h ? h + '時間' : '') + (m || !h ? m + '分' : '');
  }

  function hoursText(hours) {
    return (hours || []).map((h) => num(h.rate) + '円×' + durationText(L.workMinutes(h))).join(' + ');
  }

  // ---------- 入力 ----------

  // work: 時給ごとの入力中の時間と分 { "1830": { h: "7", m: "30" }, ... }
  // point: この支出をポイント還元(7%還元など)の対象にするか
  // pointRate: この支出の還元率(%)。オンにしたときはメニューの初期値が入る
  const form = { editingId: null, type: 'expense', date: L.today(), amount: '', category: null, method: 'cash', memo: '', work: {}, incomeMode: 'hourly', point: false, pointRate: '', pointUnit: 0, nl7: false, coupon: '', installments: 1, receivedIn: 'bank', savedFrom: 'direct' };
  let methodTouched = false;
  let returnView = 'home'; // 編集を終えたときに戻る画面

  function resetForm(date) {
    form.editingId = null;
    form.type = 'expense';
    form.date = date || L.today();
    form.amount = '';
    form.category = null;
    form.memo = '';
    form.work = {};
    form.incomeMode = state.settings.incomeMode || 'hourly';
    form.point = false;
    form.pointRate = '';
    form.pointUnit = 0;
    form.nl7 = false;
    form.coupon = '';
    form.installments = 1;
    form.receivedIn = 'bank';
    form.savedFrom = 'direct';
    methodTouched = false;
  }

  function startEdit(id) {
    const tx = state.transactions.find((t) => t.id === id);
    if (!tx) return;
    returnView = currentView === 'input' ? 'home' : currentView;
    Object.assign(form, {
      editingId: tx.id,
      type: tx.type,
      date: tx.date,
      amount: String(tx.amount),
      category: tx.category,
      method: tx.method || 'cash',
      memo: tx.memo || '',
      work: Object.fromEntries(
        (tx.hours || []).map((h) => {
          const min = L.workMinutes(h);
          return [String(h.rate), { h: min >= 60 ? String(Math.floor(min / 60)) : '', m: min % 60 ? String(min % 60) : '' }];
        })
      ),
      incomeMode: tx.hours && tx.hours.length ? 'hourly' : 'amount',
      point: Number(tx.pointRate) > 0,
      pointRate: Number(tx.pointRate) > 0 ? String(tx.pointRate) : '',
      pointUnit: Number(tx.pointUnit) || 0,
      nl7: !!tx.nl7,
      coupon: tx.coupon || '',
      installments: Number(tx.installments) > 1 ? Number(tx.installments) : 1,
      receivedIn: tx.receivedIn === 'cash' ? 'cash' : 'bank',
      savedFrom: tx.savedFrom === 'bank' ? 'bank' : 'direct'
    });
    methodTouched = true;
    show('input');
  }

  function renderInput() {
    $('#date-text').textContent = longDate(form.date);
    $('#memo').value = form.memo;
    $('#amount').value = form.amount ? num(form.amount) : '';
    $('#amount-label').textContent = form.type === 'expense' ? '支出' : '収入';

    const cats = state.categories[form.type].filter((c) => !c.archived);
    if (!form.category || !state.categories[form.type].some((c) => c.id === form.category)) form.category = cats[0] && cats[0].id;
    const shown = cats.some((c) => c.id === form.category) ? cats : cats.concat([findCategory(form.category)]);
    $('#categories').innerHTML = shown
      .map((c) => `<button type="button" class="cat ${c.id === form.category ? 'active' : ''}" data-cat="${esc(c.id)}">${catIcon(c, 38)}<span>${esc(c.name)}</span></button>`)
      .join('');

    const isExpense = form.type === 'expense';
    $('#method-row').hidden = !isExpense;
    $('#suggest-hint').hidden = !isExpense;
    if (isExpense) renderMethods();
    else $('#wallet-info').hidden = $('#point-row').hidden = $('#nl-row').hidden = $('#installment-row').hidden = true;

    const hourly = isHourly();
    $('#income-mode-row').hidden = !isSalary();
    // 収入の受け取り方:現金で受け取ったら財布の残高に足す(貯蓄は別の口座なので出さない)
    $('#receive-row').hidden = isExpense || L.isSavings({ type: 'income', category: form.category });
    document.querySelectorAll('#receive-mode button').forEach((b) => b.classList.toggle('active', b.dataset.receive === form.receivedIn));
    // 貯蓄:B銀行に直接入ったお金か、メイン口座から自分で移したお金か(移したなら使えるお金から引く)
    $('#savefrom-row').hidden = isExpense || !L.isSavings({ type: 'income', category: form.category });
    document.querySelectorAll('#savefrom-mode button').forEach((b) => b.classList.toggle('active', b.dataset.savefrom === form.savedFrom));
    document.querySelectorAll('#income-mode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === form.incomeMode));
    $('#hourly-block').hidden = !hourly;
    $('#amount').readOnly = hourly;
    $('#amount').classList.toggle('computed', hourly);
    if (hourly) renderHourly();
    renderPresets();
    renderSubmit();
  }

  // 収入「交通費」のときに出す、よく使う金額のボタン
  function renderPresets() {
    const el = $('#preset-row');
    const presets = (state.settings.transportPresets || []).map(Number).filter((v) => v > 0);
    el.hidden = !(form.type === 'income' && form.category === 'transport-inc' && presets.length);
    if (el.hidden) return;
    el.innerHTML = presets
      .map((v) => `<button type="button" class="preset ${Number(form.amount) === v ? 'active' : ''}" data-preset="${v}">${num(v)}円</button>`)
      .join('');
  }

  $('#preset-row').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    form.amount = b.dataset.preset;
    $('#amount').value = num(form.amount);
    renderPresets();
    renderSubmit();
  });

  // 「時給×時間/金額」を選べるのは収入の「給与」のときだけ
  function isSalary() {
    return form.type === 'income' && form.category === 'salary';
  }

  function isHourly() {
    return isSalary() && form.incomeMode === 'hourly';
  }

  // 設定の時給 + 編集中の記録にだけある時給
  function hourlyRates() {
    const rates = (state.settings.hourlyRates || []).map(Number).filter((r) => r > 0);
    Object.keys(form.work).forEach((r) => {
      if (!rates.includes(Number(r))) rates.push(Number(r));
    });
    return rates;
  }

  // 入力欄の「時間」「分」から勤務時間(分)を出す
  function enteredMinutes(rate) {
    const w = form.work[rate];
    return w ? (Number(w.h) || 0) * 60 + (Number(w.m) || 0) : 0;
  }

  function hourlyRows() {
    return hourlyRates()
      .map((rate) => ({ rate, minutes: enteredMinutes(rate) }))
      .filter((r) => r.minutes > 0);
  }

  function renderHourly() {
    const rates = hourlyRates();
    $('#hourly-block').innerHTML = rates.length
      ? rates
          .map(
            (rate) => `<div class="hourly-row">
              <span class="rate">${num(rate)}円</span><span class="x">×</span>
              <input type="text" class="pill hours-input" id="hours-${rate}" data-rate="${rate}" data-part="h" inputmode="numeric" maxlength="3" placeholder="0" value="${esc((form.work[rate] || {}).h || '')}" autocomplete="off" aria-label="${num(rate)}円の時間">
              <span class="h">時間</span>
              <input type="text" class="pill hours-input" id="mins-${rate}" data-rate="${rate}" data-part="m" inputmode="numeric" maxlength="2" placeholder="0" value="${esc((form.work[rate] || {}).m || '')}" autocomplete="off" aria-label="${num(rate)}円の分">
              <span class="h">分</span>
              <span class="subtotal" data-subtotal="${rate}"></span></div>`
          )
          .join('') + '<p class="hint">時給ごとに時間と分を入れると、合計が収入の金額になります。端数は1円単位に四捨五入します。</p>'
      : '<p class="hint">メニューで時給を登録してください。</p>';
    updateHourly();
  }

  function updateHourly() {
    hourlyRates().forEach((rate) => {
      const el = document.querySelector(`[data-subtotal="${rate}"]`);
      const min = enteredMinutes(rate);
      if (el) el.textContent = min ? en(L.hourlyAmount({ rate, minutes: min })) : '';
    });
    const total = L.hourlyTotal(hourlyRows());
    form.amount = total ? String(total) : '';
    $('#amount').value = total ? num(total) : '';
    $('#amount').classList.toggle('over', total > MAX_AMOUNT);
    renderSubmit();
  }

  $('#hourly-block').addEventListener('input', (e) => {
    const { rate, part } = e.target.dataset;
    if (!rate) return;
    let v = e.target.value.replace(/[^\d]/g, '').slice(0, part === 'm' ? 2 : 3);
    if (part === 'm' && Number(v) > 59) {
      v = '59';
      toast('分は 0〜59 で入力してください');
    }
    e.target.value = v;
    form.work[rate] = { ...(form.work[rate] || {}), [part]: v };
    updateHourly();
  });

  $('#savefrom-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-savefrom]');
    if (!b) return;
    form.savedFrom = b.dataset.savefrom;
    renderInput();
  });

  $('#receive-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-receive]');
    if (!b) return;
    form.receivedIn = b.dataset.receive;
    renderInput();
  });

  $('#income-mode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === form.incomeMode) return;
    form.incomeMode = b.dataset.mode;
    state.settings.incomeMode = form.incomeMode;
    save();
    if (form.incomeMode === 'hourly') {
      // 時給で入力するときは給与を選ぶ
      if (state.categories.income.some((c) => c.id === 'salary' && !c.archived)) form.category = 'salary';
    } else {
      form.work = {};
    }
    renderInput();
  });

  function renderSubmit() {
    const btn = $('#save-btn');
    btn.textContent = form.editingId ? '変更する' : form.type === 'expense' ? '支出を入力する' : '収入を入力する';
    const ws = walletShortfall();
    btn.classList.toggle('disabled', !Number(form.amount) || Number(form.amount) > MAX_AMOUNT || !!(ws && ws.short > 0));
    $('#delete-btn').hidden = !form.editingId;
  }

  function renderMethods() {
    const sug = L.suggestPayment(state, form.date, Number(form.amount) || 0);
    if (!methodTouched) form.method = sug.best.method;
    const wallets = activeWallets().filter((w) => w.id !== 'cash');
    const curWallet = findWallet(form.method);
    if (curWallet && curWallet.id !== 'cash' && !wallets.includes(curWallet)) wallets.push(curWallet);
    const methods = [{ id: 'cash', name: '現金', wd: cashTracked() ? '残高 ' + en(L.walletBalance(state, findWallet('cash'))) : 'その場で' }]
      .concat(wallets.map((w) => ({ id: w.id, name: w.name, wd: '残高 ' + en(L.walletBalance(state, w)) })))
      .concat(activeCards().map((c) => ({ id: c.id, name: c.name, wd: mdw(L.withdrawalDateFor(c, form.date)) + '引落' })));
    // 編集中の記録が削除済みカードの場合も表示する
    const cur = findCard(form.method);
    if (cur && !methods.some((m) => m.id === cur.id)) methods.push({ id: cur.id, name: cur.name, wd: mdw(L.withdrawalDateFor(cur, form.date)) + '引落' });
    $('#methods').innerHTML = methods
      .map(
        (m) => `<button type="button" class="method ${m.id === form.method ? 'active' : ''}" data-method="${esc(m.id)}">
          ${m.id === sug.best.method ? '<span class="star">おすすめ</span>' : ''}
          <span class="name">${esc(m.name)}</span><span class="wd">${esc(m.wd)}</span></button>`
      )
      .join('');
    $('#suggest-hint').textContent = sug.reason;
    renderWalletInfo();
    renderPointToggle();
    renderSmbcRow();
    renderInstallments();
  }

  // カード払いの支払回数(Paidy の3回あと払いなど)。2回以上なら毎月の支払い分を引落日の月に数える
  function renderInstallments() {
    const row = $('#installment-row');
    const card = form.type === 'expense' ? findCard(form.method) : null;
    row.hidden = !card;
    if (!card) return;
    $('#installments').value = String(form.installments);
    const pays = form.installments > 1 ? L.cardPayments(state, { type: 'expense', date: form.date, amount: Number(form.amount) || 0, method: card.id, installments: form.installments }) : [];
    $('#installment-note').textContent = pays.length
      ? `毎月 ${en(pays[pays.length - 1].amount)}(${mdw(pays[0].date)}〜${mdw(pays[pays.length - 1].date)})を、引落の月の支出に数えます`
      : '';
  }

  $('#installments').addEventListener('change', (e) => {
    form.installments = Number(e.target.value) || 1;
    renderInstallments();
  });

  // 支払方法ごとの還元率の初期値(%)と、何円ごとにポイントが付くか(0 なら 1円単位)。メニューで設定する
  function pointRate(method) {
    const m = findCard(method) || findWallet(method);
    return (m && Number(m.pointRate)) || 0;
  }

  function pointUnit(method) {
    const m = findCard(method) || findWallet(method);
    return (m && Number(m.pointUnit)) || 0;
  }

  function pointEligible(method) {
    if (L.isSmbcCard(state, method)) return false; // 三井住友NL は下の「7%対象店」で
    return !!findCard(method) || pointRate(method) > 0;
  }

  // ---------- 三井住友NL:7%対象店と Vクーポン ----------
  function renderSmbcRow() {
    const row = $('#nl-row');
    row.hidden = !(form.type === 'expense' && L.isSmbcCard(state, form.method));
    if (row.hidden) return;
    const coupons = L.activeCampaigns(state, form.date);
    if (form.coupon && !coupons.some((c) => c.id === form.coupon)) form.coupon = '';
    const coupon = coupons.find((c) => c.id === form.coupon);
    const blocked = coupon && !coupon.with7; // 7% と併用できないクーポン
    const btn = $('#nl7-toggle');
    btn.classList.toggle('active', form.nl7 && !blocked);
    btn.disabled = !!blocked;
    btn.setAttribute('aria-pressed', String(form.nl7 && !blocked));
    btn.textContent = blocked ? '7%対象外(このクーポン)' : form.nl7 ? '✓ 7%対象店' : '7%対象店';
    const sel = $('#coupon-select');
    sel.hidden = !coupons.length;
    sel.innerHTML = '<option value="">Vクーポンなし</option>' + coupons.map((c) => `<option value="${esc(c.id)}" ${c.id === form.coupon ? 'selected' : ''}>${esc(c.short)} +${c.rate}%${c.with7 ? '' : '(7%対象外)'}</option>`).join('');
    updateSmbcPreview();
  }

  function updateSmbcPreview() {
    const pts = L.smbcTxPoints(state, { type: 'expense', date: form.date, amount: Number(form.amount) || 0, method: form.method, nl7: form.nl7, coupon: form.coupon });
    $('#nl-pts').textContent = pts ? '目安 +' + num(pts) + 'P' : '';
  }

  $('#nl7-toggle').addEventListener('click', () => {
    form.nl7 = !form.nl7;
    renderSmbcRow();
  });

  $('#coupon-select').addEventListener('change', (e) => {
    form.coupon = e.target.value;
    renderSmbcRow();
  });

  // カード払い・還元率のある電子マネーのときに出す「還元の対象」ボタン。オンにすると還元率(初期値はメニューの値)を入れられる
  function renderPointToggle() {
    const row = $('#point-row');
    row.hidden = !(form.type === 'expense' && pointEligible(form.method));
    if (row.hidden) return;
    const btn = $('#point-toggle');
    btn.classList.toggle('active', form.point);
    btn.setAttribute('aria-pressed', String(form.point));
    btn.textContent = form.point ? '✓ 還元の対象' : `${pointRate(form.method)}%還元の対象`;
    $('#point-unit').textContent = form.pointUnit ? `${num(form.pointUnit)}円ごと` : '';
    $('#point-rate-wrap').hidden = !form.point;
    if (form.point && $('#point-rate').value !== form.pointRate) $('#point-rate').value = form.pointRate;
    updatePointPreview();
  }

  function updatePointPreview() {
    const pts = L.txPoints({ type: 'expense', amount: Number(form.amount) || 0, pointRate: Number(form.pointRate) || 0, pointUnit: form.pointUnit });
    $('#point-pts').textContent = pts ? '+' + num(pts) + 'P' : '';
  }

  $('#point-toggle').addEventListener('click', () => {
    form.point = !form.point;
    if (form.point && !(Number(form.pointRate) > 0)) {
      form.pointRate = String(pointRate(form.method) || '');
      form.pointUnit = pointUnit(form.method);
    }
    renderPointToggle();
  });

  $('#point-rate').addEventListener('input', (e) => {
    // 数字と小数点1つだけ、100% まで
    let v = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
    if (Number(v) > 100) v = '100';
    e.target.value = v;
    form.pointRate = v;
    updatePointPreview();
  });

  // コード決済を選んだときの残高とチャージ
  // コード決済を選んでいるとき、その残高と不足額。選んでいなければ null
  function walletShortfall() {
    const w = form.type === 'expense' ? findWallet(form.method) : null;
    // 現金は、財布の残高を入れて管理を始めるまでは見ない
    if (!w || (w.chargeFrom === 'bank' && !w.since)) return null;
    const bal = L.walletBalance(state, w);
    // 編集中は、この記録の分を残高に戻して比べる
    const editing = form.editingId && state.transactions.find((t) => t.id === form.editingId);
    const available = bal + (editing && editing.method === w.id && editing.type === 'expense' ? Number(editing.amount) : 0);
    const short = (Number(form.amount) || 0) - available;
    return { w, bal, short: Math.max(0, short), suggest: short > 0 ? Math.min(MAX_AMOUNT, Math.ceil(short / 1000) * 1000) : 1000 };
  }

  // コード決済を選んだときの残高とチャージ
  function renderWalletInfo() {
    const el = $('#wallet-info');
    const ws = walletShortfall();
    el.hidden = !ws;
    renderSubmit();
    if (!ws) return;
    const isCash = ws.w.chargeFrom === 'bank';
    el.innerHTML = `<span>${isCash ? '財布' : esc(ws.w.name)}の残高 <b>${en(ws.bal)}</b>${ws.short ? ` <span class="short">${en(ws.short)} 足りません</span>` : ''}</span>
      <button type="button" class="btn small" data-charge-add>${I.ui('plus', 14, 2)}${isCash ? 'ATMで引き出しを記録' : 'チャージを記録'}</button>`;
  }

  // チャージ額を聞いて記録する。記録したら true
  async function recordCharge(w, suggest, message) {
    const card = w.chargeFrom ? findCard(w.chargeFrom) : null;
    const fromBank = w.chargeFrom === 'bank';
    const fromCash = w.chargeFrom === 'cash';
    const note = card
      ? `${card.name}からのチャージなので、チャージした時点で支出として数えます(${mdw(L.withdrawalDateFor(card, form.date))} 引落)。`
      : fromBank
        ? 'メイン口座からの引き出しなので、引き出した時点で支出として数えます。'
        : fromCash
          ? cashTracked()
            ? '財布の現金からのチャージなので、財布の残高が減ります(現金は ATM で引き出した時点で支出に数えているので、あと使えるお金は減りません)。'
            : '財布の現金からのチャージなので、チャージした時点で現金の支払い(支出)として数えます。'
          : '口座からの移動なので、あと使えるお金は減りません。';
    const title = fromBank ? `ATM で引き出した金額(${mdw(form.date)})` : `${w.name}にチャージした金額(${mdw(form.date)})`;
    const amount = await ask(`${message ? message + '\n' : ''}${title}\n${note}`, {
      withInput: true,
      value: suggest,
      okLabel: '記録する'
    });
    if (!amount) return false;
    if (fromCash && cashTracked() && L.walletBalance(state, findWallet('cash')) < amount) {
      toast('財布の現金が足りません。先に ATM の引き出しを記録してください');
      return false;
    }
    const base = { id: uid(), createdAt: new Date().toISOString(), date: form.date, amount };
    if (card) {
      // カードの支出として記録し、chargeTo で電子マネーの残高に足す
      state.transactions.push({ ...base, type: 'expense', method: card.id, category: 'other', memo: w.name + 'チャージ', chargeTo: w.id });
    } else if (fromBank) {
      // メイン口座からの支出として記録し、chargeTo で財布の残高に足す
      state.transactions.push({ ...base, type: 'expense', method: 'bank', category: 'other', memo: 'ATM引き出し', chargeTo: w.id });
    } else if (fromCash) {
      // 財布の現金での支払いとして記録し、chargeTo で電子マネーの残高に足す
      state.transactions.push({ ...base, type: 'expense', method: 'cash', category: 'other', memo: w.name + 'チャージ', chargeTo: w.id });
    } else {
      state.transactions.push({ ...base, type: 'charge', method: w.id, memo: '' });
    }
    save();
    toast(`${fromBank ? '引き出し' : 'チャージ'}を記録しました(残高 ${en(L.walletBalance(state, w))})`);
    renderMethods();
    return true;
  }

  $('#wallet-info').addEventListener('click', (e) => {
    const ws = walletShortfall();
    if (e.target.closest('[data-charge-add]') && ws) recordCharge(ws.w, ws.suggest);
  });

  function setDate(d) {
    if (!d) return;
    form.date = d;
    renderInput();
  }
  $('#date-prev').addEventListener('click', () => setDate(L.addDays(form.date, -1)));
  $('#date-next').addEventListener('click', () => setDate(L.addDays(form.date, 1)));
  $('#date-text').addEventListener('click', () => openDatePicker());

  // ---------- 日付を選ぶカレンダー ----------

  let pickerMonth = L.monthKey(L.today());

  function openDatePicker() {
    pickerMonth = L.monthKey(form.date);
    renderDatePicker();
    $('#date-picker').hidden = false;
  }

  function closeDatePicker() {
    $('#date-picker').hidden = true;
  }

  function renderDatePicker() {
    const [y, m] = pickerMonth.split('-').map(Number);
    const firstDow = new Date(y, m - 1, 1).getDay();
    const n = L.daysInMonth(y, m);
    const t = L.today();
    let days = '';
    for (let i = 0; i < firstDow; i++) days += '<span></span>';
    for (let d = 1; d <= n; d++) {
      const ds = L.ymd(y, m, d);
      const w = L.weekday(ds);
      const cls = ['pick-day'];
      if (w === 0 || L.holidayName(ds)) cls.push('sun');
      if (w === 6) cls.push('sat');
      if (ds === t) cls.push('today');
      if (ds === form.date) cls.push('selected');
      days += `<button type="button" class="${cls.join(' ')}" data-pick="${ds}">${d}</button>`;
    }
    $('#date-picker .picker-box').innerHTML = `
      <div class="picker-head">
        <button type="button" class="chev" data-pick-move="-1" aria-label="前の月">${I.ui('chevL', 22, 1.6)}</button>
        <div class="picker-title">${y}年${m}月</div>
        <button type="button" class="chev" data-pick-move="1" aria-label="次の月">${I.ui('chevR', 22, 1.6)}</button>
      </div>
      <div class="picker-grid picker-week">${WEEK.map((w, i) => `<span class="${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</span>`).join('')}</div>
      <div class="picker-grid">${days}</div>
      <div class="modal-actions">
        <button type="button" class="btn" data-pick-today>今日</button>
        <button type="button" class="btn" data-pick-close>閉じる</button>
      </div>`;
  }

  $('#date-picker').addEventListener('click', (e) => {
    if (e.target === $('#date-picker') || e.target.closest('[data-pick-close]')) return closeDatePicker();
    const move = e.target.closest('[data-pick-move]');
    if (move) {
      pickerMonth = shiftMonthKey(pickerMonth, Number(move.dataset.pickMove));
      return renderDatePicker();
    }
    const pick = e.target.closest('[data-pick]');
    const today = e.target.closest('[data-pick-today]');
    if (!pick && !today) return;
    closeDatePicker();
    setDate(pick ? pick.dataset.pick : L.today());
  });

  $('#memo').addEventListener('input', (e) => (form.memo = e.target.value));

  $('#amount').addEventListener('input', (e) => {
    if (isHourly()) return;
    const digits = amountDigits(e.target.value);
    form.amount = digits;
    e.target.value = digits ? num(digits) : '';
    renderPresets();
    renderSubmit();
    // 金額によって上限超過の判定が変わるので提案を更新
    if (form.type === 'expense') renderMethods();
  });
  $('#amount').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveForm();
  });

  $('#categories').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    form.category = b.dataset.cat;
    // 収入は、給与かどうかで入力欄が変わるので描き直す
    if (form.type === 'income') return renderInput();
    document.querySelectorAll('#categories .cat').forEach((x) => x.classList.toggle('active', x === b));
  });

  $('#methods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-method]');
    if (!b) return;
    // 支払方法を変えたら、還元率はその支払方法の初期値に戻す
    if (form.method !== b.dataset.method && form.point) {
      form.pointRate = String(pointRate(b.dataset.method) || '');
      form.pointUnit = pointUnit(b.dataset.method);
    }
    form.method = b.dataset.method;
    if (form.coupon && !L.isSmbcCard(state, form.method)) form.coupon = '';
    methodTouched = true;
    renderMethods();
  });

  $('#save-btn').addEventListener('click', saveForm);

  async function saveForm() {
    const amount = Number(form.amount);
    if (!amount || amount <= 0) {
      toast(isHourly() ? '時間を入力してください' : '金額を入力してください');
      if (!isHourly()) $('#amount').focus();
      return;
    }
    if (amount > MAX_AMOUNT) {
      toast('合計が ' + num(MAX_AMOUNT) + '円 を超えています。時間を見直してください');
      return;
    }
    // コード決済の残高が足りないときは、先にチャージを記録してもらう
    const ws = walletShortfall();
    if (ws && ws.short > 0) {
      const charged = await recordCharge(ws.w, ws.suggest, `${ws.w.chargeFrom === 'bank' ? '財布の現金' : ws.w.name + 'の残高'}が ${en(ws.short)} 足りないため、このままでは記録できません。`);
      const again = walletShortfall();
      if (!charged || (again && again.short > 0)) {
        if (charged) toast(`まだ ${en(again.short)} 足りません`);
        return;
      }
    }
    const data = {
      type: form.type,
      date: form.date,
      amount,
      category: form.category,
      method: form.type === 'expense' ? form.method : 'cash',
      memo: form.memo.trim()
    };
    if (isHourly()) data.hours = hourlyRows();
    if (data.type === 'expense' && pointEligible(data.method) && form.point && Number(form.pointRate) > 0) {
      data.pointRate = Number(form.pointRate);
      if (form.pointUnit > 0) data.pointUnit = form.pointUnit;
    }
    if (data.type === 'expense' && findCard(data.method) && form.installments > 1) data.installments = form.installments;
    if (data.type === 'income' && form.receivedIn === 'cash' && !L.isSavings(data)) data.receivedIn = 'cash';
    if (L.isSavings(data) && form.savedFrom === 'bank') data.savedFrom = 'bank';
    if (data.type === 'expense' && L.isSmbcCard(state, data.method)) {
      if (form.coupon) data.coupon = form.coupon;
      if (form.nl7 && L.smbcTxInfo(state, { ...data, nl7: true }).tagged) data.nl7 = true;
    }
    if (form.editingId) {
      const tx = state.transactions.find((t) => t.id === form.editingId);
      delete tx.hours;
      delete tx.pointRate;
      delete tx.pointUnit;
      delete tx.nl7;
      delete tx.coupon;
      delete tx.installments;
      delete tx.receivedIn;
      delete tx.savedFrom;
      Object.assign(tx, data);
      save();
      toast('変更しました');
      resetForm();
      show(returnView);
      return;
    }
    state.transactions.push({ id: uid(), createdAt: new Date().toISOString(), ...data });
    save();
    const card = data.type === 'expense' ? findCard(data.method) : null;
    const pts = L.isSmbcCard(state, data.method) ? L.smbcTxPoints(state, data) : L.txPoints(data);
    const firstPay = card ? L.cardPayments(state, data)[0] : null;
    toast(card ? `記録しました(${mdw(firstPay.date)} 引落${data.installments ? ' から' + data.installments + '回' : ''}${pts ? ' / +' + num(pts) + 'P' : ''})` : '記録しました');
    // 日付とカテゴリーはそのまま、続けて入力できるようにする
    form.amount = '';
    form.memo = '';
    form.work = {};
    form.point = false;
    form.pointRate = '';
    form.pointUnit = 0;
    form.nl7 = false;
    form.coupon = '';
    form.installments = 1;
    form.receivedIn = 'bank';
    form.savedFrom = 'direct';
    methodTouched = false;
    $('#amount').blur();
    renderInput();
  }

  $('#delete-btn').addEventListener('click', async () => {
    if (!form.editingId || !(await ask('この記録を削除しますか?', { okLabel: '削除する', danger: true }))) return;
    const removed = state.transactions.find((t) => t.id === form.editingId);
    // 毎月の支出で作った記録は、消した月を覚えて作り直さない
    const rule = removed && removed.recurringId && (state.recurringExpenses || []).find((r) => r.id === removed.recurringId);
    if (rule) rule.skipped = (rule.skipped || []).concat([removed.period]);
    state.transactions = state.transactions.filter((t) => t.id !== form.editingId);
    save();
    toast('削除しました');
    resetForm();
    show(returnView);
  });

  // ---------- カレンダー ----------

  let calMonth = L.monthKey(L.today());
  let calSelected = L.today();
  let searchOpen = false;

  function shiftMonthKey(mk, delta) {
    const [y, m] = mk.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return d.getFullYear() + '-' + L.pad(d.getMonth() + 1);
  }

  function renderCalendar() {
    $('#search-box').hidden = !searchOpen;
    const q = searchOpen ? $('#search-input').value.trim() : '';
    $('#cal-body').hidden = !!q;
    if (q) return renderSearch(q);

    const [y, m] = calMonth.split('-').map(Number);
    const last = L.daysInMonth(y, m);
    $('#cal-title').innerHTML = `${y}年${m}月<small>(${m}月1日 – ${m}月${last}日)</small>`;

    const days = {
      ...L.dailyTotals(state, shiftMonthKey(calMonth, -1)),
      ...L.dailyTotals(state, shiftMonthKey(calMonth, 1)),
      ...L.dailyTotals(state, calMonth)
    };

    // 日曜始まりで、前後の月の日も埋める
    const firstDow = new Date(y, m - 1, 1).getDay();
    const start = L.addDays(L.ymd(y, m, 1), -firstDow);
    const cells = Math.ceil((firstDow + last) / 7) * 7;
    const t = L.today();
    let html = WEEK.map((w, i) => `<div class="cal-h ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('');
    for (let i = 0; i < cells; i++) {
      const ds = L.addDays(start, i);
      const info = days[ds];
      const w = L.weekday(ds);
      const cls = ['cal-d'];
      if (L.monthKey(ds) !== calMonth) cls.push('other');
      if (w === 0) cls.push('sun');
      if (w === 6) cls.push('sat');
      if (L.holidayName(ds)) cls.push('holiday');
      if (ds === t) cls.push('today');
      if (ds === calSelected) cls.push('selected');
      let body = '';
      let mark = '';
      if (info) {
        if (info.income) body += `<span class="amt i">${num(info.income)}</span>`;
        if (info.expense) body += `<span class="amt e">${num(info.expense)}</span>`;
        if (info.withdrawals.length) mark = `<span class="mark" title="カード引落">${I.category('card', '', 14)}</span>`;
      }
      html += `<button type="button" class="${cls.join(' ')}" data-day="${ds}"><span class="top"><span class="num">${L.parse(ds).d}</span>${mark}</span>${body}</button>`;
    }
    $('#cal').innerHTML = html;

    const s = L.monthSummary(state, calMonth, t);
    // 使った額(チャージ・ATM での引き出しは含めない)。分割払いも買った日の額で数える
    const expense = state.transactions
      .filter((x) => x.type === 'expense' && L.monthKey(x.date) === calMonth && !L.isTransferExpense(x))
      .reduce((a, x) => a + Number(x.amount), 0);
    const net = s.income - expense;
    $('#cal-totals').innerHTML = `
      <div><div class="label">収入</div><div class="val income">${num(s.income)}<small>円</small></div></div>
      <div><div class="label">支出</div><div class="val expense">${num(expense)}<small>円</small></div></div>
      <div><div class="label">合計</div><div class="val ${net >= 0 ? 'income' : 'expense'}">${net >= 0 ? '+' : '-'}${num(Math.abs(net))}<small>円</small></div></div>`;

    // 明細一覧(新しい日付順)。選んだ日は記録がなくても表示する
    const dates = Object.keys(days).filter((d) => L.monthKey(d) === calMonth);
    if (L.monthKey(calSelected) === calMonth && !dates.includes(calSelected)) dates.push(calSelected);
    dates.sort().reverse();
    $('#cal-list').innerHTML = dates.map((d) => dayGroup(d, days[d])).join('');
  }

  function dayGroup(ds, info) {
    const selected = ds === calSelected;
    const items = [];
    let net = 0;
    let counted = 0; // 合計に含める行の数(引落・チャージは含めない)
    if (info) {
      info.incomes.forEach((r) => {
        net += r.amount;
        counted++;
        items.push(`<li class="tap" data-override="${esc(r.periodKey)}" data-amount="${r.amount}" data-name="${esc(r.name)}">
          <div class="ic-wrap">${I.category('wallet', '#e2a72a', 34)}</div>
          <div class="grow"><div class="name">${esc(r.name)}<small>(定期)</small></div><div class="sub">タップで今月の金額を変更</div></div>
          <div class="amount income">${en(r.amount)}</div><span class="go">${I.ui('chevR', 20, 1.6)}</span></li>`);
      });
      info.withdrawals.forEach((w) => {
        items.push(`<li class="tap" ${wdAttrs(w)}><div class="ic-wrap">${I.category('card', '#a59f93', 34)}</div>
          <div class="grow"><div class="name">${esc(w.name)} 引落<small>(${w.count}件)</small></div><div class="sub">${esc(wdNote(w))}</div></div>
          <div class="amount info">${en(w.amount)}</div><span class="go">${I.ui('chevR', 20, 1.6)}</span></li>`);
      });
      info.txs
        .slice()
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .forEach((tx) => {
          if (tx.type === 'charge') return items.push(chargeRow(tx));
          // カレンダーは使った日に使った額:現金・Suica での支払いは数え、チャージ・ATM での引き出しは数えない
          if (L.isSavings(tx) || L.isTransferExpense(tx)) return items.push(txRow(tx));
          net += tx.type === 'income' ? Number(tx.amount) : -Number(tx.amount);
          counted++;
          items.push(txRow(tx));
        });
    }
    return `<div class="day-group" data-group="${ds}">
      <div class="day-head ${selected ? 'selected' : ''}">
        <span>${longDate(ds)}${L.holidayName(ds) ? ' ' + esc(L.holidayName(ds)) : ''}${selected ? `<button type="button" class="add" data-add="${ds}">${I.ui('plus', 14, 2)}記録</button>` : ''}</span>
        <span>${counted ? en(net) : ''}</span>
      </div>
      <ul class="day-items">${items.join('') || '<li class="empty">記録はありません</li>'}</ul></div>`;
  }

  function txRow(tx, withDate) {
    const cat = findCategory(tx.category);
    const sub = [];
    if (withDate) sub.push(longDate(tx.date));
    const card = tx.type === 'expense' ? findCard(tx.method) : null;
    if (card && L.isInstallment(state, tx)) {
      const pays = L.cardPayments(state, tx);
      sub.push(`${card.name}・${pays.length}回払い 毎月${en(pays[pays.length - 1].amount)}(${mdw(pays[0].date)}〜${mdw(pays[pays.length - 1].date)})`);
    } else if (card) sub.push(card.name + '・' + mdw(L.withdrawalDateFor(card, tx.date)) + '引落');
    else if (tx.type === 'expense') sub.push(methodName(tx.method));
    if (tx.hours && tx.hours.length) sub.push(hoursText(tx.hours));
    if (tx.recurringId) sub.push('毎月の支出');
    if (L.isSavings(tx) && tx.savedFrom === 'bank') sub.push('メイン口座から移した(使えるお金から引く)');
    if (tx.type === 'income' && tx.receivedIn === 'cash') sub.push(cashTracked() ? '現金で受け取り・財布へ(入れた時点で支出に数える)' : '現金で受け取り');
    if (L.isSavings(tx) && tx.savedFrom !== 'bank') sub.push('使えるお金には含めません');
    if (L.isPrepaidUse(state, tx)) {
      // 財布の現金からチャージする電子マネー(PASMO など)は、財布を管理していれば ATM で引き出した時点で支出済み
      const w = findWallet(tx.method);
      const atAtm = tx.method === 'cash' || (w && w.chargeFrom === 'cash' && cashTracked());
      sub.push(atAtm ? '引き出し時に支出済み' : 'チャージ時に支出済み');
    }
    if (L.txPoints(tx) && !L.isSmbcCard(state, tx.method)) sub.push(`${tx.pointRate}%還元 +${num(L.txPoints(tx))}P`);
    if (tx.type === 'expense' && L.isSmbcCard(state, tx.method)) {
      const info = L.smbcTxInfo(state, tx);
      if (info.tagged || info.coupon) {
        const tags = [info.tagged ? '7%対象' : '', info.coupon ? 'Vクーポン+' + info.coupon.rate + '%' : ''].filter(Boolean);
        sub.push(`${tags.join('・')} 目安 +${num(L.smbcTxPoints(state, tx))}P`);
      }
    }
    return `<li class="tap" data-edit="${esc(tx.id)}">
      <div class="ic-wrap">${catIcon(cat, 34)}</div>
      <div class="grow"><div class="name">${esc(cat.name)}${tx.memo ? `<small>(${esc(tx.memo)})</small>` : ''}</div>
      <div class="sub">${esc(sub.join(' / '))}</div></div>
      <div class="amount ${tx.type === 'income' ? 'income' : ''}">${en(tx.amount)}</div><span class="go">${I.ui('chevR', 20, 1.6)}</span></li>`;
  }

  function chargeRow(tx) {
    return `<li class="tap" data-charge="${esc(tx.id)}"><div class="ic-wrap">${I.category('wallet', '#a59f93', 34)}</div>
      <div class="grow"><div class="name">${esc(methodName(tx.method))} チャージ</div><div class="sub">口座からの移動・合計には含みません</div></div>
      <div class="amount info">${en(tx.amount)}</div></li>`;
  }

  function renderSearch(q) {
    const ql = q.toLowerCase();
    const hits = state.transactions
      .filter((tx) => tx.type !== 'charge')
      .filter((tx) => (tx.memo || '').toLowerCase().includes(ql) || findCategory(tx.category).name.toLowerCase().includes(ql))
      .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
    const total = hits
      .filter((tx) => !L.isPrepaidUse(state, tx) && !L.isSavings(tx))
      .reduce((a, tx) => a + (tx.type === 'income' ? 1 : -1) * Number(tx.amount), 0);
    $('#cal-list').innerHTML = `<div class="day-head"><span>「${esc(q)}」${hits.length}件</span><span>${hits.length ? en(total) : ''}</span></div>
      <ul class="day-items">${hits.map((tx) => txRow(tx, true)).join('') || '<li class="empty">見つかりませんでした</li>'}</ul>`;
  }

  $('#search-input').addEventListener('input', renderCalendar);

  $('#cal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const ds = b.dataset.day;
    // 選択中の日をもう一度タップしたら、その日の記録を追加
    if (ds === calSelected && L.monthKey(ds) === calMonth) return addOn(ds);
    calSelected = ds;
    if (L.monthKey(ds) !== calMonth) calMonth = L.monthKey(ds);
    renderCalendar();
    const g = document.querySelector(`[data-group="${ds}"]`);
    if (g) g.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  function addOn(ds) {
    resetForm(ds);
    returnView = 'calendar';
    show('input');
  }

  $('#cal-list').addEventListener('click', async (e) => {
    const add = e.target.closest('[data-add]');
    if (add) return addOn(add.dataset.add);
    const ch = e.target.closest('[data-charge]');
    if (ch) {
      const tx = state.transactions.find((t) => t.id === ch.dataset.charge);
      if (!(await ask(`${methodName(tx.method)}へのチャージ ${en(tx.amount)} を削除しますか?`, { okLabel: '削除する', danger: true }))) return;
      state.transactions = state.transactions.filter((t) => t !== tx);
      save();
      renderCalendar();
      toast('削除しました');
      return;
    }
    const wd = e.target.closest('[data-wd]');
    if (wd) {
      if (await confirmWithdrawal(wd)) renderCalendar();
      return;
    }
    const ov = e.target.closest('[data-override]');
    if (ov) {
      const n = await ask(ov.dataset.name + 'のこの月の金額', { withInput: true, value: ov.dataset.amount, okLabel: '変更する' });
      if (n === null) return;
      state.incomeOverrides[ov.dataset.override] = n;
      save();
      renderCalendar();
      toast('今月の金額を変更しました');
    }
  });

  function moveMonth(delta) {
    calMonth = shiftMonthKey(calMonth, delta);
    calSelected = calMonth === L.monthKey(L.today()) ? L.today() : calMonth + '-01';
    renderCalendar();
  }
  $('#cal-prev').addEventListener('click', () => moveMonth(-1));
  $('#cal-next').addEventListener('click', () => moveMonth(1));

  // ---------- レポート ----------

  let reportMonth = L.monthKey(L.today());

  function renderReport() {
    const [y, m] = reportMonth.split('-').map(Number);
    const txs = state.transactions.filter((t) => L.monthKey(t.date) === reportMonth);
    // 分割払いは毎月の支払い分をその月に数える(L.spendingItems)
    const exp = L.spendingItems(state, reportMonth);
    const total = exp.reduce((a, t) => a + Number(t.amount), 0);

    const byCat = {};
    exp.forEach((t) => (byCat[t.category] = (byCat[t.category] || 0) + Number(t.amount)));
    const catRows = Object.entries(byCat)
      .sort((a, b) => b[1] - a[1])
      .map(([id, amt]) => {
        const c = findCategory(id);
        const pct = total ? (amt / total) * 100 : 0;
        return `<div class="bar-row">${catIcon(c, 28)}<div>${esc(c.name)}</div>
          <div class="amt">${en(amt)}<span class="pct">${pct.toFixed(0)}%</span></div>
          <div class="meter"><span style="width:${pct.toFixed(1)}%;background:${esc(c.color)}"></span></div></div>`;
      })
      .join('');

    // 支払方法ごとの、この月の支出(金額・件数)
    const byMethod = {};
    exp.forEach((t) => {
      const key = findCard(t.method) || findWallet(t.method) || t.method === 'bank' ? t.method : 'cash';
      const x = byMethod[key] || (byMethod[key] = { amount: 0, count: 0 });
      x.amount += Number(t.amount);
      if (!t.adjustment) x.count += 1; // 請求額との差額は件数に入れない
    });
    const s = L.monthSummary(state, reportMonth, L.today());
    const cardIds = state.cards.map((c) => c.id);
    const otherIds = ['cash', 'bank'].concat((state.wallets || []).map((w) => w.id).filter((id) => id !== 'cash')).filter((id) => byMethod[id]);
    // カードは、この月に使ったか引き落とされたものを出す
    const shownCards = cardIds.filter((id) => byMethod[id] || s.withdrawals.some((w) => w.cardId === id));
    const methodRows = shownCards
      .map((id) => {
        const used = byMethod[id] || { amount: 0, count: 0 };
        const wds = s.withdrawals.filter((w) => w.cardId === id);
        const sub = [used.count ? used.count + '件' : used.amount ? '請求額との差額' : 'この月の利用なし'].concat(wds.map((w) => `${mdw(w.date)} 引落 ${en(w.amount)}${w.confirmed ? '(確定)' : ''}`));
        return `<li><div class="grow">${esc(methodName(id))}<div class="small muted">${esc(sub.join(' / '))}</div></div><div>${en(used.amount)}</div></li>`;
      })
      .concat(otherIds.map((id) => `<li><div class="grow">${esc(methodName(id))}<div class="small muted">${byMethod[id].count}件</div></div><div>${en(byMethod[id].amount)}</div></li>`))
      .join('');
    // 使えるお金の内訳の「支出」の下:カードはカードごと(使った月 / 引き落とされた月)、ほかは支払方法ごと
    const spentRows = (s.basis === 'cash'
      ? s.withdrawals.map((w) => [`${w.name} 引落 ${mdw(w.date)}`, w.amount])
      : cardIds.filter((id) => byMethod[id]).map((id) => [methodName(id), byMethod[id].amount])
    )
      .concat(otherIds.map((id) => [methodName(id), byMethod[id].amount]))
      .map(([name, amt]) => `<div class="sub">${esc(name)}</div><div class="sub">${en(amt)}</div>`)
      .join('');

    $('#view-report').innerHTML = `
      <div class="month-row">
        <button type="button" class="chev" data-rmonth="-1" aria-label="前の月">${I.ui('chevL', 24, 1.6)}</button>
        <div class="pill month-pill">${y}年${m}月</div>
        <button type="button" class="chev" data-rmonth="1" aria-label="次の月">${I.ui('chevR', 24, 1.6)}</button>
      </div>
      <div class="totals" style="padding-top:0">
        <div><div class="label">収入</div><div class="val income">${num(s.income)}<small>円</small></div></div>
        <div><div class="label">支出</div><div class="val expense">${num(total)}<small>円</small></div></div>
        <div><div class="label">あと使える</div><div class="val">${num(s.remaining)}<small>円</small></div></div>
      </div>
      <div class="card"><h3>支払方法別の支出</h3><ul class="list">${methodRows || '<li class="small muted">記録がありません</li>'}</ul>
        ${activeWallets()
          .filter((w) => w.id !== 'cash' || cashTracked())
          .map((w) => `<p class="small muted" style="margin:8px 0 0">${w.id === 'cash' ? '財布' : esc(w.name)}の今の残高:${en(L.walletBalance(state, w))}</p>`)
          .join('')}</div>
      <div class="card">
        <h3>使えるお金の内訳(${s.basis === 'cash' ? 'カードは引落月で計上' : 'カードは使った月で計上'})</h3>
        <div class="rows">
          ${s.carry ? `<div>先月からの繰越</div><div>${en(s.carry)}</div>` : ''}
          <div>収入</div><div class="income">${en(s.income)}</div>
          ${s.recurring.map((r) => `<div class="sub">${esc(r.name)} ${mdw(r.date)}</div><div class="sub">${en(r.amount)}</div>`).join('')}
          ${s.savings ? `<div>残しておく額</div><div>-${en(s.savings)}</div>` : ''}
          <div>支出</div><div class="expense">-${en(s.spent)}</div>
          ${spentRows}
          <div class="total">あと使えるお金</div><div class="total">${en(s.remaining)}</div>
        </div>
      </div>
      <div class="card"><h3>カテゴリー別の支出</h3>${catRows || '<p class="small muted" style="margin:0">支出の記録がありません</p>'}</div>
      ${pointsCard()}
      ${smbcReconcileCard()}
      <div class="card"><h3>貯蓄</h3>
        <div class="rows">
          <div>貯蓄の合計</div><div class="total" style="border:none;padding:0">${en(L.savingsBalance(state))}</div>
          <div class="sub">この月の入金</div><div class="sub">${en(txs.filter(L.isSavings).reduce((a, t) => a + Number(t.amount), 0))}</div>
        </div>
        <p class="small muted" style="margin:8px 0 0">収入の「貯蓄」で記録した分です。使えるお金には入りません。</p>
      </div>
      <div class="card"><h3>この月の引落・入金予定</h3><ul class="list">${scheduleItems(s, L.today()) || '<li class="small muted">ありません</li>'}</ul></div>
      ${bankReport()}`;
  }

  // ポイント還元の集計
  function pointsCard() {
    const p = L.pointsSummary(state, reportMonth);
    if (!p.total) return '';
    const methodRows = p.byMethod
      .map((x) => {
        let html = `<div class="sub">${esc(methodName(x.method))}(${x.count}件 ${en(x.amount)})</div><div class="sub">${num(x.points)}P</div>`;
        if (x.smbc) {
          const r = x.smbc;
          html += `<div class="sub sub2">基本 0.5%</div><div class="sub">${num(r.base)}P</div>`;
          if (r.taggedCount) html += `<div class="sub sub2">7%加算(対象 ${r.taggedCount}件 ${en(r.taggedAmount)})</div><div class="sub">${num(r.bonus7)}P</div>`;
          if (r.coupon) html += `<div class="sub sub2">Vクーポン(${en(r.couponAmount)})</div><div class="sub">${num(r.coupon)}P</div>`;
        }
        return html;
      })
      .join('');
    return `<div class="card"><h3>ポイント還元</h3>
      <div class="rows">
        <div>この月のポイント</div><div class="total" style="border:none;padding:0">${num(p.month)}P</div>
        ${methodRows}
        <div>これまでの合計</div><div>${num(p.total)}P</div>
      </div>
      <p class="small muted" style="margin:8px 0 0">目安です。三井住友NL は200円単位で、基本 0.5% を自動、「7%対象店」にした支払いに 6.5% を加算(${state.settings.nlPointMode === 'perTx' ? '1回ごと' : '月の合計'}で計算。メニューのカードで切り替え)。Vクーポンは合計 20% まで。ほかは「還元の対象」にした支払いの 金額 × 還元率(Suica は 50円ごと、JAL は 100円ごと)。実際のポイントはカード会社のアプリで確認してください。</p>
    </div>`;
  }

  // 照合:NL の 7%加算分の見込みを月ごとに(Vpass「コンビニ・飲食店＿スマホのタッチ」の行と比べる)
  function smbcReconcileCard() {
    const list = L.smbcBonusByMonth(state);
    if (!list.length) return '';
    const rows = list
      .map(
        (r) => `<li><div class="grow">${Number(r.month.slice(5))}月 7%加算<div class="small muted">対象 ${r.taggedCount}件 ${en(r.taggedAmount)}${r.coupon ? ` / Vクーポン ${num(r.coupon)}P は別の行` : ''}</div>
          <div class="small ${r.pending ? 'pending' : 'muted'}">${r.pending ? `付与待ちの可能性(〜${L.parse(r.due).y}/${L.parse(r.due).m}月末)` : '付与済みのはず'}</div></div><div class="total-pt">${num(r.bonus7)}P</div></li>`
      )
      .join('');
    return `<div class="card"><h3>NL 7%加算分の照合</h3>
      <ul class="list">${rows}</ul>
      <p class="small muted" style="margin:8px 0 0">Vpass のポイント履歴「コンビニ・飲食店＿スマホのタッチ」の行と比べる見込みです(基本 0.5% は含みません)。加算分は利用月から原則3ヵ月以内に付くので、それまでは付いていなくても正常です。</p>
    </div>`;
  }

  // 口座の見通し:引落日ごとの残高の推移
  function bankReport() {
    const b = L.bankOutlook(state);
    if (!b) return '';
    const rows = [`<li><div class="small" style="width:66px">${mdw(b.asOf)}</div><div class="grow">残高</div><div>${en(b.balance)}</div></li>`];
    if (b.chargesSince) {
      rows.push(`<li><div class="small" style="width:66px"></div><div class="grow">チャージ・引き出し(残高を入れた後)</div><div class="expense">-${en(b.chargesSince)}</div></li>`);
    }
    b.withdrawals.forEach((w) =>
      rows.push(`<li><div class="small" style="width:66px">${mdw(w.date)}</div><div class="grow">${esc(w.name)} 引落<div class="small muted">残高 ${en(w.balanceAfter)}</div></div><div class="expense">-${en(w.amount)}</div></li>`)
    );
    if (b.reserve) rows.push(`<li><div class="small" style="width:66px"></div><div class="grow">残しておく額</div><div>-${en(b.reserve)}</div></li>`);
    return `<div class="card"><h3>メイン口座の見通し</h3>
      <ul class="list">${rows.join('')}</ul>
      <div class="rows" style="margin-top:6px"><div class="total">出せるお金(${mdw(b.payday)}の給料日まで)</div><div class="total">${en(b.available)}</div></div>
      ${b.laterWithdrawals.length ? `<div class="small muted" style="margin:10px 0 4px">給料日より後の引落(その給料で払う前提で、上では引いていません)</div>
      <ul class="list">${b.laterWithdrawals.map((w) => `<li><div class="small" style="width:66px">${mdw(w.date)}</div><div class="grow">${esc(w.name)} 引落</div><div class="muted">${en(w.amount)}</div></li>`).join('')}</ul>` : ''}
      <p class="small muted" style="margin:8px 0 0">引落予定は、カード払いで記録した分から計算しています。残高を入れた日が引落日のときは、「まだ前」と答えた場合だけその日の分を引いています。給料日はメニューで変えられます。</p>
    </div>`;
  }

  $('#view-report').addEventListener('click', async (e) => {
    const wd = e.target.closest('[data-wd]');
    if (wd) {
      if (await confirmWithdrawal(wd)) renderReport();
      return;
    }
    const b = e.target.closest('[data-rmonth]');
    if (!b) return;
    reportMonth = shiftMonthKey(reportMonth, Number(b.dataset.rmonth));
    renderReport();
  });

  // ---------- メニュー(設定) ----------

  let catEditType = 'expense';

  function dayOptions(selected) {
    let html = '';
    for (let d = 1; d <= 31; d++) html += `<option value="${d}" ${Number(selected) === d ? 'selected' : ''}>${d === 31 ? '末日' : d + '日'}</option>`;
    return html;
  }

  function adjustOptions(selected) {
    return [
      ['next', '休日なら翌営業日'],
      ['prev', '休日なら前営業日'],
      ['none', '調整しない']
    ]
      .map(([v, l]) => `<option value="${v}" ${selected === v ? 'selected' : ''}>${l}</option>`)
      .join('');
  }

  function recMethodOptions(selected) {
    const opts = activeCards()
      .map((c) => [c.id, c.name])
      .concat([['bank', 'メイン口座(引き落とし)']])
      .concat(activeWallets().filter((w) => w.id !== 'cash').map((w) => [w.id, w.name]))
      .concat([['cash', '現金']]);
    return opts.map(([v, l]) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
  }

  function recPreview(r) {
    const [y, m] = L.monthKey(L.today()).split('-').map(Number);
    const date = L.dayOfMonth(y, m, Number(r.day) || 1);
    return `毎月 ${en(r.amount)}・${methodName(r.method)}。今月は ${mdw(date)} に記録${date <= L.today() ? '済み' : ''}`;
  }

  function cardPreview(c) {
    const t = L.today();
    return `今日使うと ${mdw(L.closingDateFor(c, t))} 締め → ${mdw(L.withdrawalDateFor(c, t))} 引落`;
  }

  function iconOptions(selected) {
    return Object.entries(I.CATEGORY)
      .map(([k, v]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${esc(v.label)}</option>`)
      .join('');
  }

  function renderMenu() {
    const st = state.settings;
    const cats = state.categories[catEditType].filter((c) => !c.archived);
    const rates = st.hourlyRates || [];
    $('#view-menu').innerHTML = `
      ${syncCard()}
      <div class="card">
        <h3>アルバイトの時給</h3>
        ${rates
          .map(
            (r, i) => `<div class="rate-edit">
            <input type="number" id="rate-${i}" data-rate-idx="${i}" inputmode="numeric" min="0" value="${Number(r) || 0}" aria-label="時給${i + 1}">
            <span>円</span>
            <button type="button" class="mini-btn danger" data-del-rate="${i}" aria-label="この時給を削除">${I.ui('trash', 18, 1.6)}</button>
          </div>`
          )
          .join('')}
        <div class="btn-row" style="margin-top:10px"><button type="button" class="btn" id="add-rate">+ 時給を追加</button></div>
        <p class="small muted">「入力 → 収入 → 時給×時間」で、ここの時給ごとに時間を入れると合計が収入になります。</p>
      </div>

      <div class="card">
        <h3>交通費の定額</h3>
        ${(st.transportPresets || [])
          .map(
            (v, i) => `<div class="rate-edit">
            <input type="number" id="preset-${i}" data-preset-idx="${i}" inputmode="numeric" min="0" value="${Number(v) || 0}" aria-label="交通費${i + 1}">
            <span>円</span>
            <button type="button" class="mini-btn danger" data-del-preset="${i}" aria-label="この金額を削除">${I.ui('trash', 18, 1.6)}</button>
          </div>`
          )
          .join('')}
        <div class="btn-row" style="margin-top:10px"><button type="button" class="btn" id="add-preset">+ 金額を追加</button></div>
        <p class="small muted">「入力 → 収入 → 交通費」で、ここの金額をボタンで選べます。</p>
      </div>

      <div class="card">
        <h3>コード決済・電子マネー</h3>
        ${activeWallets()
          .map(
            (w) => `<div class="sub-card">
            <div class="form-grid">
              <label>名前<input type="text" id="wallet-${esc(w.id)}" data-wallet="${esc(w.id)}" value="${esc(w.name)}" maxlength="12"></label>
              <label>${w.id === 'cash' ? '財布の今の残高' : '今の残高'}<input type="number" id="wallet-bal-${esc(w.id)}" data-wallet-balance="${esc(w.id)}" inputmode="numeric" value="${w.chargeFrom === 'bank' && !w.since ? '' : L.walletBalance(state, w)}"></label>
              <label class="full">チャージ元<select id="wallet-from-${esc(w.id)}" data-wallet-from="${esc(w.id)}">
                <option value="" ${!w.chargeFrom ? 'selected' : ''}>メイン口座(お店で使ったときに支出)</option>
                <option value="bank" ${w.chargeFrom === 'bank' ? 'selected' : ''}>メイン口座(入れた・引き出した時点で支出)</option>
                ${w.id === 'cash' ? '' : `<option value="cash" ${w.chargeFrom === 'cash' ? 'selected' : ''}>財布の現金(チャージした時点で現金の支払い)</option>`}
                ${activeCards().map((c) => `<option value="${esc(c.id)}" ${w.chargeFrom === c.id ? 'selected' : ''}>${esc(c.name)}(チャージした時点で支出)</option>`).join('')}
              </select></label>
              ${w.id === 'cash' ? '' : `<label>還元率の初期値(%。0=対象外)<input type="number" data-wallet-point="${esc(w.id)}" inputmode="decimal" min="0" max="100" step="0.1" value="${Number(w.pointRate) || 0}"></label>
              <label>何円ごとに付くか(0=1円単位)<input type="number" data-wallet-unit="${esc(w.id)}" inputmode="numeric" min="0" value="${Number(w.pointUnit) || 0}"></label>`}
            </div>
            ${w.id === 'cash' ? (w.since ? '' : '<p class="small" style="margin:6px 0 0">財布の今の残高を入れると、現金の管理を始めます(ATM で引き出した時点で支出、現金で払ったときは財布の残高が減るだけ)。それまでは、現金で払ったときに支出になります。</p>') : `<div class="row-actions"><button type="button" class="btn small danger" data-del-wallet="${esc(w.id)}">削除</button></div>`}
          </div>`
          )
          .join('')}
        <div class="btn-row" style="margin-top:10px"><button type="button" class="btn" id="add-wallet">+ 追加</button></div>
        <p class="small muted">チャージは、入力画面でこれを選ぶと出る「チャージを記録」から。チャージ元がメイン口座なら、チャージはお金の移動で、お店で使ったときに支出になります。チャージ元がカードなら、チャージした時点でそのカードの支出になり、お店で使ったときは残高が減るだけです。チャージ元が財布の現金(PASMO など)なら、チャージは財布の現金での支払いとして記録し、お店や電車で使ったときは残高が減るだけです。残高がずれたら「今の残高」を実際の額に直してください。</p>
      </div>

      <div class="card">
        <h3>カード</h3>
        ${activeCards()
          .map(
            (c) => `<div class="sub-card" data-card="${esc(c.id)}">
            <div class="form-grid">
              <label class="full">名前<input type="text" data-f="name" value="${esc(c.name)}" maxlength="20"></label>
              <label>締め日<select data-f="closingDay">${dayOptions(c.closingDay)}</select></label>
              <label>支払月<select data-f="paymentMonthOffset">
                <option value="0" ${Number(c.paymentMonthOffset) === 0 ? 'selected' : ''}>当月(締めと同じ月)</option>
                <option value="1" ${Number(c.paymentMonthOffset) === 1 ? 'selected' : ''}>翌月</option>
                <option value="2" ${Number(c.paymentMonthOffset) === 2 ? 'selected' : ''}>翌々月</option></select></label>
              <label>支払日<select data-f="paymentDay">${dayOptions(c.paymentDay)}</select></label>
              <label>休日の場合<select data-f="holidayAdjust">${adjustOptions(c.holidayAdjust)}</select></label>
              <label class="full">1回の締めあたりの利用上限(0=なし)<input type="number" data-f="monthlyLimit" inputmode="numeric" min="0" value="${Number(c.monthlyLimit) || 0}"></label>
              ${
                c.pointScheme === 'smbc'
                  ? `<label class="full">ポイントの計算(基本 0.5% + 7%対象店 6.5%、200円単位)<select id="set-nl-mode">
                <option value="monthly" ${st.nlPointMode !== 'perTx' ? 'selected' : ''}>月の合計でまとめて計算</option>
                <option value="perTx" ${st.nlPointMode === 'perTx' ? 'selected' : ''}>1回ごとに計算</option></select></label>`
                  : `<label>還元率の初期値(%)<input type="number" data-f="pointRate" inputmode="decimal" min="0" max="100" step="0.1" value="${Number(c.pointRate) || 0}"></label>
              <label>何円ごとに付くか(0=1円単位)<input type="number" data-f="pointUnit" inputmode="numeric" min="0" value="${Number(c.pointUnit) || 0}"></label>`
              }
            </div>
            <div class="preview">${cardPreview(c)}</div>
            <div class="row-actions"><button type="button" class="btn small danger" data-del-card="${esc(c.id)}">削除</button></div>
          </div>`
          )
          .join('')}
        <button type="button" class="btn" id="add-card">+ カードを追加</button>
      </div>

      <div class="card">
        <h3>毎月決まった額の収入</h3>
        <p class="small muted" style="margin-top:0">固定給など、毎月同じ日に同じ額が入る収入があるときだけ使います。0円のあいだは計算に入りません。</p>
        ${state.incomes
          .map(
            (inc) => `<div class="sub-card" data-income="${esc(inc.id)}">
            <div class="form-grid">
              <label>名前<input type="text" data-f="name" value="${esc(inc.name)}" maxlength="20"></label>
              <label>金額<input type="number" data-f="amount" inputmode="numeric" min="0" max="${MAX_AMOUNT}" value="${Number(inc.amount) || 0}"></label>
              <label>毎月<select data-f="day">${dayOptions(inc.day)}</select></label>
              <label>休日の場合<select data-f="holidayAdjust">${adjustOptions(inc.holidayAdjust)}</select></label>
            </div>
            <div class="preview">${Number(inc.amount) > 0 ? '今月は ' + mdw(L.recurringIncomeDate(inc, ...L.monthKey(L.today()).split('-').map(Number))) + ' に入金' : '0円なので使っていません'}</div>
            <div class="row-actions"><button type="button" class="btn small danger" data-del-income="${esc(inc.id)}">削除</button></div>
          </div>`
          )
          .join('')}
        <button type="button" class="btn" id="add-income">+ 追加</button>
        <p class="small muted">月によって金額が違うときは、カレンダーで入金日の「(定期)」をタップするとその月だけ変更できます。</p>
      </div>

      <div class="card">
        <h3>毎月の支出(サブスク・固定費)</h3>
        <p class="small muted" style="margin-top:0">毎月同じ日に同じ額を払うもの(スマホ代・動画配信など)を入れておくと、その日が来たら自動で記録します。</p>
        ${(state.recurringExpenses || [])
          .map(
            (r) => `<div class="sub-card" data-rec="${esc(r.id)}">
            <div class="form-grid">
              <label>名前<input type="text" data-rf="name" value="${esc(r.name)}" maxlength="20"></label>
              <label>金額<input type="number" data-rf="amount" inputmode="numeric" min="0" max="${MAX_AMOUNT}" value="${Number(r.amount) || 0}"></label>
              <label>毎月<select data-rf="day">${dayOptions(r.day)}</select></label>
              <label>支払方法<select data-rf="method">${recMethodOptions(r.method)}</select></label>
              <label>カテゴリー<select data-rf="category">${state.categories.expense
                .filter((c) => !c.archived || c.id === r.category)
                .map((c) => `<option value="${esc(c.id)}" ${c.id === r.category ? 'selected' : ''}>${esc(c.name)}</option>`)
                .join('')}</select></label>
              <label>いつの分から<input type="month" data-rf="start" value="${esc(r.start)}"></label>
            </div>
            <div class="preview">${Number(r.amount) > 0 ? recPreview(r) : '0円なので記録しません'}</div>
            <div class="row-actions"><button type="button" class="btn small danger" data-del-rec="${esc(r.id)}">やめる</button></div>
          </div>`
          )
          .join('')}
        <button type="button" class="btn" id="add-rec">+ 追加</button>
        <p class="small muted">1か月だけ金額が違うときは、カレンダーでその記録を直してください。記録を消すと、その月の分は作り直しません。「やめる」を押しても、これまでの記録は残ります。</p>
      </div>

      <div class="card">
        <h3>使えるお金の計算</h3>
        <div class="stack">
          <p class="small muted" style="margin:0">あと使えるお金 = 先月からの繰越 + 今月の収入 − 今月の支出 − 最低限残しておく額。使わなかった分は翌月に繰り越します。</p>
          <label>最低限残しておく額(あと使えるお金から先に除く)<input type="number" id="set-savings" inputmode="numeric" min="0" value="${Number(st.savingsGoal) || 0}"></label>
          <label>毎月貯蓄に回したい額(引かずに、ホームでグレーで表示)<input type="number" id="set-savings-plan" inputmode="numeric" min="0" max="${MAX_AMOUNT}" value="${Number(st.savingsPlan) || 0}"></label>
          <p class="small muted" style="margin:0">メイン口座から出せるお金は、次の給料日の前日までに落ちるカード代だけを引きます。</p>
          <div class="form-grid">
            <label>メイン口座の給料日<select id="set-payday-day">${dayOptions(st.payday.day)}</select></label>
            <label>休日の場合<select id="set-payday-adjust">${adjustOptions(st.payday.holidayAdjust)}</select></label>
          </div>
          <label>カード払いの計上月<select id="set-basis">
            <option value="accrual" ${st.basis !== 'cash' ? 'selected' : ''}>使った月に計上(使いすぎ防止向き)</option>
            <option value="cash" ${st.basis === 'cash' ? 'selected' : ''}>引き落とされる月に計上(口座残高向き)</option>
          </select></label>
        </div>
      </div>

      <div class="card">
        <h3>貯蓄</h3>
        <div class="stack">
          <label>貯蓄の今の残高(B銀行など)<input type="number" id="set-savings-balance" inputmode="numeric" min="0" value="${L.savingsBalance(state)}"></label>
        </div>
        <p class="small muted">B銀行への入金は、収入の「貯蓄」で記録すると、使えるお金に入れずにここへ足されます。実際の残高とずれたら、ここを直してください。</p>
      </div>

      <div class="card" id="cat-settings">
        <h3>カテゴリー</h3>
        <div class="seg cat-tabs" id="cat-type-seg">
          <button type="button" data-ctype="expense" class="${catEditType === 'expense' ? 'active' : ''}">支出</button>
          <button type="button" data-ctype="income" class="${catEditType === 'income' ? 'active' : ''}">収入</button>
        </div>
        ${cats
          .map(
            (c, i) => `<div class="cat-edit" data-cat-id="${esc(c.id)}">
            ${catIcon(c, 32)}
            <input type="text" data-cf="name" value="${esc(c.name)}" maxlength="12" aria-label="名前">
            <button type="button" class="mini-btn danger" data-cat-del aria-label="削除">${I.ui('trash', 18, 1.6)}</button>
            <div class="opts">
              <select data-cf="icon" aria-label="アイコン">${iconOptions(c.icon)}</select>
              <input type="color" data-cf="color" value="${esc(c.color)}" aria-label="色">
              <button type="button" class="mini-btn" data-cat-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="上へ">↑</button>
              <button type="button" class="mini-btn" data-cat-move="1" ${i === cats.length - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>
            </div>
          </div>`
          )
          .join('')}
        <div style="margin-top:10px"><button type="button" class="btn" id="add-cat">+ カテゴリーを追加</button></div>
      </div>

      <div class="card">
        <h3>データ</h3>
        <p class="small muted" style="margin-top:0">データはこの端末のブラウザ内だけに保存されます。機種変更やブラウザのデータ削除に備えて、ときどき書き出してください。</p>
        <div class="btn-row">
          <button type="button" class="btn" id="export-btn">書き出し(JSON)</button>
          <button type="button" class="btn" id="import-btn">読み込み</button>
          <button type="button" class="btn danger" id="reset-btn">全データ削除</button>
          <input type="file" id="import-file" accept="application/json,.json" hidden>
        </div>
      </div>
      <p class="small muted" style="text-align:center">記録 ${state.transactions.length}件</p>`;
  }

  const menuEl = $('#view-menu');

  menuEl.addEventListener('change', (e) => {
    const t = e.target;
    const f = t.dataset.f;
    const cardEl = t.closest('[data-card]');
    const incEl = t.closest('[data-income]');
    const catEl = t.closest('[data-cat-id]');
    const recEl = t.closest('[data-rec]');
    const numeric = ['closingDay', 'paymentMonthOffset', 'paymentDay', 'monthlyLimit', 'amount', 'day', 'pointRate', 'pointUnit'];
    let val = numeric.includes(f) ? Math.max(0, Number(t.value) || 0) : t.value.trim();
    if (f === 'pointRate') val = Math.min(100, val);
    if (f === 'pointUnit') val = Math.round(val);
    let rerender = false;

    if (recEl && t.dataset.rf) {
      const r = state.recurringExpenses.find((x) => x.id === recEl.dataset.rec);
      const rf = t.dataset.rf;
      if (rf === 'amount') r.amount = Math.min(MAX_AMOUNT, Math.max(0, Math.round(Number(t.value) || 0)));
      else if (rf === 'day') r.day = Number(t.value) || 1;
      else if (rf === 'name') r.name = t.value.trim() || '毎月の支出';
      else if (rf === 'start') r.start = t.value || r.start;
      else r[rf] = t.value;
      save();
      const added = applyRecurring();
      renderMenu();
      return toast(added ? '今月までの分を記録しました' : '保存しました');
    } else if (cardEl && f) {
      const c = findCard(cardEl.dataset.card);
      c[f] = f === 'name' ? val || 'カード' : val;
      cardEl.querySelector('.preview').textContent = cardPreview(c);
    } else if (incEl && f) {
      const inc = state.incomes.find((x) => x.id === incEl.dataset.income);
      if (f === 'amount' && val > MAX_AMOUNT) toast('金額は ' + num(MAX_AMOUNT) + '円 までです');
      inc[f] = f === 'name' ? val || '収入' : f === 'amount' ? Math.min(val, MAX_AMOUNT) : val;
      rerender = true;
    } else if (catEl && t.dataset.cf) {
      const c = state.categories[catEditType].find((x) => x.id === catEl.dataset.catId);
      c[t.dataset.cf] = t.dataset.cf === 'name' ? t.value.trim() || 'カテゴリー' : t.value;
      rerender = t.dataset.cf !== 'name';
    } else if (t.dataset.walletUnit) {
      findWallet(t.dataset.walletUnit).pointUnit = Math.max(0, Math.round(Number(t.value) || 0));
    } else if (t.dataset.walletPoint) {
      findWallet(t.dataset.walletPoint).pointRate = Math.min(100, Math.max(0, Number(t.value) || 0));
    } else if (t.dataset.walletFrom) {
      const w = findWallet(t.dataset.walletFrom);
      const before = L.walletBalance(state, w);
      w.chargeFrom = t.value || undefined;
      // 変えた時点から新しい扱いにする(それより前の支払いは今までどおり)。残高はそのまま引き継ぐ
      if (t.value && !w.since) {
        w.since = new Date().toISOString();
        w.balanceAdjust = (Number(w.balanceAdjust) || 0) + before - L.walletBalance(state, w);
      }
      rerender = true;
    } else if (t.dataset.walletBalance) {
      const w = findWallet(t.dataset.walletBalance);
      // 現金は、財布の残高を初めて入れた時点から管理を始める(それより前の記録は残高に数えない)
      if (w.chargeFrom === 'bank' && !w.since) {
        w.since = new Date().toISOString();
        w.balanceAdjust = 0;
        rerender = true;
      }
      w.balanceAdjust = (Number(w.balanceAdjust) || 0) + (Math.round(Number(t.value) || 0) - L.walletBalance(state, w));
    } else if (t.dataset.wallet) {
      findWallet(t.dataset.wallet).name = t.value.trim() || 'コード決済';
    } else if (t.dataset.presetIdx !== undefined) {
      state.settings.transportPresets[Number(t.dataset.presetIdx)] = Math.min(MAX_AMOUNT, Math.max(0, Math.round(Number(t.value) || 0)));
    } else if (t.dataset.rateIdx !== undefined) {
      state.settings.hourlyRates[Number(t.dataset.rateIdx)] = Math.max(0, Math.round(Number(t.value) || 0));
    } else if (t.id === 'set-savings-balance') {
      const adjust = Number(state.settings.savingsAdjust) || 0;
      state.settings.savingsAdjust = adjust + (Math.round(Number(t.value) || 0) - L.savingsBalance(state));
    } else if (t.id === 'set-savings-plan') {
      state.settings.savingsPlan = Math.min(MAX_AMOUNT, Math.max(0, Math.round(Number(t.value) || 0)));
    } else if (t.id === 'set-savings') {
      state.settings.savingsGoal = Math.max(0, Number(t.value) || 0);
    } else if (t.id === 'set-payday-day' || t.id === 'set-payday-adjust') {
      state.settings.payday = {
        day: Number($('#set-payday-day').value) || 25,
        holidayAdjust: $('#set-payday-adjust').value || 'prev'
      };
    } else if (t.id === 'set-nl-mode') {
      state.settings.nlPointMode = t.value === 'perTx' ? 'perTx' : 'monthly';
    } else if (t.id === 'set-basis') {
      state.settings.basis = t.value;
    } else if (t.id === 'import-file') {
      return importFile(t.files[0]);
    } else {
      return;
    }
    save();
    if (rerender) renderMenu();
    toast('保存しました');
  });

  menuEl.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const catEl = t.closest('[data-cat-id]');
    const list = state.categories[catEditType];

    if (t.dataset.ctype) {
      catEditType = t.dataset.ctype;
      renderMenu();
      return;
    } else if (t.id === 'add-card') {
      state.cards.push({
        id: uid(),
        name: 'カード' + String.fromCharCode(65 + state.cards.length),
        closingDay: 31,
        paymentMonthOffset: 1,
        paymentDay: 27,
        holidayAdjust: 'next',
        monthlyLimit: 0,
        pointRate: Number(state.settings.pointRate) || 0,
        pointUnit: 0
      });
    } else if (t.dataset.delCard) {
      const id = t.dataset.delCard;
      const used = state.transactions.some((x) => x.method === id);
      if (!(await ask(used ? 'このカードの記録は残したまま、選択肢から外します。' : 'このカードを削除しますか?', { okLabel: '削除する', danger: true }))) return;
      if (used) findCard(id).archived = true;
      else state.cards = state.cards.filter((c) => c.id !== id);
    } else if (t.id === 'add-wallet') {
      state.wallets = (state.wallets || []).concat([{ id: uid(), name: 'コード決済' }]);
    } else if (t.dataset.delWallet) {
      const id = t.dataset.delWallet;
      const used = state.transactions.some((x) => x.method === id);
      if (!(await ask(used ? 'この支払方法の記録は残したまま、選択肢から外します。' : 'この支払方法を削除しますか?', { okLabel: '削除する', danger: true }))) return;
      if (used) findWallet(id).archived = true;
      else state.wallets = state.wallets.filter((w) => w.id !== id);
    } else if (t.id === 'add-preset') {
      state.settings.transportPresets = (state.settings.transportPresets || []).concat([0]);
    } else if (t.dataset.delPreset !== undefined) {
      state.settings.transportPresets.splice(Number(t.dataset.delPreset), 1);
    } else if (t.id === 'add-rate') {
      state.settings.hourlyRates = (state.settings.hourlyRates || []).concat([0]);
    } else if (t.dataset.delRate !== undefined) {
      state.settings.hourlyRates.splice(Number(t.dataset.delRate), 1);
    } else if (t.id === 'add-rec') {
      const first = activeCards()[0];
      state.recurringExpenses = (state.recurringExpenses || []).concat([
        { id: uid(), name: 'サブスク', amount: 0, day: 1, method: first ? first.id : 'cash', category: state.categories.expense.some((c) => c.id === 'fixed') ? 'fixed' : state.categories.expense[0].id, start: L.monthKey(L.today()), skipped: [] }
      ]);
    } else if (t.dataset.delRec) {
      if (!(await ask('この毎月の支出をやめますか?これまでの記録は残ります。', { okLabel: 'やめる', danger: true }))) return;
      state.recurringExpenses = state.recurringExpenses.filter((x) => x.id !== t.dataset.delRec);
    } else if (t.id === 'add-income') {
      state.incomes.push({ id: uid(), name: '固定収入', amount: 0, day: 25, holidayAdjust: 'prev' });
    } else if (t.dataset.delIncome) {
      if (!(await ask('この定期収入を削除しますか?過去の月の収入からも消えます。', { okLabel: '削除する', danger: true }))) return;
      state.incomes = state.incomes.filter((x) => x.id !== t.dataset.delIncome);
    } else if (t.id === 'add-cat') {
      list.push({ id: uid(), name: '新しいカテゴリー', icon: 'box', color: '#a08fd0' });
    } else if (catEl && t.hasAttribute('data-cat-del')) {
      const id = catEl.dataset.catId;
      if (list.filter((c) => !c.archived).length <= 1) return toast('カテゴリーは1つ以上必要です');
      const used = state.transactions.some((x) => x.category === id);
      if (!(await ask(used ? 'このカテゴリーの記録は残したまま、選択肢から外します。' : 'このカテゴリーを削除しますか?', { okLabel: '削除する', danger: true }))) return;
      if (used) list.find((c) => c.id === id).archived = true;
      else state.categories[catEditType] = list.filter((c) => c.id !== id);
    } else if (catEl && t.dataset.catMove) {
      const visible = list.filter((c) => !c.archived);
      const i = visible.findIndex((c) => c.id === catEl.dataset.catId);
      const j = i + Number(t.dataset.catMove);
      if (j < 0 || j >= visible.length) return;
      [visible[i], visible[j]] = [visible[j], visible[i]];
      state.categories[catEditType] = visible.concat(list.filter((c) => c.archived));
    } else if (t.id === 'export-btn') {
      return exportData();
    } else if (t.id === 'import-btn') {
      return $('#import-file').click();
    } else if (t.id === 'reset-btn') {
      const msg = 'すべての記録と設定を削除します。元に戻せません。' + (client && client.session ? '\nログイン中なので、サーバーのデータも空になります。' : '');
      if (!(await ask(msg, { okLabel: 'すべて削除', danger: true }))) return;
      state = defaultState();
    } else {
      return;
    }
    save();
    renderMenu();
  });

  function exportData() {
    if (window.KAKEIBO_DEMO) return toast('お試し版では書き出しできません');
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kakeibo-' + L.today() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.transactions) || !Array.isArray(data.cards)) throw new Error('形式が違います');
        if (!(await ask('今のデータを、読み込んだデータで置き換えます。', { okLabel: '置き換える' }))) return;
        state = normalize(data);
        save();
        toast('読み込みました');
        renderMenu();
      } catch (err) {
        toast('読み込めませんでした:' + err.message);
      }
    };
    reader.readAsText(file);
  }

  // ---------- 同期(Supabase) ----------
  // ログイン中は、変更のたびに少し待ってからサーバーへ送る。開いたとき・戻ったときにサーバーの変更を取り込む

  const SYNC_META_KEY = 'kakeibo2:syncmeta';
  const supa = window.KAKEIBO_SUPABASE || {};
  const client =
    !window.KAKEIBO_DEMO && window.KakeiboSync && supa.url && supa.key
      ? window.KakeiboSync.createClient({ url: supa.url, key: supa.key, storage: localStorage })
      : null;

  // lastSyncedAt: 前回同期したときのサーバーの更新時刻、dirty: そのあとこの端末で変更があったか
  let syncMeta = { lastSyncedAt: null, dirty: false };
  try {
    syncMeta = { ...syncMeta, ...JSON.parse(localStorage.getItem(SYNC_META_KEY) || '{}') };
  } catch (e) {
    /* 読めなければ初回として扱う */
  }
  let syncStatus = { state: 'idle', message: '', at: null };
  let syncing = false;
  let syncAgain = false;
  let changeSeq = 0;
  let syncTimer;

  function writeSyncMeta() {
    try {
      localStorage.setItem(SYNC_META_KEY, JSON.stringify(syncMeta));
    } catch (e) {
      /* 次の同期でまた確認するだけなので無視する */
    }
  }

  function markDirty() {
    if (!client) return;
    syncMeta.dirty = true;
    changeSeq++;
    writeSyncMeta();
    scheduleSync(1500);
  }

  function scheduleSync(delay) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow(), delay);
  }

  function setSyncStatus(st, message) {
    syncStatus = { state: st, message: message || '', at: st === 'ok' ? new Date() : syncStatus.at };
    const el = $('#sync-status');
    if (el) el.textContent = syncStatusText();
  }

  function syncStatusText() {
    const s = syncStatus;
    if (s.state === 'syncing') return '同期中…';
    if (s.state === 'offline') return 'オフラインです。つながったら自動で同期します';
    if (s.state === 'error') return '同期できませんでした:' + s.message;
    if (s.state === 'cancelled') return '同期を保留しています。「今すぐ同期」で選び直せます';
    if (syncMeta.dirty) return 'まだ送っていない変更があります';
    if (s.state === 'ok') return '同期済み(' + L.pad(s.at.getHours()) + ':' + L.pad(s.at.getMinutes()) + ')';
    return syncMeta.lastSyncedAt ? '同期済み' : 'まだ同期していません';
  }

  async function resolveConflict({ first, remote }) {
    const r = normalize(remote.data);
    const msg = first
      ? `この端末とサーバーの両方に家計簿のデータがあります。どちらを使いますか?\nサーバー:記録 ${r.transactions.length}件\nこの端末:記録 ${state.transactions.length}件\n選ばなかった方は上書きされます。`
      : `この端末とサーバーの両方で、別々に変更がありました。どちらを残しますか?\nサーバー:記録 ${r.transactions.length}件\nこの端末:記録 ${state.transactions.length}件`;
    const useRemote = await ask(msg, { okLabel: 'サーバーのデータ', cancelLabel: 'この端末のデータ', mustChoose: true });
    return useRemote ? 'remote' : 'local';
  }

  async function syncNow(manual) {
    if (!client || !client.session) return;
    if (!navigator.onLine) return setSyncStatus('offline');
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    setSyncStatus('syncing');
    const seq = changeSeq;
    try {
      const r = await window.KakeiboSync.syncOnce({
        client,
        local: { state, isEmpty: !state.transactions.length },
        lastSyncedAt: syncMeta.lastSyncedAt,
        dirty: syncMeta.dirty,
        resolveConflict
      });
      if (r.action === 'pulled' && changeSeq !== seq) {
        // 取り込み中にこの端末で変更されたので、取り込まずにもう一度確かめる
        syncAgain = true;
      } else {
        if (r.action === 'pulled') {
          state = normalize(r.state);
          writeLocal();
          syncMeta.dirty = false;
          render();
          toast('サーバーのデータを読み込みました');
        } else if (r.action === 'pushed') {
          syncMeta.dirty = changeSeq !== seq;
        }
        if (r.action !== 'cancelled') syncMeta.lastSyncedAt = r.lastSyncedAt;
        writeSyncMeta();
      }
      setSyncStatus(r.action === 'cancelled' ? 'cancelled' : 'ok');
      if (manual && r.action !== 'pulled' && r.action !== 'cancelled') toast('同期しました');
    } catch (e) {
      if (e.offline) setSyncStatus('offline');
      else {
        setSyncStatus('error', e.message);
        if (manual || e.loggedOut) toast(e.message);
        if (e.loggedOut && currentView === 'menu') renderMenu();
      }
    } finally {
      syncing = false;
      if (syncAgain) {
        syncAgain = false;
        scheduleSync(300);
      }
    }
  }

  function syncCard() {
    if (!client) return '';
    const s = client.session;
    if (!s) {
      return `<div class="card" id="sync-card">
        <h3>サーバーに保存(同期)</h3>
        <p class="small muted" style="margin-top:0">ログインすると、データがサーバーにも保存されます。iPhone を替えたりアプリを消したりしても、ログインし直せば元に戻ります。</p>
        <form class="stack" id="login-form">
          <label>メールアドレス<input type="email" id="login-email" autocomplete="username" required></label>
          <label>パスワード<input type="password" id="login-password" autocomplete="current-password" required></label>
          <button type="submit" class="btn primary" id="login-btn">ログイン</button>
        </form>
      </div>`;
    }
    return `<div class="card" id="sync-card">
      <h3>サーバーに保存(同期)</h3>
      <p style="margin:0">${esc(s.email || '')} でログイン中</p>
      <p class="small muted" id="sync-status" style="margin:4px 0 10px">${esc(syncStatusText())}</p>
      <div class="btn-row">
        <button type="button" class="btn" id="sync-now">今すぐ同期</button>
        <button type="button" class="btn danger" id="logout-btn">ログアウト</button>
      </div>
    </div>`;
  }

  menuEl.addEventListener('submit', async (e) => {
    if (e.target.id !== 'login-form') return;
    e.preventDefault();
    const btn = $('#login-btn');
    btn.disabled = true;
    btn.textContent = 'ログイン中…';
    try {
      await client.login($('#login-email').value.trim(), $('#login-password').value);
      syncMeta = { lastSyncedAt: null, dirty: false };
      writeSyncMeta();
      toast('ログインしました');
      renderMenu();
      await syncNow(true);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = 'ログイン';
    }
  });

  menuEl.addEventListener('click', async (e) => {
    if (e.target.closest('#sync-now')) return syncNow(true);
    if (!e.target.closest('#logout-btn')) return;
    if (!(await ask('ログアウトしますか?\nこの端末のデータも、サーバーのデータもそのまま残ります。', { okLabel: 'ログアウト' }))) return;
    await client.logout();
    syncMeta = { lastSyncedAt: null, dirty: false };
    writeSyncMeta();
    setSyncStatus('idle');
    toast('ログアウトしました');
    renderMenu();
  });

  // ---------- 起動 ----------

  // 日付が変わったとき(開きっぱなしでも)表示を更新
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    render();
    syncNow().finally(() => {
      if (applyRecurring()) render();
    });
  });
  window.addEventListener('online', () => syncNow());

  resetForm();
  show('home');
  // 毎月の支出は、サーバーのデータを取り込んでから記録する(別の端末で作った分と重ならないように)
  syncNow().finally(() => {
    if (applyRecurring()) render();
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
