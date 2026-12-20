export type Tone = "ok" | "warn" | "bad" | "idle";
export interface Tag { label: string; tone: Tone; }
type L = "zh" | "en";
const pick = (lang: string): L => lang.toLowerCase().startsWith("zh") && !lang.toLowerCase().includes("en") ? "zh" : "en";
const code = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") { const e = Object.entries(v as Record<string, unknown>); if (e.length) return `${e[0][0]}${e[0][1] !== null && typeof e[0][1] === "object" ? `(${code(e[0][1])})` : ""}`; }
  return v == null ? "" : String(v);
};
/** Rust serde names → readable text. Unknown states are never guessed as healthy. */
export function availabilityTag(value: unknown, lang: string): Tag {
  let c = code(value); const zh = pick(lang) === "zh";
  if (value && typeof value === "object") {
    const variant = Object.keys(value as unknown as object)[0];
    if (variant === "Limited" || variant === "Unavailable") {
      const reason = (value as Record<string, unknown>)[variant];
      c = `${variant}(${reason && typeof reason === "object" ? Object.keys(reason as object)[0] : code(reason)})`;
    }
  }
  const map: Record<string, [string, Tone, string]> = {
    Available: ["连接可用", "ok", "Connected"], Detecting: ["正在检测", "idle", "Detecting"], NotDetected: ["未检测到设备", "idle", "No device detected"], UnsupportedDevice: ["未识别的设备", "warn", "Unrecognized device"],
    "Limited": ["部分可用", "warn", "Limited"], Unavailable: ["连接不可用", "bad", "Unavailable"],
    "Limited(ReadOnlyModule)": ["只读模组", "warn", "Read-only module"],

    "Limited(DnsFailure)": ["DNS 异常", "warn", "DNS issue"], "Limited(SingleProtocolFamily)": ["仅单协议族", "warn", "Single protocol family"], "Limited(CompetingDefaultRoute)": ["路由竞争", "warn", "Competing default route"], "Limited(AtControlUnavailable)": ["AT 控制不可用", "warn", "AT control unavailable"], "Limited(IncompleteEvidence)": ["证据不完整", "warn", "Incomplete evidence"],
    "Unavailable(CellularRejected)": ["蜂窝网络被拒绝", "bad", "Cellular rejected"], "Unavailable(NoUsableAddressOrRoute)": ["无可用地址或路由", "bad", "No usable address or route"], "Unavailable(BoundPublicProbeFailed)": ["公网探测失败", "bad", "Public probe failed"], "Unavailable(NoBoundReachability)": ["绑定通路不可达", "bad", "Bound path unreachable"],
  };
  const hit = map[c]; return hit ? { label: hit[zh ? 0 : 2], tone: hit[1] } : { label: c || (zh ? "状态未知" : "Unknown"), tone: "idle" };
}
export function tagFor(kind: string, value: unknown, lang: string): Tag {
  const c = code(value).split("(")[0]; const zh = pick(lang) === "zh";
  if (kind === "freshness") {
    const state = c.toLowerCase();
    if (state === "fresh" || state === "live") return zh ? { label: "实时快照", tone: "ok" } : { label: "Live snapshot", tone: "ok" };
    if (state === "stale") return zh ? { label: "数据可能已过期", tone: "warn" } : { label: "Data may be stale", tone: "warn" };
    return zh ? { label: "状态未知", tone: "idle" } : { label: "Unknown", tone: "idle" };
  }
  const entries: Record<string, Record<string, [string, Tone, string]>> = {
    sim: { Ready: ["就绪", "ok", "Ready"], Missing: ["未插卡", "bad", "Missing"], PinRequired: ["需要 PIN", "warn", "PIN required"], PukRequired: ["需要 PUK", "bad", "PUK required"], Rejected: ["卡片被拒绝", "bad", "Rejected"], Unknown: ["未知", "idle", "Unknown"] },
    registration: { RegisteredHome: ["已注册 · 本地", "ok", "Registered · home"], RegisteredRoaming: ["已注册 · 漫游", "ok", "Registered · roaming"], Searching: ["正在搜索", "idle", "Searching"], Denied: ["注册被拒绝", "bad", "Denied"], NotRegistered: ["未注册", "bad", "Not registered"], Unknown: ["未知", "idle", "Unknown"] },
    attached: { Attached: ["已附着", "ok", "Attached"], Detached: ["未附着", "bad", "Detached"], Unknown: ["未知", "idle", "Unknown"] },
    bound: { Succeeded: ["通过", "ok", "Passed"], Incomplete: ["证据不完整", "idle", "Incomplete"], Failed: ["失败", "bad", "Failed"] },
    adapter: { UsableAddressAndRoute: ["地址与路由可用", "ok", "Address and route available"], NoUsableAddressOrRoute: ["无可用地址或路由", "bad", "No usable address or route"] },
    coverage: { AllRequiredFamilies: ["完整", "ok", "Complete"], SingleFamilyOnly: ["仅单协议族", "warn", "Single family only"] },
    route: { TargetAdapter: ["目标适配器", "ok", "Target adapter"], VpnOrTun: ["VPN 或隧道", "warn", "VPN or tunnel"], Other: ["其他适配器", "warn", "Other adapter"] },
    hotspot: { Off: ["关闭", "idle", "Off"], Starting: ["启动中", "idle", "Starting"], Stopping: ["停止中", "idle", "Stopping"], On: ["已开启", "ok", "On"], Unsupported: ["不支持", "idle", "Unsupported"], Failed: ["失败", "bad", "Failed"] },
    outcome: { Succeeded: ["成功", "ok", "Succeeded"], Refused: ["已拒绝", "warn", "Refused"], Failed: ["失败", "bad", "Failed"], Timeout: ["超时", "bad", "Timed out"], Cancelled: ["已取消", "idle", "Cancelled"], CancelledBeforeWrite: ["写入前取消", "idle", "Cancelled before write"],
      ok: ["成功", "ok", "Succeeded"], rejected: ["已拒绝", "warn", "Refused"], unsupported: ["不支持", "idle", "Unsupported"], transport_failure: ["传输失败", "bad", "Transport failure"], format_mismatch: ["格式不匹配", "bad", "Format mismatch"], cancelled_before_write: ["写入前取消", "idle", "Cancelled before write"], outcome_unknown: ["结果未知", "warn", "Outcome unknown"], context_changed: ["设备上下文已变化", "warn", "Device context changed"],
      submitted: ["模组已受理提交，未确认送达", "ok", "Submitted to modem; delivery not confirmed"], queued: ["等待提交", "idle", "Queued"], preparing: ["准备发送", "idle", "Preparing"], submitting: ["正在提交", "idle", "Submitting"], waiting_for_result: ["等待模组应答", "idle", "Awaiting modem response"], finished: ["请求已结束", "idle", "Finished"], deleted: ["已删除", "ok", "Deleted"], unknown: ["结果未知", "warn", "Outcome unknown"], not_attempted: ["未尝试", "idle", "Not attempted"] },
    capability: { supported: ["支持", "ok", "Supported"], unsupported: ["不支持", "idle", "Unsupported"], unsupported_confirmed: ["已确认不支持", "idle", "Confirmed unsupported"], not_probed: ["尚未探测", "idle", "Not probed"], empty: ["支持 · 无数据", "idle", "Supported · no data"], malformed: ["响应格式异常", "warn", "Malformed response"], failed: ["读取失败", "bad", "Read failed"] },
    severity: { Info: ["提示", "idle", "Info"], Warning: ["注意", "warn", "Warning"], Error: ["错误", "bad", "Error"] },
    // Native ToolPhase and SMS read/send phases are lowercase keys; debug-style inputs fall back to lowercase.
    phase: { idle: ["空闲", "idle", "Idle"], queued: ["已排队", "idle", "Queued"], running: ["执行中", "idle", "Running"], cancelling: ["正在取消", "warn", "Cancelling"], finished: ["已结束", "idle", "Finished"], succeeded: ["已完成", "ok", "Completed"], ok: ["已完成", "ok", "Completed"], failed: ["失败", "bad", "Failed"], cancelled: ["已取消", "idle", "Cancelled"], timeout: ["超时", "bad", "Timed out"], "timed_out": ["超时", "bad", "Timed out"], preparing: ["准备中", "idle", "Preparing"], probing: ["探测中", "idle", "Probing"], reading: ["读取中", "idle", "Reading"], waiting: ["等待中", "idle", "Waiting"],
      verifying: ["校验存储", "idle", "Verifying storage"], readingstorage: ["读取存储", "idle", "Reading storage"], switchingstorage: ["切换存储", "idle", "Switching storage"], listing: ["列出短信", "idle", "Listing messages"], decoding: ["解码短信", "idle", "Decoding messages"], restoringstorage: ["恢复存储选择", "idle", "Restoring storage"], complete: ["读取完成", "ok", "Read complete"], submitting: ["正在提交", "idle", "Submitting"], waiting_for_result: ["等待模组应答", "idle", "Awaiting modem response"] },
  };
  const hit = entries[kind]?.[c] ?? entries[kind]?.[c.toLowerCase()];
  return hit ? { label: hit[zh ? 0 : 2], tone: hit[1] } : { label: c || (zh ? "未知" : "Unknown"), tone: "idle" };
}
export function formatTime(raw: unknown, lang: string, style: "short" | "full" = "short"): string {
  if (!raw) return "—";
  // Some native views serialize Unix milliseconds as decimal strings.
  if (typeof raw === "string" && /^\d{10,}$/.test(raw)) {
    const millis = Number(raw);
    return formatDate(new Date(millis), lang, style);
  }
  const numeric = typeof raw === "object" && raw !== null ? Object.values(raw as Record<string, unknown>).find((x) => typeof x === "number") : raw;
  if (typeof raw === "object" && raw !== null) {
    const o = raw as Record<string, unknown>;
    // SystemTime serde JSON: {secs_since_epoch,nanos_since_epoch} or {secs,nanos}.
    const secs = o.secs_since_epoch ?? o.secs; if (typeof secs === "number") { const d = new Date(secs * 1000); return isNaN(+d) ? "—" : formatDate(d, lang, style); }
  }
  const d = new Date(numeric as string | number); return isNaN(+d) ? "—" : formatDate(d, lang, style);
}
function formatDate(d: Date, lang: string, style: "short" | "full") {
  return new Intl.DateTimeFormat(lang, style === "full" ? { dateStyle: "medium", timeStyle: "medium" } : { hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
export function bytesRate(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  if (value < 1024) return `${Math.round(value)} B/s`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB/s`;
  return `${(value / 1024 ** 2).toFixed(2)} MB/s`;
}
export function signalQuality(dbm: number | null | undefined, lang: string): { pct: number; text: string; tone: Tone; label: string } {
  if (typeof dbm !== "number" || !Number.isFinite(dbm)) return { pct: 0, text: "—", tone: "idle", label: lang.startsWith("zh") ? "未知" : "Unknown" };
  const pct = Math.round(Math.max(0, Math.min(100, ((dbm + 113) / 63) * 100)));
  const label = dbm >= -65 ? ["优秀", "Excellent"] : dbm >= -85 ? ["良好", "Good"] : dbm >= -100 ? ["一般", "Fair"] : ["较弱", "Weak"];
  return { pct, text: `${dbm} dBm`, tone: dbm >= -85 ? "ok" : dbm >= -100 ? "warn" : "bad", label: label[pick(lang) === "zh" ? 0 : 1] };
}
export function normalizeSettingsCode(field: "language" | "theme" | "log_level" | "autostart_status", value: unknown): string {
  const c = code(value).toLowerCase().replace(/[_\-]/g, "");
  if (field === "language") return c === "enus" || c === "en" || c.startsWith("en") ? "en-US" : c === "zhtw" || c === "zhhant" || c === "zhhk" || c === "zhmo" ? "zh-TW" : "zh-CN";
  if (field === "theme") return c === "dark" ? "dark" : c === "light" ? "light" : "system";
  if (field === "log_level") return c === "debug" ? "debug" : c === "warn" || c === "warning" ? "warn" : c === "error" ? "error" : "info";
  return c;
}
export function asRecord(v: unknown): Record<string, unknown> | null { return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null; }
export function text(v: unknown, fallback = "—"): string { return v === null || v === undefined || v === "" ? fallback : typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : fallback; }
export function toArray(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
/** Readable names for the core action/tool vocabulary; unknown identifiers remain visible. */
export function actionLabel(value: unknown, lang: string): string {
  // Core actions are externally tagged records (EditApn { cid, apn }); read the variant, not its payload.
  const variant = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value as object)[0] : null;
  const key = (variant ?? code(value)).replace(/[\s_-]/g, "").toLowerCase(); const zh = pick(lang) === "zh";
  const names: Record<string, [string, string]> = {
    renewdhcp: ["更新 DHCP 租约", "Renew DHCP lease"], restartadapter: ["重启网络适配器", "Restart network adapter"],
    reenumeratedevice: ["重新枚举设备", "Re-enumerate USB device"], restartmodule: ["重启通信模组", "Restart modem"],
    editapn: ["修改 APN", "Edit APN"], setverifiedusbnetworkprofile: ["切换已验证的 USB 网络模式", "Set verified USB network profile"],
    togglehotspot: ["切换热点", "Toggle hotspot"], applydnsprofile: ["应用 DNS 配置", "Apply DNS profile"],
    probe_device_tools: ["探测全部只读项", "Probe all read-only items"], expert: ["专家指令", "Expert command"],
  };
  return names[key]?.[zh ? 0 : 1] ?? (code(value).replace(/_/g, " ") || (zh ? "未报告" : "Not reported"));
}
/** Format diagnostic/status symbols without exposing raw serde wrappers to the operator. */
export function diagnosticCode(value: unknown, lang: string): string {
  const raw = code(value);
  return actionLabel(raw, lang);
}
