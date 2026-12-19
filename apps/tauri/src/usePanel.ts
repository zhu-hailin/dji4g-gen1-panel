import { useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "./bridge";
import { errorInfo } from "./bridge/native";
import type { SnapshotDto, SettingsDto } from "./bridge/types";
import { normalizeSettingsCode } from "./format";

export function initialSettings(): SettingsDto {
  return { revision: 0, language: "zh-CN", theme: "system", autostart: false, start_minimized: false, active_probe: true, log_level: "info" };
}

/** Shared panel session. Native transport failures never switch to the demo fixture. */
export function usePanel() {
  const [snapshot, setSnapshot] = useState<SnapshotDto | null>(null);
  const [settings, setSettings] = useState<SettingsDto>(initialSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);
  const demo = bridge.demo;
  const revision = useRef(0);
  const accept = useCallback((next: SnapshotDto) => {
    if (!next || typeof next !== "object" || !next.snapshot) return;
    if (next.demo !== demo) return;
    const r = next.snapshot.revision;
    if (typeof r !== "number") return;
    if (r < revision.current) return;
    revision.current = r;
    setSnapshot(next);
    setDisconnected(false);
    const nextSettings = (next as SnapshotDto & { settings?: SettingsDto }).settings;
    if (nextSettings && typeof nextSettings.revision === "number") setSettings(prev => nextSettings.revision >= prev.revision ? nextSettings : prev);
  }, [demo]);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const next = await bridge.getSnapshot();
      if (!mounted.current) return;
      accept(next);
      if (!next?.snapshot) throw { code: "BAD_SNAPSHOT", message: "后端未返回有效快照。" };
    } catch (e) { if (mounted.current) setError(errorInfo(e)); }
    finally { if (mounted.current) setLoading(false); }
  }, [accept]);
  useEffect(() => {
    // StrictMode mounts, cleans up, and remounts. Subscribe from the latest mount only.
    mounted.current = true;
    revision.current = 0;
    const active = { alive: true };
    void load();
    let stop: (() => void) | undefined;
    bridge.subscribe((event) => { if (active.alive && mounted.current) accept(event); }).then((fn) => {
      if (!active.alive) fn(); else stop = fn;
    }).catch(() => { if (active.alive && mounted.current) setDisconnected(true); });
    return () => { active.alive = false; mounted.current = false; stop?.(); };
  }, [accept, load]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const r = await bridge.sendAction({ kind: "refresh" });
      if (!r || r.accepted !== true) throw { code: "REFRESH_NOT_ACCEPTED", message: "刷新请求未获受理。" };
      if (demo) { const s = await bridge.getSnapshot(); if (mounted.current) accept(s); }
      return true;
    } catch (e) { if (mounted.current) setError(errorInfo(e)); return false; }
    finally { if (mounted.current) setRefreshing(false); }
  }, [accept, demo]);
  const updateSettings = useCallback(async (patch: Partial<SettingsDto>, expected: number) => {
    const saved = await bridge.applySettings(patch, expected);
    if (mounted.current) setSettings(prev => saved.revision >= prev.revision ? saved : prev);
    return saved;
  }, []);
  return { snapshot, settings, loading, error, setError, disconnected, refreshing, refresh, load, updateSettings, setSnapshot };
}
export function themeOf(settings: SettingsDto | null | undefined): "system" | "light" | "dark" { return normalizeSettingsCode("theme", settings?.theme) as "system" | "light" | "dark"; }
