import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  type User,
} from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useDeviceId } from "@/hooks/useDeviceId";
import { listProfiles } from "@/api/profiles";
import { getWallet } from "@/api/wallet";
import { claimProfiles } from "@/api/claim";
import { Button } from "@/components/ui/button";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import ProfileSwitcher from "@/components/ProfileSwitcher";
import { AtlasIcon } from "@/components/ui/atlas-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import ConsentBanner from "@/components/ConsentBanner";
import SiteFooter from "@/components/SiteFooter";
import { HelpBubble } from "@/components/HelpBubble";
import { HelpFocusScope, HelpFocusScopeContext } from "@/lib/helpFocusScope";
import AnalyticsRuntime from "@/components/AnalyticsRuntime";
import { syncHeadForPath } from "@/seo/head";
import { homePath, publicRoute } from "@/seo/routes";
import { toAppLanguage } from "@/lib/language";
import type { Profile } from "@/types";

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const lang = toAppLanguage(i18n.language);
  const home = homePath(lang);

  // Per-route <head> for SPA navigation (the static HTML already carries it for first loads).
  useEffect(() => {
    syncHeadForPath(location.pathname, lang);
  }, [location.pathname, lang]);

  // The ✦ stars pill is the Premium entry point: clicking it opens the Premium
  // (buy stars) tab of the current profile, or the first profile otherwise.
  function openPremium() {
    const m = location.pathname.match(/^\/profile\/([^/]+)/);
    const target = m && m[1] !== "new" ? m[1] : profiles[0]?.id;
    if (target) navigate(`/profile/${target}?tab=premium`);
    else navigate(home);
  }
  // One scope per page: the first element of each help term is a tab stop (REQ-005), the repeats are not.
  const helpFocusScope = useMemo(() => new HelpFocusScope(), []);
  const deviceId = useDeviceId();
  const isHome = publicRoute(location.pathname)?.kind === "landing";
  const [stars, setStars] = useState<number | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); setAuthReady(true); }), []);

  // Total stars + first profile — by account when signed in, else by device.
  // `refreshTick` is bumped by the "astroweb:stars-changed" event so the header
  // re-fetches the balance right after a star is spent (oracle, unlock, …).
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const onChanged = () => setRefreshTick((n) => n + 1);
    window.addEventListener("astroweb:stars-changed", onChanged);
    return () => window.removeEventListener("astroweb:stars-changed", onChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    // First profile (for the nav quick-links) comes from the profile list;
    // the star balance is the shared per-user wallet, not a per-profile sum.
    listProfiles(deviceId)
      .then((ps) => {
        if (!cancelled) setProfiles(ps.filter((p) => !p.archived));
      })
      .catch(() => {});
    getWallet(deviceId)
      .then((tokens) => {
        if (!cancelled) setStars(tokens);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [deviceId, location.pathname, user?.uid, refreshTick]);

  async function handleSignIn() {
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      // Migrate this device's anonymous profiles into the account, then reload
      // so everything re-fetches under the account.
      try { await claimProfiles(deviceId); } catch { /* ignore */ }
      window.location.reload();
    } catch {
      /* user cancelled */
    }
  }

  const [menuOpen, setMenuOpen] = useState(false);
  const accountControl = authReady && (user ? (
    <HelpBubble helpKey="nav.account" actionable badge label={t("nav.account")}><Link to="/account" onClick={() => setMenuOpen(false)} className="atlas-account" aria-label={t("nav.account")}>
      {user.photoURL && <img src={user.photoURL} alt="" width="24" height="24" />}
      {t("nav.account")}
    </Link></HelpBubble>
  ) : <HelpBubble helpKey="nav.signIn" actionable badge label={t("nav.signIn")}><Button size="sm" onClick={() => { setMenuOpen(false); void handleSignIn(); }}>{t("nav.signIn")}</Button></HelpBubble>);

  return (
    <div className="ds relative min-h-screen bg-background text-foreground">
      <header className="atlas-header">
        <div className="atlas-header-inner">
          <Link to={home} className="atlas-brand"><AtlasIcon name="chart" />{t("app.title")}</Link>
          <span className="hidden font-mono text-xs text-muted-foreground sm:inline">v{__APP_VERSION__}</span>
          {!isHome && <div className="atlas-header-profile"><ProfileSwitcher profiles={profiles} /></div>}
          <div className="atlas-header-end">
            <Link to={home} className="hidden text-sm md:inline">{t("nav.charts")}</Link>
            {stars !== null && (
              <HelpBubble helpKey="nav.stars" actionable badge label={t("nav.stars")}>
                <button type="button" className="atlas-wallet" onClick={openPremium} aria-label={`${t("nav.stars")}: ${stars}`}>
                  <span aria-hidden="true">✦</span> {stars}
                </button>
              </HelpBubble>
            )}
            <div className="hidden items-center gap-4 md:flex"><LanguageSwitcher />{accountControl}</div>
            <div className="md:hidden">
              <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                <PopoverTrigger asChild>
                  <button type="button" className="atlas-tool" aria-label={t("atlas.menu")}><AtlasIcon name="menu" /></button>
                </PopoverTrigger>
                <PopoverContent align="end" aria-label={t("atlas.menu")} className="grid w-64 gap-4">
                  <Link to={home} onClick={() => setMenuOpen(false)}>{t("nav.charts")}</Link>
                  {!isHome && profiles.length > 0 && <select className="atlas-select" aria-label={t("nav.profiles")} value={profiles.find(p => location.pathname.split("/")[2] === p.id)?.id ?? ""} onChange={e => {
                    setMenuOpen(false);
                    navigate(`/profile/${e.target.value}${location.pathname.endsWith("/edit") ? "/edit" : ""}`);
                  }}>
                    <option value="" disabled>{t("nav.profiles")}</option>
                    {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>}
                  <Link to="/profile/new" onClick={() => setMenuOpen(false)}>{t("home.createProfile")}</Link>
                  <Link to="/explain-chart" onClick={() => setMenuOpen(false)}>{t("explainChart.title")}</Link>
                  <LanguageSwitcher />
                  {accountControl}
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>
      </header>
      <main className={`relative z-10 ${isHome ? "" : "atlas-main"}`}>
        <HelpFocusScopeContext.Provider value={helpFocusScope}>
          <Outlet />
        </HelpFocusScopeContext.Provider>
      </main>
      {location.pathname !== "/admin" && <SiteFooter />}
      <ConsentBanner />
      <AnalyticsRuntime />
    </div>
  );
}
