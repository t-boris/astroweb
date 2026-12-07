import { useEffect, useState } from "react";
import { browserTimeZone, localDayAt, watchLocalDay, type LocalDay } from "@/lib/localDay";

/**
 * The reader's local calendar day in the browser's time zone (BUG-004). It
 * changes at local midnight and is re-checked when the tab becomes visible
 * again, so a page left open moves on to the new day.
 */
export function useLocalDay(): LocalDay {
  const [day, setDay] = useState(() => localDayAt(new Date(), browserTimeZone()));
  useEffect(() => watchLocalDay(day, setDay), [day]);
  return day;
}
