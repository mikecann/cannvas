# Run with taskpolicy -b uv run --with pyyaml --with jinja2 python deploy/home-assistant/test_retic.py
"""Replay the package's actual templates without touching any valves."""
import ast
import re
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
import unittest

from jinja2 import Environment, StrictUndefined
import yaml

PACKAGE = yaml.safe_load(Path(__file__).with_name("retic.yaml").read_text().replace("!secret ", ""))
DRY, NEXT = PACKAGE["template"][2:4]
FRONT = "valve.retic_front_grass"
BACK = "valve.retic_back_grass_left"


def parse_datetime(value, default=None):
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return default


class Garden:
    def __init__(self):
        self.now = datetime.fromisoformat("2026-12-15T17:00:00+08:00")
        self.daily = dict(time=["2026-12-15", "2026-12-16", "2026-12-17"],
                          precipitation_sum=[0, 0, 0], et0_fao_evapotranspiration=[6.39, 7, 7.88])
        self.weather = SimpleNamespace(state=self.now.isoformat(), attributes=dict(daily=self.daily))
        self.dry = SimpleNamespace(state="2026-12-14", attributes=dict(short={FRONT: 3.8, BACK: 3.8}))
        self.history_state = "empty"
        # Round rates for the sums below, so tuning the real ones doesn't move them.
        self.rates = {FRONT: 0.7, BACK: 1.0}

        def states(key):
            return {"sensor.retic_dryness": self.dry.state, "sensor.retic_history": self.history_state,
                    "sensor.retic_dial_position": "run"}.get(key, "")
        states.valve = []
        self.overrides = SimpleNamespace(state="0", attributes={"days": {}})
        states.sensor = SimpleNamespace(retic_weather=self.weather, retic_dryness=self.dry, retic_overrides=self.overrides,
                                        retic_next_run=SimpleNamespace(attributes={"start": "06:00", "zones": []}))
        self.log = []
        states.sensor.retic_history = SimpleNamespace(attributes={"log": self.log})
        self.env = Environment(undefined=StrictUndefined, extensions=["jinja2.ext.loopcontrols"])
        self.env.tests["match"] = lambda value, pattern: re.match(pattern, value)
        self.env.filters.update(as_datetime=parse_datetime, as_local=lambda dt: dt)
        self.env.globals.update(
            now=lambda: self.now, states=states, timedelta=timedelta,
            today_at=lambda time: datetime.combine(self.now.date(), datetime.strptime(time, "%H:%M").time(), self.now.tzinfo),
            as_local=lambda dt: dt, as_datetime=parse_datetime,
            as_timestamp=lambda dt: dt.timestamp(),
            state_attr=lambda key, field: getattr(states.sensor, key.split(".")[1]).attributes.get(field),
        )

    def render_value(self, template, context):
        if not isinstance(template, str) or "{" not in template:
            return template
        value = self.env.from_string(template).render(context).strip()
        try:
            return ast.literal_eval(value)
        except (SyntaxError, ValueError):
            return value

    def render_sensor(self, block, trigger, previous):
        context = dict(trigger=trigger, this=previous)
        for key, value in block["variables"].items():
            context[key] = self.render_value(value, context)
            if key == "base_setup":
                context[key] = {zone: dict(setup, rate=self.rates.get(zone, setup["rate"])) for zone, setup in value.items()}
        sensor = block["sensor"][0]
        return SimpleNamespace(state=self.render_value(sensor["state"], context),
            attributes={key: self.render_value(value, context) for key, value in sensor["attributes"].items()})

    def update_balance(self, seconds=0, zone=FRONT):
        event = SimpleNamespace(id="watered" if seconds else "weather", entity_id=zone,
                                from_state=SimpleNamespace(last_changed=self.now - timedelta(seconds=seconds)),
                                to_state=SimpleNamespace(last_changed=self.now))
        self.dry = self.render_sensor(DRY, event, self.dry)
        self.env.globals["states"].sensor.retic_dryness = self.dry
        return self.dry.attributes["short"]

    def predict_next(self):
        return self.render_sensor(NEXT, None, None).state


class ReticTest(unittest.TestCase):
    def test_auto_waters_only_on_its_days(self):
        for today, hour, expected in ((13, 5, 13), (13, 7, 16), (14, 5, 16), (16, 7, 18), (17, 7, 18), (18, 7, 20), (19, 5, 20)):
            garden = Garden()
            garden.update_balance()
            garden.dry.attributes["short"] = {zone: 9 for zone in garden.dry.attributes["short"]}
            garden.now = garden.now.replace(day=today, hour=hour)
            garden.dry.state = (garden.now - timedelta(days=1)).date().isoformat()
            self.assertTrue(garden.predict_next().startswith(f"2026-12-{expected}"), (today, hour))
        self.assertEqual(garden.render_sensor(NEXT, None, None).attributes["auto_weekdays"], [2, 4, 6])

    def test_earlier_runs_never_block_a_watering_day(self):
        # Sunday 27 December was missed: Monday, Wednesday and Friday had
        # used up the old limit of three mornings in seven days.
        garden = Garden()
        garden.update_balance()
        garden.dry.attributes["short"] = {zone: 9 for zone in garden.dry.attributes["short"]}
        garden.now = garden.now.replace(day=27, hour=5)
        garden.dry.state = "2026-12-26"
        garden.log.extend(dict(at=f"2026-12-{day}T06:00:00+08:00", result="watered") for day in (21, 23, 25, 26))
        self.assertTrue(garden.predict_next().startswith("2026-12-27"))
        # Once it has started, a restart doesn't run it again.
        for result in ("watering", "stopped"):
            garden.log[-1] = dict(at="2026-12-27T06:00:00+08:00", result=result)
            self.assertTrue(garden.predict_next().startswith("2026-12-30"))

    def test_hot_morning_still_respects_days_and_late_weather(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=5)
        garden.daily["temperature_2m_max"] = [40, 37, 38]
        garden.daily["et0_fao_evapotranspiration"] = [3, 5, 5]
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))
        garden.dry.state = "2026-12-13"
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))

    def test_old_timer_cannot_bypass_auto_limit(self):
        garden = Garden()
        actions = PACKAGE["automation"][0]["actions"]
        rule = next(a["variables"]["auto_from"] for a in actions if "auto_from" in a.get("variables", {}))
        self.assertEqual(rule, NEXT["variables"]["auto_from"])
        allowed = next(a["value_template"] for a in actions if "auto_from" in a.get("value_template", ""))
        days = next(a["variables"]["auto_weekdays"] for a in actions if "auto_weekdays" in a.get("variables", {}))
        self.assertEqual(days, NEXT["variables"]["auto_weekdays"])
        earliest = garden.render_value(rule, dict(auto_weekdays=days))
        garden.env.globals["is_state"] = lambda key, state: False
        for mode in ("smart", "days", "fixed"):
            self.assertEqual(garden.render_value(allowed, dict(auto_from=earliest, mode=mode, override=None, changed=False)), mode != "smart")
        garden.now += timedelta(days=1)
        self.assertTrue(garden.render_value(allowed, dict(auto_from=earliest, mode="smart", override=None, changed=False)))

    def test_unready_history_blocks_auto_until_initialised(self):
        garden = Garden()
        garden.update_balance()
        for state in ("unavailable", "unknown"):
            garden.history_state = state
            self.assertIsNone(garden.predict_next())
        history = PACKAGE["template"][4]["sensor"][0]
        def reload_history(state, attrs):
            context = dict(trigger=dict(id="reload"), this=SimpleNamespace(state=state, attributes=attrs))
            garden.history_state = garden.render_value(history["state"], context)
            log = garden.render_value(history["attributes"]["log"], context)
            garden.env.globals["states"].sensor.retic_history.attributes["log"] = log
            return log

        self.assertEqual(reload_history("unknown", {}), [])
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))
        run = dict(at="2026-12-15T06:00:00+08:00", result="watered")
        self.assertEqual(reload_history(run["at"], {"log": [run]}), [run])
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))
        for invalid in ("broken", {}, None, [{"result": "watered"}], [{"at": "bad", "result": "watered"}]):
            reload_history(run["at"], {"log": invalid})
            self.assertIsNone(garden.predict_next())

    def test_evening_runs_survive_midnight(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=18)
        self.assertEqual(garden.update_balance(298)[FRONT], 0.3)
        self.assertEqual(garden.update_balance(299)[FRONT], 0)
        self.assertEqual(garden.dry.attributes["credit"][FRONT], 3.2)
        garden.now += timedelta(hours=7)
        garden.update_balance()  # still yesterday's forecast
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 1.3)
        self.assertEqual(garden.update_balance()[FRONT], 1.3)
        self.assertEqual(garden.dry.attributes["pending"], [])

    def test_active_manual_run(self):
        garden = Garden()
        skip = next(action["variables"]["skip"] for action in PACKAGE["automation"][0]["actions"]
                    if "skip" in action.get("variables", {}))
        garden.env.globals["is_state"] = lambda key, state: key == "script.retic_run_queue" and state == "on"
        self.assertIn("already in progress", garden.render_value(skip, dict(mode="smart", override=None, changed=False))["reason"])

    def test_schedule_boundary(self):
        garden = Garden()
        actions = PACKAGE["script"]["retic_run_schedule"]["sequence"]
        guard = actions[1]["value_template"]
        states = {"input_text.retic_queue": "", "script.retic_run_queue": "off", "script.retic_run_zone": "off"}
        garden.env.globals["is_state"] = lambda key, state: states.get(key) == state
        self.assertTrue(garden.render_value(guard, dict(auto_run=True)))
        states["input_text.retic_queue"] = FRONT + ":10"
        self.assertFalse(garden.render_value(guard, dict(auto_run=True)))

    def test_late_weather_still_gets_a_morning_check(self):
        garden = Garden()
        garden.update_balance(600)
        garden.now = garden.now.replace(day=16, hour=5)
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))

    def test_run_after_missing_weather(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=18)
        garden.update_balance(600)
        garden.now += timedelta(days=1)
        garden.update_balance(300)
        garden.weather.state = garden.now.isoformat()
        garden.daily["precipitation_sum"][0] = None
        garden.update_balance()
        self.assertEqual(len(garden.dry.attributes["pending"]), 2)
        garden.daily["precipitation_sum"][0] = 0
        garden.now += timedelta(days=1)
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 2.7)
        self.assertEqual(garden.dry.attributes["pending"], [])

    def test_missing_date_does_not_erase_run(self):
        garden = Garden()
        garden.update_balance(300)
        for values in garden.daily.values():
            values.pop(0)
        garden.now += timedelta(days=2)
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 0.3)
        self.assertEqual(garden.dry.state, "2026-12-14")
        garden.now += timedelta(days=15)
        self.assertEqual(garden.update_balance()[FRONT], 0.3)
        self.assertEqual(garden.dry.attributes["pending"], [])

    def test_midnight_run(self):
        garden = Garden()
        garden.now = garden.now.replace(day=16, hour=0, minute=5)
        garden.update_balance(600)
        runs = garden.dry.attributes["pending"]
        self.assertEqual([(run["day"], run["minutes"]) for run in runs],
                         [("2026-12-15", 5), ("2026-12-16", 5)])
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 1.3)

    def test_skip_if_yesterday_is_missing(self):
        garden = Garden()
        garden.now += timedelta(days=1)
        skip = next(action["variables"]["skip"] for action in PACKAGE["automation"][0]["actions"]
                    if "skip" in action.get("variables", {}))
        garden.env.globals["is_state"] = lambda key, state: key == "input_text.retic_queue" and state == ""
        reason = garden.render_value(skip, dict(mode="smart", past=0, ahead=0, override=None, changed=False))
        self.assertIn("incomplete", reason["reason"])

    def test_partial_runs_and_echoes(self):
        garden = Garden()
        for seconds in [0.1, 1.5, 2]:
            self.assertEqual(garden.update_balance(seconds)[FRONT], 3.8)
        self.assertEqual(garden.update_balance(162)[FRONT], 1.9)
        self.assertEqual(garden.dry.attributes["short"][BACK], 3.8)
        self.assertEqual(garden.update_balance(4000, BACK)[BACK], 0)
        self.assertEqual(garden.dry.attributes["pending"][-1]["minutes"], 16)

    def test_surplus_expires(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=6)
        garden.update_balance(600)
        garden.now += timedelta(days=1)
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 4.5)
        garden.now = garden.now.replace(hour=18)
        garden.update_balance(900)
        garden.now += timedelta(days=2)
        garden.weather.state = garden.now.isoformat()
        self.assertEqual(garden.update_balance()[FRONT], 5.5)

    def test_prediction_counts_manual_watering(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=18)
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))
        for zone in DRY["variables"]["base_setup"]:
            garden.update_balance(900, zone)
        self.assertTrue(garden.predict_next().startswith("2026-12-18"))


class LongRunTest(unittest.TestCase):
    def test_lawn_rates_are_the_ones_chosen(self):
        rates = {zone: DRY["variables"]["base_setup"][zone]["rate"] for zone in (FRONT, BACK)}
        self.assertEqual(rates, {FRONT: 0.5, BACK: 0.8})

    def test_rain_pays_for_the_days_loss_first(self):
        garden = Garden()
        garden.now = garden.now.replace(day=16, hour=19)
        garden.weather.state = garden.now.isoformat()
        garden.dry.state = "2026-12-15"
        garden.dry.attributes.update(short={FRONT: 2}, credit={}, setup={FRONT: dict(crop=0.8, rate=0.5, trigger=5)})
        garden.daily["precipitation_sum"] = [0, 6, 0]
        garden.weather.attributes["hourly"] = dict(time=["2026-12-16T10:00"], precipitation=[6])
        block = dict(NEXT, variables=dict(NEXT["variables"], start="20:00"))
        self.assertFalse(str(garden.render_sensor(block, None, None).state).startswith("2026-12-16"))
        garden.daily["precipitation_sum"] = [0, 0, 0]
        garden.weather.attributes["hourly"] = dict(time=[], precipitation=[])
        self.assertTrue(garden.render_sensor(block, None, None).state.startswith("2026-12-16"))
        # Rain forecast after the start is left to the run to weigh up.
        garden.daily["precipitation_sum"] = [0, 6, 0]
        garden.weather.attributes["hourly"] = dict(time=["2026-12-16T22:00"], precipitation=[6], precipitation_probability=[25])
        self.assertTrue(garden.render_sensor(block, None, None).state.startswith("2026-12-16"))

    def decide(self, garden, **context):
        variables = next(a["variables"] for a in PACKAGE["automation"][0]["actions"] if "decision" in a.get("variables", {}))
        garden.env.globals["states"].sensor.retic_next_run.attributes["zones"] = [dict(entity=zone, minutes=15) for zone in (BACK, FRONT)]
        values = dict(mode="smart", rain_today=0, rain_coming=0, today_weather=dict(et=8, max=30), **context)
        return {zone["entity"]: zone["minutes"] for zone in garden.render_value(variables["decision"], values)["plan"]}

    def test_evening_run_adds_what_the_day_took(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=6, minute=0)
        garden.dry.attributes.update(short={FRONT: 10, BACK: 10}, credit={}, setup={
            FRONT: dict(crop=0.8, rate=0.5, trigger=5), BACK: dict(crop=0.8, rate=0.8, trigger=5)})
        self.assertEqual(self.decide(garden), {BACK: 13, FRONT: 20})
        garden.now = garden.now.replace(hour=20)
        self.assertEqual(self.decide(garden), {BACK: 21, FRONT: 33})
        # Water already given today counts against today's loss.
        garden.dry.attributes["credit"] = {FRONT: 6.4}
        self.assertEqual(self.decide(garden)[FRONT], 20)
        garden.dry.attributes["short"] = {FRONT: 40, BACK: 0}
        self.assertEqual(self.decide(garden)[FRONT], 45)

    def test_other_zones_are_seen_whatever_their_state(self):
        # Variables come back as text and only plain values survive, like in Home Assistant.
        garden = Garden()
        sequence = PACKAGE["script"]["retic_run_zone"]["sequence"]
        garden.env.globals["states"].valve = [SimpleNamespace(entity_id=zone, state=state) for zone, state in (
            (FRONT, "open"), (BACK, "open"), ("valve.retic_zone_6", "closing"), ("valve.retic_zone_7", "unavailable"),
            ("valve.retic_zone_8", "opening"), ("valve.retic_front_garden_beds", "unknown"), ("valve.retic_back_flower_beds", "closed"), ("valve.other", "open"))]
        context = dict(zone=FRONT, minutes=10)
        for key, value in sequence[0]["variables"].items():
            context[key] = garden.render_value(value, context)
        self.assertEqual(context["others"], [BACK, "valve.retic_zone_6", "valve.retic_zone_8"])
        self.assertEqual(context["unknown_others"], ["valve.retic_zone_7", "valve.retic_front_garden_beds"])
        closing = next(step for step in sequence if "if" in step and {"action": "script.retic_close_all"} in step["then"])
        self.assertIn("stop", closing["then"][1]["then"][0])

    def test_a_stuck_valve_stops_the_run(self):
        garden = Garden()
        loop = next(step for step in PACKAGE["script"]["retic_run_schedule"]["sequence"] if "repeat" in step)["repeat"]["sequence"]
        check, again = loop[1], loop[2]["then"][1]
        retry, stop = check["then"][2]["repeat"], check["then"][3]
        self.assertEqual(retry["sequence"], [{"action": "script.retic_close_all"}])
        self.assertIn("stop", stop["then"][0])
        for state, stuck in (("closed", False), ("open", True), ("closing", True), ("unavailable", True)):
            garden.env.globals["states"].valve = [SimpleNamespace(entity_id=BACK, state=state), SimpleNamespace(entity_id="valve.other", state="open")]
            self.assertEqual(garden.render_value(stop["if"][0]["value_template"], {}), stuck)
            self.assertEqual(garden.render_value(retry["while"][0]["value_template"], dict(repeat=SimpleNamespace(index=1))), stuck)
            self.assertFalse(garden.render_value(retry["while"][0]["value_template"], dict(repeat=SimpleNamespace(index=5))))
        # The last pass gets the same check before the run is logged as watered.
        steps = PACKAGE["script"]["retic_run_schedule"]["sequence"]
        last = steps[steps.index({"action": "script.retic_close_all"}) + 1]
        self.assertEqual(last, stop)
        self.assertGreater(again["then"][0]["delay"]["seconds"], 15)
        passes = [dict(entity=BACK), dict(entity=FRONT), dict(entity=FRONT)]
        self.assertEqual([garden.render_value(again["if"][0]["value_template"], dict(passes=passes, repeat=SimpleNamespace(index=i + 1, item=SimpleNamespace(entity=item["entity"]))))
                          for i, item in enumerate(passes)], [False, False, True])

    def test_finish_time_counts_the_waits(self):
        garden = Garden()
        sequence = PACKAGE["script"]["retic_run_schedule"]["sequence"]
        event = next(step for block in sequence if "then" in block for step in block["then"] if step.get("event_data", {}).get("result") == "watering")
        started = (garden.now - timedelta(seconds=30)).isoformat()
        passes = [dict(entity=FRONT), dict(entity=FRONT), dict(entity=FRONT)]
        self.assertEqual(garden.render_value(event["event_data"]["planned"], dict(started=started, planned=45, passes=passes)), 47)

    def test_long_zones_run_in_passes(self):
        garden = Garden()
        template = PACKAGE["script"]["retic_run_schedule"]["sequence"][0]["variables"]["passes"]
        def passes(*plan):
            result = garden.render_value(template, dict(plan=[dict(entity=zone, minutes=minutes) for zone, minutes in plan]))
            return [(item["entity"], item["minutes"]) for item in result]
        self.assertEqual(passes((BACK, 16), (FRONT, 40)), [(BACK, 8), (FRONT, 14), (BACK, 8), (FRONT, 13), (FRONT, 13)])
        for minutes in range(1, 46):
            runs = [length for _, length in passes((FRONT, minutes))]
            self.assertEqual(sum(runs), minutes)
            self.assertLessEqual(max(runs), 15)
            self.assertGreaterEqual(min(runs), min(minutes, 8))
        self.assertEqual(passes(), [])
        # With Set days a zone finishes before the next starts.
        garden.env.globals["states"].sensor.retic_next_run.attributes["mode"] = "days"
        self.assertEqual(passes((BACK, 16), (FRONT, 40)), [(BACK, 8), (BACK, 8), (FRONT, 14), (FRONT, 13), (FRONT, 13)])

    def test_skipping_a_part(self):
        garden = Garden()
        sensor = PACKAGE["template"][6]
        garden.env.globals["states"].sensor.retic_run = SimpleNamespace(attributes={})
        def fire(kind, **data):
            context = dict(trigger=SimpleNamespace(id=kind, event=SimpleNamespace(data=SimpleNamespace(**data))))
            context["current"] = garden.render_value(sensor["variables"]["current"], context)
            values = {key: garden.render_value(value, context) for key, value in sensor["sensor"][0]["attributes"].items()}
            garden.env.globals["states"].sensor.retic_run = SimpleNamespace(attributes=values)
            return values
        steps = [dict(entity=BACK, minutes=8), dict(entity=FRONT, minutes=8), dict(entity=BACK, minutes=8)]
        self.assertEqual(fire("skip", run="a", zone=BACK, index=0)["skipped"], [])
        fire("progress", run="a", steps=steps, index=0)
        loop = next(step for step in PACKAGE["script"]["retic_run_schedule"]["sequence"] if "repeat" in step)["repeat"]["sequence"]
        wait = next(step["wait_template"] for step in PACKAGE["script"]["retic_run_zone"]["sequence"] if "wait_template" in step)
        def waters(run_id, zone):
            return garden.render_value(loop[2]["if"][0]["value_template"], dict(run_id=run_id, repeat=SimpleNamespace(item=SimpleNamespace(entity=zone))))
        self.assertTrue(waters("a", BACK))
        # A skip meant for another run does nothing.
        self.assertEqual(fire("skip", run="b", zone=BACK, index=0)["skipped"], [])
        # Nor does one for a step it has moved on from.
        self.assertEqual(fire("skip", run="a", zone=BACK, index=2)["skipped"], [])
        # One that left just before the same zone's next pass still counts, but
        # not once another zone has watered in between.
        fire("progress", run="c", steps=[steps[0], steps[0], steps[1]], index=1)
        self.assertEqual(fire("skip", run="c", zone=BACK, index=0)["skipped"], [BACK])
        fire("progress", run="d", steps=steps, index=2)
        self.assertEqual(fire("skip", run="d", zone=BACK, index=0)["skipped"], [])
        fire("progress", run="a", steps=steps, index=0)
        self.assertEqual(fire("skip", run="a", zone=BACK, index=0)["skipped"], [BACK])
        self.assertEqual(fire("skip", run="a", zone=BACK, index=0)["skipped"], [BACK])
        self.assertTrue(garden.render_value(wait, dict(zone=BACK, run="a")))
        self.assertFalse(garden.render_value(wait, dict(zone=FRONT, run="a")))
        # By hand, or in the next run, the same zone waters in full.
        self.assertFalse(garden.render_value(wait, dict(zone=BACK)))
        self.assertFalse(garden.render_value(wait, dict(zone=BACK, run="b")))
        self.assertFalse(waters("a", BACK))
        self.assertTrue(waters("b", BACK))
        self.assertEqual(fire("progress", run="a", steps=steps, index=1)["skipped"], [BACK])
        self.assertEqual(fire("progress", run="b", steps=steps, index=0)["skipped"], [])


OVERRIDES = PACKAGE["template"][5]
WATERING = PACKAGE["automation"][0]


class OverrideTest(unittest.TestCase):
    def change(self, garden, **data):
        trigger = SimpleNamespace(id="change", event=SimpleNamespace(data=data))
        context = dict(trigger=trigger)  # Home Assistant gives a block's variables no `this`.
        days = garden.render_value(OVERRIDES["variables"]["days"], context)
        garden.overrides.attributes["days"] = days
        return days

    def watering_vars(self, garden, **context):
        garden.env.globals["is_state"] = lambda key, state: (key, state) in {
            ("input_text.retic_queue", ""), ("input_boolean.retic_enabled", "on"), ("script.retic_run_queue", "off")}
        variables = next(action["variables"] for action in WATERING["actions"] if "decision" in action.get("variables", {}))
        values = dict(context)
        for key in ("override", "changed", "plan", "skip"):
            values[key] = garden.render_value(variables[key], values)
        return values

    def test_overrides_set_skip_clear_and_expire(self):
        garden = Garden()
        days = self.change(garden, date="2026-12-16", action="set", zones=[
            dict(entity=FRONT, minutes=46), dict(entity=BACK, minutes=0), dict(entity="light.kitchen", minutes=5),
            dict(entity=FRONT, minutes=3), dict(entity=BACK, minutes="7")])
        # Over 45 and 0 minutes, other entities and repeats are dropped.
        self.assertEqual(days["2026-12-16"], [{"entity": FRONT, "minutes": 3}, {"entity": BACK, "minutes": 7}])
        self.assertEqual(self.change(garden, date="2026-12-17", action="skip")["2026-12-17"], "skip")
        # Nothing worth watering counts as a skip.
        self.assertEqual(self.change(garden, date="2026-12-18", action="set", zones=[dict(entity=FRONT, minutes=0)])["2026-12-18"], "skip")
        self.assertNotIn("2026-12-17", self.change(garden, date="2026-12-17", action="clear"))
        # Past and malformed dates are ignored, and old ones drop off.
        self.assertNotIn("2026-12-14", self.change(garden, date="2026-12-14", action="skip"))
        self.assertNotIn("16-12-2026", self.change(garden, date="16-12-2026", action="skip"))
        garden.now += timedelta(days=2)
        self.assertEqual(sorted(self.change(garden)), ["2026-12-18"])

    def test_next_run_skips_and_follows_changed_mornings(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=18)
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))
        self.change(garden, date="2026-12-16", action="skip")
        self.assertTrue(garden.predict_next().startswith("2026-12-18"))
        # A changed morning runs even when it isn't one of Auto's days.
        self.change(garden, date="2026-12-17", action="set", zones=[dict(entity=FRONT, minutes=5)])
        self.assertTrue(garden.predict_next().startswith("2026-12-17"))
        # Once it has run, a later start doesn't water it again.
        garden.log.append(dict(at="2026-12-17T05:00:00+08:00", result="watered"))
        self.assertTrue(garden.predict_next().startswith("2026-12-18"))

    def test_a_schedule_changed_at_the_start_waits_for_its_own_time(self):
        garden = Garden()
        checks = [a["value_template"] for a in WATERING["actions"] if a.get("condition") == "template"]
        once, on_time = checks[1:3]
        attributes = garden.env.globals["states"].sensor.retic_next_run.attributes
        attributes["week"] = [dict(start="20:00", on=True, zones=[])] * 7
        for mode, start, expected in (("days", "06:00", True), ("smart", "20:30", False), ("smart", "20:00", True)):
            attributes["start"] = start
            self.assertEqual(garden.render_value(on_time, dict(mode=mode, started="2026-12-15T20:00:00+08:00")), expected)
        attributes["week"] = [dict(start="20:45", on=True, zones=[])] * 7
        self.assertFalse(garden.render_value(on_time, dict(mode="days", started="2026-12-15T20:00:00+08:00")))
        self.assertTrue(garden.render_value(once, dict(ran_dates=["2026-12-14"])))
        self.assertFalse(garden.render_value(once, dict(ran_dates=["2026-12-15"])))

    def use_week(self, garden, week=None, mode="days"):
        original = garden.env.globals["states"]
        saved = {"input_text.retic_schedule": "06:00;" + FRONT + ":10;2;" + mode + ";normal", "input_text.retic_week": week or "unknown"}
        def with_schedule(key):
            return saved[key] if key in saved else original(key)
        with_schedule.valve = original.valve
        with_schedule.sensor = original.sensor
        garden.env.globals["states"] = with_schedule
        return saved

    def test_set_days_follow_the_week(self):
        garden = Garden()  # Tue 15 Dec, 5 pm
        off = "-06:00/0,0,0,0,0"
        saved = self.use_week(garden, ";".join([off, "20:30/0,10,0,0,45", off, "06:15/5,0,0,0,0", "-06:00/9,9,9,9,9", "06:00/0,0,0,0,0", off]))
        self.assertEqual(garden.predict_next(), "2026-12-15T20:30:00+08:00")
        # Once today's has started it doesn't run again, even with a later start.
        garden.log.append(dict(at="2026-12-15T06:00:00+08:00", result="skipped"))
        self.assertTrue(garden.predict_next().startswith("2026-12-15"))
        for result in ("watering", "stopped", "watered"):
            garden.log[-1]["result"] = result
            self.assertEqual(garden.predict_next(), "2026-12-17T06:15:00+08:00")
        # Not even as a one-off change.
        self.change(garden, date="2026-12-15", action="set", zones=[dict(entity=FRONT, minutes=5)])
        self.assertEqual(garden.predict_next(), "2026-12-17T06:15:00+08:00")
        # Friday is off and Saturday has no minutes, so after Thursday it's Tuesday.
        self.change(garden, date="2026-12-17", action="skip")
        self.assertEqual(garden.predict_next(), "2026-12-22T20:30:00+08:00")
        # A changed day waters at that weekday's start, even one that's off.
        self.change(garden, date="2026-12-18", action="set", zones=[dict(entity=FRONT, minutes=5)])
        self.assertEqual(garden.predict_next(), "2026-12-18T06:00:00+08:00")
        self.change(garden, date="2026-12-18", action="clear")
        saved["input_text.retic_week"] = ";".join([off] * 7)
        self.assertIsNone(garden.predict_next())

    def test_an_unreadable_week_uses_the_default(self):
        good = "20:00/25,15,15,20,25"
        for week in (None, "", good, ";".join([good] * 8), ";".join([good] * 6 + ["20:00/25,15,15,20,46"]), ";".join([good] * 6 + ["24:00/1,1,1,1,1"]), ";".join([good] * 6 + [good + ",5"])):
            garden = Garden()
            self.use_week(garden, week, mode="fixed")
            attributes = garden.render_sensor(NEXT, None, None).attributes
            self.assertEqual(attributes["mode"], "days")
            self.assertEqual([day["on"] for day in attributes["week"]], [False, False, True, False, True, False, True], week)
            self.assertEqual(attributes["week"][0]["zones"][4], dict(entity=FRONT, minutes=25))
        # The longest week fits Home Assistant's 255 characters.
        self.assertLess(len(";".join(["-20:00/45,45,45,45,45"] * 7)), 255)

    def test_set_days_water_the_days_minutes_unless_it_rains(self):
        garden = Garden()
        garden.now = garden.now.replace(day=16, hour=20)
        variables = next(a["variables"] for a in WATERING["actions"] if "decision" in a.get("variables", {}))
        week = [dict(start="20:00", on=day == 2, zones=[dict(entity=BACK, minutes=0), dict(entity=FRONT, minutes=40)]) for day in range(7)]
        garden.env.globals["states"].sensor.retic_next_run.attributes["week"] = week
        def decide():
            return garden.render_value(variables["decision"], dict(mode="days", rain_today=0, rain_coming=0, today_weather=dict(et=8, max=40)))
        self.assertEqual(decide()["plan"], [dict(entity=FRONT, minutes=40)])
        limits = dict(past_limit=3, ahead_limit=5)
        # How dry it is doesn't matter, even when that's out of date.
        garden.dry.state = "unavailable"
        for past, ahead, reason in ((0, 0, ""), (2.9, 4.9, ""), (3, 0, "last 24 hours"), (0, 5, "next 12 hours"), (None, 0, "no rain data")):
            skip = self.watering_vars(garden, mode="days", past=past, ahead=ahead, decision=decide(), **limits)["skip"]
            self.assertIn(reason, skip.get("reason", ""))
            self.assertEqual(bool(reason), "reason" in skip)
        week[2]["on"] = False
        self.assertEqual(decide()["plan"], [])

    def test_skipped_days_are_logged_at_that_days_start(self):
        garden = Garden()
        automation = next(a for a in PACKAGE["automation"] if a["id"] == "retic_skipped_on_cannvas")
        attributes = garden.env.globals["states"].sensor.retic_next_run.attributes
        attributes.update(mode="days", week=[dict(start="16:00" if day == 1 else "20:00", on=True, zones=[]) for day in range(7)])
        garden.overrides.attributes["days"] = {"2026-12-15": "skip"}
        trigger = automation["triggers"][0]["value_template"]
        at = next(a["variables"]["at"] for a in automation["actions"] if "at" in a.get("variables", {}))
        self.assertTrue(garden.render_value(trigger, {}))
        self.assertEqual(garden.render_value(at, {}), "2026-12-15T16:00:00+08:00")
        attributes["week"][1]["start"] = "20:00"
        self.assertFalse(garden.render_value(trigger, {}))
        attributes["week"][1].update(start="16:00", on=False)
        self.assertFalse(garden.render_value(trigger, {}))
        attributes.update(mode="smart", start="06:00")
        self.assertTrue(garden.render_value(trigger, {}))

    def test_morning_waters_the_change_or_skips(self):
        garden = Garden()
        garden.now = garden.now.replace(day=16, hour=6)
        decision = dict(plan=[dict(entity=FRONT, minutes=4)], rain=False)
        base = dict(mode="smart", past=None, ahead=None, decision=decision)
        self.change(garden, date="2026-12-16", action="set", zones=[dict(entity=BACK, minutes=12)])
        values = self.watering_vars(garden, **base)
        # No rain data and a stale dryness would skip Auto, not a chosen morning.
        self.assertEqual(values["plan"], [{"entity": BACK, "minutes": 12}])
        self.assertEqual(values["skip"], {})
        self.change(garden, date="2026-12-16", action="skip")
        values = self.watering_vars(garden, **base)
        self.assertEqual(values["skip"], {"reason": "skipped on Cannvas", "wet": True})
        self.change(garden, date="2026-12-16", action="clear")
        values = self.watering_vars(garden, **base)
        self.assertEqual(values["plan"], decision["plan"])
        self.assertIn("rain data", values["skip"]["reason"])

    def test_changed_morning_passes_auto_limit(self):
        garden = Garden()
        allowed = next(a["value_template"] for a in WATERING["actions"] if "auto_from" in a.get("value_template", ""))
        for override, expected in ((None, False), ("skip", True), ([dict(entity=FRONT, minutes=5)], True)):
            changed = override is not None and override != "skip"
            self.assertEqual(garden.render_value(allowed, dict(auto_from="2026-12-20", mode="smart", override=override, changed=changed)), expected)

    def test_skipped_morning_is_logged_once_at_the_start_time(self):
        garden = Garden()
        logger = next(a for a in PACKAGE["automation"] if a["id"] == "retic_skipped_on_cannvas")
        trigger, condition = logger["triggers"][0]["value_template"], logger["conditions"][0]["value_template"]
        garden.now = garden.now.replace(day=16, hour=5, minute=59)
        self.change(garden, date="2026-12-16", action="skip")
        self.assertFalse(garden.render_value(trigger, {}))
        garden.now = garden.now.replace(hour=6, minute=0)
        self.assertTrue(garden.render_value(trigger, {}))
        self.assertTrue(garden.render_value(condition, {}))
        garden.log.append(dict(at="2026-12-16T06:00:00+08:00", result="skipped"))
        self.assertFalse(garden.render_value(condition, {}))


if __name__ == "__main__":
    unittest.main()
