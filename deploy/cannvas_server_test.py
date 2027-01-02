"""Tests for deploy/cannvas-server. Run with: python3 -m unittest deploy/cannvas_server_test.py"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import time
from typing import Any
import unittest
from urllib.error import HTTPError

HERE = Path(__file__).resolve().parent


def load_server(temp: Path):
    os.environ["CANNVAS_WEB_ROOT"] = str(temp / "release" / "www")
    os.environ["CANNVAS_HEARTBEAT_PATH"] = str(temp / "heartbeat")
    os.environ["CANNVAS_HOME_ASSISTANT_CONFIG"] = str(temp / "home-assistant.json")
    os.environ["CANNVAS_UNIFI_CONFIG"] = str(temp / "unifi.json")
    os.environ["CANNVAS_INVENTORY_CONFIG"] = str(temp / "inventory.json")
    os.environ["CANNVAS_RETIC_RUNS_ARCHIVE"] = str(temp / "retic-runs-archive.json")
    loader = SourceFileLoader("cannvas_server", str(HERE / "cannvas-server"))
    module = module_from_spec(spec_from_loader("cannvas_server", loader))
    loader.exec_module(module)
    return module


def start(server: ThreadingHTTPServer) -> ThreadingHTTPServer:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def fake_states() -> list[dict]:
    states = [
        {"entity_id": "sensor.solis_load_power", "state": "2.5", "last_updated": "2026-09-25T01:00:00+00:00"},
        {"entity_id": "sensor.solis_grid_power", "state": "1.0", "last_updated": "2026-09-25T01:00:00+00:00"},
        {"entity_id": "sensor.solis_inverter_status", "state": "Normal", "last_updated": "2026-09-25T01:00:00+00:00"},
        {"entity_id": "sensor.power_production_now", "state": "3450", "attributes": {"unit_of_measurement": "W"}, "last_updated": "2026-09-25T02:00:00+00:00"},
        {"entity_id": "sensor.energy_production_today", "state": "15.889", "attributes": {"unit_of_measurement": "kWh"}},
        {"entity_id": "sensor.energy_production_tomorrow", "state": "8856", "attributes": {"unit_of_measurement": "Wh"}},
        {"entity_id": "sensor.power_highest_peak_time_today", "state": "2026-09-25T04:00:00+00:00"},
        {"entity_id": "light.kitchen", "state": "on"},
        {"entity_id": "valve.retic_back_grass_right", "state": "closed"},
        {"entity_id": "valve.retic_back_grass_left", "state": "closed"},
        {"entity_id": "valve.retic_back_flower_beds", "state": "unavailable"},
        {"entity_id": "valve.retic_front_garden_beds", "state": "closed"},
        {"entity_id": "valve.retic_front_grass", "state": "open"},
        {"entity_id": "script.retic_run_zone", "state": "on"},
        {"entity_id": "input_datetime.retic_run_ends", "state": "2026-09-29 15:30:00", "attributes": {"timestamp": 1790667000.0}},
        {"entity_id": "binary_sensor.retic_rain_sensor", "state": "off"},
        {"entity_id": "binary_sensor.retic_battery_voltage", "state": "off"},
        {"entity_id": "sensor.retic_battery_voltage", "state": "8.6"},
        {"entity_id": "binary_sensor.retic_power_supply", "state": "off"},
        {"entity_id": "sensor.retic_dial_position", "state": "Run"},
        {"entity_id": "sensor.retic_time_remaining", "state": "14"},
        {"entity_id": "input_boolean.retic_enabled", "state": "on"},
        {"entity_id": "script.retic_run_schedule", "state": "off"},
        {"entity_id": "script.retic_run_queue", "state": "on"},
        {"entity_id": "input_text.retic_queue", "state": "valve.retic_front_grass:10,valve.not_retic:5,valve.retic_back_grass_left:x,valve.retic_back_flower_beds:5"},
        {"entity_id": "input_text.retic_last_result", "state": "Skipped Tue 29 Sep, 6:00 AM: 4.1 mm of rain in the last 24 hours"},
        {"entity_id": "sensor.retic_rain_last_24h", "state": "0.2"},
        {"entity_id": "sensor.retic_rain_next_12h", "state": "1.5"},
        {"entity_id": "sensor.retic_run", "state": "unknown"},
        {"entity_id": "sensor.retic_next_run", "state": "2026-10-01T22:00:00+00:00", "attributes": {
            "mode": "smart", "start": "06:00", "skip_past_mm": 3, "skip_forecast_mm": 5,
            "zones": [{"entity": "valve.retic_back_grass_right", "minutes": 15}, {"entity": "valve.not_retic", "minutes": 5}, {"entity": "valve.retic_front_grass", "minutes": 10}],
        }},
        {"entity_id": "sensor.retic_history", "state": "2026-09-29T06:00:00+08:00", "attributes": {"log": [
            {"at": "2026-09-26T06:00:00+08:00", "result": "watered", "reason": None, "minutes": 65, "rainBefore": 0.0, "rainAfter": 0.2},
            {"at": "2026-09-29T06:00:00+08:00", "result": "skipped", "reason": "4.1 mm of rain in the last 24 hours", "minutes": None, "rainBefore": 4.1, "rainAfter": None},
            {"at": "2026-09-30T06:00:00+08:00", "result": "exploded"},
            "not an entry",
        ]}},
        {"entity_id": "sensor.retic_dryness", "state": "2026-09-28", "attributes": {
            "short": {"valve.retic_back_grass_right": 6.1, "valve.retic_front_grass": 0.0, "valve.not_retic": 9, "valve.retic_back_grass_left": "x"},
            "setup": {"valve.retic_back_grass_right": {"crop": 0.7, "rate": 0.6, "trigger": 7}, "valve.retic_front_grass": {"crop": 0.7, "rate": 0.6, "trigger": 7}},
            "level": "greener",
        }},
        {"entity_id": "switch.car_charger", "state": "on"},
        {"entity_id": "sensor.car_charger_current_consumption", "state": "1712.4", "attributes": {"unit_of_measurement": "W"}},
        {"entity_id": "sensor.car_charger_current", "state": "7.1"},
        {"entity_id": "sensor.car_charger_today_s_consumption", "state": "4.2"},
        {"entity_id": "sensor.car_charger_this_month_s_consumption", "state": "31.5"},
        {"entity_id": "input_select.car_charging_mode", "state": "solar"},
        {"entity_id": "input_text.car_charging_reason", "state": "Charging from spare sun"},
        {"entity_id": "input_datetime.car_charging_retry_after", "state": "2026-11-16 10:00:00", "attributes": {"timestamp": 1794800000.0}},
        {"entity_id": "sensor.car_charging_spare_sun", "state": "2.35"},
        {"entity_id": "sensor.byd_atto_3_battery_level", "state": "48.0", "last_changed": "2026-11-16T05:00:00+00:00"},
        {"entity_id": "sensor.byd_atto_3_range", "state": "232"},
        {"entity_id": "binary_sensor.byd_atto_3_plug", "state": "on"},
        {"entity_id": "input_number.car_charge_limit", "state": "80.0"},
        {"entity_id": "input_number.car_keep_at_least", "state": "50.0"},
        {"entity_id": "input_number.car_boost_target", "state": "80.0"},
        {"entity_id": "input_boolean.car_minimum_active", "state": "on"},
        {"entity_id": "sensor.byd_atto_3_battery_power", "state": "unavailable"},
        {"entity_id": "sensor.byd_atto_3_charge_remaining_time", "state": "unavailable"},
        {"entity_id": "binary_sensor.byd_atto_3_charging", "state": "unavailable"},
        {"entity_id": "switch.athom_outside_lights_smart_plug_v2", "state": "on"},
        {"entity_id": "sensor.athom_outside_lights_power", "state": "168.2"},
        {"entity_id": "input_select.outside_lights_on_at", "state": "sunset"},
        {"entity_id": "input_datetime.outside_lights_on_time", "state": "19:00:00"},
        {"entity_id": "input_datetime.outside_lights_off_time", "state": "22:00:00"},
        {"entity_id": "vacuum.roborock_q7_max", "state": "docked", "attributes": {"friendly_name": "Roborock Q7 Max", "fan_speed": "balanced"}},
        {"entity_id": "sensor.roborock_q7_max_battery", "state": "100", "attributes": {"unit_of_measurement": "%"}},
        {"entity_id": "select.roborock_q7_max_mop_intensity", "state": "low"},
        {"entity_id": "climate.aircon", "state": "cool", "attributes": {"temperature": 22, "fan_mode": "high", "current_temperature": 27}},
        {"entity_id": "sensor.aircon_room_temperature", "state": "26.89063"},
        {"entity_id": "sensor.outside_temperature", "state": "31.5"},
        {"entity_id": "binary_sensor.aircon_compressor_operating", "state": "on"},
        {"entity_id": "sensor.aircon_power", "state": "3.1"},
        {"entity_id": "sensor.solis_house_load_power", "state": "5.3"},
        {"entity_id": "input_datetime.aircon_off_at", "state": "2026-12-20 15:40:00", "attributes": {"timestamp": 1797752400.0}},
        {"entity_id": "automation.aircon_turn_off_when_the_timer_runs_out", "state": "on", "attributes": {"last_triggered": "2026-12-19T05:00:00+00:00"}},
    ]
    return [FakeUpstream.state_overrides.get(str(state["entity_id"]), state) for state in states]


class FakeUpstream(BaseHTTPRequestHandler):
    """Plays Home Assistant or Bruce. Records every request it sees."""

    requests: list[tuple[str, str | None]] = []
    posts: list[tuple[str, Any]] = []
    # Replace entries in the /api/states snapshot, keyed by entity id.
    state_overrides: dict[str, dict[str, object]] = {}
    redirect_to = ""
    # Home Assistant's clock, sent in the Date header. None sends the real time.
    date: str | None = None
    ding = "unknown"
    map_type = "image/png"
    camera_works = False
    vacuum_has_rooms = False
    history_fails = False
    history_response: list[list[dict[str, object]]] = []
    home = (-33.65432, 115.34567)

    def date_time_string(self, timestamp: float | None = None) -> str:
        return FakeUpstream.date or super().date_time_string(timestamp)

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        FakeUpstream.posts.append((self.path, json.loads(self.rfile.read(length))))
        if self.path == "/api/services/vacuum/clean_area" and not FakeUpstream.vacuum_has_rooms:
            # What Home Assistant answers before the vacuum's rooms are matched to areas.
            message = {"message": "Area mapping is not configured for `vacuum.roborock_q7_max`. Configure the segment-to-area mapping before using this action."}
            self.reply(400, json.dumps(message).encode(), "application/json")
        else:
            self.reply(200, b"[]", "application/json")

    def do_GET(self) -> None:
        FakeUpstream.requests.append((self.path, self.headers.get("Authorization")))
        if self.path == "/api/states":
            body = json.dumps(fake_states()).encode()
            self.reply(200, body, "application/json")
        elif self.path == "/api/config":
            latitude, longitude = FakeUpstream.home
            self.reply(200, json.dumps({"latitude": latitude, "longitude": longitude, "time_zone": "Australia/Perth"}).encode(), "application/json")
        elif self.path.startswith("/forecast?"):
            body = {"hourly": {"time": ["2026-11-09T05:00", "2026-11-09T06:00"], "precipitation": [0.4, None]}}
            self.reply(200, json.dumps(body).encode(), "application/json")
        elif self.path == "/api/states/sun.sun":
            body = json.dumps({
                "entity_id": "sun.sun",
                "state": "above_horizon",
                "attributes": {
                    "next_rising": "2026-09-25T22:00:00+00:00",
                    "next_setting": "2026-09-25T10:18:00+00:00",
                    "elevation": 41.2,
                    "rising": False,
                },
            }).encode()
            self.reply(200, body, "application/json")
        elif self.path == "/api/states/light.living_room_lights":
            body = json.dumps({
                "entity_id": "light.living_room_lights",
                "state": "on",
                "last_changed": "2026-10-14T09:30:00+00:00",
                "attributes": {"friendly_name": "Living room lights", "brightness": 255, "entity_id": ["light.tv_lamp"]},
            }).encode()
            self.reply(200, body, "application/json")
        elif self.path == "/api/states/event.front_door_ding":
            body = json.dumps({"entity_id": "event.front_door_ding", "state": FakeUpstream.ding}).encode()
            self.reply(200, body, "application/json")
        elif self.path == "/api/image_proxy/image.roborock_q7_max_map_0":
            self.reply(200, b"map-bytes", FakeUpstream.map_type)
        elif self.path == "/api/camera_proxy/camera.front_door_live_view":
            if FakeUpstream.camera_works:
                self.reply(200, b"jpeg-bytes", "image/jpeg")
            else:
                # What Home Assistant says when Ring has no picture to give.
                self.reply(500, b"500: Internal Server Error", "text/plain; charset=utf-8")
        elif self.path.startswith("/api/states/"):
            entity_id = self.path.removeprefix("/api/states/")
            state = next((state for state in fake_states() if state["entity_id"] == entity_id), None)
            if state is None:
                self.reply(404, b'{"message": "Entity not found."}', "application/json")
            else:
                self.reply(200, json.dumps(state).encode(), "application/json")
        elif self.path.startswith("/api/history/"):
            if FakeUpstream.history_fails:
                self.reply(500, b"{}", "application/json")
            else:
                self.reply(200, json.dumps(FakeUpstream.history_response).encode(), "application/json")
        elif self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", FakeUpstream.redirect_to)
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif self.path == "/range.mp4":
            self.send_response(416)
            self.send_header("Content-Range", "bytes */1234")
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self.reply(200, b"video-bytes", "video/mp4")

    def reply(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


class FakeVoice(BaseHTTPRequestHandler):
    """Plays cannvas-voice: a short event stream, the listen button and training."""

    posts: list[tuple[str, str | None, bytes]] = []

    def do_GET(self) -> None:
        if self.path == "/training":
            self.reply(200, b'{"samples": [{"id": "20261012-070000-josh-ab12"}]}')
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(b'retry: 3000\n\ndata: {"type": "state", "phase": "idle"}\n\n')

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        FakeVoice.posts.append((self.path, self.headers.get("Origin"), body))
        if self.path == "/training/start" and b"nobody" in body:
            self.reply(400, b'{"error": "Choose a speaker"}')
        else:
            self.reply(202, b'{"ok": true}')

    def reply(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


def closed_port() -> int:
    # Take a free loopback port and close it, so connecting is refused at once.
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class CannvasServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.temp_dir = tempfile.TemporaryDirectory()
        temp = Path(cls.temp_dir.name)
        www = temp / "release" / "www"
        (www / "assets").mkdir(parents=True)
        (www / "empty").mkdir()
        (www / "index.html").write_text("<h1>Cannvas</h1>")
        (www / "assets" / "app-abc123.js").write_text("console.log(1)")
        # Deployment files sit next to www/ and must never be served.
        (temp / "release" / "cannvas-server").write_text("secret")
        cls.temp = temp
        cls.module = load_server(temp)
        cls.module.CannvasHandler.log_message = lambda *args: None
        cls.server = start(cls.module.CannvasServer(("127.0.0.1", 0), cls.module.CannvasHandler))
        cls.port = cls.server.server_address[1]
        cls.upstream = start(ThreadingHTTPServer(("127.0.0.1", 0), FakeUpstream))
        cls.upstream_url = f"http://127.0.0.1:{cls.upstream.server_address[1]}"
        cls.voice = start(ThreadingHTTPServer(("127.0.0.1", 0), FakeVoice))
        cls.voice_url = f"http://127.0.0.1:{cls.voice.server_address[1]}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.upstream.shutdown()
        cls.voice.shutdown()
        cls.temp_dir.cleanup()

    def setUp(self) -> None:
        FakeUpstream.requests = []
        FakeUpstream.posts = []
        FakeUpstream.state_overrides = {}
        FakeUpstream.date = None
        FakeUpstream.ding = "unknown"
        FakeUpstream.map_type = "image/png"
        FakeUpstream.camera_works = False
        FakeUpstream.vacuum_has_rooms = False
        FakeUpstream.history_fails = False
        FakeUpstream.history_response = []
        self.module._RETIC_RUNS_CACHE.update(key=None, body=None, fetched_at=None, started_at=None, version=0, has_open=False)
        self.module._VIDEO_DOWN_UNTIL = 0.0
        self.module.VIDEO_URL = self.upstream_url
        self.module.VOICE_URL = self.voice_url
        FakeVoice.posts = []
        config = self.temp / "home-assistant.json"
        if config.exists():
            config.unlink()
        archive = self.temp / "retic-runs-archive.json"
        if archive.exists():
            archive.unlink()

    def request(self, method: str, path: str, body: bytes | None = None, headers: dict[str, str] | None = None):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=10)
        all_headers = {"Host": f"127.0.0.1:{self.port}", **(headers or {})}
        connection.request(method, path, body=body, headers=all_headers)
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response, data

    def test_serves_index_with_revalidation(self) -> None:
        response, body = self.request("GET", "/")
        self.assertEqual(response.status, 200)
        self.assertIn(b"Cannvas", body)
        self.assertEqual(response.getheader("Cache-Control"), "no-cache")

    def test_hashed_assets_are_immutable(self) -> None:
        response, _ = self.request("GET", "/assets/app-abc123.js?v=1")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Cache-Control"), "public, max-age=31536000, immutable")

    def test_does_not_serve_files_outside_www(self) -> None:
        for path in ("/cannvas-server", "/../cannvas-server", "/%2e%2e/cannvas-server"):
            response, body = self.request("GET", path)
            self.assertEqual(response.status, 404, path)
            self.assertNotIn(b"secret", body)

    def test_directory_listings_are_disabled(self) -> None:
        for path in ("/assets/", "/empty/"):
            response, _ = self.request("GET", path)
            self.assertEqual(response.status, 404, path)

    def test_rejects_foreign_host(self) -> None:
        response, _ = self.request("GET", "/api/solar", headers={"Host": f"evil.example:{self.port}"})
        self.assertEqual(response.status, 403)

    def test_allows_localhost_name(self) -> None:
        response, _ = self.request("GET", "/", headers={"Host": f"localhost:{self.port}"})
        self.assertEqual(response.status, 200)

    def test_rejects_foreign_origin(self) -> None:
        response, _ = self.request(
            "POST", "/api/heartbeat", b"{}",
            {"Content-Type": "application/json", "Origin": "http://evil.example"},
        )
        self.assertEqual(response.status, 403)

    def test_post_requires_json(self) -> None:
        response, _ = self.request("POST", "/api/system/poweroff", b'{"confirm":"poweroff"}', {"Content-Type": "text/plain"})
        self.assertEqual(response.status, 415)

    def test_routes_ignore_query_strings(self) -> None:
        response, body = self.request("GET", "/api/solar?fresh=1")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

    def test_unknown_api_is_json_404(self) -> None:
        response, _ = self.request("GET", "/api/nope")
        self.assertEqual(response.status, 404)

    def test_heartbeat_records_boot_clock(self) -> None:
        response, _ = self.request(
            "POST", "/api/heartbeat", b"{}",
            {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"},
        )
        self.assertEqual(response.status, 204)
        self.assertTrue(float((self.temp / "heartbeat").read_text()) > 0)
        response, _ = self.request("GET", "/api/heartbeat")
        self.assertEqual(response.status, 204)

    def test_concurrent_heartbeats_all_succeed(self) -> None:
        statuses: list[int] = []

        def ping() -> None:
            response, _ = self.request("GET", "/api/heartbeat")
            statuses.append(response.status)

        threads = [threading.Thread(target=ping) for _ in range(20)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(statuses, [204] * 20)

    def test_health_does_not_need_home_assistant(self) -> None:
        response, body = self.request("GET", "/api/health")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"ok": True})

    def test_solar_uses_one_states_request(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        self.module._SOLAR_CACHE.update(key=None)
        response, body = self.request("GET", "/api/solar")
        self.assertEqual(response.status, 200)
        value = json.loads(body)
        self.assertEqual(value["now"]["solarKw"], 2.5)
        self.assertEqual(value["now"]["gridKw"], -1.0)
        self.assertEqual(value["status"], "Normal")
        state_requests = [path for path, _ in FakeUpstream.requests if path.startswith("/api/states")]
        self.assertEqual(state_requests, ["/api/states"])

    def test_solar_still_answers_when_history_fails(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        self.module._SOLAR_CACHE.update(key=None, failed_at=float("-inf"))
        FakeUpstream.history_fails = True
        try:
            for _ in range(2):
                response, body = self.request("GET", "/api/solar")
                self.assertEqual(response.status, 200)
                self.assertEqual(json.loads(body)["now"]["solarKw"], 2.5)
            # The second request doesn't ask for the history again straight away.
            history = [path for path, _ in FakeUpstream.requests if path.startswith("/api/history/")]
            self.assertEqual(len(history), 1)
        finally:
            self.module._SOLAR_CACHE.update(key=None, failed_at=float("-inf"))

    def test_solar_includes_forecast_in_kilowatts(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        self.module._SOLAR_CACHE.update(key=None)
        response, body = self.request("GET", "/api/solar")
        self.assertEqual(response.status, 200)
        value = json.loads(body)
        self.assertEqual(value["forecast"], {
            "potentialKw": 3.45,
            "todayKwh": 15.889,
            # Not reported by the fake Home Assistant.
            "remainingKwh": None,
            "tomorrowKwh": 8.856,
            "peakAt": "2026-09-25T04:00:00+00:00",
        })
        # The forecast's newer timestamp must not make stale inverter data look live.
        self.assertEqual(value["updatedAt"], "2026-09-25T01:00:00+00:00")
        self.assertIn("possible", value["series"])

    def test_grid_energy_splits_import_and_export(self) -> None:
        # Positive grid power is export. 1 h exporting 2 kW, then 30 min importing 1 kW.
        points = [(0.0, 2.0), (3600.0, -1.0)]
        imported, exported = self.module.grid_energy_kwh(points, 0.0, 5400.0)
        self.assertAlmostEqual(exported, 2.0)
        self.assertAlmostEqual(imported, 0.5)

    def test_grid_energy_skips_gaps_and_clips_to_the_day(self) -> None:
        # Starts before midnight (0), goes unavailable for an hour, then imports.
        points = [(-1800.0, -2.0), (1800.0, None), (5400.0, -1.0)]
        imported, exported = self.module.grid_energy_kwh(points, 0.0, 9000.0)
        # 0.5 h at 2 kW, the gap counts for nothing, then 1 h at 1 kW.
        self.assertAlmostEqual(imported, 2.0)
        self.assertAlmostEqual(exported, 0.0)

    def test_kilo_divisor_follows_the_unit(self) -> None:
        divisor = self.module.kilo_divisor
        self.assertEqual(divisor({"attributes": {"unit_of_measurement": "W"}}), 1000)
        self.assertEqual(divisor({"attributes": {"unit_of_measurement": "kWh"}}, default=1000), 1)
        # A missing sensor keeps the unit its history is known to use.
        self.assertEqual(divisor({}, default=1000), 1000)
        self.assertEqual(divisor({}), 1)

    def test_sun_without_home_assistant(self) -> None:
        response, body = self.request("GET", "/api/sun")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

    def test_sun_reports_next_rising_and_setting(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        response, body = self.request("GET", "/api/sun")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {
            "configured": True,
            "state": "above_horizon",
            "elevation": 41.2,
            "rising": False,
            "nextRising": "2026-09-25T22:00:00+00:00",
            "nextSetting": "2026-09-25T10:18:00+00:00",
        })
        self.assertEqual(FakeUpstream.requests, [("/api/states/sun.sun", "Bearer " + "t" * 40)])

    def test_sun_hides_home_assistant_failures(self) -> None:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            closed_port = probe.getsockname()[1]
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": f"http://127.0.0.1:{closed_port}", "token": "t" * 40}))
        response, body = self.request("GET", "/api/sun")
        self.assertEqual(response.status, 502)
        self.assertEqual(json.loads(body), {"error": "Home Assistant is unavailable"})

    def test_entity_without_home_assistant(self) -> None:
        response, body = self.request("GET", "/api/home-assistant/entity?id=light.living_room_lights")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

    def test_entity_reports_one_light(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        response, body = self.request("GET", "/api/home-assistant/entity?id=light.living_room_lights")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {
            "configured": True,
            "entity": {
                "entityId": "light.living_room_lights",
                "domain": "light",
                "name": "Living room lights",
                "state": "on",
                "lastChanged": "2026-10-14T09:30:00+00:00",
                "attributes": {"brightness": 255},
            },
        })
        self.assertEqual(FakeUpstream.requests, [("/api/states/light.living_room_lights", "Bearer " + "t" * 40)])

    def test_entity_that_does_not_exist_is_null(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        response, body = self.request("GET", "/api/home-assistant/entity?id=light.missing")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": True, "entity": None})

    def test_entity_only_reads_switchable_domains(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))
        for entity_id in ("sensor.solis_load_power", "person.mike", "light.../../config", ""):
            response, body = self.request("GET", f"/api/home-assistant/entity?id={entity_id}")
            self.assertEqual(response.status, 400, entity_id)
            self.assertEqual(json.loads(body), {"error": "That Home Assistant entity is not allowed"})
        self.assertEqual(FakeUpstream.requests, [])

    def connect_home_assistant(self) -> None:
        (self.temp / "home-assistant.json").write_text(json.dumps({"url": self.upstream_url, "token": "t" * 40}))

    def action(self, entity_id: str, action: str, **extra: str):
        body = json.dumps({"entityId": entity_id, "action": action, **extra}).encode()
        return self.request("POST", "/api/home-assistant/action", body, {"Content-Type": "application/json"})

    def test_vacuum_can_start_pause_and_go_home(self) -> None:
        self.connect_home_assistant()
        for action in ("start", "pause", "return_to_base"):
            response, _ = self.action("vacuum.roborock_q7_max", action)
            self.assertEqual(response.status, 200, action)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/vacuum/start", {"entity_id": "vacuum.roborock_q7_max"}),
            ("/api/services/vacuum/pause", {"entity_id": "vacuum.roborock_q7_max"}),
            ("/api/services/vacuum/return_to_base", {"entity_id": "vacuum.roborock_q7_max"}),
        ])

    def test_vacuum_cleans_a_named_set_of_rooms(self) -> None:
        self.connect_home_assistant()
        FakeUpstream.vacuum_has_rooms = True
        response, _ = self.action("vacuum.roborock_q7_max", "clean_area", preset="living_room_kitchen")
        self.assertEqual(response.status, 200)
        response, _ = self.action("vacuum.roborock_q7_max", "clean_area", preset="main_bedroom_ensuite")
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/vacuum/clean_area", {"entity_id": "vacuum.roborock_q7_max", "cleaning_area_id": ["living_room", "kitchen"]}),
            ("/api/services/vacuum/clean_area", {"entity_id": "vacuum.roborock_q7_max", "cleaning_area_id": ["bedroom"]}),
        ])

    def test_room_cleans_only_use_the_presets(self) -> None:
        self.connect_home_assistant()
        FakeUpstream.vacuum_has_rooms = True
        for extra in ({}, {"preset": "bedroom"}, {"preset": ""}, {"cleaning_area_id": "bedroom"}):
            response, body = self.action("vacuum.roborock_q7_max", "clean_area", **extra)
            self.assertEqual(response.status, 400, extra)
            self.assertEqual(json.loads(body), {"error": "That Home Assistant action is not allowed"})
        response, _ = self.action("vacuum.another_vacuum", "clean_area", preset="living_room_kitchen")
        self.assertEqual(response.status, 400)
        self.assertEqual(FakeUpstream.posts, [])

    def test_room_clean_before_the_vacuum_knows_its_rooms(self) -> None:
        self.connect_home_assistant()
        response, body = self.action("vacuum.roborock_q7_max", "clean_area", preset="living_room_kitchen")
        self.assertEqual(response.status, 409)
        self.assertEqual(json.loads(body), {"error": "The vacuum doesn't know its rooms yet"})

    def test_only_those_vacuum_actions_are_allowed(self) -> None:
        self.connect_home_assistant()
        refused = [
            ("vacuum.roborock_q7_max", "stop"),
            ("vacuum.roborock_q7_max", "locate"),
            ("vacuum.roborock_q7_max", "clean_spot"),
            ("vacuum.roborock_q7_max", "send_command"),
            ("vacuum.roborock_q7_max", "turn_on"),
            ("vacuum.another_vacuum", "start"),
            ("light.kitchen", "start"),
            ("script.anything", "return_to_base"),
        ]
        for entity_id, action in refused:
            response, body = self.action(entity_id, action)
            self.assertEqual(response.status, 400, (entity_id, action))
            self.assertEqual(json.loads(body), {"error": "That Home Assistant action is not allowed"})
        self.assertEqual(FakeUpstream.posts, [])

    def test_key_lights_switch_like_any_light(self) -> None:
        self.connect_home_assistant()
        response, _ = self.action("light.elgato_key_light_mk_2_e1a2", "turn_on")
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [("/api/services/light/turn_on", {"entity_id": "light.elgato_key_light_mk_2_e1a2"})])

    def test_vacuum_map_is_proxied_with_the_token(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("GET", "/api/vacuum/map?v=2026-10-21T00:55:12Z")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"map-bytes")
        self.assertEqual(response.getheader("Content-Type"), "image/png")
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        self.assertEqual(FakeUpstream.requests, [("/api/image_proxy/image.roborock_q7_max_map_0", "Bearer " + "t" * 40)])

    def test_vacuum_status_filters_to_roborock_entities(self) -> None:
        response, body = self.request("GET", "/api/vacuum")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

        self.connect_home_assistant()
        response, body = self.request("GET", "/api/vacuum")
        self.assertEqual(response.status, 200)
        data = json.loads(body)
        self.assertTrue(data["configured"])
        by_id = {item["entityId"]: item for item in data["entities"]}
        self.assertEqual(set(by_id), {
            "vacuum.roborock_q7_max",
            "sensor.roborock_q7_max_battery",
            "select.roborock_q7_max_mop_intensity",
        })
        self.assertEqual(by_id["vacuum.roborock_q7_max"]["attributes"]["fan_speed"], "balanced")

    def test_vacuum_settings_updates_suction_and_mop(self) -> None:
        self.connect_home_assistant()
        response, body = self.request(
            "POST",
            "/api/vacuum/settings",
            json.dumps({"fanSpeed": "turbo", "mopIntensity": "medium"}).encode(),
            {"Content-Type": "application/json"},
        )
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"ok": True, "settings": {"fanSpeed": "turbo", "mopIntensity": "medium"}})
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/vacuum/set_fan_speed", {"entity_id": "vacuum.roborock_q7_max", "fan_speed": "turbo"}),
            ("/api/services/select/select_option", {"entity_id": "select.roborock_q7_max_mop_intensity", "option": "medium"}),
        ])

    def test_vacuum_settings_rejects_bad_values(self) -> None:
        self.connect_home_assistant()
        for bad in ({}, {"fanSpeed": "warp"}, {"mopIntensity": "soak"}, {"other": "x"}):
            response, _ = self.request(
                "POST",
                "/api/vacuum/settings",
                json.dumps(bad).encode(),
                {"Content-Type": "application/json"},
            )
            self.assertEqual(response.status, 400, bad)
        self.assertEqual(FakeUpstream.posts, [])

    def test_vacuum_locate_beeps_roborock(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("POST", "/api/vacuum/locate", b"{}", {"Content-Type": "application/json"})
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"ok": True})
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/vacuum/locate", {"entity_id": "vacuum.roborock_q7_max"}),
        ])

    def test_only_pictures_are_proxied(self) -> None:
        self.connect_home_assistant()
        FakeUpstream.map_type = "text/html"
        response, body = self.request("GET", "/api/vacuum/map")
        self.assertEqual(response.status, 502)
        self.assertNotIn(b"map-bytes", body)

    def test_doorbell_snapshot(self) -> None:
        self.connect_home_assistant()
        FakeUpstream.camera_works = True
        response, body = self.request("GET", "/api/doorbell/snapshot?t=1")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"jpeg-bytes")
        self.assertEqual(FakeUpstream.requests, [("/api/camera_proxy/camera.front_door_live_view", "Bearer " + "t" * 40)])

    def test_doorbell_without_a_picture(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("GET", "/api/doorbell/snapshot")
        self.assertEqual(response.status, 502)
        self.assertEqual(json.loads(body), {"error": "The doorbell has no picture right now"})

    def test_pictures_need_home_assistant(self) -> None:
        for path in ("/api/vacuum/map", "/api/doorbell/snapshot"):
            response, _ = self.request("GET", path)
            self.assertEqual(response.status, 409, path)

    def test_doorbell_ding_age_uses_home_assistants_clock(self) -> None:
        self.connect_home_assistant()
        FakeUpstream.ding = "2026-10-21T01:00:00.123456+00:00"
        FakeUpstream.date = "Wed, 21 Oct 2026 01:00:12 GMT"
        response, body = self.request("GET", "/api/doorbell/ding")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": True, "ding": "2026-10-21T01:00:00.123456+00:00", "ageSeconds": 11.9})
        self.assertEqual(FakeUpstream.requests, [("/api/states/event.front_door_ding", "Bearer " + "t" * 40)])

    def test_doorbell_that_never_rang(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("GET", "/api/doorbell/ding")
        self.assertEqual(json.loads(body), {"configured": True, "ding": None, "ageSeconds": None})

    def test_doorbell_without_home_assistant(self) -> None:
        response, body = self.request("GET", "/api/doorbell/ding")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

    def post_json(self, path: str, value: object):
        return self.request("POST", path, json.dumps(value).encode(), {"Content-Type": "application/json"})

    def test_retic_without_home_assistant(self) -> None:
        response, body = self.request("GET", "/api/retic")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})
        response, _ = self.post_json("/api/retic/run", {"entityId": "valve.retic_front_grass", "minutes": 5})
        self.assertEqual(response.status, 409)

    def test_retic_reports_zones_run_and_sensors(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("GET", "/api/retic")
        self.assertEqual(response.status, 200)
        value = json.loads(body)
        self.assertEqual([zone["zone"] for zone in value["zones"]], [1, 2, 3, 4, 5])
        self.assertEqual(value["zones"][4], {"zone": 5, "entityId": "valve.retic_front_grass", "name": "Front grass", "state": "open", "open": True})
        # An unavailable valve is unknown, not closed.
        self.assertEqual(value["zones"][2]["state"], None)
        self.assertFalse(value["zones"][2]["open"])
        self.assertEqual(value["run"], {"entityId": "valve.retic_front_grass", "endsAt": "2026-09-29T07:30:00+00:00"})
        self.assertEqual(value["runMinutes"], [5, 10, 15])
        # Only real zones with whole minutes, in order.
        self.assertEqual(value["queue"], [
            {"entityId": "valve.retic_front_grass", "minutes": 10},
            {"entityId": "valve.retic_back_flower_beds", "minutes": 5},
        ])
        self.assertIs(value["queueRunning"], True)
        self.assertEqual(value["controllerMinutesLeft"], 14)
        self.assertEqual(value["dial"], "Run")
        self.assertIs(value["rainDetected"], False)
        self.assertIs(value["batteryLow"], False)
        self.assertEqual(value["batteryVolts"], 8.6)
        self.assertTrue(value["available"])
        # The run log passes through, dropping anything malformed.
        self.assertEqual(value["history"], [
            {"at": "2026-09-26T06:00:00+08:00", "result": "watered", "reason": None, "minutes": 65, "plannedMinutes": None, "rainBefore": 0.0, "rainAfter": 0.2},
            {"at": "2026-09-29T06:00:00+08:00", "result": "skipped", "reason": "4.1 mm of rain in the last 24 hours", "minutes": None, "plannedMinutes": None, "rainBefore": 4.1, "rainAfter": None},
        ])
        self.assertEqual([path for path, _ in FakeUpstream.requests], ["/api/states"])

    def test_retic_rain_uses_the_rounded_home_location_and_caches(self) -> None:
        self.connect_home_assistant()
        self.module.OPEN_METEO_URL = f"{self.upstream_url}/forecast"
        self.module._RETIC_RAIN_CACHE.update(key=None, body=None, fetched_at=0.0)
        response, body = self.request("GET", "/api/retic/rain")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": True, "time": ["2026-11-09T05:00", "2026-11-09T06:00"], "precipitation": [0.4, None]})
        forecast = [path for path, _ in FakeUpstream.requests if path.startswith("/forecast?")]
        self.assertEqual(len(forecast), 1)
        # About 1 km, the same as the Home Assistant rain sensors, and never the exact spot.
        self.assertIn("latitude=-33.65&longitude=115.35", forecast[0])
        self.request("GET", "/api/retic/rain")
        self.assertEqual(len([path for path, _ in FakeUpstream.requests if path.startswith("/forecast?")]), 1)
        # A different home location doesn't get the cached rain.
        FakeUpstream.home = (-31.95, 115.86)
        try:
            self.request("GET", "/api/retic/rain")
        finally:
            FakeUpstream.home = (-33.65432, 115.34567)
        forecast = [path for path, _ in FakeUpstream.requests if path.startswith("/forecast?")]
        self.assertEqual(len(forecast), 2)
        self.assertIn("latitude=-31.95&longitude=115.86", forecast[1])

    def test_retic_runs_debounces_classifies_and_caches(self) -> None:
        response, body = self.request("GET", "/api/retic/runs")
        self.assertEqual(response.status, 200)
        self.assertEqual(json.loads(body), {"configured": False})

        self.connect_home_assistant()
        now = datetime.now(self.module.SOLAR_ZONE)
        today = now.date().isoformat()
        # 6:00 am scheduled run with tuya-local 0.1s bounce + 9:30 am manual run + 1s stray echo.
        FakeUpstream.history_response = [
            [
                {"entity_id": "script.retic_run_schedule", "state": "off", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "on", "last_changed": f"{today}T06:00:02+08:00"},
                {"state": "off", "last_changed": f"{today}T06:13:02+08:00"},
            ],
            [
                {"entity_id": "valve.retic_back_grass_right", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:00:03+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:00:03.200000+08:00"},
                {"state": "open", "last_changed": f"{today}T06:00:03.600000+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:08:03+08:00"},
                {"state": "open", "last_changed": f"{today}T06:08:03.200000+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:08:03.500000+08:00"},
            ],
            [
                {"entity_id": "valve.retic_front_grass", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:08:03+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:13:04+08:00"},
                # Short stray echo (< 20s) should be dropped.
                {"state": "open", "last_changed": f"{today}T08:00:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T08:00:02+08:00"},
                # Manual run outside the schedule window.
                {"state": "open", "last_changed": f"{today}T09:30:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T09:35:00+08:00"},
            ],
        ]
        # Set up rates on sensor.retic_dryness so mm is computed.
        self.override_states({
            "entity_id": "sensor.retic_dryness",
            "state": today,
            "attributes": {
                "short": {},
                "setup": {
                    "valve.retic_back_grass_right": {"rate": 0.6, "trigger": 7.0},
                    "valve.retic_front_grass": {"rate": 0.7, "trigger": 7.0},
                },
            },
        })

        # Pass fixed now after 9:35 am Perth so all timestamps fall within the window.
        fixed_now = datetime.fromisoformat(f"{today}T12:00:00+08:00")
        result = self.module.retic_runs({"url": self.upstream_url, "token": "t" * 40}, now=fixed_now)
        self.assertEqual(result["configured"], True)
        self.assertEqual(result["runs"], [
            {
                "entityId": "valve.retic_back_grass_right",
                "startAt": f"{today}T06:00:03+08:00",
                "endAt": f"{today}T06:08:03+08:00",
                "minutes": 8.0,
                "mm": 4.8,
                "kind": "scheduled",
                "open": False,
            },
            {
                "entityId": "valve.retic_front_grass",
                "startAt": f"{today}T06:08:03+08:00",
                "endAt": f"{today}T06:13:04+08:00",
                "minutes": 5.0,
                "mm": 3.5,
                "kind": "scheduled",
                "open": False,
            },
            {
                "entityId": "valve.retic_front_grass",
                "startAt": f"{today}T09:30:00+08:00",
                "endAt": f"{today}T09:35:00+08:00",
                "minutes": 5.0,
                "mm": 3.5,
                "kind": "manual",
                "open": False,
            },
        ])
        # Second HTTP call serves from cache without hitting HA history again.
        self.module._RETIC_RUNS_CACHE.update(key=None, body=None, fetched_at=None, started_at=None, version=0, has_open=False)
        FakeUpstream.requests.clear()
        response, body = self.request("GET", "/api/retic/runs")
        self.assertEqual(response.status, 200)
        self.assertTrue(json.loads(body)["configured"])
        self.request("GET", "/api/retic/runs")
        self.assertEqual(len([path for path, _ in FakeUpstream.requests if path.startswith("/api/history/")]), 1)
        # Starting a manual run invalidates the cache.
        self.post_json("/api/retic/run", {"entityId": "valve.retic_front_grass", "minutes": 5})
        self.request("GET", "/api/retic/runs")
        self.assertEqual(len([path for path, _ in FakeUpstream.requests if path.startswith("/api/history/")]), 2)

    def test_retic_runs_manual_takeover_unavailable_gap_and_stale_cache_write(self) -> None:
        self.connect_home_assistant()
        today = datetime.now(self.module.SOLAR_ZONE).date().isoformat()
        fixed_now = datetime.fromisoformat(f"{today}T12:00:00+08:00")
        config = {"url": self.upstream_url, "token": "t" * 40}

        # Schedule stops at 06:05:00; manual takeover starts 2 s later at 06:05:02.
        # Back grass right has a 2-min unavailable blip mid-run (06:02-06:04), staying one 5-min run.
        # Back grass left goes unavailable at 07:02 and returns closed at 07:30, ending at 07:02.
        FakeUpstream.history_response = [
            [
                {"entity_id": "script.retic_run_schedule", "state": "off", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "on", "last_changed": f"{today}T06:00:00+08:00"},
                {"state": "off", "last_changed": f"{today}T06:05:00+08:00"},
            ],
            [
                {"entity_id": "valve.retic_back_grass_right", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:00:00+08:00"},
                {"state": "unavailable", "last_changed": f"{today}T06:02:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:04:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:05:00+08:00"},
            ],
            [
                {"entity_id": "valve.retic_front_grass", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:05:02+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:10:02+08:00"},
            ],
            [
                {"entity_id": "valve.retic_back_grass_left", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T07:00:00+08:00"},
                {"state": "unavailable", "last_changed": f"{today}T07:02:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T07:30:00+08:00"},
            ],
        ]
        result = self.module.retic_runs(config, now=fixed_now)
        self.assertEqual(
            [(r["entityId"], r["minutes"], r["kind"]) for r in result["runs"]],
            [
                ("valve.retic_back_grass_right", 5.0, "scheduled"),
                ("valve.retic_front_grass", 5.0, "manual"),
                ("valve.retic_back_grass_left", 2.0, "manual"),
            ],
        )

        # An in-flight GET that started before Stop must not overwrite a newer closed cache entry.
        self.module._RETIC_RUNS_CACHE.update(key=None, body=None, fetched_at=None, started_at=None, version=0, has_open=False)
        entered = threading.Event()
        release = threading.Event()
        original_history = self.module.entity_state_history
        call_count = 0

        def racing_history(*args, **kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                # First GET sees an open valve, then stalls while Stop + second GET finish.
                entered.set()
                release.wait(timeout=5)
                t0 = datetime.fromisoformat(f"{today}T10:00:00+08:00").timestamp()
                return {"valve.retic_front_grass": [(t0, "open")]}
            # Second GET after Stop sees the valve closed at 10:01.
            t0 = datetime.fromisoformat(f"{today}T10:00:00+08:00").timestamp()
            t1 = datetime.fromisoformat(f"{today}T10:01:00+08:00").timestamp()
            return {"valve.retic_front_grass": [(t0, "open"), (t1, "closed")]}

        self.module.entity_state_history = racing_history
        try:
            first_result: list[dict] = []
            t = threading.Thread(target=lambda: first_result.append(self.module.retic_runs(config, now=fixed_now)))
            t.start()
            self.assertTrue(entered.wait(timeout=5))
            # Stop invalidates the cache, and a fresh GET caches the closed state.
            self.module.invalidate_retic_runs_cache()
            second = self.module.retic_runs(config, now=fixed_now)
            self.assertEqual(second["runs"][0]["open"], False)
            # Let the stalled pre-Stop GET complete; cache must keep the closed state.
            release.set()
            t.join(timeout=5)
            after = self.module.retic_runs(config, now=fixed_now)
            self.assertEqual(after["runs"][0]["open"], False)
        finally:
            self.module.entity_state_history = original_history

    def test_retic_runs_splits_same_zone_takeover_long_outage_and_early_boot_invalidation(self) -> None:
        self.connect_home_assistant()
        today = datetime.now(self.module.SOLAR_ZONE).date().isoformat()
        fixed_now = datetime.fromisoformat(f"{today}T12:00:00+08:00")
        config = {"url": self.upstream_url, "token": "t" * 40}

        # Case 1 (#11): same-zone manual takeover at 06:04 keeps valve open until 06:14 -> 4m scheduled + 10m manual.
        # Case 2 (#10): 06:00 open -> 06:15 unavailable -> 06:26 open -> 06:30 closed must NOT bridge into 30m.
        # Case 3 (#10): 07:00 open -> 07:12 unavailable -> 07:15 open -> 07:28 closed exceeds 16m ceiling -> 12m + 13m.
        FakeUpstream.history_response = [
            [
                {"entity_id": "script.retic_run_schedule", "state": "off", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "on", "last_changed": f"{today}T06:00:00+08:00"},
                {"state": "off", "last_changed": f"{today}T06:04:00+08:00"},
            ],
            [
                {"entity_id": "valve.retic_front_grass", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:00:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:14:00+08:00"},
            ],
            [
                {"entity_id": "valve.retic_back_grass_right", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:00:00+08:00"},
                {"state": "unavailable", "last_changed": f"{today}T06:15:00+08:00"},
                {"state": "open", "last_changed": f"{today}T06:26:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T06:30:00+08:00"},
            ],
            [
                {"entity_id": "valve.retic_back_grass_left", "state": "closed", "last_changed": f"{today}T00:00:00+08:00"},
                {"state": "open", "last_changed": f"{today}T07:00:00+08:00"},
                {"state": "unavailable", "last_changed": f"{today}T07:12:00+08:00"},
                {"state": "open", "last_changed": f"{today}T07:15:00+08:00"},
                {"state": "closed", "last_changed": f"{today}T07:28:00+08:00"},
            ],
        ]
        result = self.module.retic_runs(config, now=fixed_now)
        self.assertEqual(
            [(r["entityId"], r["minutes"], r["kind"]) for r in result["runs"]],
            [
                ("valve.retic_back_grass_right", 4.0, "scheduled"),
                ("valve.retic_front_grass", 4.0, "scheduled"),
                ("valve.retic_back_grass_right", 11.0, "manual"),
                ("valve.retic_front_grass", 10.0, "manual"),
                ("valve.retic_back_grass_right", 4.0, "manual"),
                ("valve.retic_back_grass_left", 12.0, "manual"),
                ("valve.retic_back_grass_left", 13.0, "manual"),
            ],
        )

        # Case 4 (#16): invalidation during the first 60 s after boot must force a fresh fetch.
        original_monotonic = self.module.time.monotonic
        clock = [20.0]
        self.module.time.monotonic = lambda: clock[0]
        try:
            self.module._RETIC_RUNS_CACHE.update(key=None, body=None, fetched_at=None, started_at=None, version=0, has_open=False)
            FakeUpstream.requests.clear()
            self.module.retic_runs(config, now=fixed_now)
            self.assertEqual(len([p for p, _ in FakeUpstream.requests if p.startswith("/api/history/")]), 1)
            clock[0] = 30.0
            self.module.invalidate_retic_runs_cache()
            self.module.retic_runs(config, now=fixed_now)
            self.assertEqual(len([p for p, _ in FakeUpstream.requests if p.startswith("/api/history/")]), 2)
        finally:
            self.module.time.monotonic = original_monotonic

    def override_states(self, *states: dict[str, object]) -> None:
        FakeUpstream.state_overrides = {str(state["entity_id"]): state for state in states}

    def retic(self) -> dict:
        response, body = self.request("GET", "/api/retic")
        self.assertEqual(response.status, 200)
        return json.loads(body)

    # Real numbers from 21 Dec 2026: Home Assistant's weather, dryness and
    # history then, when sensor.retic_next_run said Wed 23 Dec 6 am.
    RETIC_DAYS = [f"2026-12-{day:02d}" for day in range(7, 25)]
    RETIC_ET = [7.89, 6.76, 6.74, 4.96, 4.58, 5.67, 5.79, 5.45, 6.39, 7.0, 7.61, 6.83, 6.6, 6.58, 6.41, 6.12, 7.48, 7.1]
    RETIC_RAIN = [0.0, 5.4, 1.2, 4.7, 0.4, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.0, 0.0, 0.0]
    RETIC_MAX = [33.2, 33.5, 32.2, 22.9, 22.4, 24.0, 22.7, 23.2, 26.5, 29.7, 32.8, 33.1, 31.0, 30.3, 23.9, 25.8, 29.8, 31.5]
    RETIC_SETUP = {
        "valve.retic_back_grass_right": {"crop": 0.805, "rate": 0.6, "trigger": 5.0},
        "valve.retic_back_grass_left": {"crop": 0.805, "rate": 0.8, "trigger": 5.0},
        "valve.retic_back_flower_beds": {"crop": 0.575, "rate": 0.6, "trigger": 5.0},
        "valve.retic_front_garden_beds": {"crop": 0.805, "rate": 0.6, "trigger": 5.0},
        "valve.retic_front_grass": {"crop": 0.805, "rate": 0.5, "trigger": 5.0},
    }
    RETIC_ZONE_MAX = [
        {"entity": "valve.retic_back_grass_right", "minutes": 15},
        {"entity": "valve.retic_back_grass_left", "minutes": 15},
        {"entity": "valve.retic_back_flower_beds", "minutes": 10},
        {"entity": "valve.retic_front_garden_beds", "minutes": 10},
        {"entity": "valve.retic_front_grass", "minutes": 15},
    ]

    def plan_states(self, *, short, ran, next_run, mode="smart", week=None, enabled="on", rain=None, credit=None, high=None, codes=False):
        daily = {
            "time": self.RETIC_DAYS,
            "precipitation_sum": rain or self.RETIC_RAIN,
            "et0_fao_evapotranspiration": self.RETIC_ET,
            "temperature_2m_max": high or self.RETIC_MAX,
        }
        if codes:
            daily["weather_code"] = [0] * (len(self.RETIC_DAYS) - 1) + [61]
        states = [
            {"entity_id": "input_boolean.retic_enabled", "state": enabled},
            {"entity_id": "sensor.retic_next_run", "state": next_run, "attributes": {"start": "06:00", "zones": self.RETIC_ZONE_MAX, "week": week, "mode": mode}},
            {"entity_id": "sensor.retic_dryness", "state": "2026-12-20", "attributes": {"setup": self.RETIC_SETUP, "short": short, "credit": credit or {}}},
            {"entity_id": "sensor.retic_history", "state": "x", "attributes": {"log": [{"at": f"{day}T06:00:00+08:00", "result": "watered"} for day in ran]}},
            {"entity_id": "sensor.retic_weather", "state": "2026-12-21T00:30:05+00:00", "attributes": {"daily": daily, "hourly": {"time": [], "precipitation": []}}},
        ]
        return {state["entity_id"]: state for state in states}

    def test_retic_plan_matches_the_next_run_and_carries_the_cap(self) -> None:
        by_id = self.plan_states(
            short={"valve.retic_back_grass_right": 5.0, "valve.retic_back_grass_left": 0.0, "valve.retic_back_flower_beds": 0.0, "valve.retic_front_garden_beds": 0.0, "valve.retic_front_grass": 0.0},
            credit={"valve.retic_back_flower_beds": 0.2, "valve.retic_front_garden_beds": 0.3, "valve.retic_front_grass": 0.3},
            ran=["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-21"],
            next_run="2026-12-22T22:00:00+00:00",
        )
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        # Today's 6 am has gone, so the plan starts tomorrow.
        self.assertEqual([day["date"] for day in plan], ["2026-12-22", "2026-12-23", "2026-12-24"])
        self.assertEqual(plan[0]["zones"], [])
        self.assertEqual(plan[0]["reason"], "Auto waters Sunday, Wednesday and Friday")
        # The first planned morning is Home Assistant's next run.
        self.assertEqual(plan[1]["at"], "2026-12-23T06:00:00+08:00")
        self.assertEqual(plan[1]["zones"], [
            {"entityId": "valve.retic_back_grass_right", "minutes": 25},
            {"entityId": "valve.retic_back_grass_left", "minutes": 13},
            {"entityId": "valve.retic_back_flower_beds", "minutes": 12},
            {"entityId": "valve.retic_front_garden_beds", "minutes": 17},
            {"entityId": "valve.retic_front_grass", "minutes": 20},
        ])
        self.assertEqual(plan[1]["totalMinutes"], 87)
        self.assertIsNone(plan[1]["reason"])
        self.assertEqual(plan[2]["reason"], "Auto waters Sunday, Wednesday and Friday")

    def test_retic_plan_evening_start_counts_the_day(self) -> None:
        by_id = self.plan_states(short={"valve.retic_back_grass_left": 10.0}, ran=[], next_run="2026-12-23T12:00:00+00:00")
        now = datetime.fromisoformat("2026-12-23T05:00:00+08:00")
        morning = self.module.retic_plan(by_id, now)[0]["zones"]
        by_id["sensor.retic_next_run"]["attributes"]["start"] = "20:00"
        evening = self.module.retic_plan(by_id, now)[0]["zones"]
        # 10 mm short, then 10 plus the day's 7.48 x 0.805.
        self.assertEqual([zone["minutes"] for zone in morning + evening], [13, 21])
        # Rain already fallen pays for the day's loss before anything's short.
        wet = by_id["sensor.retic_weather"]["attributes"]
        wet["hourly"] = {"time": ["2026-12-23T03:00"], "precipitation": [14.0]}
        wet["daily"]["precipitation_sum"] = [14.0 if day == "2026-12-23" else 0.0 for day in self.RETIC_DAYS]
        self.assertEqual(self.module.retic_plan(by_id, now)[0]["zones"], [])
        # Tomorrow's rain counts against tonight's run.
        wet["hourly"] = {"time": [], "precipitation": []}
        wet["daily"]["precipitation_sum"] = [20.0 if day == "2026-12-24" else 0.0 for day in self.RETIC_DAYS]
        self.assertEqual(self.module.retic_plan(by_id, now)[0]["reason"], "rain due")

    def test_retic_plan_weighs_the_hours_around_an_evening_start(self) -> None:
        now = datetime.fromisoformat("2026-12-23T13:00:00+08:00")
        start = datetime.fromisoformat("2026-12-23T00:00:00+08:00")
        times = [(start + timedelta(hours=hour)).strftime("%Y-%m-%dT%H:00") for hour in range(49)]
        def around(rain):
            state = {"attributes": {"hourly": {"time": times, "precipitation": [rain.get(time, (0, 0))[0] for time in times],
                                               "precipitation_probability": [rain.get(time, (0, 0))[1] for time in times]}}}
            return self.module.retic_rain_around(state, now, start.replace(hour=20))
        # Before the start, later that night at a 25% chance, and past the 24 hours.
        self.assertEqual(around({"2026-12-23T10:00": (9, 100), "2026-12-23T18:00": (2, 50), "2026-12-23T22:00": (4, 25), "2026-12-24T23:00": (10, 100)}), (1.0, 1.0))
        # Tomorrow evening: today's rain is already counted, and its 24 hours aren't forecast yet.
        state = {"attributes": {"hourly": {"time": times, "precipitation": [1 if time == "2026-12-23T18:00" else 0 for time in times]}}}
        self.assertEqual(self.module.retic_rain_around(state, now, start.replace(day=24, hour=20)), (0.0, None))
        self.assertEqual(self.module.retic_rain_around({}, now, start), (None, None))

    def test_retic_plan_waters_a_watering_day_whatever_ran_before(self) -> None:
        # Three runs since Monday used to block Friday and Sunday.
        by_id = self.plan_states(
            short={"valve.retic_back_grass_right": 9.0, "valve.retic_back_grass_left": 9.0},
            ran=["2026-12-14", "2026-12-16", "2026-12-17"],
            next_run="2026-12-17T22:00:00+00:00",
        )
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-18T05:00:00+08:00"))
        self.assertEqual([day["date"] for day in plan if day["zones"]], ["2026-12-18", "2026-12-20"])
        self.assertEqual({day["reason"] for day in plan if not day["zones"]}, {"Auto waters Sunday, Wednesday and Friday"})

    def test_retic_plan_follows_home_assistants_days(self) -> None:
        by_id = self.plan_states(short={"valve.retic_back_grass_right": 9.0}, ran=[], next_run="2026-12-21T22:00:00+00:00")
        by_id["sensor.retic_next_run"]["attributes"]["auto_weekdays"] = [1]
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual([bool(day["zones"]) for day in plan], [True, False, False])
        self.assertEqual(plan[1]["reason"], "Auto waters Tuesday")
        for unreadable in (None, [], "2, 4", [7], [True]):
            self.assertEqual(self.module.get_retic_auto_weekdays({"auto_weekdays": unreadable}), [2, 4, 6])

    def test_retic_plan_leaves_a_wet_morning_to_the_rain(self) -> None:
        rain = list(self.RETIC_RAIN)
        rain[self.RETIC_DAYS.index("2026-12-23")] = 20.0
        by_id = self.plan_states(
            short={"valve.retic_back_grass_right": 5.0, "valve.retic_back_grass_left": 0.0, "valve.retic_back_flower_beds": 0.0, "valve.retic_front_garden_beds": 0.0, "valve.retic_front_grass": 0.0},
            ran=["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-21"],
            next_run="2026-12-22T22:00:00+00:00",
            rain=rain,
        )
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual(plan[1]["zones"], [])
        self.assertEqual(plan[1]["reason"], "rain due")
        self.assertEqual(plan[2]["reason"], "Auto waters Sunday, Wednesday and Friday")

    def test_retic_plan_runs_a_hot_morning_early(self) -> None:
        high = list(self.RETIC_MAX)
        high[self.RETIC_DAYS.index("2026-12-23")] = 38.0
        by_id = self.plan_states(
            short={"valve.retic_back_grass_right": 0.0, "valve.retic_back_grass_left": 0.0, "valve.retic_back_flower_beds": 0.0, "valve.retic_front_garden_beds": 0.0, "valve.retic_front_grass": 0.0},
            ran=["2026-12-12"],
            next_run="2026-12-22T22:00:00+00:00",
            high=high,
        )
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual(plan[1]["date"], "2026-12-23")
        self.assertTrue(plan[1]["zones"])

    def test_retic_plan_is_empty_while_switched_off(self) -> None:
        by_id = self.plan_states(short={"valve.retic_back_grass_right": 30.0}, ran=[], next_run="2026-12-21T22:00:00+00:00", enabled="off")
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual({day["reason"] for day in plan}, {"the retic is switched off"})
        self.assertEqual(sum(day["totalMinutes"] for day in plan), 0)

    @staticmethod
    def set_week(**days):
        """Seven days for Set days, off unless given as day=(start, front grass minutes)."""
        names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
        return [{"start": days.get(name, ("06:00", 0))[0], "on": name in days, "zones": [
            {"entity": "valve.retic_back_grass_right", "minutes": 0},
            {"entity": "valve.retic_front_grass", "minutes": days.get(name, ("06:00", 10))[1]},
        ]} for name in names]

    def test_retic_plan_for_set_days_follows_the_week(self) -> None:
        week = self.set_week(mon=("20:00", 30), wed=("05:30", 45), thu=("19:00", 0))
        by_id = self.plan_states(short={}, ran=["2026-12-21"], next_run="2026-12-22T21:30:00+00:00", mode="days", week=week)
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual([(day["at"], day["totalMinutes"], day["reason"]) for day in plan], [
            # Each day at its own start. Monday's has already run once.
            ("2026-12-21T20:00:00+08:00", 0, "already watered"),
            ("2026-12-22T06:00:00+08:00", 0, "Tuesday is switched off"),
            ("2026-12-23T05:30:00+08:00", 45, None),
            ("2026-12-24T19:00:00+08:00", 0, "Thursday is switched off"),
        ])
        self.assertEqual(plan[2]["zones"], [{"entityId": "valve.retic_front_grass", "minutes": 45}])
        by_id["sensor.retic_overrides"] = {"entity_id": "sensor.retic_overrides", "state": "1", "attributes": {"days": {"2026-12-22": [{"entity": "valve.retic_front_grass", "minutes": 5}], "2026-12-23": "skip"}}}
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual([day["totalMinutes"] for day in plan], [0, 5, 0, 0])
        self.assertEqual(plan[2]["reason"], "skipped on Cannvas")
        # A day that has run doesn't again, even with a one-off change still saved.
        by_id["sensor.retic_overrides"]["attributes"]["days"] = {"2026-12-21": [{"entity": "valve.retic_front_grass", "minutes": 5}]}
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual((plan[0]["totalMinutes"], plan[0]["override"]), (0, None))
        by_id["sensor.retic_next_run"]["attributes"]["week"] = week[:6]
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertIn("hasn't sent the week", plan[-1]["reason"])

    def test_retic_plan_waits_for_the_history(self) -> None:
        by_id = self.plan_states(short={"valve.retic_back_grass_right": 9.0}, ran=[], next_run="2026-12-21T22:00:00+00:00")
        by_id["sensor.retic_history"]["state"] = "unavailable"
        plan = self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"))
        self.assertEqual({day["reason"] for day in plan}, {"waiting for the watering history"})

    RETIC_21_DEC_SHORT = {"valve.retic_back_grass_right": 5.0, "valve.retic_back_grass_left": 0.0, "valve.retic_back_flower_beds": 0.0, "valve.retic_front_garden_beds": 0.0, "valve.retic_front_grass": 0.0}

    def plan_21_dec(self, overrides=None, pending=None, **kwargs):
        by_id = self.plan_states(short=self.RETIC_21_DEC_SHORT, ran=["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-21"],
                                 next_run="2026-12-22T22:00:00+00:00", **kwargs)
        if overrides is not None:
            by_id["sensor.retic_overrides"] = {"entity_id": "sensor.retic_overrides", "state": str(len(overrides)), "attributes": {"days": overrides}}
        return self.module.retic_plan(by_id, datetime.fromisoformat("2026-12-21T10:00:00+08:00"), pending)

    def test_retic_plan_skips_a_morning_skipped_on_the_wall(self) -> None:
        plan = self.plan_21_dec({"2026-12-23": "skip", "2026-12-01": "skip", "bad": "skip"})
        self.assertEqual(plan[1]["override"], "skip")
        self.assertEqual(plan[1]["zones"], [])
        self.assertEqual(plan[1]["totalMinutes"], 0)
        self.assertEqual(plan[1]["reason"], "skipped on Cannvas")
        # Auto's own plan for that morning stays visible.
        self.assertEqual(plan[1]["autoZones"][0], {"entityId": "valve.retic_back_grass_right", "minutes": 25})
        # A skipped morning doesn't move to the next day.
        self.assertIsNone(plan[2]["override"])
        self.assertEqual(plan[2]["zones"], [])
        self.assertEqual(plan[0]["autoZones"], [])

    def test_retic_plan_waters_a_changed_morning_and_counts_it(self) -> None:
        plan = self.plan_21_dec({"2026-12-22": [{"entity": "valve.retic_front_grass", "minutes": 50}, {"entity": "light.kitchen", "minutes": 5}, {"entity": "valve.retic_back_grass_right", "minutes": 0}]})
        # Tuesday isn't one of Auto's days, but the wall's choice wins.
        self.assertEqual(plan[0]["override"], "custom")
        self.assertEqual(plan[0]["autoZones"], [])
        self.assertEqual(plan[0]["zones"], [{"entityId": "valve.retic_front_grass", "minutes": 45}])
        self.assertEqual(plan[0]["totalMinutes"], 45)
        self.assertIsNone(plan[0]["reason"])
        # Wednesday still waters, with less for the zone Tuesday did.
        usual = {zone["entityId"]: zone["minutes"] for zone in self.plan_21_dec()[1]["zones"]}
        after = {zone["entityId"]: zone["minutes"] for zone in plan[1]["zones"]}
        self.assertLess(after.get("valve.retic_front_grass", 0), usual["valve.retic_front_grass"])
        self.assertEqual(after["valve.retic_back_grass_left"], usual["valve.retic_back_grass_left"])

    def test_retic_plan_takes_in_a_change_home_assistant_has_not_yet(self) -> None:
        skipped = self.plan_21_dec({}, pending=("2026-12-23", "skip"))
        self.assertEqual(skipped[1]["override"], "skip")
        cleared = self.plan_21_dec({"2026-12-23": "skip"}, pending=("2026-12-23", None))
        self.assertIsNone(cleared[1]["override"])
        self.assertTrue(cleared[1]["zones"])
        zones = [{"entityId": "valve.retic_back_grass_left", "minutes": 4}]
        changed = self.plan_21_dec({}, pending=("2026-12-24", zones))
        self.assertEqual(changed[2]["zones"], zones)

    def test_retic_plan_ignores_changes_while_switched_off(self) -> None:
        plan = self.plan_21_dec({"2026-12-22": [{"entity": "valve.retic_front_grass", "minutes": 5}]}, enabled="off")
        self.assertEqual({day["reason"] for day in plan}, {"the retic is switched off"})
        self.assertEqual({day["override"] for day in plan}, {None})

    def test_retic_plan_change_checks_dates_zones_and_minutes(self) -> None:
        plan = [{"date": "2026-12-22"}, {"date": "2026-12-23"}]
        change = self.module.retic_plan_change
        self.assertEqual(change({"date": "2026-12-23", "clear": True}, plan), ("2026-12-23", {"date": "2026-12-23", "action": "clear"}, None))
        self.assertEqual(change({"date": "2026-12-22", "skip": True}, plan)[2], "skip")
        date, event, value = change({"date": "2026-12-22", "zones": [
            {"entityId": "valve.retic_front_grass", "minutes": 7}, {"entityId": "valve.retic_back_grass_left", "minutes": 0}]}, plan)
        self.assertEqual(event, {"date": "2026-12-22", "action": "set", "zones": [{"entity": "valve.retic_front_grass", "minutes": 7}]})
        self.assertEqual(value, [{"entityId": "valve.retic_front_grass", "minutes": 7}])
        # Every zone at 0 is a skip.
        self.assertEqual(change({"date": "2026-12-22", "zones": [{"entityId": "valve.retic_front_grass", "minutes": 0}]}, plan)[1]["action"], "skip")
        for body in (
            {"date": "2026-12-21", "skip": True},
            {"date": "2026-12-25", "skip": True},
            {"date": "2026-12-22"},
            {"date": "2026-12-22", "zones": [{"entityId": "valve.retic_front_grass", "minutes": 46}]},
            {"date": "2026-12-22", "zones": [{"entityId": "valve.retic_front_grass", "minutes": 2.5}]},
            {"date": "2026-12-22", "zones": [{"entityId": "valve.retic_front_grass", "minutes": True}]},
            {"date": "2026-12-22", "zones": [{"entityId": "light.kitchen", "minutes": 5}]},
            {"date": "2026-12-22", "zones": [{"entityId": "valve.retic_front_grass", "minutes": 5}, {"entityId": "valve.retic_front_grass", "minutes": 5}]},
            [],
        ):
            with self.assertRaises(ValueError, msg=str(body)):
                change(body, plan)

    def test_retic_plan_route_sends_the_change_and_answers_with_it(self) -> None:
        self.connect_home_assistant()
        coming = self.retic()["plan"]
        date = coming[-1]["date"]
        FakeUpstream.posts.clear()
        response, body = self.post_json("/api/retic/plan", {"date": date, "zones": [{"entityId": "valve.retic_front_grass", "minutes": 6}]})
        self.assertEqual(response.status, 200, body)
        self.assertEqual(FakeUpstream.posts, [("/api/events/retic_override", {"date": date, "action": "set", "zones": [{"entity": "valve.retic_front_grass", "minutes": 6}]})])
        day = next(day for day in json.loads(body)["plan"] if day["date"] == date)
        self.assertEqual(day["override"], "custom")
        self.assertEqual(day["zones"], [{"entityId": "valve.retic_front_grass", "minutes": 6}])
        response, body = self.post_json("/api/retic/plan", {"date": "2020-01-01", "skip": True})
        self.assertEqual(response.status, 400)
        self.assertIn("coming days", json.loads(body)["error"])
        self.assertEqual(len(FakeUpstream.posts), 1)

    def test_retic_weather_days_cover_the_chart(self) -> None:
        by_id = self.plan_states(short={}, ran=[], next_run="unknown", codes=True)
        days = self.module.retic_weather_days(by_id["sensor.retic_weather"], datetime.fromisoformat("2026-12-21T10:00:00+08:00").date())
        self.assertEqual([day["date"] for day in days], [f"2026-12-{day}" for day in range(15, 25)])
        self.assertEqual(days[-1], {"date": "2026-12-24", "maxC": 31.5, "rainMm": 0.0, "et0Mm": 7.1, "code": 61})
        self.assertEqual(days[0]["code"], 0)

    def test_retic_status_includes_the_plan_and_weather(self) -> None:
        self.connect_home_assistant()
        value = self.retic()
        self.assertIsInstance(value["plan"], list)
        self.assertEqual(value["weather"], [])

    def test_retic_runs_pages_back_through_the_archive(self) -> None:
        self.connect_home_assistant()
        archive = {"days": {
            "2026-11-30": [{"entityId": "valve.retic_front_grass", "startAt": "2026-11-30T06:00:00+08:00", "endAt": "2026-11-30T06:10:00+08:00", "minutes": 10.0, "mm": 7.0, "kind": "scheduled", "open": False}],
            "2026-12-06": [],
            "2026-12-07": [{"entityId": "valve.retic_back_grass_right", "startAt": "2026-12-07T06:00:00+08:00", "endAt": "2026-12-07T06:15:00+08:00", "minutes": 15.0, "mm": 9.0, "kind": "scheduled", "open": False}],
        }}
        (self.temp / "retic-runs-archive.json").write_text(json.dumps(archive))
        config = {"url": self.upstream_url, "token": "t" * 40}
        now = datetime.fromisoformat("2026-12-21T12:00:00+08:00")
        week = self.module.retic_runs(config, now=now, week_end=datetime.fromisoformat("2026-12-06T00:00:00").date())
        self.assertEqual(week["weekEnd"], "2026-12-06")
        self.assertEqual(week["earliest"], "2026-11-30")
        self.assertEqual([run["startAt"][:10] for run in week["runs"]], ["2026-11-30"])
        # A fetch of the live week saves its days without losing the older ones.
        saved = json.loads((self.temp / "retic-runs-archive.json").read_text())["days"]
        self.assertIn("2026-11-30", saved)
        self.assertEqual(saved["2026-12-21"], [])
        self.assertEqual(self.module.retic_runs(config, now=now)["earliest"], "2026-11-30")
        response, body = self.request("GET", "/api/retic/runs?weekEnd=6-12-2026")
        self.assertEqual(response.status, 400)
        response, body = self.request("GET", "/api/retic/runs?weekEnd=2026-12-06")
        self.assertEqual(response.status, 200)

    def test_retic_runs_archive_keeps_a_bounded_history(self) -> None:
        days = {f"{(datetime(2025, 1, 1) + timedelta(days=offset)).date().isoformat()}": [] for offset in range(450)}
        (self.temp / "retic-runs-archive.json").write_text(json.dumps({"days": days}))
        self.module.archive_retic_runs([], datetime(2026, 12, 20).date(), datetime(2026, 12, 21).date())
        saved = json.loads((self.temp / "retic-runs-archive.json").read_text())["days"]
        self.assertEqual(len(saved), self.module.RETIC_RUNS_ARCHIVE_DAYS)
        self.assertEqual(max(saved), "2026-12-21")

    def test_retic_has_no_countdown_when_the_script_is_not_timing(self) -> None:
        self.connect_home_assistant()
        # Opened on the controller or in Smart Life: the WX8's own timer applies.
        self.override_states({"entity_id": "script.retic_run_zone", "state": "off"})
        value = self.retic()
        self.assertIsNone(value["run"])
        self.assertEqual(value["controllerMinutesLeft"], 14)

    def test_retic_has_no_countdown_without_exactly_one_open_zone(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "valve.retic_back_grass_left", "state": "open"})
        self.assertIsNone(self.retic()["run"])
        self.override_states({"entity_id": "valve.retic_front_grass", "state": "closed"})
        value = self.retic()
        self.assertIsNone(value["run"])
        self.assertIsNone(value["controllerMinutesLeft"])

    def test_retic_has_no_countdown_without_an_end_time(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "input_datetime.retic_run_ends", "state": "unknown", "attributes": {}})
        self.assertIsNone(self.retic()["run"])

    def test_retic_reports_an_unreachable_controller_as_unknown(self) -> None:
        self.connect_home_assistant()
        self.override_states(
            *({"entity_id": entity, "state": "unavailable"} for _, entity, _ in self.module.RETIC_ZONES),
            *({"entity_id": entity, "state": "unavailable"} for entity in self.module.RETIC_SENSORS.values()),
        )
        value = self.retic()
        self.assertFalse(value["available"])
        self.assertIsNone(value["run"])
        for key in ("dial", "rainDetected", "batteryLow", "batteryVolts", "mainsProblem", "controllerMinutesLeft"):
            self.assertIsNone(value[key], key)

    def test_retic_reports_rain_and_a_low_battery(self) -> None:
        self.connect_home_assistant()
        self.override_states(
            {"entity_id": "binary_sensor.retic_rain_sensor", "state": "on"},
            {"entity_id": "binary_sensor.retic_battery_voltage", "state": "on"},
            {"entity_id": "binary_sensor.retic_power_supply", "state": "on"},
        )
        value = self.retic()
        self.assertIs(value["rainDetected"], True)
        self.assertIs(value["batteryLow"], True)
        self.assertIs(value["mainsProblem"], True)

    def test_retic_run_queues_the_zone(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/retic/run", {"entityId": "valve.retic_back_grass_left", "minutes": 10})
        self.assertEqual(response.status, 202)
        # Home Assistant's queue script starts it straight away when nothing else is queued.
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/script/retic_queue", {"action": "add", "zone": "valve.retic_back_grass_left", "minutes": 10}),
        ])

    def test_retic_queue_removes_a_zone_or_clears(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/retic/queue", {"action": "remove", "entityId": "valve.retic_front_grass"})
        self.assertEqual(response.status, 200)
        response, _ = self.post_json("/api/retic/queue", {"action": "clear", "entityId": "ignored"})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/script/retic_queue", {"action": "remove", "zone": "valve.retic_front_grass"}),
            ("/api/services/script/retic_queue", {"action": "clear"}),
        ])
        for body in ({"action": "stop"}, {"action": "add", "entityId": "valve.retic_front_grass"}, {"action": "remove", "entityId": "valve.somewhere_else"}, {}):
            response, _ = self.post_json("/api/retic/queue", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(len(FakeUpstream.posts), 2)

    SENT_WEEK = [{"start": "20:00", "on": day in (2, 6), "zones": [
        {"entityId": "valve.retic_front_grass", "minutes": 25}, {"entityId": "valve.retic_back_grass_right", "minutes": 45}]} for day in range(7)]
    SAVED_WEEK = ";".join(f"{'' if day in (2, 6) else '-'}20:00/45,0,0,0,25" for day in range(7))
    SENT_SCHEDULE = {"start": "05:30", "mode": "days", "level": "normal", "zones": [{"entityId": "valve.retic_front_grass", "minutes": 15}], "week": SENT_WEEK}

    def test_retic_schedule_saves_the_week_then_the_mode(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/retic/schedule", self.SENT_SCHEDULE)
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_text/set_value", {"entity_id": "input_text.retic_week", "value": self.SAVED_WEEK}),
            ("/api/services/input_text/set_value", {"entity_id": "input_text.retic_schedule", "value": "05:30;valve.retic_front_grass:15;2;days;normal"}),
        ])
        self.assertEqual(self.retic()["startTimes"][0], "04:00")
        self.assertEqual(self.retic()["startTimes"][-1], "21:00")

    def test_retic_schedule_can_start_in_the_evening(self) -> None:
        self.connect_home_assistant()
        for start in ("18:00", "20:00", "21:00"):
            response, _ = self.post_json("/api/retic/schedule", {**self.SENT_SCHEDULE, "start": start})
            self.assertEqual(response.status, 200, start)
            self.assertEqual(FakeUpstream.posts[-1][1]["value"], f"{start};valve.retic_front_grass:15;2;days;normal")
        # Too warm, or too late to finish at a sensible hour.
        for start in ("08:15", "17:45", "21:15"):
            response, _ = self.post_json("/api/retic/schedule", {**self.SENT_SCHEDULE, "start": start})
            self.assertEqual(response.status, 400, start)

    def test_retic_schedule_rejects_anything_unexpected(self) -> None:
        self.connect_home_assistant()
        zone = {"entityId": "valve.retic_front_grass", "minutes": 10}
        day = self.SENT_WEEK[0]
        for change in (
            {"mode": "fixed"}, {"mode": "auto"}, {"level": "lush"}, {"level": None}, {"zones": []}, {"start": "12:00"}, {"start": "05:31"}, {"start": None},
            {"zones": [zone, {**zone, "minutes": 5}]},
            {"zones": [{"entityId": "valve.retic_zone_6", "minutes": 5}]},
            {"zones": [{**zone, "minutes": 20}]},
            {"zones": [{**zone, "minutes": True}]},
            {"zones": ["valve.retic_front_grass:5"]},
            {"week": None},
            {"week": self.SENT_WEEK[:6]},
            {"week": [*self.SENT_WEEK[:6], "20:00"]},
            *({"week": [*self.SENT_WEEK[:6], {**day, **bad}]} for bad in (
                {"start": "12:00"}, {"start": "20:00;"}, {"on": 1}, {"on": None}, {"zones": None}, {"zones": [zone, zone]}, {"zones": ["x"]},
                {"zones": [{**zone, "minutes": 46}]}, {"zones": [{**zone, "minutes": -1}]}, {"zones": [{**zone, "minutes": True}]}, {"zones": [{**zone, "minutes": "5"}]},
                {"zones": [{"entityId": "light.kitchen", "minutes": 5}]})),
        ):
            response, _ = self.post_json("/api/retic/schedule", {**self.SENT_SCHEDULE, **change})
            self.assertEqual(response.status, 400, change)
        self.assertEqual(FakeUpstream.posts, [])

    def test_retic_progress_and_skipping_a_part(self) -> None:
        self.connect_home_assistant()
        right, front = "valve.retic_back_grass_right", "valve.retic_front_grass"
        steps = {"entity_id": "sensor.retic_run", "state": "2", "attributes": {"run": "a", "index": 1, "skipped": [right, "light.kitchen"],
                 "steps": [{"entity": right, "minutes": 15}, {"entity": front, "minutes": 13}]}}
        # Left over from the last run, so it isn't shown.
        self.override_states(steps)
        self.assertIsNone(self.retic()["schedule"]["progress"])
        response, _ = self.post_json("/api/retic/skip", {"run": "a", "index": 1, "entityId": front})
        self.assertEqual(response.status, 409)
        self.override_states(steps, {"entity_id": "script.retic_run_schedule", "state": "on"})
        self.assertEqual(self.retic()["schedule"]["progress"], {"run": "a", "index": 1, "skipped": [right],
                         "steps": [{"entityId": right, "minutes": 15}, {"entityId": front, "minutes": 13}]})
        for body, status in (({"run": "a", "index": 0, "entityId": right}, 409), ({"run": "a", "index": 2, "entityId": front}, 409), ({"run": "a", "index": 0, "entityId": front}, 409),
                             ({"run": "b", "index": 1, "entityId": front}, 409), ({"run": "a", "entityId": front}, 400), ({"run": "a", "index": 1, "entityId": "light.kitchen"}, 400), ({}, 400)):
            response, _ = self.post_json("/api/retic/skip", body)
            self.assertEqual(response.status, status, body)
        self.assertEqual(FakeUpstream.posts, [])
        response, _ = self.post_json("/api/retic/skip", {"run": "a", "index": 1, "entityId": front})
        self.assertEqual(response.status, 202)
        skipped = ("/api/events/retic_skip_part", {"run": "a", "zone": front, "index": 1})
        self.assertEqual(FakeUpstream.posts, [skipped])
        # A zone's second go following straight on is the same part. Its turn after another zone isn't.
        for between, status in ((front, 202), (right, 409)):
            turns = {**steps, "attributes": {**steps["attributes"], "index": 2, "steps": [{"entity": zone, "minutes": 10} for zone in (front, between, front)]}}
            self.override_states(turns, {"entity_id": "script.retic_run_schedule", "state": "on"})
            response, _ = self.post_json("/api/retic/skip", {"run": "a", "index": 0, "entityId": front})
            self.assertEqual(response.status, status)
        self.assertEqual(len(FakeUpstream.posts), 2)

    def test_retic_run_is_refused_while_switched_off(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "input_boolean.retic_enabled", "state": "off"})
        response, body = self.post_json("/api/retic/run", {"entityId": "valve.retic_front_grass", "minutes": 5})
        self.assertEqual(response.status, 409)
        self.assertEqual(json.loads(body), {"error": "The retic is switched off"})
        self.override_states({"entity_id": "input_boolean.retic_enabled", "state": "unavailable"})
        response, _ = self.post_json("/api/retic/run", {"entityId": "valve.retic_front_grass", "minutes": 5})
        self.assertEqual(response.status, 409)
        self.assertEqual(FakeUpstream.posts, [])

    def test_retic_master_switch(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/retic/enabled", {"enabled": False})
        self.assertEqual(response.status, 200)
        response, _ = self.post_json("/api/retic/enabled", {"enabled": True})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_boolean/turn_off", {"entity_id": "input_boolean.retic_enabled"}),
            ("/api/services/input_boolean/turn_on", {"entity_id": "input_boolean.retic_enabled"}),
        ])
        for body in ({"enabled": "false"}, {"enabled": 0}, {"enabled": None}, {}):
            response, _ = self.post_json("/api/retic/enabled", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(len(FakeUpstream.posts), 2)

    def test_retic_reports_the_schedule(self) -> None:
        self.connect_home_assistant()
        value = self.retic()
        self.assertIs(value["enabled"], True)
        self.assertEqual(value["schedule"], {
            "nextRun": "2026-10-01T22:00:00+00:00",
            "mode": "smart",
            "level": "greener",
            "week": None,
            "start": "06:00",
            "skipPastMm": 3,
            "skipForecastMm": 5,
            # Only real retic zones, in order.
            "zones": [
                {"entityId": "valve.retic_back_grass_right", "minutes": 15},
                {"entityId": "valve.retic_front_grass", "minutes": 10},
            ],
            "running": False,
            "progress": None,
            "lastResult": "Skipped Tue 29 Sep, 6:00 AM: 4.1 mm of rain in the last 24 hours",
            "rainLast24h": 0.2,
            "rainNext12h": 1.5,
        })

    def test_retic_reports_a_scheduled_run_in_progress(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "script.retic_run_schedule", "state": "on"})
        self.assertIs(self.retic()["schedule"]["running"], True)

    def test_retic_schedule_without_the_package(self) -> None:
        self.connect_home_assistant()
        self.override_states(
            {"entity_id": "sensor.retic_next_run", "state": "unknown"},
            {"entity_id": "input_boolean.retic_enabled", "state": "unavailable"},
        )
        value = self.retic()
        self.assertIsNone(value["enabled"])
        self.assertIsNone(value["schedule"]["nextRun"])
        self.assertIsNone(value["schedule"]["mode"])

    def test_retic_reports_how_dry_each_zone_is(self) -> None:
        self.connect_home_assistant()
        # Only real zones with readable numbers. 6.1 mm at 0.6 mm a minute is 10.2, so 11 minutes.
        self.assertEqual(self.retic()["dryness"], [
            {"entityId": "valve.retic_back_grass_right", "shortMm": 6.1, "minutes": 11, "triggerMm": 7},
            {"entityId": "valve.retic_front_grass", "shortMm": 0.0, "minutes": 0, "triggerMm": 7},
        ])

    def test_retic_run_rejects_other_entities_and_durations(self) -> None:
        self.connect_home_assistant()
        for body in (
            {"entityId": "valve.main_water", "minutes": 5},
            {"entityId": "valve.retic_zone_6", "minutes": 5},
            {"entityId": "light.kitchen", "minutes": 5},
            {"entityId": ["valve.retic_front_grass"], "minutes": 5},
            {"entityId": "valve.retic_front_grass", "minutes": 7},
            {"entityId": "valve.retic_front_grass", "minutes": 600},
            {"entityId": "valve.retic_front_grass", "minutes": "5"},
            {"entityId": "valve.retic_front_grass", "minutes": 5.0},
            {"entityId": "valve.retic_front_grass", "minutes": True},
            {"entityId": "valve.retic_front_grass"},
        ):
            response, _ = self.post_json("/api/retic/run", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(FakeUpstream.posts, [])

    def test_retic_stop_empties_the_queue_cancels_the_timers_then_closes_with_retries(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/retic/stop", {})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/script/retic_queue", {"action": "stop"}),
            ("/api/services/script/turn_off", {"entity_id": ["script.retic_run_queue", "script.retic_run_schedule", "script.retic_run_zone"]}),
            ("/api/services/script/turn_on", {"entity_id": "script.retic_close_all", "variables": {"watch": True}}),
        ])

    def car(self) -> dict:
        response, body = self.request("GET", "/api/car")
        self.assertEqual(response.status, 200)
        return json.loads(body)

    def fake_wled(self, boards: dict[str, dict]) -> list[tuple[str, str, object]]:
        """Swaps the server's WLED calls for these boards, keyed by IP. Others time out."""
        calls: list[tuple[str, str, object]] = []
        original = self.module.wled_request

        def fake(ip: str, path: str, payload=None, timeout: float = 2.0):
            calls.append((ip, path, payload))
            if ip not in boards:
                raise TimeoutError("no answer")
            return boards[ip]

        self.module.wled_request = fake
        self.addCleanup(setattr, self.module, "wled_request", original)
        return calls

    def test_aircon_reports_the_daikin(self) -> None:
        self.connect_home_assistant()
        response, body = self.request("GET", "/api/aircon")
        self.assertEqual(response.status, 200)
        aircon = json.loads(body)
        self.assertEqual({key: value for key, value in aircon.items() if key not in {"offAt", "timerEndedAt"}}, {
            "configured": True, "available": True, "mode": "cool", "setpoint": 22.0, "fan": "high",
            "inside": 26.89063, "outside": 31.5, "compressor": True,
        })

    def test_aircon_timer_shows_while_on_and_in_the_future(self) -> None:
        self.connect_home_assistant()
        config = self.module.load_config()
        before = datetime(2026, 12, 20, 6, 0, tzinfo=timezone.utc)
        status = self.module.aircon_status(config, now=before)
        self.assertEqual(status["offAt"], "2026-12-20T07:40:00+00:00")
        self.assertIsNone(status["timerEndedAt"])
        # Once the time has passed it isn't a timer any more.
        self.assertIsNone(self.module.aircon_status(config, now=before + timedelta(hours=2))["offAt"])

    def test_aircon_says_the_timer_turned_it_off(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "climate.aircon", "state": "off", "attributes": {"temperature": 22}})
        config = self.module.load_config()
        status = self.module.aircon_status(config, now=datetime(2026, 12, 19, 7, 0, tzinfo=timezone.utc))
        self.assertEqual((status["offAt"], status["timerEndedAt"]), (None, "2026-12-19T05:00:00+00:00"))
        # Hours later it's old news.
        self.assertIsNone(self.module.aircon_status(config, now=datetime(2026, 12, 19, 12, 0, tzinfo=timezone.utc))["timerEndedAt"])

    def test_aircon_turns_on_with_a_timer(self) -> None:
        self.connect_home_assistant()
        before = int(time.time())
        response, _ = self.post_json("/api/aircon", {"mode": "cool", "timerMinutes": 120})
        self.assertEqual(response.status, 200)
        (timer_path, timer), (mode_path, mode) = FakeUpstream.posts
        self.assertEqual((timer_path, mode_path), ("/api/services/input_datetime/set_datetime", "/api/services/climate/set_hvac_mode"))
        self.assertEqual(timer["entity_id"], "input_datetime.aircon_off_at")
        self.assertTrue(before + 7200 <= timer["timestamp"] <= int(time.time()) + 7200)
        self.assertEqual(mode, {"entity_id": "climate.aircon", "hvac_mode": "cool"})
        FakeUpstream.posts.clear()
        self.post_json("/api/aircon", {"timerMinutes": 0})
        self.assertEqual(FakeUpstream.posts, [("/api/services/input_datetime/set_datetime", {"entity_id": "input_datetime.aircon_off_at", "timestamp": 0})])

    def test_aircon_is_unavailable_while_the_faikin_is_offline(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "climate.aircon", "state": "unavailable", "attributes": {}})
        _, body = self.request("GET", "/api/aircon")
        aircon = json.loads(body)
        self.assertEqual((aircon["available"], aircon["mode"], aircon["setpoint"]), (False, None, None))

    def test_aircon_changes_set_temperature_and_fan_before_turning_on(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/aircon", {"mode": "cool", "setpoint": 24, "fan": "low"})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/climate/set_temperature", {"entity_id": "climate.aircon", "temperature": 24}),
            ("/api/services/climate/set_fan_mode", {"entity_id": "climate.aircon", "fan_mode": "low"}),
            ("/api/services/climate/set_hvac_mode", {"entity_id": "climate.aircon", "hvac_mode": "cool"}),
        ])

    def test_aircon_refuses_anything_else(self) -> None:
        self.connect_home_assistant()
        for body in ({}, {"mode": "auto"}, {"setpoint": 15}, {"setpoint": 33}, {"setpoint": 22.5}, {"setpoint": True}, {"fan": "turbo"}, {"timerMinutes": -1}, {"timerMinutes": 721}, {"timerMinutes": 1.5}):
            response, _ = self.post_json("/api/aircon", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(FakeUpstream.posts, [])

    def test_aircon_power_adds_up_the_forecast_and_finds_the_price(self) -> None:
        self.connect_home_assistant()
        original = self.module.home_assistant_ws
        self.addCleanup(setattr, self.module, "home_assistant_ws", original)
        self.module._AIRCON_FORECAST_CACHE.update(url=None, fetched_at=float("-inf"), value=None)
        self.module.home_assistant_ws = lambda config, commands, timeout=10: [
            {"east": {"wh_hours": {"2026-12-20T14:00:00+08:00": 2800, "2026-12-20T13:00:00+08:00": 7000}},
             "west": {"wh_hours": {"2026-12-20T14:00:00+08:00": 2600, "2026-12-20T13:00:00+08:00": 4600}}},
            {"energy_sources": [{"type": "solar"}, {"type": "grid", "number_energy_price": 0.332621}]},
        ]
        response, body = self.request("GET", "/api/aircon/power")
        self.assertEqual(response.status, 200)
        power = json.loads(body)
        # Both arrays added up, sorted, and capped at what the inverter can give.
        self.assertEqual(power["forecast"], [{"at": "2026-12-20T13:00:00+08:00", "kw": 8.0}, {"at": "2026-12-20T14:00:00+08:00", "kw": 5.4}])
        self.assertEqual(power["price"], 0.332621)
        # The house without the aircon (3.1) and the car (1.7124).
        self.assertEqual((power["solarKw"], power["houseKw"], power["carKw"], power["airconKw"]), (3.45, 0.488, 1.712, 3.1))

    def test_aircon_power_adds_up_today(self) -> None:
        self.connect_home_assistant()
        original = self.module.home_assistant_ws
        self.addCleanup(setattr, self.module, "home_assistant_ws", original)
        self.module.home_assistant_ws = lambda config, commands, timeout=10: [{}, {}]
        self.module._AIRCON_TODAY_CACHE.update(key=None, fetched_at=float("-inf"), value=None)
        midnight = datetime.combine(datetime.now(self.module.SOLAR_ZONE).date(), datetime.min.time(), self.module.SOLAR_ZONE)
        at = lambda hours: (midnight + timedelta(hours=hours)).isoformat()
        # Cooling at 6 kW for an hour: the first half hour importing 2 kW, the
        # second exporting. Then off.
        FakeUpstream.history_response = [
            [{"entity_id": "sensor.aircon_power", "state": "6", "last_changed": at(0)}, {"state": "0", "last_changed": at(1)}],
            [{"entity_id": "sensor.solis_grid_power", "state": "-2", "last_changed": at(0)}, {"state": "0.3", "last_changed": at(0.5)}],
        ]
        config = {"url": self.upstream_url, "token": "t" * 40}
        self.assertEqual(self.module.aircon_today(config, midnight + timedelta(hours=3)), {"kwh": 6.0, "gridKwh": 1.0})
        # The page gets the same (now cached) figures.
        _, body = self.request("GET", "/api/aircon/power")
        self.assertEqual(json.loads(body)["today"], {"kwh": 6.0, "gridKwh": 1.0})
        # No record of the aircon at all isn't the same as "not used".
        FakeUpstream.history_response = []
        self.module._AIRCON_TODAY_CACHE.update(key=None, fetched_at=float("-inf"), value=None)
        self.assertIsNone(self.module.aircon_today(config, midnight + timedelta(hours=3)))
        FakeUpstream.history_fails = True
        self.module._AIRCON_TODAY_CACHE.update(key=None, fetched_at=float("-inf"), value=None)
        _, body = self.request("GET", "/api/aircon/power")
        self.assertIsNone(json.loads(body)["today"])

    def test_aircon_power_still_answers_without_a_forecast(self) -> None:
        self.connect_home_assistant()
        original = self.module.home_assistant_ws
        self.addCleanup(setattr, self.module, "home_assistant_ws", original)
        self.module._AIRCON_FORECAST_CACHE.update(url=None, fetched_at=float("-inf"), value=None)

        def broken(config, commands, timeout=10):
            raise ConnectionError("no websocket")

        self.module.home_assistant_ws = broken
        _, body = self.request("GET", "/api/aircon/power")
        power = json.loads(body)
        self.assertEqual((power["forecast"], power["price"]), ([], 0.3326))

    def test_lights_report_each_string(self) -> None:
        self.connect_home_assistant()
        self.fake_wled({
            "192.168.2.101": {"ver": "16.0.1", "live": True, "wifi": {"rssi": -52, "bssid": "3C:6A:D2:7F:58:BC"}},
            "192.168.2.104": {"ver": "16.0.1", "live": False, "wifi": {"rssi": -71, "bssid": "DA:B3:70:48:AC:7D"}},
        })
        response, body = self.request("GET", "/api/lights")
        self.assertEqual(response.status, 200)
        lights = json.loads(body)
        self.assertEqual((lights["on"], lights["watts"]), (True, 168.2))
        self.assertEqual([s["string"] for s in lights["strings"]], [1, 2, 4, 5, 6, 7, 8, 9, 10])
        self.assertEqual(lights["strings"][0], {"string": 1, "online": True, "rssi": -52.0, "via": "extender", "playing": True, "version": "16.0.1"})
        self.assertEqual(lights["strings"][1], {"string": 2, "online": False})
        self.assertEqual(lights["strings"][2]["via"], "indoor")

    def test_lights_skip_the_boards_while_the_plug_is_off(self) -> None:
        self.connect_home_assistant()
        calls = self.fake_wled({})
        self.override_states({"entity_id": "switch.athom_outside_lights_smart_plug_v2", "state": "off"})
        response, body = self.request("GET", "/api/lights")
        self.assertEqual(json.loads(body)["strings"], [])
        self.assertEqual(calls, [])

    def test_lights_power_switches_the_plug(self) -> None:
        self.connect_home_assistant()
        for on in (True, False):
            response, _ = self.post_json("/api/lights/power", {"on": on})
            self.assertEqual(response.status, 200)
        response, _ = self.post_json("/api/lights/power", {"on": "yes"})
        self.assertEqual(response.status, 400)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/switch/turn_on", {"entity_id": "switch.athom_outside_lights_smart_plug_v2"}),
            ("/api/services/switch/turn_off", {"entity_id": "switch.athom_outside_lights_smart_plug_v2"}),
        ])

    def test_lights_report_the_schedule(self) -> None:
        self.connect_home_assistant()
        self.fake_wled({})
        _, body = self.request("GET", "/api/lights")
        self.assertEqual(json.loads(body)["schedule"], {"onAt": "sunset", "onTime": "19:00", "offTime": "22:00", "sunset": "2026-09-25T10:18:00+00:00"})

    def test_lights_schedule_is_none_before_the_package_is_installed(self) -> None:
        self.connect_home_assistant()
        self.fake_wled({})
        self.module.LIGHTS_ON_AT = "input_select.not_installed"
        self.addCleanup(setattr, self.module, "LIGHTS_ON_AT", "input_select.outside_lights_on_at")
        _, body = self.request("GET", "/api/lights")
        lights = json.loads(body)
        self.assertIsNone(lights["schedule"])
        self.assertTrue(lights["on"])

    def test_lights_schedule_sets_the_helpers(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/lights/schedule", {"onAt": "time", "onTime": "18:30", "offTime": "23:45"})
        self.assertEqual(response.status, 200)
        for body in ({}, {"onAt": "dusk"}, {"onTime": "7pm"}, {"offTime": "24:00"}, {"offTime": 2200}, {"onTime": "9:00"}):
            response, _ = self.post_json("/api/lights/schedule", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_select/select_option", {"entity_id": "input_select.outside_lights_on_at", "option": "time"}),
            ("/api/services/input_datetime/set_datetime", {"entity_id": "input_datetime.outside_lights_on_time", "time": "18:30:00"}),
            ("/api/services/input_datetime/set_datetime", {"entity_id": "input_datetime.outside_lights_off_time", "time": "23:45:00"}),
        ])

    def test_lights_restart_only_a_known_string(self) -> None:
        calls = self.fake_wled({"192.168.2.105": {"success": True}})
        response, _ = self.post_json("/api/lights/restart", {"string": 5})
        self.assertEqual(response.status, 200)
        for body in ({"string": 3}, {"string": "5"}, {"string": 5.0}, {}):
            response, _ = self.post_json("/api/lights/restart", body)
            self.assertEqual(response.status, 400, body)
        response, _ = self.post_json("/api/lights/restart", {"string": 6})
        self.assertEqual(response.status, 502)
        self.assertEqual(calls, [("192.168.2.105", "/json/state", {"rb": True}), ("192.168.2.106", "/json/state", {"rb": True})])

    def test_car_reports_the_charger(self) -> None:
        self.connect_home_assistant()
        self.assertEqual(self.car(), {
            "configured": True,
            "mode": "solar",
            "plugOn": True,
            "powerKw": 1.712,
            "currentA": 7.1,
            "todayKwh": 4.2,
            "monthKwh": 31.5,
            "spareKw": 2.35,
            "reason": "Charging from spare sun",
            # The retry time has passed, so there's nothing to wait for.
            "retryAfter": None,
            "batteryPct": 48.0,
            "batteryUpdatedAt": "2026-11-16T05:00:00+00:00",
            "rangeKm": 232.0,
            "pluggedIn": True,
            "minimumActive": True,
            "boostTarget": 80.0,
            "batteryKw": None,
            "fullInMinutes": None,
            "carCharging": None,
            "telemetryAt": None,
            "settings": {"chargeLimit": 80.0, "keepAtLeast": 50.0},
        })

    def test_car_reads_the_cars_own_countdown_only_while_it_charges(self) -> None:
        self.connect_home_assistant()
        self.override_states(
            {"entity_id": "sensor.byd_atto_3_battery_power", "state": "1452.5", "attributes": {"unit_of_measurement": "W"}},
            {"entity_id": "sensor.byd_atto_3_charge_remaining_time", "state": "25:51"},
            {"entity_id": "binary_sensor.byd_atto_3_charging", "state": "on"},
        )
        car = self.car()
        self.assertEqual((car["batteryKw"], car["fullInMinutes"], car["carCharging"]), (1.452, 1551, True))
        self.override_states({"entity_id": "binary_sensor.byd_atto_3_charging", "state": "off"})
        self.assertIsNone(self.car()["fullInMinutes"])

    def test_car_history_without_any_history(self) -> None:
        self.connect_home_assistant()
        self.module._CAR_HISTORY_CACHE.update(url=None, days={}, result=None, fetched_at=0.0)
        response, body = self.request("GET", "/api/car/history")
        self.assertEqual(response.status, 200)
        history = json.loads(body)
        self.assertEqual(len(history["days"]), 7)
        self.assertTrue(all(day["sunKwh"] is None for day in history["days"]))
        self.assertEqual(history["battery"], [])
        self.assertEqual(len(history["sunKw"]), 24 * 6 + 1)

    def test_car_power_counts_grid_import_first(self) -> None:
        car = [(0.0, 1.8), (3600.0, 0.0)]
        # Importing 0.5 kW for the first half hour, then exporting, then the logger drops out.
        grid = [(0.0, -0.5), (1800.0, 0.2), (2700.0, None)]
        sun, from_grid = self.module.split_load_power(car, grid)
        self.assertEqual(sun, [(0.0, 1.3), (1800.0, 1.8), (2700.0, 0.0), (3600.0, 0.0)])
        self.assertEqual(from_grid, [(0.0, 0.5), (1800.0, 0.0), (2700.0, 1.8), (3600.0, 0.0)])
        self.assertEqual(self.module.car_day_energy(sun, from_grid, 0.0, 3600.0), {"sunKwh": 1.1, "gridKwh": 0.7})
        self.assertIsNone(self.module.car_day_energy(sun, from_grid, -86400.0, -1.0))

    def test_car_without_a_battery_reading(self) -> None:
        self.connect_home_assistant()
        self.override_states({"entity_id": "sensor.byd_atto_3_battery_level", "state": "unavailable"})
        car = self.car()
        self.assertIsNone(car["batteryPct"])
        self.assertIsNone(car["batteryUpdatedAt"])

    def test_car_settings_set_the_input_numbers(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/car/settings", {"chargeLimit": 90, "keepAtLeast": 25})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_number/set_value", {"entity_id": "input_number.car_charge_limit", "value": 90}),
            ("/api/services/input_number/set_value", {"entity_id": "input_number.car_keep_at_least", "value": 25}),
        ])

    def test_car_settings_reject_bad_values(self) -> None:
        self.connect_home_assistant()
        for body in ({"chargeLimit": 45}, {"chargeLimit": 105}, {"chargeLimit": 82}, {"chargeLimit": 80.0}, {"keepAtLeast": "50"}, {"other": 5}, {}):
            response, _ = self.post_json("/api/car/settings", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(FakeUpstream.posts, [])

    def test_car_without_the_package_is_not_configured(self) -> None:
        self.connect_home_assistant()
        # Swap the mode helper for an unrelated entity, as if the package was never installed.
        FakeUpstream.state_overrides = {"input_select.car_charging_mode": {"entity_id": "sensor.unrelated", "state": "off"}}
        self.assertEqual(self.car(), {"configured": False})

    def test_car_reports_a_future_retry(self) -> None:
        self.connect_home_assistant()
        later = time.time() + 600
        self.override_states({"entity_id": "input_datetime.car_charging_retry_after", "state": "x", "attributes": {"timestamp": later}})
        self.assertIsNotNone(self.car()["retryAfter"])

    def test_car_mode_sets_the_input_select(self) -> None:
        self.connect_home_assistant()
        for mode in ("off", "solar"):
            response, _ = self.post_json("/api/car/mode", {"mode": mode})
            self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_select/select_option", {"entity_id": "input_select.car_charging_mode", "option": mode})
            for mode in ("off", "solar")
        ])

    def test_car_boost_sets_the_target_then_the_mode(self) -> None:
        self.connect_home_assistant()
        response, _ = self.post_json("/api/car/mode", {"mode": "boost", "target": 90})
        self.assertEqual(response.status, 200)
        self.assertEqual(FakeUpstream.posts, [
            ("/api/services/input_number/set_value", {"entity_id": "input_number.car_boost_target", "value": 90}),
            ("/api/services/input_select/select_option", {"entity_id": "input_select.car_charging_mode", "option": "boost"}),
        ])

    def test_car_boost_needs_a_valid_target(self) -> None:
        self.connect_home_assistant()
        for body in ({"mode": "boost"}, {"mode": "boost", "target": 5}, {"mode": "boost", "target": 83}, {"mode": "boost", "target": "90"}, {"mode": "now"}):
            response, _ = self.post_json("/api/car/mode", body)
            self.assertEqual(response.status, 400, body)
        self.assertEqual(FakeUpstream.posts, [])

    def test_car_mode_rejects_anything_else(self) -> None:
        self.connect_home_assistant()
        for body in ({"mode": "fast"}, {"mode": None}, {}):
            response, _ = self.post_json("/api/car/mode", body)
            self.assertEqual(response.status, 400)
        self.assertEqual(FakeUpstream.posts, [])

    def test_generic_actions_cannot_reach_the_car_charger(self) -> None:
        self.connect_home_assistant()
        for entity_id, action in (
            ("switch.car_charger", "turn_on"),
            ("switch.car_charger", "turn_off"),
            ("switch.car_charger_led", "turn_off"),
            ("input_boolean.car_minimum_active", "turn_on"),
            ("input_number.car_keep_at_least", "set_value"),
        ):
            response, _ = self.action(entity_id, action)
            self.assertEqual(response.status, 400, (entity_id, action))
        self.assertEqual(FakeUpstream.posts, [])

    def test_generic_actions_cannot_reach_retic(self) -> None:
        self.connect_home_assistant()
        refused = [
            ("script.retic_run_zone", "turn_on"),
            ("switch.retic_program_a", "turn_on"),
            ("input_boolean.retic_enabled", "turn_on"),
            ("input_boolean.retic_enabled", "turn_off"),
            ("light.retic_status", "turn_on"),
            # Valves were never in the generic allowlist, nor the vacuum's actions.
            ("valve.retic_front_grass", "turn_on"),
            ("valve.retic_front_grass", "start"),
        ]
        for entity_id, action in refused:
            response, body = self.action(entity_id, action)
            self.assertEqual(response.status, 400, (entity_id, action))
            self.assertEqual(json.loads(body), {"error": "That Home Assistant action is not allowed"})
        self.assertEqual(FakeUpstream.posts, [])
        response, _ = self.action("light.kitchen", "turn_on")
        self.assertEqual(response.status, 200)
        response, _ = self.action("vacuum.roborock_q7_max", "start")
        self.assertEqual(response.status, 200)

    def test_home_assistant_redirects_are_not_followed(self) -> None:
        FakeUpstream.redirect_to = f"{self.upstream_url}/stolen"
        config = {"url": self.upstream_url, "token": "secret-token"}
        with self.assertRaises(HTTPError) as caught:
            self.module.home_assistant_request(config, "/redirect")
        self.assertEqual(caught.exception.code, 302)
        self.assertNotIn("/stolen", [path for path, _ in FakeUpstream.requests])

    def test_video_proxy_streams(self) -> None:
        response, body = self.request("GET", "/videos/clip.mp4")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"video-bytes")

    def test_video_proxy_never_runs_as_the_kiosk(self) -> None:
        for path in ("/videos/clip.mp4", "/videos/"):
            response, _ = self.request("GET", path)
            self.assertEqual(response.status, 200)
            self.assertEqual(response.getheader("Content-Security-Policy"), "sandbox", path)
            self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff", path)

    def test_video_proxy_does_not_follow_redirects(self) -> None:
        FakeUpstream.redirect_to = f"{self.upstream_url}/stolen"
        response, _ = self.request("GET", "/videos/redirect")
        self.assertEqual(response.status, 302)
        self.assertNotIn("/stolen", [path for path, _ in FakeUpstream.requests])

    def test_video_416_keeps_content_range(self) -> None:
        response, _ = self.request("GET", "/videos/range.mp4", headers={"Range": "bytes=5000-"})
        self.assertEqual(response.status, 416)
        self.assertEqual(response.getheader("Content-Range"), "bytes */1234")

    def test_video_circuit_breaker(self) -> None:
        self.module.VIDEO_URL = f"http://127.0.0.1:{closed_port()}"
        response, _ = self.request("GET", "/videos/a.mp4")
        self.assertEqual(response.status, 502)
        started = time.monotonic()
        response, _ = self.request("GET", "/videos/b.mp4")
        self.assertEqual(response.status, 503)
        self.assertTrue(int(response.getheader("Retry-After")) > 0)
        self.assertLess(time.monotonic() - started, 1)

    def test_voice_events_are_relayed(self) -> None:
        response, body = self.request("GET", "/api/voice/events")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Type"), "text/event-stream")
        self.assertIn(b'"phase": "idle"', body)

    def test_voice_events_ask_the_page_to_retry_when_voice_is_down(self) -> None:
        # EventSource stops for good on an error status, so this must stay 200.
        self.module.VOICE_URL = f"http://127.0.0.1:{closed_port()}"
        response, body = self.request("GET", "/api/voice/events")
        self.assertEqual(response.status, 200)
        self.assertEqual(body, b"retry: 10000\n\n")

    def test_voice_listen_is_forwarded(self) -> None:
        response, _ = self.request(
            "POST", "/api/voice/listen", b"{}",
            {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"},
        )
        self.assertEqual(response.status, 202)
        # The voice service refuses requests with an Origin, so none is passed on.
        self.assertEqual(FakeVoice.posts, [("/listen", None, b"{}")])

    def test_voice_training_is_relayed_with_its_answers(self) -> None:
        response, body = self.request("GET", "/api/voice/training")
        self.assertEqual((response.status, json.loads(body)["samples"][0]["id"]), (200, "20261012-070000-josh-ab12"))
        choice = json.dumps({"speaker": "josh", "spot": "far", "saying": "wake"}).encode()
        response, _ = self.request("POST", "/api/voice/training/start", choice, {"Content-Type": "application/json"})
        self.assertEqual(response.status, 202)
        self.assertEqual(FakeVoice.posts[-1], ("/training/start", None, choice))
        # The voice service's reason for refusing comes back to the page.
        response, body = self.request("POST", "/api/voice/training/start", b'{"speaker": "nobody"}', {"Content-Type": "application/json"})
        self.assertEqual((response.status, json.loads(body)), (400, {"error": "Choose a speaker"}))

    def test_voice_listen_when_voice_is_down(self) -> None:
        self.module.VOICE_URL = f"http://127.0.0.1:{closed_port()}"
        response, _ = self.request("POST", "/api/voice/listen", b"{}", {"Content-Type": "application/json"})
        self.assertEqual(response.status, 503)


if __name__ == "__main__":
    unittest.main()
