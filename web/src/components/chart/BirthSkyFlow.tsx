import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, ArrowLeft, Compass, MapPin, RotateCcw } from "lucide-react";
import { formatCoordinates, formatUtcTime } from "@astroweb/chart-core";
import { cn } from "@/lib/utils";
import type { BirthSkyFlowProps } from "./birthSkyTypes";
import BirthSkyStage from "./BirthSkyStage";
import { houseSystemName } from "./utils/labels";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8fb6ff]";

export default function BirthSkyFlow({
  birthChart,
  loading = false,
  error = null,
  onRetry,
  birthPlaceName = null,
  birthDate = null,
  birthTime = null,
  relocatedFrom = null,
  initialFocus,
  focusRequestId,
  initialMorph = 0,
  initialTrackedPlanetId = null,
  activeFilters,
  showSymbols,
  onExit,
}: BirthSkyFlowProps) {
  const { t } = useTranslation();
  const lastSelectedIdRef = useRef<string | null>(initialTrackedPlanetId ?? null);

  const handleSelectedIdChange = useCallback((id: string | null) => {
    lastSelectedIdRef.current = id;
  }, []);

  // Pressing Escape exits the birth-sky flow only when no tooltip/tracked planet is pinned.
  // When a point/ASC is pinned, BirthSkyStage consumes the first Escape to clear selection,
  // and a second Escape exits cleanly.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lastSelectedIdRef.current !== null) return;
      onExit(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onExit]);

  const origin = relocatedFrom ? "relocation" : "natal";
  const context = birthChart?.context;
  const coords = context ? formatCoordinates(context.lat, context.lng) : "";
  const resolvedPlace =
    birthPlaceName?.trim() || context?.timezone || coords || "";
  const utcTime = context ? formatUtcTime(context.utc) : "";
  const houseLabel = birthChart ? houseSystemName(t, birthChart.meta.houseSystem) : "";

  return (
    <section
      aria-label={t("birthSky.title")}
      data-birth-sky-flow="true"
      data-birth-sky-origin={origin}
      className="w-full rounded-2xl border border-white/15 bg-[#090d1e]/90 p-4 backdrop-blur-md sm:p-5"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#e8c969]/40 bg-[#e8c969]/12 text-[#e8c969]">
              <Compass className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="font-serif text-lg font-medium tracking-wide text-white sm:text-xl">
              {t("birthSky.title")}
            </h2>
          </div>

          {context && (
            <div className="mt-1.5 space-y-1">
              <p
                data-birth-sky-context="true"
                className="text-xs text-white/80"
              >
                {t("birthSky.birthplaceContext", {
                  place: resolvedPlace,
                  coords,
                })}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/65">
                {birthDate && (
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 tabular-nums">
                    {birthTime ? `${birthDate} · ${birthTime}` : birthDate}
                  </span>
                )}
                {utcTime && (
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 tabular-nums">
                    {`${utcTime} UTC`}
                  </span>
                )}
                {houseLabel && (
                  <span className="rounded-full border border-[#8fb6ff]/30 bg-[#5b8def]/12 px-2 py-0.5 text-[#dbeafe]">
                    {houseLabel}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          data-birth-sky-exit={origin}
          onClick={() => onExit(lastSelectedIdRef.current)}
          className={cn(
            "inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-3.5 py-1.5 text-xs font-medium text-white/90 motion-safe:transition-colors hover:border-white/40 hover:bg-white/12 hover:text-white",
            FOCUS_RING,
          )}
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {relocatedFrom
              ? t("birthSky.returnToRelocation")
              : t("birthSky.exitButton")}
          </span>
        </button>
      </div>

      {/* Relocation Preserved Notice */}
      {relocatedFrom && (
        <div
          role="status"
          data-birth-sky-relocation-banner="true"
          className="mt-3 flex items-center gap-2 rounded-xl border border-[#8fb6ff]/35 bg-[#5b8def]/12 px-3.5 py-2 text-xs text-[#dbeafe]"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0 text-[#8fb6ff]" aria-hidden="true" />
          <span>{t("birthSky.relocationPreserved", { place: relocatedFrom })}</span>
        </div>
      )}

      {/* Body */}
      <div className="mt-4">
        {loading && !birthChart ? (
          <div
            role="status"
            data-birth-sky-loading="true"
            className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-6 text-center"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#8fb6ff]/35 bg-[#5b8def]/12 text-[#8fb6ff]">
              <Compass className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm text-white/80">{t("birthSky.loading")}</p>
          </div>
        ) : error && !birthChart ? (
          <div
            role="alert"
            data-birth-sky-error="true"
            className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-xl border border-rose-400/35 bg-rose-500/10 p-6 text-center"
          >
            <AlertCircle className="h-6 w-6 text-rose-300" aria-hidden="true" />
            <p className="max-w-md text-sm text-rose-100">{t("birthSky.loadError")}</p>
            {onRetry && (
              <button
                type="button"
                data-birth-sky-retry="true"
                onClick={onRetry}
                className={cn(
                  "inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-rose-300/45 bg-rose-500/20 px-4 py-1.5 text-xs font-medium text-rose-100 motion-safe:transition-colors hover:border-rose-200/70 hover:bg-rose-500/30",
                  FOCUS_RING,
                )}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t("birthSky.retry")}</span>
              </button>
            )}
          </div>
        ) : birthChart ? (
          <BirthSkyStage
            birthChart={birthChart}
            initialFocus={initialFocus}
            focusRequestId={focusRequestId}
            initialMorph={initialMorph}
            initialTrackedPlanetId={initialTrackedPlanetId}
            activeFilters={activeFilters}
            showSymbols={showSymbols}
            onSelectedIdChange={handleSelectedIdChange}
          />
        ) : null}
      </div>
    </section>
  );
}
