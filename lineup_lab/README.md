# 虚环配队实验室

独立的本地研究工具。读取已提供的 MasterData 文本快照，生成可查询的 SQLite 角色库和可离线打开的单文件页面。主计算器从这里生成的 SQLite 快照导出精简角色表。生成物默认保存在仓库忽略的 `local/lineup-lab/`，不会自动上传。

## 战斗规则复算

在项目根目录运行 `python -m lineup_lab.battle_sim` 可查看从满状态到胜负结算的演示战报。输入文件可直接使用网页导出的配置或战报。参见[5.2 动态模拟](../docs/battle-simulation.md)和[观测校准](../docs/battle-calibration.md)。

在仓库根目录运行 `python -m lineup_lab.battle_audit`，可查看一次拼点、行动、命中、伤害和爆点计分的分步示例。已有原始快照时，追加 `--verify --save` 可核对本地表并在 `local/battle-audit/` 更新核查结果。输入条件、公式、证据和仍缺的实战数据见[5.1 战斗规则还原](../docs/battle-rules.md)。该工具独立运行，战前评级和训练均不调用它。

## 导入与更新

在项目根目录使用 Python 3.10 或更高版本运行。构建只使用标准库。源目录下需要有 `Tables`、`Configs/Buff` 和 `Enums.json`。没有数据时请使用你有权使用的本地快照。此工具不包含下载器。

```powershell
python lineup_lab/build.py --master "local/battle-audit/MasterData" --label "虚环 2026-12-24 · cdcb4aa"
```

更新主计算器时，先审阅版本差异，再从当前数据库导出角色、已命名风格、推荐属性、定位和意志节点。导出结果为 `static/roster.js`，静态站的打包会带上它。本机版刷新页面即可。已存对局保留手动优先项，要使用新推荐时点击「按风格推荐」。

```powershell
$database = (Get-Content local/lineup-lab/current.json -Raw -Encoding utf8 | ConvertFrom-Json).database
python lineup_lab/export_roles.py (Join-Path local/lineup-lab $database)
```

打开生成的 `local/lineup-lab/index.html`。模板 `lineup_lab/index.html` 需经构建填入数据。换版时将 `--master` 指向新版快照，保持同一个输出目录。可用 `--out` 另选输出目录。导入器按所读文件内容生成版本号，标签仅供识别。只改未读取的游戏代码不改变数据版本号，需要另行检查结算逻辑。

- `current.json` 指向当前数据库。每个不同的导入版本保留独立的 `roles-*.sqlite`，旧版可以从旧快照重新生成页面。
- `diff-旧版本-新版本.json` 列出新增、删除和修改的主键。风格、成长、被动、状态另外列出变更字段的新旧值。效果图仅比较整图内容，节点排序也可能造成差异。
- `roster` 视图联结选手、机体、风格、成长和被动。`stats` 保存直接属性，`effects` 保存图及连接，`tokens` 以状态编号和阶段共同定位。`sources` 记录输入文件指纹。未命名风格仍可查询。
- 新版出现无法匹配的被动、缺失的图节点或已用属性编号变更时会停止构建。若只有技能说明或参数改动，先对照版本差异与实战，不要直接沿用旧结论。修改原型计分方式后也需要重新跑对照。

```sql
SELECT player, body, style_name, will, name, passive, level, graph
FROM roster WHERE role=90003001 ORDER BY style, will, id;
```

## 实验口径

按选手设置意志、攻击、抗压和四维基础值。面板不应包含将重复计算的风格成长与状态加成。总星是受控输入，切换阵容时保持不变。每人最多一个风格，队伍 1 到 3 人，站位暂不区分。状态按当下层数计算，零层不计。可直接影响面板的自身和全队状态均按数据表读取，无法折算的状态仅显示。

输出、生存、四维均值、最弱项按可调整的权重合并。各项的参照值与公式在页面内展开查看。队友增分衡量同一组人开启和关闭跨角色属性后的分差。关闭时仍保留各自的增益。触发几率、获得层数的过程、主动技能时序、对战操作和隐藏配装均未建模。状态示例用于比较条件变化，不保证可达。

穷举按角色编号递增生成所有合法无序组合。表格型 Q 学习每轮从空队出发，只在阵容完整时得到这一组的指数。状态为已选组合，动作是加入一个选手及风格。每次按逆序用后继状态已见动作中的最大值更新，学习率和折扣因子均取 1，探索率 0.75。页面默认种子为 73。确定性奖励下这相当于保留探索过的最佳路径，不对未见过的组合做泛化。没有在实战数据上训练。小规模离散任务使用 CPU。

## 验证

```powershell
python -m unittest lineup_lab.test_build -v
node lineup_lab/test_model.js
node lineup_lab/benchmark.js
```

导入测试使用默认路径的本地快照，在临时副本上验证重复导入、字段差异和坏引用隔离。模型测试仅需 Node.js。基准使用已构建的离线页面，可把页面路径作为第一个参数传入。它对两种条件和两档训练轮数分别测试种子 1 至 30。
