/** Wire shapes mirrored from src-tauri/src/view.rs and bridge.rs. No IPC in this module. */
export type Lang = "zh-CN";
export type Theme = "system" | "light" | "dark";

export interface SettingsDto {
  revision: number;
  language: string;
  theme: string;
  autostart: boolean;
  start_minimized: boolean;
  active_probe: boolean;
  log_level: string;
  autostart_status?: string | { status?: string; [key: string]: unknown };
  /** clean | saving | failed:CODE */
  persistence?: string;
}
export type SettingsPatch = Partial<Pick<SettingsDto, "language" | "theme" | "autostart" | "start_minimized" | "active_probe" | "log_level">>;

export interface SmsItemDto {
  id: string;
  direction: "incoming" | "outgoing";
  sender: string;
  body: string;
  timestamp?: string | null;
  read?: boolean;
  storage: string;
  index: number;
  incomplete?: boolean;
  fragments: number;
  delete_ready: boolean;
}
export interface SmsViewDto {
  can_sync?: boolean;
  messages: SmsItemDto[];
  pending_refresh?: boolean;
  busy?: boolean;
  inbox?: SmsInboxDto | null;
  refresh_report?: unknown;
  read_report?: unknown;
  delete_report?: SmsDeleteReport | null;
  send_report?: SmsSendReport | null;
  send_busy?: boolean;
  /** Rust SmsReadPhase serialized as an externally tagged enum. */
  read_phase?: unknown;
  read_progress?: number;
  failure?: string | null;
}
export interface SmsInboxDto {
  message_count?: number;
  unread_count?: number;
  capacity?: unknown;
  status?: string;
  has_incomplete?: boolean;
  evicted?: unknown;
  last_synced_at?: unknown;
  last_synced_storage?: string | null;
}
export interface SmsSendFailure {
  code?: string | null;
  cms_code?: unknown;
  cme_code?: unknown;
  os_code?: unknown;
  submission_possible?: boolean;
}
/** Acceptance is never delivery: Submitted only means the modem accepted the request. */
export interface SmsSendReport {
  request_id?: unknown;
  phase?: string;
  active?: boolean;
  result?: string | null;
  failure?: SmsSendFailure | null;
}
export interface SmsDeleteReport {
  request_id?: unknown;
  total?: number;
  finished?: boolean;
  items?: { result?: string; code?: unknown }[];
}
export interface PlanDto {
  plan_id: string;
  summary: string;
  expires_in_secs: number;
  expires_at_unix_ms?: number;
  kind?: string;
}
export interface ReceiptDto {
  accepted: boolean;
  [key: string]: unknown;
}
export interface ToolViewDto {
  task: Record<string, unknown> | null;
  capabilities: Record<string, unknown>[] | Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  history: unknown;
  pending_expert: Record<string, unknown> | null;
  last_refusal: unknown;
  plans: unknown[];
  tool?: { task?: Record<string, unknown> | null; transport_busy?: boolean } | null;
}
export interface AppSnapshot {
  revision: number;
  observed_at: unknown;
  freshness: string;
  availability: unknown;
  hotspot: unknown;
  device: Record<string, unknown> | null;
  cellular: Record<string, unknown> | null;
  network: Record<string, unknown> | null;
  active_operation: Record<string, unknown> | null;
  issues: { code: unknown; severity: string; layer: string }[];
  /** Optional enriched data while old controller fields are being mapped. */
  metrics?: { down_bps?: number | null; up_bps?: number | null };
}
export interface SnapshotDto {
  demo?: boolean;
  rates_sampled_at?:number;
  checks?: {id:string;state:string;finished_at?:number}[];
  sim_epoch?: number;
  operation?: Record<string,unknown>;
  feedback?: {seq:number;message:string};
  module_network_check?: Record<string,unknown>;
  host_network?: Record<string,unknown>;
  snapshot: AppSnapshot;
  sms?: SmsViewDto;
  tools?: ToolViewDto;
  settings?: SettingsDto;
  feature_probe?: unknown;
}
export interface UpdateDto {
  status?: string;
  current_version: string;
  latest_version?: string | null;
  available?: boolean;
  release_url?: string | null;
  published_at?: string | null;
  notes?: string | null;
  message?: string | null;
  signature_verified?: boolean;
  auto_install?: boolean;
}
export interface ExportDto {
  path?: string | null;
  redacted?: boolean;
  message?: string | null;
  cancelled?: boolean;
  [key: string]: unknown;
}
export interface NativeError { code: string; message: string; }

/** Action names follow the real core; this UI only issues the reviewed subset. */
export type ActionRequest =
  | { kind: "refresh" }
  | { kind: "check_module_network" }
  | { kind: "inspect_host_network" }
  | { kind: "sms_refresh" | "sms_cancel_read" }
  | { kind: "sms_read_storage"; storage:string }
  | { kind: "run_tool_read"; id: string }
  | { kind: "probe_device_tools" }
  | { kind: "clear_tool_history" }
  | { kind: "dismiss_operation"; operation_id: string };

export interface Bridge {
  /** Demo is an explicit property of this transport, never inferred from content. */
  readonly demo: boolean;
  getSnapshot(): Promise<SnapshotDto>;
  getSettings(): Promise<SettingsDto>;
  applySettings(patch: SettingsPatch, expectedRevision: number): Promise<SettingsDto>;
  refresh(): Promise<ReceiptDto>;
  sendAction(action: ActionRequest): Promise<ReceiptDto>;
  prepareAction(request: Record<string, unknown>): Promise<PlanDto>;
  confirmAction(planId: string): Promise<ReceiptDto>;
  cancelPlan(planId: string): Promise<ReceiptDto>;
  prepareSmsSend(recipient: string, body: string): Promise<PlanDto>;
  confirmSmsSend(planId: string): Promise<ReceiptDto>;
  prepareSmsDelete(storage: string, index: number): Promise<PlanDto>;
  confirmSmsDelete(planId: string): Promise<ReceiptDto>;
  prepareExpertTool(line: string): Promise<PlanDto>;
  confirmExpertTool(planId: string): Promise<ReceiptDto>;
  checkUpdate(): Promise<UpdateDto>;
  openRelease?(url: string): Promise<ReceiptDto>;
  saveDiagnostics(): Promise<ExportDto>;
  exportPrivacy(): Promise<ExportDto>;
  subscribe(onSnapshot: (value: SnapshotDto) => void): Promise<() => void>;
}
