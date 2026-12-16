#!/usr/bin/env python3
"""Jarvis desktop app: a chat window for Jarvis.

    python jarvis_app.py              open the window
    python jarvis_app.py --minimized  start in the taskbar (used by "start with Windows")

Tabs:
  Chat         tell Jarvis what to do; it works on this PC's screen
  AI provider  pick where the model runs and connect an account or key
  Phone        pair a phone with a code; the phone page works from anywhere
               while this PC is on and the app is open
"""

import argparse
import base64
import io
import json
import os
import secrets
import socket
import sys
import threading
import time
import webbrowser

# Static imports so a packaged build (PyInstaller) includes everything jarvis.py loads lazily.
import requests  # noqa: F401
import pyperclip  # noqa: F401
import pyautogui  # noqa: F401
from PIL import Image  # noqa: F401

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import jarvis  # noqa: E402
import providers  # noqa: E402
import relay  # noqa: E402

APP_VERSION = "2.0.0"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"


def _single_instance():
    """True when no other Jarvis window is open (Windows). Elsewhere always True."""
    if sys.platform != "win32":
        return True
    import ctypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    handle = kernel32.CreateMutexW(None, False, "Local\\JarvisDesktopApp")
    _single_instance.handle = handle  # keep it alive
    return ctypes.get_last_error() != 183  # ERROR_ALREADY_EXISTS


def _launch_command():
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}" --minimized'
    exe = sys.executable
    pythonw = os.path.join(os.path.dirname(exe), "pythonw.exe")
    if os.path.exists(pythonw):
        exe = pythonw
    return f'"{exe}" "{os.path.abspath(__file__)}" --minimized'


def autostart_get():
    if sys.platform != "win32":
        return None
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            value, _ = winreg.QueryValueEx(key, "Jarvis")
            return bool(value)
    except OSError:
        return False


def autostart_set(on):
    if sys.platform != "win32":
        return None
    import winreg

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if on:
            winreg.SetValueEx(key, "Jarvis", 0, winreg.REG_SZ, _launch_command())
        else:
            try:
                winreg.DeleteValue(key, "Jarvis")
            except OSError:
                pass
    return autostart_get()


class Api:
    """Everything the window's JavaScript can call (window.pywebview.api.*).
    Names starting with _ stay private."""

    def __init__(self, start_minimized=False):
        jarvis.load_runtime()
        self._window = None
        self._start_minimized = start_minimized
        self._remote = jarvis.RemoteControl(secrets.token_urlsafe(16))
        self._stdout = sys.stdout
        sys.stdout = jarvis._Tee(self._stdout, self._remote)
        jarvis.CONFIRM_HOOK = self._ask
        self._desk_goal = None
        self._from_desktop = False
        self._cancel = threading.Event()
        self._bridge = None
        self._phone = {"online": 0, "brokers": len(relay.BROKERS), "phone_seen": 0.0}
        self._lock = threading.Lock()
        self._reload_config()
        threading.Thread(target=self._worker, daemon=True).start()
        if providers.load_settings().get("phone_enabled"):
            self._phone_start()

    # ---------- config ----------
    def _reload_config(self):
        settings = providers.load_settings()
        pid = settings.get("provider") or "ollama"
        if pid not in providers.PROVIDERS:
            pid = "ollama"
        prefs = providers.provider_prefs(settings, pid)
        ns = argparse.Namespace(
            provider=pid, model=prefs["model"] or None, preset=None,
            timeout=None, max_steps=None, safe=bool(settings.get("safe")),
        )
        jarvis.CFG = jarvis.resolve_config(ns, {k: v for k, v in os.environ.items() if k == "OLLAMA_URL"}, settings)
        if prefs["base_url"]:
            jarvis.CFG.base_url = prefs["base_url"]
            if pid == "ollama":
                jarvis.CFG.ollama_url = prefs["base_url"]

    def _provider_list(self):
        settings = providers.load_settings()
        out = []
        for pid in providers.ORDER:
            info = providers.PROVIDERS[pid]
            prefs = providers.provider_prefs(settings, pid)
            try:
                connected = providers.is_connected(pid)
            except Exception:
                connected = False
            has_key = False
            if info["needs_key"] or pid == "custom":
                try:
                    has_key = bool(providers.get_secret("key:" + pid))
                except Exception:
                    has_key = False
            out.append({
                "id": pid, "label": info["label"], "blurb": info["blurb"], "help_url": info["help_url"],
                "needs_key": info["needs_key"], "sign_in": info.get("sign_in", ""),
                "edit_base_url": bool(info.get("edit_base_url")), "kind": info["kind"],
                "connected": connected, "has_key": has_key,
                "model": prefs["model"], "base_url": prefs["base_url"],
                "account": providers.chatgpt_account() if pid == "chatgpt" else "",
            })
        return out

    # ---------- startup ----------
    def boot(self):
        settings = providers.load_settings()
        cfg = jarvis.CFG
        return {
            "version": APP_VERSION,
            "providers": self._provider_list(),
            "current": cfg.provider,
            "model": cfg.model,
            "safe": bool(cfg.safe),
            "ready": self._ready_problem() is None,
            "problem": self._ready_problem(),
            "first_run": not settings.get("provider"),
            "phone": self.phone_get(),
            "host": socket.gethostname(),
        }

    def _ready_problem(self):
        cfg = jarvis.CFG
        label = providers.PROVIDERS[cfg.provider]["label"]
        if not providers.load_settings().get("provider"):
            return "Pick where the AI runs first (AI provider tab). Free options are there."
        try:
            if not providers.is_connected(cfg.provider):
                return f"Connect {label} first (AI provider tab)."
        except Exception as exc:
            return str(exc)
        if not cfg.model:
            return f"Pick a model for {label} (AI provider tab)."
        if cfg.provider == "custom" and not cfg.base_url:
            return "Enter the server address for your provider (AI provider tab)."
        return None

    # ---------- chat ----------
    def events(self, after, version):
        try:
            after = int(after)
            version = int(version)
        except (TypeError, ValueError):
            after, version = 0, -1
        ev = self._remote.events(after, version, 20)
        ev["phone"] = dict(self._phone)
        return ev

    def send(self, goal):
        goal = str(goal or "").strip()[:2000]
        if not goal:
            return {"ok": False, "error": "Type what Jarvis should do."}
        problem = self._ready_problem()
        if problem:
            return {"ok": False, "error": problem}
        with self._lock:
            self._desk_goal = goal
            if not self._remote.submit(goal):
                self._desk_goal = None
                return {"ok": False, "error": "Jarvis is busy. Press Stop first."}
        return {"ok": True}

    def stop(self):
        self._remote.stop()
        return True

    def answer(self, qid, approve):
        try:
            return self._remote.answer(int(qid), bool(approve))
        except (TypeError, ValueError):
            return False

    def set_safe(self, on):
        providers.update_settings(safe=bool(on))
        jarvis.CFG.safe = bool(on)
        return bool(on)

    def _worker(self):
        while True:
            goal = self._remote.tasks.get()
            with self._lock:
                self._from_desktop = goal == self._desk_goal
                self._desk_goal = None
            if self._from_desktop:
                self._minimize()
            try:
                jarvis.run_task(goal)
            except Exception as exc:  # never let one task kill the app
                print(f"[Jarvis] Something went wrong: {exc}", flush=True)
            finally:
                self._remote.finish()
                if self._from_desktop:
                    self._restore()
                self._from_desktop = False

    def _ask(self, description):
        """Safe mode: a desktop task brings the window back for the Allow / Skip question."""
        if self._from_desktop:
            self._restore()
        try:
            return self._remote.ask(description)
        finally:
            if self._from_desktop:
                self._minimize()

    def _minimize(self):
        if self._window is not None:
            try:
                self._window.minimize()
                time.sleep(0.6)  # let the window animate away before the screenshot
            except Exception:
                pass

    def _restore(self):
        if self._window is not None:
            try:
                self._window.restore()
            except Exception:
                pass

    # ---------- AI provider ----------
    def provider_list(self):
        return {"providers": self._provider_list(), "current": jarvis.CFG.provider}

    def save_key(self, pid, key):
        if pid not in providers.PROVIDERS:
            return {"ok": False, "error": "Unknown provider."}
        key = str(key or "").strip()
        providers.set_secret("key:" + pid, key or None)
        return {"ok": True, "providers": self._provider_list()}

    def sign_in(self, pid):
        self._cancel.clear()
        try:
            if pid == "openrouter":
                providers.openrouter_sign_in(cancel=self._cancel)
                msg = "Connected to OpenRouter."
            elif pid == "chatgpt":
                result = providers.chatgpt_sign_in(cancel=self._cancel)
                msg = "Signed in with ChatGPT" + (f" as {result['email']}." if result.get("email") else ".")
            else:
                return {"ok": False, "error": "This provider uses a key, not a sign-in."}
        except providers.ProviderError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception as exc:
            return {"ok": False, "error": f"Sign-in failed: {exc}"}
        return {"ok": True, "message": msg, "providers": self._provider_list()}

    def cancel_sign_in(self):
        self._cancel.set()
        return True

    def sign_out(self, pid):
        if pid in providers.PROVIDERS:
            providers.sign_out(pid)
        return {"ok": True, "providers": self._provider_list()}

    def models(self, pid, base_url):
        try:
            items = providers.list_models(pid, str(base_url or "").strip() or None)
        except providers.ProviderError as exc:
            return {"ok": False, "error": str(exc)}
        except requests.RequestException as exc:
            where = "Ollama on this PC" if pid == "ollama" else providers.PROVIDERS[pid]["label"]
            return {"ok": False, "error": f"Couldn't reach {where} ({exc.__class__.__name__})."}
        except Exception as exc:
            return {"ok": False, "error": f"Couldn't load models: {exc}"}
        return {"ok": True, "models": items[:400]}

    def _cfg_for(self, pid, model, base_url):
        cfg = argparse.Namespace(**vars(jarvis.CFG))
        cfg.provider = pid
        cfg.model = str(model or "").strip()
        cfg.base_url = str(base_url or "").strip().rstrip("/") or providers.PROVIDERS[pid]["base_url"]
        cfg.api_key = None
        cfg.timeout = 180.0 if pid == "ollama" else 90.0
        return cfg

    def test(self, pid, model, base_url):
        if pid not in providers.PROVIDERS:
            return {"ok": False, "error": "Unknown provider."}
        cfg = self._cfg_for(pid, model, base_url)
        ok, msg, took = providers.test_connection(cfg)
        if ok:
            return {"ok": True, "message": f"It works. The model answered in {took:.1f}s: {msg}"}
        return {"ok": False, "error": msg}

    def use(self, pid, model, base_url):
        if pid not in providers.PROVIDERS:
            return {"ok": False, "error": "Unknown provider."}
        if self._remote.state()["busy"]:
            return {"ok": False, "error": "Wait until Jarvis finishes, or press Stop."}
        providers.set_provider_prefs(pid, model=str(model or "").strip(), base_url=str(base_url or "").strip())
        providers.update_settings(provider=pid)
        self._reload_config()
        return {"ok": True, **self.boot()}

    def open_link(self, url):
        url = str(url or "")
        if url.startswith("https://") or url.startswith("http://"):
            webbrowser.open(url)
        return True

    # ---------- phone ----------
    def _code(self, rotate=False):
        code = None if rotate else providers.get_secret("relay_code")
        if not code or not relay.normalize_code(code):
            code = relay.new_code()
            providers.set_secret("relay_code", code)
        return code

    def _phone_status(self, status):
        self._phone = dict(status)
        # Wake the window's long poll so the Phone tab updates.
        with self._remote.cond:
            self._remote._changed()

    def _phone_start(self):
        self._phone_stop()
        bridge = relay.PhoneBridge(
            self._remote, self._code(), self._remote.screen_jpeg,
            on_status=self._phone_status, host_name=socket.gethostname(),
        )
        bridge.start()
        self._bridge = bridge

    def _phone_stop(self):
        bridge, self._bridge = self._bridge, None
        if bridge is not None:
            threading.Thread(target=bridge.stop, daemon=True).start()
        self._phone = {"online": 0, "brokers": len(relay.BROKERS), "phone_seen": 0.0}

    def phone_get(self):
        on = self._bridge is not None
        out = {"enabled": on, "status": dict(self._phone), "autostart": autostart_get()}
        if on:
            code = self._code()
            link = relay.phone_link(code)
            out.update({"code": relay.pretty_code(code), "link": link, "qr": _qr_data_url(link),
                        "page": relay.PHONE_URL})
        return out

    def phone_enable(self, on):
        providers.update_settings(phone_enabled=bool(on))
        if on:
            self._phone_start()
        else:
            self._phone_stop()
        return self.phone_get()

    def phone_new_code(self):
        self._code(rotate=True)
        if self._bridge is not None:
            self._phone_start()
        return self.phone_get()

    def set_autostart(self, on):
        try:
            return {"ok": True, "autostart": autostart_set(bool(on))}
        except OSError as exc:
            return {"ok": False, "error": f"Windows didn't allow it: {exc}"}

    def copy(self, text):
        try:
            pyperclip.copy(str(text or ""))
            return True
        except Exception:
            return False

    def _shutdown(self):
        if self._bridge is not None:
            self._bridge.stop()
            self._bridge = None
        self._remote.stop()


def _qr_data_url(text):
    import qrcode

    qr = qrcode.QRCode(border=2, box_size=8, error_correction=qrcode.constants.ERROR_CORRECT_M)
    qr.add_data(text)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#03070d", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def resource(name):
    base = getattr(sys, "_MEIPASS", HERE)
    return os.path.join(base, name)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="jarvis_app.py", description="The Jarvis desktop app.")
    parser.add_argument("--minimized", action="store_true", help="start in the taskbar")
    parser.add_argument("--debug", action="store_true", help="open the web inspector")
    args = parser.parse_args(argv)

    if not _single_instance():
        text = "Jarvis is already open. Look for it in the taskbar."
        print(text)
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.user32.MessageBoxW(None, text, "Jarvis", 0x40)
        return 0

    import webview

    api = Api(start_minimized=args.minimized)
    with open(resource("app_ui.html"), "r", encoding="utf-8") as handle:
        html = handle.read()
    window = webview.create_window(
        "Jarvis", html=html, js_api=api, width=1080, height=760, min_size=(760, 560),
        background_color="#03070d", minimized=args.minimized,
    )
    api._window = window
    window.events.closed += api._shutdown
    webview.start(debug=args.debug, private_mode=True)
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
