#!/usr/bin/env python3
"""Jarvis — look at the screen, decide one action, do it, then look again.

The model is a vision model running on this PC through Ollama. No API key.

    python jarvis.py
    python jarvis.py open Notepad and type hello
    python jarvis.py --safe "open Notepad and type hello"
    python jarvis.py --preset tiny close Notepad
    python jarvis.py --list-presets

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
import io
import json
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time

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
CONFIRM_ACTIONS = CLICK_ACTIONS | TYPE_ACTIONS

ACTIONS = {
    "open_app": ("name",),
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
    "python", "python3", "pythonw", "py", "ollama", "jarvis",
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

# Third-party modules, loaded in load_runtime() so --help works without them.
pyautogui = None
pyperclip = None
requests = None
Image = None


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


def preset_for_model(model):
    for name, tag in PRESETS.items():
        if tag == model:
            return name
    return None


def resolve_config(args, env):
    """Pick the model, timeout, and safety switch from flags and the environment."""
    warning = None
    if args.model:
        model = args.model.strip()
        preset = preset_for_model(model)
    elif getattr(args, "preset", None):
        preset = args.preset
        model = PRESETS[preset]
    elif env.get("JARVIS_MODEL", "").strip():
        model = env["JARVIS_MODEL"].strip()
        preset = preset_for_model(model)
    else:
        preset = (env.get("JARVIS_PRESET") or "fast").strip().lower()
        if preset not in PRESETS:
            warning = f"Unknown JARVIS_PRESET {preset!r}. Using fast ({PRESETS['fast']})."
            preset = "fast"
        model = PRESETS[preset]

    if args.timeout is not None:
        timeout = float(args.timeout)
    elif env.get("JARVIS_TIMEOUT", "").strip():
        timeout = env_number(env, "JARVIS_TIMEOUT", 180.0, float)
    else:
        timeout = float(PRESET_TIMEOUT.get(preset, 180))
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
    cfg.model = model
    cfg.preset = preset
    cfg.timeout = timeout
    cfg.safe = bool(args.safe) or env_flag(env.get("JARVIS_SAFE"))
    cfg.max_steps = max_steps
    cfg.step_delay = env_number(env, "JARVIS_STEP_DELAY", 1.0, float)
    cfg.step_delay = max(0.0, min(10.0, float(cfg.step_delay)))
    cfg.img_width = img_width
    cfg.json_retries = retries
    cfg.num_ctx = num_ctx
    cfg.ollama_url = (env.get("OLLAMA_URL") or OLLAMA_URL_DEFAULT).rstrip("/")
    cfg.warning = warning
    return cfg


def requirements_path():
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "requirements.txt")


def load_runtime():
    """Import the libraries that actually move the mouse. Point at requirements.txt if one is missing."""
    global pyautogui, pyperclip, requests, Image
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
    pyautogui.FAILSAFE = True  # mouse in a screen corner aborts the current action
    pyautogui.PAUSE = 0.15


# ---------- reply parsing ----------

def _strip_fences(text):
    text = text.replace("\ufeff", "").strip()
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
    for key in ("x", "y", "text", "key", "keys", "name", "amount", "seconds", "message"):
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
        return {
            "thought": str(obj.get("thought") or obj.get("reason") or ""),
            "action": action,
            "args": _fold_args(obj),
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
    view.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return encoded, img_w, img_h, bounds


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
    return action


def execute(action, args, img_w, img_h, bounds):
    if action == "open_app":
        return open_app(args["name"])
    if action == "close_app":
        return close_app(args["name"])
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
        time.sleep(seconds)
        return f"waited {seconds:g}s"
    return f"unknown action {action!r}"


# ---------- model ----------

def _status_ticker(model, timeout_s):
    stop = threading.Event()

    def run():
        while not stop.wait(5):
            if stop.is_set():
                return
            elapsed = int(time.monotonic() - started)
            print(
                f"     still thinking... {elapsed}s / {int(timeout_s)}s "
                f"({model} on a CPU with no GPU — this wait is normal)",
                flush=True,
            )

    started = time.monotonic()
    threading.Thread(target=run, daemon=True).start()
    return stop


def _message_text(payload):
    message = payload.get("message") if isinstance(payload, dict) else None
    if not isinstance(message, dict):
        return ""
    content = str(message.get("content") or "").strip()
    if content:
        return content
    # A thinking-style tag can leave the answer in a side field. Prefer the answer.
    thinking = str(message.get("thinking") or "").strip()
    return thinking


def _post_chat(body):
    response = requests.post(
        f"{CFG.ollama_url}/api/chat",
        json=body,
        timeout=CFG.timeout,
    )
    if response.status_code == 400 and (body.get("format") or "think" in body):
        # Some small models reject JSON mode or the think switch. Ask once more, plainly.
        plain = dict(body)
        plain.pop("format", None)
        plain.pop("think", None)
        response = requests.post(
            f"{CFG.ollama_url}/api/chat",
            json=plain,
            timeout=CFG.timeout,
        )
    response.raise_for_status()
    try:
        payload = response.json()
    except ValueError:
        return ""
    return _message_text(payload)


def ask_model(goal, history, img_b64, width, height, correction=None):
    recent = history[-8:]
    hist = "\n".join(f"{i + 1}. {line}" for i, line in enumerate(recent)) or "(none yet)"
    system = SYSTEM_PROMPT.replace("{w}", str(width)).replace("{h}", str(height))
    user = f"Goal: {goal}\n\nActions so far:\n{hist}\n\nWhat is the next action?"
    if correction:
        user += "\n\nYour previous reply was rejected: " + correction
        user += " Reply with one JSON object only."
    body = {
        "model": CFG.model,
        "stream": False,
        "format": "json",
        "think": False,
        "keep_alive": "30m",
        "options": {
            "temperature": 0.1,
            "num_predict": 400,
            "num_ctx": CFG.num_ctx,
        },
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user, "images": [img_b64]},
        ],
    }
    print(
        f"     thinking with {CFG.model} — timeout {CFG.timeout:.0f}s. "
        "A CPU-only PC can take a little while.",
        flush=True,
    )
    stop = _status_ticker(CFG.model, CFG.timeout)
    started = time.monotonic()
    try:
        text = _post_chat(body)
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

def run_task(goal):
    history = []
    print(f"\n[Jarvis] Goal: {goal}", flush=True)
    try:
        for step in range(1, CFG.max_steps + 1):
            try:
                img, width, height, bounds = screenshot()
            except Exception as exc:
                if _failsafe(exc):
                    raise
                print(f"[Jarvis] Could not capture the screen ({exc}).")
                print("On Linux, use an X11 session. Wayland blocks this screenshot path. scrot or python3-xlib may be required.")
                return
            if step == 1:
                print("     The first reply also loads the model, so it is the slow one.", flush=True)

            data = None
            correction = None
            for attempt in range(1, CFG.json_retries + 2):
                raw = ask_model(goal, history, img, width, height, correction)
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
                if not confirm(describe_action(action, args, width, height, bounds)):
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
            time.sleep(CFG.step_delay)
        print("[Jarvis] Hit the step limit. Stopping.")
    except KeyboardInterrupt:
        print("\n[Jarvis] Stopped.")
        return
    except Exception as exc:
        if _failsafe(exc):
            print("[Jarvis] Aborted (mouse hit a screen corner).")
            return
        if requests is not None and isinstance(exc, requests.Timeout):
            print(
                f"[Jarvis] {CFG.model} did not answer within {CFG.timeout:.0f}s. "
                "On a CPU, switch to a lighter model:  python jarvis.py --preset tiny  "
                "or allow longer:  --timeout 300"
            )
            return
        if requests is not None and isinstance(exc, requests.ConnectionError):
            print(f"[Jarvis] Can't reach Ollama at {CFG.ollama_url}. Is the Ollama app running?")
            return
        if requests is not None and isinstance(exc, requests.HTTPError):
            print(f"[Jarvis] {_http_hint(exc)}")
            return
        raise


def _run_action(action, args, width, height, bounds):
    try:
        return execute(action, args, width, height, bounds)
    except (KeyError, ValueError, TypeError) as exc:
        return f"ERROR: bad arguments ({exc})"
    except Exception as exc:
        if _failsafe(exc):
            raise
        return f"ERROR: {exc}"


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
        description="Look at the screen and take one action at a time with a local Ollama vision model.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "environment:\n"
            "  OLLAMA_URL           default http://localhost:11434\n"
            "  JARVIS_MODEL         model tag, overrides the preset\n"
            "  JARVIS_PRESET        fast (default), tiny, or quality\n"
            "  JARVIS_SAFE          1/true/yes/on asks y/n before clicks and typing\n"
            "  JARVIS_TIMEOUT       seconds to wait for one reply\n"
            "  JARVIS_MAX_STEPS     actions per goal (default 25)\n"
            "  JARVIS_JSON_RETRIES  extra tries for a bad reply (default 2), not counted as steps\n"
            "  JARVIS_IMG_WIDTH     screenshot width sent to the model (default 1024)\n"
            "  JARVIS_STEP_DELAY    pause after an action, in seconds\n"
        ),
    )
    parser.add_argument("goal", nargs="*", help="what to do (omit this to type commands at the jarvis> prompt)")
    parser.add_argument("--model", help="Ollama model tag (overrides --preset and JARVIS_MODEL)")
    parser.add_argument("--preset", choices=tuple(PRESETS), help="fast (default), tiny, or quality")
    parser.add_argument("--safe", action="store_true", help="ask y/n before every click or keystroke")
    parser.add_argument("--timeout", type=float, help="seconds to wait for the model")
    parser.add_argument("--max-steps", type=int, help="maximum actions for one goal")
    parser.add_argument("--list-presets", action="store_true", help="show the model presets and exit")
    return parser


def banner():
    if CFG.preset:
        which = f"preset {CFG.preset}"
    else:
        which = "custom tag"
    confirm_state = "on" if CFG.safe else "off"
    print("Jarvis ready.")
    print(f"  model: {CFG.model}  ({which})")
    print(f"  timeout: {CFG.timeout:.0f}s    steps: {CFG.max_steps}    confirm before click/type: {confirm_state}")
    print("  emergency stop: throw the mouse into any screen corner")
    print("Type a command, or 'quit'.  Model choices: python jarvis.py --list-presets")


def main(argv=None):
    global CFG
    args = build_parser().parse_args(argv)
    if args.list_presets:
        print_presets()
        return 0
    CFG = resolve_config(args, os.environ)
    if CFG.warning:
        print(CFG.warning)
    load_runtime()
    check_ollama()
    goal = " ".join(args.goal).strip()
    if goal:
        confirm_state = "on" if CFG.safe else "off"
        print(
            f"Jarvis — {CFG.model} — confirm {confirm_state} — "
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
