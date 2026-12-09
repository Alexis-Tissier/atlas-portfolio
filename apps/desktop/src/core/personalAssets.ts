export type VehicleInput = {
  name: string;
  purchase_cents: number | null;
  estimated_cents: number;
};

export type Vehicle = VehicleInput & { id: number; valued_on: string; include_in_net_worth: boolean };

export function parseEuroCents(raw: string): number | null {
  const clean = raw.trim().replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= 100_000_000_000 ? cents : null;
}

export function vehicleTotal(vehicles: readonly Vehicle[]): number {
  return vehicles.reduce((sum, vehicle) => sum + (vehicle.include_in_net_worth ? vehicle.estimated_cents : 0), 0) / 100;
}
