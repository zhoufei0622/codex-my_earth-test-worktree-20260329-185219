# Cinematic Earth Console

一个基于浏览器的电影级 3D 地球应用，融合了 Google Earth 的空间交互、科幻指挥中心风格，以及现代教育可视化的探索体验。

## 亮点

- 首屏太空视角地球 + 自动待机自转
- 流畅交互：拖拽旋转、滚轮/双指缩放、双击飞行
- 电影级飞行镜头：两段式 pullback + dive-in 运镜
- 真实昼夜过渡：实时太阳光照 + 夜晚城市灯光
- 五种视觉模式：`Satellite / Political / Night Lights / Terrain+ / Clean Earth`
- 图层控制：云层、大气、地形、标签、3D 建筑、天气占位、极光特效
- 城市快捷与导览：纽约、洛杉矶、伦敦、巴黎、上海、悉尼、迪拜、里约
- 搜索定位 + 信息卡
- 性能档位：Auto / Quality / Balanced / Battery
- 响应式：桌面优先，平板与移动可用

## 技术栈

- React 19 + TypeScript + Vite
- CesiumJS（使用 `@cesium/engine` + `@cesium/widgets`）

## 快速开始

```bash
npm install
npm run dev
```

默认地址：`http://localhost:5173`

### 可选：开启高质量地形与 3D 建筑

1. 注册免费 Cesium ion 账号并获取 token
2. 新建 `.env.local`
3. 写入：

```bash
VITE_CESIUM_ION_TOKEN=your_token_here
```

不配置 token 也可运行，应用会自动降级为基础地形并禁用增强建筑图层。

## 常用脚本

```bash
npm run dev
npm run typecheck
npm run lint
npm run build
npm run preview
```

## 项目结构

```text
src/
  cesium/earthScene.ts       # Cesium 场景与交互控制器（图层、时间、相机、导览）
  data/cityPresets.ts        # 城市快捷预设
  types/earth.ts             # 公共类型定义
  utils/camera.ts            # 飞行镜头高度策略
  utils/citySearch.ts        # 搜索过滤
  utils/performance.ts       # 性能档位策略
  App.tsx                    # UI 与状态编排
  App.css                    # 高级深色视觉样式
```

## 免费/开源数据源说明

- 卫星底图：Esri World Imagery（ArcGIS REST Tile）
- 政治底图：OpenStreetMap
- 标签图层：CARTO basemap labels
- 夜景灯光：NASA GIBS VIIRS City Lights 2012
- 增强地形与建筑（可选 token）：Cesium ion World Terrain + OSM Buildings

请在生产发布前复核各数据源当期使用条款与署名要求。

## 性能与降级策略

- 默认 `Auto` 档位按设备核心数、内存、DPR 自动选择渲染策略
- 低配档位会降低分辨率比例、阴影与渲染负载
- 无 Cesium token 时自动回退：
  - 地形：Ellipsoid Terrain
  - 建筑：禁用并提示

## 备注

- `Weather overlay` 当前为可扩展占位样式层，便于后续接入实时天气数据接口。
- 如需离线部署，请提前缓存或替换在线地图/影像数据源。

