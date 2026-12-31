# 开发、测试与静态站构建

[返回首页](../README.md) · [维护记录](../CHANGELOG.md) · [卡库设计](card-rules/README.md) · [运行测试](#运行测试) · [静态站](#构建静态站)

## 本机启动

日常使用见[启动脚本](../README.md#启动本机版)。开发时也可以在项目目录用 uv 启动。

```sh
uv run --no-project --python 3.13 --with-requirements requirements.txt python app.py
```

`app.py` 提供本地接口，`static` 为界面。修改规则后等服务自动重载，再刷新页面。

## 代码和数据

- [cards.v2.json](../cards.v2.json) 按稳定 ID 记录类型、品质、每级基础星、属性、特性和摆放规则。协同和积极按点数记录，其余属性按百分点记录，例如 `2.8` 表示 +2.8%。
- `trade.py` 定义购买单价、回收价、预算约束和独立结算。持卡 `stock` 保留原格式，`shop` 按卡牌代码记录可买张数，`pt` 记录持有金额，`allowSell` 控制回收，`prices` 可按原始品质上限覆盖默认价格。旧存档缺少这些字段时默认不交易。
- `card_lang.py` 解析并检查表达式。`rules.py` 在实盘上独立结算，`card_cp.py` 生成约束，`star_bounds.py` 计算保守上界。增加新的运算符时需同时覆盖这些路径及对应测试。
- `board_review.py` 按传入的机位、卡位和等级调用 `rules.score`，对照实测星数。实盘复核不会调用搜索或生成交易。
- `solver.py` 负责试摆和 CP-SAT 求解。本机版先调用 `small_solver.py` 检查能否完成小盘精确搜索。若规模过大或尝试超时，则转入通用求解流程。静态版无需加载 NumPy。
- `static/role-values.js` 是[内置数值快照](../lineup_lab/role-values.md)。`static/role-files.js` 校验和迁移玩家副本。`lineup_lab/bandit.js` 提供[单步实战反馈接口](../lineup_lab/bandit.md)，不打包到网站。

## 智能配队

工作台和实验页的 `#learning` 共用开关，初始关闭。开启后，本机与静态版使用同一套候选生成和排序流程。

1. `static/opponent-scenarios.js` 为全部候选生成同一组对手，未知时用 21 个场景，手动指定时用 1 个。`static/opponent-clues.js` 固定已知项，按敌方角色和风格调整未知项。四项齐全时只算 1 场。
2. `static/lineup-rank.js` 在求解前逐场景对持卡、商店中的特性做单卡和互补卡试算。可选的 `synergyHints` 按优先顺序给出最多 12 个特性卡名，求解器仍独立核对库存、PT 和格子。提示分不带入最终排序。
3. `experiment=true` 且 `plans=3` 时，`solver.py` 为每种允许的上阵人数补找能留出特殊格的机位和开格路径，先试初始卡组及机位轮换，再轮流扩展单卡、双卡和相邻属性组合。调用 `rules.score` 复核后，按上阵名单、特性、卡组和受益人保留多样化摆法。原三方向之外的 `experimentChoices` 最多 64 套。限时试摆不能保证找到所有可行组合。
4. `static/lineup-policy.js` 枚举允许的风格和主手，遵守 `lockStyle`、指定主副手及主手留空设置。`static/lineup-rank-worker.js` 在浏览器后台调用评分逻辑。先固定一套完整方案汇总所有场景，再按各方向选优。仅对入选方案另算关闭特殊格特性的对照结果。[评分依据](scoring.md#对手场景与推荐分)
5. `static/experiment.js` 展示各方向分数与所选场景的技能变化，按当前方案导出赛前记录。可选权重另用旧版线性特征排序，无需模型也可比较三个方向。当前没有随站分发的预训练模型。

在智能配队的 `mix` 模式下，新增合法摆法也参与更新分项参考最大值。若分母提高，按最终基准重算各项并复核最低分，清除失效的最优性标记。没有合格候选时提示降低要求或延长搜索。普通面板求解沿用原有流程。

## 协同索引和规则

更新角色数值快照后，核对 [skill_rules.psv](../lineup_lab/skill_rules.psv) 的每个解锁节点，在有对应本地角色库的环境执行 `python lineup_lab/export_synergy.py`。生成的 `static/skill-mechanics.js` 随站点分发，运行和打包不需要本地数据库。导出器检查版本、风格、技能编号和等级，保留效果图编号、未核实原因及参数引用。玩家文件仍按原有结构校验。

- `static/card-mechanics.js` 按类型和特性模板识别机制，按运行中的卡库求值。`static/trait-effects.js` 处理已激活特性的事件次数、作用方、叠层和累计上限。新增特性要核对单位、阶段、共用资源和效果溢出。
- `static/synergy.js` 选择每个技能的最高已解锁等级，处理属性比较、等级分支、资源和累计事件。`static/skill-effects.js` 按技能条件和当前参数评价收益。仅能确认功能的节点保留条件说明。
- `static/synergy-view.js` 使用独立的试算副本，临时试卡和手动事件不回写工作台。新增规则后同步更新覆盖测试和使用说明。
- [三人组队搜索](trios.md) 共用 `static/trio-search.js`。浏览器通过 `trio-worker.js` 调用，命令行可用 `node lineup_lab/trios.js local/trio-results` 生成内置快照的报告。

## 卡图与识别样本

内置卡图和识别特征按卡牌 ID 关联，来源为 [zhangchole 排布助手的 58 张图标样本](https://github.com/zhangchole/virtualCircle-Helper/blob/5e103b5f27a846c16abda65f5ff2e7b24cf3af51/src/card-icons.json)，该项目注明图标取自 [ToRuTyan 配卡器](https://torutyan.github.io/vcircle-corebox/)。图标权利归游戏及相关权利人，不属于本项目 MIT 许可范围。

`static/card-icons.json` 提供本机和静态站的内置预览，`static/card-features.js` 供截图识别。更新样本时使用已安装的 Chrome 和 `requirements-browser.txt`，运行 `python build_card_features.py static/card-icons.json` 重新生成 `static/card-features.js`。普通运行、构建和修改卡牌规则无需此步骤。

浏览器学习的图标特征只保存在本机。可选的本地图标特征文件为 `local/icons.json`，缺省时使用空表。请将原始笔记、截图和识别样本保存在已忽略的 `local/` 目录，勿随源码分发。

## 运行测试

使用 Python 3.13，安装 [requirements.txt](../requirements.txt) 中的依赖，并在项目虚拟环境中执行。前端单元测试另需 Node.js。

```sh
python -m unittest
python -m unittest lineup_lab.test_build lineup_lab.test_experiment lineup_lab.test_synergy_export
python -m unittest discover -s lineup_lab -p "test_battle*.py"
node --test test_scan.js test_ui.js test_rule_picker.js test_card_library.js test_import.js test_experiment.js test_card_mechanics.js test_synergy.js lineup_lab/test_bandit.js lineup_lab/test_model.js
node --test test_skill_effects.js test_trait_effects.js test_lineup_rank.js
node --test test_opponent_scenarios.js test_opponent_clues.js test_scenario_rank.js
node --test test_battle_input.js
node --test test_trio_links.js test_trio_boxes.js test_trio_search.js
```

- Python 测试覆盖小盘全量枚举、固定盘逐卡复核、随机上界、交易、进度接口及实验候选的独立复算。
- [战斗规则复算](battle-rules.md)使用独立的标准库测试。缺少本地提取数据时跳过依赖原表的部分。
- 前端测试覆盖机体属性、图标和星数识别、库存合并、规则选择、技能与特性效果、智能配队方向和职责限制。
- 对照脚本 `benchmark_rules.py` 从 Git 历史读取上游版本，需使用带历史的仓库。[查看复测命令](card-rules/performance.md#reproduce)

## 浏览器与本机对照测试

使用 Python 3.13 和 Chrome，在项目目录运行以下命令。日常运行无需 Playwright。

```sh
uv run --no-project --python 3.13 python build_pages.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_editor_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_art_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_desk_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_experiment_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_synergy_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_trio_test.py
uv run --no-project --python 3.13 --with-requirements requirements-browser.txt python browser_battle_test.py
```

脚本在回环地址的项目子目录启动临时静态站，使用独立浏览器会话。多线程测试需要可用的 Service Worker 和至少 3 个逻辑核心。它同时检查禁用隔离、首次加载失败、持续加载失败、非法输入与无解情况。测试数据包括五种目标的小盘、解锁路径、三机体、最低分、全卡库存和演示盘。每个结果都以本机 `rules.score` 复算。对已证最优的结果还比较目标、总星、解锁数和综合基准，允许同分摆法不同。限时综合盘另取各端分项上限的最大值作为统一基准复评。

| 计时字段 | 含义 |
| --- | --- |
| `seed_ms` | 初始试摆 |
| `model_ms` | Python 建模或小盘候选准备 |
| `solve_ms` | 各阶段求解器内部时间之和，或小盘候选复算时间 |
| `call_ms` | CP-SAT 调用总时间，包含求解、转换和结果传输，不能与 `solve_ms` 相加 |
| `elapsed_s` | 共享求解流程总秒数，不含运行库下载和初始化 |

小盘直接完成搜索或初始摆法达到上界时，CP-SAT 调用次数可为 0。

## 构建静态站

```sh
python build_pages.py
python -m http.server 8000 --bind 127.0.0.1 --directory dist/site
```

打开 [本地静态预览](http://127.0.0.1:8000/)。首次构建从 npm 下载 Pyodide 314.0.8 和 cp-sat-wasm 2.2.2，校验 SHA-512 并缓存到 `dist/`。构建无需 Node.js。浏览器按 JSPI 支持情况加载 WASM 或 Asyncify 版本。

如需在 GitHub Pages 发布，在仓库 Pages 设置里选择 GitHub Actions。[部署工作流](../.github/workflows/pages.yml)在推送到 `main` 时触发。

分支推送不会自动创建独立的 Pages 预览地址。需要在线验证时，可将 `dist/site` 发布到单独的 Pages 预览仓库，在上述测试命令末尾追加 `--url https://用户名.github.io/预览仓库名/`。原仓库的手动部署工作流指向正式站点。

### 浏览器运行环境

网页版打开即可使用。首次访问可能自动刷新一次以开启多线程。第一次点「计算推荐摆法」时会从站点加载 [Pyodide](https://github.com/pyodide/pyodide/tree/314.0.8)（MPL-2.0）和 [or-tools-wasm 的 CP-SAT 子包](https://github.com/Axelwickm/or-tools-wasm/blob/stable/docs/setup.md)（Apache-2.0）。建模和搜索都在浏览器后台线程中完成，截图和对局不上传。

维护版的两种运行方式共用 `trade.py`、`solver.py`、`card_cp.py`、`rules.py` 和 `cards.v2.json`。本机使用官方 Python OR-Tools，网页版优先使用多线程 CP-SAT，桌面最多 6 线程，移动端最多 4 线程，按浏览器报告的逻辑核心数预留一核。不能开启跨源隔离时使用单线程。多线程运行失败会换新 Worker 重试单线程，CP-SAT 仍不可用时保留 Pyodide 限时试摆，只给候选方案。Pyodide 本身加载失败时需刷新重试或使用本机版。

两版分别保存对局和已学习的图标。切换设备、浏览器或网址后需重新录入。

`static/isolation.js` 构建后位于站点根目录。GitHub Pages 上由同源 Service Worker 为项目路径中的页面和 Worker 补充 COOP/COEP 响应头。需要 HTTPS 或 localhost。禁用 Service Worker 时仍可单线程运行。若自行托管，也可以直接设置 [COOP/COEP](https://github.com/Axelwickm/or-tools-wasm/blob/stable/docs/setup.md#browser-requirements)。

`cp_model_wasm.py` 只实现当前模型使用的整数约束和表达式。Pyodide 批量转换模型并保留 64 位整数，约束未变化时只替换目标。Worker 异步调用 `CpSat.createModel` 和 `CpSat.solveProto`，按下标一次取回解向量，交给 Python 独立复算。
