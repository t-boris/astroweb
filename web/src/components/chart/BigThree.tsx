import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { HelpBubble } from "@/components/HelpBubble";
import { planetHelpKey } from "@/lib/helpKeys";
import { signLabel } from "@/lib/signs";
import type { BigThreeItem, BigThreeId } from "./bigThreeModel";

interface PickerProps {
  items: BigThreeItem[];
  selectedId: BigThreeId;
  onSelect: (id: BigThreeId) => void;
}

export function BigThreePicker({ items, selectedId, onSelect }: PickerProps) {
  const { t } = useTranslation();
  return (
    <div className="atlas-point-keys" role="group" aria-label={t("bigThree.pick")}>
      {items.map(item => (
        <button key={item.id} type="button" aria-pressed={selectedId === item.id} onClick={() => onSelect(item.id)}>
          <span aria-hidden="true">{item.glyph}</span> {t(`bigThree.role.${item.id}.label`)}
        </button>
      ))}
    </div>
  );
}

interface BigThreeProps {
  item: BigThreeItem;
  onOpenReading: () => void;
  editHref: string;
}

export function BigThree({ item, onOpenReading, editHref }: BigThreeProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="atlas-reading" aria-live="polite">
      <HelpBubble helpKey="terms.bigThree"><span className="atlas-kicker">{t("atlas.selected")}</span></HelpBubble>
      <h2>{item.textKey ? t(`${item.textKey}.title`) : t(`bigThree.role.${item.id}.label`)}</h2>
      <HelpBubble helpKey={planetHelpKey(item.body)}>
        <p>{t(`bigThree.role.${item.id}.about`)}</p>
      </HelpBubble>
      {item.sign && item.textKey ? (
        <>
          <dl>
            <div><dt>{t("atlas.degree")}</dt><dd>{signLabel(t, item.sign)} · {item.degree}</dd></div>
            {item.house !== null && <div><dt>{t("tables.planets.house")}</dt><dd>{item.house}</dd></div>}
          </dl>
          <Button variant="dial" aria-expanded={expanded} aria-controls="point-reading" onClick={() => setExpanded(!expanded)}>
            {t(expanded ? "bigThree.less" : "atlas.reading")}
          </Button>
          <div id="point-reading" hidden={!expanded} className="atlas-reading-text">
            <p className="atlas-kicker">{item.element && t(`interpretation.overview.elements.${item.element}`)} · {item.modality && t(`natalChart.summary.modalities.${item.modality}`)}</p>
            <p>{t(`${item.textKey}.text`)}</p>
            <button type="button" className="atlas-link" onClick={onOpenReading}>{t("bigThree.fullReading")} →</button>
          </div>
        </>
      ) : (
        <><p>{t("bigThree.rising.unknownText")}</p><Button asChild variant="dial"><Link to={editHref}>{t("bigThree.rising.addTime")}</Link></Button></>
      )}
    </section>
  );
}
