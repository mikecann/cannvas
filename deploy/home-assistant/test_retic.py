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

        def states(key):
            return {"sensor.retic_dryness": self.dry.state, "sensor.retic_history": self.history_state,
                    "sensor.retic_dial_position": "run"}.get(key, "")
        states.valve = []
        states.sensor = SimpleNamespace(retic_weather=self.weather, retic_dryness=self.dry)
        self.log = []
        states.sensor.retic_history = SimpleNamespace(attributes={"log": self.log})
        self.env = Environment(undefined=StrictUndefined, extensions=["jinja2.ext.loopcontrols"])
        self.env.tests["match"] = lambda value, pattern: re.match(pattern, value)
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
    def test_auto_counts_distinct_scheduled_mornings(self):
        garden = Garden()
        garden.now = garden.now.replace(day=17, hour=7)
        garden.log.extend([
            dict(at="2026-12-14T06:00:00+08:00", result="watered"),
            dict(at="2026-12-15T06:00:00+08:00", result="skipped", wet=True),
            dict(at="2026-12-16T06:00:00+08:00", result="watered"),
            dict(at="2026-12-16T07:00:00+08:00", result="watered"),
            dict(at="2026-12-17T06:00:00+08:00", result="stopped", minutes=19),
        ])
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-21"))
        garden.log.pop(0)
        self.assertTrue(garden.predict_next().startswith("2026-12-19"))
        garden.log[-1]["minutes"] = None  # restart
        self.assertTrue(garden.predict_next().startswith("2026-12-19"))
        garden.log[-1]["result"] = "skipped"
        self.assertTrue(garden.predict_next().startswith("2026-12-18"))

    def test_hot_morning_still_respects_spacing_and_late_weather(self):
        garden = Garden()
        garden.now = garden.now.replace(hour=5)
        garden.daily["temperature_2m_max"] = [36, 37, 38]
        garden.daily["et0_fao_evapotranspiration"] = [3, 5, 5]
        garden.update_balance()
        self.assertTrue(garden.predict_next().startswith("2026-12-15"))
        garden.log.append(dict(at="2026-12-14T06:00:00+08:00", result="watering"))
        garden.dry.state = "2026-12-13"
        self.assertTrue(garden.predict_next().startswith("2026-12-16"))

    def test_old_timer_cannot_bypass_auto_limit(self):
        garden = Garden()
        garden.log.append(dict(at="2026-12-14T06:00:00+08:00", result="watered"))
        actions = PACKAGE["automation"][0]["actions"]
        rule = next(a["variables"]["auto_from"] for a in actions if "auto_from" in a.get("variables", {}))
        self.assertEqual(rule, NEXT["variables"]["auto_from"])
        allowed = next(a["value_template"] for a in actions if "auto_from" in a.get("value_template", ""))
        earliest = garden.render_value(rule, {})
        garden.env.globals["is_state"] = lambda key, state: False
        for mode in ("smart", "days", "fixed"):
            self.assertEqual(garden.render_value(allowed, dict(auto_from=earliest, mode=mode)), mode != "smart")
        garden.now += timedelta(days=1)
        self.assertTrue(garden.render_value(allowed, dict(auto_from=earliest, mode="smart")))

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
        self.assertTrue(garden.predict_next().startswith("2026-12-17"))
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
        self.assertIn("already in progress", garden.render_value(skip, dict(mode="smart"))["reason"])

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
        reason = garden.render_value(skip, dict(mode="smart", past=0, ahead=0))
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
        self.assertTrue(garden.predict_next().startswith("2026-12-17"))


if __name__ == "__main__":
    unittest.main()
