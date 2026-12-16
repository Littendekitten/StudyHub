"""StudyCoins: the server picks the questions, keeps the answers, grades and writes the coins."""

from __future__ import annotations

import hashlib
import json
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from firebase_admin import firestore
from flask import jsonify, request

PER_ANSWER = 10
ROUND_SIZE = 10
MIN_SECONDS = 15
MAX_SECONDS = 30 * 60
SUBJECTS = ("aardrijkskunde", "wiskunde", "frans")

BANK = json.loads((Path(__file__).parent / "questions.json").read_text(encoding="utf-8"))
RANDOM = secrets.SystemRandom()


def day(offset: int = 0) -> str:
    return (datetime.now(ZoneInfo("Europe/Amsterdam")) + timedelta(days=offset)).strftime("%Y-%m-%d")


def math_question() -> dict:
    def make(q, right, wrong):
        return {"q": q, "right": str(right), "wrong": [str(value) for value in wrong]}

    kind = RANDOM.randrange(4)
    if kind == 0:
        a, b, x = RANDOM.randint(2, 9), RANDOM.randint(1, 12), RANDOM.randint(2, 9)
        return make(f"Bereken y bij y = {a}x + {b} als x = {x}.", a * x + b, [a * x - b, a + b + x, a * x + b + a])
    if kind == 1:
        factor, old = RANDOM.randint(2, 5), RANDOM.randint(3, 15)
        return make(f"Een zijde van {old} cm wordt vergroot met factor {factor}. Hoe lang wordt de zijde (in cm)?",
                    old * factor, [old + factor, old * factor + factor, old * (factor + 1) + 1])
    if kind == 2:
        n = RANDOM.randint(4, 20)
        return make(f"Wat is √{n * n}?", n, [n - 1, n + 1, n + 2])
    a, b, c = RANDOM.choice([(3, 4, 5), (5, 12, 13), (8, 15, 17), (7, 24, 25)])
    k = RANDOM.randint(1, 4)
    return make(f"Rechthoekszijden {a * k} cm en {b * k} cm. Hoe lang is de schuine zijde (in cm)?",
                c * k, [c * k + 1, (a + b) * k, (b - a) * k])


def build_round(subject: str) -> list[dict]:
    if subject == "wiskunde":
        unique = {}
        while len(unique) < ROUND_SIZE:
            item = math_question()
            unique[item["q"]] = item
        source = list(unique.values())
    else:
        source = RANDOM.sample(BANK[subject], ROUND_SIZE)
    questions = []
    for item in source:
        wrong = list(dict.fromkeys(value for value in item["wrong"] if value != item["right"]))
        options = [item["right"], *RANDOM.sample(wrong, min(3, len(wrong)))]
        RANDOM.shuffle(options)
        questions.append({"q": item["q"], "options": options, "answer": options.index(item["right"])})
    return questions


def apply_round(wallet: dict, questions: list[dict], choices: list) -> tuple[dict, int, list]:
    today = day()
    same_day = wallet.get("day") == today
    earned = list(wallet.get("earned", [])) if same_day else []
    results, gained = [], 0
    for item, choice in zip(questions, choices):
        correct = choice == item["answer"]
        results.append({"correct": correct, "answer": item["options"][item["answer"]]})
        key = hashlib.sha256(item["q"].encode("utf-8")).hexdigest()[:16]
        if correct and key not in earned:  # each question pays once per day
            earned.append(key)
            gained += PER_ANSWER
    streak, last_day = wallet.get("streak", 0), wallet.get("lastDay", "")
    if gained and last_day != today:
        streak = streak + 1 if last_day == day(-1) else 1
        last_day = today
    updated = {
        "coins": wallet.get("coins", 0) + gained,
        "streak": streak,
        "lastDay": last_day,
        "day": today,
        "todayCoins": (wallet.get("todayCoins", 0) if same_day else 0) + gained,
        "earned": earned,
    }
    return updated, gained, results


def register_coin_routes(app, db, authenticated) -> None:
    def error(message, status):
        return jsonify({"error": message}), status

    def account():
        """The signed-in user's uid, or None for anonymous (guest) accounts."""
        user = request.studyhub_user
        if user.get("firebase", {}).get("sign_in_provider") == "anonymous":
            return None
        return user["uid"]

    guest = "Gasten kunnen geen StudyCoins verdienen."

    @app.post("/api/coins/round")
    @authenticated
    def coin_round():
        uid = account()
        if not uid:
            return error(guest, 403)
        subject = (request.get_json(silent=True) or {}).get("subject")
        if subject not in SUBJECTS:
            return error("Onbekend vak.", 400)
        round_id, questions = secrets.token_hex(16), build_round(subject)
        # One open round per user. Browsers cannot read this collection.
        db.collection("coinRounds").document(uid).set(
            {"id": round_id, "createdAt": time.time(), "questions": json.dumps(questions)}
        )
        return jsonify({"id": round_id, "questions": [{"q": i["q"], "options": i["options"]} for i in questions]})

    @app.post("/api/coins/submit")
    @authenticated
    def coin_submit():
        uid = account()
        if not uid:
            return error(guest, 403)
        payload = request.get_json(silent=True) or {}
        choices = payload.get("choices")
        if not isinstance(choices, list) or len(choices) != ROUND_SIZE:
            return error("Ongeldige antwoorden.", 400)
        round_ref = db.collection("coinRounds").document(uid)
        wallet_ref = db.collection("wallets").document(uid)
        board_ref = db.collection("coinBoard").document(uid)

        @firestore.transactional
        def submit(transaction):
            round_snap = round_ref.get(transaction=transaction)
            wallet_snap = wallet_ref.get(transaction=transaction)
            board_snap = board_ref.get(transaction=transaction)
            data = round_snap.to_dict() if round_snap.exists else None
            if not data or data.get("id") != payload.get("id"):
                return error("Deze ronde is al ingeleverd of verlopen.", 409)
            age = time.time() - data["createdAt"]
            if age < MIN_SECONDS:
                return error("Dat ging erg snel. Wacht even en lever opnieuw in.", 429)
            if age > MAX_SECONDS:
                return error("Deze ronde is verlopen. Start een nieuwe.", 409)
            wallet, gained, results = apply_round(
                wallet_snap.to_dict() if wallet_snap.exists else {}, json.loads(data["questions"]), choices
            )
            transaction.delete(round_ref)
            transaction.set(wallet_ref, wallet)
            if board_snap.exists:
                transaction.update(board_ref, {"coins": wallet["coins"]})
            return jsonify({"gained": gained, "results": results})

        return submit(db.transaction())

    @app.post("/api/coins/board")
    @authenticated
    def coin_join():
        uid = account()
        if not uid:
            return error(guest, 403)
        name = str((request.get_json(silent=True) or {}).get("name", "")).strip()
        if not 2 <= len(name) <= 24 or "<" in name or ">" in name:
            return error("Kies een bijnaam van 2 tot 24 tekens.", 400)
        wallet = db.collection("wallets").document(uid).get()
        coins = wallet.to_dict().get("coins", 0) if wallet.exists else 0
        db.collection("coinBoard").document(uid).set({"name": name, "coins": coins})
        return jsonify({"ok": True})

    @app.delete("/api/coins/board")
    @authenticated
    def coin_leave():
        uid = account()
        if not uid:
            return error(guest, 403)
        db.collection("coinBoard").document(uid).delete()
        return jsonify({"ok": True})
