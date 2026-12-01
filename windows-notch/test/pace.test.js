const { test, expect } = require('bun:test');
const { pacePercent, RESET_CREDIT_SOON_MS, isResetCreditSoon, expiringResetCredits } = require('../src/pace');

test('pacePercent calcula o tempo restante proporcional na janela', () => {
  const now = 1_700_000_000_000;
  const h = 3600e3;
  // 2.5h restantes de uma janela de 5h = 50%
  expect(pacePercent({ minutes: 300, reset: now + 2.5 * h }, now)).toBeCloseTo(50, 5);
  // 1h restante de uma janela de 5h = 20%
  expect(pacePercent({ minutes: 300, reset: now + 1 * h }, now)).toBeCloseTo(20, 5);
  // 3.5 dias restantes de uma janela semanal (7 dias) = 50%
  expect(pacePercent({ minutes: 10080, reset: now + 3.5 * 24 * h }, now)).toBeCloseTo(50, 5);
});

test('pacePercent retorna null fora do intervalo (0, 100) ou sem dados', () => {
  const now = 1_700_000_000_000;
  const h = 3600e3;
  expect(pacePercent({ minutes: 300, reset: null }, now)).toBeNull();
  expect(pacePercent({ minutes: 0, reset: now + h }, now)).toBeNull();
  expect(pacePercent({ minutes: 300, reset: now }, now)).toBeNull();
  expect(pacePercent({ minutes: 300, reset: now - h }, now)).toBeNull();
  expect(pacePercent({ minutes: 300, reset: now + 5 * h }, now)).toBeNull();
  expect(pacePercent({ minutes: 300, reset: now + 6 * h }, now)).toBeNull();
});

test('isResetCreditSoon avisa quando o crédito de redefinição expira em até 3 dias', () => {
  const now = 1_700_000_000_000;
  const day = 24 * 3600e3;
  expect(RESET_CREDIT_SOON_MS).toBe(3 * day);
  expect(isResetCreditSoon({ expiresAt: now + 2 * day }, now)).toBe(true);
  expect(isResetCreditSoon({ expiresAt: now + 3 * day }, now)).toBe(true);
  expect(isResetCreditSoon({ expiresAt: now + 4 * day }, now)).toBe(false);
  expect(isResetCreditSoon({ expiresAt: now }, now)).toBe(false);
  expect(isResetCreditSoon({ expiresAt: now - day }, now)).toBe(false);
  expect(isResetCreditSoon({ expiresAt: null }, now)).toBe(false);
});

test('expiringResetCredits filtra créditos próximos de expirar apenas em contas válidas', () => {
  const now = 1_700_000_000_000;
  const day = 24 * 3600e3;
  const acc = {
    ok: true,
    resetCredits: [
      { id: 'c1', title: 'Full reset', expiresAt: now + 2 * day },
      { id: 'c2', title: 'Full reset', expiresAt: now + 10 * day },
    ],
  };
  expect(expiringResetCredits(acc, now)).toEqual([acc.resetCredits[0]]);
  expect(expiringResetCredits({ ok: false, resetCredits: acc.resetCredits }, now)).toEqual([]);
});
