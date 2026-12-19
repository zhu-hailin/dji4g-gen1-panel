# 图标来源（阿里巴巴矢量图标库）

白底界面统一采用 `Icon` 组件，图标直接来自从 iconfont.cn 选定的 [Alibaba Iconfont 矢量图标](https://www.iconfont.cn/)。前端仅使用本项目的 [矢量路径表](../apps/tauri/src/components/aliIcons.ts) 与 [图标组件](../apps/tauri/src/components/Icon.tsx)，根据当前界面文字颜色着色，无需联网、字体或图标 CDN。旧的 Lucide 依赖和旧 iconfont 演示 sprite 已移除。

## 核验结果

- 选用 **53 个**独立图标，覆盖 **73 个**界面语义（含收发方向、单选勾及导航折叠的独立轮廓）。
- 小程序/侧栏使用阿里概览图表、短信气泡、设备代码文件、诊断图表和设置齿轮；刷新、复制、删除、锁定、下载、搜索、警告和主题切换也来自阿里矢量图标。
- 图标 1024 单位网格，保留原始 SVG `<path>` 几何，重新着色由前端完成。
- 图标提供者的具体名称和来源项目保留在源码表，便于后续按同类形状替换。此次通过 iconfont.cn 的公开搜索/图标 SVG 草稿接口取得矢量形状并离线固化为路径；原始 SVG 的符号只是创建时来源核对，不是本应用的运行时依赖。
- 图标随界面源码分发。未为第三方图标另行声明归属或独立授权；这里记录实际来源，不将它标为项目自制。

## 组件

```tsx
<Icon name="overview" size={19} />
```

`Icon({ name, size = 16, className, strokeWidth }: IconProps)`：`size` 为方形像素值；`className` 继承布局和颜色；`strokeWidth` 在此版本不参与绘制；装饰图标默认 `aria-hidden="true"`，交互按钮的名称由文字或 `aria-label` 提供。`IconAlert`、`IconCheck` 保留为兼容别名。

## 来源明细

### iconfont 项目 19612

- 项目查询标识：`arrowdown`；图标提供者 ID：`86658`。
- 选用：
  - `835967` arrow-left
  - `837173` shield

### iconfont 项目 108588

- 项目查询标识：`arrow-left`；图标提供者 ID：`520249`。
- 选用：
  - `6150960` WIFI
  - `6151041` laptop
  - `6151218` inbox-in
  - `6151228` lock
  - `6151256` copy
  - `6151275` clock
  - `6151308` external-link
  - `6151351` download
  - `6151353` upload
  - `6172786` terminal

### iconfont 项目 116417

- 项目查询标识：`design`；图标提供者 ID：`725108`。
- 选用：
  - `32712483` remix-icons:line:system:information-line
  - `32712492` remix-icons:line:system:delete-bin-line
  - `32712521` remix-icons:line:system:loader-2-line
  - `32712542` remix-icons:line:device:dashboard-3-line
  - `32714318` remix-icons:line:system:arrow-up-s-line
  - `32714326` remix-icons:line:system:arrow-down-s-line
  - `32714327` remix-icons:line:system:checkbox-circle-line
  - `32714338` remix-icons:line:system:arrow-right-s-line
  - `32714340` remix-icons:line:system:error-warning-line
  - `32714368` remix-icons:line:system:settings-3-line
  - `32714457` remix-icons:line:system:search-line
  - `32714458` remix-icons:line:system:logout-box-r-line
  - `32714462` remix-icons:line:system:close-line
  - `32714470` remix-icons:line:device:restart-line

### iconfont 项目 233221

- 项目查询标识：`arrow-down`；图标提供者 ID：`3908001`。
- 选用：
  - `12579524` sun
  - `12579578` warning

### iconfont 项目 252335

- 项目查询标识：`close`；图标提供者 ID：`422073`。
- 选用：
  - `44044002` send
  - `44044039` router-wave
  - `44044106` play
  - `44044140` pen
  - `44044266` moon
  - `44044277` mode-light
  - `44044314` menu

### iconfont 项目 346091

- 项目查询标识：`a-remix-iconslinesystemmore-2-line`；图标提供者 ID：`8268905`。
- 选用：
  - `35775915` remix-icons／line／communication／chat-2-line
  - `35775918` remix-icons／line／system／more-2-line
  - `35775920` remix-icons／line／system／share-line

### iconfont 项目 478497

- 项目查询标识：`remix-icons`；图标提供者 ID：`7643563`。
- 选用：
  - `29803868` remix-icons-line-document-book-mark-line
  - `29803871` remix-icons-line-design-hammer-line
  - `29803881` remix-icons-line-document-file-chart-line
  - `29803884` remix-icons-line-document-numbers-line
  - `29803892` remix-icons-line-map-charging-pile-2-line
  - `29996682` remix-icons-line-business-line-chart-line
  - `29996685` remix-icons-line-device-cpu-line
  - `31442867` remix-icons-line-business-mail-line
  - `31476501` remix-icons-line-document-file-code-line
  - `33526944` 自动化
  - `37292597` 信号列表

### iconfont 项目 629816

- 项目查询标识：`arrow-down`；图标提供者 ID：`12871490`。
- 选用：
  - `44063000` check
  - `44063927` user

### iconfont 项目 651928

- 项目查询标识：`cpu-line`；图标提供者 ID：`12586164`。
- 选用：
  - `39247229` expand-left-right-line
  - `39247381` expand-left-line
