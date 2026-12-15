// 実行: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');

test('祝日', () => {
  assert.equal(L.holidayName('2026-01-12'), '成人の日');
  assert.equal(L.holidayName('2026-03-20'), '春分の日');
  assert.equal(L.holidayName('2026-09-23'), '秋分の日');
  assert.equal(L.holidayName('2026-09-22'), '国民の休日');
  assert.equal(L.holidayName('2026-05-06'), '振替休日');
  assert.equal(L.holidayName('2026-11-24'), null);
  assert.equal(L.holidayName('2027-11-23'), '勤労感謝の日');
});

test('銀行営業日の調整', () => {
  assert.equal(L.adjustBusinessDay('2026-10-10', 'next'), '2026-10-13'); // 土→(月祝)→火
  assert.equal(L.adjustBusinessDay('2026-10-10', 'prev'), '2026-10-09');
  assert.equal(L.adjustBusinessDay('2026-12-31', 'next'), '2027-01-04');
  assert.equal(L.adjustBusinessDay('2026-10-10', 'none'), '2026-10-10');
});

const cardA = { id: 'a', name: 'カードA', closingDay: 15, paymentMonthOffset: 1, paymentDay: 10, holidayAdjust: 'next' };
const cardB = { id: 'b', name: 'カードB', closingDay: 31, paymentMonthOffset: 1, paymentDay: 27, holidayAdjust: 'next' };

test('締め日と引落日', () => {
  assert.equal(L.closingDateFor(cardA, '2026-10-15'), '2026-10-15');
  assert.equal(L.closingDateFor(cardA, '2026-10-16'), '2026-11-15');
  assert.equal(L.withdrawalDateFor(cardA, '2026-10-15'), '2026-11-10');
  assert.equal(L.withdrawalDateFor(cardA, '2026-10-16'), '2026-12-10');
  assert.equal(L.withdrawalDateFor(cardA, '2026-12-20'), '2027-02-10');
  // 末日締め・翌月27日払い(2026-11-27 は金曜)
  assert.equal(L.closingDateFor(cardB, '2026-02-28'), '2026-02-28');
  assert.equal(L.withdrawalDateFor(cardB, '2026-10-31'), '2026-11-27');
  // 2026-12-27 は日曜 → 28日(月)
  assert.equal(L.withdrawalDateFor(cardB, '2026-11-05'), '2026-12-28');
  // 翌々月払い
  assert.equal(L.withdrawalDateFor({ ...cardA, paymentMonthOffset: 2 }, '2026-11-20'), '2027-02-10');
});

// 5日締め・当月26日払い
const cardB2 = { id: 'b2', name: 'カードB', closingDay: 5, paymentMonthOffset: 0, paymentDay: 26, holidayAdjust: 'next' };

test('当月払いのカード', () => {
  assert.equal(L.closingDateFor(cardB2, '2026-10-05'), '2026-10-05');
  assert.equal(L.withdrawalDateFor(cardB2, '2026-10-05'), '2026-10-26'); // 月曜
  assert.equal(L.closingDateFor(cardB2, '2026-10-06'), '2026-11-05');
  assert.equal(L.withdrawalDateFor(cardB2, '2026-10-23'), '2026-11-26'); // 木曜
  assert.equal(L.withdrawalDateFor(cardB2, '2026-12-20'), '2027-01-26');
  // 2026-12-26 は土曜 → 28日(月)
  assert.equal(L.withdrawalDateFor(cardB2, '2026-11-30'), '2026-12-28');
  // 年をまたぐ締め
  assert.equal(L.withdrawalDateFor(cardB2, '2027-01-03'), '2027-01-26');
});

const salary = { id: 's', name: '給料', amount: 250000, day: 25, holidayAdjust: 'prev' };

test('定期収入は休日なら前営業日', () => {
  // 2026-10-25 は日曜 → 23日(金)
  assert.equal(L.recurringIncomeDate(salary, 2026, 10), '2026-10-23');
  const r = L.recurringIncomesInMonth([salary], { 's:2026-10': 300000 }, '2026-10');
  assert.equal(r.length, 1);
  assert.equal(r[0].amount, 300000);
  assert.equal(L.nextIncomeDate([salary], '2026-10-24').date, '2026-11-25');
});

function state(extra) {
  return {
    settings: { savingsGoal: 50000, basis: 'accrual' },
    cards: [cardA, cardB],
    incomes: [salary],
    incomeOverrides: {},
    transactions: [],
    ...extra
  };
}

test('今月の可処分(先月からの繰越を含む)', () => {
  const s = state({
    transactions: [
      { id: 1, type: 'expense', date: '2026-10-01', amount: 30000, method: 'cash' },
      { id: 2, type: 'expense', date: '2026-10-20', amount: 20000, method: 'a' },
      { id: 3, type: 'expense', date: '2026-09-10', amount: 10000, method: 'a' }, // 10/13 引落
      { id: 4, type: 'income', date: '2026-10-05', amount: 5000, method: 'cash' }
    ]
  });
  const acc = L.monthSummary(s, '2026-10', '2026-10-23');
  // 9月:給料 250,000 − カード 10,000 = 240,000 を繰り越す
  assert.equal(acc.carry, 240000);
  assert.equal(acc.income, 255000);
  assert.equal(acc.budget, 240000 + 255000 - 50000);
  assert.equal(acc.spent, 50000);
  assert.equal(acc.remaining, 445000 - 50000);
  assert.equal(acc.cardWithdrawn, 10000);

  // 引落月で計上:9月はカードの引落がないので 250,000 を繰り越し、10月に引落 10,000 を数える
  s.settings.basis = 'cash';
  const cash = L.monthSummary(s, '2026-10', '2026-10-23');
  assert.equal(cash.carry, 250000);
  assert.equal(cash.spent, 40000);
});

test('支払手段の提案は引落が遅いカードを優先', () => {
  // 10/16: カードA は締め翌日で 12/10 引落、カードB は 11/27 引落
  const r = L.suggestPayment(state(), '2026-10-16', 1000);
  assert.equal(r.best.method, 'a');
  assert.equal(r.best.withdrawalDate, '2026-12-10');
});

test('上限超過のカードは避け、可処分超過なら現金', () => {
  const s = state({ cards: [{ ...cardA, monthlyLimit: 5000 }, cardB] });
  assert.equal(L.suggestPayment(s, '2026-10-16', 6000).best.method, 'b');
  assert.equal(L.suggestPayment(s, '2026-10-16', 999999).best.method, 'cash');
});

test('ペース判定', () => {
  const s = state({ transactions: [{ id: 1, type: 'expense', date: '2026-10-05', amount: 10000, method: 'cash' }] });
  // 予算 = 給料 250,000 − 貯金目標 50,000
  const r = L.monthSummary(s, '2026-10', '2026-10-10');
  assert.equal(r.budget, 200000);
  assert.equal(r.expectedSpent, Math.round((200000 * 10) / 31));
  assert.equal(r.paceDiff, r.expectedSpent - 10000);
});

test('金額0の定期収入は数えない', () => {
  const r = L.recurringIncomesInMonth([{ ...salary, amount: 0 }], {}, '2026-10');
  assert.equal(r.length, 0);
  assert.equal(L.nextIncomeDate([{ ...salary, amount: 0 }], '2026-10-01'), null);
});

test('時給×時間(分単位、時給ごとに1円単位で四捨五入)', () => {
  assert.equal(L.hourlyAmount({ rate: 1830, minutes: 7 * 60 + 30 }), 13725);
  assert.equal(L.hourlyAmount({ rate: 1530, minutes: 7 }), 179); // 178.5 → 179
  assert.equal(L.hourlyAmount({ rate: 1280, minutes: 1 }), 21); // 21.33… → 21
  assert.equal(L.hourlyAmount({ rate: 1380, minutes: 20 }), 460);
  assert.equal(L.hourlyTotal([{ rate: 1530, minutes: 7 }, { rate: 1280, minutes: 1 }]), 179 + 21);
  // 以前の記録(小数の時間)もそのまま計算できる
  assert.equal(L.workMinutes({ rate: 1830, hours: 7.5 }), 450);
  assert.equal(L.hourlyTotal([{ rate: 1830, hours: 5 }, { rate: 1280, hours: 2.5 }]), 9150 + 3200);
  assert.equal(L.hourlyTotal([]), 0);
});

test('チャージは収入にも支出にも数えず、残高だけ増やす', () => {
  const s = state({
    transactions: [
      { id: 1, type: 'charge', date: '2026-10-10', amount: 1000, method: 'paypay' },
      { id: 2, type: 'expense', date: '2026-10-10', amount: 500, method: 'paypay' }
    ]
  });
  const sum = L.monthSummary(s, '2026-10', '2026-10-10');
  assert.equal(sum.spent, 500);
  assert.equal(sum.income, 250000);
  const day = L.dailyTotals(s, '2026-10')['2026-10-10'];
  assert.equal(day.income, 0);
  assert.equal(day.expense, 500);
  assert.equal(L.walletBalance(s, { id: 'paypay' }), 500);
  assert.equal(L.walletBalance(s, { id: 'paypay', balanceAdjust: 300 }), 800);
});

test('使い始めの残高と未払いカード代を記録して繰り越す、貯蓄は使えるお金に入れない', () => {
  const s = state({
    settings: { savingsGoal: 10000, basis: 'accrual', savingsAdjust: 300000 },
    incomes: [],
    transactions: [
      { id: 1, type: 'income', date: '2026-10-25', amount: 200000, category: 'inc-other', method: 'cash', memo: '開始時の残高' },
      { id: 2, type: 'expense', date: '2026-10-25', amount: 50000, method: 'cash', memo: '未払いのカード代' },
      { id: 3, type: 'income', date: '2026-10-26', amount: 10000, category: 'salary', method: 'cash' },
      { id: 4, type: 'expense', date: '2026-10-27', amount: 5000, method: 'a' },
      { id: 5, type: 'income', date: '2026-10-27', amount: 3000, category: 'savings', method: 'cash' } // B銀行への入金
    ]
  });
  const oct = L.monthSummary(s, '2026-10', '2026-10-27');
  assert.equal(oct.carry, 0);
  assert.equal(oct.income, 210000);
  assert.equal(oct.remaining, 210000 - 55000 - 10000);

  const nov = L.monthSummary(s, '2026-11', '2026-11-01');
  assert.equal(nov.carry, 155000);
  assert.equal(nov.remaining, 155000 - 10000); // 残しておく額は積み上がらない

  assert.equal(L.savingsBalance(s), 303000);
  assert.equal(L.dailyTotals(s, '2026-10')['2026-10-27'].income, 0);
});
test('メイン口座の見通し', () => {
  const s = state({
    settings: { savingsGoal: 10000, bank: { balance: 200000, asOf: '2026-10-27', updatedAt: '2026-10-27T09:00:00.000Z' } },
    transactions: [
      { id: 1, type: 'expense', date: '2026-10-01', amount: 30000, method: 'a' }, // 締め 10/15 → 11/10 引落
      { id: 2, type: 'expense', date: '2026-10-20', amount: 8000, method: 'a' }, // 締め 11/15 → 12/10 引落
      { id: 3, type: 'expense', date: '2026-09-01', amount: 5000, method: 'a' }, // 10/13 引落(残高に反映済み)
      { id: 4, type: 'expense', date: '2026-10-25', amount: 2000, method: 'cash' }, // 現金は関係なし
      { id: 5, type: 'charge', date: '2026-10-27', amount: 1000, method: 'paypay', createdAt: '2026-10-27T08:00:00.000Z' }, // 残高を入れる前
      { id: 6, type: 'charge', date: '2026-10-27', amount: 3000, method: 'paypay', createdAt: '2026-10-27T10:00:00.000Z' } // 残高を入れた後
    ]
  });
  // 今日 10/28 → 次の給料日 11/25。11/10 の引落だけ引き、12/10 はその給料で払う前提で引かない
  const b = L.bankOutlook(s, '2026-10-28');
  assert.equal(b.payday, '2026-11-25');
  assert.equal(b.pendingWithdrawals, 30000);
  assert.equal(b.chargesSince, 3000);
  assert.equal(b.available, 200000 - 30000 - 3000 - 10000);
  assert.deepEqual(b.withdrawals.map((w) => [w.date, w.amount, w.balanceAfter]), [['2026-11-10', 30000, 167000]]);
  assert.deepEqual(b.laterWithdrawals.map((w) => [w.date, w.amount]), [['2026-12-10', 8000]]);
  assert.equal(b.stale, false);
  // 残高を入れた日と同じ日の引落は、まだ落ちていないものとして引く
  s.settings.bank.asOf = '2026-11-10';
  assert.equal(L.bankOutlook(s, '2026-11-10').pendingWithdrawals, 30000);
  // 引き落とされた後の残高だと答えていれば、その日の分は引かない
  s.settings.bank.afterWithdrawals = true;
  assert.equal(L.bankOutlook(s, '2026-11-10').pendingWithdrawals, 0);
  delete s.settings.bank.afterWithdrawals;
  s.settings.bank.asOf = '2026-11-11';
  assert.equal(L.bankOutlook(s, '2026-11-11').pendingWithdrawals, 0);
  // 給料日を過ぎると次の月の分を引く。残高が給料日より前なら古いことを知らせる
  const late = L.bankOutlook(s, '2026-11-26');
  assert.equal(late.payday, '2026-12-25');
  assert.equal(late.pendingWithdrawals, 8000);
  assert.equal(late.stale, true);
  // 給料日が休日なら前営業日(2027-04-25 は日曜 → 4/23 金)
  assert.equal(L.paydaysAround(s, '2027-04-01').next, '2027-04-23');
  s.settings.payday = { day: 10, holidayAdjust: 'next' };
  assert.equal(L.bankOutlook(s, '2026-11-11').payday, '2026-12-10');
  // 残高が未入力なら null
  assert.equal(L.bankOutlook(state()), null);
});

test('ポイント還元(7%)', () => {
  const s = state({
    transactions: [
      { id: 1, type: 'expense', date: '2026-10-10', amount: 1200, method: 'b', pointRate: 7 }, // 84P
      { id: 2, type: 'expense', date: '2026-10-11', amount: 498, method: 'b', pointRate: 7 }, // 34.86 → 34P
      { id: 3, type: 'expense', date: '2026-10-12', amount: 1000, method: 'b' }, // 対象外
      { id: 4, type: 'expense', date: '2026-09-30', amount: 300, method: 'b', pointRate: 7 } // 21P(先月)
    ]
  });
  assert.equal(L.txPoints(s.transactions[0]), 84);
  assert.equal(L.txPoints(s.transactions[1]), 34);
  assert.equal(L.txPoints(s.transactions[2]), 0);
  assert.deepEqual(L.pointsSummary(s, '2026-10'), {
    month: 118, monthCount: 2, monthAmount: 1698, total: 139,
    byMethod: [{ method: 'b', points: 118, count: 2, amount: 1698 }]
  });
  // 単位があるときは、その金額ごとに付く(Suica は 50円ごとに 2% = 1P、JAL は 100円ごとに 1% = 1マイル)
  const pt = (amount, pointRate, pointUnit) => L.txPoints({ type: 'expense', amount, pointRate, pointUnit });
  assert.equal(pt(178, 2, 50), 3); // 50円 × 3
  assert.equal(pt(149, 2, 50), 2); // 1円単位なら 2.98 → 2P だが、単位でも 2P
  assert.equal(pt(49, 2, 50), 0); // 50円に満たない
  assert.equal(pt(250, 2, 50), 5);
  assert.equal(pt(1099, 1, 100), 10); // JAL 100円ごと 1マイル
  assert.equal(pt(1099, 2, 100), 20); // 特約店で 2% に変えた場合
  assert.equal(pt(99, 1, 100), 0);
  assert.equal(pt(1099, 1, 0), 10); // 単位なし(1円単位)は今までどおり
  assert.equal(pt(1000, 0.5, 200), 5);
  // Suica の交通費も同じように数え、支払方法ごとに分ける
  s.transactions.push({ id: 5, type: 'expense', date: '2026-10-12', amount: 178, method: 'suica', pointRate: 2, pointUnit: 50 }); // 50円 × 3 → 3P
  const ps = L.pointsSummary(s, '2026-10');
  assert.equal(ps.month, 121);
  assert.deepEqual(ps.byMethod.map((x) => [x.method, x.points]), [['b', 118], ['suica', 3]]);
  s.transactions.pop();
  // ポイントはあと使えるお金に影響しない
  const withPoints = L.monthSummary(s, '2026-10', '2026-10-12').remaining;
  s.transactions.forEach((t) => delete t.pointRate);
  assert.equal(L.monthSummary(s, '2026-10', '2026-10-12').remaining, withPoints);
});

test('カードからチャージする電子マネー(Suica)は、チャージ時に支出として数える', () => {
  const s = state({
    settings: { savingsGoal: 0, bank: { balance: 100000, asOf: '2026-10-01', updatedAt: '2026-10-01T00:00:00.000Z' } },
    incomes: [],
    wallets: [{ id: 'suica', name: 'Suica', chargeFrom: 'b' }, { id: 'paypay', name: 'PayPay' }],
    transactions: [
      { id: 1, type: 'income', date: '2026-10-01', amount: 50000, method: 'cash', category: 'inc-other' },
      // Suica にカードB(末日締め翌月27日払い)から 3,000円チャージ → その時点でカードBの支出
      { id: 2, type: 'expense', date: '2026-10-05', amount: 3000, method: 'b', category: 'other', chargeTo: 'suica', createdAt: '2026-10-05T00:00:00.000Z' },
      // Suica で 500円払う → 残高が減るだけ
      { id: 3, type: 'expense', date: '2026-10-06', amount: 500, method: 'suica', category: 'other' },
      // PayPay は口座からチャージ(移動)、使ったときに支出
      { id: 4, type: 'charge', date: '2026-10-06', amount: 1000, method: 'paypay', createdAt: '2026-10-06T00:00:00.000Z' },
      { id: 5, type: 'expense', date: '2026-10-07', amount: 400, method: 'paypay', category: 'food' }
    ]
  });
  const sum = L.monthSummary(s, '2026-10', '2026-10-07');
  assert.equal(sum.spent, 3000 + 400);
  assert.equal(sum.cardUsed, 3000);
  assert.equal(L.walletBalance(s, s.wallets[0]), 2500);
  assert.equal(L.walletBalance(s, s.wallets[1]), 600);
  assert.equal(L.isPrepaidUse(s, s.transactions[2]), true);
  assert.equal(L.isPrepaidUse(s, s.transactions[4]), false);
  // カレンダーは使った日に使った額(Suica の 500円)。チャージは数えない
  assert.equal(L.dailyTotals(s, '2026-10')['2026-10-06'].expense, 500);
  assert.equal(L.dailyTotals(s, '2026-10')['2026-10-05'].expense, 0);
  // 口座の見通し:Suica のチャージはカードの引落(11/27)として、PayPay のチャージは口座からのチャージとして引く
  // (11/27 は次の給料日 10/23 より後なので、今は引かずに一覧だけに出す)
  const b = L.bankOutlook(s, '2026-10-07');
  assert.deepEqual(b.laterWithdrawals.map((w) => [w.date, w.amount]), [['2026-11-27', 3000]]);
  assert.equal(b.pendingWithdrawals, 0);
  assert.equal(b.chargesSince, 1000);
});

test('現金(ATM で引き出した時点で支出、財布の残高を管理)', () => {
  const s = state({
    settings: { savingsGoal: 0, bank: { balance: 100000, asOf: '2026-10-01', updatedAt: '2026-10-01T00:00:00.000Z' } },
    incomes: [],
    wallets: [{ id: 'cash', name: '現金', chargeFrom: 'bank' }],
    transactions: [
      { id: 1, type: 'income', date: '2026-10-01', amount: 50000, method: 'cash', category: 'inc-other', createdAt: '2026-10-01T00:00:00.000Z' },
      { id: 2, type: 'expense', date: '2026-10-02', amount: 700, method: 'cash', createdAt: '2026-10-02T00:00:00.000Z' } // 管理を始める前
    ]
  });
  // 財布の残高を入れる前は、これまでどおり現金で使ったときに支出
  assert.equal(L.isPrepaidUse(s, s.transactions[1]), false);
  assert.equal(L.monthSummary(s, '2026-10', '2026-10-02').spent, 700);

  // 10/3 に財布の残高 2,000円 を入れて管理を始める
  s.wallets[0].since = '2026-10-03T00:00:00.000Z';
  s.wallets[0].balanceAdjust = 2000;
  s.transactions.push(
    // ATM で 10,000円 引き出し → その時点で支出、口座からも出る
    { id: 3, type: 'expense', date: '2026-10-04', amount: 10000, method: 'bank', chargeTo: 'cash', createdAt: '2026-10-04T00:00:00.000Z' },
    // 現金で 1,200円 → 財布の残高が減るだけ
    { id: 4, type: 'expense', date: '2026-10-05', amount: 1200, method: 'cash', createdAt: '2026-10-05T00:00:00.000Z' }
  );
  assert.equal(L.walletBalance(s, s.wallets[0]), 2000 + 10000 - 1200);
  assert.equal(L.isPrepaidUse(s, s.transactions[1]), false); // 始める前の記録はそのまま
  assert.equal(L.isPrepaidUse(s, s.transactions[3]), true);
  const sum = L.monthSummary(s, '2026-10', '2026-10-05');
  assert.equal(sum.spent, 700 + 10000);
  assert.equal(L.bankOutlook(s, '2026-10-05').chargesSince, 10000);
});

// 三井住友NL(Vポイント):基本 0.5% は全利用、7%対象店だけ 6.5% 加算、200円単位
const nlState = (transactions, extra) => ({
  settings: {},
  cards: [
    { ...cardA, name: 'JAL', brand: 'jal', pointRate: 1, pointUnit: 100 },
    { ...cardB, name: 'NL', pointScheme: 'smbc' }
  ],
  transactions,
  ...extra
});
const nl = (date, amount, opts) => ({ type: 'expense', date, amount, method: 'b', ...opts });

test('NL のポイント:月合計(基本 0.5% は全利用、6.5% は7%対象店の合計)', () => {
  const s = nlState([
    nl('2026-10-01', 150, { nl7: true }),
    nl('2026-10-02', 150, { nl7: true }),
    nl('2026-10-03', 1000),
    nl('2026-11-01', 999) // 別の月
  ]);
  const r = L.smbcMonthPoints(s, '2026-10');
  assert.equal(r.base, 6); // floor(1300 / 200) × 1
  assert.equal(r.bonus7, 13); // floor(300 / 200) × 13
  assert.equal(r.points, 19);
  assert.equal(r.taggedAmount, 300);
  // 7%対象店だけなら floor(合計 / 200) × 14
  assert.equal(L.smbcMonthPoints(nlState([nl('2026-10-01', 1000, { nl7: true })]), '2026-10').points, 70);
  assert.equal(L.smbcMonthPoints(nlState([nl('2026-10-01', 399, { nl7: true })]), '2026-10').points, 14);
});

test('NL のポイント:1回ごとに切り替えると、200円未満の端数は記録ごとに切り捨て', () => {
  const s = nlState([nl('2026-10-01', 150, { nl7: true }), nl('2026-10-02', 150, { nl7: true }), nl('2026-10-03', 1000)], { settings: { nlPointMode: 'perTx' } });
  const r = L.smbcMonthPoints(s, '2026-10');
  assert.equal(r.base, 5);
  assert.equal(r.bonus7, 0);
  assert.equal(L.smbcMonthPoints(s, '2026-10', 'monthly').points, 19);
  assert.equal(L.smbcTxPoints(s, nl('2026-10-01', 699, { nl7: true })), 42); // 200円 × 3 × 14
});

test('Vクーポン:マック モバイルオーダー +5%(7%と併用で12%)、デリバリー +10%(7%対象外)、期間外は無し', () => {
  const s = nlState([
    nl('2026-11-05', 1000, { nl7: true, coupon: 'mcd-mo' }),
    nl('2026-11-06', 1000, { nl7: true, coupon: 'mcd-delivery' }), // 7%対象にしていても対象外
    nl('2026-12-01', 1000, { nl7: true, coupon: 'mcd-mo' }) // 11/30 で終了
  ]);
  assert.equal(L.smbcTxPoints(s, s.transactions[0]), 120); // 5 + 65 + 50 = 12%
  assert.equal(L.smbcTxPoints(s, s.transactions[1]), 105); // 5 + 100 = 10.5%
  assert.equal(L.smbcTxInfo(s, s.transactions[1]).tagged, false);
  const nov = L.smbcMonthPoints(s, '2026-11');
  assert.deepEqual([nov.base, nov.bonus7, nov.coupon], [10, 65, 150]);
  assert.equal(L.smbcMonthPoints(s, '2026-12').points, 70);
  assert.deepEqual(L.activeCampaigns(s, '2026-10-01').map((c) => c.id), ['mcd-mo', 'mcd-delivery']);
  assert.deepEqual(L.activeCampaigns(s, '2026-12-01'), []);
});

test('Vクーポン:合計 20% を超える分は付かない', () => {
  const campaigns = [{ id: 'big', name: '大きいクーポン', rate: 25, with7: true, from: '2026-10-01', to: '2026-10-31', monthly: true }];
  const s = nlState([nl('2026-10-10', 1000, { nl7: true, coupon: 'big' })], { campaigns });
  assert.equal(L.smbcTxPoints(s, s.transactions[0]), 200); // 20%(200円で 40P)まで
  const plain = nlState([nl('2026-10-10', 1000, { coupon: 'big' })], { campaigns });
  assert.equal(L.smbcTxPoints(plain, plain.transactions[0]), 200);
});

test('Vクーポン:月ごとの再獲得の案内は、「獲得した」にするまで出す', () => {
  const s = nlState([]);
  assert.deepEqual(L.couponReminders(s, '2026-11-01').map((c) => c.id), ['mcd-mo', 'mcd-delivery']);
  s.settings.couponAck = { '2026-10': ['mcd-mo', 'mcd-delivery'] };
  assert.equal(L.couponReminders(s, '2026-10-15').length, 0);
  assert.equal(L.couponReminders(s, '2026-11-01').length, 2); // 次の月はまた出す
  assert.equal(L.couponReminders(s, '2026-12-01').length, 0); // 期間が終われば出さない
});

test('照合:NL の 7%加算分を月ごとに、3ヵ月後の月末までは付与待ち', () => {
  const s = nlState([nl('2026-08-20', 2000, { nl7: true }), nl('2026-10-03', 1000, { nl7: true }), nl('2026-10-04', 5000), nl('2026-09-01', 3000)]);
  const list = L.smbcBonusByMonth(s, '2026-11-30');
  assert.deepEqual(
    list.map((r) => [r.month, r.taggedAmount, r.bonus7, r.due, r.pending]),
    [
      ['2026-10', 1000, 65, '2027-01-31', true],
      ['2026-08', 2000, 130, '2026-11-30', true]
    ]
  );
  assert.equal(L.smbcBonusByMonth(s, '2026-12-01')[1].pending, false);
});

test('ポイントの集計:NL は月ごとの計算、ほかは記録ごと', () => {
  const s = nlState([
    nl('2026-10-01', 1000, { nl7: true }),
    nl('2026-10-02', 1000),
    { type: 'expense', date: '2026-10-03', amount: 1099, method: 'a', pointRate: 1, pointUnit: 100 },
    nl('2026-09-01', 400, { nl7: true })
  ]);
  const p = L.pointsSummary(s, '2026-10');
  assert.equal(p.month, 10 + 65 + 10); // NL 基本 10 + 加算 65、JAL 10マイル
  assert.deepEqual(p.byMethod.map((x) => [x.method, x.points]), [['a', 10], ['b', 75]]);
  assert.equal(p.total, 85 + 28);
});

test('財布の現金からチャージする電子マネー(PASMO):チャージは現金での支払い、使ったときは残高が減るだけ', () => {
  const tracked = (since) => ({
    settings: {},
    cards: [cardA, cardB],
    wallets: [{ id: 'cash', name: '現金', chargeFrom: 'bank', since, balanceAdjust: 0 }, { id: 'pasmo', name: 'PASMO', chargeFrom: 'cash', since: '2026-10-01T00:00:00.000Z' }],
    transactions: [
      { id: 1, type: 'expense', date: '2026-11-01', amount: 10000, method: 'bank', chargeTo: 'cash', createdAt: '2026-11-01T00:00:00.000Z' }, // ATM
      { id: 2, type: 'expense', date: '2026-11-02', amount: 3000, method: 'cash', chargeTo: 'pasmo', createdAt: '2026-11-02T00:00:00.000Z' }, // PASMO チャージ
      { id: 3, type: 'expense', date: '2026-11-03', amount: 178, method: 'pasmo', createdAt: '2026-11-03T00:00:00.000Z' } // 電車
    ]
  });
  // 財布を管理しているとき:ATM の 10,000円だけが支出。財布 7,000円、PASMO 2,822円
  const s = tracked('2026-10-01T00:00:00.000Z');
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-03').spent, 10000);
  assert.equal(L.walletBalance(s, s.wallets[0]), 7000);
  assert.equal(L.walletBalance(s, s.wallets[1]), 2822);
  assert.equal(L.isPrepaidUse(s, s.transactions[2]), true);
  // カレンダーは使った日に使った額。ATM・チャージは数えない
  assert.equal(L.dailyTotals(s, '2026-11')['2026-11-03'].expense, 178);
  assert.equal(L.dailyTotals(s, '2026-11')['2026-11-01'].expense, 0);
  assert.equal(L.dailyTotals(s, '2026-11')['2026-11-02'].expense, 0);
  // 財布を管理していないとき:チャージが現金の支払いとして支出、PASMO で使った分は数えない
  const u = tracked(undefined);
  u.transactions.shift();
  assert.equal(L.monthSummary(u, '2026-11', '2026-11-03').spent, 3000);
  assert.equal(L.walletBalance(u, u.wallets[1]), 2822);
});

test('分割払い(Paidy の3回あと払いなど):毎月の支払い分を引落日の月に数える', () => {
  const paidy = { id: 'p', name: 'Paidy', closingDay: 31, paymentMonthOffset: 1, paymentDay: 12, holidayAdjust: 'next' };
  const s = {
    settings: { savingsGoal: 0 },
    cards: [cardA, paidy],
    incomes: [],
    transactions: [
      { id: 1, type: 'income', date: '2026-11-01', amount: 100000, category: 'salary', method: 'cash' },
      { id: 2, type: 'expense', date: '2026-11-05', amount: 30001, category: 'daily', method: 'p', installments: 3 },
      { id: 3, type: 'expense', date: '2026-11-06', amount: 2000, category: 'food', method: 'p' } // 1回払い
    ]
  };
  // 12/12 は土曜 → 12/14、1/12、2/12。端数は1回目
  assert.deepEqual(L.cardPayments(s, s.transactions[1]).map((p) => [p.date, p.amount, p.no, p.of]), [
    ['2026-12-14', 10001, 1, 3],
    ['2027-01-12', 10000, 2, 3],
    ['2027-02-12', 10000, 3, 3]
  ]);
  assert.equal(L.isInstallment(s, s.transactions[1]), true);
  assert.equal(L.isInstallment(s, s.transactions[2]), false);
  // 買った11月は1回払いの分だけ、12月以降に毎月の支払い分
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-30').spent, 2000);
  assert.equal(L.monthSummary(s, '2026-12', '2026-12-31').spent, 10001);
  assert.equal(L.monthSummary(s, '2027-01', '2027-01-31').spent, 10000);
  assert.equal(L.monthSummary(s, '2027-03', '2027-03-31').carry, 100000 - 2000 - 30001);
  assert.deepEqual(L.spendingItems(s, '2027-02').map((t) => [t.id, t.amount, t.installment.no]), [[2, 10000, 3]]);
  // 引落は月ごとに分ける
  assert.deepEqual(L.cardWithdrawalsInMonth(s, '2026-12').map((w) => [w.date, w.amount]), [['2026-12-14', 12001]]);
  assert.deepEqual(L.cardWithdrawalsInMonth(s, '2027-01').map((w) => [w.date, w.amount]), [['2027-01-12', 10000]]);
  // 口座の見通しも、毎月の支払い分ずつ
  s.settings.bank = { balance: 50000, asOf: '2026-11-10', updatedAt: '2026-11-10T00:00:00.000Z' };
  s.settings.payday = { day: 25, holidayAdjust: 'prev' };
  const b = L.bankOutlook(s, '2026-12-01');
  assert.deepEqual(b.withdrawals.map((w) => [w.date, w.amount]), [['2026-12-14', 12001]]);
  assert.deepEqual(b.laterWithdrawals.map((w) => [w.date, w.amount]), [['2027-01-12', 10000], ['2027-02-12', 10000]]);
});

test('請求額の確定:引落額をメールなどの額にし、記録との差額を引落の月の支出に足す', () => {
  const s = {
    settings: { savingsGoal: 0 },
    cards: [cardA, cardB],
    incomes: [],
    transactions: [
      { id: 1, type: 'income', date: '2026-10-01', amount: 100000, category: 'salary', method: 'cash' },
      { id: 2, type: 'expense', date: '2026-10-10', amount: 20000, category: 'food', method: 'b' }, // カードB:末日締め → 11/27 引落
      { id: 3, type: 'expense', date: '2026-10-20', amount: 5000, category: 'food', method: 'b' }
    ]
  };
  assert.deepEqual(L.cardWithdrawalsInMonth(s, '2026-11').map((w) => [w.key, w.amount, !!w.confirmed]), [['b|2026-11-27', 25000, false]]);
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-30').spent, 0);
  // 請求額は 25,480円(記録漏れなどで +480円)
  s.withdrawalOverrides = { 'b|2026-11-27': 25480 };
  const w = L.cardWithdrawalsInMonth(s, '2026-11')[0];
  assert.deepEqual([w.amount, w.computed, w.confirmed], [25480, 25000, true]);
  // 使った月で数える:10月はそのまま、差額 480円 を11月の支出に
  assert.equal(L.monthSummary(s, '2026-10', '2026-10-31').spent, 25000);
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-30').spent, 480);
  assert.deepEqual(L.spendingItems(s, '2026-11').map((t) => [t.method, t.amount, t.adjustment]), [['b', 480, true]]);
  assert.equal(L.monthSummary(s, '2026-12', '2026-12-31').carry, 100000 - 25480);
  // 少なかったときは減らす
  s.withdrawalOverrides = { 'b|2026-11-27': 24800 };
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-30').spent, -200);
  // 引落月で数える:確定した額をそのまま
  s.settings.basis = 'cash';
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-30').spent, 24800);
  delete s.settings.basis;
  // 口座の見通しも確定した額
  s.settings.bank = { balance: 50000, asOf: '2026-11-12', updatedAt: '2026-11-12T00:00:00.000Z' };
  s.settings.payday = { day: 25, holidayAdjust: 'prev' };
  assert.deepEqual(L.bankOutlook(s, '2026-11-12').laterWithdrawals.map((x) => [x.date, x.amount]), [['2026-11-27', 24800]]);
});

test('毎月の支出(サブスク):その日が来た月の分を記録する', () => {
  const s = {
    settings: {},
    cards: [cardA, cardB],
    transactions: [],
    recurringExpenses: [
      { id: 'r1', name: 'スマホ', amount: 2970, day: 15, method: 'b', category: 'fixed', start: '2026-10' },
      { id: 'r2', name: '動画', amount: 990, day: 31, method: 'a', category: 'other', start: '2026-11' },
      { id: 'r3', name: '止めた', amount: 0, day: 1, method: 'a', category: 'other', start: '2026-10' }
    ]
  };
  const due = L.recurringExpensesDue(s, '2026-11-20');
  assert.deepEqual(due.map((t) => [t.id, t.date, t.amount, t.method, t.memo]), [
    ['rec:r1:2026-10', '2026-10-15', 2970, 'b', 'スマホ'],
    ['rec:r1:2026-11', '2026-11-15', 2970, 'b', 'スマホ']
  ]);
  // 作った記録はもう作らない。消した月(skipped)も作らない
  s.transactions = due.slice(0, 1);
  s.recurringExpenses[0].skipped = ['2026-11'];
  assert.deepEqual(L.recurringExpensesDue(s, '2026-11-20'), []);
  // 末日:11/30 になったら作る。12月の分は 12/15 から
  assert.deepEqual(L.recurringExpensesDue(s, '2026-12-15').map((t) => t.id), ['rec:r1:2026-12', 'rec:r2:2026-11']);
  // 作った記録はカードの引落にも入る(10/15 の NL 利用 → 11/27 引落)
  assert.equal(L.cardWithdrawalsInMonth(s, '2026-11')[0].amount, 2970);
});

test('口座が足りなくなる引落と、今日カードで使ったときの引落日', () => {
  const s = {
    settings: { savingsGoal: 10000, payday: { day: 25, holidayAdjust: 'prev' }, bank: { balance: 97235, asOf: '2026-11-25', updatedAt: '2026-11-25T08:00:00.000Z' } },
    cards: [
      { id: 'a', name: 'JAL', closingDay: 15, paymentMonthOffset: 1, paymentDay: 10, holidayAdjust: 'next' },
      { id: 'b', name: 'NL', closingDay: 31, paymentMonthOffset: 1, paymentDay: 26, holidayAdjust: 'next' }
    ],
    transactions: [
      { id: 1, type: 'expense', date: '2026-10-10', amount: 59714, method: 'b' }, // 11/26
      { id: 2, type: 'expense', date: '2026-11-01', amount: 77061, method: 'a' } // 12/10
    ]
  };
  const b = L.bankOutlook(s, '2026-11-25');
  assert.equal(b.payday, '2026-12-25');
  assert.equal(b.available, 97235 - 59714 - 77061 - 10000);
  assert.deepEqual(b.shortfall, { date: '2026-12-10', name: 'JAL', amount: 39540 });
  // 足りていれば null
  s.settings.bank.balance = 200000;
  assert.equal(L.bankOutlook(s, '2026-11-25').shortfall, null);
  // 今日(11/25)使うと:JAL は 1/12(1/10 は日曜・1/11 は成人の日)、NL は 12/28(12/26 は土曜)。どちらも 12/25 の給料の後
  const t = L.cardTimingToday(s, '2026-11-25');
  assert.equal(t.payday, '2026-12-25');
  assert.deepEqual(t.cards.map((c) => [c.name, c.date, c.beforePayday]), [['JAL', '2027-01-12', false], ['NL', '2026-12-28', false]]);
  // Paidy(末日締め・翌月12日)は 11/26 に使うと 12/14 引落で、12/25 の給料日より前
  s.cards.push({ id: 'p', name: 'Paidy', closingDay: 31, paymentMonthOffset: 1, paymentDay: 12, holidayAdjust: 'next' });
  const p = L.cardTimingToday(s, '2026-11-26').cards[2];
  assert.deepEqual([p.date, p.beforePayday], ['2026-12-14', true]);
});

test('現金で受け取った収入は財布の残高に足す(口座の見通しには入れない)', () => {
  const s = {
    settings: { savingsGoal: 0, bank: { balance: 50000, asOf: '2026-11-20', updatedAt: '2026-11-20T00:00:00.000Z' } },
    cards: [],
    wallets: [{ id: 'cash', name: '現金', chargeFrom: 'bank', since: '2026-11-01T00:00:00.000Z', balanceAdjust: 2000 }],
    transactions: [
      { id: 1, type: 'income', date: '2026-11-28', amount: 10000, category: 'extra', method: 'cash', receivedIn: 'cash', createdAt: '2026-11-28T00:00:00.000Z' },
      { id: 2, type: 'income', date: '2026-11-25', amount: 80000, category: 'salary', method: 'cash', createdAt: '2026-11-25T00:00:00.000Z' }, // 口座に入金
      { id: 3, type: 'expense', date: '2026-11-28', amount: 3700, category: 'other', method: 'cash', createdAt: '2026-11-28T01:00:00.000Z' }
    ]
  };
  assert.equal(L.walletBalance(s, s.wallets[0]), 2000 + 10000 - 3700);
  // 収入としては両方数える。財布に入れた 10,000円 は(ATM で引き出したときと同じく)入れた時点で支出、
  // 財布からの支払い 3,700円 は数えない
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-28').income, 90000);
  assert.equal(L.monthSummary(s, '2026-11', '2026-11-28').spent, 10000);
  // 財布を管理していないときは、ただの収入(現金の支払いは使ったときに支出)
  const u = { ...s, wallets: [{ id: 'cash', name: '現金', chargeFrom: 'bank' }] };
  assert.equal(L.monthSummary(u, '2026-11', '2026-11-28').spent, 3700);
  // 口座から出たお金には入らない
  assert.equal(L.bankOutlook(s, '2026-11-28').chargesSince, 0);
});

test('メイン口座から貯蓄へ移したお金は、貯蓄に足して使えるお金から引く', () => {
  const s = {
    settings: { savingsGoal: 0, bank: { balance: 150000, asOf: '2026-11-01', updatedAt: '2026-11-01T00:00:00.000Z' } },
    cards: [],
    transactions: [
      { id: 1, type: 'income', date: '2026-11-01', amount: 200000, category: 'salary', method: 'cash', createdAt: '2026-11-01T00:00:00.000Z' },
      { id: 2, type: 'income', date: '2026-11-02', amount: 100000, category: 'savings', method: 'cash', savedFrom: 'bank', createdAt: '2026-11-02T00:00:00.000Z' },
      { id: 3, type: 'income', date: '2026-11-03', amount: 2000, category: 'savings', method: 'cash', createdAt: '2026-11-03T00:00:00.000Z' } // 直接入金
    ]
  };
  const m = L.monthSummary(s, '2026-11', '2026-11-30');
  assert.equal(m.income, 200000);
  assert.equal(m.spent, 100000); // 移した 10万円だけ引く。直接入金の 2,000円 は関係なし
  assert.equal(L.savingsBalance(s), 102000);
  assert.deepEqual(L.spendingItems(s, '2026-11').map((t) => [t.category, t.amount]), [['savings-out', 100000]]);
  // 口座の見通し:残高を入れた後に移した分は口座から出たお金
  assert.equal(L.bankOutlook(s, '2026-11-05').chargesSince, 100000);
});
