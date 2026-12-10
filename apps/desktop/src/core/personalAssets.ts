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

export type PropertyInput = {
  name: string;
  estimated_cents: number;
  mortgage_cents: number;
};

export type PersonalProperty = PropertyInput & { id: number; valued_on: string; include_in_net_worth: boolean };

export function propertyEquityCents(property: Pick<PersonalProperty, "estimated_cents" | "mortgage_cents">): number {
  return property.estimated_cents - property.mortgage_cents;
}

export function personalAssetsTotal(vehicles: readonly Vehicle[], properties: readonly PersonalProperty[]): number {
  const vehicleCents = vehicles.reduce((sum, vehicle) => sum + (vehicle.include_in_net_worth ? vehicle.estimated_cents : 0), 0);
  const propertyCents = properties.reduce((sum, property) => sum + (property.include_in_net_worth ? propertyEquityCents(property) : 0), 0);
  return (vehicleCents + propertyCents) / 100;
}
