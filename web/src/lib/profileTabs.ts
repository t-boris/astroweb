/**
 * Tab ids of the profile page in the `?tab=` query parameter. Old ids keep working: DEC-012 renamed the Journal tab to
 * the Calendar, so `?tab=journal` links still open it while the page writes `?tab=calendar`.
 */
export const PROFILE_TAB_ALIASES: Readonly<Record<string, string>> = { journal: "calendar" };

/** The tab a `?tab=` value opens, or null when it names no tab of the page. */
export function resolveTabParam(param: string | null, validTabs: readonly string[]): string | null {
  if (!param) return null;
  const tab = PROFILE_TAB_ALIASES[param] ?? param;
  return validTabs.includes(tab) ? tab : null;
}
