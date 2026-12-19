import type { AppSnapshot, SnapshotDto, SettingsDto, Bridge, PlanDto, SmsItemDto, ActionRequest, SmsSendReport, SmsDeleteReport } from "../bridge/types";

export const demoSettings: SettingsDto = {
  revision: 7, language: "zh-CN", theme: "system", autostart: false,
  start_minimized: false, active_probe: true, log_level: "info", autostart_status: "Disabled",
};

export const demoMessages: SmsItemDto[] = [
  { id: "demo-1", direction: "incoming", sender: "10086", body: "【演示】您本月国内通用流量已使用 3.42 GB，套餐剩余流量 8.58 GB。回复 CXLL 查询最新用量。", timestamp: "2026-12-19T19:42:00+08:00", read: false, storage: "SM", index: 12, fragments: 1, delete_ready: true },
  { id: "demo-2", direction: "incoming", sender: "95588", body: "【演示】验证码 482913，用于本次网络测试登录，5 分钟内有效。请勿向他人透露。", timestamp: "2026-12-19T16:15:00+08:00", read: true, storage: "SM", index: 11, fragments: 1, delete_ready: true },
  { id: "demo-3", direction: "outgoing", sender: "10086", body: "CXLL", timestamp: "2026-12-19T16:10:00+08:00", read: true, storage: "ME", index: 7, fragments: 1, delete_ready: true },
  { id: "demo-4", direction: "incoming", sender: "10010", body: "【演示】飞控联调窗口已调整，请于明日 10:00 前确认设备供電与 SIM 卡状态。", timestamp: "2026-12-18T21:07:00+08:00", read: true, storage: "SM", index: 10, fragments: 1, delete_ready: true },
];
export const demoApp: AppSnapshot = {
  revision: 7, observed_at: new Date().toISOString(), freshness: "Fresh",
  availability: { Limited: "ReadOnlyModule" }, hotspot: "Off",
  device: { epoch: 1, identity: { container_id: "DEMO", device_instance_id: "DEMO\\USB\\VID_2C7C&PID_0125", vid: 0x2c7c, pid: 0x0125 }, problem_code: null, at_port: "COM7", adapter_id: "以太网 4（演示）" },
  cellular: { sim: "Ready", registration: "RegisteredHome", attached: "Attached", carrier: "中国移动 · DEMO", radio_access_technology: "LTE", signal_rssi_dbm: -67, apn: "cmnet", pdp_address: "10.42.18.207", pdp_state: "Active", firmware: "DEMO_R01", temperature_celsius: 38,
    serving_cell: { state: "CONNECT", rat: "LTE", duplex: "FDD", mcc: "460", mnc: "00", cell_id: 2883714, pci: 142, earfcn: 1850, band: 3, ul_mhz: 20, dl_mhz: 20, tac: 37621, rsrp_dbm: -88, rsrq_db: -9, rssi_dbm: -61 },
    sim_identity: { iccid_masked: "8986…••••0123" } },
  network: { adapter_id: "以太网 4（演示）", addresses: ["192.168.42.28/24"], gateways: ["192.168.42.1"], dns_servers: ["211.136.17.107", "211.136.20.200"], adapter_state: "UsableAddressAndRoute", bound_public: "Succeeded", bound_dns: "Succeeded", protocol_coverage: "AllRequiredFamilies", system_default_route: "VpnOrTun", down_bytes_per_sec: 3860, up_bytes_per_sec: 472 },
  active_operation: null, issues: [{ code: "READ_ONLY_MODULE", severity: "Info", layer: "Device" }], metrics: { down_bps: 3860, up_bps: 472 },
};
const demoCapabilities = [
  { id: "attention", status: "supported", outcome: "ok", value: "OK" },
  { id: "manufacturer", status: "supported", outcome: "ok", value: "Quectel" },
  { id: "model", status: "supported", outcome: "ok", value: "DEMO" },
  { id: "signal_quality", status: "supported", outcome: "ok", value: "-67 dBm" },
  { id: "usb_net", status: "supported", outcome: "ok", value: "NDIS" },
  { id: "temperature", status: "supported", outcome: "ok", value: "38 °C" },
  { id: "operator", status: "supported", outcome: "ok", value: "中国移动 · DEMO" },
];
const initialHistory = [
  { id: "h1", operation: "attention", outcome: "ok", finished_at: "2026-12-19T19:40:12+08:00", duration_ms: 124 },
  { id: "h2", operation: "temperature", outcome: "ok", finished_at: "2026-12-19T19:40:13+08:00", duration_ms: 87 },
];

/** Browser-only fixture. No network, hardware, filesystem, or persistent state access. */
export function createDemoBridge(): Bridge {
  let settings = { ...demoSettings };
  let app: AppSnapshot = structuredClone(demoApp);
  let messages = structuredClone(demoMessages);
  let history = structuredClone(initialHistory);
  let report: SmsSendReport | null = null;
  let deletedReport: SmsDeleteReport | null = null;
  let plans = new Map<string, { kind: string; summary: string; storage?: string; index?: number; recipient?: string; body?: string; line?: string }>();
  const listeners = new Set<(v: SnapshotDto) => void>();
  let pendingExpert: { id: string; command: string; expires_in_secs: number } | null = null;
  let seq = app.revision;
  const emit = () => { app = { ...app, revision: ++seq, observed_at: new Date().toISOString() }; for (const l of listeners) l(snapshot()); };
  const snapshot = (): SnapshotDto => ({ demo: true, snapshot: app, sms: { messages, pending_refresh: false, send_report: report, delete_report: deletedReport, send_busy: report?.active === true }, settings: { ...settings }, tools: { task: null, capabilities: pendingExpert ? null : demoCapabilities, profile: { observed_at: app.observed_at }, history, pending_expert: pendingExpert, last_refusal: null, plans: [] } });
  const brief = (ms = 260) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const plan = (kind: string, summary: string, extra: Partial<NonNullable<ReturnType<typeof plans.get>>> = {}): PlanDto => {
    const plan_id = `demo-plan-${++seq}`;
    plans.set(plan_id, { kind, summary, ...extra });
    return { plan_id, summary, expires_in_secs: 60 };
  };
  return {
    demo: true,
    async getSnapshot() { return snapshot(); },
    async getSettings() { return { ...settings }; },
    async applySettings(patch, expected_revision) {
      if (expected_revision !== settings.revision) throw { code: "SETTING_REVISION", message: "配置已在别处更新，请重新确认。" };
      settings = { ...settings, ...patch, revision: settings.revision + 1 };
      return { ...settings };
    },
    async refresh() { emit(); return { accepted: true }; },
    async sendAction(action: ActionRequest) {
      if (action.kind === "refresh" || action.kind === "check_module_network" || action.kind === "inspect_host_network") { getAction(action); return { accepted: true }; }
      if (action.kind === "sms_refresh") { setTimeout(emit, 250); return { accepted: true }; }
      if (action.kind === "run_tool_read" || action.kind === "probe_device_tools") { setTimeout(emit, 250); return { accepted: true }; }
      if (action.kind === "clear_tool_history") { history = []; emit(); return { accepted: true }; }
      throw { code: "DEMO_LIMIT", message: "演示模式仅模拟此操作。" };
    },
    async prepareAction(request) { return plan("action", `演示计划 · ${String(request.action ?? "设备操作")}，不改动任何设备。`); },
    async confirmAction(id) { const p = plans.get(id); if (!p) throw { code: "PLAN_INVALID", message: "计划已过期或已失效。" }; plans.delete(id); return { accepted: true }; },
    async cancelPlan(id) { if (pendingExpert?.id === id) pendingExpert = null; else if (!plans.delete(id)) throw { code: "PLAN_NOT_FOUND", message: "没有可取消的计划。" }; return { accepted: true }; },
    async prepareSmsSend(recipient, body) { if (!recipient.trim() || !body.trim()) throw { code: "INVALID_INPUT", message: "请填写收件人和短信正文。" }; return plan("sms_send", `演示 · 向 ${recipient} 发送「${body.slice(0, 48)}」`, { recipient, body }); },
    async confirmSmsSend(id) { const p = plans.get(id); if (!p || p.kind !== "sms_send") throw { code: "PLAN_INVALID", message: "发送计划已失效，请重新申请。" }; plans.delete(id); const n = messages.length; const requestId = `demo-req-${++seq}`; report = { request_id: requestId, phase: "queued", active: true, result: null }; emit(); setTimeout(() => { report = { request_id: requestId, phase: "waiting_for_result", active: true, result: null }; emit(); }, 140); setTimeout(() => { messages = [{ id: `demo-out-${++seq}`, direction: "outgoing", sender: p.recipient!, body: p.body!, timestamp: new Date().toISOString(), read: true, storage: "ME", index: n, fragments: 1, delete_ready: false }, ...messages]; report = { request_id: requestId, phase: "finished", active: false, result: "submitted" }; emit(); }, 350); return { accepted: true }; },
    async prepareSmsDelete(storage, index) { const msg = messages.find(m => m.storage === storage && m.index === index); if (!msg) throw { code: "SMS_NOT_FOUND", message: "该短信已不存在。" }; return plan("sms_delete", `演示 · 从 ${storage} 存储删除来自 ${msg.sender} 的这条短信。删除后不可恢复。`, { storage, index }); },
    async confirmSmsDelete(id) { const p = plans.get(id); if (!p || p.kind !== "sms_delete") throw { code: "PLAN_INVALID", message: "删除计划已失效，请重新确认。" }; plans.delete(id); deletedReport = { request_id: `demo-del-${++seq}`, total: 1, finished: false, items: [] }; emit(); setTimeout(() => { const exists = messages.some(m => m.storage === p.storage && m.index === p.index); messages = messages.filter(m => !(m.storage === p.storage && m.index === p.index)); deletedReport = { request_id: deletedReport?.request_id, total: 1, finished: true, items: [{ result: exists ? "deleted" : "not_attempted", code: exists ? null : "SMS_NOT_FOUND" }] }; emit(); }, 350); return { accepted: true }; },
    async prepareExpertTool(line) { if (!line.trim()) throw { code: "INVALID_INPUT", message: "请输入指令。" }; const id = `demo-expert-${++seq}`; pendingExpert = { id, command: line, expires_in_secs: 60 }; return { plan_id: id, summary: `演示 · 专家工具指令：${line}`, expires_in_secs: 60 }; },
    async confirmExpertTool(id) { if (!pendingExpert || pendingExpert.id !== id) throw { code: "PLAN_INVALID", message: "专家计划已失效。" }; pendingExpert = null; return { accepted: true }; },
    async checkUpdate() { await brief(350); return { current_version: "0.2.0", latest_version: "0.2.0", available: false, release_url: "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/latest", message: "当前已是最新版本。" }; },
    async openRelease(url) { window.open(url, "_blank", "noopener,noreferrer"); return { accepted: true }; },
    async saveDiagnostics() { await brief(); return { path: "演示路径 · 未写入磁盘", redacted: true, cancelled: false, message: "演示报告仅在内存生成，未保存到本机。" }; },
    async exportPrivacy() { await brief(); return { path: "演示路径 · 未写入磁盘", redacted: true, cancelled: false, message: "演示导出仅用于预览，未保存到本机。" }; },
    async subscribe(onSnapshot) { listeners.add(onSnapshot); return () => { listeners.delete(onSnapshot); }; },
  };
  function getAction(action: ActionRequest) {
    void action;
    setTimeout(emit, 260);
  }
}
