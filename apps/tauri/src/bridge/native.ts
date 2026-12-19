import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ActionRequest, Bridge, PlanDto, ReceiptDto, UpdateDto, ExportDto } from "./types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const cmd = <T>(name: string, args?: Record<string, unknown>) => invoke<T>(name, args);

/**
 * Only this transport touches invoke/listen. Errors propagate to the caller unchanged.
 * Tauri 2 maps Rust snake_case parameters to camelCase JS keys by default; command names
 * stay snake_case. Rust-side `#[tauri::command]` has no rename_all override.
 */
export const nativeBridge: Bridge = {
  demo: false,
  getSnapshot: () => cmd(...nativeEndpoints.getSnapshot()),
  getSettings: () => cmd(...nativeEndpoints.getSettings()),
  applySettings: (patch, expected_revision) => cmd(...nativeEndpoints.applySettings(patch, expected_revision)),
  refresh: () => cmd(...nativeEndpoints.refresh()),
  sendAction: (action) => cmd(...nativeEndpoints.sendAction(action)),
  prepareAction: (request) => cmd(...nativeEndpoints.prepareAction(request)),
  confirmAction: (plan_id) => cmd(...nativeEndpoints.confirmAction(plan_id)),
  cancelPlan: (plan_id) => cmd(...nativeEndpoints.cancelPlan(plan_id)),
  prepareSmsSend: (recipient, body) => cmd(...nativeEndpoints.prepareSmsSend(recipient, body)),
  confirmSmsSend: (plan_id) => cmd(...nativeEndpoints.confirmSmsSend(plan_id)),
  prepareSmsDelete: (storage, index) => cmd(...nativeEndpoints.prepareSmsDelete(storage, index)),
  confirmSmsDelete: (plan_id) => cmd(...nativeEndpoints.confirmSmsDelete(plan_id)),
  prepareExpertTool: (line) => cmd(...nativeEndpoints.prepareExpertTool(line)),
  confirmExpertTool: (plan_id) => cmd(...nativeEndpoints.confirmExpertTool(plan_id)),
  checkUpdate: () => cmd(...nativeEndpoints.checkUpdate()),
  openRelease: (url) => cmd(...nativeEndpoints.openRelease(url)),
  saveDiagnostics: () => cmd(...nativeEndpoints.saveDiagnostics()),
  exportPrivacy: () => cmd(...nativeEndpoints.exportPrivacy()),
  async subscribe(onSnapshot) {
    return listen<import("./types").SnapshotDto>("dji4g://snapshot", (event) => onSnapshot(event.payload));
  },
};

/** Builders shared by production transport and tests; no Tauri import in tests is required. */
export const nativeEndpoints = {
  getSnapshot: () => ["get_snapshot"] as const,
  getSettings: () => ["get_settings"] as const,
  applySettings: (patch: unknown, expected: number) => ["apply_settings", { patch, expectedRevision: expected }] as const,
  refresh: () => ["refresh"] as const,
  sendAction: (action: unknown) => ["send_action", { action }] as const,
  prepareAction: (request: unknown) => ["prepare_action", { request }] as const,
  confirmAction: (id: string) => ["confirm_action", { planId: id }] as const,
  cancelPlan: (id: string) => ["cancel_plan", { planId: id }] as const,
  prepareSmsSend: (recipient: string, body: string) => ["prepare_sms_send", { recipient, body }] as const,
  confirmSmsSend: (id: string) => ["confirm_sms_send", { planId: id }] as const,
  prepareSmsDelete: (storage: string, index: number) => ["prepare_sms_delete", { storage, index }] as const,
  confirmSmsDelete: (id: string) => ["confirm_sms_delete", { planId: id }] as const,
  prepareExpertTool: (line: string) => ["prepare_expert_tool", { line }] as const,
  confirmExpertTool: (id: string) => ["confirm_expert_tool", { planId: id }] as const,
  checkUpdate: () => ["check_update"] as const,
  openRelease: (url: string) => ["open_release", { url }] as const,
  saveDiagnostics: () => ["save_diagnostics"] as const,
  exportPrivacy: () => ["export_privacy"] as const,
};

/** Normalize both rejected Error objects and Tauri serde error values. */
export function errorInfo(error: unknown): { code: string; message: string } {
  if (typeof error === "string") return { code: "NATIVE_ERROR", message: error };
  if (error && typeof error === "object") {
    const o = error as Record<string, unknown>;
    if (typeof o.message === "string") return { code: typeof o.code === "string" ? o.code : "NATIVE_ERROR", message: o.message };
    if (typeof o.code === "string") return { code: o.code, message: "操作未完成，请稍后重试。" };
  }
  return { code: "UNKNOWN_ERROR", message: "操作未完成，请稍后重试。" };
}

export type { ActionRequest, Bridge, PlanDto, ReceiptDto, UpdateDto, ExportDto };
