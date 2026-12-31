"""5.1 规则核查入口。普通运行仅复算示例，--verify 另读本地原表，--save 写入核查结果。"""
import argparse
import json

from . import battle_action as action, battle_against as against, battle_damage as damage, battle_roll as roll
from .battle_snapshot import ROOT, verify
from . import battle_scenes

EXAMPLE = dict(Id=90004001, Style=0, Name="七海-普攻", PPCost=25, Damage=1.25, DmgCnt=1)


def example(*, attack=EXAMPLE, average_pp=14, rolls=(0.5, 0.25), guard=60):
    """拼点、给定出手机会、一击、计分四个条件算例。各步骤的触发条件由外部指定。"""
    panel = (400,) * 4
    a = against.Side("格挡", panel)
    b = against.Side("会心", panel)
    opening = against.clash(a, b)
    start = action.init_round(1, average_pp=average_pp)
    ready = action.begin_turn(start)
    fee = action.pp_cost(attack["PPCost"], 1)
    after = action.spend_pp(ready, fee)
    hit = roll.resolve(panel, panel, rolls=rolls)
    multiplier = damage.per_hit([attack], attack["Id"], attack["Style"])
    attacker = {9: 80, 34: multiplier, 231: 0.5}
    target = {260: 0.25}
    loss = damage.single_hit(attacker, damage.Recipient(guard), 1000, result=hit["result"], other=target)
    event = dict(event="AttackHitPost", team=1, result=hit["result"])
    extra = battle_scenes.tally(8000401, [event])["points"]
    points = [x + y for x, y in zip(opening["opening_score"], extra)]
    return dict(
        assumptions=["双方主战四维均为 400，无额外拼点效果，首次登记成功",
                     "另给右方一次普通出手机会，PP 消耗率为 1，历史偏差为 0",
                     "攻击 80、会心加成 50%、同接减伤 25% 为示例，双方无其他修饰",
                     "仅核算本段及其在爆怒场景下的得分，假设其余事件对当轮得分无影响"],
        inputs=dict(attack=attack, panel=panel, tactics=[a.tactic, b.tactic], attacker=attacker,
                    defender=target, guard=guard, hp=1000, rolls=rolls, scene=8000401),
        opening=opening, resource=dict(start=start.snapshot(), ready=ready.snapshot(), cost=fee,
                                       after=after.snapshot()),
        distribution=roll.table(panel, panel), hit=hit, damage=loss, extra=extra, points=points,
        settlement=against.settle_round(points, opening["winner"]))


def report(*, check=False):
    snapshot = verify() if check else None
    inputs = dict(attack=snapshot["sample_attack"], average_pp=snapshot["average_pp"]) if check else {}
    return dict(scope="5.1 本地规则核算，未执行游戏或训练。人指定的输入仅用于复算。",
                snapshot=snapshot, example=example(**inputs), damage_cases=damage.demo(),
                roll_cases=roll.demo(), clash_cases=against.demo(), action_cases=action.demo(),
                scene_cases=battle_scenes.demo())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="核对 local/battle-audit 下的提取快照")
    parser.add_argument("--save", action="store_true", help="更新 local/battle-audit/battle-5.1.json")
    args = parser.parse_args()
    result = report(check=args.verify)
    data = json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False)
    if args.save:
        ROOT.mkdir(parents=True, exist_ok=True)
        output = ROOT / "battle-5.1.json"
        output.write_text(data + "\n", encoding="utf-8")
        print(output)
    else:
        print(data)


if __name__ == "__main__":
    main()
