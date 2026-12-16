"""Encrypted phone link for Jarvis.

The PC and the phone never talk directly. Both connect out to a free public MQTT
broker (a message switchboard) and meet on a topic that only the pairing code can
work out. Every message is sealed with AES-GCM using keys made from the code, so
the broker, and anyone else watching it, sees only random bytes.

Pairing code: 16 letters/digits, about 80 bits. Anyone who has it can control
this PC, so treat it like a password. Make a new code to cut off old phones.
"""

import base64
import collections
import hashlib
import hmac
import json
import os
import secrets
import ssl
import threading
import time
import uuid

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_LEN = 16
SALT = b"jarvis-relay-v1"
ITERATIONS = 150_000
MAX_AGE = 300  # seconds; older phone messages are ignored (replay guard)
PHONE_URL = "https://xxnoelw.github.io/jarvis/app/"

# The PC connects to both; the phone page uses whichever answers first.
BROKERS = (
    ("broker.emqx.io", 8883),
    ("broker.hivemq.com", 8883),
)


# ---------- the pairing code ----------

def new_code():
    return "".join(secrets.choice(ALPHABET) for _ in range(CODE_LEN))


def normalize_code(text):
    cleaned = "".join(ch for ch in str(text or "").upper() if ch.isalnum())
    cleaned = cleaned.replace("O", "0").replace("I", "1")  # never in the alphabet
    if len(cleaned) != CODE_LEN or any(ch not in ALPHABET for ch in cleaned):
        return None
    return cleaned


def pretty_code(code):
    return "-".join(code[i:i + 4] for i in range(0, len(code), 4))


def phone_link(code):
    return f"{PHONE_URL}#c={code}"


class Keys:
    """Everything both sides work out from the code. The phone page does the same in JS."""

    def __init__(self, code):
        master = hashlib.pbkdf2_hmac("sha256", code.encode("ascii"), SALT, ITERATIONS, 32)
        mac = lambda label: hmac.new(master, label.encode("ascii"), hashlib.sha256).digest()  # noqa: E731
        self.topic_id = mac("topic").hex()[:32]
        self.p2c = mac("phone->pc")
        self.c2p = mac("pc->phone")
        base = f"jarvis/v1/{self.topic_id}"
        self.t_p2c = base + "/p2c"
        self.t_c2p = base + "/c2p"
        self.t_presence = base + "/presence"


def seal(key, label, obj):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = os.urandom(12)
    data = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    return nonce + AESGCM(key).encrypt(nonce, data, label.encode("ascii"))


def unseal(key, label, payload):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    if len(payload) < 12 + 16:
        raise ValueError("too short")
    plain = AESGCM(key).decrypt(payload[:12], payload[12:], label.encode("ascii"))
    obj = json.loads(plain.decode("utf-8"))
    if not isinstance(obj, dict):
        raise ValueError("not an object")
    return obj


# ---------- the PC side ----------

class Relay:
    """Connects this PC to the brokers and passes sealed messages both ways.

    on_message(dict) gets every fresh, verified message from the phone.
    on_status(dict) gets {"online": n_brokers_connected, "phone_seen": ts} changes.
    """

    def __init__(self, code, on_message, on_status=None, host_name=""):
        import paho.mqtt.client as mqtt

        self._mqtt = mqtt
        self.code = code
        self.keys = Keys(code)
        self.on_message = on_message
        self.on_status = on_status or (lambda status: None)
        self.host_name = host_name
        self.clients = []
        self.connected = set()
        self.phone_seen = 0.0
        self.seen_ids = collections.OrderedDict()
        self.lock = threading.Lock()
        self.running = False

    # -- life cycle --
    def start(self):
        mqtt = self._mqtt
        self.running = True
        offline = seal(self.keys.c2p, "presence", {"type": "presence", "online": False, "host": self.host_name})
        for host, port in BROKERS:
            client = mqtt.Client(
                mqtt.CallbackAPIVersion.VERSION2,
                client_id="jarvis-pc-" + uuid.uuid4().hex[:12],
                protocol=mqtt.MQTTv311,
                clean_session=True,
            )
            client.tls_set(cert_reqs=ssl.CERT_REQUIRED)
            client.will_set(self.keys.t_presence, offline, qos=1, retain=True)
            client.reconnect_delay_set(min_delay=1, max_delay=30)
            client.user_data_set(host)
            client.on_connect = self._on_connect
            client.on_disconnect = self._on_disconnect
            client.on_message = self._on_message
            try:
                client.connect_async(host, port, keepalive=30)
                client.loop_start()
            except Exception:
                continue
            self.clients.append(client)

    def stop(self):
        self.running = False
        offline = seal(self.keys.c2p, "presence", {"type": "presence", "online": False, "host": self.host_name})
        for client in self.clients:
            try:
                info = client.publish(self.keys.t_presence, offline, qos=1, retain=True)
                info.wait_for_publish(2)
            except Exception:
                pass
            try:
                client.disconnect()
                client.loop_stop()
            except Exception:
                pass
        self.clients = []
        with self.lock:
            self.connected.clear()
        self.on_status(self.status())

    def status(self):
        with self.lock:
            return {"online": len(self.connected), "brokers": len(BROKERS), "phone_seen": self.phone_seen}

    # -- mqtt callbacks (paho's network threads) --
    def _on_connect(self, client, host, flags, reason_code, properties=None):
        if getattr(reason_code, "is_failure", False):
            return
        client.subscribe(self.keys.t_p2c, qos=1)
        online = seal(self.keys.c2p, "presence",
                      {"type": "presence", "online": True, "host": self.host_name, "ts": time.time()})
        client.publish(self.keys.t_presence, online, qos=1, retain=True)
        with self.lock:
            self.connected.add(host)
        self.on_status(self.status())

    def _on_disconnect(self, client, host, flags, reason_code, properties=None):
        with self.lock:
            self.connected.discard(host)
        self.on_status(self.status())

    def _on_message(self, client, host, msg):
        try:
            obj = unseal(self.keys.p2c, "phone->pc", msg.payload)
        except Exception:
            return  # not ours, tampered, or junk: ignore quietly
        mid = str(obj.get("id") or "")
        try:
            ts = float(obj.get("ts") or 0)
        except (TypeError, ValueError):
            return
        if not mid or abs(time.time() - ts) > MAX_AGE:
            return
        with self.lock:
            if mid in self.seen_ids:
                return  # the same message via the second broker, or a replay
            self.seen_ids[mid] = ts
            while len(self.seen_ids) > 2000:
                self.seen_ids.popitem(last=False)
            self.phone_seen = time.time()
        self.on_status(self.status())
        try:
            self.on_message(obj)
        except Exception:
            pass

    # -- sending --
    def send(self, obj):
        obj = dict(obj)
        obj.setdefault("id", uuid.uuid4().hex)
        obj["ts"] = time.time()
        payload = seal(self.keys.c2p, "pc->phone", obj)
        for client in list(self.clients):
            try:
                if client.is_connected():
                    client.publish(self.keys.t_c2p, payload, qos=0)
            except Exception:
                pass


# ---------- tie the relay to a running Jarvis ----------

class PhoneBridge:
    """Mirrors a jarvis.RemoteControl to the phone: log lines and state out, commands in."""

    def __init__(self, remote, code, screen_jpeg, on_status=None, on_task=None, host_name=""):
        self.remote = remote
        self.screen_jpeg = screen_jpeg
        self.on_task = on_task or (lambda goal: None)
        self.relay = Relay(code, self._incoming, on_status, host_name)
        self.sent_last = 0
        self.alive = False
        self.last_screen = 0.0

    def start(self):
        self.alive = True
        self.sent_last = self.remote.events(0, -1, 0)["last"]
        self.relay.start()
        threading.Thread(target=self._pump, daemon=True).start()

    def stop(self):
        self.alive = False
        self.relay.stop()

    def _pump(self):
        version = -1
        while self.alive:
            ev = self.remote.events(self.sent_last, version, 15)
            if not self.alive:
                return
            if ev["lines"] or ev["v"] != version:
                version = ev["v"]
                self._send_update(ev)

    def _send_update(self, ev, lines=None):
        lines = ev["lines"] if lines is None else lines
        state = ev["state"]
        if not lines:
            self.relay.send({"type": "update", "lines": [], "last": ev["last"], "state": state})
        for i in range(0, len(lines), 80):
            chunk = lines[i:i + 80]
            self.relay.send({"type": "update", "lines": chunk, "last": chunk[-1]["id"], "state": state})
        self.sent_last = max(self.sent_last, ev["last"])

    def _incoming(self, msg):
        kind = msg.get("type")
        if kind == "hello":
            try:
                after = int(msg.get("after") or 0)
            except (TypeError, ValueError):
                after = 0
            ev = self.remote.events(after, -1, 0)
            self._send_update(ev, ev["lines"][-200:])
        elif kind == "task":
            goal = str(msg.get("goal") or "").strip()[:2000]
            if not goal:
                return
            if self.remote.submit(goal):
                self.on_task(goal)
            else:
                self.relay.send({"type": "error", "text": "Jarvis is busy. Press Stop first."})
        elif kind == "stop":
            self.remote.stop()
        elif kind == "confirm":
            try:
                self.remote.answer(int(msg.get("qid")), bool(msg.get("approve")))
            except (TypeError, ValueError):
                pass
        elif kind == "screen":
            now = time.time()
            if now - self.last_screen < 2:
                return
            self.last_screen = now
            threading.Thread(target=self._send_screen, daemon=True).start()

    def _send_screen(self):
        try:
            jpeg = self.screen_jpeg()
        except Exception as exc:
            self.relay.send({"type": "error", "text": f"Could not capture the screen ({exc})."})
            return
        self.relay.send({"type": "screen", "jpeg": base64.b64encode(jpeg).decode("ascii")})
