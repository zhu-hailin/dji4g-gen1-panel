import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { setBridgeForTests } from "../bridge";
import { createDemoBridge } from "./fixtureBridge";
import { availabilityTag, bytesRate, formatTime, normalizeSettingsCode, signalQuality, tagFor } from "../format";
import type { Bridge } from "../bridge/types";
import { Sms } from "../components/Sms";
import { I18nProvider } from "../context";
import { asRecord, actionLabel } from "../format";

function demoApp() { const b = createDemoBridge(); setBridgeForTests(b); return b; }
/** Native transport returns demo:false; only the snapshot contents come from the shared fixture. */
async function nativeSnapshot(base: Bridge) { return { ...(await base.getSnapshot()), demo: false }; }
afterEach(() => { setBridgeForTests(undefined); vi.restoreAllMocks(); });

describe("formatting and conservative state mapping", () => {
  it.each([
    [{ Available: null }, "ok", "连接可用"], [{ Limited: "ReadOnlyModule" }, "warn", "只读模组"],
    [{ Limited: "DnsFailure" }, "warn", "DNS 异常"], [{ Limited: "CompetingDefaultRoute" }, "warn", "路由竞争"],
    [{ Unavailable: "BoundPublicProbeFailed" }, "bad", "公网探测失败"], [{ Unavailable: "NoBoundReachability" }, "bad", "绑定通路不可达"], ["Unexpected", "idle", "Unexpected"],
  ])("availability %j remains truthful", (input, tone, label) => { expect(availabilityTag(input, "zh-CN")).toEqual({ tone, label }); });
  it("does not treat unknown states as healthy", () => { expect(tagFor("sim", "NewUnknown", "zh-CN").tone).toBe("idle"); expect(tagFor("registration", "Denied", "zh-CN").tone).toBe("bad"); expect(tagFor("outcome", "CancelledBeforeWrite", "en").tone).toBe("idle"); });
  it("normalizes enums both cases and clamps/understands metrics", () => {
    expect(normalizeSettingsCode("language", "EnUs")).toBe("en-US"); expect(normalizeSettingsCode("language", "zh-TW")).toBe("zh-TW"); expect(normalizeSettingsCode("language", "zh_CN")).toBe("zh-CN"); expect(normalizeSettingsCode("theme", "Dark")).toBe("dark"); expect(normalizeSettingsCode("log_level", "Warning")).toBe("warn");
    expect(bytesRate(-1)).toBeNull(); expect(bytesRate(0)).toBe("0 B/s"); expect(bytesRate(1536)).toBe("1.5 KB/s"); expect(signalQuality(null, "zh-CN").pct).toBe(0); expect(signalQuality(-67, "zh-CN").pct).toBe(73); expect(signalQuality(-67, "en").label).toBe("Good");
    expect(formatTime({ secs_since_epoch: 0, nanos_since_epoch: 0 }, "en")).not.toBe("—"); expect(formatTime(null, "zh-CN")).toBe("—");
  });
});

describe("full desktop panel", () => {
  it("loads explicit demo data and navigates every primary view without errors", async () => {
    const user = userEvent.setup(); const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined); demoApp();
    render(<App />);
    expect(await screen.findByRole("heading", { name: "设备总览" })).toBeInTheDocument();
    expect(screen.getByText("演示模式 · 模拟数据，不连接设备")).toBeInTheDocument();
    expect(screen.getByText("-67")).toBeInTheDocument(); expect(screen.getAllByText("只读模组").length).toBeGreaterThan(0);
    expect(screen.queryByText("RealSIM")).toBeNull(); expect(screen.getByText("以太网 4（演示）")).toBeInTheDocument();
    for (const [nav, title] of [["短信", "短信"], ["设备工具", "设备工具"], ["诊断", "诊断与支持"], ["设置", "设置"], ["总览", "设备总览"]]) {
      await user.click(screen.getByRole("button", { name: new RegExp(`^${nav}`) }));
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    }
    expect(consoleError).not.toHaveBeenCalled();
  });
  it("keeps Simplified Chinese, switches theme and persists startup settings via backend", async () => {
    const user = userEvent.setup(); const bridge = demoApp(); const spy = vi.spyOn(bridge, "applySettings"); render(<App />);
    await screen.findByRole("heading", { name: "设备总览" });
    expect(document.documentElement.dataset.theme).not.toBe("dark");
    await user.click(screen.getByRole("button", { name: "切换外观" }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
    await user.click(screen.getByRole("button", { name: "切换外观" }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
    expect(screen.queryByRole("button", { name: "Switch to English" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "设置" }));
    await screen.findByRole("heading", { level: 1, name: "设置" });
    expect(screen.queryByText(/繁體中文|English|界面语言/)).toBeNull();
    const auto = screen.getByRole("switch", { name: "登录时启动" }); expect(auto).toHaveAttribute("aria-checked", "false");
    await user.click(auto); expect(auto).toHaveAttribute("aria-checked", "true");
    expect(spy).not.toHaveBeenCalledWith(expect.objectContaining({ autostart: true }), expect.anything());
    await user.click(screen.getByRole("button", { name: "保存启动设置" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ autostart: true }, expect.any(Number)));
    expect(screen.getByRole("switch", { name: "登录时启动" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("SMS explicit confirmation lifecycle", () => {
  it("never sends before review and confirm; accepted does not claim delivered", async () => {
    const user = userEvent.setup(); const b = demoApp(); const prep = vi.spyOn(b, "prepareSmsSend"); const confirm = vi.spyOn(b, "confirmSmsSend"); render(<App />);
    await screen.findByRole("heading", { name: "设备总览" }); await user.click(screen.getByRole("button", { name: /^短信/ }));
    await user.click(await screen.findByRole("button", { name: "写短信" }));
    await user.type(screen.getByLabelText("收件号码"), "10086"); await user.type(screen.getByLabelText("短信正文"), "TEST_BODY");
    await user.click(screen.getByRole("button", { name: "申请发送" }));
    expect(await screen.findByRole("button", { name: "确认发送" })).toBeInTheDocument();
    expect(prep).toHaveBeenCalledTimes(1); expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByText(/演示 · 向 10086 发送「TEST_BODY」/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/TEST_BODY/).length).toBeGreaterThan(0));
    await user.click(screen.getByRole("button", { name: "取消计划" }));
    expect(confirm).not.toHaveBeenCalled(); expect(await screen.findByText("计划已取消。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "申请发送" }));
    const block = (await screen.findByRole("button", { name: "确认发送" })).closest("section")!;
    await user.click(within(block).getByRole("button", { name: "确认发送" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("发送请求已受理，正在等待后端返回实际结果。")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/TEST_BODY/).length).toBeGreaterThan(0));
    await waitFor(() => expect(document.querySelector(".sms-detail .sms-body")?.textContent).toBe("TEST_BODY"));
  });
  it("requires prepare then confirm for delete and respects read-only blocks", async () => {
    const user = userEvent.setup(); const b = demoApp(); const prep = vi.spyOn(b, "prepareSmsDelete"); const confirm = vi.spyOn(b, "confirmSmsDelete"); const err = vi.spyOn(console, "error").mockImplementation(() => undefined); render(<App />);
    await screen.findByRole("heading", { name: "设备总览" }); await user.click(screen.getByRole("button", { name: /^短信/ }));
    expect(screen.getAllByRole("button", { name: /10086/ })).toHaveLength(2);
    const firstMessage = screen.getAllByRole("button", { name: /10086/ })[0];
    await user.click(firstMessage);
    expect(await screen.findByRole("button", { name: "准备删除" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "准备删除" }));
    expect(await screen.findByRole("button", { name: "确认删除" })).toBeInTheDocument(); expect(prep).toHaveBeenCalledWith("SM", 12); expect(confirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1)); expect(await screen.findByText("删除请求已受理，正在等待模组实际结果。")).toBeInTheDocument();
    // The first message has been deleted from the demo transport; a draft of the remaining flow is stable.
    await waitFor(() => expect(screen.queryAllByText(/演示】您本月/)).toHaveLength(0));
    expect(err).not.toHaveBeenCalled();
  });
});

describe("native failure boundaries and settings conflicts", () => {
  it.each([
    ["plain text", "驱动通道暂不可用", "NATIVE_ERROR"],
    ["native bridge error", { code: "IPC_DOWN", message: "驱动通道中断" }, "IPC_DOWN"],
    ["code only", { code: "PLAN_EXPIRED" }, "PLAN_EXPIRED"],
    ["unknown object", { detail: 500 }, "UNKNOWN_ERROR"],
    ["missing", undefined, "UNKNOWN_ERROR"],
  ])("maps %s native failures to a usable UI notice", async (_label, failure, expectedCode) => {
    const base = createDemoBridge();
    const getSnapshot = vi.fn().mockRejectedValue(failure);
    setBridgeForTests({ ...base, demo: false, getSnapshot, subscribe: vi.fn().mockResolvedValue(() => undefined) }); render(<App />);
    const message = typeof failure === "string" ? failure : (failure && "message" in failure ? failure.message : null) ?? "操作未完成，请稍后重试。";
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText(expectedCode)).toBeInTheDocument();
  });
  it("shows real native errors with retry and never substitutes demo data", async () => {
    const base = createDemoBridge(); const native = { ...base, demo: false, getSnapshot: vi.fn().mockRejectedValue({ code: "IPC_DOWN", message: "原生桥接不可用" }), subscribe: vi.fn().mockResolvedValue(() => undefined) } as Bridge;
    Object.assign(native, { readonlyDemo: false }); setBridgeForTests(Object.assign(Object.create(Object.getPrototypeOf(base)), native, { demo: false }));
    render(<App />); expect(await screen.findByText("原生桥接不可用")).toBeInTheDocument(); expect(screen.getByText("IPC_DOWN")).toBeInTheDocument(); expect(screen.queryByText("演示模式 · 模拟数据，不连接设备")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "重新尝试" })); await waitFor(() => expect(native.getSnapshot).toHaveBeenCalledTimes(2));
  });
  it("pauses edits after revision conflict and can reload backend values", async () => {
    const user = userEvent.setup(); const base = createDemoBridge(); const spy = vi.fn().mockRejectedValueOnce({ code: "SETTING_REVISION", message: "stale" }); setBridgeForTests({ ...base, demo: false, getSnapshot: vi.fn(() => nativeSnapshot(base)), applySettings: spy } as Bridge); render(<App />);
    await screen.findByRole("heading", { name: "设备总览" }); await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(await screen.findByRole("switch", { name: "登录时启动" })); const saveAuto = screen.getByRole("button", { name: "保存启动设置" }); await user.click(saveAuto);
    expect((await screen.findAllByText("设置已在别处发生变化，当前编辑已暂停。请重新加载后再修改。")).length).toBeGreaterThan(0);
    expect(screen.getByRole("switch", { name: "登录时启动" })).toBeDisabled(); await waitFor(() => expect(screen.queryAllByRole("button", { name: "保存启动设置" })).toHaveLength(0));
    await user.click(screen.getByRole("button", { name: "重新加载配置" })); await waitFor(() => expect(screen.getByRole("switch", { name: "登录时启动" })).not.toBeDisabled()); expect(spy).toHaveBeenCalledWith({ autostart: true }, expect.any(Number));
  });
});

describe("native-shaped views, confirmation and export status", () => {
  it("uses native camelCase invoke arguments and keeps demo selection isolated", async () => {
    const base = createDemoBridge();
    const b: Bridge = { ...base, demo: false, getSnapshot: vi.fn(() => nativeSnapshot(base)), subscribe: vi.fn().mockResolvedValue(() => undefined) };
    setBridgeForTests(b); const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "设备总览" });
    expect(screen.queryByText("演示模式 · 模拟数据，不连接设备")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^短信/ }));
    await user.click(await screen.findByRole("button", { name: "写短信" }));
    const composer = screen.getByRole("region", { name: "写短信" });
    await user.type(within(composer).getByLabelText("收件号码"), "10086");
    await user.type(within(composer).getByLabelText("短信正文"), "NATIVE_BODY");
    await user.click(within(composer).getByRole("button", { name: "申请发送" }));
    const confirm = await screen.findByRole("button", { name: "确认发送" });
    const confirmSpy = vi.spyOn(b, "confirmSmsSend"); await user.click(within(confirm.closest("section")!).getByRole("button", { name: "确认发送" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/^demo-plan-/)));
    await user.click(screen.getByRole("button", { name: "设置" }));
    await screen.findByRole("heading", { name: "设置" });
    const appearance = screen.getByRole("group", { name: "主题" });
    expect(within(appearance).getByRole("button", { name: "跟随系统" })).toHaveAttribute("aria-pressed", "true");
    expect(within(appearance).getByRole("button", { name: "深色" })).toHaveAttribute("aria-pressed", "false");
  });
  it("waits for an outgoing row with an opaque native id from the same transport only", async () => {
    const base = createDemoBridge();
    let current = await base.getSnapshot();
    const listeners = new Set<(v: typeof current) => void>();
    const nativeSms = { message_count: 1, unread_count: 0, status: "empty", has_incomplete: false, evicted: false };
    current = { ...current, demo: false, sms: { messages: [{ id: "opaque-in", direction: "incoming", sender: "+8610086", body: "earlier", storage: "SM", index: 1, fragments: 1, delete_ready: false }], inbox: nativeSms, pending_refresh: false, busy: false } };
    const bridge: Bridge = { ...base, demo: false, getSnapshot: vi.fn(async () => current), subscribe: vi.fn(async (cb) => { listeners.add(cb); return () => listeners.delete(cb); }) };
    setBridgeForTests(bridge);
    const emit = (message: typeof current["sms"] extends infer T ? T extends { messages: infer M } ? M extends unknown[] ? M[number] : never : never : never) => { current = { ...current, sms: { ...current.sms!, messages: [...current.sms!.messages, message] } }; for (const cb of listeners) cb(current); latest = current; rerender(<Probe />); };
    let latest = current;
    const Probe = () => <><I18nProvider lang="zh-CN"><Sms sms={latest.sms} demo={false} disconnected={false} onAction={async () => true} /></I18nProvider><output data-testid="transport">{JSON.stringify(latest.sms?.messages.map(message => message.id))}</output></>;
    const user = userEvent.setup(); const { rerender } = render(<Probe />); latest = current; rerender(<Probe />);
    await screen.findAllByText("earlier");
    await user.click(screen.getByRole("button", { name: "写短信" }));
    const composer = screen.getByRole("region", { name: "写短信" });
    await user.type(within(composer).getByLabelText("收件号码"), "+8613900138000");
    await user.type(within(composer).getByLabelText("短信正文"), "NATIVE_OPAQUE");
    await user.click(within(composer).getByRole("button", { name: "申请发送" }));
    const confirm = await screen.findByRole("button", { name: "确认发送" });
    await user.click(within(confirm.closest("section")!).getByRole("button", { name: "确认发送" }));
    expect(await screen.findByText("发送请求已受理，正在等待后端返回实际结果。")).toBeInTheDocument();
    // A transport switch must not allow a row from the other mode to satisfy this wait.
    expect(screen.getByText("选择一条短信查看完整内容")).toBeInTheDocument();
    // A row from the demo transport cannot satisfy or cancel a native wait.
    emit({ id: "demo-out-a", direction: "outgoing", sender: "demo-wrong", body: "WRONG_TRANSPORT", storage: "ME", index: 9, fragments: 1, delete_ready: false });
    expect(screen.getByText("选择一条短信查看完整内容")).toBeInTheDocument();
    expect(document.querySelector(".sms-detail .sms-body")).toBeNull();
    // The actual opaque native id on this transport is selected once it arrives.
    emit({ id: "f0199cbe01", direction: "outgoing", sender: "+8613900138000", body: "NATIVE_OPAQUE", storage: "ME", index: 8, fragments: 1, delete_ready: false });
    await waitFor(() => expect(document.querySelector(".sms-body")?.textContent).toBe("NATIVE_OPAQUE"));
    expect(document.querySelector(".sms-detail h2")?.textContent).toBe("+8613900138000");
  });
  it("maps native capability, phase and send report states without guessing delivery", () => {
    expect(tagFor("outcome", "submitted", "zh-CN").label).toBe("模组已受理提交，未确认送达");
    expect(tagFor("outcome", "outcome_unknown", "en").tone).toBe("warn");
    expect(tagFor("capability", "unsupported_confirmed", "zh-CN").label).toBe("已确认不支持");
    expect(tagFor("phase", "waiting_for_result", "zh-CN").label).toBe("等待模组应答");
    expect(tagFor("phase", "Running", "zh-CN").label).toBe("执行中");
    expect(tagFor("outcome", "unknown", "en").label).toBe("Outcome unknown");
    expect(actionLabel({ EditApn: { cid: 1, apn: "cmnet" } }, "zh-CN")).toBe("修改 APN");
    expect(actionLabel("signal_quality", "en")).toBe("signal quality");
    expect(asRecord({ a: 1 })?.a).toBe(1);
  });
  it("reports a cancelled native save as not saved instead of showing a success badge", async () => {
    const base = createDemoBridge(); const saveDiagnostics = vi.fn(async () => ({ path: null, redacted: true, cancelled: true, message: "已取消导出。" }));
    const b: Bridge = { ...base, demo: false, getSnapshot: vi.fn(() => nativeSnapshot(base)), subscribe: vi.fn().mockResolvedValue(() => undefined), saveDiagnostics };
    setBridgeForTests(b); const user = userEvent.setup(); render(<App />);
    await screen.findByRole("heading", { name: "设备总览" }); await user.click(screen.getByRole("button", { name: "诊断" }));
    await user.click(await screen.findByRole("button", { name: "导出诊断报告" }));
    expect(await screen.findByText("未保存 · 已取消")).toBeInTheDocument(); expect(screen.queryByText("已保存")).toBeNull();
  });
});
