import { render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,it,expect,vi } from "vitest";
import {App} from "../App";
import {getBridge,setBridgeForTests} from "../bridge";
import {createDemoBridge} from "./fixtureBridge";
import {sample} from "../components/Radio";

afterEach(()=>setBridgeForTests(undefined));
it("never chooses simulated hardware in the browser",()=>expect(getBridge().demo).toBe(false));
it("uses the SMS command, including automatic sync, and never sends the balance draft",async()=>{
  const b=createDemoBridge(),snap=await b.getSnapshot(),sendAction=vi.fn(async()=>({accepted:true}));
  const send=vi.spyOn(b,"confirmSmsSend");
  setBridgeForTests({...b,sendAction,getSnapshot:async()=>({...snap,sms:{messages:[],can_sync:true}})});
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole("button",{name:/^短信/}));
  await waitFor(()=>expect(sendAction).toHaveBeenCalledWith({kind:"sms_refresh"}));
  sendAction.mockClear();
  await user.click(screen.getByRole("button",{name:"同步短信"}));
  expect(sendAction).toHaveBeenCalledWith({kind:"sms_refresh"});
  await user.selectOptions(screen.getByLabelText("短信存储"),"SM");
  expect(sendAction).toHaveBeenCalledWith({kind:"sms_read_storage",storage:"SM"});
  await user.selectOptions(screen.getByLabelText("查询话费"),"10086/YE");
  expect(screen.getByLabelText("短信正文")).toHaveValue("YE");
  expect(send).not.toHaveBeenCalled();
});
it("unlocks finished tasks and reports diagnostic failures even with no issues",async()=>{
  const b=createDemoBridge(),s=await b.getSnapshot();
  setBridgeForTests({...b,getSnapshot:async()=>({...s,checks:[{id:"Hotspot",state:"failed:hotspot:source_profile_ambiguous"}],snapshot:{...s.snapshot,issues:[]},tools:{...s.tools!,task:{phase:"finished",outcome:"ok"}}})});
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole("button",{name:"设备工具"}));
  expect(screen.getByRole("button",{name:"探测全部只读项"})).toBeEnabled();
  expect(screen.getByRole("button",{name:"读取 通信状态"})).toBeEnabled();
  await user.click(screen.getByRole("button",{name:"诊断"}));
  expect(screen.getByText(/无法唯一确定热点来源/)).toBeVisible();
  expect(screen.queryByText("当前未报告问题")).toBeNull();
});
it("deduplicates samples, caps history and resets when SIM changes",async()=>{
  const s=await createDemoBridge().getSnapshot();
  let h=sample({key:"",radio:[],rates:[]},s);
  for(let i=1;i<=125;i++)h=sample(h,{...s,rates_sampled_at:i,checks:[{id:"AtControl",state:"passed",finished_at:1}]});
  expect(h.rates).toHaveLength(120);expect(h.radio).toHaveLength(1);
  expect(sample(h,{...s,sim_epoch:9}).rates).toHaveLength(0);
});
