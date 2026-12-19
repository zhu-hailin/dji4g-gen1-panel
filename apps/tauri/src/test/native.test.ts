import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../bridge/native";

afterEach(() => { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; });

describe("native Tauri IPC contract", () => {
  it("sends snake_case command names and camelCase Tauri argument keys", async () => {
    const invoke = vi.fn().mockResolvedValue({ accepted: true, plan_id: "91" });
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke, transformCallback: vi.fn().mockReturnValue(1), unlisten: vi.fn(), metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } } },
    });
    const listeners = new Map<number, (event: { payload: unknown }) => void>();
    const anyWindow = window as unknown as { __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown; __TAURI_INTERNALS__: Record<string, unknown> };
    anyWindow.__TAURI_INTERNALS__.transformCallback = (callback: (event: { payload: unknown }) => void, once?: boolean) => {
      const id = listeners.size + 1;
      listeners.set(id, (event) => { callback(event); if (once) listeners.delete(id); });
      return id;
    };
    const revision = 13;
    const patch = { theme: "dark" };
    expect(await nativeBridge.getSnapshot()).toMatchObject({ accepted: true });
    expect(invoke).toHaveBeenLastCalledWith("get_snapshot", {}, undefined);
    await nativeBridge.getSettings();
    expect(invoke).toHaveBeenLastCalledWith("get_settings", {}, undefined);
    await nativeBridge.applySettings(patch, revision);
    expect(invoke).toHaveBeenLastCalledWith("apply_settings", { patch, expectedRevision: revision }, undefined);
    const action = { kind: "check_module_network" } as const;
    await nativeBridge.sendAction(action);
    expect(invoke).toHaveBeenLastCalledWith("send_action", { action }, undefined);
    const request = { action: "edit_apn", cid: 1, apn: "cmnet" };
    await nativeBridge.prepareAction(request);
    expect(invoke).toHaveBeenLastCalledWith("prepare_action", { request }, undefined);
    for (const [path, command] of [
      [nativeBridge.confirmAction, "confirm_action"], [nativeBridge.cancelPlan, "cancel_plan"],
      [nativeBridge.confirmSmsSend, "confirm_sms_send"], [nativeBridge.confirmSmsDelete, "confirm_sms_delete"],
      [nativeBridge.confirmExpertTool, "confirm_expert_tool"],
    ] as const) {
      await path("opaque-plan-91");
      expect(invoke).toHaveBeenLastCalledWith(command, { planId: "opaque-plan-91" }, undefined);
    }
    await nativeBridge.prepareSmsSend("10086", "BODY");
    expect(invoke).toHaveBeenLastCalledWith("prepare_sms_send", { recipient: "10086", body: "BODY" }, undefined);
    await nativeBridge.prepareSmsDelete("SM", 12);
    expect(invoke).toHaveBeenLastCalledWith("prepare_sms_delete", { storage: "SM", index: 12 }, undefined);
    await nativeBridge.prepareExpertTool("AT");
    expect(invoke).toHaveBeenLastCalledWith("prepare_expert_tool", { line: "AT" }, undefined);
    await nativeBridge.refresh();
    expect(invoke).toHaveBeenLastCalledWith("refresh", {}, undefined);
    await nativeBridge.checkUpdate();
    expect(invoke).toHaveBeenLastCalledWith("check_update", {}, undefined);
    const release = "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/tag/v0.2.1";
    await nativeBridge.openRelease?.(release);
    expect(invoke).toHaveBeenLastCalledWith("open_release", { url: release }, undefined);
    await nativeBridge.saveDiagnostics();
    expect(invoke).toHaveBeenLastCalledWith("save_diagnostics", {}, undefined);
    await nativeBridge.exportPrivacy();
    expect(invoke).toHaveBeenLastCalledWith("export_privacy", {}, undefined);
  });

  it("subscribes to native snapshots without leaking an unlisten function", async () => {
    const calls: unknown[] = [];
    let callbackId = 0;
    const listeners = new Map<number, (event: { payload: unknown }) => void>();
    const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => { calls.push([command, args]); return 17; });
    const unregisterListener = vi.fn();
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {
        invoke,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: (callback: (event: { payload: unknown }) => void) => { callbackId += 1; listeners.set(callbackId, callback); return callbackId; },
      },
    });
    Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener } });
    const seen: unknown[] = [];
    const stop = await nativeBridge.subscribe((value) => seen.push(value));
    expect(calls[0]).toEqual(["plugin:event|listen", { event: "dji4g://snapshot", target: { kind: "Any" }, handler: 1 }]);
    listeners.get(1)?.({ payload: { revision: 8 } });
    expect(seen).toEqual([{ revision: 8 }]);
    stop();
    expect(calls[1]).toEqual(["plugin:event|unlisten", { event: "dji4g://snapshot", eventId: 17 }]);
    expect(unregisterListener).toHaveBeenCalledWith("dji4g://snapshot", 17);
  });
});

afterEach(() => { delete (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__; });
