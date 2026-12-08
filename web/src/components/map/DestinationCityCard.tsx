import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Compass,
  Crosshair,
  HelpCircle,
  MapPin,
  Plane,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import {
  formatLocalDateTime,
  GOAL_RULES,
  INNER_BAND_THRESHOLD_DEG,
  OUTER_BAND_THRESHOLD_DEG,
  type AngularBand,
  type DestinationCityResult,
  type DestinationGoal,
  type DestinationMode,
  type IntervalStability,
  type TripEvaluationResult,
  type TripMissingData,
} from "@astroweb/chart-core";
import { toAppLanguage, type AppLanguage } from "@/lib/language";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface DestinationCityCardProps {
  city: DestinationCityResult;
  goal: DestinationGoal;
  mode: DestinationMode;
  year: number | null;
  nominalCalculationUtc: string | null;
  isBirthTimeUncertain: boolean;
  birthIntervalStartLocal: string | null;
  birthIntervalEndLocal: string | null;
  solarReturnWindowStartUtc: string | null;
  solarReturnWindowEndUtc: string | null;
  currentCityResult: DestinationCityResult | null;
  tripResult?: TripEvaluationResult | null;
  tripCheckPerformed?: boolean;
  onCenterOnMap?: (city: DestinationCityResult) => void;
  onSelectCurrentCity?: () => void;
  onClose?: () => void;
}

function isNearThresholdBoundary(deg: number): boolean {
  const abs = Math.abs(deg);
  return (
    (abs > INNER_BAND_THRESHOLD_DEG && abs < INNER_BAND_THRESHOLD_DEG + 0.005) ||
    (abs > OUTER_BAND_THRESHOLD_DEG && abs < OUTER_BAND_THRESHOLD_DEG + 0.005)
  );
}

function formatAngleDeg(
  deg: number,
  lang: AppLanguage,
  forceHighPrecision = false,
): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  const digits = forceHighPrecision || isNearThresholdBoundary(deg) ? 4 : 2;
  return `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(deg)}°`;
}

function formatCoordinates(
  lat: number,
  lng: number,
  lang: AppLanguage,
): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  const fmt = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const latDir =
    lat >= 0 ? (lang === "ru" ? "с.ш." : "N") : lang === "ru" ? "ю.ш." : "S";
  const lngDir =
    lng >= 0 ? (lang === "ru" ? "в.д." : "E") : lang === "ru" ? "з.д." : "W";
  return `${fmt.format(Math.abs(lat))}° ${latDir}, ${fmt.format(Math.abs(lng))}° ${lngDir}`;
}

function formatFare(
  amount: number,
  currency: string,
  lang: AppLanguage,
): string {
  const locale = lang === "ru" ? "ru-RU" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency.toUpperCase(),
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency.toUpperCase()}`;
  }
}

function localizedCityTitle(
  city: DestinationCityResult,
  lang: AppLanguage,
): { name: string; country: string } {
  return {
    name: lang === "ru" ? city.nameRu : city.nameEn,
    country: lang === "ru" ? city.countryRu : city.countryEn,
  };
}

function bandBadgeStyle(band: AngularBand): string {
  switch (band) {
    case "inner":
      return "border-[#e8c969]/50 bg-[#e8c969]/15 text-[#f5df96]";
    case "outer":
      return "border-[#8fb6ff]/45 bg-[#8fb6ff]/15 text-[#bfd7ff]";
    case "outside":
      return "border-rose-400/40 bg-rose-500/10 text-rose-200";
  }
}

function stabilityBadgeStyle(stability: IntervalStability): string {
  switch (stability) {
    case "all":
      return "border-emerald-400/40 bg-emerald-500/15 text-emerald-200";
    case "partial":
      return "border-amber-400/40 bg-amber-500/15 text-amber-200";
    case "none":
      return "border-border/60 bg-muted/40 text-muted-foreground";
  }
}

function isSameCity(
  a: DestinationCityResult,
  b: DestinationCityResult | null,
): boolean {
  if (!b) return false;
  if (a.cityId === b.cityId) return true;
  return Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
}

export function DestinationCityCard({
  city,
  goal,
  mode,
  year,
  nominalCalculationUtc,
  isBirthTimeUncertain,
  birthIntervalStartLocal,
  birthIntervalEndLocal,
  solarReturnWindowStartUtc,
  solarReturnWindowEndUtc,
  currentCityResult,
  tripResult = null,
  tripCheckPerformed = false,
  onCenterOnMap,
  onSelectCurrentCity,
  onClose,
}: DestinationCityCardProps) {
  const { t, i18n } = useTranslation();
  const lang = toAppLanguage(i18n.language);

  const rule = GOAL_RULES[goal];
  const { name, country } = localizedCityTitle(city, lang);
  const nearThreshold = isNearThresholdBoundary(city.nominalSeparationDeg);
  const sameAsCurrent = isSameCity(city, currentCityResult);
  const showTripSection =
    mode === "birthday" && (tripResult !== null || tripCheckPerformed);

  const modeDisplay =
    mode === "birthday"
      ? year !== null
        ? t("destinationMap.card.modeBirthdayYear", { year })
        : t("destinationMap.modes.birthday")
      : t("destinationMap.modes.relocation");

  const ruleDisplay = t(`destinationMap.rules.${goal}`);
  const bandLabel = t(`destinationMap.bands.${city.band}`);

  // Current city comparison delta (negative means selected city is closer to exact alignment)
  const separationDelta =
    currentCityResult && !sameAsCurrent
      ? city.nominalSeparationDeg - currentCityResult.nominalSeparationDeg
      : null;

  return (
    <article
      className="ds-card flex flex-col divide-y divide-border/40"
      aria-label={t("destinationMap.card.ariaLabel", { city: name })}
    >
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-serif text-xl leading-tight text-foreground">
              {name}
            </h3>
            {country && (
              <span className="text-sm text-muted-foreground">{country}</span>
            )}
            {city.iata && (
              <span className="inline-flex items-center rounded border border-border/60 bg-background/50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#8fb6ff]">
                {city.iata}
              </span>
            )}
            {(city.isCurrentCity || sameAsCurrent) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/45 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-200">
                <MapPin className="size-3" aria-hidden="true" />
                {t("destinationMap.card.currentCityBadge")}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{formatCoordinates(city.lat, city.lng, lang)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[11px]">{city.timezone}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onCenterOnMap && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCenterOnMap(city)}
              className="h-8 gap-1.5 border-border/60 text-xs text-muted-foreground hover:border-primary/60 hover:text-foreground"
            >
              <Crosshair className="size-3.5" aria-hidden="true" />
              <span>{t("destinationMap.card.centerOnMap")}</span>
            </Button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t("destinationMap.card.close")}
              className="inline-flex size-8 items-center justify-center rounded-md border border-border/50 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Section 1 — Astrological Match (clearly distinct from Trip status) */}
      <section className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#8fb6ff]">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>{t("destinationMap.card.astrologicalMatchHeading")}</span>
          </h4>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
              bandBadgeStyle(city.band),
            )}
          >
            {city.band === "inner" && (
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
            )}
            {city.band === "outer" && (
              <Compass className="size-3.5" aria-hidden="true" />
            )}
            {city.band === "outside" && (
              <XCircle className="size-3.5" aria-hidden="true" />
            )}
            <span>{bandLabel}</span>
          </span>
        </div>

        {/* Rule, Goal & Mode summary + measured separation */}
        <dl className="grid grid-cols-1 gap-2.5 rounded-xl border border-border/40 bg-background/35 p-3.5 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">
              {t("destinationMap.card.goalLabel")}
            </dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {t(`destinationMap.goals.${goal}.title`)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {t("destinationMap.card.modeLabel")}
            </dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {modeDisplay}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {t("destinationMap.card.ruleLabel")}
            </dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {ruleDisplay} ({rule.planet} – {rule.angle})
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {t("destinationMap.card.separationLabel")}
            </dt>
            <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground">
              {formatAngleDeg(city.nominalSeparationDeg, lang)}
            </dd>
          </div>
        </dl>

        {nearThreshold && (
          <p className="rounded-lg border border-border/40 bg-background/30 px-3 py-2 text-xs text-muted-foreground">
            {t("destinationMap.card.unroundedThresholdNote", {
              exact: formatAngleDeg(city.nominalSeparationDeg, lang, true),
            })}
          </p>
        )}

        {/* Out-of-zone explanation (REQ-003 AC4) */}
        {city.band === "outside" && (
          <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-100">
            <p className="font-medium text-rose-200">
              {t("destinationMap.card.outsideZoneTitle")}
            </p>
            <p className="mt-1 text-rose-100/90">
              {isBirthTimeUncertain && city.matchingZoneStability === "partial"
                ? t("destinationMap.card.outsideZoneNominalPartial", {
                    separation: formatAngleDeg(city.nominalSeparationDeg, lang),
                    min: formatAngleDeg(city.minSeparationDeg, lang),
                    max: formatAngleDeg(city.maxSeparationDeg, lang),
                  })
                : isBirthTimeUncertain
                  ? t("destinationMap.card.outsideZoneUncertainAll", {
                      separation: formatAngleDeg(city.nominalSeparationDeg, lang),
                      min: formatAngleDeg(city.minSeparationDeg, lang),
                      max: formatAngleDeg(city.maxSeparationDeg, lang),
                    })
                  : t("destinationMap.card.outsideZoneDetail", {
                      separation: formatAngleDeg(city.nominalSeparationDeg, lang),
                    })}
            </p>
          </div>
        )}

        {/* Astrological interpretation */}
        <p className="text-sm leading-relaxed text-muted-foreground">
          {city.band === "outside"
            ? t(`destinationMap.goals.${goal}.interpretationOutside`)
            : t(`destinationMap.goals.${goal}.interpretationMatch`)}
        </p>

        {/* Birth-time uncertainty stability readout (REQ-004 AC2) */}
        {isBirthTimeUncertain && (
          <div className="space-y-2.5 rounded-xl border border-border/50 bg-background/40 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <ShieldCheck className="size-3.5 text-[#8fb6ff]" aria-hidden="true" />
                <span>{t("destinationMap.card.stabilityHeading")}</span>
              </span>
              {birthIntervalStartLocal && birthIntervalEndLocal && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {birthIntervalStartLocal}–{birthIntervalEndLocal}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/30 pb-2">
              <span className="text-muted-foreground">
                {t("destinationMap.card.separationRangeLabel")}
              </span>
              <span className="font-mono font-medium tabular-nums text-foreground">
                {formatAngleDeg(city.minSeparationDeg, lang)} –{" "}
                {formatAngleDeg(city.maxSeparationDeg, lang)}{" "}
                <span className="text-muted-foreground">
                  ({t("destinationMap.card.nominalShort")}{" "}
                  {formatAngleDeg(city.nominalSeparationDeg, lang)})
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {t("destinationMap.card.innerBandStabilityLabel")}
                </span>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    stabilityBadgeStyle(city.innerBandStability),
                  )}
                >
                  {t(`destinationMap.stability.${city.innerBandStability}`)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {t("destinationMap.card.matchingZoneStabilityLabel")}
                </span>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    stabilityBadgeStyle(city.matchingZoneStability),
                  )}
                >
                  {t(`destinationMap.stability.${city.matchingZoneStability}`)}
                </span>
              </div>
            </div>

            <p className="leading-relaxed text-muted-foreground">
              {city.nominalBandStability === "all"
                ? t("destinationMap.card.bandStaysStableYes", { band: bandLabel })
                : t("destinationMap.card.bandStaysStableNo", { band: bandLabel })}
            </p>
          </div>
        )}
      </section>

      {/* Section 2 — Solar Return Local Time (Birthday mode, REQ-002 AC3-AC4 & REQ-005 AC2-AC3) */}
      {mode === "birthday" && nominalCalculationUtc && (
        <section className="space-y-3 p-5">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#8fb6ff]">
            <CalendarClock className="size-3.5" aria-hidden="true" />
            <span>{t("destinationMap.card.solarReturnHeading")}</span>
          </h4>

          <dl className="space-y-2 rounded-xl border border-border/40 bg-background/35 p-3.5 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">
                {t("destinationMap.card.nominalSolarReturnLabel")}
              </dt>
              <dd className="font-medium text-foreground">
                {formatLocalDateTime(nominalCalculationUtc, city.timezone, lang)}
              </dd>
            </div>

            {isBirthTimeUncertain &&
              solarReturnWindowStartUtc &&
              solarReturnWindowEndUtc && (
                <>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border/30 pt-2">
                    <dt className="text-muted-foreground">
                      {t("destinationMap.card.windowStartLabel")}
                    </dt>
                    <dd className="font-medium text-foreground">
                      {formatLocalDateTime(
                        solarReturnWindowStartUtc,
                        city.timezone,
                        lang,
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">
                      {t("destinationMap.card.windowEndLabel")}
                    </dt>
                    <dd className="font-medium text-foreground">
                      {formatLocalDateTime(
                        solarReturnWindowEndUtc,
                        city.timezone,
                        lang,
                      )}
                    </dd>
                  </div>
                </>
              )}

            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border/30 pt-2 text-[11px] text-muted-foreground">
              <dt>{t("destinationMap.card.destinationTimezoneLabel")}</dt>
              <dd className="font-mono">{city.timezone}</dd>
            </div>
          </dl>
        </section>
      )}

      {/* Section 3 — Birthday One-Way Trip Status (SEPARATE from Astrological Match, REQ-005 AC11-AC12) */}
      {showTripSection && (
        <section className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#8fb6ff]">
              <Plane className="size-3.5" aria-hidden="true" />
              <span>{t("destinationMap.card.tripStatusHeading")}</span>
            </h4>

            {tripResult && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
                  tripResult.status === "confirmed" &&
                    "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
                  tripResult.status === "conditional" &&
                    "border-amber-400/45 bg-amber-500/15 text-amber-200",
                  tripResult.status === "unverified" &&
                    "border-amber-300/35 bg-amber-500/10 text-amber-100",
                  tripResult.status === "ineligible" &&
                    "border-rose-400/35 bg-rose-500/10 text-rose-200",
                )}
              >
                {tripResult.status === "confirmed" && (
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                )}
                {tripResult.status === "conditional" && (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                )}
                {tripResult.status === "unverified" && (
                  <HelpCircle className="size-3.5" aria-hidden="true" />
                )}
                {tripResult.status === "ineligible" && (
                  <XCircle className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {t(`destinationMap.trip.status.${tripResult.status}`)}
                </span>
              </span>
            )}
          </div>

          {!tripResult ? (
            <p className="rounded-xl border border-border/40 bg-background/35 p-3 text-xs leading-relaxed text-muted-foreground">
              {t("destinationMap.card.tripNotInBatch")}
            </p>
          ) : tripResult.qualifies && tripResult.bestItinerary ? (
            <div className="space-y-2.5 rounded-xl border border-border/40 bg-background/35 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-foreground">
                  {tripResult.bestItinerary.originAirport ?? "—"} →{" "}
                  {tripResult.bestItinerary.destinationAirport ?? city.iata ?? "—"}
                </span>
                {typeof tripResult.bestItinerary.fareAmount === "number" &&
                  tripResult.bestItinerary.fareCurrency && (
                    <span className="rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-200">
                      {formatFare(
                        tripResult.bestItinerary.fareAmount,
                        tripResult.bestItinerary.fareCurrency,
                        lang,
                      )}{" "}
                      · {t("destinationMap.trip.oneWayBadge")}
                    </span>
                  )}
              </div>

              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">
                    {t("destinationMap.card.tripDepartureLabel")}
                  </dt>
                  <dd className="mt-0.5 text-foreground">
                    {tripResult.bestItinerary.departureLocal ??
                      tripResult.bestItinerary.departureUtc ??
                      tripResult.bestItinerary.departureDate ??
                      "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t("destinationMap.card.tripArrivalLabel")}
                  </dt>
                  <dd className="mt-0.5 text-foreground">
                    {tripResult.bestItinerary.arrivalUtc
                      ? formatLocalDateTime(
                          tripResult.bestItinerary.arrivalUtc,
                          city.timezone,
                          lang,
                        )
                      : (tripResult.bestItinerary.arrivalLocal ?? "—")}
                  </dd>
                </div>
                {tripResult.bestItinerary.carrierCode && (
                  <div>
                    <dt className="text-muted-foreground">
                      {t("destinationMap.card.tripCarrierLabel")}
                    </dt>
                    <dd className="mt-0.5 font-mono text-foreground">
                      {tripResult.bestItinerary.carrierCode}
                    </dd>
                  </div>
                )}
                {typeof tripResult.bestItinerary.stops === "number" && (
                  <div>
                    <dt className="text-muted-foreground">
                      {t("destinationMap.card.tripStopsLabel")}
                    </dt>
                    <dd className="mt-0.5 text-foreground">
                      {tripResult.bestItinerary.stops === 0
                        ? t("destinationMap.card.tripDirect")
                        : t("destinationMap.card.tripStopsCount", {
                            count: tripResult.bestItinerary.stops,
                          })}
                    </dd>
                  </div>
                )}
              </dl>

              <p className="border-t border-border/30 pt-2 leading-relaxed text-muted-foreground">
                {tripResult.status === "confirmed"
                  ? isBirthTimeUncertain
                    ? t("destinationMap.card.tripConfirmedUncertainNote")
                    : t("destinationMap.card.tripConfirmedExactNote")
                  : t("destinationMap.card.tripConditionalNote")}
              </p>
            </div>
          ) : tripResult.status === "unverified" ? (
            <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-xs">
              <p className="font-medium text-amber-100">
                {t("destinationMap.card.tripUnverifiedIntro")}
              </p>
              {tripResult.missingData.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-amber-100/90">
                  {tripResult.missingData.map((missing: TripMissingData) => (
                    <li key={missing}>
                      {t(`destinationMap.trip.missingData.${missing}`)}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-amber-100/80">
                {t("destinationMap.card.tripAstrologyUnchangedNote")}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5 rounded-xl border border-border/45 bg-background/35 p-3.5 text-xs text-muted-foreground">
              <p className="text-foreground">
                {t(`destinationMap.trip.reasons.${tripResult.reason}`)}
              </p>
              <p>{t("destinationMap.card.tripAstrologyUnchangedNote")}</p>
            </div>
          )}
        </section>
      )}

      {/* Section 4 — Comparison with Current City (REQ-001 AC5) */}
      <section className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#8fb6ff]">
            <MapPin className="size-3.5" aria-hidden="true" />
            <span>{t("destinationMap.card.comparisonHeading")}</span>
          </h4>
          {currentCityResult && !sameAsCurrent && onSelectCurrentCity && (
            <button
              type="button"
              onClick={onSelectCurrentCity}
              className="text-xs font-medium text-[#8fb6ff] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {t("destinationMap.card.inspectCurrentCity")}
            </button>
          )}
        </div>

        {!currentCityResult ? (
          <p className="rounded-xl border border-border/40 bg-background/30 p-3 text-xs leading-relaxed text-muted-foreground">
            {t("destinationMap.card.noCurrentCityNote")}
          </p>
        ) : sameAsCurrent ? (
          <p className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 p-3 text-xs text-cyan-100">
            {t("destinationMap.card.viewingCurrentCityNote")}
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="overflow-x-auto rounded-xl border border-border/40 bg-background/30">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">
                  {t("destinationMap.card.comparisonCaption")}
                </caption>
                <thead>
                  <tr className="border-b border-border/40 text-muted-foreground">
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t("destinationMap.card.comparisonMetricCol")}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium text-foreground">
                      {name}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium text-cyan-200">
                      {localizedCityTitle(currentCityResult, lang).name}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-muted-foreground">
                      {t("destinationMap.card.separationLabel")}
                    </th>
                    <td className="px-3 py-2 font-mono font-medium tabular-nums text-foreground">
                      {formatAngleDeg(city.nominalSeparationDeg, lang)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-muted-foreground">
                      {formatAngleDeg(currentCityResult.nominalSeparationDeg, lang)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-muted-foreground">
                      {t("destinationMap.card.bandLabel")}
                    </th>
                    <td className="px-3 py-2 text-foreground">{bandLabel}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {t(`destinationMap.bands.${currentCityResult.band}`)}
                    </td>
                  </tr>
                  {mode === "birthday" && nominalCalculationUtc && (
                    <tr>
                      <th scope="row" className="px-3 py-2 font-normal text-muted-foreground">
                        {t("destinationMap.card.solarReturnShort")}
                      </th>
                      <td className="px-3 py-2 text-foreground">
                        {formatLocalDateTime(
                          nominalCalculationUtc,
                          city.timezone,
                          lang,
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {formatLocalDateTime(
                          nominalCalculationUtc,
                          currentCityResult.timezone,
                          lang,
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {separationDelta !== null && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {Math.abs(separationDelta) < 0.01
                  ? t("destinationMap.card.comparisonEqual")
                  : separationDelta < 0
                    ? t("destinationMap.card.comparisonCloser", {
                        delta: formatAngleDeg(Math.abs(separationDelta), lang),
                      })
                    : t("destinationMap.card.comparisonFarther", {
                        delta: formatAngleDeg(Math.abs(separationDelta), lang),
                      })}
              </p>
            )}
          </div>
        )}
      </section>
    </article>
  );
}
