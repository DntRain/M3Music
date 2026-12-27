#!/usr/bin/env python3
"""
Native Linux D-Bus MPRIS2 service for Aoko Music Desktop (org.mpris.MediaPlayer2.m3).
Bridges Electron main process <-> Session D-Bus via newline-delimited JSON on stdin/stdout.
Zero third-party dependencies beyond system PyGObject (gi.repository.Gio / GLib).
"""

import ctypes
import json
import re
import signal
import sys
import time

import gi

gi.require_version("Gio", "2.0")
gi.require_version("GLib", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

BUS_NAME = "org.mpris.MediaPlayer2.m3"
OBJECT_PATH = "/org/mpris/MediaPlayer2"
IFACE_ROOT = "org.mpris.MediaPlayer2"
IFACE_PLAYER = "org.mpris.MediaPlayer2.Player"

INTROSPECTION_XML = """
<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="Fullscreen" type="b" access="readwrite"/>
    <property name="CanSetFullscreen" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek">
      <arg direction="in" name="Offset" type="x"/>
    </method>
    <method name="SetPosition">
      <arg direction="in" name="TrackId" type="o"/>
      <arg direction="in" name="Position" type="x"/>
    </method>
    <method name="OpenUri">
      <arg direction="in" name="Uri" type="s"/>
    </method>
    <signal name="Seeked">
      <arg name="Position" type="x"/>
    </signal>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read"/>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>
"""


def set_parent_death_signal():
    try:
        libc = ctypes.CDLL("libc.so.6")
        PR_SET_PDEATHSIG = 1
        libc.prctl(PR_SET_PDEATHSIG, signal.SIGTERM)
    except Exception:
        pass


def emit_command(payload):
    try:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def sanitize_track_object_path(raw_id: str) -> str:
    if not raw_id:
        return "/org/mpris/MediaPlayer2/TrackList/NoTrack"
    cleaned = re.sub(r"[^A-Za-z0-9_]", "_", raw_id)[:64]
    if not cleaned:
        cleaned = "current"
    return f"/org/mpris/MediaPlayer2/m3/track/{cleaned}"


class M3MprisService:
    def __init__(self, loop: GLib.MainLoop):
        self.loop = loop
        self.connection = None
        self.reg_ids = []
        self.owner_id = 0

        self.state = {
            "trackId": "",
            "title": "",
            "artist": "",
            "album": "",
            "artUrl": "",
            "isPlaying": False,
            "positionMs": 0,
            "durationMs": 0,
            "playMode": "order",
            "volume": 0.85,
            "canGoNext": False,
            "canGoPrevious": False,
        }
        self.position_anchor_us = 0
        self.position_anchor_mono = time.monotonic()

        self.node_info = Gio.DBusNodeInfo.new_for_xml(INTROSPECTION_XML)

    def current_position_us(self) -> int:
        if not self.state["title"]:
            return 0
        pos = self.position_anchor_us
        if self.state["isPlaying"]:
            elapsed_us = int((time.monotonic() - self.position_anchor_mono) * 1_000_000)
            pos = max(0, pos + elapsed_us)
        dur_us = int(max(0, self.state["durationMs"]) * 1000)
        if dur_us > 0:
            pos = min(pos, dur_us)
        return pos

    def playback_status(self) -> str:
        if not self.state["title"]:
            return "Stopped"
        return "Playing" if self.state["isPlaying"] else "Paused"

    def loop_status(self) -> str:
        mode = self.state.get("playMode", "order")
        if mode == "repeat-one":
            return "Track"
        if mode == "repeat-all":
            return "Playlist"
        return "None"

    def is_shuffle(self) -> bool:
        return self.state.get("playMode") == "shuffle"

    def metadata_dict(self) -> dict:
        title = self.state["title"]
        if not title:
            return {}
        track_path = sanitize_track_object_path(self.state["trackId"] or title)
        meta = {
            "mpris:trackid": GLib.Variant("o", track_path),
            "xesam:title": GLib.Variant("s", title),
        }
        artist = self.state["artist"]
        if artist:
            artists = [a.strip() for a in artist.split("/") if a.strip()]
            meta["xesam:artist"] = GLib.Variant("as", artists or [artist])
        if self.state["album"]:
            meta["xesam:album"] = GLib.Variant("s", self.state["album"])
        dur_ms = self.state["durationMs"]
        if isinstance(dur_ms, (int, float)) and dur_ms > 0:
            meta["mpris:length"] = GLib.Variant("x", int(dur_ms * 1000))
        if self.state["artUrl"]:
            meta["mpris:artUrl"] = GLib.Variant("s", self.state["artUrl"])
        return meta

    def start(self):
        self.owner_id = Gio.bus_own_name(
            Gio.BusType.SESSION,
            BUS_NAME,
            Gio.BusNameOwnerFlags.NONE,
            self._on_bus_acquired,
            None,
            None,
        )

    def stop(self):
        if self.connection:
            for reg_id in self.reg_ids:
                try:
                    self.connection.unregister_object(reg_id)
                except Exception:
                    pass
            self.reg_ids.clear()
        if self.owner_id:
            try:
                Gio.bus_unown_name(self.owner_id)
            except Exception:
                pass
            self.owner_id = 0

    def _on_bus_acquired(self, connection, _name):
        self.connection = connection
        for iface in self.node_info.interfaces:
            reg_id = connection.register_object(
                OBJECT_PATH,
                iface,
                self._on_method_call,
                self._on_get_property,
                self._on_set_property,
            )
            self.reg_ids.append(reg_id)

    def _on_method_call(
        self,
        _connection,
        _sender,
        _object_path,
        interface_name,
        method_name,
        parameters,
        invocation,
    ):
        try:
            if interface_name == IFACE_ROOT:
                if method_name == "Raise":
                    emit_command({"action": "raise"})
                elif method_name == "Quit":
                    emit_command({"action": "quit"})
            elif interface_name == IFACE_PLAYER:
                if method_name == "Play":
                    emit_command({"action": "play"})
                elif method_name == "Pause":
                    emit_command({"action": "pause"})
                elif method_name == "PlayPause":
                    emit_command({"action": "toggle-play"})
                elif method_name == "Stop":
                    emit_command({"action": "stop"})
                elif method_name == "Next":
                    emit_command({"action": "next"})
                elif method_name == "Previous":
                    emit_command({"action": "prev"})
                elif method_name == "Seek":
                    offset_us = parameters.unpack()[0]
                    emit_command({"action": "seek-by", "offsetMs": int(offset_us / 1000)})
                elif method_name == "SetPosition":
                    _track_id, pos_us = parameters.unpack()
                    emit_command({"action": "seek-to", "positionMs": max(0, int(pos_us / 1000))})
            invocation.return_value(None)
        except Exception as exc:
            invocation.return_dbus_error("org.mpris.MediaPlayer2.Error", str(exc))

    def _on_get_property(
        self, _connection, _sender, _object_path, interface_name, property_name
    ):
        if interface_name == IFACE_ROOT:
            props = {
                "CanQuit": GLib.Variant("b", True),
                "Fullscreen": GLib.Variant("b", False),
                "CanSetFullscreen": GLib.Variant("b", False),
                "CanRaise": GLib.Variant("b", True),
                "HasTrackList": GLib.Variant("b", False),
                "Identity": GLib.Variant("s", "Aoko Music"),
                "DesktopEntry": GLib.Variant("s", "m3-music"),
                "SupportedUriSchemes": GLib.Variant("as", ["file", "http", "https"]),
                "SupportedMimeTypes": GLib.Variant(
                    "as", ["audio/mpeg", "audio/flac", "audio/mp4", "audio/ogg"]
                ),
            }
            return props.get(property_name)

        if interface_name == IFACE_PLAYER:
            has_track = bool(self.state["title"])
            can_seek = has_track and self.state["durationMs"] > 0
            props = {
                "PlaybackStatus": GLib.Variant("s", self.playback_status()),
                "LoopStatus": GLib.Variant("s", self.loop_status()),
                "Rate": GLib.Variant("d", 1.0),
                "Shuffle": GLib.Variant("b", self.is_shuffle()),
                "Metadata": GLib.Variant("a{sv}", self.metadata_dict()),
                "Volume": GLib.Variant("d", float(self.state["volume"])),
                "Position": GLib.Variant("x", self.current_position_us()),
                "MinimumRate": GLib.Variant("d", 1.0),
                "MaximumRate": GLib.Variant("d", 1.0),
                "CanGoNext": GLib.Variant("b", bool(self.state["canGoNext"])),
                "CanGoPrevious": GLib.Variant("b", bool(self.state["canGoPrevious"])),
                "CanPlay": GLib.Variant("b", has_track),
                "CanPause": GLib.Variant("b", has_track),
                "CanSeek": GLib.Variant("b", can_seek),
                "CanControl": GLib.Variant("b", True),
            }
            return props.get(property_name)
        return None

    def _on_set_property(
        self, _connection, _sender, _object_path, interface_name, property_name, value
    ):
        if interface_name != IFACE_PLAYER:
            return False
        if property_name == "Volume":
            vol = max(0.0, min(1.0, float(value.unpack())))
            emit_command({"action": "set-volume", "volume": vol})
            return True
        if property_name == "LoopStatus":
            loop_val = str(value.unpack())
            if loop_val == "Track":
                mode = "repeat-one"
            elif loop_val == "Playlist":
                mode = "repeat-all"
            else:
                mode = "order"
            emit_command({"action": "set-play-mode", "mode": mode})
            return True
        if property_name == "Shuffle":
            shuf = bool(value.unpack())
            emit_command({"action": "set-play-mode", "mode": "shuffle" if shuf else "order"})
            return True
        return False

    def apply_state_update(self, patch: dict):
        prev_status = self.playback_status()
        prev_loop = self.loop_status()
        prev_shuffle = self.is_shuffle()
        prev_vol = self.state["volume"]
        prev_can_next = self.state["canGoNext"]
        prev_can_prev = self.state["canGoPrevious"]
        prev_meta_key = (
            self.state["trackId"],
            self.state["title"],
            self.state["artist"],
            self.state["album"],
            self.state["artUrl"],
            self.state["durationMs"],
        )
        prev_interp_us = self.current_position_us()

        for key in (
            "trackId",
            "title",
            "artist",
            "album",
            "artUrl",
            "isPlaying",
            "positionMs",
            "durationMs",
            "playMode",
            "volume",
            "canGoNext",
            "canGoPrevious",
        ):
            if key in patch and patch[key] is not None:
                self.state[key] = patch[key]

        new_pos_us = int(max(0, float(self.state["positionMs"])) * 1000)
        self.position_anchor_us = new_pos_us
        self.position_anchor_mono = time.monotonic()

        if not self.connection:
            return

        changed = {}
        new_status = self.playback_status()
        if new_status != prev_status:
            changed["PlaybackStatus"] = GLib.Variant("s", new_status)
            has_track = bool(self.state["title"])
            changed["CanPlay"] = GLib.Variant("b", has_track)
            changed["CanPause"] = GLib.Variant("b", has_track)

        new_loop = self.loop_status()
        if new_loop != prev_loop:
            changed["LoopStatus"] = GLib.Variant("s", new_loop)

        new_shuffle = self.is_shuffle()
        if new_shuffle != prev_shuffle:
            changed["Shuffle"] = GLib.Variant("b", new_shuffle)

        if abs(float(self.state["volume"]) - float(prev_vol)) > 0.005:
            changed["Volume"] = GLib.Variant("d", float(self.state["volume"]))

        if bool(self.state["canGoNext"]) != bool(prev_can_next):
            changed["CanGoNext"] = GLib.Variant("b", bool(self.state["canGoNext"]))

        if bool(self.state["canGoPrevious"]) != bool(prev_can_prev):
            changed["CanGoPrevious"] = GLib.Variant("b", bool(self.state["canGoPrevious"]))

        new_meta_key = (
            self.state["trackId"],
            self.state["title"],
            self.state["artist"],
            self.state["album"],
            self.state["artUrl"],
            self.state["durationMs"],
        )
        if new_meta_key != prev_meta_key:
            changed["Metadata"] = GLib.Variant("a{sv}", self.metadata_dict())
            has_track = bool(self.state["title"])
            changed["CanPlay"] = GLib.Variant("b", has_track)
            changed["CanPause"] = GLib.Variant("b", has_track)
            changed["CanSeek"] = GLib.Variant(
                "b", has_track and float(self.state["durationMs"]) > 0
            )
        elif abs(new_pos_us - prev_interp_us) > 1_800_000:
            # Emit Seeked signal when user scrubs or jumps playback position
            try:
                self.connection.emit_signal(
                    None,
                    OBJECT_PATH,
                    IFACE_PLAYER,
                    "Seeked",
                    GLib.Variant("(x)", (new_pos_us,)),
                )
            except Exception:
                pass

        if changed:
            try:
                self.connection.emit_signal(
                    None,
                    OBJECT_PATH,
                    "org.freedesktop.DBus.Properties",
                    "PropertiesChanged",
                    GLib.Variant("(sa{sv}as)", (IFACE_PLAYER, changed, [])),
                )
            except Exception:
                pass


def main():
    set_parent_death_signal()
    loop = GLib.MainLoop()
    service = M3MprisService(loop)
    service.start()

    def on_stdin(_source, condition):
        if condition & (GLib.IO_HUP | GLib.IO_ERR):
            loop.quit()
            return False
        line = sys.stdin.readline()
        if not line:
            loop.quit()
            return False
        line = line.strip()
        if not line:
            return True
        try:
            msg = json.loads(line)
            if isinstance(msg, dict):
                service.apply_state_update(msg)
        except Exception:
            pass
        return True

    GLib.io_add_watch(
        sys.stdin, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, on_stdin
    )

    def handle_sig(_signum, _frame):
        loop.quit()

    signal.signal(signal.SIGTERM, handle_sig)
    signal.signal(signal.SIGINT, handle_sig)

    try:
        loop.run()
    finally:
        service.stop()


if __name__ == "__main__":
    main()
