import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, ArrowLeft, MapPin, RotateCcw } from "lucide-react";
import { formatCoordinates, formatUtcTime } from "@astroweb/chart-core";
import { AtlasIcon } from "@/components/ui/atlas-icon";
import "./birth-sky.css";
import type { BirthSkyFlowProps } from "./birthSkyTypes";
import BirthSkyStage from "./BirthSkyStage";
import { houseSystemName } from "./utils/labels";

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
      className="sky-atlas"
    >
      <header className="sky-header">
        <div>
          <h2><AtlasIcon name="sphere" />{t("birthSky.title")}</h2>
          {context && (
            <p data-birth-sky-context="true">{t("birthSky.birthplaceContext", { place: resolvedPlace, coords })}</p>
          )}
        </div>
        <button type="button" data-birth-sky-exit={origin} className="sky-back"
          onClick={() => onExit(lastSelectedIdRef.current)}>
          <ArrowLeft size={17} aria-hidden="true" />
          {t(relocatedFrom ? "birthSky.returnToRelocation" : "birthSky.exitButton")}
        </button>
      </header>
      {context && (
        <div className="sky-imprint">
          {birthDate && <span>{birthTime ? `${birthDate} · ${birthTime}` : birthDate}</span>}
          {utcTime && <span>{utcTime} UTC</span>}
          {houseLabel && <span>{houseLabel}</span>}
        </div>
      )}
      {relocatedFrom && (
        <p role="status" data-birth-sky-relocation-banner="true" className="sky-notice">
          <MapPin size={16} aria-hidden="true" />{t("birthSky.relocationPreserved", { place: relocatedFrom })}
        </p>
      )}
      <div>
        {loading && !birthChart ? (
          <div role="status" data-birth-sky-loading="true" className="sky-status">
            <AtlasIcon name="sphere" /><p>{t("birthSky.loading")}</p>
          </div>
        ) : error && !birthChart ? (
          <div role="alert" data-birth-sky-error="true" className="sky-status">
            <AlertCircle aria-hidden="true" /><p>{t("birthSky.loadError")}</p>
            {onRetry && (
              <button type="button" data-birth-sky-retry="true" onClick={onRetry} className="sky-key">
                <RotateCcw size={16} aria-hidden="true" />{t("birthSky.retry")}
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
