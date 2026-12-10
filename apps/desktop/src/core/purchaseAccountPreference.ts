export const lastPurchaseAccountKey = "atlas.lastPurchaseAccountId";

type AccountOption = { id: string; account_type: string };
const investmentTypes = ["pea", "pea_pme", "cto", "assurance_vie", "pee", "per", "crypto_wallet"];

export function resolvePurchaseAccount(
  accounts: readonly AccountOption[],
  explicitSelection: string | null,
  lastPurchaseAccountId: string | null,
): string {
  if (explicitSelection !== null && (explicitSelection === "" || accounts.some((account) => account.id === explicitSelection))) {
    return explicitSelection;
  }
  if (lastPurchaseAccountId && accounts.some((account) => account.id === lastPurchaseAccountId)) {
    return lastPurchaseAccountId;
  }
  for (const type of investmentTypes) {
    const account = accounts.find((option) => option.account_type === type);
    if (account) return account.id;
  }
  return "";
}

export function readPurchaseAccountPreference(): string | null {
  try { return window.localStorage.getItem(lastPurchaseAccountKey); }
  catch { return null; }
}

export function savePurchaseAccountPreference(accountId: string): void {
  try { window.localStorage.setItem(lastPurchaseAccountKey, accountId); }
  catch { /* The preference must never block saving a transaction. */ }
}
