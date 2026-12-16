#!/usr/bin/env python3
"""Jarvis — look at the screen, decide one action, do it, then look again.

The model is any vision model: one on this PC through Ollama (free, no key), or
a cloud one through OpenRouter, OpenCode Zen, your ChatGPT plan, OpenAI,
Anthropic, Gemini or any OpenAI-compatible server (see providers.py).
The desktop app (jarvis_app.py) sets these up with buttons.

    python jarvis.py
    python jarvis.py --provider openrouter --model openrouter/free open Notepad
    python jarvis.py open Notepad and type hello
    python jarvis.py --safe "open Notepad and type hello"
    python jarvis.py --preset tiny close Notepad
    python jarvis.py --list-presets
    python jarvis.py --remote          chat with Jarvis in a browser on this PC
    python jarvis.py --remote --lan    ...or from your phone on the same Wi-Fi

Presets (override with --model / JARVIS_MODEL):
    fast     qwen3-vl:2b-instruct   default. Fits a 4-core CPU and 16 GB RAM.
    tiny     moondream              fastest. Weaker at the JSON action format.
    quality  qwen3-vl:4b-instruct   sharper, slower. Still fine in 16 GB RAM.

The fast and quality tags need Ollama 0.12.7 or newer. A 7B vision model is
a poor fit on a CPU-only mini PC: use --model if you still want one, and
raise --timeout.

Stop a runaway action by throwing the mouse into any screen corner.
"""

import argparse
import base64
import csv
import hmac
import io
import json
import os
import platform
import queue
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

# Turn on DPI awareness before pyautogui is imported. On Windows the screenshot
# bitmap and the mouse coordinate space otherwise disagree, and mixed-DPI
# monitors make a single scale factor miss.
def _enable_windows_dpi_awareness():
    if platform.system() != "Windows":
        return
    try:
        import ctypes
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        return
    except Exception:
        pass
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
        return
    except Exception:
        pass
    try:
        import ctypes
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


_enable_windows_dpi_awareness()

OS = platform.system()  # "Windows", "Darwin", "Linux"

OLLAMA_URL_DEFAULT = "http://localhost:11434"
PRESETS = {
    "fast": "qwen3-vl:2b-instruct",
    "tiny": "moondream",
    "quality": "qwen3-vl:4b-instruct",
}
PRESET_BLURB = {
    "fast": "about 2 GB, the one to start with on a CPU",
    "tiny": "fastest, about 1.7 GB, weaker at JSON actions",
    "quality": "sharper, about 3.3 GB, slower on a CPU",
}
# Seconds to wait for one model reply when the user did not set a timeout.
PRESET_TIMEOUT = {"fast": 180, "tiny": 120, "quality": 300}

# A bad JSON reply gets this many extra tries, and those tries do not spend a step.
JSON_RETRIES_DEFAULT = 2
OPEN_WAIT = 2.5

CLICK_ACTIONS = {"click", "double_click", "right_click"}
TYPE_ACTIONS = {"type", "press", "hotkey"}
CONFIRM_ACTIONS = CLICK_ACTIONS | TYPE_ACTIONS | {"open_url"}

ACTIONS = {
    "open_app": ("name",),
    "open_url": ("url",),
    "close_app": ("name",),
    "click": ("x", "y"),
    "double_click": ("x", "y"),
    "right_click": ("x", "y"),
    "type": ("text",),
    "press": ("key",),
    "hotkey": ("keys",),
    "scroll": ("amount",),
    "wait": (),
    "done": (),
    "fail": (),
}
ACTION_ALIASES = {
    "left_click": "click",
    "leftclick": "click",
    "rightclick": "right_click",
    "doubleclick": "double_click",
    "double_click": "double_click",
    "key": "press",
    "keydown": "press",
    "shortcut": "hotkey",
    "combo": "hotkey",
    "open": "open_app",
    "launch": "open_app",
    "close": "close_app",
    "quit_app": "close_app",
    "open_website": "open_url",
    "open_link": "open_url",
    "browse": "open_url",
    "go_to": "open_url",
    "goto": "open_url",
    "navigate": "open_url",
    "visit": "open_url",
    "write": "type",
    "input_text": "type",
    "finished": "done",
    "complete": "done",
    "impossible": "fail",
    "give_up": "fail",
}

# Never terminate these, even when the name matches. Includes the model server.
PROTECTED_PROCESSES = {
    "system", "idle", "registry", "smss", "csrss", "wininit", "winlogon",
    "services", "lsass", "svchost", "dwm", "fontdrvhost", "sihost",
    "explorer", "searchhost", "searchindexer", "runtimebroker",
    "startmenuexperiencehost", "shellexperiencehost", "textinputhost",
    "securityhealthservice", "taskhostw", "ctfmon", "conhost",
    "systemd", "init", "kthreadd", "sshd", "login", "dbus-daemon",
    "python", "python3", "pythonw", "py", "ollama", "jarvis", "msedgewebview2",
}
SKIP_WINDOW_TITLES = {
    "program manager",
    "windows input experience",
    "msctfime ui",
    "default ime",
}

SYSTEM_PROMPT = """You are Jarvis, an AI that controls the user's computer.
You see a screenshot ({w}x{h} pixels) and must achieve the user's goal one action at a time.
Reply with ONLY one JSON object and no markdown:
{"thought": "short reasoning", "action": "<name>", "args": {...}}

Actions:
- open_app {"name": "Notepad"}   launch an app by name (prefer this over hunting for icons)
- close_app {"name": "Notepad"}  quit an app
- open_url {"url": "claude.ai"}   open a website in the default browser (faster than clicking the address bar)
- click {"x": 0, "y": 0}        also: double_click, right_click. x and y are pixels in THIS screenshot
- type {"text": "..."}          type into the focused field (click the field first)
- press {"key": "enter"}        one key: enter, tab, esc, backspace, up, down, left, right
- hotkey {"keys": ["ctrl", "l"]}  a key combo. On macOS the primary modifier is command
- scroll {"amount": -500}       negative = down
- wait {"seconds": 2}
- done {"message": "what you did"}   the goal is finished
- fail {"message": "why"}            the goal is impossible

Rules: ONE action per reply. Prefer keyboard shortcuts. The next screenshot shows whether
the last action worked — look at it before calling done. If a reply was rejected, return
one valid JSON object and pick a point inside the screenshot."""

# Filled in by main() before a task runs. Tests can assign this directly.
CFG = None

# Remote mode: the Stop button sets STOP, and CONFIRM_HOOK answers --safe questions in the browser.
STOP = threading.Event()
CONFIRM_HOOK = None

# Third-party modules, loaded in load_runtime() so --help works without them.
pyautogui = None
pyperclip = None
requests = None
Image = None
providers = None


# ---------- settings ----------

def env_flag(value):
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def env_number(env, key, default, kind):
    raw = env.get(key)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return kind(str(raw).strip())
    except (TypeError, ValueError):
        return default


PROVIDER_IDS = ("ollama", "openrouter", "opencode", "chatgpt", "openai", "anthropic", "gemini", "custom")


def preset_for_model(model):
    for name, tag in PRESETS.items():
        if tag == model:
            return name
    return None


def resolve_config(args, env, saved=None):
    """Pick the provider, model, timeout, and safety switch from flags, the environment,
    and the desktop app's saved settings (`saved`, a dict; may be None)."""
    warning = None
    saved = saved or {}
    provider = (
        (getattr(args, "provider", None) or "").strip().lower()
        or env.get("JARVIS_PROVIDER", "").strip().lower()
        or str(saved.get("provider") or "").strip().lower()
        or "ollama"
    )
    if provider not in PROVIDER_IDS:
        warning = f"Unknown provider {provider!r}. Using ollama."
        provider = "ollama"
    prefs = ((saved.get("providers") or {}).get(provider)) or {}
    saved_model = str(prefs.get("model") or "").strip()
    cloud_defaults = {"openrouter": "openrouter/free"}

    preset = None
    if args.model:
        model = args.model.strip()
        preset = preset_for_model(model) if provider == "ollama" else None
    elif provider == "ollama" and getattr(args, "preset", None):
        preset = args.preset
        model = PRESETS[preset]
    elif env.get("JARVIS_MODEL", "").strip():
        model = env["JARVIS_MODEL"].strip()
        preset = preset_for_model(model) if provider == "ollama" else None
    elif saved_model:
        model = saved_model
        preset = preset_for_model(model) if provider == "ollama" else None
    elif provider == "ollama":
        preset = (env.get("JARVIS_PRESET") or "fast").strip().lower()
        if preset not in PRESETS:
            warning = f"Unknown JARVIS_PRESET {preset!r}. Using fast ({PRESETS['fast']})."
            preset = "fast"
        model = PRESETS[preset]
    else:
        model = cloud_defaults.get(provider, "")

    if args.timeout is not None:
        timeout = float(args.timeout)
    elif env.get("JARVIS_TIMEOUT", "").strip():
        timeout = env_number(env, "JARVIS_TIMEOUT", 180.0, float)
    elif provider == "ollama":
        timeout = float(PRESET_TIMEOUT.get(preset, 180))
    else:
        timeout = 120.0
    timeout = max(10.0, timeout)

    img_width = env_number(env, "JARVIS_IMG_WIDTH", 1024, int)
    img_width = max(480, min(1600, int(img_width)))
    max_steps = args.max_steps if args.max_steps is not None else env_number(env, "JARVIS_MAX_STEPS", 25, int)
    max_steps = max(1, min(100, int(max_steps)))
    retries = env_number(env, "JARVIS_JSON_RETRIES", JSON_RETRIES_DEFAULT, int)
    retries = max(0, min(5, int(retries)))
    num_ctx = env_number(env, "JARVIS_NUM_CTX", 8192, int)
    num_ctx = max(2048, min(32768, int(num_ctx)))

    class Config:
        pass

    cfg = Config()
    cfg.provider = provider
    cfg.model = model
    cfg.preset = preset
    cfg.api_key = None  # None: providers.py reads the saved key or JARVIS_API_KEY
    cfg.timeout = timeout
    cfg.safe = bool(args.safe) or env_flag(env.get("JARVIS_SAFE"))
    cfg.max_steps = max_steps
    cfg.step_delay = env_number(env, "JARVIS_STEP_DELAY", 1.0, float)
    cfg.step_delay = max(0.0, min(10.0, float(cfg.step_delay)))
    cfg.img_width = img_width
    cfg.json_retries = retries
    cfg.num_ctx = num_ctx
    saved_base = str(prefs.get("base_url") or "").strip()
    cfg.ollama_url = (env.get("OLLAMA_URL") or (saved_base if provider == "ollama" else "") or OLLAMA_URL_DEFAULT).rstrip("/")
    if provider == "ollama":
        cfg.base_url = cfg.ollama_url
    else:
        cfg.base_url = (env.get("JARVIS_BASE_URL") or saved_base).rstrip("/")
    cfg.warning = warning
    return cfg


def requirements_path():
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "requirements.txt")


def load_runtime():
    """Import the libraries that actually move the mouse. Point at requirements.txt if one is missing."""
    global pyautogui, pyperclip, requests, Image, providers
    missing = []
    modules = (
        ("requests", "requests", "requests"),
        ("pyperclip", "pyperclip", "pyperclip"),
        ("PIL.Image", "Pillow", "Image"),
        ("pyautogui", "pyautogui", "pyautogui"),
    )
    loaded = {}
    for module_name, pip_name, slot in modules:
        try:
            loaded[slot] = __import__(module_name, fromlist=["*"])
        except ImportError:
            missing.append(pip_name)
    if not missing:
        requests = loaded["requests"]
        pyperclip = loaded["pyperclip"]
        Image = loaded["Image"]
        pyautogui = loaded["pyautogui"]
    if missing:
        print("Missing Python packages: " + ", ".join(missing), file=sys.stderr)
        print("Install them with:", file=sys.stderr)
        print(f"    pip install -r {requirements_path()}", file=sys.stderr)
        sys.exit(1)
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    import providers as _providers
    providers = _providers
    pyautogui.FAILSAFE = True  # mouse in a screen corner aborts the current action
    pyautogui.PAUSE = 0.15


# ---------- reply parsing ----------

def _strip_fences(text):
    text = text.replace("﻿", "").strip()
    text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.I)
    text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _json_objects(text):
    """Yield a JSON object decoded from the text, including one wrapped in extra words."""
    decoder = json.JSONDecoder()
    start = text.find("{")
    if start != -1:
        try:
            obj, _end = decoder.raw_decode(text[start:])
            yield obj
            return
        except json.JSONDecodeError:
            pass
    try:
        yield json.loads(text)
    except json.JSONDecodeError:
        return


def _fold_args(obj):
    args = obj.get("args")
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except json.JSONDecodeError:
            args = {}
    if not isinstance(args, dict):
        args = {}
    for key in ("x", "y", "text", "key", "keys", "name", "url", "amount", "seconds", "message"):
        if key in obj and key not in args:
            args[key] = obj[key]
    if isinstance(args.get("keys"), str):
        args["keys"] = [part for part in re.split(r"[+, ]+", args["keys"]) if part]
    amount = args.get("amount")
    if isinstance(amount, str):
        word = amount.strip().lower()
        if word == "down":
            args["amount"] = -500
        elif word == "up":
            args["amount"] = 500
    return args


def parse(text):
    """Turn a model reply into one action dict, or None when it is not JSON."""
    if not isinstance(text, str) or not text.strip():
        return None
    for obj in _json_objects(_strip_fences(text)):
        if isinstance(obj, list) and obj:
            obj = obj[0]
        if not isinstance(obj, dict):
            continue
        action = obj.get("action", obj.get("name"))
        if not isinstance(action, str):
            continue
        action = action.strip().lower().replace("-", "_").replace(" ", "_")
        action = ACTION_ALIASES.get(action, action)
        args = _fold_args(obj)
        if action == "open_url" and "url" not in args:
            for key in ("address", "link", "website", "site", "name", "text"):
                if isinstance(obj.get(key), str) or isinstance(args.get(key), str):
                    args["url"] = args.get(key) if isinstance(args.get(key), str) else obj[key]
                    break
        return {
            "thought": str(obj.get("thought") or obj.get("reason") or ""),
            "action": action,
            "args": args,
        }
    return None


def _is_number(value):
    try:
        float(value)
        return True
    except (TypeError, ValueError):
        return False


def rejection_reason(data, img_w, img_h):
    """None when the reply is one known action with usable arguments."""
    if not isinstance(data, dict):
        return "reply was not a JSON object"
    action = data.get("action")
    args = data.get("args")
    if action not in ACTIONS:
        return f"unknown action {action!r}"
    if not isinstance(args, dict):
        return "args must be an object"
    for key in ACTIONS[action]:
        if key not in args:
            return f"{action} needs {key!r}"
    if action in CLICK_ACTIONS:
        if not (_is_number(args.get("x")) and _is_number(args.get("y"))):
            return "click coordinates must be numbers"
        x, y = float(args["x"]), float(args["y"])
        if img_w and img_h and not (0 <= x <= img_w and 0 <= y <= img_h):
            return f"coordinates ({x:g}, {y:g}) are outside the {img_w}x{img_h} screenshot"
    if action == "type" and str(args.get("text", "")).strip() == "":
        return "type needs non-empty text"
    if action == "press" and not str(args.get("key", "")).strip():
        return "press needs a key"
    if action == "hotkey":
        keys = args.get("keys")
        if not isinstance(keys, (list, tuple)) or not [k for k in keys if str(k).strip()]:
            return "hotkey needs a list of keys"
    if action in ("open_app", "close_app") and not str(args.get("name", "")).strip():
        return f"{action} needs a name"
    if action == "open_url":
        try:
            normalize_url(args.get("url"))
        except ValueError as exc:
            return str(exc)
    if action == "scroll" and not _is_number(args.get("amount")):
        return "scroll amount must be a number"
    if action == "wait" and "seconds" in args and not _is_number(args.get("seconds")):
        return "wait seconds must be a number"
    return None


def attempt_decision(raw, attempt, retries, img_w, img_h):
    """Classify one model reply.

    Returns ("ok", data), ("retry", reason), or ("stop", reason).
    Retries are outside the step budget: only "ok" advances a step.
    `attempt` is 1-based. `retries` is how many extra tries follow the first.
    """
    data = parse(raw)
    reason = rejection_reason(data, img_w, img_h)
    if reason is None:
        return "ok", data
    if attempt <= retries:
        return "retry", reason
    return "stop", reason


# ---------- screen geometry ----------

def _aspect_gap(bw, bh, sw, sh):
    if bw <= 0 or bh <= 0 or sw <= 0 or sh <= 0:
        return 1.0
    sx = bw / sw
    sy = bh / sh
    return abs(sx - sy) / max(sx, sy)


def choose_bounds(bitmap_w, bitmap_h, candidates):
    """Pick the click-space rectangle that best matches a screenshot bitmap.

    A Retina or DPI-scaled grab is a uniform multiple of the click space.
    A second monitor makes the primary display's size the wrong rectangle:
    its X and Y scales disagree, and clicks land short of the real screen.
    """
    best = None
    best_score = None
    for cand in candidates:
        if not cand or len(cand) != 4:
            continue
        ox, oy, w, h = cand
        if w <= 0 or h <= 0:
            continue
        sx = bitmap_w / w
        sy = bitmap_h / h
        uniform_penalty = abs(sx - sy) / max(sx, sy, 1e-9)
        scale = (sx + sy) / 2.0
        nice = min(abs(scale - n) for n in (1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3))
        score = uniform_penalty * 10 + nice
        if best_score is None or score < best_score:
            best_score = score
            best = (int(ox), int(oy), int(w), int(h))
    if best is None:
        return 0, 0, int(bitmap_w), int(bitmap_h)
    return best


def map_click(x, y, img_w, img_h, bounds):
    """Map a point in the resized screenshot to a real click coordinate."""
    ox, oy, sw, sh = bounds
    px = ox + float(x) * (sw / float(img_w))
    py = oy + float(y) * (sh / float(img_h))
    return int(round(px)), int(round(py))


def on_screen(x, y, bounds, margin=4):
    ox, oy, sw, sh = bounds
    return (ox - margin) <= x <= (ox + sw + margin) and (oy - margin) <= y <= (oy + sh + margin)


def _windows_virtual_screen():
    if OS != "Windows":
        return None
    try:
        import ctypes
        user32 = ctypes.windll.user32
        return (
            int(user32.GetSystemMetrics(76)),  # SM_XVIRTUALSCREEN
            int(user32.GetSystemMetrics(77)),  # SM_YVIRTUALSCREEN
            int(user32.GetSystemMetrics(78)),  # SM_CXVIRTUALSCREEN
            int(user32.GetSystemMetrics(79)),  # SM_CYVIRTUALSCREEN
        )
    except Exception:
        return None


def _x11_virtual_screen():
    if OS != "Linux" or not shutil.which("xrandr"):
        return None
    try:
        out = subprocess.run(
            ["xrandr", "--current"],
            capture_output=True, text=True, timeout=3,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    size = re.search(r"current\s+(\d+)\s*x\s*(\d+)", out.stdout or "")
    if not size:
        return None
    xs, ys = [], []
    for line in (out.stdout or "").splitlines():
        placed = re.search(r"connected(?: primary)?\s+\d+x\d+\+(-?\d+)\+(-?\d+)", line)
        if placed:
            xs.append(int(placed.group(1)))
            ys.append(int(placed.group(2)))
    return (min(xs) if xs else 0, min(ys) if ys else 0, int(size.group(1)), int(size.group(2)))


def _tk_virtual_screen():
    try:
        import tkinter as tk
        root = tk.Tk()
        root.withdraw()
        bounds = (
            int(root.winfo_vrootx()),
            int(root.winfo_vrooty()),
            int(root.winfo_vrootwidth()),
            int(root.winfo_vrootheight()),
        )
        root.destroy()
        if bounds[2] > 0 and bounds[3] > 0:
            return bounds
    except Exception:
        return None
    return None


def bounds_candidates():
    found = []
    for cand in (_windows_virtual_screen(), _x11_virtual_screen(), _tk_virtual_screen()):
        if cand and cand[2] > 0 and cand[3] > 0:
            found.append(cand)
    if pyautogui is not None:
        try:
            w, h = pyautogui.size()
            found.append((0, 0, int(w), int(h)))
        except Exception:
            pass
    # Drop duplicates while keeping order.
    unique = []
    for cand in found:
        if cand not in unique:
            unique.append(cand)
    return unique


_WARNED = set()


def warn_once(key, message):
    if key in _WARNED:
        return
    _WARNED.add(key)
    print(message, flush=True)


def screenshot():
    shot = pyautogui.screenshot()
    if shot.mode != "RGB":
        shot = shot.convert("RGB")
    bw, bh = shot.size
    if bw <= 0 or bh <= 0:
        raise RuntimeError("screenshot was empty")
    bounds = choose_bounds(bw, bh, bounds_candidates())
    if _aspect_gap(bw, bh, bounds[2], bounds[3]) > 0.08:
        warn_once(
            "aspect",
            f"     note: screenshot is {bw}x{bh}px and the click space is "
            f"{bounds[2]}x{bounds[3]} at ({bounds[0]},{bounds[1]}). "
            "X and Y are scaled separately so a corner still maps to a corner.",
        )
    img_w = bw if bw <= CFG.img_width else CFG.img_width
    img_h = max(1, int(round(bh * (img_w / float(bw)))))
    view = shot
    if (img_w, img_h) != (bw, bh):
        resample = getattr(Image, "Resampling", Image).LANCZOS
        view = shot.resize((img_w, img_h), resample)
    buf = io.BytesIO()
    if getattr(CFG, "provider", "ollama") == "ollama":
        view.save(buf, format="PNG")
    else:
        # Cloud models: JPEG uploads several times faster and reads just as well.
        view.save(buf, format="JPEG", quality=85)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return encoded, img_w, img_h, bounds


def screenshot_mime():
    return "image/png" if getattr(CFG, "provider", "ollama") == "ollama" else "image/jpeg"


# ---------- naming ----------

def process_basename(name):
    base = os.path.basename(str(name or "")).strip().lower()
    if base.endswith(".exe"):
        base = base[:-4]
    return base


def names_overlap(process_name, query):
    """True when a process name is a reasonable match for what the user typed."""
    base = process_basename(process_name)
    needle = process_basename(query)
    if not base or len(needle) < 2:
        return False
    if base == needle:
        return True
    if len(needle) >= 4 and needle in base:
        return True
    if len(base) >= 4 and re.search(rf"(^|[^a-z0-9]){re.escape(base)}([^a-z0-9]|$)", needle):
        return True
    return False


def is_protected_process(name):
    base = process_basename(name)
    return base in PROTECTED_PROCESSES or base.startswith("python")


def classify_processes(processes, query, own_pid):
    """Split (pid, name) rows into closeable matches and protected matches."""
    matched, protected = [], []
    for pid, name in processes:
        try:
            pid = int(pid)
        except (TypeError, ValueError):
            continue
        if pid == own_pid:
            continue
        if not names_overlap(name, query):
            continue
        if is_protected_process(name):
            protected.append(process_basename(name))
        else:
            matched.append((pid, name))
    return matched, protected


def normalize_key(key, os_name=None):
    os_name = OS if os_name is None else os_name
    aliases = {
        "control": "ctrl",
        "ctl": "ctrl",
        "cmd": "command",
        "windows": "win",
        "super": "win",
        "meta": "win",
        "escape": "esc",
        "return": "enter",
        "del": "delete",
        "spacebar": "space",
        "arrowup": "up",
        "arrowdown": "down",
        "arrowleft": "left",
        "arrowright": "right",
    }
    name = aliases.get(str(key).strip().lower(), str(key).strip().lower())
    if os_name == "Darwin" and name == "ctrl":
        return "command"
    if os_name != "Darwin" and name == "command":
        return "ctrl"
    return name


def hotkey_keys(args, os_name=None):
    keys = args.get("keys") if isinstance(args, dict) else args
    if isinstance(keys, str):
        keys = re.split(r"[+, ]+", keys)
    return [normalize_key(k, os_name) for k in keys or [] if str(k).strip()]


# ---------- closing apps ----------

def _no_window_kwargs():
    if OS == "Windows":
        flag = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        if flag:
            return {"creationflags": flag}
    return {}


def matching_processes(query):
    """Return (matched, protected, available). available is False when psutil is missing."""
    try:
        import psutil
    except ImportError:
        return [], [], False
    rows = []
    for proc in psutil.process_iter(["pid", "name"]):
        try:
            rows.append((proc.info.get("pid"), proc.info.get("name") or ""))
        except (psutil.Error, KeyError, AttributeError):
            continue
    matched, protected = classify_processes(rows, query, os.getpid())
    return matched, protected, True


def terminate_processes(pairs):
    try:
        import psutil
    except ImportError:
        return []
    closed = []
    procs = []
    for pid, name in pairs:
        try:
            proc = psutil.Process(pid)
            proc.terminate()
            procs.append(proc)
            closed.append(f"{process_basename(name)} ({pid})")
        except (psutil.Error, OSError):
            continue
    if procs:
        psutil.wait_procs(procs, timeout=1.5)
    return closed


def close_windows_by_title(query):
    needle = str(query or "").strip().lower()
    if len(needle) < 3:
        return []
    try:
        import pygetwindow as gw
    except ImportError:
        return []
    try:
        windows = gw.getAllWindows()
    except Exception:
        return []
    closed = []
    seen = set()
    for win in windows:
        title = str(getattr(win, "title", "") or "").strip()
        key = title.lower()
        if not title or key in seen or key in SKIP_WINDOW_TITLES:
            continue
        if needle not in key:
            continue
        try:
            win.close()
        except Exception:
            continue
        seen.add(key)
        closed.append(title)
    return closed


def _tasklist_images():
    try:
        out = subprocess.run(
            ["tasklist", "/FO", "CSV", "/NH"],
            capture_output=True, text=True, timeout=15, encoding="utf-8", errors="replace",
            **_no_window_kwargs(),
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    images = []
    for line in (out.stdout or "").splitlines():
        line = line.strip()
        if not line.startswith('"'):
            continue
        try:
            row = next(csv.reader([line]))
        except (csv.Error, StopIteration):
            continue
        if row and row[0]:
            images.append(row[0])
    return images


def _windows_taskkill(query):
    images = []
    protected = []
    for image in _tasklist_images():
        if not names_overlap(image, query):
            continue
        if is_protected_process(image):
            protected.append(process_basename(image))
            continue
        if image.lower() not in {img.lower() for img in images}:
            images.append(image)
    stopped = []
    for image in images:
        try:
            result = subprocess.run(
                ["taskkill", "/IM", image],
                capture_output=True, text=True, timeout=15,
                **_no_window_kwargs(),
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode == 0:
            stopped.append(image)
    return stopped, protected


def _applescript_string(value):
    return str(value).replace("\\", "\\\\").replace('"', '\\"')


def _macos_quit(name):
    script = f'tell application "{_applescript_string(name)}" to quit'
    try:
        result = subprocess.run(
            ["osascript", "-e", script],
            capture_output=True, text=True, timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"could not quit {name}: {exc}"
    if result.returncode == 0:
        return f"asked {name} to quit"
    detail = (result.stderr or result.stdout or "").strip()
    return f"could not quit {name}" + (f": {detail}" if detail else "")


def _linux_wmctrl(query):
    if not shutil.which("wmctrl"):
        return []
    needle = str(query).strip().lower()
    if len(needle) < 3:
        return []
    try:
        listed = subprocess.run(["wmctrl", "-lx"], capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return []
    closed = []
    for line in (listed.stdout or "").splitlines():
        parts = line.split(None, 4)
        if len(parts) < 5:
            continue
        wid, klass, title = parts[0], parts[2], parts[4]
        if needle in title.lower() or needle in klass.lower():
            subprocess.run(["wmctrl", "-ic", wid], capture_output=True, timeout=5)
            closed.append(title.strip() or klass)
    return closed


def _linux_pkill(query):
    if not shutil.which("pkill"):
        return False
    needle = process_basename(query)
    if len(needle) < 2 or is_protected_process(needle):
        return False
    try:
        result = subprocess.run(["pkill", "-i", "-x", needle], capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def close_app(name):
    """Quit an app by process name or window title. Never guesses '<name>.exe' alone."""
    name = str(name or "").strip()
    if not name or any(ch in name for ch in "\n\r"):
        return "no app name was given"
    if is_protected_process(name):
        return f"refusing to close {name!r} (protected process)"

    notes = []
    matched, protected, psutil_ok = matching_processes(name)
    if matched:
        stopped = terminate_processes(matched)
        if stopped:
            notes.append("stopped " + ", ".join(stopped[:6]))
    if protected and not notes:
        unique = sorted(set(protected))
        notes.append("left protected processes alone (" + ", ".join(unique[:4]) + ")")

    if not any(note.startswith("stopped") for note in notes):
        titles = close_windows_by_title(name)
        if titles:
            notes.append("closed window " + "; ".join(titles[:3]))

    if not any(note.startswith("stopped") or note.startswith("closed") for note in notes):
        if OS == "Windows":
            stopped, also_protected = _windows_taskkill(name)
            if stopped:
                notes.append("asked Windows to close " + ", ".join(stopped[:4]))
            elif also_protected and not protected:
                notes.append("left protected processes alone (" + ", ".join(sorted(set(also_protected))[:4]) + ")")
        elif OS == "Darwin":
            notes.append(_macos_quit(name))
        else:
            titles = _linux_wmctrl(name)
            if titles:
                notes.append("closed window " + "; ".join(titles[:3]))
            elif _linux_pkill(name):
                notes.append(f"signaled {process_basename(name)} to quit")

    if not notes:
        extra = ""
        if not psutil_ok:
            extra = f" Install psutil for process matching: pip install -r {requirements_path()}"
        return f"could not find a running app matching {name!r}.{extra}"
    time.sleep(0.8)
    return "; ".join(notes)


# ---------- opening apps ----------

def parse_desktop_file(text):
    name = None
    exec_line = None
    no_display = False
    in_entry = False
    seen_section = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("["):
            seen_section = True
            in_entry = line.lower() == "[desktop entry]"
            continue
        if seen_section and not in_entry:
            continue
        if line.startswith("Name[") or line.startswith("GenericName"):
            continue
        if line.startswith("Name=") and name is None:
            name = line.split("=", 1)[1].strip()
        elif line.startswith("Exec=") and exec_line is None:
            exec_line = line.split("=", 1)[1].strip()
        elif line.lower().startswith("nodisplay="):
            no_display = line.split("=", 1)[1].strip().lower() == "true"
    return name, exec_line, no_display


def desktop_exec_argv(exec_line):
    if not exec_line:
        return []
    cleaned = re.sub(r"%[a-zA-Z]", "", exec_line).replace("%%", "%").strip()
    try:
        parts = shlex.split(cleaned, posix=True)
    except ValueError:
        parts = cleaned.split()
    return [part for part in parts if part]


def score_desktop(query, filename, app_name):
    wanted = re.sub(r"\s+", " ", str(query or "").strip().lower())
    if not wanted:
        return 0
    stem = os.path.splitext(os.path.basename(filename))[0].lower()
    stem_tail = stem.split(".")[-1]
    label = (app_name or "").strip().lower()
    if wanted in {label, stem, stem_tail}:
        return 100
    compact = re.sub(r"[^a-z0-9]+", "", wanted)
    if compact and compact in {
        re.sub(r"[^a-z0-9]+", "", stem),
        re.sub(r"[^a-z0-9]+", "", label),
    }:
        return 90
    if label.startswith(wanted) or stem_tail == wanted:
        return 80
    if len(wanted) >= 3 and (wanted in label or wanted in stem):
        return 60
    return 0


def desktop_dirs():
    dirs = []
    data_home = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    dirs.append(os.path.join(data_home, "applications"))
    data_dirs = os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share"
    for entry in data_dirs.split(":"):
        if entry:
            dirs.append(os.path.join(entry, "applications"))
    dirs.extend([
        os.path.expanduser("~/.local/share/flatpak/exports/share/applications"),
        "/var/lib/flatpak/exports/share/applications",
        "/var/lib/snapd/desktop/applications",
    ])
    unique = []
    for path in dirs:
        if path not in unique:
            unique.append(path)
    return unique


def find_desktop_entry(query, dirs=None):
    best = None
    for folder in dirs if dirs is not None else desktop_dirs():
        if not os.path.isdir(folder):
            continue
        try:
            names = os.listdir(folder)
        except OSError:
            continue
        for filename in names:
            if not filename.endswith(".desktop"):
                continue
            path = os.path.join(folder, filename)
            try:
                with open(path, encoding="utf-8", errors="replace") as handle:
                    text = handle.read(8192)
            except OSError:
                continue
            app_name, exec_line, no_display = parse_desktop_file(text)
            if no_display:
                continue
            score = score_desktop(query, filename, app_name)
            if score <= 0:
                continue
            row = {"path": path, "name": app_name or filename, "exec": exec_line, "score": score}
            if best is None or row["score"] > best["score"]:
                best = row
    return best


def launch_desktop(entry):
    path = entry.get("path")
    if path and shutil.which("gio"):
        try:
            result = subprocess.run(
                ["gio", "launch", path],
                capture_output=True, text=True, timeout=15,
            )
            if result.returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            pass
    if path and shutil.which("gtk-launch"):
        try:
            result = subprocess.run(
                ["gtk-launch", os.path.basename(path)],
                capture_output=True, text=True, timeout=15,
            )
            if result.returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            pass
    argv = desktop_exec_argv(entry.get("exec"))
    if not argv:
        return False
    try:
        subprocess.Popen(
            argv,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        return True
    except OSError:
        return False


def command_candidates(name):
    raw = str(name or "").strip()
    lowered = re.sub(r"\s+", " ", raw.lower())
    slugged = lowered.replace(" ", "-")
    compact = lowered.replace(" ", "")
    found = []
    for cand in (raw, lowered, slugged, compact):
        if cand and cand not in found and " " not in cand:
            found.append(cand)
    return found


def _spawn(argv):
    subprocess.Popen(
        argv,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=(OS != "Windows"),
        **_no_window_kwargs(),
    )


def _windows_start_apps():
    script = (
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "Get-StartApps | ForEach-Object { $_.Name + \"`t\" + $_.AppID }"
    )
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True, text=True, timeout=25, encoding="utf-8", errors="replace",
            **_no_window_kwargs(),
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    apps = []
    for line in (out.stdout or "").splitlines():
        if "\t" not in line:
            continue
        app_name, app_id = line.split("\t", 1)
        app_name, app_id = app_name.strip(), app_id.strip()
        if app_name and app_id:
            apps.append({"name": app_name, "id": app_id})
    return apps


def _best_start_app(apps, query):
    wanted = str(query or "").strip().lower()
    if not wanted:
        return None
    exact, prefix, partial = [], [], []
    for app in apps:
        label = app["name"].lower()
        if label == wanted:
            exact.append(app)
        elif label.startswith(wanted) or (wanted.startswith(label) and len(label) >= 4):
            prefix.append(app)
        elif len(wanted) >= 3 and (wanted in label or label in wanted):
            partial.append(app)
    for group in (exact, prefix, partial):
        if group:
            return group[0]
    return None


def open_via_start_menu(name):
    if CFG.safe and not confirm(f"type {name!r} into the Start menu and press Enter"):
        return "user declined opening via the Start menu"
    pyautogui.press("win")
    time.sleep(0.6)
    paste(name)
    time.sleep(0.8)
    pyautogui.press("enter")
    return f"searched the Start menu for {name}"


def open_app(name):
    name = str(name or "").strip()
    if not name or any(ch in name for ch in "\n\r"):
        return "no app name was given"
    try:
        result = _open_app(name)
    except Exception as exc:
        if exc.__class__.__name__ == "FailSafeException":
            raise
        return f"could not open {name}: {exc}"
    if result.startswith(("could not", "user declined", "no app")):
        return result
    time.sleep(OPEN_WAIT)
    return result


def _open_app(name):
    if OS == "Darwin":
        result = subprocess.run(["open", "-a", name], capture_output=True, text=True, timeout=20)
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "").strip()
            return f"could not open {name}" + (f": {detail}" if detail else "")
        return f"opened {name}"
    if OS == "Windows":
        match = _best_start_app(_windows_start_apps(), name)
        if match:
            _spawn(["explorer.exe", "shell:AppsFolder\\" + match["id"]])
            return f"opened {match['name']}"
        return open_via_start_menu(name)
    entry = find_desktop_entry(name)
    if entry and entry["score"] >= 80 and launch_desktop(entry):
        return f"launched {entry['name']}"
    for cand in command_candidates(name):
        path = shutil.which(cand)
        if path:
            _spawn([path])
            return f"launched {cand}"
    if entry and launch_desktop(entry):
        return f"launched {entry['name']}"
    return (
        f"could not find an app named {name!r}. "
        "Use the command name (firefox) or the name shown in the app menu."
    )


def normalize_url(url):
    """A web address the browser may open. Adds https:// and refuses file:, data: and the like."""
    text = str(url or "").strip().strip("<>\"'")
    if not text:
        raise ValueError("open_url needs a url")
    if any(ch.isspace() for ch in text):
        raise ValueError(f"{text!r} is not a web address (it has spaces)")
    if "://" not in text:
        scheme = re.match(r"([A-Za-z][A-Za-z0-9+.-]*):(?!\d)", text)
        if scheme:
            raise ValueError(f"only http and https addresses can be opened, not {url!r}")
        text = "https://" + text
    parsed = urlparse(text)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"only http and https addresses can be opened, not {url!r}")
    return text


def open_url(url):
    target = normalize_url(url)
    if not webbrowser.open(target):
        return f"ERROR: no web browser opened {target}"
    time.sleep(OPEN_WAIT)
    return f"opened {target} in the default browser"


# ---------- hands ----------

def paste(text):
    """Put text in the focused field. Paste handles any character; typing is the fallback."""
    modifier = "command" if OS == "Darwin" else "ctrl"
    try:
        pyperclip.copy(text)
        pyautogui.hotkey(modifier, "v")
        return
    except Exception as exc:
        if exc.__class__.__name__ == "FailSafeException":
            raise
        if all(32 <= ord(ch) < 127 or ch in "\n\t" for ch in text):
            pyautogui.write(text, interval=0.01)
            return
        raise RuntimeError(
            f"clipboard paste failed ({exc}). On Linux, install xclip or xsel."
        ) from exc


def confirm(description):
    """Ask y/n. Anything other than y/yes — including an empty Enter — skips the action."""
    print(f"     [safe] {description}", flush=True)
    if CONFIRM_HOOK is not None:
        return bool(CONFIRM_HOOK(description))
    if not sys.stdin.isatty():
        print("     [safe] there is no terminal to answer in, so this action was skipped", flush=True)
        return False
    try:
        answer = input("     Run it? [y/N] ")
    except EOFError:
        print(flush=True)
        return False
    except KeyboardInterrupt:
        print(flush=True)
        raise
    return answer.strip().lower() in {"y", "yes"}


def describe_action(action, args, img_w, img_h, bounds):
    if action in CLICK_ACTIONS:
        x, y = map_click(args["x"], args["y"], img_w, img_h, bounds)
        return f"{action.replace('_', ' ')} at screen ({x}, {y})"
    if action == "type":
        text = str(args.get("text", ""))
        preview = text if len(text) <= 80 else text[:77] + "..."
        return f"type {preview!r}"
    if action == "press":
        return f"press {normalize_key(args.get('key'))}"
    if action == "hotkey":
        return "hotkey " + "+".join(hotkey_keys(args))
    if action == "open_url":
        return f"open {normalize_url(args.get('url'))} in the browser"
    return action


def execute(action, args, img_w, img_h, bounds):
    if action == "open_app":
        return open_app(args["name"])
    if action == "close_app":
        return close_app(args["name"])
    if action == "open_url":
        return open_url(args["url"])
    if action in CLICK_ACTIONS:
        x, y = map_click(args["x"], args["y"], img_w, img_h, bounds)
        if not on_screen(x, y, bounds):
            return f"ERROR: ({x}, {y}) is outside the screen"
        if action == "click":
            pyautogui.click(x, y)
        elif action == "double_click":
            pyautogui.doubleClick(x, y)
        else:
            pyautogui.rightClick(x, y)
        return f"{action} at ({x}, {y})"
    if action == "type":
        paste(str(args["text"]))
        return f"typed {args['text']!r}"
    if action == "press":
        pyautogui.press(normalize_key(args["key"]))
        return f"pressed {normalize_key(args['key'])}"
    if action == "hotkey":
        keys = hotkey_keys(args)
        pyautogui.hotkey(*keys)
        return "hotkey " + "+".join(keys)
    if action == "scroll":
        amount = int(float(args["amount"]))
        amount = max(-3000, min(3000, amount))
        pyautogui.scroll(amount)
        return f"scrolled {amount}"
    if action == "wait":
        seconds = float(args.get("seconds", 1))
        seconds = max(0.0, min(30.0, seconds))
        STOP.wait(seconds)
        return f"waited {seconds:g}s"
    return f"unknown action {action!r}"


# ---------- model ----------

def _status_ticker(model, timeout_s, local=True):
    stop = threading.Event()
    every = 5 if local else 10

    def run():
        while not stop.wait(every):
            if stop.is_set():
                return
            elapsed = int(time.monotonic() - started)
            why = f"{model} on a CPU with no GPU — this wait is normal" if local else model
            print(f"     still thinking... {elapsed}s / {int(timeout_s)}s ({why})", flush=True)

    started = time.monotonic()
    threading.Thread(target=run, daemon=True).start()
    return stop


def provider_label():
    if providers is not None and CFG.provider in providers.PROVIDERS:
        return providers.PROVIDERS[CFG.provider]["label"]
    return CFG.provider


def ask_model(goal, history, img_b64, width, height, correction=None):
    recent = history[-8:]
    hist = "\n".join(f"{i + 1}. {line}" for i, line in enumerate(recent)) or "(none yet)"
    system = SYSTEM_PROMPT.replace("{w}", str(width)).replace("{h}", str(height))
    user = f"Goal: {goal}\n\nActions so far:\n{hist}\n\nWhat is the next action?"
    if correction:
        user += "\n\nYour previous reply was rejected: " + correction
        user += " Reply with one JSON object only."
    local = CFG.provider == "ollama"
    if local:
        print(
            f"     thinking with {CFG.model} — timeout {CFG.timeout:.0f}s. "
            "A CPU-only PC can take a little while.",
            flush=True,
        )
    else:
        print(f"     thinking with {CFG.model} ({provider_label()})", flush=True)
    stop = _status_ticker(CFG.model, CFG.timeout, local)
    started = time.monotonic()
    try:
        text = providers.chat(CFG, system, user, img_b64, screenshot_mime())
        print(f"     model replied in {time.monotonic() - started:.0f}s", flush=True)
        return text
    finally:
        stop.set()


def model_present(installed, model):
    wanted = model.strip().lower()
    for name in installed:
        have = str(name).strip().lower()
        if have == wanted or have == wanted + ":latest":
            return True
        if ":" not in wanted and have.split(":", 1)[0] == wanted:
            return True
    return False


def check_ollama():
    try:
        response = requests.get(f"{CFG.ollama_url}/api/tags", timeout=3)
        response.raise_for_status()
    except requests.ConnectionError:
        print(f"Warning: can't reach Ollama at {CFG.ollama_url}. Start the Ollama app and try again.")
        return
    except requests.RequestException as exc:
        print(f"Warning: Ollama at {CFG.ollama_url} did not answer ({exc}).")
        return
    try:
        installed = [
            item.get("name", "")
            for item in (response.json().get("models") or [])
            if isinstance(item, dict)
        ]
    except ValueError:
        return
    if installed and not model_present(installed, CFG.model):
        print(f"Warning: {CFG.model} is not pulled yet. Run:  ollama pull {CFG.model}")


def check_provider():
    """Warn early about a missing key, sign-in, or model. Never stops Jarvis."""
    if CFG.provider == "ollama":
        check_ollama()
        return
    label = provider_label()
    try:
        connected = providers.is_connected(CFG.provider)
    except Exception:
        connected = True
    if not connected:
        if CFG.provider == "chatgpt":
            print(f"Warning: not signed in to {label}. Open the Jarvis app > AI provider > Sign in with ChatGPT.")
        else:
            print(f"Warning: no key saved for {label}. Add it in the Jarvis app (AI provider tab) "
                  "or set JARVIS_API_KEY.")
    if not CFG.model:
        print(f"Warning: pick a model for {label}:  --model <name>  (or in the Jarvis app)")


def _http_hint(exc):
    response = getattr(exc, "response", None)
    status = getattr(response, "status_code", None)
    detail = ""
    if response is not None:
        try:
            body = response.json()
            if isinstance(body, dict) and body.get("error"):
                detail = str(body["error"])
        except ValueError:
            detail = (response.text or "")[:300]
    if status == 404 or "not found" in detail.lower():
        return f"Ollama does not have {CFG.model}. Run:  ollama pull {CFG.model}"
    if "image" in detail.lower() and "support" in detail.lower():
        return f"{CFG.model} cannot read screenshots. Pick a vision model: python jarvis.py --list-presets"
    if detail:
        return f"Ollama error: {detail}"
    return f"Ollama error: {exc}"


def _compact(args):
    shown = {}
    for key, value in args.items():
        if isinstance(value, str) and len(value) > 80:
            shown[key] = value[:77] + "..."
        else:
            shown[key] = value
    return shown


def _failsafe(exc):
    return exc.__class__.__name__ == "FailSafeException"


# ---------- main loop ----------

class StopRequested(Exception):
    """The Stop button in the browser remote was pressed."""


def check_stop():
    if STOP.is_set():
        raise StopRequested()


def run_task(goal):
    STOP.clear()
    history = []
    print(f"\n[Jarvis] Goal: {goal}", flush=True)
    try:
        for step in range(1, CFG.max_steps + 1):
            check_stop()
            try:
                img, width, height, bounds = screenshot()
            except Exception as exc:
                if _failsafe(exc):
                    raise
                print(f"[Jarvis] Could not capture the screen ({exc}).")
                print("On Linux, use an X11 session. Wayland blocks this screenshot path. scrot or python3-xlib may be required.")
                return
            if step == 1 and CFG.provider == "ollama":
                print("     The first reply also loads the model, so it is the slow one.", flush=True)

            data = None
            correction = None
            for attempt in range(1, CFG.json_retries + 2):
                raw = ask_model(goal, history, img, width, height, correction)
                check_stop()
                decision, payload = attempt_decision(raw, attempt, CFG.json_retries, width, height)
                if decision == "ok":
                    data = payload
                    break
                snippet = (raw or "").strip().replace("\n", " ")
                if len(snippet) > 160:
                    snippet = snippet[:157] + "..."
                if decision == "retry":
                    print(
                        f"     not a valid action ({payload}). "
                        f"Retry {attempt}/{CFG.json_retries} does not use a step. Got: {snippet!r}",
                        flush=True,
                    )
                    correction = payload
                    continue
                print(
                    f"     still not a valid action after {attempt} tries ({payload}). "
                    "Stopping so a bad reply cannot use up the step budget.",
                    flush=True,
                )
                if snippet:
                    print(f"     last reply: {snippet!r}", flush=True)
                return

            action = data["action"]
            args = data.get("args") or {}
            thought = data.get("thought") or ""
            print(f"[{step}] {thought}\n     -> {action} {_compact(args)}", flush=True)

            if action == "done":
                print(f"[Jarvis] Done: {args.get('message', '')}")
                return
            if action == "fail":
                print(f"[Jarvis] Gave up: {args.get('message', '')}")
                return

            if action in CONFIRM_ACTIONS and CFG.safe:
                approved = confirm(_describe(action, args, width, height, bounds))
                check_stop()
                if not approved:
                    result = "user declined this action; choose a different one"
                else:
                    result = _run_action(action, args, width, height, bounds)
            else:
                result = _run_action(action, args, width, height, bounds)

            print(f"     = {result}", flush=True)
            history.append(f"{action} {_compact(args)} -> {result}")
            if len(history) >= 4 and len(set(history[-4:])) == 1:
                print("[Jarvis] Stuck repeating the same action. Stopping.")
                return
            STOP.wait(CFG.step_delay)
        check_stop()
        print("[Jarvis] Hit the step limit. Stopping.")
    except StopRequested:
        print("[Jarvis] Stopped.")
        return
    except KeyboardInterrupt:
        print("\n[Jarvis] Stopped.")
        return
    except Exception as exc:
        if _failsafe(exc):
            print("[Jarvis] Aborted (mouse hit a screen corner).")
            return
        if providers is not None and isinstance(exc, providers.ProviderError):
            print(f"[Jarvis] {exc}")
            return
        if requests is not None and isinstance(exc, requests.Timeout):
            if CFG.provider == "ollama":
                print(
                    f"[Jarvis] {CFG.model} did not answer within {CFG.timeout:.0f}s. "
                    "On a CPU, switch to a lighter model:  python jarvis.py --preset tiny  "
                    "or allow longer:  --timeout 300"
                )
            else:
                print(
                    f"[Jarvis] {CFG.model} on {provider_label()} did not answer within "
                    f"{CFG.timeout:.0f}s. Try again, pick a faster model, or allow longer:  --timeout 300"
                )
            return
        if requests is not None and isinstance(exc, requests.ConnectionError):
            if CFG.provider == "ollama":
                print(f"[Jarvis] Can't reach Ollama at {CFG.ollama_url}. Is the Ollama app running?")
            else:
                print(f"[Jarvis] Can't reach {provider_label()}. Check the internet connection.")
            return
        if requests is not None and isinstance(exc, requests.HTTPError):
            print(f"[Jarvis] {_http_hint(exc)}")
            return
        raise


def _describe(action, args, width, height, bounds):
    try:
        return describe_action(action, args, width, height, bounds)
    except (KeyError, ValueError, TypeError):
        return f"{action} {_compact(args)}"


def _run_action(action, args, width, height, bounds):
    try:
        return execute(action, args, width, height, bounds)
    except (KeyError, ValueError, TypeError) as exc:
        return f"ERROR: bad arguments ({exc})"
    except Exception as exc:
        if _failsafe(exc):
            raise
        return f"ERROR: {exc}"


# ---------- remote: chat with Jarvis from a browser or a phone ----------

REMOTE_PORT_DEFAULT = 8765
REMOTE_MAX_GOAL = 2000
REMOTE_MAX_BODY = 64 * 1024
REMOTE_LOG_LINES = 1500
REMOTE_CONFIRM_TIMEOUT = 300
REMOTE_POLL_SECONDS = 20
_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{16,128}")


def remote_token_path():
    return os.path.join(os.path.expanduser("~"), ".jarvis-remote-token")


def load_remote_token(rotate=False, path=None):
    """The secret in the remote link. Kept between runs so a bookmark on the phone keeps working."""
    path = path or remote_token_path()
    if not rotate:
        try:
            with open(path, "r", encoding="ascii") as handle:
                saved = handle.read().strip()
            if _TOKEN_RE.fullmatch(saved):
                return saved
        except (OSError, UnicodeDecodeError):
            pass
    token = secrets.token_urlsafe(24)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as handle:
            handle.write(token + "\n")
    except OSError as exc:
        print(f"note: could not save the remote link ({exc}). It changes on the next start.")
    return token


def lan_addresses():
    """This PC's address on the local network. The UDP connect sends nothing."""
    found = []
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("10.255.255.255", 1))
        found.append(probe.getsockname()[0])
    except OSError:
        pass
    finally:
        probe.close()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.append(info[4][0])
    except OSError:
        pass
    unique = []
    for ip in found:
        if ip and not ip.startswith("127.") and not ip.startswith("0.") and ip not in unique:
            unique.append(ip)
    return unique


class RemoteControl:
    """What the browser sees: the printed log, whether a goal is running, and a pending y/n."""

    def __init__(self, token):
        self.token = token
        self.cond = threading.Condition()
        self.lines = []
        self.next_id = 1
        self.partial = ""
        self.version = 0
        self.busy = False
        self.goal = ""
        self.pending = None
        self.answer_value = None
        self.question_id = 0
        self.tasks = queue.Queue()
        self.screen_lock = threading.Lock()

    def check_token(self, given):
        given = str(given or "")
        return bool(given) and hmac.compare_digest(given.encode("utf-8"), self.token.encode("utf-8"))

    # Everything Jarvis prints arrives here, a piece at a time.
    def feed(self, text):
        if not text:
            return
        with self.cond:
            self.partial += text.replace("\r\n", "\n").replace("\r", "\n")
            while "\n" in self.partial:
                line, self.partial = self.partial.split("\n", 1)
                self.lines.append((self.next_id, line))
                self.next_id += 1
            if len(self.lines) > REMOTE_LOG_LINES:
                del self.lines[: len(self.lines) - REMOTE_LOG_LINES]
            self.cond.notify_all()

    def _changed(self):
        self.version += 1
        self.cond.notify_all()

    def state(self):
        with self.cond:
            return {
                "busy": self.busy,
                "goal": self.goal,
                "confirm": dict(self.pending) if self.pending else None,
                "model": getattr(CFG, "model", ""),
                "safe": bool(getattr(CFG, "safe", False)),
                "host": socket.gethostname(),
            }

    def events(self, after, version, wait):
        """Log lines newer than `after`. Waits up to `wait` seconds when nothing changed."""
        with self.cond:
            if wait > 0:
                self.cond.wait_for(
                    lambda: self.next_id - 1 > after or self.version != version,
                    timeout=wait,
                )
            lines = [{"id": lid, "text": text} for lid, text in self.lines if lid > after]
            return {"lines": lines, "last": self.next_id - 1, "v": self.version, "state": self.state()}

    def submit(self, goal):
        with self.cond:
            if self.busy:
                return False
            self.busy = True
            self.goal = goal
            self._changed()
        self.tasks.put(goal)
        return True

    def finish(self):
        with self.cond:
            self.busy = False
            self.goal = ""
            self.pending = None
            self._changed()

    def stop(self):
        STOP.set()
        with self.cond:
            self._changed()

    def ask(self, description):
        """CONFIRM_HOOK for --safe: show Yes / No in the browser and wait for a tap."""
        with self.cond:
            self.question_id += 1
            qid = self.question_id
            self.pending = {"id": qid, "text": description}
            self.answer_value = None
            self._changed()
            deadline = time.monotonic() + REMOTE_CONFIRM_TIMEOUT
            while self.answer_value is None and not STOP.is_set():
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                self.cond.wait(min(left, 1.0))
            answer = self.answer_value
            self.pending = None
            self._changed()
        if answer is None:
            print("     [safe] no answer, so this action was skipped", flush=True)
        else:
            print(f"     [safe] {'approved' if answer else 'declined'}", flush=True)
        return bool(answer)

    def answer(self, qid, approved):
        with self.cond:
            if not self.pending or self.pending.get("id") != qid:
                return False
            self.answer_value = bool(approved)
            self._changed()
            return True

    def screen_jpeg(self, width=960):
        with self.screen_lock:
            shot = pyautogui.screenshot()
        if shot.mode != "RGB":
            shot = shot.convert("RGB")
        if shot.size[0] > width:
            height = max(1, int(round(shot.size[1] * width / float(shot.size[0]))))
            shot = shot.resize((width, height), getattr(Image, "Resampling", Image).LANCZOS)
        buf = io.BytesIO()
        shot.save(buf, format="JPEG", quality=60)
        return buf.getvalue()


class _Tee:
    """Print to the terminal as before, and copy every line to the browser."""

    def __init__(self, stream, remote):
        self.stream = stream
        self.remote = remote

    def write(self, text):
        if self.stream is not None:
            try:
                self.stream.write(text)
            except Exception:
                pass
        self.remote.feed(text)
        return len(text)

    def flush(self):
        if self.stream is not None:
            try:
                self.stream.flush()
            except Exception:
                pass

    def isatty(self):
        return False

    def __getattr__(self, name):
        return getattr(self.stream, name)


class RemoteHandler(BaseHTTPRequestHandler):
    server_version = "Jarvis"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # keep the terminal for Jarvis
        return

    @property
    def remote(self):
        return self.server.remote

    def _send(self, status, body, content_type="application/json; charset=utf-8", extra=None):
        data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _authorized(self):
        header = self.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return False
        return self.remote.check_token(header[len("Bearer "):].strip())

    def do_GET(self):
        url = urlparse(self.path)
        if url.path in ("/", "/index.html"):
            csp = (
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
                "connect-src 'self'; img-src 'self' blob: data:; base-uri 'none'; "
                "form-action 'none'; frame-ancestors 'none'"
            )
            return self._send(200, REMOTE_PAGE.encode("utf-8"), "text/html; charset=utf-8",
                              {"Content-Security-Policy": csp})
        if url.path == "/favicon.ico":
            return self._send(204, b"", "image/x-icon")
        if not url.path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        if not self._authorized():
            return self._send(401, {"error": "wrong or missing link code"})
        query = parse_qs(url.query)

        def number(name, default):
            try:
                return int(query.get(name, [default])[0])
            except (TypeError, ValueError):
                return default

        if url.path == "/api/events":
            wait = max(0, min(REMOTE_POLL_SECONDS, number("wait", 0)))
            return self._send(200, self.remote.events(number("after", 0), number("v", -1), wait))
        if url.path == "/api/screen":
            try:
                return self._send(200, self.remote.screen_jpeg(), "image/jpeg")
            except Exception as exc:
                return self._send(503, {"error": f"could not capture the screen ({exc})"})
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        url = urlparse(self.path)
        if not url.path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        if not self._authorized():
            return self._send(401, {"error": "wrong or missing link code"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0 or length > REMOTE_MAX_BODY:
            self.close_connection = True
            return self._send(413, {"error": "request too large"})
        raw = self.rfile.read(length) if length else b""
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except (UnicodeDecodeError, ValueError):
            return self._send(400, {"error": "body must be JSON"})
        if not isinstance(body, dict):
            return self._send(400, {"error": "body must be a JSON object"})

        if url.path == "/api/task":
            goal = str(body.get("goal") or "").strip()
            if not goal:
                return self._send(400, {"error": "write what Jarvis should do"})
            if len(goal) > REMOTE_MAX_GOAL:
                return self._send(400, {"error": f"keep it under {REMOTE_MAX_GOAL} characters"})
            if not self.remote.submit(goal):
                return self._send(409, {"error": "Jarvis is still working. Stop it or wait."})
            return self._send(202, {"ok": True})
        if url.path == "/api/stop":
            self.remote.stop()
            return self._send(200, {"ok": True})
        if url.path == "/api/confirm":
            try:
                qid = int(body.get("id"))
            except (TypeError, ValueError):
                return self._send(400, {"error": "id must be a number"})
            if not self.remote.answer(qid, bool(body.get("approve"))):
                return self._send(409, {"error": "that question is no longer open"})
            return self._send(200, {"ok": True})
        return self._send(404, {"error": "not found"})


def remote_links(token, port, lan):
    local = f"http://127.0.0.1:{port}/#token={token}"
    phones = [f"http://{ip}:{port}/#token={token}" for ip in lan_addresses()] if lan else []
    return local, phones


def serve_remote(args):
    """Run goals sent from a browser, one at a time, on the main thread."""
    global CONFIRM_HOOK
    token = load_remote_token(rotate=args.new_token)
    remote = RemoteControl(token)
    host = "0.0.0.0" if args.lan else "127.0.0.1"
    port = args.port
    try:
        server = ThreadingHTTPServer((host, port), RemoteHandler)
    except OSError as exc:
        print(f"Can't start the remote on port {port} ({exc}). Is Jarvis already running? Try --port {port + 1}.")
        return 1
    server.daemon_threads = True
    server.remote = remote
    thread = threading.Thread(target=server.serve_forever, name="jarvis-remote", daemon=True)
    thread.start()

    original_stdout = sys.stdout
    local, phones = remote_links(token, port, args.lan)
    try:
        banner(remote=True)
        print("\nRemote is on. Open this link and type what Jarvis should do:")
        print(f"  this PC:      {local}")
        for link in phones:
            print(f"  phone/tablet: {link}   (same Wi-Fi)")
        if args.lan and not phones:
            print("  phone/tablet: could not find this PC's Wi-Fi address. Use http://<this PC's IP>:"
                  f"{port}/#token=...")
        if not args.lan:
            print("  From a phone: restart with  python jarvis.py --remote --lan")
        print("Anyone with the link can control this computer. Keep it private.")
        print("New link: --new-token.  Quit: Ctrl+C here.")
        sys.stdout = _Tee(original_stdout, remote)
        CONFIRM_HOOK = remote.ask
        check_provider()
        print("[Jarvis] Ready for the next command.", flush=True)
        if not args.no_browser:
            try:
                webbrowser.open(local)
            except Exception:
                pass
        while True:
            try:
                goal = remote.tasks.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                run_task(goal)
            finally:
                remote.finish()
                print("[Jarvis] Ready for the next command.", flush=True)
    except KeyboardInterrupt:
        print("\nRemote stopped.")
    finally:
        CONFIRM_HOOK = None
        sys.stdout = original_stdout
        server.shutdown()
        server.server_close()
    return 0


# The chat page the remote serves. Text from Jarvis is shown with textContent, never as HTML.
REMOTE_PAGE = r'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0e0c0a">
<title>Jarvis remote</title>
<style>
  :root {
    --bg: #0e0c0a; --card: #1c1814; --card-2: #241f1a;
    --line: rgba(244, 236, 220, 0.12); --line-strong: rgba(244, 236, 220, 0.22);
    --text: #f4ecdc; --muted: #c4b8a6; --amber: #f0a202; --amber-ink: #2a1c04;
    --teal: #8fd0b8; --coral: #e7a18f;
    --sans: "Segoe UI", "Avenir Next", "Helvetica Neue", ui-sans-serif, system-ui, sans-serif;
    --mono: "Cascadia Mono", "SFMono-Regular", ui-monospace, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans);
    font-size: 16px; line-height: 1.5; display: flex; flex-direction: column;
  }
  button, textarea, input { font: inherit; color: inherit; }
  button { cursor: pointer; }
  :focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
  header {
    display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem 1rem;
    padding-top: max(0.75rem, env(safe-area-inset-top));
    border-bottom: 1px solid var(--line); background: rgba(14, 12, 10, 0.94);
  }
  header h1 { margin: 0; font-size: 1.1rem; letter-spacing: 0.02em; }
  header .meta { color: var(--muted); font-size: 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  header .grow { flex: 1; min-width: 0; }
  .pill {
    display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.2rem 0.65rem;
    border-radius: 999px; border: 1px solid var(--line-strong); font-size: 0.8rem; white-space: nowrap;
  }
  .pill::before { content: ""; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--muted); }
  .pill.idle::before { background: var(--teal); }
  .pill.busy::before { background: var(--amber); animation: pulse 1s infinite alternate; }
  .pill.off::before { background: var(--coral); }
  @keyframes pulse { to { opacity: 0.3; } }
  .ghost {
    background: transparent; border: 1px solid var(--line-strong); border-radius: 10px;
    padding: 0.35rem 0.7rem; font-size: 0.85rem;
  }
  .ghost[aria-pressed="true"] { border-color: var(--amber); color: var(--amber); }
  main { flex: 1; overflow-y: auto; padding: 1rem; }
  .inner { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 0.35rem; }
  .screen { max-width: 760px; margin: 0 auto 1rem; }
  .screen img { width: 100%; border-radius: 12px; border: 1px solid var(--line); display: block; }
  .screen p { margin: 0.3rem 0 0; color: var(--muted); font-size: 0.8rem; }
  .hello { color: var(--muted); text-align: center; padding: 2rem 0.5rem; }
  .hello strong { color: var(--text); display: block; font-size: 1.2rem; margin-bottom: 0.3rem; }
  .chips { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: center; margin-top: 1rem; }
  .chip { background: var(--card); border: 1px solid var(--line); border-radius: 999px; padding: 0.4rem 0.85rem; font-size: 0.9rem; }
  .msg-user {
    align-self: flex-end; max-width: 85%; background: var(--amber); color: var(--amber-ink);
    border-radius: 16px 16px 4px 16px; padding: 0.55rem 0.9rem; margin: 0.9rem 0 0.3rem; white-space: pre-wrap; word-break: break-word;
  }
  .msg-log {
    font-family: var(--mono); font-size: 0.8rem; color: var(--muted); white-space: pre-wrap; word-break: break-word;
    padding: 0 0.2rem;
  }
  .msg-step { color: var(--text); margin-top: 0.4rem; }
  .msg-dim { opacity: 0.55; }
  .msg-final {
    align-self: flex-start; max-width: 85%; background: var(--card-2); border: 1px solid var(--line);
    border-radius: 16px 16px 16px 4px; padding: 0.55rem 0.9rem; margin: 0.3rem 0; white-space: pre-wrap; word-break: break-word;
  }
  .msg-final.ok { border-color: rgba(143, 208, 184, 0.5); }
  .msg-final.bad { border-color: rgba(231, 161, 143, 0.55); }
  .confirm {
    max-width: 760px; margin: 0 auto 0.75rem; background: var(--card-2); border: 1px solid var(--amber);
    border-radius: 14px; padding: 0.8rem 1rem;
  }
  .confirm p { margin: 0 0 0.6rem; }
  .confirm .row { display: flex; gap: 0.5rem; }
  footer {
    border-top: 1px solid var(--line); padding: 0.75rem 1rem;
    padding-bottom: max(0.75rem, env(safe-area-inset-bottom)); background: rgba(14, 12, 10, 0.96);
  }
  form { max-width: 760px; margin: 0 auto; display: flex; gap: 0.5rem; align-items: flex-end; }
  textarea {
    flex: 1; resize: none; min-height: 2.9rem; max-height: 9rem; padding: 0.7rem 0.9rem; border-radius: 14px;
    background: var(--card); border: 1px solid var(--line-strong);
  }
  .btn { border: 0; border-radius: 12px; padding: 0.7rem 1.1rem; font-weight: 600; min-height: 2.9rem; }
  .btn-go { background: var(--amber); color: var(--amber-ink); }
  .btn-stop { background: var(--coral); color: #2b120c; }
  .btn-no { background: var(--card); border: 1px solid var(--line-strong); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .note { max-width: 760px; margin: 0.4rem auto 0; color: var(--muted); font-size: 0.78rem; min-height: 1em; }
  .pair { max-width: 420px; margin: 3rem auto; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 1.25rem; }
  .pair h2 { margin: 0 0 0.5rem; font-size: 1.15rem; }
  .pair p { color: var(--muted); margin: 0 0 1rem; font-size: 0.92rem; }
  .pair input { width: 100%; padding: 0.65rem 0.8rem; border-radius: 10px; background: var(--bg); border: 1px solid var(--line-strong); font-family: var(--mono); font-size: 0.85rem; margin-bottom: 0.75rem; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<header>
  <div class="grow">
    <h1>Jarvis</h1>
    <div class="meta" id="meta">connecting…</div>
  </div>
  <button class="ghost" id="screen-toggle" type="button" aria-pressed="false">Screen</button>
  <span class="pill" id="status">…</span>
</header>

<section class="pair" id="pair" hidden>
  <h2>Link this browser to Jarvis</h2>
  <p>Open the link Jarvis printed in its terminal. It ends in <code>#token=…</code>. Or paste that link or just the code here.</p>
  <input id="pair-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="http://…/#token=… or the code">
  <button class="btn btn-go" id="pair-go" type="button">Connect</button>
</section>

<main id="main" hidden>
  <div class="screen" id="screen" hidden>
    <img id="screen-img" alt="The computer's screen">
    <p id="screen-note">Updates every few seconds while this is open.</p>
  </div>
  <div class="inner" id="log" aria-live="polite">
    <div class="hello" id="hello">
      <strong>What should Jarvis do?</strong>
      Jarvis looks at this computer's screen and clicks and types for you, one step at a time.
      <div class="chips">
        <button class="chip" type="button">Open claude.ai</button>
        <button class="chip" type="button">Open Notepad and type hello</button>
        <button class="chip" type="button">Open youtube.com and search for lofi music</button>
      </div>
    </div>
  </div>
</main>

<footer id="footer" hidden>
  <div class="confirm" id="confirm" hidden>
    <p><strong>Jarvis asks:</strong> <span id="confirm-text"></span></p>
    <div class="row">
      <button class="btn btn-go" id="confirm-yes" type="button">Yes, do it</button>
      <button class="btn btn-no" id="confirm-no" type="button">No</button>
    </div>
  </div>
  <form id="form">
    <textarea id="goal" rows="1" maxlength="2000" placeholder="Tell Jarvis what to do…" aria-label="Command for Jarvis"></textarea>
    <button class="btn btn-go" id="send" type="submit">Send</button>
    <button class="btn btn-stop" id="stop" type="button" hidden>Stop</button>
  </form>
  <p class="note" id="note"></p>
</footer>

<script>
(function () {
  "use strict";
  var KEY = "jarvis-remote-token";
  var token = "";
  var after = 0, version = -1, state = null, online = false, polling = false;
  var screenOn = false, screenTimer = null, screenUrl = "";
  var $ = function (id) { return document.getElementById(id); };

  function readToken() {
    var m = /(?:^|[#&])token=([A-Za-z0-9_-]{16,128})/.exec(location.hash || "");
    if (m) {
      try { localStorage.setItem(KEY, m[1]); } catch (e) {}
      history.replaceState(null, "", location.pathname + location.search);
      return m[1];
    }
    try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; }
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { "Authorization": "Bearer " + token };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store"
    }).then(function (res) {
      if (res.status === 401) { forget(); throw new Error("unauthorized"); }
      return res;
    });
  }

  function forget() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    token = "";
    showPair("That link code did not work. Jarvis may have made a new one (--new-token).");
  }

  function showPair(msg) {
    $("pair").hidden = false; $("main").hidden = true; $("footer").hidden = true;
    if (msg) $("pair").querySelector("p").textContent = msg;
    setStatus("off", "Not linked");
  }

  function showApp() {
    $("pair").hidden = true; $("main").hidden = false; $("footer").hidden = false;
  }

  function setStatus(kind, text) {
    var el = $("status");
    el.className = "pill " + kind;
    el.textContent = text;
  }

  function nearBottom() {
    var m = $("main");
    return m.scrollHeight - m.scrollTop - m.clientHeight < 120;
  }

  function addLine(text) {
    var div = document.createElement("div");
    var goal = /^\[Jarvis\] Goal: ([\s\S]*)$/.exec(text);
    var done = /^\[Jarvis\] (Done|Gave up|Stopped|Hit the step limit|Stuck|Aborted|Can't reach|Could not)/.exec(text);
    if (goal) {
      div.className = "msg-user";
      div.textContent = goal[1];
      $("hello").hidden = true;
    } else if (/^\[Jarvis\] Ready for the next command/.test(text)) {
      return;
    } else if (done) {
      div.className = "msg-final " + (done[1] === "Done" ? "ok" : "bad");
      div.textContent = text.replace(/^\[Jarvis\] /, "");
    } else if (/^\[Jarvis\] /.test(text)) {
      div.className = "msg-final bad";
      div.textContent = text.replace(/^\[Jarvis\] /, "");
    } else if (/^\[\d+\] /.test(text)) {
      div.className = "msg-log msg-step";
      div.textContent = text;
    } else {
      text = text.replace(/^\s+/, "");
      if (!text) return;
      div.className = /^(thinking with|still thinking|model replied|The first reply)/.test(text) ? "msg-log msg-dim" : "msg-log";
      div.textContent = text;
    }
    $("log").appendChild(div);
  }

  function render() {
    if (!state) return;
    var busy = !!state.busy;
    if (!online) setStatus("off", "Offline");
    else setStatus(busy ? "busy" : "idle", busy ? "Working" : "Ready");
    $("meta").textContent = (state.host || "") + (state.model ? " · " + state.model : "") + (state.safe ? " · asks first" : "");
    $("send").hidden = busy;
    $("stop").hidden = !busy;
    $("send").disabled = !online;
    var c = state.confirm;
    $("confirm").hidden = !c;
    if (c) {
      $("confirm-text").textContent = c.text;
      $("confirm").dataset.id = String(c.id);
    }
  }

  function poll() {
    if (polling || !token) return;
    polling = true;
    var first = version === -1;
    api("/api/events?after=" + after + "&v=" + version + "&wait=" + (first ? 0 : 20))
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var stick = nearBottom();
        online = true;
        if (data.last < after) { after = 0; }
        (data.lines || []).forEach(function (line) { addLine(line.text); after = line.id; });
        if (data.last > after) after = data.last;
        version = data.v;
        state = data.state;
        render();
        if (stick || first) $("main").scrollTop = $("main").scrollHeight;
        polling = false;
        poll();
      })
      .catch(function (err) {
        polling = false;
        if (!token) return;
        online = false;
        render();
        setStatus("off", "Offline");
        $("note").textContent = "Can't reach Jarvis. Is it still running on the computer? Retrying…";
        setTimeout(function () { $("note").textContent = ""; poll(); }, 2500);
      });
  }

  function send(goal) {
    goal = (goal || "").trim();
    if (!goal) return;
    $("send").disabled = true;
    api("/api/task", { method: "POST", body: { goal: goal } })
      .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, d: d }; }); })
      .then(function (r) {
        if (r.ok) { $("goal").value = ""; grow(); $("note").textContent = ""; }
        else $("note").textContent = r.d.error || "Jarvis did not take that.";
      })
      .catch(function () { $("note").textContent = "Could not send. Check that Jarvis is running."; })
      .then(function () { $("send").disabled = !online; });
  }

  function grow() {
    var t = $("goal");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight + 2, 144) + "px";
  }

  function refreshScreen() {
    if (!screenOn) return;
    api("/api/screen")
      .then(function (res) {
        if (!res.ok) return res.json().then(function (d) { throw new Error(d.error || "no screen"); });
        return res.blob();
      })
      .then(function (blob) {
        var url = URL.createObjectURL(blob);
        $("screen-img").src = url;
        if (screenUrl) URL.revokeObjectURL(screenUrl);
        screenUrl = url;
        $("screen-note").textContent = "Updated " + new Date().toLocaleTimeString() + ". Refreshes every 3 seconds.";
      })
      .catch(function (err) { $("screen-note").textContent = String(err.message || err); })
      .then(function () { if (screenOn) screenTimer = setTimeout(refreshScreen, 3000); });
  }

  $("screen-toggle").addEventListener("click", function () {
    screenOn = !screenOn;
    this.setAttribute("aria-pressed", String(screenOn));
    $("screen").hidden = !screenOn;
    clearTimeout(screenTimer);
    if (screenOn) { $("main").scrollTop = 0; refreshScreen(); }
  });

  $("form").addEventListener("submit", function (e) { e.preventDefault(); send($("goal").value); });
  $("goal").addEventListener("input", grow);
  $("goal").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(this.value); }
  });
  $("stop").addEventListener("click", function () {
    api("/api/stop", { method: "POST", body: {} }).catch(function () {});
    $("note").textContent = "Stopping after the current step. Moving the mouse into a screen corner stops it at once.";
  });
  function answer(ok) {
    var id = Number($("confirm").dataset.id);
    $("confirm").hidden = true;
    api("/api/confirm", { method: "POST", body: { id: id, approve: ok } }).catch(function () {});
  }
  $("confirm-yes").addEventListener("click", function () { answer(true); });
  $("confirm-no").addEventListener("click", function () { answer(false); });
  Array.prototype.forEach.call(document.querySelectorAll(".chip"), function (chip) {
    chip.addEventListener("click", function () { send(chip.textContent); });
  });
  $("pair-go").addEventListener("click", function () {
    var v = $("pair-input").value.trim();
    var m = /token=([A-Za-z0-9_-]{16,128})/.exec(v) || /^([A-Za-z0-9_-]{16,128})$/.exec(v);
    if (!m) { $("pair").querySelector("p").textContent = "That does not look like a Jarvis link or code."; return; }
    try { localStorage.setItem(KEY, m[1]); } catch (e) {}
    token = m[1];
    showApp();
    poll();
  });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && token) poll();
  });

  token = readToken();
  if (token) { showApp(); poll(); } else { showPair(); }
})();
</script>
</body>
</html>
'''


def print_presets():
    print("Model presets — on a CPU-only PC, start with fast.\n")
    for name in ("fast", "tiny", "quality"):
        mark = " (default)" if name == "fast" else ""
        print(f"  {name:<8} {PRESETS[name]:<24} {PRESET_BLURB[name]}{mark}")
    print("\n  python jarvis.py --preset tiny open Notepad")
    print("  python jarvis.py --model <tag> --timeout 300 \"your goal\"")
    print("\nfast and quality need Ollama 0.12.7 or newer. tiny works on older Ollama.")
    print("A 7B vision model is very slow on a 4-core CPU. Prefer these, or set --timeout higher.")


def build_parser():
    parser = argparse.ArgumentParser(
        prog="jarvis.py",
        description=(
            "Look at the screen and take one action at a time with a vision model: "
            "local (Ollama) or online (OpenRouter, OpenCode Zen, ChatGPT plan, OpenAI, Anthropic, Gemini)."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "environment:\n"
            "  JARVIS_PROVIDER      ollama (default), openrouter, opencode, chatgpt, openai,\n"
            "                       anthropic, gemini, or custom\n"
            "  JARVIS_API_KEY       key for an online provider (the app can save keys instead)\n"
            "  JARVIS_BASE_URL      server address for the custom provider\n"
            "  OLLAMA_URL           default http://localhost:11434\n"
            "  JARVIS_MODEL         model name, overrides the preset\n"
            "  JARVIS_PRESET        fast (default), tiny, or quality\n"
            "  JARVIS_SAFE          1/true/yes/on asks y/n before clicks and typing\n"
            "  JARVIS_TIMEOUT       seconds to wait for one reply\n"
            "  JARVIS_MAX_STEPS     actions per goal (default 25)\n"
            "  JARVIS_JSON_RETRIES  extra tries for a bad reply (default 2), not counted as steps\n"
            "  JARVIS_IMG_WIDTH     screenshot width sent to the model (default 1024)\n"
            "  JARVIS_STEP_DELAY    pause after an action, in seconds\n"
            "  JARVIS_PORT          port for --remote (default 8765)\n"
            "\n"
            "remote:\n"
            "  python jarvis.py --remote         chat page on this PC\n"
            "  python jarvis.py --remote --lan   also reachable from a phone on the same Wi-Fi\n"
        ),
    )
    parser.add_argument("goal", nargs="*", help="what to do (omit this to type commands at the jarvis> prompt)")
    parser.add_argument("--provider", choices=PROVIDER_IDS,
                        help="where the model runs (default: the app's choice, else ollama)")
    parser.add_argument("--model", help="model name (overrides --preset and JARVIS_MODEL)")
    parser.add_argument("--preset", choices=tuple(PRESETS), help="Ollama only: fast (default), tiny, or quality")
    parser.add_argument("--safe", action="store_true", help="ask y/n before every click or keystroke")
    parser.add_argument("--timeout", type=float, help="seconds to wait for the model")
    parser.add_argument("--max-steps", type=int, help="maximum actions for one goal")
    parser.add_argument("--list-presets", action="store_true", help="show the model presets and exit")
    remote = parser.add_argument_group("browser remote")
    remote.add_argument("--remote", action="store_true",
                        help="serve a chat page: type commands for Jarvis in a browser")
    remote.add_argument("--lan", action="store_true",
                        help="let phones and other devices on this network open the chat page (implies --remote)")
    remote.add_argument("--port", type=int, help=f"port for the chat page (default {REMOTE_PORT_DEFAULT})")
    remote.add_argument("--new-token", action="store_true",
                        help="make a new secret link; old links stop working")
    remote.add_argument("--no-browser", action="store_true",
                        help="do not open the chat page on this PC")
    return parser


def banner(remote=False):
    if CFG.provider != "ollama":
        which = provider_label()
    elif CFG.preset:
        which = f"Ollama preset {CFG.preset}"
    else:
        which = "Ollama, custom tag"
    confirm_state = "on" if CFG.safe else "off"
    print("Jarvis ready.")
    print(f"  model: {CFG.model or '(none picked)'}  ({which})")
    print(f"  timeout: {CFG.timeout:.0f}s    steps: {CFG.max_steps}    confirm before click/type: {confirm_state}")
    print("  emergency stop: throw the mouse into any screen corner")
    if not remote:
        print("Type a command, or 'quit'.  Model choices: python jarvis.py --list-presets")


def main(argv=None):
    global CFG
    args = build_parser().parse_args(argv)
    if args.list_presets:
        print_presets()
        return 0
    if (args.remote or args.lan) and args.goal:
        print("--remote takes commands from the browser. Leave the goal off the command line.")
        return 2
    load_runtime()
    CFG = resolve_config(args, os.environ, providers.load_settings())
    if CFG.warning:
        print(CFG.warning)
    if args.remote or args.lan:
        if args.port is None:
            args.port = env_number(os.environ, "JARVIS_PORT", REMOTE_PORT_DEFAULT, int)
        if not 1 <= args.port <= 65535:
            print(f"--port must be between 1 and 65535, not {args.port}.")
            return 2
        return serve_remote(args)
    check_provider()
    goal = " ".join(args.goal).strip()
    if goal:
        confirm_state = "on" if CFG.safe else "off"
        print(
            f"Jarvis — {CFG.model} ({provider_label()}) — confirm {confirm_state} — "
            "throw the mouse into a corner to abort"
        )
        run_task(goal)
        return 0
    banner()
    while True:
        try:
            typed = input("\njarvis> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if typed.lower() in {"quit", "exit"}:
            break
        if typed:
            run_task(typed)
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
