import { nativeBridge } from "./native";

import type { Bridge } from "./types";

export { errorInfo } from "./native";
export type { Bridge } from "./types";
export * from "./types";

export function getBridge(): Bridge {
  return nativeBridge;
}
// Dynamic getter keeps tests able to inject a desktop transport without network state leaking.
let runtime: Bridge | undefined;
export function setBridgeForTests(bridge: Bridge | undefined) { runtime = bridge; }
export const bridge: Bridge = new Proxy(nativeBridge, {
  get(_target, key) {
    const actual = runtime ?? getBridge();
    const value = Reflect.get(actual, key, actual);
    return typeof value === "function" ? value.bind(actual) : value;
  },
});
