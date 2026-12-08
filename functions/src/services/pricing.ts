/** USD cents charged for a new astrologer subscription. Also used by the web offer. */
const MONTHLY_CENTS = {
  daily: 3000,
  every_2_days: 1500,
  weekly: 750,
  every_5_days: 400,
  every_2_weeks: 133,
};

export type Cadence = keyof typeof MONTHLY_CENTS;

export function monthlyPriceCents(cadence: Cadence): number {
  return MONTHLY_CENTS[cadence];
}

export function priceCents(cadence: Cadence, period: "monthly" | "annual"): number {
  const monthly = monthlyPriceCents(cadence);
  if (period === "monthly") return monthly;
  return cadence === "daily" ? 17982 : monthly * 9;
}

export function stripeInterval(period: "monthly" | "annual"): "month" | "year" {
  return period === "annual" ? "year" : "month";
}
