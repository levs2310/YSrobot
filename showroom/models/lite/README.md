# 远山 Lite 展厅模型

- `robot.urdf`：关节树、转轴与限位，来自开源仓库 `levs2310/YS-Lite-arm` 的
  `arm-host/网页仿真/playground/public/URDF/robot.urdf`，原样保留。
- `lite.glb`：同一份模型的 7 个 link 网格（STL）合并后的网页版：
  - 焊接重复顶点并建立索引（60,444 个三角形 / 29,881 个顶点）
  - 只保留顶点位置（`flatShading` 平面法线由着色器计算）
  - Draco `KHR_draco_mesh_compression` 压缩，顶点量化 16 bit
  - 约 140 KB，原来的 7 个 STL 合计约 2.95 MB
- 页面里 URDF 仍决定关节树与角度定义，网格统一从 `lite.glb` 读取；
  Draco 解码器位于 `showroom/vendor/draco/`（取自 three.js r174 自带示例）。

## 重新生成

改动模型后，用工作区里的转换脚本（需要 Node + `@gltf-transform/*` + `draco3dgltf`）：

```text
.workbuddy/glb-tools/convert.mjs
```

脚本默认读取工作区里开源仿真工程的 STL 源文件（`Lite-arm/arm-host/网页仿真/playground/public/URDF/meshes/link*.STL`），
生成后覆盖本目录下的 `lite.glb`。STL 源文件在 `YS-Lite-arm` 仓库的同一路径下，已不再复制进网站仓库。
