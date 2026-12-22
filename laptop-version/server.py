#!/usr/bin/env python3
"""Schätz-Poker – kleiner Spielserver für das Heimnetz.

Start:  python server.py          (Spielstand wird fortgesetzt)
        python server.py --neu    (frisches Spiel)

Großer Bildschirm:  http://localhost:8000/tv
Handys:             die Adresse bzw. der QR-Code, der auf dem Bildschirm steht
"""
import copy
import json
import os
import queue
import random
import re
import secrets
import socket
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
SAVEFILE = os.path.join(BASE, "spielstand.json")
with open(os.path.join(BASE, "fragen.json"), encoding="utf-8") as f:
    QUESTIONS = json.load(f)

INTRO_STEPS = 6  # Seiten der Erklärung für Anfänger
COLORS = ["#FF453A", "#FF9F0A", "#FFD60A", "#30D158", "#64D2FF", "#0A84FF",
          "#BF5AF2", "#FF375F", "#AC8E68", "#5E5CE6", "#66D4CF", "#FF6482"]
LOCK = threading.RLock()
CLIENTS = []
HISTORY = []
URL = ""


def default_settings():
    return {"coins": 10000, "sb": 10, "every": 4, "rounds": 10,
            "time": 60, "endless": False, "showAll": False,
            "custom": "", "onlyCustom": False}


def fresh():
    return {"phase": "lobby", "settings": default_settings(), "players": [],
            "deck": [], "qi": -1, "dealer": -1, "sbi": -1, "bbi": -1,
            "cb": 0, "minr": 0, "cur": -1, "stage": 0, "result": None, "estEnd": 0,
            "intro": -1, "introStart": False, "introDone": False,
            "events": [], "seq": 0, "nextId": 1, "hostKey": "", "used": []}


# Im Internet (z. B. Render.com): öffentliche Adresse; Spielleitung nur mit Schlüssel
PUBLIC_URL = (os.environ.get("PUBLIC_URL") or os.environ.get("RENDER_EXTERNAL_URL") or "").rstrip("/")


S = fresh()


# ---------------------------------------------------------------- helpers
def fmt(n):
    if isinstance(n, float) and not n.is_integer():
        s = f"{n:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        return s.rstrip("0").rstrip(",")
    return f"{int(n):,}".replace(",", ".")


def parse_num(s):
    s = str(s if s is not None else "").strip().replace(" ", "").replace("\u00a0", "")
    if not s:
        return None
    if re.fullmatch(r"-?\d{1,3}(\.\d{3})+(,\d+)?", s):
        s = s.replace(".", "")
    s = s.replace(",", ".")
    try:
        v = float(s)
    except ValueError:
        return None
    if v != v or abs(v) > 1e15:
        return None
    return int(v) if v.is_integer() else v


def parse_custom(text):
    out = []
    for line in str(text or "").splitlines():
        p = [x.strip() for x in line.split("|")]
        if len(p) >= 4 and p[0] and parse_num(p[3]) is not None:
            out.append({"q": p[0], "h1": p[1] or "Kein Hinweis", "h2": p[2] or "Kein Hinweis",
                        "a": parse_num(p[3]), "u": p[4] if len(p) > 4 else ""})
    return out


def P():
    return S["players"]


def blinds():
    st = S["settings"]
    f = 2 ** (max(S["qi"], 0) // max(1, int(st.get("every") or 4)))
    sb = max(1, int(st.get("sb") or 10)) * f
    return sb, sb * 2


def next_idx(frm, ok):
    n = len(P())
    for k in range(1, n + 1):
        i = (frm + k) % n
        if ok(P()[i]):
            return i
    return -1


def can_act(p):
    return not p["folded"] and not p["allin"] and not p["out"]


def event(kind, pid=None, text="", **extra):
    S["seq"] += 1
    e = {"seq": S["seq"], "type": kind, "pid": pid, "text": text}
    e.update(extra)
    S["events"] = (S["events"] + [e])[-10:]


def snapshot():
    HISTORY.append(copy.deepcopy(S))
    del HISTORY[:-60]


def online(pid):
    return any(c["pid"] == pid for c in CLIENTS)


def by_token(tok):
    if not tok:
        return None
    return next((p for p in P() if p["token"] == tok), None)


# ---------------------------------------------------------------- game logic
def add_player(name):
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:16] or "Gast"
    base, k = name, 2
    while any(p["name"].lower() == name.lower() for p in P()):
        name = f"{base} {k}"
        k += 1
    pid = S["nextId"]
    S["nextId"] += 1
    in_game = S["phase"] not in ("lobby", "end")
    p = {"id": pid, "name": name, "color": COLORS[(pid - 1) % len(COLORS)],
         "token": secrets.token_urlsafe(12), "coins": int(S["settings"]["coins"]),
         "bet": 0, "total": 0, "folded": in_game and S["phase"] != "estimate",
         "allin": False, "est": None, "acted": False, "out": False, "left": False,
         "host": not any(q["host"] and not q["left"] for q in P())}
    P().append(p)
    event("join", pid, f"{name} ist dabei")
    return p


def pick_builtin(n):
    """Bunte Mischung: reihum aus allen Kategorien, Weihnachten ist immer dabei.
    Fragen aus früheren Runden kommen erst wieder, wenn der Vorrat leer ist."""
    if n <= 0:
        return []
    pool = [q for q in QUESTIONS if q["q"] not in S["used"]]
    if len(pool) < n:
        S["used"] = []
        pool = QUESTIONS[:]
    random.shuffle(pool)
    by = {}
    for q in pool:
        by.setdefault(q.get("c", ""), []).append(q)
    cats = list(by)
    random.shuffle(cats)
    cats.sort(key=lambda c: c != "Weihnachten")
    out = []
    while len(out) < n and any(by.values()):
        for c in cats:
            if len(out) < n and by[c]:
                out.append(by[c].pop())
    return out


def start_game():
    st = S["settings"]
    S["players"] = [p for p in P() if not p["left"]]
    if len(P()) < 2:
        return "Ihr braucht mindestens 2 Mitspieler."
    custom = parse_custom(st.get("custom"))
    random.shuffle(custom)
    only = bool(st.get("onlyCustom") and custom)
    rounds = max(1, min(60 if st.get("endless") else int(st.get("rounds") or 10), len(custom) + (0 if only else len(QUESTIONS))))
    deck = custom[:rounds]
    if not only:
        deck += pick_builtin(rounds - len(deck))
    random.shuffle(deck)
    S["deck"] = deck
    for p in P():
        p["coins"] = max(10, int(st.get("coins") or 10000))
    S["qi"], S["dealer"], S["intro"] = -1, -1, -1
    event("start", text="Das Spiel beginnt!")
    start_hand()
    return None


def start_clock():
    """Bedenkzeit: bei der ersten Frage doppelt so lang."""
    t = int(S["settings"].get("time") or 0)
    S["estEnd"] = int((time.time() + t * (2 if S["qi"] == 0 else 1)) * 1000) if t > 0 else 0


def start_hand():
    for p in P():
        p["out"] = p["coins"] <= 0 or p["left"]
    live = [p for p in P() if not p["out"]]
    if S["qi"] + 1 >= len(S["deck"]) or len(live) < 2:
        S["phase"] = "end"
        event("end", text="Das Spiel ist vorbei!")
        return
    S["qi"] += 1
    S["used"].append(S["deck"][S["qi"]]["q"])
    S["stage"], S["result"], S["cur"], S["sbi"], S["bbi"] = 0, None, -1, -1, -1
    for p in P():
        p.update(bet=0, total=0, folded=p["out"], allin=False, est=None, acted=False)
    S["dealer"] = next_idx(S["dealer"], lambda p: not p["out"])
    S["phase"] = "estimate"
    start_clock()
    event("question", text=f"Frage {S['qi'] + 1}")


def all_estimated():
    return all(p["est"] is not None for p in P() if not p["folded"])


def put(i, amount):
    p = P()[i]
    a = max(0, min(int(amount), p["coins"]))
    p["coins"] -= a
    p["bet"] += a
    p["total"] += a
    if p["coins"] == 0:
        p["allin"] = True
    return a


def start_betting():
    sb, bb = blinds()
    live = [i for i, p in enumerate(P()) if not p["out"] and not p["folded"]]
    if len(live) < 2:
        S["phase"] = "bet"
        S["cb"], S["minr"] = 0, bb
        pick_next()
        return
    if len(live) == 2:
        sbi = S["dealer"] if S["dealer"] in live else live[0]
        bbi = next_idx(sbi, lambda p: not p["out"] and not p["folded"])
    else:
        sbi = next_idx(S["dealer"], lambda p: not p["out"] and not p["folded"])
        bbi = next_idx(sbi, lambda p: not p["out"] and not p["folded"])
    S["sbi"], S["bbi"] = sbi, bbi
    a1, a2 = put(sbi, sb), put(bbi, bb)
    S["cb"] = max(P()[sbi]["bet"], P()[bbi]["bet"])
    S["minr"] = bb
    S["phase"] = "bet"
    event("blinds", text=f"{P()[sbi]['name']} setzt {fmt(a1)}, {P()[bbi]['name']} setzt {fmt(a2)}",
          pids=[P()[sbi]["id"], P()[bbi]["id"]])
    S["cur"] = bbi
    pick_next()


def pick_next():
    in_hand = [p for p in P() if not p["folded"]]
    if len(in_hand) <= 1:
        end_street(True)
        return
    ca = [p for p in P() if can_act(p)]
    pend = [p for p in ca if not p["acted"] or p["bet"] < S["cb"]]
    if not pend or (len(ca) == 1 and ca[0]["bet"] >= S["cb"]):
        end_street(False)
        return
    S["cur"] = next_idx(S["cur"], lambda p: can_act(p) and (not p["acted"] or p["bet"] < S["cb"]))


def act(i, kind, to=None):
    p = P()[i]
    name = p["name"]
    if kind == "fold":
        p["folded"] = True
        event("fold", p["id"], f"{name} steigt aus")
    elif kind == "call":
        need = S["cb"] - p["bet"]
        a = put(i, need)
        if need <= 0:
            event("check", p["id"], f"{name} schiebt")
        else:
            event("call", p["id"], f"{name} geht mit" + (" – all-in!" if p["allin"] else f" ({fmt(a)})"), amount=a)
    else:
        before = p["bet"]
        if kind == "allin":
            put(i, p["coins"])
        else:
            put(i, int(to) - p["bet"])
        if p["bet"] > S["cb"]:
            r = p["bet"] - S["cb"]
            if r >= S["minr"]:
                S["minr"] = r
            S["cb"] = p["bet"]
            for j, q in enumerate(P()):
                if j != i:
                    q["acted"] = False
        amount = p["bet"] - before
        if p["allin"]:
            event("allin", p["id"], f"{name} geht all-in!", amount=amount)
        else:
            event("raise", p["id"], f"{name} erhöht auf {fmt(p['bet'])}", amount=amount)
    p["acted"] = True
    pick_next()


def end_street(fold_win):
    for p in P():
        p["bet"], p["acted"] = 0, False
    S["cb"], S["minr"] = 0, blinds()[1]
    if fold_win or S["stage"] >= 3:
        showdown(fold_win)
        return
    S["stage"] += 1
    labels = {1: "Hinweis 1 ist da", 2: "Hinweis 2 ist da", 3: "Die Antwort ist da"}
    event("hint", text=labels[S["stage"]], stage=S["stage"])
    ca = [p for p in P() if can_act(p)]
    if len(ca) < 2:
        S["cur"] = -1
        schedule_auto()
        return
    # In jeder Setzrunde beginnt dieselbe Person: die nach dem Big Blind
    S["cur"] = next_idx(S["bbi"] if S["bbi"] >= 0 else S["dealer"], can_act)


def schedule_auto():
    qi, stage = S["qi"], S["stage"]

    def run():
        with LOCK:
            if S["qi"] == qi and S["stage"] == stage and S["phase"] == "bet" and S["cur"] == -1:
                end_street(False)
                changed()
    t = threading.Timer(4.0, run)
    t.daemon = True
    t.start()


def showdown(fold_win):
    Q = S["deck"][S["qi"]]
    pl = P()
    in_hand = [i for i, p in enumerate(pl) if not p["folded"]]

    def dist(i):
        e = pl[i]["est"]
        return float("inf") if e is None else abs(e - Q["a"])
    # Einsatz, den niemand mitgehen konnte, geht zurück
    ti = max(range(len(pl)), key=lambda i: pl[i]["total"])
    second = max([p["total"] for i, p in enumerate(pl) if i != ti], default=0)
    if pl[ti]["total"] > second and not pl[ti]["folded"]:
        pl[ti]["coins"] += pl[ti]["total"] - second
        pl[ti]["total"] = second
    win = [0] * len(pl)
    levels = sorted({p["total"] for p in pl if p["total"] > 0})
    prev = 0
    for lv in levels:
        amt = sum(max(0, min(p["total"], lv) - prev) for p in pl)
        el = [i for i in in_hand if pl[i]["total"] >= lv] or in_hand
        best = min(dist(i) for i in el)
        ws = [i for i in el if dist(i) == best]
        share = amt // len(ws)
        for k, i in enumerate(ws):
            win[i] += share + (amt - share * len(ws) if k == 0 else 0)
        prev = lv
    for i, w in enumerate(win):
        pl[i]["coins"] += w
    S["result"] = {"win": {str(pl[i]["id"]): w for i, w in enumerate(win) if w},
                   "foldWin": bool(fold_win), "pot": sum(p["total"] for p in pl)}
    S["phase"], S["stage"], S["cur"] = "showdown", 3, -1
    names = " & ".join(pl[i]["name"] for i, w in enumerate(win) if w)
    event("showdown", text=f"{names} gewinnt!")


def turn_key():
    """Kennung des aktuellen Zugs: verspätete oder doppelte Tipps zählen nicht für den nächsten Zug."""
    bet = P()[S["cur"]]["bet"] if S["cur"] >= 0 else 0
    return ".".join(str(x) for x in (S["qi"], S["stage"], S["cb"], bet, sum(p["total"] for p in P())))


# ---------------------------------------------------------------- views
def view(pid, local):
    pl = P()
    ph = S["phase"]
    q = None
    if S["deck"] and 0 <= S["qi"] < len(S["deck"]) and ph != "lobby":
        Q = S["deck"][S["qi"]]
        st = 3 if ph in ("showdown", "end") else S["stage"]
        q = {"q": Q["q"], "u": Q.get("u", ""),
             "h1": Q["h1"] if st >= 1 else None, "h2": Q["h2"] if st >= 2 else None,
             "a": Q["a"] if st >= 3 else None}

    def idof(i):
        return pl[i]["id"] if 0 <= i < len(pl) else None
    sb, bb = blinds()
    pot = sum(p["total"] for p in pl)
    show_all = bool(S["settings"].get("showAll"))
    v = {"now": int(time.time() * 1000), "endless": bool(S["settings"].get("endless")), "showAll": show_all,
         "estEnd": S["estEnd"] if ph == "estimate" else 0,
         "intro": S["intro"] if ph == "lobby" else -1, "introStart": S["introStart"],
         "phase": ph, "seq": S["seq"], "events": S["events"], "q": q, "qi": S["qi"],
         "deckLen": len(S["deck"]), "stage": S["stage"], "cb": S["cb"], "pot": pot,
         "cur": idof(S["cur"]) if ph == "bet" else None, "dealer": idof(S["dealer"]),
         "sb": idof(S["sbi"]), "bb": idof(S["bbi"]), "blinds": [sb, bb],
         "result": S["result"], "url": URL, "public": bool(PUBLIC_URL), "canUndo": bool(HISTORY),
         "players": [{"id": p["id"], "name": p["name"], "color": p["color"], "coins": p["coins"],
                      "bet": p["bet"], "total": p["total"], "folded": p["folded"],
                      "allin": p["allin"], "out": p["out"], "left": p["left"],
                      "hasEst": p["est"] is not None, "online": online(p["id"]), "host": p["host"],
                      "est": p["est"] if ph == "showdown" and (show_all or not p["folded"]) else None} for p in pl]}
    me = next((p for p in pl if p["id"] == pid), None) if pid else None
    v["gone"] = bool(pid) and me is None
    v["isHost"] = bool(local or (me and me["host"]))
    v["isLocal"] = bool(local)
    if v["isHost"]:
        v["settings"] = S["settings"]
        v["builtin"] = len(QUESTIONS)
        v["customCount"] = len(parse_custom(S["settings"].get("custom")))
    if me:
        i = pl.index(me)
        m = {"id": me["id"], "name": me["name"], "color": me["color"], "coins": me["coins"],
             "est": me["est"], "folded": me["folded"], "out": me["out"], "bet": me["bet"],
             "total": me["total"], "allin": me["allin"]}
        if ph == "bet" and S["cur"] == i:
            need = S["cb"] - me["bet"]
            max_to = me["bet"] + me["coins"]
            min_to = min(max_to, S["cb"] + S["minr"])
            m["turn"] = {"need": need, "minTo": min_to, "maxTo": max_to, "pot": pot,
                         "canRaise": me["coins"] > need and max_to > min_to, "bb": bb, "k": turn_key()}
        v["me"] = m
    return v


def broadcast():
    for c in list(CLIENTS):
        try:
            host = c["local"] or (c["key"] and c["key"] == S.get("hostKey"))
            c["q"].put_nowait(json.dumps(view(c["pid"], host), ensure_ascii=False))
        except Exception:
            pass


def save():
    try:
        tmp = SAVEFILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(S, f, ensure_ascii=False)
        os.replace(tmp, SAVEFILE)
    except OSError:
        pass


def changed():
    save()
    broadcast()


# ---------------------------------------------------------------- actions
HOST_ACTS = {"start", "intro", "introEnd", "next", "settings", "kick", "undo", "force", "actFor",
             "skipq", "end", "lobby", "reset", "host", "continue"}


def handle(body, local):
    before = len(HISTORY), HISTORY[-1] if HISTORY else None
    err = _handle(body, local)
    # Fehlgeschlagene Aktion: keinen leeren Rückgängig-Schritt übrig lassen
    if err and HISTORY and HISTORY[-1] is not before[1]:
        HISTORY.pop()
    return err


def _handle(body, local):
    global S
    t = body.get("type")
    me = by_token(body.get("token"))
    if t == "estimate":
        if not me:
            return "Du bist nicht im Spiel."
        if S["phase"] != "estimate" or me["folded"] or me["out"]:
            return "Gerade kann nicht geschätzt werden."
        v = parse_num(body.get("value"))
        if v is None:
            return "Bitte gib eine Zahl ein."
        first = me["est"] is None
        if first and all(p is me or p["folded"] or p["est"] is not None for p in P()):
            snapshot()
        me["est"] = v
        if first:
            event("est", me["id"], f"{me['name']} hat geschätzt")
        if all_estimated():
            start_betting()
        return None
    if t in ("fold", "call", "raise", "allin"):
        if not me:
            return "Du bist nicht im Spiel."
        i = P().index(me)
        if S["phase"] != "bet" or S["cur"] != i:
            return "Du bist gerade nicht dran."
        if body.get("k") is not None and body["k"] != turn_key():
            return "Das hat sich überschnitten. Bitte nochmal tippen."
        if t == "raise":
            to = parse_num(body.get("to"))
            min_to = min(me["bet"] + me["coins"], S["cb"] + S["minr"])
            max_to = me["bet"] + me["coins"]
            if to is None or int(to) < min_to:
                return f"Du musst auf mindestens {fmt(min_to)} erhöhen."
            to = int(to)
            if to >= max_to:
                t = "allin"
        else:
            to = None
        snapshot()
        act(i, t, to)
        return None
    if t == "gift":
        to = next((p for p in P() if p["id"] == body.get("to") and not p["left"]), None)
        a = int(parse_num(body.get("amount")) or 0)
        if not me:
            return "Du bist nicht im Spiel."
        if S["phase"] != "showdown":
            return "Verschenken geht nur zwischen zwei Fragen."
        if not to or to is me:
            return "Bitte wähle jemanden aus."
        if a < 1 or a > me["coins"]:
            return f"Du kannst 1 bis {fmt(me['coins'])} Coins verschenken."
        snapshot()
        me["coins"] -= a
        to["coins"] += a
        event("gift", me["id"], f"{me['name']} schenkt {to['name']} {fmt(a)} Coins", to=to["id"])
        return None
    if t not in HOST_ACTS:
        return "Unbekannte Aktion."
    if not (local or (me and me["host"])):
        return "Das darf nur die Spielleitung."
    ph = S["phase"]
    if t == "settings":
        if ph != "lobby":
            return "Einstellungen gehen nur vor dem Spiel."
        st = S["settings"]
        new = body.get("settings") or {}
        for k in ("coins", "sb", "every", "rounds"):
            if k in new:
                v = parse_num(new[k])
                if v is not None and v >= 1:
                    st[k] = int(v)
        if "time" in new:
            v = parse_num(new["time"])
            if v is not None and v >= 0:
                st["time"] = min(3600, int(v))
        for k in ("endless", "showAll"):
            if k in new:
                st[k] = bool(new[k])
        if "custom" in new:
            st["custom"] = str(new["custom"])[:20000]
        if "onlyCustom" in new:
            st["onlyCustom"] = bool(new["onlyCustom"])
        return None
    if t == "undo":
        if not HISTORY:
            return "Nichts zum Rückgängigmachen."
        seq = S["seq"]
        old = HISTORY.pop()
        # Spieler, die inzwischen dazugekommen sind, behalten
        known = {p["id"] for p in old["players"]}
        for p in P():
            if p["id"] not in known:
                q = dict(p, folded=True, bet=0, total=0)
                old["players"].append(q)
        old["nextId"] = max(old["nextId"], S["nextId"])
        S = old
        S["seq"] = seq
        if S["phase"] == "estimate":
            start_clock()
        event("undo", text="Rückgängig gemacht")
        return None
    # Erklärung für Anfänger: kommt einmal vor dem ersten Spiel, danach nur noch auf Wunsch
    if t == "intro":
        if ph != "lobby":
            return "Die Erklärung gibt es nur vor dem Spiel."
        if S["intro"] < 0:
            S["introStart"] = False
        S["intro"] = max(-1, min(INTRO_STEPS - 1, int(parse_num(body.get("step")) or 0)))
        return None
    if t == "start" and ph == "lobby" and not S["introDone"] and S["intro"] < 0 \
            and sum(1 for p in P() if not p["left"]) >= 2:
        S["intro"], S["introStart"] = 0, True
        return None
    if t == "introEnd":
        if ph != "lobby" or S["intro"] < 0:
            return None
        go = S["introStart"]
        if go or S["intro"] == INTRO_STEPS - 1:
            S["introDone"] = True
        S["intro"], S["introStart"] = -1, False
        if not go:
            return None
    snapshot()
    if t in ("start", "introEnd"):
        if ph != "lobby":
            return "Das Spiel läuft schon."
        return start_game()
    if t == "next":
        if ph != "showdown":
            return "Die Runde ist noch nicht vorbei."
        start_hand()
    elif t == "force":
        if ph != "estimate":
            return "Gerade wird nicht geschätzt."
        if sum(1 for p in P() if not p["folded"] and p["est"] is not None) < 2:
            return "Mindestens zwei müssen geschätzt haben."
        for p in P():
            if not p["folded"] and p["est"] is None:
                p["folded"] = True
                event("fold", p["id"], f"{p['name']} setzt diese Frage aus")
        start_betting()
    elif t == "skipq":
        if ph != "estimate":
            return "Nur während der Schätzphase."
        used = {d["q"] for d in S["deck"]}
        pool = [q for q in QUESTIONS if q["q"] not in used and q["q"] not in S["used"]] \
            or [q for q in QUESTIONS if q["q"] not in used]
        if not pool:
            return "Keine weiteren Fragen übrig."
        S["deck"][S["qi"]] = random.choice(pool)
        S["used"].append(S["deck"][S["qi"]]["q"])
        for p in P():
            p["est"] = None
        start_clock()
        event("question", text="Neue Frage")
    elif t == "actFor":
        if ph != "bet" or S["cur"] < 0:
            return "Gerade ist niemand dran."
        kind = body.get("kind")
        if kind not in ("fold", "call"):
            return "Unbekannte Aktion."
        act(S["cur"], kind)
    elif t == "continue":
        if ph == "bet" and S["cur"] == -1:
            end_street(False)
    elif t == "kick":
        p = next((x for x in P() if x["id"] == body.get("id")), None)
        if not p:
            return "Spieler nicht gefunden."
        if ph == "lobby":
            S["players"].remove(p)
        else:
            p["left"] = True
            p["token"] = ""
            if ph == "bet" and S["cur"] == P().index(p):
                act(S["cur"], "fold")
            else:
                p["folded"] = True
                p["out"] = True
                if ph == "estimate" and all_estimated():
                    start_betting()
                elif ph == "bet":
                    if S["cur"] >= 0:
                        S["cur"] -= 1  # wer dran ist, bleibt dran
                        pick_next()
                    elif sum(1 for x in P() if not x["folded"]) <= 1:
                        end_street(True)
        if p["host"] and not any(q["host"] for q in P() if q is not p and not q["left"]):
            nxt = next((q for q in P() if q is not p and not q["left"]), None)
            if nxt:
                nxt["host"] = True
        event("leave", p["id"], f"{p['name']} ist raus")
    elif t == "host":
        p = next((x for x in P() if x["id"] == body.get("id")), None)
        if p:
            p["host"] = not p["host"]
    elif t == "end":
        S["phase"] = "end"
        event("end", text="Das Spiel ist vorbei!")
    elif t == "lobby":
        S["players"] = [p for p in P() if not p["left"]]
        for p in P():
            p.update(coins=int(S["settings"]["coins"]), bet=0, total=0, folded=False,
                     allin=False, est=None, acted=False, out=False)
        S.update(phase="lobby", deck=[], qi=-1, dealer=-1, sbi=-1, bbi=-1, cur=-1, stage=0, result=None)
        event("lobby", text="Neue Runde – alle zurück in die Lobby")
    elif t == "reset":
        seq, key, used = S["seq"], S.get("hostKey", ""), S["used"]
        S = fresh()
        S["seq"], S["hostKey"], S["used"] = seq, key, used
        HISTORY.clear()
        event("reset", text="Alles zurückgesetzt")
    return None


# ---------------------------------------------------------------- http
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "application/javascript; charset=utf-8", ".svg": "image/svg+xml",
         ".png": "image/png", ".json": "application/json; charset=utf-8"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def is_local(self):
        # Im Internet zählt nur der Schlüssel, nie die Adresse
        return not PUBLIC_URL and self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def is_host(self, key):
        return self.is_local() or bool(key and key == S.get("hostKey"))

    def send_json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/events":
            return self.events(parse_qs(u.query))
        if u.path == "/healthz":
            return self.send_json({"ok": True})
        name = {"/": "play.html", "/tv": "tv.html"}.get(u.path, u.path.lstrip("/"))
        fp = os.path.normpath(os.path.join(STATIC, name))
        if not fp.startswith(STATIC + os.sep) or not os.path.isfile(fp):
            self.send_error(404)
            return
        with open(fp, "rb") as f:
            b = f.read()
        self.send_response(200)
        self.send_header("Content-Type", TYPES.get(os.path.splitext(fp)[1], "application/octet-stream"))
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        u = urlparse(self.path)
        try:
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(min(n, 100000)) or b"{}")
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, json.JSONDecodeError):
            return self.send_json({"error": "Ungültige Anfrage"}, 400)
        with LOCK:
            if u.path == "/api/claim":
                # Großer Bildschirm will Spielleitung sein
                key = str(body.get("key") or "")
                if self.is_local() and not S["hostKey"]:
                    S["hostKey"] = secrets.token_urlsafe(16)
                if not S["hostKey"] or body.get("force"):
                    S["hostKey"] = secrets.token_urlsafe(16)
                    changed()
                    return self.send_json({"key": S["hostKey"]})
                if key == S["hostKey"] or self.is_local():
                    return self.send_json({"key": S["hostKey"]})
                return self.send_json({"taken": True})
            if u.path == "/api/join":
                rejoin = body.get("rejoin")
                if rejoin is not None:
                    p = next((x for x in P() if x["id"] == rejoin and not x["left"]), None)
                    if not p:
                        return self.send_json({"error": "Diesen Spieler gibt es nicht mehr."})
                    if online(p["id"]):
                        return self.send_json({"error": f"{p['name']} ist gerade schon verbunden."})
                    changed()
                    return self.send_json({"token": p["token"], "id": p["id"]})
                if len([p for p in P() if not p["left"]]) >= 12:
                    return self.send_json({"error": "Es sind schon 12 Mitspieler dabei."})
                p = add_player(body.get("name"))
                changed()
                return self.send_json({"token": p["token"], "id": p["id"]})
            if u.path == "/api/act":
                err = handle(body, self.is_host(body.get("hostKey")))
                changed()
                return self.send_json({"error": err} if err else {"ok": True})
        self.send_error(404)

    def events(self, qs):
        tok = (qs.get("token") or [""])[0]
        with LOCK:
            me = by_token(tok)
            pid = me["id"] if me else (-1 if tok else None)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        q = queue.Queue()
        c = {"q": q, "pid": pid, "local": self.is_local(), "key": (qs.get("hostkey") or [""])[0]}
        with LOCK:
            CLIENTS.append(c)
            broadcast()
        try:
            while True:
                try:
                    msg = q.get(timeout=15)
                    # nur den neuesten Stand schicken
                    while not q.empty():
                        msg = q.get_nowait()
                    self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (OSError, ConnectionError):
            pass
        finally:
            with LOCK:
                if c in CLIENTS:
                    CLIENTS.remove(c)
                broadcast()


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def main():
    global S, URL
    if "--neu" not in sys.argv and os.path.exists(SAVEFILE):
        try:
            with open(SAVEFILE, encoding="utf-8") as f:
                loaded = json.load(f)
            base = fresh()
            old = loaded.get("settings") or {}
            base.update(loaded)
            base["settings"] = {**default_settings(), **old}
            if "time" not in old and old.get("coins") == 1000:
                base["settings"]["coins"] = 10000  # alter Standardwert
            S = base
        except (OSError, ValueError):
            pass
    if S["phase"] == "bet" and S["cur"] == -1:
        schedule_auto()
    port = int(os.environ.get("PORT", "8000"))
    srv = None
    for p in range(port, port + 20):
        try:
            srv = ThreadingHTTPServer(("0.0.0.0", p), Handler)
            port = p
            break
        except OSError:
            continue
    if not srv:
        print("Kein freier Port gefunden.")
        sys.exit(1)
    srv.daemon_threads = True
    URL = (PUBLIC_URL + "/") if PUBLIC_URL else f"http://{lan_ip()}:{port}/"
    print("\n  Schätz-Poker läuft!\n", flush=True)
    print(f"  Großer Bildschirm:  {URL}tv" if PUBLIC_URL else f"  Großer Bildschirm:  http://localhost:{port}/tv")
    print(f"  Handys:  {URL}\n", flush=True)
    if not PUBLIC_URL:
        print("  Fenster offen lassen. Beenden mit Strg+C.\n", flush=True)
    if "--kein-browser" not in sys.argv and not PUBLIC_URL:
        threading.Timer(1.0, lambda: webbrowser.open(f"http://localhost:{port}/tv")).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n  Tschüss und frohe Weihnachten!")


if __name__ == "__main__":
    main()
