# 任务交接单（OpenCode → Antigravity）— AI 智榜 · PrismRank (`ai-rank-hub`)

> **交接原因**：OpenCode 侧当日 Hydrogen / Helium 子代理额度已用完，用户明确要求将剩余阶段整体迁移给 **Antigravity（反重力）** 接棒完成，最后统一向用户说明全部目录、仓库、API 与配置改动。
> **当前时间**：2026-12-26
> **本地仓库绝对路径**：`C:\Users\28708\ai-rank-hub`（`git init -b main`，尚未提交首个 commit，也尚未绑定 GitHub 远端）

---

## 一、用户已拍板的全部需求与授权

1. **定位**：用户自己日常看，但按**公开分享标准**建设（合规公开数据源、公开 GitHub 仓库、全链路 `$0` 运行成本、零后端数据库）。
2. **形态**：**响应式 Web App + PWA**（桌面浏览器与手机“添加到主屏幕”双优体验，现代科技风暗/亮双主题，中文主界面 + 英文原名）。
3. **范围（首批全接）**：
   - 全部 10 个免反爬数据源（6 核心榜 + 1 可选前端榜 + 2 元数据底座，已实测全部 **0 API Key** 可直拉！）：
     - `lmarena`（HF Parquet 直下）、`artificial_analysis`（免 Key SSR RSC 解析）、`livebench`（2.0 CSV）、`terminal_bench`（`tbench.ai` RSC + 1.8MB GitHub sparse 检出）、`epoch_ai`（ECI + FrontierMath ZIP）、`arc_prize`（v2/v3 JSON，严滤 Provider Adapter）、`opencompass`（CDN 强制 gzip JSON）、`design_arena`（免鉴权 JSON）、`models_dev`（元数据/价格/档位）、`openrouter`（`/api/v1/models` 免 Key 元数据与内嵌镜像）。
   - **单价（输入/输出/3:1 混合价）、实测速度（`tok/s`、`TTFT`）、上下文长度、开源/国产标签、21 项细分能力维度、性价比帕累托前沿散点图、5 套场景预设 + 自定义滑块毫秒级重算 + 点击行瀑布拆解抽屉** 全部纳入第一版！
4. **全权代理授权**：建目录、写代码、跑验证、用用户 Chrome 已登录的 **Google AI Studio Build (`https://aistudio.google.com/apps`)** 发消息生成前端 UI 初版、同步/导出到仓库精修、配置 GitHub Actions 每日定时更新与 GitHub Pages 部署，均已授权代办，最后汇报全部改动清单即可。

---

## 二、OpenCode 已完成的工作成果（100% 实测落盘）

### 1. 完整正式施工文档（`docs/`）
- `docs/PRD.md`：完整产品需求、交互规格与 MVP/V1.1 切分
- `docs/SCHEMA.md` + `docs/rankings.d.ts`：`data/latest.json`（目标 `< 300KB`）、`archive.json`、`history/`、`config/` 的完整契约与零编译错误纯 `.d.ts`
- `docs/ALGORITHM.md`：冻结 40/85 双锚点缩放（禁动态 Min-Max）、5 桶去嵌套、前沿子集相关性折扣与 `group_cap`、Type-7 `P35` 双向保守缺失收缩、三层准入（`main`/`preview`/`library`）、对数性价比效用 $U_m$ 与商业 API 帕累托前沿、以及可直接复制进前端的 **TS 同构重算函数 `recomputeAll()`**
- `docs/SOURCE_CONTRACTS.md`：截至 2026-12-26 全部 10 源真实 HTTP 字段契约、坑点与 13 款旗舰跨站命名矩阵

### 2. 已跑通并标定的 Python 数据管道（`.venv/` + `config/` + `pipeline/`）
- Python 虚拟环境：`C:\Users\28708\ai-rank-hub\.venv`（Python 3.13.2，已装 `httpx`, `pandas`, `pyarrow`, `pyyaml`, `rapidfuzz`, `pytest`）
- 配置文件：`config/sources.yaml`（21 项 100% 真实活跃指标：17 core + 4 optional，已清理 LiveBench v1 僵尸列）、`config/aliases.yaml`（含源级 `source_overrides` 隔离 `deepseek-flash` 1017 vs 1214 冲突）、`config/anchors.json`（已基于真实数据跑过 `--calibrate` 冻结双锚点）
- 全 10 个免反爬适配器：`pipeline/sources/*.py`（真实全量拉取 `10/10 ok=True`，原始缓存位于 `.cache/raw`，可用 `--skip-fetch` 秒级复跑调试！）
- 核心引擎：`pipeline/models.py`、`pipeline/common.py`、`pipeline/resolver.py`、`pipeline/scoring.py`、`pipeline/calibrate.py`、`pipeline/build.py`
- 单元测试：`pipeline/tests/test_algorithm.py`（覆盖 T01–T12 + 标定/缓存降级 + Node v24 前后端同构校验）

### 3. 最新真实跑出的榜单状态（`data/latest.json`）
- **主榜 `main=31`**（全员 5 桶、31/31 全带美元定价、绝大多数带实测 `tok/s`、7 个帕累托前沿模型），`preview=80`，`library=34`，`archive=953`，前后端量化漂移 `drift=0.005 < 0.01`。
- Top 5 实测样例：`#1 GPT-6.3 Astra (Max) 84.60 (96%)`、`#2 Gemini 4 Neon (xHigh) 82.86 (96%)`、`#3 Gemini 4 Carbon (High) 82.53 (96%)`、`#4 Claude Fable 5.2 (Max) 81.99 (96%)`、`#5 Claude Opus 5.6 (Medium) 80.42 (73%)`。

---

## 三、待 Antigravity 接棒完成的剩余阶段（按顺序推进）

### Step 1 · Phase 3B 收尾微调（预计 10–15 分钟，用 `--skip-fetch` 极速验证）
1. 跑 `.\.venv\Scripts\pytest.exe -v pipeline/tests/test_algorithm.py` 确认全部 **13/13 通过**（刚刚已把 T01 的指标数断言从 22 改为 21）。
2. **修复 3 个轻微小瑕疵**：
   - **A. `claude-opus-5-6::max` 与 `deepseek-v4-1-flash@2026-12-14::max` 归属**：在 `pipeline/build.py` 的无档位源归属逻辑中，目前选 `primary_eid` 按 `len(obs_by_variant[e])` 优先导致 `claude-opus-5-6` 的 LiveBench/Epoch 给了 `::medium`（6 项）而不是 `::max`（5 项），以及检查 `deepseek-v4-1-flash@2026-12-14::max` 为何仍在预览区/主榜缺席；优化策略或增加 `aliases.yaml` 显式 `primary_effort`（如 `claude-opus-5-6` 选 `max`），让各家最新旗舰最高档稳入主榜！同时检查 `gpt-6-3-astra::default` 为何未被清理掉（残留了一个非 agnostic 指标？检查并消除残缺幽灵行）。
   - **B. 瘦身 `data/latest.json` 至 `< 250 KB`**（当前 `286,881 B` 触发了 `250 KB` 警告线，因为混进了 34 条 `library` 资料库模型；在 `pipeline/scoring.py` 中优先把 `library` 移至 `archive.json`，让 `latest.json` 聚焦 `main + preview` 且体积稳在 ~200 KB 内）。
   - **C. 同步更新 `docs/SCHEMA.md`** 中已由 LiveBench 2.0 替换的 3 个旧指标名（`livebench_language`/`livebench_if`/`livebench_math` → `livebench_design`/`livebench_research`），保持文档与代码 100% 同步。
3. 补强 `config/aliases.yaml` 若干高频漏网旗舰，重跑 `--skip-fetch --calibrate` + `pytest` + Node v24 对**真实 `data/latest.json`** 跑 `recomputeAll()` 验证误差 `< 0.01`。

### Step 2 · Phase 4：去 Google AI Studio Build 生成高颜值前端 UI，拉回精修并配 PWA
1. 先产出精炼投喂包 `docs/AIS_BUILD_PROMPT.md`（嵌入 `docs/rankings.d.ts` 核心类型、同构 `recomputeAll()` TS 代码、远程数据源 `./data/latest.json` 约定 + 精选的真实 Top 15 + 3 预览模型 JSON fallback 样本，严禁引入后端/数据库/Gemini API 调用）。
2. **使用 `bsk`（Chrome 已登录 `Will MING` 的 `https://aistudio.google.com/apps`）** 发 1–2 轮重炮 Prompt 给 AIS Build 生成高颜值前端初版（建议右上角选最强可用模型，不要零敲碎打浪费 Build 额度）。
3. 将生成的源码下载 ZIP（或同步 GitHub）解压放进 `C:\Users\28708\ai-rank-hub\web\`：
   - **必查安全坑**：立即清理 AIS Build 默认 `vite.config.ts` 中可能内联 `GEMINI_API_KEY` 等环境变量的代码！
   - 接入 `docs/ALGORITHM.md` 中 100% 精确同构的 TS `recomputeAll()` 引擎，替换任何 AI 估算的简化公式，确保前端默认权重算出的分数与 `data/latest.json` 误差 `< 0.01`；
   - 配置 Vite `base: './'`（兼容 GitHub Pages 子路径 `/ai-rank-hub/`）、PWA `manifest.webmanifest` + Service Worker 离线缓存 + 应用图标；
   - 将 `data/latest.json`、`data/archive.json`、`data/history/` 同步至 `web/public/data/`（或在构建脚本中自动拷贝）；
   - 本地运行 `npm ci && npm run build` 零错误通过，并起本地预览用浏览器实测桌面 + 手机视口、滑块重算、帕累托图、详情抽屉、暗/亮切换全部无 console 报错！

### Step 3 · Phase 5：配置 GitHub Actions 每日自动更新 + GitHub Pages 自动部署
1. 编写两个 workflow：
   - `.github/workflows/update-rankings.yml`：每日定时 Cron（如 `17 3 * * *` 避开 UTC 整点高峰）+ `workflow_dispatch` 手动触发 → 装 `pipeline/requirements.txt` → 跑 `python -m pipeline.build`（GitHub Actions 海外节点无代理直连）→ 若 `data/` 有更新自动 commit & push 回 `main`；若某源挂了自动沿用缓存并可发日志告警。
   - `.github/workflows/deploy-pages.yml`：监听 `main` 分支 `web/**` 与 `data/**` 变更 → 拷贝 `data/` 到 `web/public/data/` → `npm ci && npm run build` → 使用官方 `actions/deploy-pages` 部署到 GitHub Pages。
2. **关于创建远端 GitHub 公开仓库 `Will-MING/ai-rank-hub`**：
   - 本机 Git Credential Manager 已缓存 `Will-MING` 有效 HTTPS 凭据，但 Chrome/Edge 当前未登录 `github.com`。
   - 若需要创建远端空公开仓并开启 GitHub Pages，先完成全部本地 commit 与构建验收，再清晰引导用户花 10 秒在 GitHub 网页新建空公开仓 `ai-rank-hub`（或经用户登录确认后由你完成 `git remote add origin` + `git push -u origin main` + 触发一次真实 Actions 运行验收）。

### Step 4 · Phase 6：最终安全审查与向用户交付汇报
- 核查仓库中 **0 敏感凭据/API Key 泄漏**、无临时调试脚本残留、`pytest` + `npm run build` 全绿；
- 给用户清晰汇总：新建目录与文件结构、最终真实 Top 10 榜单截图/表格、前端预览/线上访问方式（含手机 PWA 安装步骤）及全部改动记录。
