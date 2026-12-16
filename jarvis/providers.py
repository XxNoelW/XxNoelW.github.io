"""AI providers for Jarvis.

Jarvis needs a model that can read a screenshot. This module talks to:

    ollama      a model on this PC (free, no account)
    openrouter  one key for hundreds of models, some free; or sign in with OpenRouter
    opencode    OpenCode Zen, with free models
    chatgpt     your ChatGPT Plus / Pro plan, through "Sign in with ChatGPT"
    openai      the OpenAI API with your own key
    anthropic   the Claude API with your own key
    gemini      Google Gemini with a key from Google AI Studio (has a free tier)
    custom      any OpenAI-compatible server

Keys and sign-in tokens are kept on this PC only. On Windows they are encrypted
with your Windows account (DPAPI), so another user on the PC can't read them.
"""

import base64
import hashlib
import json
import os
import secrets
import socket
import sys
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

import requests

APP_NAME = "Jarvis"
SITE_URL = "https://xxnoelw.github.io/jarvis/"

PROVIDERS = {
    "ollama": {
        "label": "On this PC (Ollama)",
        "kind": "ollama",
        "base_url": "http://localhost:11434",
        "needs_key": False,
        "edit_base_url": True,
        "default_model": "qwen3-vl:2b-instruct",
        "blurb": "Free and private. Runs on your own computer, slower without a graphics card.",
        "help_url": "https://ollama.com/download",
    },
    "openrouter": {
        "label": "OpenRouter",
        "kind": "openai",
        "base_url": "https://openrouter.ai/api/v1",
        "needs_key": True,
        "sign_in": "openrouter",
        "default_model": "openrouter/free",
        "blurb": "Hundreds of models with one account. openrouter/free picks a free model that can see.",
        "help_url": "https://openrouter.ai/keys",
    },
    "opencode": {
        "label": "OpenCode Zen",
        "kind": "openai",
        "base_url": "https://opencode.ai/zen/v1",
        "needs_key": True,
        "default_model": "",
        "blurb": "OpenCode's model service. Models ending in -free cost nothing.",
        "help_url": "https://opencode.ai/zen",
    },
    "chatgpt": {
        "label": "ChatGPT plan (Plus / Pro)",
        "kind": "chatgpt",
        "base_url": "https://api.openai.com/v1",
        "needs_key": False,
        "sign_in": "chatgpt",
        "default_model": "",
        "blurb": "Sign in with ChatGPT and use your existing plan. No API key.",
        "help_url": "https://chatgpt.com/",
    },
    "openai": {
        "label": "OpenAI API",
        "kind": "openai",
        "base_url": "https://api.openai.com/v1",
        "needs_key": True,
        "default_model": "",
        "blurb": "Pay per use with an API key from platform.openai.com.",
        "help_url": "https://platform.openai.com/api-keys",
    },
    "anthropic": {
        "label": "Anthropic (Claude API)",
        "kind": "anthropic",
        "base_url": "https://api.anthropic.com/v1",
        "needs_key": True,
        "default_model": "",
        "blurb": "Pay per use with an API key. Claude Pro / Max plans can't be used by other apps.",
        "help_url": "https://console.anthropic.com/settings/keys",
    },
    "gemini": {
        "label": "Google Gemini",
        "kind": "openai",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "needs_key": True,
        "default_model": "",
        "blurb": "Key from Google AI Studio. Has a free tier.",
        "help_url": "https://aistudio.google.com/apikey",
    },
    "custom": {
        "label": "Other (OpenAI-compatible)",
        "kind": "openai",
        "base_url": "",
        "needs_key": False,
        "edit_base_url": True,
        "default_model": "",
        "blurb": "Any server that speaks the OpenAI chat format: LM Studio, Groq, a company server...",
        "help_url": "",
    },
}
ORDER = ["ollama", "openrouter", "opencode", "chatgpt", "openai", "anthropic", "gemini", "custom"]

ENV_KEY = "JARVIS_API_KEY"


class ProviderError(Exception):
    """A provider problem explained in plain words, ready to show the user."""


# ---------- where settings and secrets live ----------

def data_dir():
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or os.path.expanduser("~")
    elif sys.platform == "darwin":
        base = os.path.join(os.path.expanduser("~"), "Library", "Application Support")
    else:
        base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    path = os.path.join(base, "Jarvis")
    os.makedirs(path, exist_ok=True)
    return path


def _settings_path():
    return os.path.join(data_dir(), "settings.json")


_settings_lock = threading.Lock()


def load_settings():
    try:
        with open(_settings_path(), "r", encoding="utf-8") as handle:
            data = json.load(handle)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings(data):
    with _settings_lock:
        tmp = _settings_path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
        os.replace(tmp, _settings_path())


def update_settings(**changes):
    data = load_settings()
    data.update(changes)
    save_settings(data)
    return data


def provider_prefs(settings, pid):
    prefs = (settings.get("providers") or {}).get(pid) or {}
    info = PROVIDERS[pid]
    return {
        "model": str(prefs.get("model") or info["default_model"] or ""),
        "base_url": str(prefs.get("base_url") or info["base_url"] or "").rstrip("/"),
    }


def set_provider_prefs(pid, **prefs):
    data = load_settings()
    allp = data.setdefault("providers", {})
    cur = allp.setdefault(pid, {})
    for key, value in prefs.items():
        if value is None:
            continue
        cur[key] = str(value).strip()
    save_settings(data)
    return data


# Windows DPAPI: encrypt with the signed-in Windows account. Other systems: a private file.
if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    class _Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    def _dpapi(data, protect):
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        kernel32.LocalFree.argtypes = [ctypes.c_void_p]
        kernel32.LocalFree.restype = ctypes.c_void_p
        buf = ctypes.create_string_buffer(data, len(data))
        blob_in = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
        blob_out = _Blob()
        func = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
        ok = func(ctypes.byref(blob_in), None, None, None, None, 0x1, ctypes.byref(blob_out))
        if not ok:
            raise OSError("Windows could not " + ("encrypt" if protect else "decrypt") + " the saved keys")
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            kernel32.LocalFree(ctypes.cast(blob_out.pbData, ctypes.c_void_p))
else:
    def _dpapi(data, protect):
        return data


_secret_lock = threading.Lock()


def _secrets_path():
    return os.path.join(data_dir(), "secrets.bin")


def _read_secrets():
    try:
        with open(_secrets_path(), "rb") as handle:
            raw = handle.read()
    except OSError:
        return {}
    try:
        data = json.loads(_dpapi(raw, protect=False).decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError, UnicodeDecodeError):
        return {}


def _write_secrets(data):
    raw = _dpapi(json.dumps(data).encode("utf-8"), protect=True)
    path = _secrets_path()
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(raw)
    os.replace(tmp, path)


def get_secret(name):
    with _secret_lock:
        return _read_secrets().get(name)


def set_secret(name, value):
    with _secret_lock:
        data = _read_secrets()
        if value is None:
            data.pop(name, None)
        else:
            data[name] = value
        _write_secrets(data)


def api_key(pid):
    env = os.environ.get(ENV_KEY, "").strip()
    if env:
        return env
    return str(get_secret("key:" + pid) or "").strip()


def is_connected(pid):
    info = PROVIDERS[pid]
    if info["kind"] == "chatgpt":
        return bool(get_secret("chatgpt"))
    if info["needs_key"]:
        return bool(api_key(pid))
    return True


# ---------- errors ----------

def _error_detail(response):
    try:
        body = response.json()
    except ValueError:
        return (response.text or "").strip()[:300]
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("type") or ""
            meta = err.get("metadata")
            if isinstance(meta, dict) and meta.get("raw"):
                msg = f"{msg} ({str(meta['raw'])[:200]})"
            return str(msg)
        if isinstance(err, str):
            return err
        if body.get("message"):
            return str(body["message"])
        if body.get("detail"):
            return str(body["detail"])
    return json.dumps(body)[:300]


def _raise_for(response, pid, model):
    if response.status_code < 400:
        return
    label = PROVIDERS[pid]["label"]
    detail = _error_detail(response)
    low = detail.lower()
    code = response.status_code
    if code in (401, 403) and pid == "chatgpt":
        raise ProviderError("ChatGPT refused the sign-in. Sign in again under AI provider." + (f" ({detail})" if detail else ""))
    if code in (401, 403):
        raise ProviderError(f"{label} refused the key. Check it under AI provider." + (f" ({detail})" if detail else ""))
    if code == 402 or "credit" in low or "insufficient" in low or "quota" in low:
        raise ProviderError(f"{label} says the account is out of credit or quota. ({detail})")
    if code == 429:
        raise ProviderError(
            f"{label} is rate limiting (free models allow only a few requests a minute). "
            f"Wait a moment or pick another model. ({detail})"
        )
    if "image" in low and ("support" in low or "vision" in low or "modalit" in low or "multimodal" in low):
        raise ProviderError(f"{model} can't look at screenshots. Pick a model that accepts images.")
    if code == 404 or "not found" in low or "does not exist" in low or "unknown model" in low:
        raise ProviderError(f"{label} doesn't have the model {model!r}. Pick another under AI provider. ({detail})")
    raise ProviderError(f"{label} error {code}: {detail or response.reason}")


# ---------- asking the model ----------

def _data_url(img_b64, mime):
    return f"data:{mime};base64,{img_b64}"


def chat(cfg, system, user, img_b64, mime="image/jpeg"):
    """Send one screenshot and prompt. Returns the model's reply text."""
    pid = cfg.provider
    info = PROVIDERS.get(pid)
    if info is None:
        raise ProviderError(f"Unknown provider {pid!r}.")
    if not cfg.model:
        raise ProviderError(f"Pick a model for {info['label']} first.")
    if info["kind"] == "openai":
        return _openai_chat(cfg, system, user, img_b64, mime)
    if info["kind"] == "anthropic":
        return _anthropic_chat(cfg, system, user, img_b64, mime)
    if info["kind"] == "chatgpt":
        return _chatgpt_chat(cfg, system, user, img_b64, mime)
    return _ollama_chat(cfg, system, user, img_b64)


def _ollama_chat(cfg, system, user, img_b64):
    base = (cfg.base_url or PROVIDERS["ollama"]["base_url"]).rstrip("/")
    body = {
        "model": cfg.model,
        "stream": False,
        "format": "json",
        "think": False,
        "keep_alive": "30m",
        "options": {"temperature": 0.1, "num_predict": 400, "num_ctx": int(getattr(cfg, "num_ctx", 8192))},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user, "images": [img_b64]},
        ],
    }
    response = requests.post(f"{base}/api/chat", json=body, timeout=cfg.timeout)
    if response.status_code == 400:
        # Some small models reject JSON mode or the think switch. Ask once more, plainly.
        body.pop("format", None)
        body.pop("think", None)
        response = requests.post(f"{base}/api/chat", json=body, timeout=cfg.timeout)
    if response.status_code >= 400:
        detail = _error_detail(response)
        low = detail.lower()
        if response.status_code == 404 or "not found" in low:
            raise ProviderError(f"Ollama doesn't have {cfg.model} yet. Run:  ollama pull {cfg.model}")
        if "image" in low and "support" in low:
            raise ProviderError(f"{cfg.model} can't look at screenshots. Pick a vision model.")
        raise ProviderError(f"Ollama error: {detail or response.reason}")
    try:
        message = response.json().get("message") or {}
    except ValueError:
        return ""
    content = str(message.get("content") or "").strip()
    # A thinking-style tag can leave the answer in a side field. Prefer the answer.
    return content or str(message.get("thinking") or "").strip()


def _openai_headers(pid, key):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    if pid == "openrouter":
        headers["HTTP-Referer"] = SITE_URL
        headers["X-Title"] = APP_NAME
    return headers


def _openai_text(message):
    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, list):
        parts = [p.get("text", "") for p in content if isinstance(p, dict)]
        content = "".join(parts)
    return str(content or "").strip()


def _openai_chat(cfg, system, user, img_b64, mime):
    pid = cfg.provider
    base = (cfg.base_url or PROVIDERS[pid]["base_url"]).rstrip("/")
    if not base:
        raise ProviderError("Enter the server address for your provider under AI provider.")
    key = cfg.api_key if getattr(cfg, "api_key", None) is not None else api_key(pid)
    if PROVIDERS[pid]["needs_key"] and not key:
        raise ProviderError(f"Add your {PROVIDERS[pid]['label']} key under AI provider.")
    body = {
        "model": cfg.model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": [
                {"type": "text", "text": user},
                {"type": "image_url", "image_url": {"url": _data_url(img_b64, mime)}},
            ]},
        ],
    }
    if pid == "openai":
        # Newer OpenAI models reject temperature and max_tokens. Reasoning counts toward this cap.
        body["max_completion_tokens"] = 4000
    else:
        body["temperature"] = 0.1
        body["max_tokens"] = 1500
    url = f"{base}/chat/completions"
    headers = _openai_headers(pid, key)
    response = requests.post(url, headers=headers, json=body, timeout=cfg.timeout)
    if response.status_code == 400:
        low = _error_detail(response).lower()
        if "temperature" in low or "max_tokens" in low or "max_completion_tokens" in low:
            body.pop("temperature", None)
            body.pop("max_tokens", None)
            body.pop("max_completion_tokens", None)
            response = requests.post(url, headers=headers, json=body, timeout=cfg.timeout)
    _raise_for(response, pid, cfg.model)
    try:
        data = response.json()
    except ValueError:
        raise ProviderError(f"{PROVIDERS[pid]['label']} sent back something that isn't JSON.")
    if isinstance(data, dict) and data.get("error"):
        raise ProviderError(f"{PROVIDERS[pid]['label']}: {_error_detail(response)}")
    choices = data.get("choices") if isinstance(data, dict) else None
    if not choices:
        raise ProviderError(f"{PROVIDERS[pid]['label']} sent an empty answer.")
    choice = choices[0]
    text = _openai_text(choice.get("message") or {})
    if not text and choice.get("finish_reason") == "length":
        raise ProviderError(f"{cfg.model} ran out of answer space while thinking. Pick a non-reasoning or faster model.")
    return text


def _anthropic_chat(cfg, system, user, img_b64, mime):
    key = cfg.api_key if getattr(cfg, "api_key", None) is not None else api_key("anthropic")
    if not key:
        raise ProviderError("Add your Anthropic API key under AI provider.")
    base = (cfg.base_url or PROVIDERS["anthropic"]["base_url"]).rstrip("/")
    body = {
        "model": cfg.model,
        "max_tokens": 1500,
        "temperature": 0.1,
        "system": system,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": mime, "data": img_b64}},
                {"type": "text", "text": user},
            ],
        }],
    }
    headers = {"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
    response = requests.post(f"{base}/messages", headers=headers, json=body, timeout=cfg.timeout)
    if response.status_code == 400 and "temperature" in _error_detail(response).lower():
        body.pop("temperature", None)
        response = requests.post(f"{base}/messages", headers=headers, json=body, timeout=cfg.timeout)
    _raise_for(response, "anthropic", cfg.model)
    data = response.json()
    parts = [p.get("text", "") for p in data.get("content") or [] if isinstance(p, dict) and p.get("type") == "text"]
    return "".join(parts).strip()


def _chatgpt_chat(cfg, system, user, img_b64, mime):
    token = chatgpt_access_token()
    body = {
        "model": cfg.model,
        "input": [
            {"role": "system", "content": system},
            {"role": "user", "content": [
                {"type": "input_text", "text": user},
                {"type": "input_image", "image_url": _data_url(img_b64, mime)},
            ]},
        ],
        "store": False,
        "stream": True,
    }
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    deadline = time.monotonic() + cfg.timeout
    response = requests.post(
        "https://api.openai.com/v1/responses",
        headers=headers, json=body, stream=True, timeout=(20, cfg.timeout),
    )
    try:
        _raise_for(response, "chatgpt", cfg.model)
        deltas = []
        final = ""
        completed = False
        for line in response.iter_lines(decode_unicode=True):
            if time.monotonic() > deadline:
                raise requests.Timeout("ChatGPT took too long")
            if not line or not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if payload == "[DONE]":
                break
            try:
                event = json.loads(payload)
            except ValueError:
                continue
            kind = event.get("type", "")
            if kind == "response.output_text.delta":
                deltas.append(str(event.get("delta") or ""))
            elif kind == "response.completed":
                completed = True
                final = _responses_text(event.get("response") or {})
                break
            elif kind in ("response.failed", "response.incomplete", "error"):
                resp = event.get("response") or {}
                err = resp.get("error") or event.get("error") or {}
                msg = err.get("message") if isinstance(err, dict) else str(err)
                if not msg and kind == "response.incomplete":
                    msg = str((resp.get("incomplete_details") or {}).get("reason") or "incomplete")
                low = str(msg or "").lower()
                if "limit" in low or "usage" in low:
                    raise ProviderError(f"Your ChatGPT plan hit its usage limit for now. ({msg})")
                raise ProviderError(f"ChatGPT stopped: {msg or kind}")
        if not completed:
            raise ProviderError("ChatGPT stopped before finishing the answer. Try again.")
        return (final or "".join(deltas)).strip()
    finally:
        response.close()


def _responses_text(resp):
    out = []
    for item in resp.get("output") or []:
        if not isinstance(item, dict):
            continue
        for part in item.get("content") or []:
            if isinstance(part, dict) and part.get("type") in ("output_text", "text"):
                out.append(str(part.get("text") or ""))
    return "".join(out)


# ---------- model lists ----------

def list_models(pid, base_url=None, key=None):
    """Models to offer in the picker: [{id, name, vision, free}]. Vision models first."""
    info = PROVIDERS[pid]
    base = (base_url or provider_prefs(load_settings(), pid)["base_url"] or info["base_url"]).rstrip("/")
    key = key if key is not None else api_key(pid)
    timeout = 20
    models = []
    if info["kind"] == "ollama":
        response = requests.get(f"{base}/api/tags", timeout=5)
        _raise_for(response, pid, "")
        for item in response.json().get("models") or []:
            name = item.get("name", "")
            fam = " ".join((item.get("details") or {}).get("families") or []).lower()
            vision = any(w in (name.lower() + " " + fam) for w in ("vl", "vision", "llava", "moondream", "clip", "gemma3", "mllama"))
            models.append({"id": name, "name": name, "vision": vision or None, "free": True})
    elif pid == "openrouter":
        response = requests.get(f"{base}/models", timeout=timeout)
        _raise_for(response, pid, "")
        models.append({"id": "openrouter/free", "name": "Free router (picks a free model that can see)", "vision": True, "free": True})
        for item in response.json().get("data") or []:
            mods = ((item.get("architecture") or {}).get("input_modalities")) or []
            pricing = item.get("pricing") or {}
            free = str(item.get("id", "")).endswith(":free") or (str(pricing.get("prompt")) in ("0", "0.0") and str(pricing.get("completion")) in ("0", "0.0"))
            models.append({"id": item.get("id"), "name": item.get("name") or item.get("id"), "vision": "image" in mods, "free": free})
    elif pid == "opencode":
        response = requests.get(f"{base}/models", timeout=timeout, headers=_openai_headers(pid, key))
        _raise_for(response, pid, "")
        for item in response.json().get("data") or []:
            if item.get("type") not in (None, "chat"):
                continue
            mods = ((item.get("modalities") or {}).get("input")) or []
            vision = any(str(m).startswith("image") for m in mods)
            mid = str(item.get("id", ""))
            models.append({"id": mid, "name": item.get("name") or mid, "vision": vision, "free": mid.endswith("-free") or mid == "big-pickle"})
    elif info["kind"] == "chatgpt":
        token = chatgpt_access_token()
        response = requests.get(f"{base}/models", timeout=timeout, headers={"Authorization": f"Bearer {token}"})
        _raise_for(response, pid, "")
        body = response.json()
        for item in body.get("models") or body.get("data") or []:
            if item.get("visibility") not in (None, "list"):
                continue
            slug = item.get("slug") or item.get("id")
            models.append({"id": slug, "name": item.get("display_name") or slug, "vision": None, "free": False})
    elif info["kind"] == "anthropic":
        if not key:
            raise ProviderError("Add your Anthropic API key first.")
        response = requests.get(f"{base}/models?limit=100", timeout=timeout,
                                headers={"x-api-key": key, "anthropic-version": "2023-06-01"})
        _raise_for(response, pid, "")
        for item in response.json().get("data") or []:
            models.append({"id": item.get("id"), "name": item.get("display_name") or item.get("id"), "vision": True, "free": False})
    else:
        if not base:
            raise ProviderError("Enter the server address first.")
        if info["needs_key"] and not key:
            raise ProviderError(f"Add your {info['label']} key first.")
        response = requests.get(f"{base}/models", timeout=timeout, headers=_openai_headers(pid, key))
        _raise_for(response, pid, "")
        for item in response.json().get("data") or []:
            mid = str(item.get("id", ""))
            if pid == "gemini":
                mid = mid.split("/", 1)[-1]
                low = mid.lower()
                if "embedding" in low or "aqa" in low or "imagen" in low or "tts" in low or "veo" in low:
                    continue
            models.append({"id": mid, "name": item.get("display_name") or mid, "vision": None, "free": False})
    seen = set()
    unique = []
    for m in models:
        if m["id"] and m["id"] not in seen:
            seen.add(m["id"])
            unique.append(m)
    unique.sort(key=lambda m: (0 if m["vision"] else (1 if m["vision"] is None else 2), 0 if m["free"] else 1, str(m["name"]).lower()))
    if pid == "openrouter":
        unique.sort(key=lambda m: 0 if m["id"] == "openrouter/free" else 1)
    return unique


# ---------- local sign-in helper ----------

_DONE_PAGE = """<!doctype html><meta charset="utf-8"><title>Jarvis</title>
<body style="background:#03070d;color:#d8f3ff;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><div style="font:600 13px monospace;letter-spacing:.3em;color:#37d6ff">JARVIS</div>
<h1 style="font-weight:600">{title}</h1><p>{text}</p></div></body>"""


class _OneShot(HTTPServer):
    allow_reuse_address = False


def _wait_for_callback(port, path, timeout, bind="127.0.0.1"):
    """Serve one browser redirect on 127.0.0.1:port and return its query parameters."""
    result = {}
    got = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            return

        def do_GET(self):
            url = urlparse(self.path)
            if url.path != path:
                self.send_response(404)
                self.end_headers()
                return
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            ok = "error" not in query
            page = _DONE_PAGE.format(
                title="Connected." if ok else "Sign-in cancelled.",
                text="You can close this tab and go back to Jarvis." if ok else "Go back to Jarvis and try again.",
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)
            if not got.is_set():
                result.update(query)
                got.set()

    server = _OneShot((bind, port), Handler)
    server.timeout = 0.5
    return server, result, got


def _serve_until(server, got, timeout, cancel=None):
    deadline = time.monotonic() + timeout
    try:
        while not got.is_set():
            if time.monotonic() > deadline:
                raise ProviderError("Sign-in timed out. Try again.")
            if cancel is not None and cancel.is_set():
                raise ProviderError("Sign-in cancelled.")
            server.handle_request()
    finally:
        server.server_close()


def _pkce():
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ---------- OpenRouter sign-in (PKCE, gives an API key on the user's own account) ----------

def openrouter_sign_in(timeout=300, cancel=None, open_browser=webbrowser.open):
    verifier, challenge = _pkce()
    state = secrets.token_urlsafe(16)
    port = _free_port()
    server, result, got = _wait_for_callback(port, "/callback", timeout)
    callback = f"http://localhost:{port}/callback"
    url = "https://openrouter.ai/auth?" + urlencode({
        "callback_url": callback,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "key_label": APP_NAME,
        "state": state,
    })
    open_browser(url)
    _serve_until(server, got, timeout, cancel)
    if result.get("error") or not result.get("code"):
        raise ProviderError("OpenRouter sign-in was cancelled.")
    if result.get("state") and result.get("state") != state:
        raise ProviderError("OpenRouter sign-in didn't match this request. Try again.")
    response = requests.post(
        "https://openrouter.ai/api/v1/auth/keys",
        json={"code": result["code"], "code_verifier": verifier, "code_challenge_method": "S256"},
        timeout=30,
    )
    _raise_for(response, "openrouter", "")
    key = str((response.json() or {}).get("key") or "")
    if not key:
        raise ProviderError("OpenRouter didn't send a key back. Try again.")
    set_secret("key:openrouter", key)
    return {"ok": True}


# ---------- Sign in with ChatGPT (open-source app flow, PKCE + loopback) ----------

OPENAI_AUTH = "https://auth.openai.com"
OPENAI_DISCOVERY = OPENAI_AUTH + "/.well-known/openid-configuration"
OPENAI_RESOURCE = "https://api.openai.com/v1"
CHATGPT_SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
CHATGPT_PORTS = (1455, 1456, 1457, 1458)
_chatgpt_lock = threading.Lock()


def _b64url_decode(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _host_id():
    settings = load_settings()
    hid = settings.get("host_id")
    if not hid:
        hid = "urn:uuid:" + str(uuid.uuid4())
        update_settings(host_id=hid)
    return hid


def _discovery():
    response = requests.get(OPENAI_DISCOVERY, timeout=20)
    response.raise_for_status()
    return response.json()


def verify_id_token(token, audience, nonce, conf=None):
    """Check the ID token's signature (RS256 against OpenAI's published keys), issuer, audience, expiry and nonce."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    try:
        head_b64, body_b64, sig_b64 = token.split(".")
        header = json.loads(_b64url_decode(head_b64))
        claims = json.loads(_b64url_decode(body_b64))
    except (ValueError, AttributeError):
        raise ProviderError("ChatGPT sent a sign-in token Jarvis couldn't read.")
    if header.get("alg") != "RS256":
        raise ProviderError("ChatGPT sign-in token uses an unexpected signature type.")
    conf = conf or _discovery()
    jwks = requests.get(conf["jwks_uri"], timeout=20).json()
    jwk = next((k for k in jwks.get("keys") or [] if k.get("kid") == header.get("kid")), None)
    if jwk is None:
        raise ProviderError("Couldn't find OpenAI's key to check the sign-in.")
    public = rsa.RSAPublicNumbers(
        int.from_bytes(_b64url_decode(jwk["e"]), "big"),
        int.from_bytes(_b64url_decode(jwk["n"]), "big"),
    ).public_key()
    try:
        public.verify(_b64url_decode(sig_b64), f"{head_b64}.{body_b64}".encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    except Exception:
        raise ProviderError("The ChatGPT sign-in token failed its signature check.")
    now = time.time()
    aud = claims.get("aud")
    auds = aud if isinstance(aud, list) else [aud]
    if claims.get("iss") != conf.get("issuer", OPENAI_AUTH):
        raise ProviderError("The ChatGPT sign-in came from an unexpected issuer.")
    if audience not in auds:
        raise ProviderError("The ChatGPT sign-in was made for a different app.")
    if float(claims.get("exp", 0)) < now - 60:
        raise ProviderError("The ChatGPT sign-in token already expired. Try again.")
    if nonce is not None and claims.get("nonce") != nonce:
        raise ProviderError("The ChatGPT sign-in didn't match this request. Try again.")
    return claims


def _save_chatgpt(tokens, client_id, old=None):
    old = old or {}
    now = time.time()
    data = {
        "client_id": client_id,
        "access_token": tokens["access_token"],
        "refresh_token": tokens.get("refresh_token") or old.get("refresh_token"),
        "id_token": tokens.get("id_token") or old.get("id_token"),
        "expires_at": now + float(tokens.get("expires_in") or 3600),
        "scope": tokens.get("scope") or old.get("scope") or "",
        "email": old.get("email", ""),
    }
    erf = tokens.get("earliest_refresh_at")
    if erf:
        data["earliest_refresh_at"] = erf
    return data


def chatgpt_sign_in(timeout=300, cancel=None, open_browser=webbrowser.open):
    saved = get_secret("chatgpt") or {}
    issued_before = (load_settings().get("chatgpt_client_id") or "").strip()
    client_id = issued_before or "dynamic_agent_client"
    verifier, challenge = _pkce()
    state = secrets.token_urlsafe(24)
    nonce = secrets.token_urlsafe(24)

    server = None
    for port in CHATGPT_PORTS:
        try:
            server, result, got = _wait_for_callback(port, "/auth/callback", timeout)
            break
        except OSError:
            continue
    if server is None:
        raise ProviderError("Ports 1455-1458 are busy, so the ChatGPT sign-in can't come back to Jarvis.")
    redirect_uri = f"http://127.0.0.1:{port}/auth/callback"
    params = {
        "client_id": client_id,
        "ext_agent_host_id": _host_id(),
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": CHATGPT_SCOPES,
        "resource": OPENAI_RESOURCE,
        "state": state,
        "nonce": nonce,
        "code_challenge_method": "S256",
        "code_challenge": challenge,
    }
    if client_id == "dynamic_agent_client":
        params["agent_name_hint"] = APP_NAME
    elif saved.get("id_token"):
        params["id_token_hint"] = saved["id_token"]
    conf = _discovery()
    authorize = conf.get("authorization_endpoint") or OPENAI_AUTH + "/api/accounts/authorize"
    open_browser(authorize + "?" + urlencode(params))
    _serve_until(server, got, timeout, cancel)

    if result.get("error"):
        raise ProviderError("ChatGPT sign-in was cancelled." if result["error"] == "access_denied"
                            else f"ChatGPT sign-in failed: {result['error']}")
    if result.get("state") != state:
        raise ProviderError("ChatGPT sign-in didn't match this request. Try again.")
    code = result.get("code")
    if not code:
        raise ProviderError("ChatGPT didn't send a sign-in code back.")
    returned = (result.get("client_id") or "").strip()
    if client_id == "dynamic_agent_client":
        if not returned:
            raise ProviderError("ChatGPT didn't register Jarvis. Try again.")
        client_id = returned
    elif returned and returned != client_id:
        raise ProviderError("ChatGPT answered for a different app. Try again.")

    token_url = conf.get("token_endpoint") or OPENAI_AUTH + "/api/accounts/oauth/token"
    response = requests.post(token_url, data={
        "grant_type": "authorization_code",
        "client_id": client_id,
        "code": code,
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
        "resource": OPENAI_RESOURCE,
    }, timeout=30)
    if response.status_code >= 400:
        raise ProviderError(f"ChatGPT sign-in failed at the last step: {_error_detail(response)}")
    tokens = response.json()
    claims = verify_id_token(tokens.get("id_token") or "", client_id, nonce, conf)
    granted = set(str(tokens.get("scope") or "").split())
    if "chatgpt.tokens.use.direct" not in granted:
        raise ProviderError("You signed in, but ChatGPT didn't allow Jarvis to use your plan. "
                            "Plan use needs a Plus or Pro account.")
    update_settings(chatgpt_client_id=client_id)
    data = _save_chatgpt(tokens, client_id)
    data["email"] = str(claims.get("email") or "")
    set_secret("chatgpt", data)
    return {"ok": True, "email": data["email"]}


def chatgpt_access_token():
    with _chatgpt_lock:
        data = get_secret("chatgpt")
        if not data:
            raise ProviderError("Sign in with ChatGPT under AI provider first.")
        if float(data.get("expires_at", 0)) - 120 > time.time():
            return data["access_token"]
        if not data.get("refresh_token"):
            set_secret("chatgpt", None)
            raise ProviderError("Your ChatGPT sign-in expired. Sign in again under AI provider.")
        response = requests.post(OPENAI_AUTH + "/api/accounts/oauth/token", data={
            "grant_type": "refresh_token",
            "client_id": data["client_id"],
            "refresh_token": data["refresh_token"],
            "resource": OPENAI_RESOURCE,
        }, timeout=30)
        if response.status_code >= 400:
            detail = _error_detail(response)
            if "invalid_grant" in detail or response.status_code in (400, 401):
                set_secret("chatgpt", None)
                raise ProviderError("Your ChatGPT sign-in expired. Sign in again under AI provider.")
            raise ProviderError(f"Couldn't renew the ChatGPT sign-in: {detail}")
        fresh = _save_chatgpt(response.json(), data["client_id"], old=data)
        set_secret("chatgpt", fresh)
        return fresh["access_token"]


def chatgpt_account():
    data = get_secret("chatgpt") or {}
    return data.get("email") or ("signed in" if data else "")


def sign_out(pid):
    if PROVIDERS[pid]["kind"] == "chatgpt":
        set_secret("chatgpt", None)
    else:
        set_secret("key:" + pid, None)


# ---------- a quick end-to-end check ----------

def _test_image():
    """A small PNG with a white square on dark blue, made without Pillow."""
    import struct
    import zlib

    w, h = 64, 48
    rows = []
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            inside = 16 <= x < 48 and 12 <= y < 36
            row += bytes((255, 255, 255) if inside else (10, 20, 60))
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")
    return base64.b64encode(png).decode("ascii")


def test_connection(cfg):
    """Ask the model one tiny question with an image. Returns (ok, message, seconds)."""
    started = time.monotonic()
    system = 'You check that image input works. Reply with ONLY JSON: {"ok": true, "shape": "<what you see>"}'
    user = "What shape is in the middle of this picture?"
    try:
        text = chat(cfg, system, user, _test_image(), "image/png")
    except ProviderError as exc:
        return False, str(exc), time.monotonic() - started
    except requests.Timeout:
        return False, f"No answer within {cfg.timeout:.0f}s.", time.monotonic() - started
    except requests.RequestException as exc:
        return False, f"Couldn't reach the provider ({exc.__class__.__name__}).", time.monotonic() - started
    took = time.monotonic() - started
    if not text:
        return False, "The model answered with nothing.", took
    return True, text[:200], took
