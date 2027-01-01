"""基于 5.1 独立算子的单局调度。模型假设和校准字段详见 docs/battle-simulation.md。"""
from dataclasses import replace
from random import Random

from . import battle_action as action, battle_against as against, battle_damage as damage
from . import battle_roll as roll, battle_scenes as scenes
from .battle_fp import ONE, div, fp, mul

# 默认组在第 1 至 3 轮各 8 项等权，用户也可以逐轮手选。
POOLS = ((1, 2, 3, 4, 5, 6, 23, 24), tuple(range(7, 15)), tuple(range(15, 23)))
BASE = {87: 1, 89: 1, 234: .5}


def _clamp(x, maximum):
    return min(maximum, max(0, x))


def _fixed(value):
    return fp(value) / ONE


class Fighter:
    def __init__(self, data, index, override, mana_max):
        self.data = data
        self.name, self.index = data["name"], index
        self.guard, self.mana, self.debt = data["guard"], 0, 0
        self.link = data.get("link", {})
        self.mana_max = mana_max * self.link.get("maxRatio", 1)
        self.panel = override if override is not None else data["panel"]
        self.base = {**BASE, **{int(k): v for k, v in data["stats"].items()}}
        self.last, self.modifiers = {}, []
        self.passive = {}
        self.counts = [0] * len(data["effects"])

    def add_mana(self, amount):
        before = self.mana
        self.mana = _clamp(before + amount, self.mana_max)
        return self.mana - before

    def adjusted(self, key, value):
        return value + self.passive.get(key, 0) + sum(amount for k, amount, _ in self.modifiers if k == key)

    def values(self, clash=False):
        add = self.data.get("against", [0]*4)
        return tuple(_clamp(int(self.adjusted(k, self.panel[i]) + 1e-6) + (add[i] if clash else 0), 9999999)
                     for i, k in enumerate(against.PANEL))

    def stats(self):
        out = dict(self.base)
        if "231" in self.passive:
            out[231] = out.get(231, 0) + self.passive["231"]
        for key, amount, _ in self.modifiers:
            if key.isdigit():
                k = int(key)
                out[k] = out.get(k, 0) + amount
        for k in out:
            if k in (161, 230, 260):
                out[k] = _clamp(out[k], 1)
            elif k not in (27, 29, 30, 102, 103, 231, 232, 233):
                out[k] = _clamp(out[k], 999999 if k in (99, 162, 163) else 100)
            else:
                out[k] = max(-1, min(100, out[k]))
        out[9] = _clamp(self.adjusted("attack", self.data["attack"]), 999999)
        return out

    def recipient(self):
        return damage.Recipient(self.guard, self.data.get("share", 1), self.data.get("guardLock"))


class Team:
    def __init__(self, data, mana_max, override=None):
        self.data = data
        self.hp = data["hp"]
        self.units = [Fighter(v, i, override, mana_max) for i, v in enumerate(data["members"])]
        self.budget = action.Budget(0, 0, self.main.data["averagePP"])
        self.pp_max = 100
        self.spent, self.once = {}, set()

    @property
    def main(self):
        return self.units[0]

    def side(self, n):
        tactics = self.data["tactics"]
        tactic = tactics[min(n-1, len(tactics)-1)]
        panel = self.main.values(True)
        if tactic == "自动":
            # 试算策略：主战最高拼点，平手沿用面板顺序，不偷看对方策略。
            tactic = against.PANEL[panel.index(max(panel))]
        return against.Side(tactic, panel, tuple(u.values(True) for u in self.units[1:]),
                            tactic in self.data["greatest"], self.data["priority"])


class Match:
    def __init__(self, config, scenario, seed, trace, work, reverse=False):
        self.config, self.params = config, config["params"]
        self.seed, self.scenario, self.trace = seed, scenario, trace
        mana_max = self.params["manaMax"]
        self.teams = [Team(config["teams"][0], mana_max), Team(config["teams"][1], mana_max, scenario["enemy"])]
        # 在绑定敌方四维之后交换实际队伍位置，首个候选和同分规则均跟随位置。
        if reverse:
            self.teams.reverse()
        self.link_users = [(i, u) for i, team in enumerate(self.teams) for u in team.units if u.link]
        self.round, self.turn = 0, 0
        self.round_wins = [0, 0]
        self.events, self.rounds = [], []
        self.work = work
        # 爆点与选招、圆桌、命中段、额外效果分别抽样，方便只改变一组参数的对照。
        self.scene_rng, self.pick_rng, self.roll_rng, self.contact_rng, self.effect_rng = (
            Random((seed << 4) + stream) for stream in range(5))

    @property
    def hp(self):
        return [t.hp for t in self.teams]

    @property
    def stopped(self):
        return any(t.hp <= 0 for t in self.teams)

    def record(self, kind, team, text, **detail):
        if not self.trace:
            return
        if len(self.events) >= 5000:
            raise ValueError("战报超过 5000 条，请减少轮次、段数或触发次数")
        if self.link_users:
            detail["manaMax"] = [[u.mana_max for u in t.units] for t in self.teams]
        self.events.append(dict(seq=len(self.events)+1, round=self.round, turn=self.turn,
                                kind=kind, team=team, text=text, hp=self.hp,
                                guard=[t.main.guard for t in self.teams],
                                active=[t.main.index for t in self.teams],
                                ap=[t.budget.ap for t in self.teams], pp=[t.budget.pp for t in self.teams],
                                cached=[t.budget.cached for t in self.teams],
                                mana=[[u.mana for u in t.units] for t in self.teams],
                                _index=len(self.tags), **detail))

    def tag(self, event, team=None, **data):
        if self.scene:
            self.tags.append(dict(event=event, **({"team": team} if team is not None else {}), **data))

    def heal_guard(self, i, unit, value):
        self.tag(25, i, current=unit.guard, maximum=unit.data["guard"], recovery=value)
        old = unit.guard
        unit.guard = _clamp(old + value, unit.data["guard"])
        self.tag(26, i)
        return unit.guard - old

    def trigger(self, when, i, actor):
        """只分派明确配置的规则。单次状态变化不递归发起下一条攻击。"""
        for k, rule in enumerate(actor.data["effects"]):
            if when != rule["when"] or actor.counts[k] >= rule["limit"]:
                continue
            if self.effect_rng.random() >= rule["chance"]:
                continue
            actor.counts[k] += 1
            field, value, target = rule["stat"], _fixed(rule["value"]), rule["target"]
            dest = 1-i if target == "对手" else i
            team = self.teams[dest]
            units = team.units if target == "全队" else [actor if target == "自身" else team.main]
            for unit in units:
                if field == "guard":
                    if value > 0:
                        self.heal_guard(dest, unit, value)
                    else:
                        unit.guard = max(0, unit.guard+value)
                elif field == "mana":
                    unit.add_mana(value)
                elif field == "pp":
                    limit = self.params["ppCap"] or team.pp_max
                    team.budget = replace(team.budget, pp=_clamp(team.budget.pp+value, limit))
                else:
                    # 轮初和判定后效果从下一招计时，出招前效果从本招计时。
                    before_action = when in ("出招", "连携", "奥义")
                    expires = self.turn + rule["duration"] - int(before_action) if rule["duration"] else None
                    unit.modifiers.append((field, value, expires))
            self.record("状态", i, f"{actor.name} · {rule['name']}，{target} {field} {value:+g}",
                        actor=actor.name, trigger=when, stat=field, value=value, target=dest)

    def swap(self, i, broken):
        team = self.teams[i]
        pos = next((k for k, u in enumerate(team.units) if k and u.guard > 0), None)
        if pos is None:
            return
        old = team.main
        team.units.append(team.units.pop(0))
        if pos > 1:
            team.units.insert(0, team.units.pop(pos-1))
        team.budget = replace(team.budget, average_pp=team.main.data["averagePP"])
        if broken:
            self.tag(43, i)
        self.tag(1029, i)
        self.record("换人", i, f"{old.name} → {team.main.name}，" + ("破防换防" if broken else "轮次轮换"),
                    actor=team.main.name)

    def traits(self, event, i, actor, stats=None):
        """按原始面板叠加卡牌，不以已经加过成的四维重复乘算。"""
        team, other = self.teams[i], self.teams[1-i]
        for k, trait in enumerate(team.data["traits"]):
            if trait["event"] != event or k in team.once:
                continue
            stat = trait["stat"]
            enhanced = self.opening["winner"] == i and self.opening["sides"][i]["attribute"] == trait["strategy"]
            amount = trait["winAmount" if enhanced else "amount"]
            cap = trait.get("winCap" if enhanced else "cap")
            slot = (k, actor.index if stat == "抗压" else None)
            used = team.spent.get(slot, 0)
            if cap is not None:
                left = max(0, cap-used)
                amount = min(left, abs(amount)) * (-1 if amount < 0 else 1)
            if not amount:
                continue
            dest = other if trait["side"] == "enemy" else team
            if stats is not None:
                # 本击条件在扣血前检查，未触发时不改变攻击者常驻属性。
                key = {"会心伤害": 231, "破招伤害": 232, "同接伤害": 234, "援助伤害": 103}.get(stat)
                if not key or (key == 232 and other.hp <= team.hp) or (key == 231 and event == "support"):
                    continue
                # 记仇修改 #234 的比例分部，不能放大抗压溢出。
                if key == 234:
                    stats[key] = _fixed(stats[key]*(1+amount))
                else:
                    stats[key] = stats.get(key, 0)+amount
            elif stat in against.PANEL:
                for u in dest.units:
                    base = u.panel[against.PANEL.index(stat)]
                    u.passive[stat] = u.passive.get(stat, 0)+amount*base
            elif stat == "行动值":
                room = (self.params["ppCap"] or team.pp_max)-team.budget.pp
                pp = int(amount*100+.5) if trait["oncePerRound"] else _fixed(amount*100)
                amount = max(0, min(pp, room))/100
                team.budget = replace(team.budget, pp=team.budget.pp+amount*100)
            elif stat == "连携":
                targets = team.units[1:2] if event == "round" else team.units[1:]
                if not targets:
                    continue
                for u in targets:
                    u.add_mana(amount * u.mana_max)
            elif stat == "抗压" and actor.data["guard"]:
                amount = self.heal_guard(i, actor, _fixed(actor.data["guard"]*min(1, amount))) / actor.data["guard"]
            elif stat == "会心伤害" and event == "support":
                for u in team.units:
                    u.passive["231"] = u.passive.get("231", 0)+amount
            else:
                continue
            if trait["oncePerRound"]:
                team.once.add(k)
            if amount:
                team.spent[slot] = used + abs(amount)
                self.record("特性", i, f"{trait['name']} · {'强化' if enhanced else '常态'} · {stat} {amount:+g}",
                            actor=actor.name, stat=stat, value=amount, enhanced=enhanced)

    def start_round(self, n):
        self.round, self.tags = n, []
        self.start_index = len(self.events)
        requested = self.config["scenes"][n-1]
        if requested == 0 and n <= len(POOLS):
            requested = 8000001 + 100 * self.scene_rng.choice(POOLS[n-1])
        self.scene = max(0, requested)
        self.scene_name = scenes.NAMES.get(self.scene, "无爆点")
        self.initial = [(t.hp, t.data["hp"]) for t in self.teams]
        for t in self.teams:
            t.budget = action.init_round(n, average_pp=t.main.data["averagePP"], cached=t.budget.cached)
            t.pp_max = 100
            t.once.clear()
            if "ap" in self.config:
                ap = self.config["ap"][n-1]
                t.budget = replace(t.budget, ap=ap, ap_cap=ap)
        self.record("轮初", None, f"第 {n} 轮 · {self.scene_name}")
        for i, t in enumerate(self.teams):
            if n > 1 and self.params["swapPerRound"]:
                self.swap(i, False)
            for unit in t.units:
                self.trigger("轮初", i, unit)
        sides = [t.side(n) for t in self.teams]
        opening = against.clash(*sides, round_number=n)
        if opening["winner"] is None:
            opening = against.clash(*sides, tie_pick=self.pick_rng.randrange(2), round_number=n)
        self.opening = opening
        self.open_index = len(self.events)
        a, b = opening["sides"]
        i = opening["winner"]
        self.record("拼点", i, f"{sides[0].tactic} {a['points']:g} 对 {sides[1].tactic} {b['points']:g}，"
                    f"{self.teams[i].data['name']} +{opening['opening_score'][i]}", clash=opening)
        self.trigger("拼点胜", i, self.teams[i].main)
        for side, team in enumerate(self.teams):
            self.traits("round", side, team.main)

    def finish_round(self):
        if not self.stopped and self.round < self.config["rounds"] and self.params["guardRecovery"]:
            for i, team in enumerate(self.teams):
                for unit in team.units:
                    amount = self.heal_guard(i, unit, _fixed(unit.data["guard"]*self.params["guardRecovery"]))
                    if amount:
                        self.record("恢复", i, f"{unit.name} 抗压 +{amount:g}")
        self.tag(1004)
        # 同一轮按事件顺序只扫一遍，避免每次命中重跑此前事件。加分不影响本轮的行为策略。
        running = self.opening["opening_score"].copy()
        history = [running.copy()]
        if self.scene:
            counted = scenes.tally(self.scene, self.tags, initial_hp=self.initial)
            for delta in counted["deltas"]:
                running = [a+b for a, b in zip(running, delta)]
                history.append(running)
        if not self.stopped:
            settlement = against.settle_round(running, self.opening["winner"], self.round_wins)
            self.round_wins = settlement["round_wins"]
            winner = settlement["winner"]
            self.record("轮末", winner, f"{running[0]} 比 {running[1]}，{self.teams[winner].data['name']}获胜")
        else:
            winner = 1 if self.teams[0].hp <= 0 else 0
            self.record("终止", winner, "同接耗尽，本轮提前结束，不再追加轮胜")
        if self.trace:
            for j in range(self.start_index, len(self.events)):
                row = self.events[j]
                idx = row.pop("_index")
                row["points"] = history[idx] if j >= self.open_index else [0, 0]
        self.rounds.append(dict(round=self.round, scene=self.scene, name=self.scene_name,
                                points=running, winner=winner, hp=self.hp, interrupted=self.stopped))

    def expire(self):
        for i, team in enumerate(self.teams):
            for u in team.units:
                keep = [m for m in u.modifiers if m[2] is None or m[2] > self.turn]
                if len(keep) != len(u.modifiers):
                    u.modifiers = keep
                    self.record("状态结束", i, f"{u.name} 临时加成到期")

    def charge(self, i, actor, move, focus):
        team = self.teams[i]
        extra = action.focus_recovery(actor.stats().get(99, 0) if focus else 0)
        for idx, ally in enumerate(team.units[1:]):
            base = move["mana"] * move["cost"] * ally.stats()[89]
            gain = _fixed(base*self.params["mana"+str(idx+1)] + extra[idx])
            ally.add_mana(gain)

    def break_recovery(self, side, broken):
        """每名抗压耗尽的成员各触发一次。回复为固定点数，不受个人上限倍率加成。"""
        for i, unit in self.link_users:
            points = unit.link["allyBreak" if i == side else "enemyBreak"]
            if points:
                gain = unit.add_mana(points)
                source = "己方" if i == side else "对方"
                self.record("连携回复", i, f"{source}{broken.name}破防，{unit.name} 连携 +{gain:g}"
                            f"（{unit.mana:g}/{unit.mana_max:g}）", actor=unit.name, actorId=unit.index,
                            target=broken.name, stat="mana", value=gain)

    def deal(self, i, actor, move, result, num, stats, target, draws, reused):
        rival, ally = self.teams[1-i], self.teams[i]
        stats[34] = div(fp(move["power"]), fp(move["hits"])) / ONE
        if actor is not ally.main:
            self.traits("support", i, actor, stats)
        if result in ("会心", "破招"):
            self.traits("crit" if result == "会心" else "break", i, actor, stats)
        others = [u for u in rival.units[1:] if "share" in u.data and u.guard > 0 and target.guard > 0]
        execute = actor.data.get("execute")
        loss = damage.single_hit(stats, target.recipient(), rival.hp, result=result,
                                 other=target.stats(), main=actor is ally.main, team_bonus=ally.data["bonus"],
                                 chase=move.get("chase", False), reduction_cap=self.params["reductionCap"],
                                 shares=[u.recipient() for u in others], hp_reserve=rival.data["hpLock"],
                                 execute=(rival.data["hp"], *execute) if execute else None)
        rival.hp = loss["remaining_hp"]
        depleted = []
        for recipient, paid in zip([target, *others], loss["guard_loss"]):
            if recipient.guard > 0 and paid >= recipient.guard:
                depleted.append(recipient)
            recipient.guard = max(0, recipient.guard-paid)
        broken = target in depleted
        # 触发一条攻击后事件的粒度可单独指定。破防和伤害按实际资源变化另发。
        post = not reused or move.get("postPerHit", False)
        if post:
            self.tag("AttackHitPost", i, result=result)
        if loss["hp_loss"] > 0 or sum(loss["guard_loss"]) > 0:
            self.tag(2, 1-i)
            self.tag(20, 1-i, current=rival.hp)
        if broken:
            self.tag(8, 1-i)
        self.record("命中", i, f"{actor.name} · {move['name']} 第{num}段 {result}，"
                    f"抗压 −{loss['guard_loss'][0]:g}，同接 −{loss['hp_loss']:g}",
                    actor=actor.name, actorId=actor.index, target=target.name, move=move["name"],
                    result=result, hit=num, guardLoss=loss["guard_loss"][0], hpLoss=loss["hp_loss"],
                    formula=loss["formula"], shared=loss["guard_loss"][1:], reused=reused, rolls=draws,
                    debt=actor.debt, route=loss["path"])
        if self.stopped:
            return
        if loss["guard_heal_request"] > 0 or loss["hp_heal_request"] > 0:
            if loss["guard_heal_request"] > 0:
                self.heal_guard(i, actor, min(9999999, loss["guard_heal_request"]))
            ally.hp = _clamp(ally.hp + loss["hp_heal_request"], ally.data["hp"])
            self.record("吸取", i, f"{actor.name} 回复抗压和同接")
        if post:
            if result in ("格挡", "闪避"):
                self.trigger(result, 1-i, target)
                self.traits("block" if result == "格挡" else "dodge", 1-i, target)
            else:
                self.trigger("命中", i, actor)
                if result in ("会心", "破招"):
                    self.trigger(result, i, actor)
                    self.traits("crit" if result == "会心" else "break", i, actor)
        if loss["hp_loss"] > 0 or sum(loss["guard_loss"]) > 0:
            self.trigger("受伤", 1-i, target)
        if broken:
            self.record("破防", 1-i, f"{target.name} 抗压耗尽")
            self.trigger("破防", 1-i, target)
            self.traits("enemyGuardBreak", i, actor)
        for recipient in depleted:
            self.break_recovery(1-i, recipient)
        if broken and self.params["swapOnBreak"] and target.guard == 0:
            self.swap(1-i, True)

    def attack(self, i, actor, move, kind):
        team = self.teams[i]
        regular = kind == "出招"
        self.turn += 1
        self.trigger(kind, i, actor)
        cost = 0
        if regular:
            rate = div(ONE, fp(max(actor.stats()[87], self.params["ppFloor"]))) / ONE
            cost = action.pp_cost(move["cost"], rate)
            if cost > 0 and team.budget.pp <= 0 and team.budget.ap > 0:
                self.fill(team)
            team.budget = action.spend_pp(team.budget, cost)
        elif kind == "连携":
            self.tag(32, i)
        if move.get("skill", kind == "奥义") or move.get("core"):
            self.tag(13, i)
            self.traits("attack", i, actor)
        self.record(kind, i, f"{actor.name} · {move['name']}，{move['hits']} 段，消耗 {cost:g} PP",
                    actor=actor.name, actorId=actor.index, move=move["name"], cost=cost)
        prior = None
        focus = False
        for n in range(1, move["hits"]+1):
            self.work[0] += 1
            if self.work[0] > 80000:
                raise ValueError("本批次超过 80000 个伤害段，请减少重复数、段数或场景数")
            if self.contact_rng.random() >= move.get("hitChance", self.params["hitChance"]):
                self.record("未接触", i, f"{move['name']} 第{n}段没有接触目标", hit=n, actor=actor.name, move=move["name"])
                continue
            target = self.teams[1-i].main
            reused = bool(prior and move.get("reuse", self.params["reuse"]))
            draws = []

            def samples():
                for _ in range(2):
                    draws.append(self.roll_rng.random())
                    yield draws[-1]

            decision = roll.resolve(actor.values(), target.values(), rolls=samples(), debt=actor.debt,
                                    reuse=prior if reused else None, override=move.get("result"))
            actor.debt, prior = decision["debt"], decision["result"]
            focus |= prior == "会心"
            self.deal(i, actor, move, prior, n, actor.stats(), target, draws, reused)
            if self.stopped:
                return
        self.tag(1038)
        if move.get("core", kind == "奥义"):
            self.tag(1026, i, actor=actor.index)
            self.traits("ultimate", i, actor)
        if regular or focus:
            self.charge(i, actor, move, focus)
        if kind == "连携":
            self.traits("support", i, actor)
        self.tag(1002)
        self.record("收招", i, f"{actor.name} · {move['name']} 结束", actor=actor.name, move=move["name"])
        self.expire()

    def choose_move(self, actor):
        candidates = [(k, m) for k, m in enumerate(actor.data["moves"])
                      if not action.in_cooldown(self.turn+1, m["cd"], actor.last.get(k, ()))]
        if not candidates:
            return None
        priority = max(m["priority"] for _, m in candidates)
        choices = [(k, m) for k, m in candidates if m["priority"] == priority]
        weights = [m["weight"] for _, m in choices]
        k, move = choices[action.combo_index(weights, self.pick_rng.randrange(sum(weights)))]
        actor.last[k] = (self.turn+1,)
        return move

    def performances(self, i, *, ultimate=False):
        team, other = self.teams[i], self.teams[1-i]
        pending = []
        if ultimate and team.main.data.get("ultimate"):
            pending.append((team.main, team.main.data["ultimate"], "奥义"))
        for u in team.units[1:]:
            ready = u.mana >= u.mana_max
            if action.can_support(team.budget, other.budget, in_battle=not self.stopped,
                                  active_assistant_full=ready, remaining_rounds=self.config["rounds"]-self.round):
                move = u.data.get("support")
                if move is None and self.params["supportPower"] > 0:
                    move = dict(name="假设连携", power=self.params["supportPower"], hits=1, cost=0, mana=0)
                if move:
                    pending.append((u, move, "连携"))
        triggers = [action.Trigger(k, priority=m.get("priority", 0), type_priority=1 if kind=="奥义" else 0)
                    for k, (_, m, kind) in enumerate(pending)]
        for entry in action.ordered_triggers(triggers, next_unused_turn=self.turn+1):
            actor, move, kind = pending[entry.reg_id]
            if kind == "连携":
                actor.mana = 0
            self.attack(i, actor, move, kind)
            if self.stopped:
                break

    def fill(self, team):
        refilled = not team.budget.has_pp
        team.budget = action.begin_turn(team.budget)
        if refilled:
            team.pp_max = max(0, team.budget.pp)
        cap = self.params["ppCap"]
        if cap and team.budget.pp > cap:
            team.budget = replace(team.budget, pp=cap)

    def play_round(self):
        last = -1
        first = self.config["first"]
        used = set()
        start_turn = self.turn
        while not self.stopped:
            a, b = self.teams
            if action.can_end_round(a.budget, b.budget, executor=-1, turns_done=True):
                return
            locked = last >= 0 and self.teams[last].main.stats().get(177, 0) >= 1
            i = action.choose_executor(a.budget, b.budget, last=last, locked=locked,
                                       side0_count=int(last == 0 or (last == -1 and first == 1)))
            if i < 0:
                raise ValueError("行动资格与轮末检查不一致")
            team = self.teams[i]
            last = i
            self.fill(team)
            self.record("取权", i, f"{team.main.name} 取得行动权，余 {team.budget.ap} AP、{team.budget.pp:g} PP")
            if self.round == self.params["ultimateRound"] and i not in used:
                used.add(i)
                self.performances(i, ultimate=True)
            while team.budget.has_pp and not self.stopped:
                if self.turn-start_turn >= 400:
                    raise ValueError("单轮超过 400 次出招，请检查消耗、回复与连击条件")
                actor = team.main
                move = self.choose_move(actor)
                if move is None:
                    # 只有冷却招式时没有可靠的后备动作。显式放弃这一机会，避免凭空补招。
                    self.turn += 1
                    team.budget = replace(team.budget, pp=0)
                    self.record("让出", i, "无可用招式，结束本次机会")
                    self.expire()
                    break
                self.attack(i, actor, move, "出招")
                if self.stopped:
                    break
                self.performances(i)
                if not move["cost"]:
                    team.budget = replace(team.budget, pp=0)
                    self.record("让出", i, "零费常规招式只执行一次，本次机会结束")
                    break
                if not action.keep_combo(team.budget, support=False, turn_count=1, next_same_group_perform=False):
                    break
            if not self.stopped:
                other = self.teams[1-i]
                if other.budget.pp > 0:
                    other.budget = action.convert_pp(other.budget)
                    self.record("转存", 1-i, f"保留 {other.budget.cached:g} PP 供后续补充")

    def run(self):
        for n in range(1, self.config["rounds"]+1):
            self.start_round(n)
            self.play_round()
            self.finish_round()
            if self.stopped:
                break
        result = against.settle_match(self.hp, self.round_wins)
        if self.stopped:
            reason = "敌方同接耗尽" if result["winner"] == 0 else "我方同接耗尽"
        elif self.round_wins[0] == self.round_wins[1]:
            reason = "胜轮数相同，按队伍顺序决胜"
        else:
            reason = "达到轮数上限，按获胜轮数决胜"
        return dict(scenario=self.scenario["id"], seed=self.seed, winner=result["winner"],
                    reason=reason, hp=self.hp, roundWins=self.round_wins,
                    rounds=self.rounds, events=self.events, turns=self.turn)
