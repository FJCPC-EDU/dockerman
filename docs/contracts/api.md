# 清理页接口与显示契约

此文件是 DockerMan 清理功能给前端与自动化测试的接口契约；服务端行为以实现及 `/api` 为准。

## GET `/api/cleanup/preview`

需登录。返回 `{ disk, categories, warning }`。

`categories` 每项结构：

```ts
type CleanupCategory = {
  value: "containers" | "dangling_images" | "unused_images" | "build_cache" | "networks" | "volumes";
  label: string;
  default: boolean;
  candidates: number;
  estimate_bytes: number | null;
  precise: boolean;
  note: string;
  available: boolean;
  objects: CleanupObject[];
};

type CleanupObject = {
  id: string;                 // 删除时使用的稳定 Docker 对象 ID
  name: string;
  type: string;
  size: number | null;         // 原始字节；未知必须为 null
  project: string;
  state: string;
  note: string;
};
```

`estimate_bytes` 与 `objects[].size` 是原始字节数据；只有展示层格式化。估算标记 `precise` 表示 Docker 提供了精确字节数，不影响对象身份。类别不可用时 `available=false`，错误见 `note`。

## POST `/api/cleanup/run`

需登录且携带 `X-CSRF-Token`。请求体必须将确认的类别与预览对象快照一起提交：

```ts
type CleanupRunRequest = {
  categories: CleanupCategory["value"][];
  targets: Array<{ category: CleanupCategory["value"]; id: string }>;
};
```

服务端按类别重新核对并仅删除确认快照中仍匹配的对象 ID；不把未确认的新对象扩展进执行集合。返回 `{ run_id: number }`，完成状态与实际删除明细通过 `GET /api/runs/{run_id}` 查询。日志中的成功删除数只计成功移除的唯一对象；跳过、失败与已不存在对象单独报告，不计入实际删除数。`targets` 的缺失或非法值按请求错误处理，不降级为按类别全量清理。

## 体积展示规则（清理页面）

- 只允许 `MB`、`GB`；不得显示 KB 或 B。
- 以 1024 为进位：小于 1 MiB 显示 `1 MB`；从 1 MiB 到 1024 MiB（含边界）显示 MB；超过 1024 MiB 显示 GB。
- 可用值保留两位小数（最小值 `1 MB` 例外）。未知值显示“未知”，绝不伪装为 0。
- 该规则覆盖预览可释放总量、预览对象/单个镜像大小、清理执行结果中的实际删除量及删除对象明细。接口仍传字节数，不返回格式化字符串。

## 安全及一致性边界

- 所有改变状态的请求必须带会话 Cookie 与 `X-CSRF-Token`。
- 前端展示数量以对象快照为依据；执行结果数量以成功删除的唯一 ID 为依据，两者语义不同，结果不得回用预览估算数量。
- 新增/修改字段时同步更新根目录 `API.md` 与对应 Go JSON 类型/handler 测试。
