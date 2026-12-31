# 5.2　用单局记录核对模拟参数

[规则依据和已知缺口](battle-rules.md) · [对照工具](../lineup_lab/battle_calibrate.py) · [测试](../lineup_lab/test_battle_calibrate.py)

有一段记录时，先固定游戏版本、双方配置、爆点和出招顺序。选取能看清的少数指标，对照模拟日志中相同角色、招式、命中段和结果的数值。工具只对明确列出的候选逐一重放，保留每条差异，不训练模型，不写工作台存档。

## 先试一条合成记录

在「动态战斗」里完成模拟后，展开单场战报下方的校准入口。点「导出空白观测表」，填写来源、版本和观测值，删除没有记录的行。通过「导入观测并对照」查看基准与候选的误差。网页一次最多 100 条观测、8 组候选，可下载详细报告。若有建议，可下载参数文件，再用页面顶部的「导入配置或参数」手动应用。请先保留原始配置，导入补丁后重新模拟验证。展开[模拟说明](battle-simulation.md)可查看各字段含义。

```powershell
python -m lineup_lab.battle_calibrate --demo
```

演示把普通百分比减伤设为 75%，用假设上限 50% 生成一条抗压损失样本，再对照 80%、40% 和 50% 三个上限。50% 应能复现该样本。此结果仅验证工具，无法据此确定游戏实际的减伤上限。

## 换成自己的记录

从动态战斗页面导出配置或含 `config` 的整份结果，保存为 `battle.json`。只读其中的输入配置，重新运行一次。对手和己方应为这场记录的实际面板。若保留多个假想场景，仅取 `trace` 指定的场景，未指定时取第一项。生成观测表和校准时会临时关闭镜像并将重复次数设为 1，只核对正向第一局。导出完整配置时会保留原来的镜像及重复设置。对照实际游戏时优先使用手动对手，在本场开始前设置好轮次、爆点和已知参数。

运行以下命令会生成一份空白的 `observations.json`，带有模拟中每轮首招、首段和轮末分数的定位信息。可另加关心的事件。核对录像后删去无法确认的行，按实际情况修改角色、招式、结果和序号，再将仍为空的 `value` 填成观测值。将真实来源标为“实测”，填入实际版本和可定位的来源。请勿把工作台生成的数值当作对照实测值。

```powershell
python -m lineup_lab.battle_calibrate battle.json --template observations.json
```

下面是手填格式示例，数字、角色、事件均需按自己的记录替换。

```json
{
  "origin": "示例",
  "source": "格式演示，未使用真实对局",
  "gameVersion": "合成样本",
  "rows": [
    {"round": 1, "kind": "出招", "team": 0, "actor": "七海", "occurrence": 1, "field": "cost", "value": 25},
    {"round": 1, "kind": "命中", "team": 0, "actor": "七海", "move": "普攻", "hit": 1, "result": "普通", "occurrence": 1, "field": "guardLoss", "value": 50, "scale": 5},
    {"round": 1, "kind": "轮末", "field": "points.1", "value": 35}
  ],
  "candidates": [{"reductionCap": 0.4}, {"reductionCap": 0.5}]
}
```

```powershell
python -m lineup_lab.battle_calibrate battle.json observations.json
python -m lineup_lab.battle_calibrate battle.json observations.json --export candidate.json
```

第一次只看报告。确认建议值得复查后可运行第二条，另存一份可导入工作台的完整配置。保留原场景列表、重复次数及未调整项。若只想试改参数，可把 `--export candidate.json` 换成 `--patch params.json`，导入后保留当前阵容。已有同名文件时停止写入。

| 字段 | 约定 |
| --- | --- |
| `origin`、`source`、`gameVersion` | “实测”或“示例”、记录位置及版本。均由录入者提供，程序不判断记录真实性或自动修正版本差异 |
| `scenario`、`seed` | 可选，填入复盘的场景 ID 和模拟随机种子时，程序会核对是否一致。模拟种子只用于复现本工具的抽样 |
| `rows` | 一局 1 至 500 条，每条必填 `round`、`kind`、`field`、`value` |
| 筛选事件 | 轮次从 1 开始，`kind` 与模拟日志类型一致。另可按 `team`（0 我方、1 对方）、`turn`、`seq`、`actor`、`actorId`、`target`、`move`、`hit`（段号从 1 开始）、`result` 精确筛选。筛选后仍有多条时用 `occurrence` 指定第几次，起点为 1 |
| `field` | 命中的 `formula`、`hpLoss`、`guardLoss`，出招的 `cost`，事件后状态 `hp.0`、`guard.1`、`ap.0`、`pp.1`、`cached.0`、`points.0` 等。后缀 0 或 1 表示队伍，抗压取当时主战。`mana.0.1` 取我方此时队内第一个后台位的援助值。特殊类型“轮末”直接取该轮结算，可指定爆点编号 `scene`，支持 `winner`、`points.0`、`hp.1` 等 |
| `candidates` | 可省略以只核对现有配置。至多 64 个对象，每个对象独立覆盖原配置中的相应 `params` 字段，不累积前一个候选的更改 |

## 读报告

`meta` 记录来源和复盘条件。每组 `trials` 按原顺序保存，序号 0 是原配置，1 起按输入排列。`comparisons` 与观测行一一对应，`error` 为模拟值减观测值。单条损失为绝对误差除以 `scale`，缺省尺度取 `max(1, |观测值|)`，总分 `score` 取算术平均。尺度可按实测分辨率设置，例如抗压差 5 点和费用差 1 点同样重要时，分别设为 5 和 1。

“未匹配”“不唯一”“缺指标”均需先查事件顺序和字段。该组总分留空，不进入 `ranking`。基线与至少一个候选都完整对齐、候选严格改善且最低误差无并列时，`proposal.params` 才给出可供复核的改动。若没有建议，查看 `note`。同一套参数应在其他独立记录上再次检查，例如跨过减伤上限的多档对照。多段、换人和连携顺序不同的对局宜先分段核对，避免把动作差异误归于伤害系数。

在 Python 中可调用 `lineup_lab.battle_calibrate.calibrate(config, observations)`。传入两个已解析的字典，第一项取工作台导出中的 `config` 内容。结果与命令行报告结构相同。
