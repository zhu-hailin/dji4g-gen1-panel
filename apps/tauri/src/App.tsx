import { Guide } from "./components/Desktop";
import { Radio, Trends, useHistory } from "./components/Radio";
import "./features.css";
import { useEffect, useState } from "react";

import { I18nProvider, useI18n, useSystemDark, useTheme } from "./context";
import { bridge, errorInfo } from "./bridge";
import { Overview } from "./components/Overview";
import { Sms } from "./components/Sms";
import { Tools } from "./components/Tools";
import { Diagnostics } from "./components/Diagnostics";
import { Settings } from "./components/Settings";
import { Button, Loading, Notice, PageHead, Stale } from "./components/ui";
import { Icon, type IconName } from "./components/Icon";
import { asRecord } from "./format";
import { themeOf, usePanel } from "./usePanel";

export type Route = "overview" | "radio" | "sms" | "tools" | "diagnostics" | "settings";
const ROUTES: Route[] = ["overview", "radio", "sms", "tools", "diagnostics", "settings"];

export function App() {
  const [route, setRoute] = useState<Route>(() => {
    const param = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("view") : null;
    return ROUTES.includes(param as Route) ? param as Route : "overview";
  });
  const [drawer, setDrawer] = useState(false); const [collapsed, setCollapsed] = useState(false);
  const panel = usePanel();
  const lang = "zh-CN"; const theme = themeOf(panel.settings); const systemDark = useSystemDark();
  useTheme(theme, systemDark);
  const demo = bridge.demo || panel.snapshot?.demo === true;
  const cycleTheme = async () => {
    const next = theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    try { await panel.updateSettings({ theme: next }, panel.settings.revision); }
    catch (e) { panel.setError(errorInfo(e)); }
  };
  // Preferences come from the native backend; the whole shell follows them.
  return <I18nProvider lang={lang}><PanelShell route={route} navigate={setRoute} drawer={drawer} setDrawer={setDrawer} collapsed={collapsed} setCollapsed={setCollapsed} panel={panel} demo={demo} theme={theme} systemDark={systemDark} cycleTheme={cycleTheme} lang={lang} /></I18nProvider>;
}

type ThemeName = "light" | "dark" | "system";
function PanelShell({ route, navigate: changeRoute, drawer, setDrawer, collapsed, setCollapsed, panel, demo, theme, systemDark, cycleTheme, lang }: { route: Route; navigate: (r: Route) => void; drawer: boolean; setDrawer: (v: boolean) => void; collapsed: boolean; setCollapsed: (fn: (v: boolean) => boolean) => void; panel: ReturnType<typeof usePanel>; demo: boolean; theme: ThemeName; systemDark: boolean; cycleTheme: () => Promise<void>; lang: "zh-CN" }) {
  const { copy } = useI18n();
  const [balance,setBalance]=useState(false);
  const navigate = (r:Route)=>{setBalance(false);changeRoute(r)};
  useEffect(() => { document.title = copy.appName; document.documentElement.lang = lang; }, [copy.appName, lang]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && drawer) setDrawer(false); };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [drawer, setDrawer]);
  const snap = panel.snapshot?.snapshot;
  const history=useHistory(panel.snapshot);
  const navItems: { id: Route; label: string; icon: IconName }[] = [
    { id: "overview", label: copy.nav.overview, icon: "overview" },
    { id:"radio",label:"无线",icon:"signal" },
    { id: "sms", label: copy.nav.sms, icon: "sms" },
    { id: "tools", label: copy.nav.tools, icon: "tools" },
    { id: "diagnostics", label: copy.nav.diagnostics, icon: "diagnostics" },
    { id: "settings", label: copy.nav.settings, icon: "settings" },
  ];
  const inbox = asRecord(asRecord(panel.snapshot?.sms)?.inbox);
  const messages = asRecord(panel.snapshot?.sms)?.messages;
  const unread = typeof inbox?.unread_count === "number" ? inbox.unread_count : Array.isArray(messages) ? messages.filter(m => typeof m === "object" && m && m.direction === "incoming" && m.read === false).length : 0;
  const navNotice = demo ? copy.demo : panel.disconnected ? copy.common.staleSnapshot : null;
  const nav = <nav className="nav" aria-label={copy.common.section}>
    <div className="nav-section">{!collapsed && <span className="nav-caption">{copy.nav.groupMonitor}</span>}{navItems.slice(0, 3).map(item => <NavButton key={item.id} item={item} active={route === item.id} collapsed={collapsed} count={item.id === "sms" && unread > 0 ? unread : undefined} onClick={() => navigate(item.id)} />)}</div>
    <div className="nav-section">{!collapsed && <span className="nav-caption">{copy.nav.groupManage}</span>}{navItems.slice(3).map(item => <NavButton key={item.id} item={item} active={route === item.id} collapsed={collapsed} onClick={() => navigate(item.id)} />)}</div>
    <div className="nav-spacer" />
    {navNotice && <div className={`nav-status ${demo ? "demo" : "warn"}`}><span className={`status-dot ${demo ? "demo" : "warn"}`} /><strong>{navNotice}</strong></div>}
    <button className="nav-collapse" aria-label={collapsed ? copy.common.expandNav : copy.common.collapseNav} title={collapsed ? copy.common.expandNav : copy.common.collapseNav} onClick={() => setCollapsed(v => !v)}>{collapsed ? <Icon name="menuUnfold" size={17} /> : <Icon name="menuFold" size={17} />}</button>
  </nav>;
  return <>
    {demo && <div className="demo-flag" role="status"><Icon name="info" size={14} /><strong>{copy.demoNote}</strong></div>}
    <div className={`app-shell ${collapsed ? "collapsed" : ""} ${demo ? "has-demo-flag" : ""}`}>
      <aside className="sidebar"><button className="brand" onClick={() => navigate("overview")} aria-label={copy.appName}><img src="./brand-mark.png" alt="" width="44" height="44" /><span className="brand-copy"><strong>{copy.appName}</strong></span></button>{nav}</aside>
      {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(false)}><aside className="drawer" role="dialog" aria-modal="true" aria-label={copy.nav.groupMonitor} onClick={e => e.stopPropagation()}><div className="drawer-head"><button className="brand" onClick={() => navigate("overview")}><img src="./brand-mark.png" alt="" width="36" height="36" /><strong>{copy.appName}</strong></button><Button variant="ghost" icon={<Icon name="close" size={18} />} aria-label={copy.actions.close} onClick={() => setDrawer(false)} /></div>{nav}</aside></div>}
      <div className="main-column">
        <header className="topbar"><button className="mobile-menu button ghost" aria-label={copy.common.expandNav} onClick={() => setDrawer(true)}><Icon name="menu" size={18} /></button><div className="topbar-crumb"><strong>{navItems.find(n => n.id === route)?.label}</strong></div><div className="topbar-actions"><button className="icon-button" aria-label={copy.theme} title={copy.theme} onClick={() => void cycleTheme()} disabled={panel.loading || panel.disconnected}>{theme === "dark" ? <Icon name="moon" size={17} /> : theme === "light" ? <Icon name="sun" size={17} /> : systemDark ? <Icon name="moon" size={17} /> : <Icon name="sun" size={17} />}</button></div></header>
        <main id="main" className="content" tabIndex={-1}>
          {panel.loading && !snap && <><PageHead title={copy.common.loading} /><section className="section"><Loading lines={5} /></section></>}
          {panel.error && !snap && <div className="error-panel"><span className="error-icon"><Icon name="warning" size={26} /></span><h1>{copy.common.errorTitle}</h1><p>{panel.error.message}</p><code>{panel.error.code}</code><Button variant="primary" icon={<Icon name="refresh" size={15} />} onClick={() => void panel.load()}>{copy.common.tryAgain}</Button></div>}
          {panel.disconnected && <div className="content-notice"><Stale retry={() => void panel.load()} retryLabel={copy.common.reconnect} /></div>}
          {panel.error && snap && <div className="content-notice"><Notice kind="error" action={<Button variant="ghost" onClick={() => panel.setError(null)}>{copy.actions.dismiss}</Button>}>{panel.error.message}</Notice></div>}
          {snap && route==="overview" && <Guide connected={!!snap.device} registered={/^registered/i.test(String(snap.cellular?.registration))} diagnose={()=>navigate("diagnostics")}/>}
          {snap && route === "overview" && <Overview snapshot={snap} refreshing={panel.refreshing} onRefresh={panel.refresh} go={(r) => {if(r==="balance"){setBalance(true);changeRoute("sms")}else navigate(r as Route)}} />}
          {snap && route==="overview" && <Trends history={history}/>}
          {panel.snapshot && route==="radio" && <Radio data={panel.snapshot} history={history}/>}
          {snap && route === "sms" && <Sms key={JSON.stringify([snap.device?.epoch,panel.snapshot?.sim_epoch])} balance={balance} sms={panel.snapshot?.sms} disconnected={panel.disconnected} demo={demo} onAction={panel.refresh} />}
          {snap && route === "tools" && <Tools tools={panel.snapshot?.tools} disconnected={panel.disconnected} demo={demo} onAction={panel.refresh} />}
          {snap && route === "diagnostics" && <Diagnostics data={panel.snapshot!} snapshot={snap} demo={demo} disconnected={panel.disconnected} onAction={panel.refresh} />}
          {snap && route === "settings" && <Settings settings={panel.settings} onUpdate={panel.updateSettings} disconnected={panel.disconnected} errorCode={panel.error?.code} />}
          {!snap && !panel.loading && !panel.error && <div className="error-panel"><span className="error-icon"><Icon name="info" size={26} /></span><h1>{copy.common.noBackend}</h1><Button onClick={() => void panel.load()}>{copy.common.tryAgain}</Button></div>}
        </main>
      </div>
    </div>
  </>;
}

function NavButton({ item, active, collapsed, onClick, count }: { item: { id: Route; label: string; icon: IconName }; active: boolean; collapsed: boolean; onClick: () => void; count?: number }) {
  return <button className={`nav-button ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} onClick={onClick} title={collapsed ? item.label : undefined}><span className="nav-icon"><Icon name={item.icon} size={19} /></span><span className="nav-label">{item.label}</span>{count !== undefined && <span className="nav-badge mono" aria-label={`${count} unread`}>{count}</span>}</button>;
}
