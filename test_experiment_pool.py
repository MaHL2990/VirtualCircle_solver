"""实验候选仅取合法摆法，独立复核所有推荐及原三方向。"""
import json
import unittest
from itertools import combinations

from rules import SAMPLE, VARIANTS, score
from solver import finish_mix, score_floors, solve, solve_browser, with_plans
from test_optimizer import game


def lineup(row):
    return tuple(sorted(p["index"] for p in row["people"]))


class TestExperimentPool(unittest.TestCase):
    def check_pool(self, d, root):
        json.dumps(root)
        seen = set()
        extra = root["experimentChoices"]
        self.assertLessEqual(len(extra), 24)
        for row in extra:
            self.assertEqual(row["directions"], ["experiment"])
            self.assertFalse(row["optimal"])
            self.assertEqual(row["elapsed"], root["elapsed"])
            self.assertNotIn("alternatives", row)
            self.assertNotIn("experimentChoices", row)
        rows = [root, *root["alternatives"], *extra]
        for row in rows:
            units = {a["index"]: a["pos"] for a in row["people"]}
            cards = {p: c["code"] for p, c in row["cards"].items()}
            signature = (tuple(sorted(units.items())), tuple(sorted(cards.items())), tuple(row["unlock"]))
            self.assertNotIn(signature, seen)
            seen.add(signature)
            checked = score(d, units, cards, row["unlock"])
            if d["mode"] == "mix":
                finish_mix(checked, root["reference"], score_floors(d))
            for key, value in checked.items():
                self.assertEqual(row[key], value, key)
        return rows

    def test_new_lineups_do_not_change_three_directions(self):
        # 第一名只差一次替换即可触达的名单不含 (2,3)，由实验枚举补齐。
        people = [dict(SAMPLE["people"][0], attack=i + 20) for i in range(4)]
        d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, people=people, mode="team", count=2, plans=3)

        def run(**options):
            first = score(d, {0: 0, 1: 3}, {}, [])
            first.update(elapsed=0, optimal=False)
            return with_plans(dict(d, **options), first, [])

        normal = run()
        for result in (normal, run(experiment=1), run(experiment=True, plans=2)):
            self.assertNotIn("experimentChoices", result)
        root = run(experiment=True)
        rows = self.check_pool(d, root)
        self.assertEqual({lineup(row) for row in rows}, set(combinations(range(4), 2)))
        for result in (normal, root):
            for row in [result, *result["alternatives"]]:
                del row["elapsed"]
        del root["experimentChoices"]
        self.assertEqual(root, normal)

    def test_locked_lead_and_personal_highest(self):
        people = [dict(SAMPLE["people"][0], base=[99, 0, 0, 0]) for _ in range(4)]
        people[1]["highest"] = "格挡"
        d = game([0, 1, 3, 4, 6, 7, 9, 10], {}, people=people, mode="team", count=2, plans=3,
                 strategy=dict(lead=3, highest="破招"), experiment=True, seconds=1)
        for calculate in (solve, solve_browser):
            rows = self.check_pool(d, calculate(d))
            self.assertEqual({lineup(row) for row in rows}, {(0, 3), (2, 3)})

    def test_card_and_trait_variety_and_cap(self):
        stock = {code: [1, c["cap"]] for code, c in VARIANTS.items() if c["level"] == 1}
        d = game([0, 1, 2, 6, 7], stock, mode="star", plans=3, experiment=True)
        d["grid"] = "OOT" + d["grid"][3:]
        first = score(d, {0: 0}, {2: "钢铁意志"}, [])
        first.update(elapsed=0, optimal=False)
        root = with_plans(d, first, [])
        rows = self.check_pool(d, root)
        self.assertEqual(len(root["experimentChoices"]), 24)
        self.assertGreaterEqual(len({tuple(r["traits"]) for r in rows}), 24)

    def test_mix_floors_and_chip_count(self):
        people = [dict(SAMPLE["people"][0], attack=n) for n in (20, 70, 80, 90)]
        d = game([0, 1, 6, 7], {}, people=people, box="聚光灯++", count=0,
                 mode="mix", minScores={"attack": 10}, plans=3, experiment=True, seconds=1)
        root = solve(d)
        rows = self.check_pool(d, root)
        self.assertEqual({lineup(row) for row in rows}, {(1,), (2,), (3,)})


if __name__ == "__main__":
    unittest.main()
