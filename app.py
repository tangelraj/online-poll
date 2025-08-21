import os
import sqlite3
from pathlib import Path
from flask import Flask, render_template, jsonify, request, session

BASE_DIR = Path(__file__).parent
DB_PATH = BASE_DIR / "poll.db"

app = Flask(__name__)
# In production, set a real secret key from env: os.environ["SECRET_KEY"]
app.secret_key = os.environ.get("SECRET_KEY", "dev_secret_change_me")

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    """Create tables and seed a sample poll if none exist."""
    create = not DB_PATH.exists()
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS polls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            question TEXT NOT NULL
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS options (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            poll_id INTEGER NOT NULL,
            text TEXT NOT NULL,
            votes INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(poll_id) REFERENCES polls(id)
        )
    """)
    conn.commit()

    # seed a default poll if table empty
    cur.execute("SELECT COUNT(*) as cnt FROM polls")
    if cur.fetchone()["cnt"] == 0:
        cur.execute("INSERT INTO polls (question) VALUES (?)", (
            "Which frontend framework do you prefer?",))
        poll_id = cur.lastrowid
        seed_opts = ["React", "Vue", "Svelte", "Angular", "Other"]
        for opt in seed_opts:
            cur.execute("INSERT INTO options (poll_id, text, votes) VALUES (?, ?, 0)", (poll_id, opt))
        conn.commit()
    conn.close()

def get_current_poll_id():
    conn = get_db()
    row = conn.execute("SELECT id FROM polls ORDER BY id DESC LIMIT 1").fetchone()
    conn.close()
    return row["id"] if row else None

def poll_to_dict(poll_id):
    conn = get_db()
    poll_row = conn.execute("SELECT id, question FROM polls WHERE id = ?", (poll_id,)).fetchone()
    options = conn.execute("SELECT id, text, votes FROM options WHERE poll_id = ? ORDER BY id", (poll_id,)).fetchall()
    conn.close()
    opts = [{"id": o["id"], "text": o["text"], "votes": o["votes"]} for o in options]
    total = sum(o["votes"] for o in options)
    # add percentage for convenience
    for o in opts:
        o["pct"] = round((o["votes"] / total * 100) if total > 0 else 0.0, 1)
    return {"id": poll_row["id"], "question": poll_row["question"], "options": opts, "total_votes": total}

# initialize DB & seed
init_db()

@app.route("/")
def index():
    # Render page with initial poll data (so page works without JS).
    poll_id = get_current_poll_id()
    initial = poll_to_dict(poll_id) if poll_id else None
    # whether this client has voted for this poll (session-based)
    voted_polls = session.get("voted_polls", [])
    initial_voted = poll_id in voted_polls if poll_id else False
    return render_template("index.html", title="Online Poll", initial_poll=initial, initial_voted=initial_voted)

@app.route("/api/poll", methods=["GET"])
def api_poll():
    """Return the current poll (question + options + total) and whether the user already voted."""
    poll_id = get_current_poll_id()
    if not poll_id:
        return jsonify({"error": "no poll found"}), 404
    data = poll_to_dict(poll_id)
    data["user_voted"] = poll_id in session.get("voted_polls", [])
    return jsonify(data)

@app.route("/api/results", methods=["GET"])
def api_results():
    poll_id = get_current_poll_id()
    if not poll_id:
        return jsonify({"error": "no poll found"}), 404
    data = poll_to_dict(poll_id)
    data["user_voted"] = poll_id in session.get("voted_polls", [])
    return jsonify(data)

@app.route("/api/vote", methods=["POST"])
def api_vote():
    """Accepts JSON { "option_id": 7 }.
       Returns updated poll results on success.
       If the client already voted on this poll, returns 409 with a message.
    """
    payload = request.get_json(silent=True)
    if not payload or "option_id" not in payload:
        return jsonify({"error": "option_id is required"}), 400

    try:
        option_id = int(payload["option_id"])
    except (TypeError, ValueError):
        return jsonify({"error": "option_id must be an integer"}), 400

    conn = get_db()
    cur = conn.cursor()
    row = cur.execute("SELECT poll_id FROM options WHERE id = ?", (option_id,)).fetchone()
    if not row:
        conn.close()
        return jsonify({"error": "option not found"}), 404

    poll_id = row["poll_id"]
    voted_polls = session.get("voted_polls", [])

    if poll_id in voted_polls:
        # Already voted in this poll
        conn.close()
        return jsonify({"error": "already_voted", "message": "You have already voted in this poll."}), 409

    # increment vote
    cur.execute("UPDATE options SET votes = votes + 1 WHERE id = ?", (option_id,))
    conn.commit()
    conn.close()

    # mark this poll as voted for this client (stored in session cookie)
    voted_polls.append(poll_id)
    session["voted_polls"] = voted_polls

    # return fresh results
    results = poll_to_dict(poll_id)
    results["user_voted"] = True
    return jsonify(results), 200

if __name__ == "__main__":
    # for development only
    app.run(debug=True)
