// Porcentagem esperada de cota restante até o reset, num ritmo constante.
// Se a barra (cota restante) estiver à esquerda dessa marca, o ritmo atual esgota o limite antes do reset.
function pacePercent(w, now = Date.now()) {
  if (!w?.reset || !w.minutes || w.minutes <= 0) return null;
  const pct = ((w.reset - now) / (w.minutes * 60e3)) * 100;
  return pct > 0 && pct < 100 ? pct : null;
}

// Avisa quando um crédito de redefinição de limite ("Usar redefinição") expira em poucos dias (até 3 dias).
const RESET_CREDIT_SOON_MS = 3 * 24 * 60 * 60e3;

function isResetCreditSoon(credit, now = Date.now(), thresholdMs = RESET_CREDIT_SOON_MS) {
  if (!credit || !Number.isFinite(credit.expiresAt)) return false;
  const left = credit.expiresAt - now;
  return left > 0 && left <= thresholdMs;
}

function expiringResetCredits(account, now = Date.now(), thresholdMs = RESET_CREDIT_SOON_MS) {
  if (!account?.ok || !Array.isArray(account.resetCredits)) return [];
  return account.resetCredits.filter(c => isResetCreditSoon(c, now, thresholdMs));
}

if (typeof module !== 'undefined') module.exports = { pacePercent, RESET_CREDIT_SOON_MS, isResetCreditSoon, expiringResetCredits };
