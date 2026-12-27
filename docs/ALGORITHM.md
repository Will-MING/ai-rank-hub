# AI 智榜 · PrismRank（`ai-rank-hub`）评分算法与实体清洗规范

- **文档版本**：`1.2.0`
- **评分规范版本**：`scoring_version: "2026-Q4-v3"`
- **锚点版本**：`anchors_version: "2026-12-v3"`
- **对应契约**：[`SCHEMA.md`](./SCHEMA.md) | [`rankings.d.ts`](./rankings.d.ts) | [`PRD.md`](./PRD.md)

本文档定义可直接逐行翻译为 **Python（构建引擎）** 与 **TypeScript（前端实时重算纯函数）** 的完整数学公式、伪代码、防刷榜机制、实体清洗规则与自动化单测验收标准。

---

## 1. 四条算法与架构铁律对照

| 铁律 | 工程落点 | 本文对应章节 |
| --- | --- | --- |
| 1. 防嵌套重复计票 | 5 能力桶架构（20/25/25/15/15）+ 原子/复合源隔离 + 桶内 Spearman 相关性 Kish 软折扣 + `group_cap` 上限 | §4 |
| 2. 禁止动态 Min-Max | 多源共享队列线性等值校准（Shared-Cohort Linear Equating）后冻结的 40/85 双锚点线性缩放（含物理下界 $\ge 0$、顶部不封顶）+ 冷启动 Robust Z-score 兜底 | §3 |
| 3. 防刷榜、早评与防弱模型沾光 | 三层准入（`main` / `preview` / `library`）+ v3 源精度经验贝叶斯混合 `B4 Clean Blend EB`（主榜与合规初步评估 `±SE`，Formula F2 相关缺失桶方差 `r=0.40`）+ 同检查点多档思考增量锚定 `sibling_anchor` + 对单弱源/非合规模型保留保守双向二次 P35 收缩 | §5, §5.5 |
| 4. 三层 ID & 前后端零漂移 | `family_id` / `checkpoint_id` / `eval_variant_id` + 同构纯函数 `recomputeAll()`，默认权重误差 $< 0.01$（目标 $< 0.001$） | §6, §8 |

---

## 2. 端到端计算流水线总览

```text
[Stage 0] 抓取 10 个源（7 核心榜 + 1 可选榜 + 2 元数据）并校验条数骤降与单位
    ↓
[Stage 1] 实体清洗与三层 ID 解析（Tier 0 精确 → Tier 1 规则 → Tier 2 隔离候选）
    ↓
[Stage 2] 语义预变换 φ_j(x) 与异常值拦截（NaN / Inf / 负百分比）
    ↓
[Stage 3] 指标缩放 s_{m,j}（冻结 40/85 双锚点；无锚点冷启动用 Robust Z-score 兜底）
    ↓
[Stage 4] 5 能力桶内聚合 → BucketScore { score, coverage, n }（Spearman 折扣 + group_cap）
    ↓   ──► 落盘为 latest.json 中 models[i].buckets（前端滑块实时重算的唯一起点！）
[Stage 5] 跨桶有效覆盖率 C_m(W)、双向保守收缩、三层准入与动态排名（Python / TS 100% 同构纯函数！）
    ↓
[Stage 6] 性价比对数效用分 U_m 与商业 API 帕累托前沿判定（Python / TS 100% 同构纯函数！）
    ↓
[Stage 7] 前后端零漂移自检 + 体积预算门禁 (<300 KB) + 相关性审计报告 + 原子落盘
```

> **精度铁律**：Python 与 TypeScript 的全部中间计算统一使用 **未舍入 IEEE-754 float64**；仅在最终 JSON 序列化（`buckets[b].score` 留 **3 位小数**、`coverage` 与 `w` 留 **4 位小数**、`composite_score` 等展示总分留 **2 位小数**）及 UI 渲染时舍入。
> **舍入误差上界证明**：当 `buckets[b].score` 保留 3 位小数时（单桶量化误差 $\le 5\times 10^{-4}$）、`coverage` 保留 4 位小数（误差 $\le 5\times 10^{-5}$），在任意权重下 `|TS - Python|` 最坏理论误差 $< 0.0008$，比铁律要求的 `< 0.01` 严格 **12 倍以上**。

---

## 3. 语义预变换与缩放（铁律 2：Stage 2 & Stage 3）

### 3.1 单位归一化与语义预变换 $\phi_j(x)$

采集适配器在 Stage 0 保证所有 `unit: "pct"` 的合法值落入 `[0, 100]`（若上游返回 `[0, 1]` 比率，由 `transform: "unit_to_pct"` 乘以 `100`）；遇到 `NaN`、`Inf` 或超出合理物理域（如 `pct < 0` 或 `pct > 100.5`、`elo < 500`）直接丢弃并记录日志。

给定 `config/anchors.json` 中指标 $j$ 的 `transform` 与 `higher_is_better`：

$$
\phi_j(x) = \begin{cases}
x & \text{transform} = \text{"identity"} \\
100 \cdot x & \text{transform} = \text{"unit\_to\_pct"} \\
\ln\!\left(\dfrac{p}{1-p}\right),\; p = \text{clip}(x/100,\; 0.005,\; 0.995) & \text{transform} = \text{"logit\_pct"} \\
-\ln(1 + \max(0, x)) & \text{transform} = \text{"log1p\_inv"}
\end{cases}
$$

若 `higher_is_better === false`（且未使用 `log1p_inv`），令 $\phi_j(x) \leftarrow -\phi_j(x)$。

> **说明**：`2026-12-v1` 默认所有 22 项能力指标均采用 `"identity"` 保持可解释性；未来若某基准头部长期挤在 `95%~99%` 饱和区间，可在升级 `anchors_version` 时为该指标切换 `"logit_pct"` 拉开高分区分度。

### 3.2 主模式：版本冻结 40/85 双锚点线性缩放（`mode: "dual_anchor"`）

锚点 $(a_j^{(40)}, a_j^{(85)})$ 在**变换空间**定义且严格满足 $a_j^{(85)} > a_j^{(40)}$：

$$
s_{m,j} = \max\!\left(0,\;\; 40 + 45 \cdot \frac{\phi_j(x_{m,j}) - a_j^{(40)}}{a_j^{(85)} - a_j^{(40)}}\right)
$$

核心性质验证：
- $\phi_j(x) = a_j^{(40)} \implies s = 40.000$；$\phi_j(x) = a_j^{(85)} \implies s = 85.000$。
- **顶部不封顶**：前沿新模型超越 $a_j^{(85)}$ 时可自然获得 `88`、`96`、`112` 等分数，绝不会挤压历史分数或触发榜单改写。
- **底部硬截断 $\ge 0$**：避免极弱模型出现负分破坏加权均分与瀑布图可视化。
- **零动态 Min-Max 污染**：增删任意极端模型，其余所有模型的 $s_{m,j}$ 比特级保持不变。

### 3.3 兜底模式：冷启动 Robust Z-score（`mode: "robust_z_fallback"`）

仅用于新接入、尚无足够样本冻结双锚点的指标（如 `design_arena_elo`、`arc_agi_3`、`lmarena_agent`）。令该指标全部有效观测变换值集合为 $X_j$：

$$
\text{med}_j = \text{median}(X_j), \qquad \text{MAD}_j = \text{median}\big(|X_j - \text{med}_j|\big)
$$

稳健尺度 $\sigma_j^{\text{rob}}$ 计算（含退化保护）：
1. 若 $\text{MAD}_j > 10^{-6}$：$\sigma_j^{\text{rob}} = 1.4826 \cdot \text{MAD}_j$；
2. 否则若 $\text{IQR}_j = Q_{75}(X_j) - Q_{25}(X_j) > 10^{-6}$：$\sigma_j^{\text{rob}} = \text{IQR}_j / 1.349$；
3. 否则若总体标准差 $\text{SD}_j > 10^{-6}$：$\sigma_j^{\text{rob}} = \text{SD}_j$；
4. 否则（全员同分或 $N_j < 2$）：直接置 $s_{m,j} = 62.5$ 并输出 `degenerate_metric` 告警。

映射至与 40/85 完全同构的几何尺度（中心 `62.5`，$\pm 1.5\sigma^{\text{rob}}$ 恰好落在 `40` 与 `85`）：

$$
s_{m,j} = \max\!\left(0,\;\; 62.5 + 15.0 \cdot \frac{\phi_j(x_{m,j}) - \text{med}_j}{\sigma_j^{\text{rob}}}\right)
$$

> **升级冻结时机**：当某 `robust_z_fallback` 指标样本量 $N_j \ge 15$ 且连续稳定运行 ≥ 2 周后，人工审核建议锚点（初值取 $\text{med}_j \pm 1.5\sigma_j^{\text{rob}}$ 并对齐代表性检查点），切换为 `"dual_anchor"` 并递增 `anchors_version`。

---

## 4. 5 能力桶聚合与防嵌套重复计票（铁律 1：Stage 4）

### 4.1 嵌套重叠定量审计表

| 风险源 | 涉及指标 | 风险描述 | 控制手段与上界 |
| --- | --- | --- | --- |
| AA Intelligence Index | `aa_intelligence_index` vs `terminal_bench_4` | AA v5.1.1 内含约 10% Terminal-Bench | 限定在 `composite_scale`（15%）桶内权重 `0.65` → 最大名义 TB 间接重叠 $= 0.15 \times 0.65 \times 0.10 = \mathbf{0.975\%}$ |
| Epoch ECI | `epoch_eci` vs `frontiermath`/`arc_agi_2` | 跨代潜变量指数综合多家公开榜 | 限定在 `composite_scale`（15%）桶内权重 `0.35` → 最大名义权重 $= \mathbf{5.25\%}$；同组与 AA 共享 `composite_idx` 折扣，并作为独立列 `epoch_eci` 展示 |
| LiveBench 代码双子项 | `livebench_coding` / `livebench_agentic_coding` | 同源题风与模型偏好高度相关 | 同属 `lb_code` 相关组，Kish 折扣 + `group_cap = 0.45` |
| ARC-AGI v2 & v3 | `arc_agi_2` / `arc_agi_3` | 同出 ARC Prize，抽象推理高度相关 | 同属 `arc` 相关组，Kish 折扣 + `group_cap = 0.30` |
| OpenCompass 双项 | `opencompass_cn_overall` / `opencompass_cn_reasoning` | 同源中文评测栈，可能存在子集重叠 | 同属 `oc_cn` 相关组，Kish 折扣 + `group_cap = 0.65` |
| 前端审美双盲测 | `lmarena_webdev` / `design_arena_elo` | 均为前端/UI 人类偏好盲测 | 均为 `optional`，同属 `arena_web` 组，Kish 折扣 + `group_cap = 0.25` |
| LMArena 总体与切片 | `lmarena_overall` vs `coding`/`math`/`chinese` | 总体投票池与专项切片来源相同 | 仅总体放 `human_pref`，切片严格分散至各自能力桶且单切片名义占总分仅 `2.5%~5.25%`；后端定期输出跨桶 Spearman 审计报告 |

### 4.2 全局桶内相关矩阵 $\rho_{j,k}$

对每个桶 $b$ 内相同 `correlation_group` 的指标对 $(j, k)$，基于**成对完整观测**计算 **Spearman 秩相关系数** $\rho_{j,k}$：
- 若共同观测模型数 $n_{j,k} \ge 15$：取真实 Spearman $\rho_{j,k}$；
- 若 $n_{j,k} < 15$：保守置 $\rho_{j,k} = 0.0$（避免样本不足时误伤新指标），同时写入 `reports/correlation_audit.json`。

### 4.3 桶内覆盖率、Kish 相关性软折扣与 `group_cap` 迭代封顶

对模型 $m$ 与能力桶 $b$，令 $\mathcal{O}_{m,b}$ 为该模型在该桶内已观测到的指标集合（含 `core` 与 `optional`），$\mathcal{O}_{m,b}^{\text{core}} = \{j \in \mathcal{O}_{m,b} : \text{counts\_toward\_coverage}_j = \text{true}\}$：

1. **核心覆盖率 $c_{m,b}$**（仅统计 `core` 指标，保证未接 `optional` 源零惩罚）：
   $$
   c_{m,b} = \text{clip}\!\left(\sum_{j \in \mathcal{O}_{m,b}^{\text{core}}} u_j,\;\; 0,\;\; 1\right)
   $$
   其中 $u_j$ 为 `base_weight`（每桶内全部 `core` 指标 $u_j$ 之和严格为 `1.0`）。

2. **Kish 冗余度软折扣**（系数 $\lambda = 1.0$）：
   对 $j \in \mathcal{O}_{m,b}$，令 $g(j)$ 为其 `correlation_group`：
   $$
   \gamma_{m,j} = \frac{1}{1 + \lambda \displaystyle\sum_{\substack{k \in \mathcal{O}_{m,b} \\ k \neq j,\; g(k) = g(j)}} \max(0, \rho_{j,k})}
   $$
   **性质验证**：若有 $K$ 个完全相同（$\rho = 1$）的复制指标，每个仅获权重 $1/K$，合计仍严格等于 $1$ 份！若完全独立（$\rho = 0$），获满额权重 `1.0`！

3. **组上限 `group_cap` 迭代注水归一化**（Water-Filling Capped Normalization）：
   将初始折扣权重 $v_j = u_j \cdot \gamma_{m,j}$ 归一化得到 $w_j$，若某相关组 $g$ 的组内总权重 $\sum_{j \in g} w_j > \text{cap}_g$ 且尚存在未封顶的其他组：
   - 将该组整体按比例锁死至 $\text{cap}_g$；
   - 将多余权重按未封顶组的当前占比重分配，迭代至全部满足约束（或全部组均已触及上限，此时回退为对已观测集合直接归一化，避免单源模型权重之和小于 1！）。

4. **桶内最终得分 $B_{m,b}$**：
   - 若 $|\mathcal{O}_{m,b}| = 0$：$B_{m,b} = \text{null}$，$c_{m,b} = 0$。
   - 否则：
     $$
     B_{m,b} = \sum_{j \in \mathcal{O}_{m,b}} w_{m,j} \cdot s_{m,j}, \qquad \sum_{j \in \mathcal{O}_{m,b}} w_{m,j} = 1.0
     $$
   - 同时把 `w_{m,j}` 落盘为 `models[i].metrics[j].w`，供前端瀑布抽屉精确展示桶内每一项的贡献。

```python
# Stage 4 参考伪代码：组上限迭代注水归一化
def apply_group_caps(
    raw_weights: dict[str, float],       # metric_id -> u_j * gamma_{m,j}
    groups: dict[str, str],              # metric_id -> correlation_group
    group_caps: dict[str, float],        # correlation_group -> cap in (0, 1]
) -> dict[str, float]:
    if not raw_weights:
        return {}
    # 按组汇总
    g_totals: dict[str, float] = {}
    for mid, v in raw_weights.items():
        g = groups[mid]
        g_totals[g] = g_totals.get(g, 0.0) + max(0.0, v)
    active_groups = set(g_totals.keys())
    total_raw = sum(g_totals.values())
    if total_raw <= 0:
        return {}

    # 边界保护：若所有已观测组的 cap 之和 <= 1.0，无法在满足全部 cap 下凑满 100%，直接归一化
    if sum(group_caps[g] for g in active_groups) <= 1.0 + 1e-12:
        return {mid: max(0.0, v) / total_raw for mid, v in raw_weights.items()}

    locked: dict[str, float] = {}
    free = set(active_groups)
    while free:
        remaining_mass = 1.0 - sum(locked.values())
        free_raw_sum = sum(g_totals[g] for g in free)
        if free_raw_sum <= 0:
            break
        newly_locked = []
        for g in sorted(free):
            share = remaining_mass * (g_totals[g] / free_raw_sum)
            if share > group_caps[g] + 1e-12:
                newly_locked.append(g)
        if not newly_locked:
            # 全部自由组均未超帽，收敛
            final_group_w = {
                **locked,
                **{g: remaining_mass * (g_totals[g] / free_raw_sum) for g in free},
            }
            break
        for g in newly_locked:
            locked[g] = group_caps[g]
            free.remove(g)
    else:
        final_group_w = locked

    # 组内按 raw_weights 比例拆回单指标
    out: dict[str, float] = {}
    for mid, v in raw_weights.items():
        g = groups[mid]
        out[mid] = final_group_w[g] * (max(0.0, v) / g_totals[g]) if g_totals[g] > 0 else 0.0
    return out
```

---

## 5. 覆盖率、双向保守收缩与三层准入（铁律 3：Stage 5）

本节公式为 **Python 构建引擎与前端 TypeScript 滑块重算的 100% 同构纯函数**。

### 5.1 权重向量归一化

用户输入的 5 桶滑块向量 $\mathbf{w}^{\text{raw}} = (w_1^{\text{raw}}, \dots, w_5^{\text{raw}})$（非负）：
- 若 $\sum_b w_b^{\text{raw}} \le 0$，回退为 `scoring.default_weights`。
- 否则 $w_b = w_b^{\text{raw}} / \sum_k w_k^{\text{raw}}$。
- 活跃桶集合 $\mathcal{A}(W) = \{b \in \mathcal{B} : w_b > 10^{-9}\}$。
- 动态主榜最少桶数（保证单桶/双桶极限滑块体验不会清空榜单）：
  $$
  K_{\min}(W) = \min\big(\text{main\_min\_buckets},\; |\mathcal{A}(W)|\big)
  $$
  当使用默认权重或任一内置预设（均含 5 个非零桶）时，$K_{\min}(W) = 3$，严格对齐铁律 3。

### 5.2 有效权重覆盖率 $C_m(W)$ 与观测加权均分 $\bar{S}_m^{\text{obs}}(W)$

> **防可选指标投机约束**：只有满足 `w_b > 0`、`buckets[b].score !== null` **且** `buckets[b].coverage > 0`（至少命中 1 项核心指标）的桶，才进入有效观测集 $\mathcal{O}_m(W)$！

$$
\text{eff}_{m,b} = w_b \cdot c_{m,b} \quad (b \in \mathcal{O}_m(W))
$$
$$
C_m(W) = \text{clip}\!\left(\sum_{b \in \mathcal{O}_m(W)} \text{eff}_{m,b},\;\; 0,\;\; 1\right)
$$
$$
\text{covered\_buckets}_m(W) = \big|\{b \in \mathcal{O}_m(W) : c_{m,b} \ge 0.20\}\big|
$$

- 若 $C_m(W) \le 10^{-12}$：$\bar{S}_m^{\text{obs}} = \text{null}$，最终总分 `composite_score = null`，分层 `"library"`。
- 否则（使用 `eff_{m,b}` 按桶内覆盖率加权，防止单凭 1 项低权小测刷满整桶 25% 权重；全覆盖时退化为标准 $w_b$）：
  $$
  \tilde{w}_{m,b} = \frac{\text{eff}_{m,b}}{C_m(W)}, \qquad \bar{S}_m^{\text{obs}}(W) = \sum_{b \in \mathcal{O}_m(W)} \tilde{w}_{m,b} \cdot B_{m,b}
  $$

### 5.3 三层准入判定

| 层级 `tier` | 判定条件 | 排名规则 |
| --- | --- | --- |
| `"main"`（主榜） | $C_m(W) \ge 0.60 \;\land\; \text{covered\_buckets}_m(W) \ge K_{\min}(W)$ | 参与 1-based 主榜排名，参与帕累托前沿 |
| `"preview"`（预览/待定区） | 未入 `main`，且 $C_m(W) \ge 0.25$（含覆盖率 $\ge 0.60$ 但核心桶数不足者） | `rank = null`，独立标签页/灰显区展示 |
| `"library"`（资料库） | $C_m(W) < 0.25$（或无有效分） | `rank = null`，仅可搜索对比 |

### 5.4 自适应双向保守收缩（防新模型单榜虚高 & 防弱模型沾光）

1. **队列先验 $P_{35}(W)$（Type-7 线性插值百分位，与 `numpy.percentile` 完全一致）**：
   - 取样本池 $\mathcal{R}_1 = \{\bar{S}_m^{\text{obs}} : m \in \text{main}(W)\}$；
   - 若 $|\mathcal{R}_1| < 5$（极端权重下主榜模型过少），降级取 $\mathcal{R}_2 = \{\bar{S}_m^{\text{obs}} : C_m(W) \ge 0.25\}$；
   - 若 $|\mathcal{R}_2| < 5$，直接回退为 `scoring.default_prior_p35`。
   - 对升序数组 $y_0 \le y_1 \le \dots \le y_{n-1}$ 与 $q = 0.35$：
     $$
     h = q \cdot (n - 1),\quad i = \lfloor h \rfloor,\quad f = h - i,\quad P_{35} = y_i + f \cdot (y_{\min(i+1,n-1)} - y_i)
     $$

2. **双向保守先验 $\mu_0(m)$ 与自适应收缩强度 $\alpha(C_m)$**：
   $$
   \mu_0(m) = \min\!\big(P_{35}(W),\; \bar{S}_m^{\text{obs}}(W)\big)
   $$
   $$
   \alpha(C_m) = \text{clip}\!\big(1 - C_m(W),\; 0.15,\; 0.75\big)
   $$
   $$
   \hat{S}_m(W) = \big(1 - \alpha(C_m)\big) \cdot \bar{S}_m^{\text{obs}}(W) + \alpha(C_m) \cdot \mu_0(m)
   $$
   $$
   \Delta_{\text{shrink}}(m) = \hat{S}_m(W) - \bar{S}_m^{\text{obs}}(W) = \alpha(C_m)\cdot\big(\mu_0(m) - \bar{S}_m^{\text{obs}}(W)\big) \le 0
   $$

   **行为核验（假设 $P_{35} = 55.0$）**：
   - 新模型仅刷 1 个高分榜（$\bar{S}^{\text{obs}} = 90, C_m = 0.25$）→ $\alpha = 0.75, \mu_0 = 55 \implies \hat{S} = 0.25 \times 90 + 0.75 \times 55 = \mathbf{63.75}$（$\Delta = -26.25$），严防刷榜空降榜首！
   - 全能旗舰（$\bar{S}^{\text{obs}} = 85, C_m = 0.90$）→ $\alpha = 0.15, \mu_0 = 55 \implies \hat{S} = 0.85 \times 85 + 0.15 \times 55 = \mathbf{80.50}$（$\Delta = -4.50$），稳压残缺刷榜模型！
   - 弱模型缺测大量榜单（$\bar{S}^{\text{obs}} = 38, C_m = 0.30$）→ $\mu_0 = \min(55, 38) = 38 \implies \hat{S} = \mathbf{38.00}$（$\Delta = 0.00$），**绝不因缺失榜单被拉高至 $P_{35}$ 沾光！**

3. **瀑布图精确恒等式**（供前端抽屉渲染）：
   - 观测贡献：`obs_contribution_b = (eff_{m,b} / C_m) * B_{m,b}`，满足 $\sum_b \text{obs\_contribution}_b = \bar{S}_m^{\text{obs}}$；
   - 最终贡献：`final_contribution_b = (1 - alpha) * obs_contribution_b`，满足 $\sum_b \text{final\_contribution}_b + \alpha \cdot \mu_0(m) = \hat{S}_m$；
   - 瀑布收口：$\bar{S}_m^{\text{obs}} + \Delta_{\text{shrink}} = \hat{S}_m$。

4. **确定性排序与并列规则（Tie-Breaking）**：
   `main` 榜单严格按以下元组降序/升序确定 `rank`（1-based，无跳号）：
   `(-round(composite_score, 6), -coverage, -obs_weighted_mean, eval_variant_id asc)`。
   **家族折叠代表 `is_family_best`**：在每个 `family_id` 内，优先选 `tier === "main"` 中得分最高者；若无 `main` 则依次从独立 `preliminary` → `preview` → `sibling_anchor` → `library` 中选得分最高者（再比 `coverage` 与 `eval_variant_id`）。

### 5.5 v3 升级：LMArena Style Control、源精度经验贝叶斯早评（`B4 Clean Blend EB`）、校准不确定度 `±SE` 与同检查点多档思考锚定

在 `2026-Q4-v3`（`anchors_version: "2026-12-v3"`）中，针对实证留源交叉验证（LOMO-CV）与榜单法医诊断引入四项升级（与 `web/src/lib/scoring.ts` 100% 同构）：

1. **LMArena Style Control 切换**：4 条文本赛道（`overall` / `coding` / `math` / `chinese`）改用官方 `text_style_control` 快照（故障自动回退原始 `text`），消除长度与 Markdown 排版偏差，24/24 客观基准 Spearman 相关性全面提升。
2. **源精度经验贝叶斯混合（`B4 Clean Blend EB`）**：
   - 使用冻结全局先验 $(\mu_0 = 69.0,\; \tau^2 = 165.0)$ 与各数据源实证误差方差 $\sigma_s^2$（AA `15.0`、LiveBench `20.0`、OpenCompass `26.0`、Epoch `40.0`、TB4 `44.0`、ARC `62.0`、LMArena `65.0`、DesignArena `150.0`），预计算每个变体的潜在能力 $\theta_m^{\text{EB}}$ 与后验标准误 $\text{SE}_{\theta,m}$：
     $$
     \theta_m^{\text{EB}} = \frac{\mu_0/\tau^2 + \sum_{s \in \mathcal{O}_m} y_{m,s}/\sigma_s^2}{1/\tau^2 + \sum_{s \in \mathcal{O}_m} 1/\sigma_s^2}, \qquad
     \text{SE}_{\theta,m} = \sqrt{\frac{1}{1/\tau^2 + \sum_{s \in \mathcal{O}_m} 1/\sigma_s^2}}
     $$
   - 对全覆盖模型（$C_m = 1$）：$\hat{S}_m = \bar{S}_m^{\text{obs}}$，`SE = 0`，`estimation_method = "direct"`。
   - 对 `main` 缺测部分榜单或满足初步评估准入条件（`core_source_count >= 2` 或单高信号核心源 `{artificial_analysis, livebench, opencompass, epoch_ai}`，且 `score_se <= 6.5`）的 `is_preliminary = true` 模型：
     $$
     \hat{S}_m(W) = \max\!\Big(0,\; C_m(W)\cdot \bar{S}_m^{\text{obs}}(W) + (1 - C_m(W))\cdot \theta_m^{\text{EB}}\Big)
     $$
   - 对未达初步评估条件的单弱源/单噪声源模型，继续沿用保守双向二次 $P_{35}$ 收缩，杜绝单榜刷分。
3. **校准不确定度 `±SE`（Formula F2，覆盖率 89%–91% 实证 90%-CI）**：
   令 $d_b = w_b \cdot (1 - c_{m,b}) \cdot \sigma_b$（桶残差标准差 $\sigma_b$ 与缺失桶相关性 $r = 0.40$）：
   $$
   \text{SE}_m(W) = \sqrt{(1 - C_m)^2 \cdot \text{SE}_{\theta,m}^2 + (1 - r)\sum_b d_b^2 + r\left(\sum_b d_b\right)^2}
   $$
4. **同检查点多档思考增量锚定（`sibling_anchor`）**：
   对与 `main` 主变体 $p$ 共享 `checkpoint_id` 的显式思考档位变体 $v$（`low` / `medium` / `high` / `xhigh` / `non-thinking` / `max`），在重叠观测源上计算精度加权分差 $\Delta_{v \leftarrow p}$ 与基础不确定度 $\text{se\_base}$：
   $$
   \hat{S}_v(W) = \max\!\big(0,\; \hat{S}_p(W) + \Delta_{v \leftarrow p}\big), \qquad \text{SE}_v(W) = (1 - C_v(W)) \cdot \text{se\_base}_v
   $$
   在默认视图中不占主榜名次（`is_preliminary = true`），当用户开启 `includePreliminary` 或 `includeSiblingEfforts` 时动态参与排名与帕累托前沿计算，将同家族多档倒挂率从 `24.1%` 压降至 `1.1%` 且前端拖动 5 桶滑块时零漂移联动更新。
5. **交互式数据源删减同构重算（`apply_source_filter` / `applySourceFilter`）**：
   默认保留全部 8 个评测源（快速路径零改动）。当用户在前端排除任意数据源（如屏蔽 `lmarena` 或一键切至「纯客观基准」排除 `lmarena` + `design_arena`）时，前后端同构函数基于已落盘的原子缩放分 `metrics[mid].scaled`、`catalog.metrics` 与 `scoring.within_bucket_rho` 执行全链路重算：
   - 过滤被排除源的全部指标，在每个桶内按剩余启用核心指标权重重归一化覆盖率分母（若某桶无启用核心指标则有效权重自动置 0），重跑单调 Kish 折扣与 `group_cap` 水漫归一化；
   - 仅使用剩余启用源重算 `eb_theta` / `eb_se_theta` / `preliminary_eligible` 与同检查点 `sibling_anchor`，彻底杜绝被排除源的幽灵残留；
   - 安全护栏：至少保留 1 个核心评测源，禁止将全部核心源清空。

---

## 6. 性价比效用分 $U_m$ 与帕累托前沿（Stage 6 · v2 升级）

### 6.1 跨榜几何锚定每任务成本与输出 Token 消耗（默认 `"task_cost"`）

为避免思考模型“低标称单价但高 Token 消耗”造成的性价比扭曲，`2026-Q4-v2` 支持三种成本口径（`CostMode = "task_cost" | "task_tokens" | "unit_price"`），默认使用 **`"task_cost"`**：
- **核心多域每任务实测成本源（4 源）**：AA Intelligence Index (`aa`)、LiveBench 2.0 每题成本 (`lb`)、Terminal-Bench 4.1 每任务成本 (`tb`)、LMArena Agent P50 (`lma_agent`)；若均缺失则回退至次级源 ARC-AGI-2 (`arc2`) / DesignArena (`da`)。
- 对各源取主榜队列中位数 $M_k$，取核心源几何均值为基准任务成本 $C_{\text{ref}}$，模型相对成本倍率为 $R_m = \exp\big(\frac{1}{|K_m|}\sum_{k\in K_m}\ln(c_{m,k}/M_k)\big)$，标准化每任务成本为 $\text{task\_cost\_usd}_m = R_m \cdot C_{\text{ref}}$。
- 同理对直接实测输出 Token 源（`lb`、`tb`、`lma_agent`、`oc`，回退 `aa_est`）计算相对话痨度 `verbosity_rel` 与标准每任务输出 Token 量 `out_tokens_k`。
- 传统 3:1 混合单价 $P_m = (3 P_{\text{in}} + P_{\text{out}})/4$ 保留作为辅助显示与一键切换口径（`"unit_price"`）。

### 6.2 对数性价比效用分 $U_m$

对激活口径的成本量 $C_m$ 与参照基线 $C_{\text{ref}}$、下界 $C_{\text{floor}}$（默认 $\beta = 10.0$ 分/数量级）：

$$
U_m = \hat{S}_m - \beta \cdot \log_{10}\!\left(\frac{\max(C_m,\; C_{\text{floor}})}{C_{\text{ref}}}\right)
$$

**直观含义**：每任务实际开销（或选定口径成本）每贵 **10 倍**，模型能力分必须高出 **+10 分** 才能维持同等性价比效用 $U_m$。默认综合能力榜（`composite_score`）保持纯能力评估，仅在性价比排序与帕累托前沿引入成本维度。

### 6.3 商业 API 帕累托前沿判定

前沿候选池 $\mathcal{F}$：
- `tier === "main"` 且 $\hat{S}_m \neq \text{null}$ 且 $P_m \neq \text{null}$；
- 当 `exclude_zero_price_from_pareto === true` 时，要求 $P_m > 0$（防止官方临时免费推广档把整条商业 API 曲线“压空”；免费/本地权重模型在散点图中用独立空心星标绘制）。

模型 $a \in \mathcal{F}$ **严格支配** $b \in \mathcal{F}$，当且仅当：
$$
\big(\hat{S}_a \ge \hat{S}_b - \epsilon \;\land\; P_a^{\text{eff}} \le P_b^{\text{eff}} + \epsilon\big) \;\land\; \big(\hat{S}_a > \hat{S}_b + \epsilon \;\lor\; P_a^{\text{eff}} < P_b^{\text{eff}} - \epsilon\big), \quad \epsilon = 10^{-9}
$$

- **高效 $O(N \log N)$ 算法**：按 `(P_eff asc, -S asc)` 排序后单遍扫描，维护当前最高分 `best_s`；若 `S > best_s + eps`，则该模型位于帕累托前沿并更新 `best_s`！（注：同价同分并列者均标为 `is_pareto = true`。）

---

## 7. 前后端同构纯函数实现（TypeScript / Python 逐行对应）

以下 TypeScript 伪代码可直接作为 `frontend/src/lib/scoring.ts` 的核心实现，Python 后端 `engine/scoring.py` 与其保持逐行语义一致：

```ts
import type {
  AdmissionTier,
  BucketId,
  ModelEntry,
  RecomputedBucketContribution,
  RecomputedModelResult,
  ScoringConfig,
  WeightVector,
} from "../types/rankings";

const EPS = 1e-9;

function clip(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Exact Type-7 linear interpolation percentile (matches numpy.percentile default). */
export function percentileType7(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const h = q * (sorted.length - 1);
  const i = Math.floor(h);
  const frac = h - i;
  const next = Math.min(i + 1, sorted.length - 1);
  return sorted[i] + frac * (sorted[next] - sorted[i]);
}

export function normalizeWeights(
  raw: WeightVector,
  cfg: ScoringConfig
): WeightVector {
  const sum = cfg.bucket_order.reduce((acc, b) => acc + Math.max(0, raw[b] ?? 0), 0);
  if (sum <= EPS) {
    return { ...cfg.default_weights };
  }
  const out = {} as WeightVector;
  for (const b of cfg.bucket_order) {
    out[b] = Math.max(0, raw[b] ?? 0) / sum;
  }
  return out;
}

export function recomputeAll(
  models: ModelEntry[],
  rawWeights: WeightVector,
  cfg: ScoringConfig
): Map<string, RecomputedModelResult> {
  const W = normalizeWeights(rawWeights, cfg);
  const activeBuckets = cfg.bucket_order.filter((b) => W[b] > EPS);
  const requiredBuckets = Math.min(cfg.main_min_buckets, activeBuckets.length);

  // Pass 1: Coverage, observed weighted mean, and tier admission
  interface Draft {
    model: ModelEntry;
    coverage: number;
    coveredBuckets: number;
    obsMean: number | null;
    tier: AdmissionTier;
    effByBucket: Record<BucketId, number>;
  }

  const drafts: Draft[] = models.map((m) => {
    let coverage = 0;
    let coveredBuckets = 0;
    let weightedScoreSum = 0;
    const effByBucket = {} as Record<BucketId, number>;

    for (const b of cfg.bucket_order) {
      const bs = m.buckets[b];
      const wB = W[b];
      const valid = wB > EPS && bs.score !== null && bs.coverage > 0;
      if (!valid) {
        effByBucket[b] = 0;
        continue;
      }
      const eff = wB * bs.coverage;
      effByBucket[b] = eff;
      coverage += eff;
      weightedScoreSum += eff * bs.score!;
      if (bs.coverage + EPS >= cfg.bucket_covered_min) {
        coveredBuckets += 1;
      }
    }

    coverage = clip(coverage, 0, 1);
    const obsMean = coverage > 1e-12 ? weightedScoreSum / coverage : null;

    let tier: AdmissionTier = "library";
    if (obsMean !== null && coverage + EPS >= cfg.main_min_coverage && coveredBuckets >= requiredBuckets) {
      tier = "main";
    } else if (obsMean !== null && coverage + EPS >= cfg.preview_min_coverage) {
      tier = "preview";
    }

    return { model: m, coverage, coveredBuckets, obsMean, tier, effByBucket };
  });

  // Pass 2: Dynamic P35 prior over main cohort (fallback -> preview+main -> default_prior_p35)
  const mainObs = drafts.filter((d) => d.tier === "main" && d.obsMean !== null).map((d) => d.obsMean!);
  const previewPlusObs = drafts
    .filter((d) => d.obsMean !== null && d.coverage + EPS >= cfg.preview_min_coverage)
    .map((d) => d.obsMean!);

  const priorP35 =
    mainObs.length >= 5
      ? percentileType7(mainObs, cfg.prior_quantile)
      : previewPlusObs.length >= 5
        ? percentileType7(previewPlusObs, cfg.prior_quantile)
        : cfg.default_prior_p35;

  // Pass 3: Adaptive two-sided conservative shrinkage, waterfall & value utility
  const results = new Map<string, RecomputedModelResult>();
  const { beta, price_ref_usd, price_floor_usd, exclude_zero_price_from_pareto } = cfg.value_utility;

  for (const d of drafts) {
    const alpha = clip(1 - d.coverage, cfg.alpha_min, cfg.alpha_max);
    let composite: number | null = null;
    let shrinkageDelta = 0;

    if (d.obsMean !== null) {
      const mu0 = Math.min(priorP35, d.obsMean);
      composite = (1 - alpha) * d.obsMean + alpha * mu0;
      shrinkageDelta = composite - d.obsMean;
    }

    const waterfall: RecomputedBucketContribution[] = cfg.bucket_order.map((b) => {
      const bs = d.model.buckets[b];
      const eff = d.effByBucket[b];
      const effW = d.coverage > 1e-12 && eff > 0 ? eff / d.coverage : 0;
      const obsContrib = bs.score !== null && effW > 0 ? effW * bs.score : 0;
      return {
        bucket_id: b,
        bucket_score: bs.score,
        bucket_coverage: bs.coverage,
        nominal_weight: W[b],
        effective_weight: effW,
        obs_contribution: obsContrib,
        final_contribution: (1 - alpha) * obsContrib,
        is_covered: W[b] > EPS && bs.coverage + EPS >= cfg.bucket_covered_min,
      };
    });

    const p = d.model.pricing.blended_3to1;
    let valueUtility: number | null = null;
    if (composite !== null && p !== null) {
      const pEff = Math.max(p, price_floor_usd);
      valueUtility = composite - beta * Math.log10(pEff / price_ref_usd);
    }

    results.set(d.model.eval_variant_id, {
      eval_variant_id: d.model.eval_variant_id,
      tier: d.tier,
      rank: null,
      is_family_best: false,
      composite_score: composite,
      obs_weighted_mean: d.obsMean,
      coverage: d.coverage,
      covered_buckets: d.coveredBuckets,
      shrinkage_alpha: alpha,
      prior_p35: priorP35,
      shrinkage_delta: shrinkageDelta,
      value_utility: valueUtility,
      is_pareto: false,
      waterfall,
    });
  }

  // Pass 4: Main ranks (deterministic tie-break)
  const mainList = [...results.values()]
    .filter((r) => r.tier === "main" && r.composite_score !== null)
    .sort((a, b) => {
      const sa = Math.round(a.composite_score! * 1e6);
      const sb = Math.round(b.composite_score! * 1e6);
      if (sb !== sa) return sb - sa;
      if (Math.abs(b.coverage - a.coverage) > EPS) return b.coverage - a.coverage;
      const oa = a.obs_weighted_mean ?? -Infinity;
      const ob = b.obs_weighted_mean ?? -Infinity;
      if (Math.abs(ob - oa) > EPS) return ob - oa;
      return a.eval_variant_id.localeCompare(b.eval_variant_id);
    });
  mainList.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  // Pass 5: Family-best folding marker (priority: main > preview > library, then score)
  const tierRank: Record<AdmissionTier, number> = { main: 3, preview: 2, library: 1 };
  const bestByFamily = new Map<string, RecomputedModelResult>();
  for (const m of models) {
    const cur = results.get(m.eval_variant_id)!;
    const prev = bestByFamily.get(m.family_id);
    if (!prev) {
      bestByFamily.set(m.family_id, cur);
      continue;
    }
    const better =
      tierRank[cur.tier] > tierRank[prev.tier] ||
      (tierRank[cur.tier] === tierRank[prev.tier] &&
        ((cur.composite_score ?? -Infinity) > (prev.composite_score ?? -Infinity) + EPS ||
          (Math.abs((cur.composite_score ?? -Infinity) - (prev.composite_score ?? -Infinity)) <= EPS &&
            cur.coverage > prev.coverage + EPS)));
    if (better) {
      bestByFamily.set(m.family_id, cur);
    }
  }
  bestByFamily.forEach((r) => {
    r.is_family_best = true;
  });

  // Pass 6: Commercial API Pareto frontier O(N log N)
  const modelById = new Map(models.map((m) => [m.eval_variant_id, m]));
  const paretoPool = mainList
    .map((r) => {
      const m = modelById.get(r.eval_variant_id)!;
      const p = m.pricing.blended_3to1;
      if (p === null) return null;
      if (exclude_zero_price_from_pareto && p <= 0) return null;
      return { r, pEff: Math.max(p, price_floor_usd), s: r.composite_score! };
    })
    .filter((x): x is { r: RecomputedModelResult; pEff: number; s: number } => x !== null)
    .sort((a, b) => (Math.abs(a.pEff - b.pEff) > EPS ? a.pEff - b.pEff : b.s - a.s));

  let bestScore = -Infinity;
  let lastFrontierPrice = -Infinity;
  let lastFrontierScore = -Infinity;
  for (const item of paretoPool) {
    const isTieOnFrontier =
      Math.abs(item.pEff - lastFrontierPrice) <= EPS &&
      Math.abs(item.s - lastFrontierScore) <= EPS;
    if (item.s > bestScore + EPS || isTieOnFrontier) {
      item.r.is_pareto = true;
      if (item.s > bestScore + EPS) {
        bestScore = item.s;
        lastFrontierPrice = item.pEff;
        lastFrontierScore = item.s;
      }
    }
  }

  return results;
}
```

---

## 8. 模型名 Tier 0–2 清洗与三层 ID 匹配规则

所有 10 个数据源的原始模型字符串必须经过以下三级漏斗，**宁可保留为独立未注册变体，绝不静默误合并**：

1. **预处理与排除**
   - 统一小写、去首尾空白、合并连续空白；匹配 `aliases.yaml` 的 `exclude_patterns`（路由器、投票池、匿名占位）直接丢弃。
2. **Tier 0 — 人工权威精确匹配（优先级最高，置信度 `1.00`）**
   - 命中 `entities.*.variants.*.exact_aliases[source_id]` 或 `external_ids`（`models_dev` / `openrouter`）→ 直接绑定 `(family_id, checkpoint_id, effort, eval_variant_id)`。
3. **Tier 1 — 确定性规则解析（置信度 `0.92`）**
   - **第一步先抽 `effort`**（命中 `effort_extraction_rules` 后记录并从主体字符串剥离；未命中置 `"default"`）。
   - **第二步抽日期快照**（`2025-11-01` / `20251101` / `2025-11` / `preview` / `latest`），规范为 `@YYYY-MM-DD` / `@YYYY-MM` / `@preview`。
   - **第三步仅剥离白名单托管后缀**（`strip_suffixes`：`:free`, `:beta`, `-fp8`, `-bf16`, `-api`），**严禁剥离**：
     - 参数量与激活参数（`70b`, `8b`, `671b`, `235b-a22b`, `30b-a3b`）
     - 版本数字（`4.5`, `3.2`, `v3.1`, `2.5`）
     - 定位词（`mini`, `nano`, `flash`, `lite`, `pro`, `ultra`, `max`, `turbo`, `air`, `coder`, `instruct`, `chat`, `base`, `distill`, `exp`, `preview`）
   - 匹配唯一注册实体：若 `provider` 一致、`effort` **完全一致**、核心主体一致，且日期一致（或仅一侧无日期且另一侧被标为唯一活跃快照）→ 允许绑定并记入 `reports/alias_matches.json`。
4. **Tier 2 — 受限模糊候选与隔离（绝不静默强并）**
   - **硬性护栏（任意一项不同即一票否决）**：`provider`、`effort`、版本数字元组、参数量元组、定位词集合。
   - 计算 Token Jaccard 与规范化编辑距离相似度（`sim = 0.5 * jaccard + 0.5 * levenshtein_ratio`）：
     - `sim >= 0.95` 且领先第二名 `>= 0.05` 且通过全部硬护栏 → 自动挂接但标记 `review_required: true` 写入 `reports/alias_matches.json`；
     - `0.80 <= sim < 0.95` → **禁止合并**，写入 `reports/unmatched_aliases.json` 等待人工晋升至 Tier 0；
     - `< 0.80` → 创建独立暂存主键 `<slug><date_tag>::<effort>`，仍可正常进入 `preview`/`library` 避免漏掉刚发布的新模型。

---

## 9. 自动化单测与 CI 验收标准

构建流水线与 PR 必须全部通过以下自动化断言（`pytest` + `vitest`）：

| 测试编号 | 测试名称 | 验收断言 |
| --- | --- | --- |
| T01 | 权重守恒校验 | `anchors.json` 中每桶 `core` 指标 `base_weight` 之和 `== 1.0 ± 1e-6`；`presets` 中每套 5 桶权重之和 `== 1.0 ± 1e-6` |
| T02 | 40/85 锚点与无封顶性质 | `scale(a40) == 40.0`、`scale(a85) == 85.0`、`scale(a85 + (a85-a40)) == 130.0`（不封顶）、极低异常值 `== 0.0`（非负） |
| T03 | 无动态 Min-Max 污染 | 向样本集注入一个 `elo = 3000` 与一个 `elo = 100` 的极端模型后，其余所有既有 `dual_anchor` 指标缩放值误差 `== 0.0` |
| T04 | Robust Z 兜底退化保护 | 全员同分 / 样本量 `N=1` 时不抛除零异常，返回中性分 `62.5` 且触发告警 |
| T05 | Kish 相关性折扣防重复 | 向某组注入 3 个完全相同的副本（$\rho = 1.0$），其组内总有效权重仍等于 1 份单指标，且严格受 `group_cap` 限制 |
| T06 | `optional` 指标零惩罚 | 移除模型的全部 `optional` 指标后，`coverage` 与 `covered_buckets` 严格不变 |
| T07 | 防刷榜与防弱模型沾光 | 构造高分单榜模型（`obs=92, C=0.25`）必低于全能强模型（`obs=85, C=0.90`）；构造弱模型（`obs=35 < P35, C=0.30`）必满足 `composite_score == 35.0` 且 `shrinkage_delta == 0.0` |
| T08 | 三层准入与极限滑块 | 默认权重下 `(C=0.60, buckets=3)` 入 `main`、`(C=0.60, buckets=2)` 入 `preview`、`(C=0.24)` 入 `library`；单桶 100% 滑块下 `requiredBuckets == 1` 不清空榜单 |
| T09 | Effort 隔离铁律 | `gpt-5-2::low` 与 `gpt-5-2::xhigh`、以及 `claude-opus-4-5::non-thinking` 与 `claude-opus-4-5::high` 在 Tier 0–2 任一阶段均绝不合并，且仅在前端按 `family_id` 折叠 |
| T10 | 性价比效用与帕累托 | 验证 $\$1/80$ 分、$\$10/90$ 分、$\$0.1/70$ 分三者 `U_m == 80.0`；验证 `price = 0` 不抛 `NaN` 且默认不压空商业 API 帕累托曲线 |
| T11 | **前后端零漂移金丝雀测试** | 用 Node/Vitest 直接读取 Python 刚生成的 `data/latest.json`，调用 `recomputeAll(models, default_weights, scoring)`，断言全量模型 `max(|ts - py|) < 0.01`（CI 目标告警线 `0.005`）、`tier`/`rank`/`is_pareto` **100% 一致** |
| T12 | 体积与 JSON 严格性门禁 | `latest.json` 无 `NaN`/`Infinity`、通过 `rankings.d.ts` 结构校验、UTF-8 未压缩字节 `< 300_000`（`> 250_000` Warning） |
| T13 | 每任务实测成本与单调 Kish | `task_cost` 帕累托区分单位价与吐字成本；增加高相关 `optional` 指标不压低组总权 |
| T14 | v3 经验贝叶斯早评与多档锚定 | 验证 `B4 Clean Blend EB`、Formula F2 `±SE`、高信号单源初步评估、噪声单源防刷榜、`sibling_anchor` 单调性及自定义单桶滑块零漂移联动 |
| T15 | 交互式数据源删减零漂移与防残留 | 验证删源模式（禁用 `lmarena` / 纯客观模式）下 Python 与前端 JS 零漂移 `< 0.01`、`tier`/`rank`/`is_pareto` 一致、被禁用源零幽灵残留及全核心源清空护栏 |
