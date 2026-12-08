import { useState, useEffect } from "react";
import { Link, useLocation, useParams, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { FirebaseError } from "firebase/app";
import { motion } from "framer-motion";
import { useDeviceId } from "@/hooks/useDeviceId";
import { createProfile, getProfile, updateProfile } from "@/api/profiles";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import PlaceSearch from "@/components/PlaceSearch";
import { HelpBubble } from "@/components/HelpBubble";
import { trackEvent } from "@/lib/analytics";
import { birthEstimateOf, readProfilePrefill } from "@/lib/explainChart";

export default function ProfileCreate() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const deviceId = useDeviceId();
  const isEdit = Boolean(id);
  // Explain my natal chart opens this form filled in with the birth recovered from a chart picture.
  const location = useLocation();
  const [prefill] = useState(() => (isEdit ? null : readProfilePrefill(location.state)));

  // Funnel: the visitor opened the profile-creation form (create mode only).
  useEffect(() => {
    if (!isEdit) trackEvent("profile_create_start");
  }, [isEdit]);

  // Form state
  const [name, setName] = useState("");
  const [birthDate, setBirthDate] = useState(prefill?.birthDate ?? "");
  const [birthTime, setBirthTime] = useState(prefill?.birthTime ?? "");
  const [timeUnknown, setTimeUnknown] = useState(false);
  const [birthPlace, setBirthPlace] = useState(prefill?.birthPlace ?? "");
  const [lat, setLat] = useState<number | null>(prefill?.lat ?? null);
  const [lng, setLng] = useState<number | null>(prefill?.lng ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadRetryCount, setLoadRetryCount] = useState(0);

  function getErrorMessage(err: unknown, fallbackKey: string): string {
    if (err instanceof FirebaseError) {
      if (err.message.includes("not-found")) return t("errors.profileNotFound");
      if (err.message.includes("permission-denied")) return t("errors.permissionDenied");
      if (err.message.includes("invalid-argument")) return t("errors.profileSaveFailed");
    }
    return t(fallbackKey);
  }

  // Load profile data for edit mode
  useEffect(() => {
    if (!isEdit || !id) return;
    let cancelled = false;

    async function load() {
      try {
        const profile = await getProfile(id!, deviceId);
        if (cancelled) return;
        setName(profile.name);
        setBirthDate(profile.birthDate);
        setBirthTime(profile.birthTime || "");
        setTimeUnknown(profile.timeUnknown);
        setBirthPlace(profile.birthPlace);
        setLat(profile.lat);
        setLng(profile.lng);
      } catch (err) {
        if (cancelled) return;
        setLoadError(getErrorMessage(err, "errors.unknownError"));
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, id, deviceId, loadRetryCount]);

  function validate(): boolean {
    const newErrors: Record<string, string> = {};

    if (!name.trim()) {
      newErrors.name = t("profile.validation.nameRequired");
    } else if (name.length > 100) {
      newErrors.name = t("profile.validation.nameMaxLength");
    }

    if (!birthDate) {
      newErrors.birthDate = t("profile.validation.birthDateRequired");
    }

    if (!timeUnknown && !birthTime) {
      newErrors.birthTime = t("profile.validation.birthTimeRequired");
    }

    if (!birthPlace || lat === null || lng === null) {
      newErrors.birthPlace = t("profile.validation.birthPlaceRequired");
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setSaving(true);
    setErrors({});

    try {
      if (isEdit && id) {
        await updateProfile(id, {
          ownerDeviceId: deviceId,
          name,
          birthDate,
          birthTime: timeUnknown ? null : birthTime,
          timeUnknown,
          birthPlace,
          lat: lat!,
          lng: lng!,
        });
        navigate(`/profile/${id}`);
      } else {
        // A birth recovered from a chart picture: the values saved unchanged stay marked as inferred.
        const birthEstimate = prefill ? birthEstimateOf(prefill, { birthDate, birthTime, timeUnknown, lat, lng }) : undefined;
        const result = await createProfile({
          ownerDeviceId: deviceId,
          name,
          birthDate,
          birthTime: timeUnknown ? null : birthTime,
          timeUnknown,
          birthPlace,
          lat: lat!,
          lng: lng!,
          // timezone omitted — server resolves from lat/lng
          ...(birthEstimate ? { birthEstimate } : {}),
        });
        trackEvent("profile_created");
        navigate(`/profile/${result.id}`);
      }
    } catch (err) {
      const msg = getErrorMessage(err, "errors.profileSaveFailed");
      setErrors({ form: msg });
    } finally {
      setSaving(false);
    }
  }

  function handleTimeUnknownChange(checked: boolean) {
    setTimeUnknown(checked);
    if (checked) {
      setBirthTime("");
    }
  }

  function handlePlaceSelect(place: {
    name: string;
    lat: number;
    lng: number;
  }) {
    setBirthPlace(place.name);
    setLat(place.lat);
    setLng(place.lng);
    // Clear place validation error when a place is selected
    setErrors((prev) => {
      const rest = { ...prev };
      delete rest.birthPlace;
      return rest;
    });
  }

  if (loadError) {
    return (
      <div className="space-y-4">
        <p className="text-destructive">{loadError}</p>
        <div className="flex gap-3">
          <Button variant="outline" size="sm" onClick={() => { setLoadError(null); setLoadRetryCount(c => c + 1); }}>
            {t("errors.retry")}
          </Button>
          <Link to="/" className="text-primary hover:underline">
            {t("profile.create.back")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="relative z-10 mx-auto max-w-2xl space-y-6">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8 }}
      >
        <h1 className="mb-6 font-serif text-4xl text-foreground">
          {isEdit ? t("profile.edit.title") : t("profile.create.title")}
        </h1>
        {prefill && (
          <p className="mb-4 text-sm text-muted-foreground" data-prefill-note>
            {t("explainChart.prefillNote")}
          </p>
        )}
        <Card className="ds-card">
          <CardContent className="pt-6">
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Name */}
              <div className="space-y-2">
                <Label htmlFor="name">{t("profile.form.name")}</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("profile.form.namePlaceholder")}
                />
                {errors.name && (
                  <p className="text-sm text-destructive">{errors.name}</p>
                )}
              </div>

              <fieldset className="atlas-fieldset"><legend>{t("atlas.birth")}</legend>
              {/* Birth Date */}
              <div className="space-y-2">
                <Label htmlFor="birthDate">{t("profile.form.birthDate")}</Label>
                <Input
                  id="birthDate"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
                {errors.birthDate && (
                  <p className="text-sm text-destructive">{errors.birthDate}</p>
                )}
              </div>

              {/* Time Unknown + Birth Time */}
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <HelpBubble
                    helpKey="create.timeUnknown"
                    actionable
                    label={t("profile.form.timeUnknown")}
                    side="top"
                  >
                    <Switch
                      id="timeUnknown"
                      checked={timeUnknown}
                      onCheckedChange={handleTimeUnknownChange}
                    />
                  </HelpBubble>
                  <Label htmlFor="timeUnknown">
                    {t("profile.form.timeUnknown")}
                  </Label>
                </div>

                {!timeUnknown && (
                  <div className="space-y-2">
                    <Label htmlFor="birthTime">{t("profile.form.birthTime")}</Label>
                    <div className="flex items-center gap-1">
                      <HelpBubble
                        helpKey="create.birthTime"
                        actionable
                        label={t("profile.form.birthTime")}
                        side="top"
                      >
                        <Input
                          id="birthTime"
                          type="time"
                          value={birthTime}
                          onChange={(e) => setBirthTime(e.target.value)}
                        />
                      </HelpBubble>
                    </div>
                    {errors.birthTime && (
                      <p className="text-sm text-destructive">{errors.birthTime}</p>
                    )}
                  </div>
                )}
              </div>

              </fieldset>
              {/* Birth Place (PlaceSearch) */}
              <div className="space-y-2">
                <HelpBubble helpKey="create.birthPlace" side="top">
                  <Label>{t("profile.form.birthPlace")}</Label>
                </HelpBubble>
                <PlaceSearch
                  onSelect={handlePlaceSelect}
                  initialValue={isEdit || prefill ? birthPlace : undefined}
                  selectedLat={lat}
                  selectedLng={lng}
                />
                {errors.birthPlace && (
                  <p className="text-sm text-destructive">{errors.birthPlace}</p>
                )}
              </div>

              {/* Coordinates preview (read-only) */}
              {lat !== null && lng !== null && (
                <div className="rounded-md border border-border/40 bg-transparent px-3 py-2 text-sm text-muted-foreground">
                  <HelpBubble helpKey="create.coordinates" side="top">
                    <span className="font-medium text-primary">{t("profile.form.coordinates")}:</span>
                  </HelpBubble>{" "}
                  {lat.toFixed(4)}, {lng.toFixed(4)}
                </div>
              )}

              {/* Form-level error */}
              {errors.form && (
                <p className="text-sm text-destructive">{errors.form}</p>
              )}

              {/* Actions */}
              <div className="flex items-center gap-3 pt-4">
                <Button variant="dial" type="submit" disabled={saving}>
                  {saving ? t("profile.form.saving") : isEdit ? t("common.save") : t("landing.hero.cta")}
                </Button>
                <Link to="/" className="text-primary hover:underline">
                  {t("profile.create.back")}
                </Link>
              </div>
            </form>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
