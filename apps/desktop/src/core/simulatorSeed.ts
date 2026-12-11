
/** A numeric, anonymous one-way payload; all amounts are integer EUR cents. */
export const simulatorSeedVersion = 2401;
export const simulatorFundKeys = ["livretA", "ldds", "lep", "fondsEuros", "pea", "cto", "av", "pee", "per"] as const;
export type SimulatorFundKey = typeof simulatorFundKeys[number];
type Account = { id: string; account_type: string; currency: string; cash_balance: number; include_in_net_worth: boolean };
type Position = { position_id: string; account_id: string; value: number };
type Vehicle = { estimated_cents: number; include_in_net_worth: boolean };
type Property = { estimated_cents: number; mortgage_cents: number; include_in_net_worth: boolean };

const envelopeTypes = new Map<string, SimulatorFundKey>([
  ["livret_a", "livretA"], ["ldds", "ldds"], ["lep", "lep"], ["fonds_euros", "fondsEuros"],
  ["pea", "pea"], ["cto", "cto"], ["assurance_vie", "av"], ["pee", "pee"], ["per", "per"],
]);

function cashCents(value: number): number {
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents)) throw new Error("Un montant financier n’est pas exploitable.");
  return cents;
}
function checkedCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000_000) {
    throw new Error("Un montant hors limites n’a pas été transmis.");
  }
  return value;
}

export function buildSimulatorSeed(accounts: readonly Account[], positions: readonly Position[],
                                   vehicles: readonly Vehicle[], properties: readonly Property[]) {
  const totals = Object.fromEntries(simulatorFundKeys.map(k => [k, 0])) as Record<SimulatorFundKey, number>;
  let other = 0, personal = 0, property = 0, debt = 0, foreignBalances = 0;
  let excluded = 0;
  const included = new Map<string, SimulatorFundKey | null>();
  const seenAccounts = new Set<string>();
  const seenPositions = new Set<string>();
  const add = (bucket: SimulatorFundKey | null, cents: number) => {
    if (cents < 0) debt -= cents;
    else if (bucket === null) other += cents;
    else totals[bucket] += cents;
  };
  for (const account of accounts) {
    if (seenAccounts.has(account.id)) throw new Error("Les comptes Atlas comportent un doublon.");
    seenAccounts.add(account.id);
    if (!account.include_in_net_worth) { excluded += 1; continue; }
    const bucket = envelopeTypes.get(account.account_type) ?? null;
    included.set(account.id, bucket);
    if (account.currency.toUpperCase() === "EUR") add(bucket, cashCents(account.cash_balance));
    else if (account.cash_balance !== 0) foreignBalances += 1;
  }
  for (const pos of positions) {
    if (!included.has(pos.account_id)) {
      if (!seenAccounts.has(pos.account_id)) throw new Error("Le portefeuille a changé pendant la lecture. Réessaie.");
      continue;
    }
    if (seenPositions.has(pos.position_id)) throw new Error("Les positions Atlas comportent un doublon.");
    seenPositions.add(pos.position_id);
    // Atlas PositionPageRow.value is the app's EUR valuation, not its broker currency.
    add(included.get(pos.account_id)!, cashCents(pos.value));
  }
  for (const vehicle of vehicles) {
    if (vehicle.include_in_net_worth) personal += checkedCents(vehicle.estimated_cents);
    else excluded += 1;
  }
  for (const asset of properties) {
    if (asset.include_in_net_worth) {
      property += checkedCents(asset.estimated_cents);
      debt += checkedCents(asset.mortgage_cents);
    } else excluded += 1;
  }
  const payload = [simulatorSeedVersion, ...simulatorFundKeys.map(k => checkedCents(totals[k])),
                   ...[other, personal, property, debt].map(checkedCents)];
  return { payload, foreignBalances, excluded };
}
