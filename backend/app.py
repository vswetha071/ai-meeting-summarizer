
import os
import re
import json
import uuid
import time
import sqlite3
from datetime import datetime, timedelta
from functools import wraps

import whisper
import torch
import numpy as np

from flask import Flask, request, jsonify, session
from flask_cors import CORS
from werkzeug.utils import secure_filename
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


# ==========================================
# CONFIGURATION
# ==========================================

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")
DATABASE = os.path.join(BASE_DIR, "meetings.db")

load_dotenv(os.path.join(BASE_DIR, ".env"))

os.makedirs(UPLOAD_FOLDER, exist_ok=True)

ALLOWED_EXTENSIONS = {
    "mp3", "wav", "m4a", "mp4", "mpeg", "webm"
}

app = Flask(__name__)

app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024

SECRET_KEY = os.environ.get("FLASK_SECRET_KEY")

if not SECRET_KEY:
    raise RuntimeError(
        "FLASK_SECRET_KEY is missing. Add it to backend/.env"
    )

app.config["SECRET_KEY"] = SECRET_KEY
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = (
    os.environ.get("COOKIE_SECURE", "false").lower() == "true"
)
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(hours=8)

LOCAL_DEV_ORIGINS = r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"

CORS(
    app,
    resources={r"/*": {"origins": LOCAL_DEV_ORIGINS}},
    supports_credentials=True
)

try:
    torch.set_num_threads(min(4, os.cpu_count() or 1))
except Exception:
    pass


# ==========================================
# LOAD WHISPER
# ==========================================

print("Loading Whisper Tiny model...")

model = whisper.load_model("tiny")

print("Whisper model loaded successfully!")


# ==========================================
# DATABASE
# ==========================================

def get_db():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_database():

    connection = get_db()

    connection.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    connection.execute("""
        CREATE TABLE IF NOT EXISTS meetings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            filename TEXT NOT NULL,
            meeting_date TEXT NOT NULL,
            transcript TEXT NOT NULL,
            summary_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            user_id INTEGER,
            FOREIGN KEY(user_id) REFERENCES users(id)
        )
    """)

    meeting_columns = {
        row["name"] for row in
        connection.execute("PRAGMA table_info(meetings)").fetchall()
    }

    if "user_id" not in meeting_columns:
        connection.execute(
            "ALTER TABLE meetings ADD COLUMN user_id INTEGER"
        )

    connection.execute("""
        CREATE TABLE IF NOT EXISTS action_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            meeting_id INTEGER NOT NULL,
            task TEXT NOT NULL,
            assigned_to TEXT DEFAULT 'Not specified',
            deadline TEXT DEFAULT 'Not specified',
            status TEXT DEFAULT 'Pending',
            source_sentence TEXT DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(meeting_id) REFERENCES meetings(id)
                ON DELETE CASCADE
        )
    """)

    columns = {
        row["name"] for row in
        connection.execute("PRAGMA table_info(action_items)").fetchall()
    }

    migrations = {
        "assigned_to": "TEXT DEFAULT 'Not specified'",
        "deadline": "TEXT DEFAULT 'Not specified'",
        "status": "TEXT DEFAULT 'Pending'",
        "source_sentence": "TEXT DEFAULT ''",
        "created_at": "TEXT DEFAULT ''"
    }

    for column, definition in migrations.items():
        if column not in columns:
            connection.execute(
                f"ALTER TABLE action_items ADD COLUMN {column} {definition}"
            )

    # Restore old action items if they exist in saved summaries.
    old_meetings = connection.execute(
        "SELECT id, summary_json FROM meetings"
    ).fetchall()

    for meeting in old_meetings:

        count = connection.execute(
            "SELECT COUNT(*) FROM action_items WHERE meeting_id = ?",
            (meeting["id"],)
        ).fetchone()[0]

        if count == 0:
            try:
                summary = json.loads(meeting["summary_json"])

                for item in summary.get("action_item_details", []):
                    if not isinstance(item, dict):
                        continue

                    task = str(item.get("task", "")).strip()

                    if not task:
                        continue

                    connection.execute("""
                        INSERT INTO action_items
                        (meeting_id, task, assigned_to, deadline,
                         status, source_sentence, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    """, (
                        meeting["id"],
                        task,
                        item.get("assigned_to", "Not specified"),
                        item.get("deadline", "Not specified"),
                        item.get("status", "Pending"),
                        item.get("source_sentence", ""),
                        datetime.now().isoformat(timespec="seconds")
                    ))

            except (ValueError, TypeError, AttributeError):
                pass

    connection.commit()
    connection.close()


def login_required(function):

    @wraps(function)
    def decorated(*args, **kwargs):

        if not session.get("user_id"):
            return jsonify({
                "error": "Please log in to continue."
            }), 401

        return function(*args, **kwargs)

    return decorated


initialize_database()


# ==========================================
# AUTHENTICATION
# ==========================================

@app.route("/auth/register", methods=["POST"])
def register():

    data = request.get_json(silent=True) or {}

    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")

    if not name or not email or not password:
        return jsonify({
            "error": "Name, email and password are required."
        }), 400

    if len(password) < 8:
        return jsonify({
            "error": "Password must contain at least 8 characters."
        }), 400

    if len(email) > 254 or "@" not in email:
        return jsonify({
            "error": "Enter a valid email address."
        }), 400

    connection = get_db()

    try:
        connection.execute("BEGIN IMMEDIATE")

        cursor = connection.execute("""
            INSERT INTO users
            (name, email, password_hash, created_at)
            VALUES (?, ?, ?, ?)
        """, (
            name,
            email,
            generate_password_hash(password),
            datetime.now().isoformat(timespec="seconds")
        ))

        user_id = cursor.lastrowid

        # Preserve existing unassigned meeting records.
        user_count = connection.execute(
            "SELECT COUNT(*) FROM users"
        ).fetchone()[0]

        if user_count == 1:
            connection.execute(
                "UPDATE meetings SET user_id = ? WHERE user_id IS NULL",
                (user_id,)
            )

        connection.commit()

    except sqlite3.IntegrityError:
        connection.rollback()
        return jsonify({
            "error": "An account with this email already exists."
        }), 409

    finally:
        connection.close()

    session.clear()
    session.permanent = True
    session["user_id"] = user_id
    session["user_name"] = name
    session["user_email"] = email

    return jsonify({
        "message": "Account created successfully.",
        "user": {
            "id": user_id,
            "name": name,
            "email": email
        }
    }), 201


@app.route("/auth/login", methods=["POST"])
def login():

    data = request.get_json(silent=True) or {}

    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")

    if not email or not password:
        return jsonify({
            "error": "Email and password are required."
        }), 400

    connection = get_db()

    user = connection.execute("""
        SELECT id, name, email, password_hash
        FROM users
        WHERE email = ?
    """, (email,)).fetchone()

    connection.close()

    if user is None:
        return jsonify({
            "error": "Incorrect email or password."
        }), 401

    if not check_password_hash(user["password_hash"], password):
        return jsonify({
            "error": "Incorrect email or password."
        }), 401

    session.clear()
    session.permanent = True

    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    session["user_email"] = user["email"]

    return jsonify({
        "message": "Login successful.",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"]
        }
    })


@app.route("/auth/logout", methods=["POST"])
def logout():

    session.clear()

    return jsonify({
        "message": "Logged out successfully."
    })


@app.route("/auth/me", methods=["GET"])
@login_required
def current_user():

    return jsonify({
        "user": {
            "id": session["user_id"],
            "name": session.get("user_name", ""),
            "email": session.get("user_email", "")
        }
    })


# ==========================================
# TRANSCRIPT HELPERS
# ==========================================

def allowed_file(filename):

    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


def clean_transcript(text):

    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\b(um|uh|erm)\b", "", text, flags=re.I)

    return text.strip()


def split_sentences(text):

    parts = re.split(r"(?<=[.!?])\s+|[\r\n]+", text)

    return [
        part.strip()
        for part in parts
        if len(part.strip().split()) >= 4
    ]


def remove_noise(sentences):

    patterns = [
        r"^show of hands\b",
        r"^those in support\b",
        r"^those opposed\b",
        r"^can i get a mover\b",
        r"^can i get a seconder\b"
    ]

    return [
        sentence for sentence in sentences
        if not any(re.search(p, sentence, re.I) for p in patterns)
    ]


# ==========================================
# TF-IDF SUMMARIZATION
# ==========================================

def rank_sentences(sentences, limit=6):

    if not sentences:
        return []

    if len(sentences) <= limit:
        return sentences

    try:

        vectorizer = TfidfVectorizer(
            stop_words="english",
            ngram_range=(1, 2),
            max_features=5000,
            sublinear_tf=True
        )

        matrix = vectorizer.fit_transform(sentences)

        centroid = np.asarray(matrix.mean(axis=0))

        scores = cosine_similarity(
            matrix, centroid
        ).flatten()

        selected = []

        for index in np.argsort(scores)[::-1]:

            if len(selected) >= limit:
                break

            duplicate = False

            for previous in selected:

                similarity = cosine_similarity(
                    matrix[index],
                    matrix[previous]
                )[0][0]

                if similarity > 0.80:
                    duplicate = True
                    break

            if not duplicate:
                selected.append(index)

        selected.sort()

        return [sentences[i] for i in selected]

    except ValueError:
        return sentences[:limit]


# ==========================================
# DECISION EXTRACTION
# ==========================================

DECISION_PATTERNS = [
    r"\bdecided that\b",
    r"\bdecided to\b",
    r"\bit was decided\b",
    r"\bapproved\b",
    r"\bmotion was carried\b",
    r"\bmotion carried\b",
    r"\bresolution was passed\b",
    r"\bresolution was adopted\b",
    r"\bresolved that\b",
    r"\bagreed that\b",
    r"\bagreed to\b",
    r"\baccepted as information\b"
]


def extract_decisions(sentences):

    results = []
    seen = set()

    for sentence in sentences:

        if any(re.search(p, sentence, re.I) for p in DECISION_PATTERNS):

            key = sentence.lower()

            if key not in seen:
                seen.add(key)
                results.append(sentence)

    return results[:15]


# ==========================================
# ACTION ITEM EXTRACTION
# ==========================================

ACTION_PATTERNS = [
    r"\bwill\s+(?:complete|prepare|review|submit|send|create|develop|design|test|check|update|provide|share|organize|schedule|arrange|implement|contact|finish|coordinate|follow up|ensure|investigate|analyze|work on)\b",
    r"\bshall\s+\w+",
    r"\bmust\s+\w+",
    r"\bneeds to\s+\w+",
    r"\bneed to\s+\w+",
    r"\bhas to\s+\w+",
    r"\bhave to\s+\w+",
    r"\bis responsible for\b",
    r"\bare responsible for\b",
    r"\bassigned to\b",
    r"\baction item\b"
]


def extract_owner(sentence):

    patterns = [
        r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:will|shall|must|needs to|has to)\b",
        r"\bassigned to\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b"
    ]

    for pattern in patterns:

        match = re.search(pattern, sentence)

        if match:
            return match.group(1)

    return "Not specified"


def extract_deadline(sentence):

    pattern = (
        r"\b(?:by|before|until|within|on)\s+"
        r"(?:next\s+)?"
        r"(?:monday|tuesday|wednesday|thursday|friday|"
        r"saturday|sunday|tomorrow|today|\d+\s+days?|"
        r"\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\b"
    )

    match = re.search(pattern, sentence, re.I)

    return match.group(0) if match else "Not specified"


def extract_action_items(sentences):

    actions = []
    seen = set()

    for sentence in sentences:

        if not any(
            re.search(p, sentence, re.I)
            for p in ACTION_PATTERNS
        ):
            continue

        if len(sentence.split()) < 5:
            continue

        key = re.sub(r"\W+", "", sentence.lower())

        if key in seen:
            continue

        seen.add(key)

        actions.append({
            "task": sentence,
            "assigned_to": extract_owner(sentence),
            "deadline": extract_deadline(sentence),
            "status": "Pending",
            "source_sentence": sentence
        })

    return actions[:20]


# ==========================================
# GENERATE MEETING MINUTES
# ==========================================

def generate_structured_summary(transcript):

    sentences = split_sentences(transcript)

    useful = remove_noise(sentences) or sentences

    overview = rank_sentences(useful, 3)
    discussion = rank_sentences(useful, 7)
    decisions = extract_decisions(useful)
    actions = extract_action_items(useful)

    return {
        "meeting_title": "Meeting Minutes",
        "meeting_date": datetime.now().strftime("%d-%m-%Y"),
        "overview": " ".join(overview),
        "discussion_points": discussion,
        "decisions": decisions,
        "action_items": [
            item["task"] for item in actions
        ],
        "action_item_details": actions,
        "conclusion": (
            "Review the discussion points, decisions and action items "
            "before sharing these meeting minutes."
        )
    }


# ==========================================
# SAVE MEETING AND TASKS
# ==========================================

def save_meeting(filename, transcript, summary, user_id):

    connection = get_db()

    cursor = connection.execute("""
        INSERT INTO meetings
        (filename, meeting_date, transcript, summary_json,
         created_at, user_id)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (
        filename,
        datetime.now().strftime("%d-%m-%Y"),
        transcript,
        json.dumps(summary),
        datetime.now().isoformat(timespec="seconds"),
        user_id
    ))

    meeting_id = cursor.lastrowid

    for item in summary.get("action_item_details", []):

        connection.execute("""
            INSERT INTO action_items
            (meeting_id, task, assigned_to, deadline, status,
             source_sentence, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            meeting_id,
            item["task"],
            item["assigned_to"],
            item["deadline"],
            item["status"],
            item["source_sentence"],
            datetime.now().isoformat(timespec="seconds")
        ))

    connection.commit()
    connection.close()

    return meeting_id


# ==========================================
# HEALTH CHECK
# ==========================================

@app.route("/", methods=["GET"])
def home():

    return jsonify({
        "status": "success",
        "message": "AI Meeting Summarizer backend is running"
    })


@app.route("/health", methods=["GET"])
def health_check():

    return jsonify({
        "status": "success",
        "message": "Flask backend is working"
    })


# ==========================================
# UPLOAD AND TRANSCRIBE AUDIO
# ==========================================

@app.route("/upload", methods=["POST"])
@login_required
def upload_audio():

    if "file" not in request.files:
        return jsonify({
            "error": "No audio file received"
        }), 400

    file = request.files["file"]

    if not file.filename:
        return jsonify({
            "error": "Please select an audio file"
        }), 400

    if not allowed_file(file.filename):
        return jsonify({
            "error": "Unsupported audio format"
        }), 400

    filename = secure_filename(file.filename)

    unique_name = uuid.uuid4().hex + "_" + filename

    audio_path = os.path.join(UPLOAD_FOLDER, unique_name)

    file.save(audio_path)

    started = time.time()

    try:

        transcription_start = time.time()

        result = model.transcribe(
            audio_path,
            language="en",
            task="transcribe",
            fp16=False,
            beam_size=1,
            best_of=1,
            temperature=0,
            condition_on_previous_text=False,
            verbose=False
        )

        transcript = clean_transcript(
            result.get("text", "")
        )

        transcription_time = time.time() - transcription_start

        if not transcript:
            return jsonify({
                "error": "No speech was detected in this audio."
            }), 422

        summary_start = time.time()

        summary = generate_structured_summary(transcript)

        summary_time = time.time() - summary_start

        meeting_id = save_meeting(
            filename,
            transcript,
            summary,
            session["user_id"]
        )

        return jsonify({
            "message": "Meeting processed successfully",
            "meeting_id": meeting_id,
            "filename": filename,
            "meeting_date": datetime.now().strftime("%d-%m-%Y"),
            "transcript": transcript,
            "structured_summary": summary,
            "processing_times": {
                "transcription_seconds": round(transcription_time, 2),
                "summary_seconds": round(summary_time, 2),
                "total_seconds": round(time.time() - started, 2)
            }
        })

    except Exception as error:

        app.logger.exception("Audio processing failed")

        return jsonify({
            "error": "Failed to process audio",
            "details": str(error)
        }), 500

    finally:

        if os.path.exists(audio_path):
            try:
                os.remove(audio_path)
            except OSError:
                pass


# ==========================================
# MEETING HISTORY
# ==========================================

@app.route("/meetings", methods=["GET"])
@login_required
def get_meetings():

    connection = get_db()

    rows = connection.execute("""
        SELECT id, filename, meeting_date, created_at
        FROM meetings
        WHERE user_id = ?
        ORDER BY id DESC
    """, (session["user_id"],)).fetchall()

    connection.close()

    return jsonify({
        "meetings": [dict(row) for row in rows]
    })


@app.route("/meetings/<int:meeting_id>", methods=["GET"])
@login_required
def get_meeting(meeting_id):

    connection = get_db()

    row = connection.execute("""
        SELECT *
        FROM meetings
        WHERE id = ? AND user_id = ?
    """, (
        meeting_id,
        session["user_id"]
    )).fetchone()

    if row is None:
        connection.close()
        return jsonify({
            "error": "Meeting not found"
        }), 404

    meeting = dict(row)

    try:
        summary = json.loads(meeting["summary_json"])
    except (ValueError, TypeError):
        summary = {}

    task_rows = connection.execute("""
        SELECT *
        FROM action_items
        WHERE meeting_id = ?
        ORDER BY id ASC
    """, (meeting_id,)).fetchall()

    connection.close()

    tasks = [dict(task) for task in task_rows]

    summary["action_item_details"] = [
        {
            "id": task["id"],
            "task": task["task"],
            "assigned_to": task["assigned_to"],
            "deadline": task["deadline"],
            "status": task["status"],
            "source_sentence": task["source_sentence"]
        }
        for task in tasks
    ]

    summary["action_items"] = [
        task["task"] for task in tasks
    ]

    meeting["structured_summary"] = summary
    meeting.pop("summary_json", None)

    return jsonify(meeting)


# ==========================================
# ADD ACTION ITEM
# ==========================================

@app.route("/meetings/<int:meeting_id>/tasks", methods=["POST"])
@login_required
def add_task(meeting_id):

    data = request.get_json(silent=True) or {}

    task = data.get("task", "")

    if not isinstance(task, str) or not task.strip():
        return jsonify({
            "error": "Task description is required"
        }), 400

    connection = get_db()

    meeting = connection.execute("""
        SELECT id
        FROM meetings
        WHERE id = ? AND user_id = ?
    """, (
        meeting_id,
        session["user_id"]
    )).fetchone()

    if meeting is None:
        connection.close()
        return jsonify({
            "error": "Meeting not found"
        }), 404

    cursor = connection.execute("""
        INSERT INTO action_items
        (meeting_id, task, assigned_to, deadline, status,
         source_sentence, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (
        meeting_id,
        task.strip(),
        str(data.get("assigned_to", "Not specified")).strip(),
        str(data.get("deadline", "Not specified")).strip(),
        "Pending",
        "Manually added",
        datetime.now().isoformat(timespec="seconds")
    ))

    task_id = cursor.lastrowid

    connection.commit()

    row = connection.execute(
        "SELECT * FROM action_items WHERE id = ?",
        (task_id,)
    ).fetchone()

    connection.close()

    return jsonify({
        "message": "Task added successfully",
        "task": dict(row)
    }), 201


# ==========================================
# UPDATE ACTION ITEM
# ==========================================

@app.route("/tasks/<int:task_id>", methods=["PUT"])
@login_required
def update_task(task_id):

    data = request.get_json(silent=True) or {}

    allowed_statuses = [
        "Pending",
        "In Progress",
        "Completed"
    ]

    connection = get_db()

    old = connection.execute("""
        SELECT action_items.*
        FROM action_items
        JOIN meetings
        ON meetings.id = action_items.meeting_id
        WHERE action_items.id = ?
        AND meetings.user_id = ?
    """, (
        task_id,
        session["user_id"]
    )).fetchone()

    if old is None:
        connection.close()
        return jsonify({
            "error": "Task not found"
        }), 404

    task = data.get("task", old["task"])
    assigned_to = data.get("assigned_to", old["assigned_to"])
    deadline = data.get("deadline", old["deadline"])
    status = data.get("status", old["status"])

    if not isinstance(task, str) or not task.strip():
        connection.close()
        return jsonify({
            "error": "Task description cannot be empty"
        }), 400

    if status not in allowed_statuses:
        connection.close()
        return jsonify({
            "error": "Invalid task status"
        }), 400

    connection.execute("""
        UPDATE action_items
        SET task = ?, assigned_to = ?, deadline = ?, status = ?
        WHERE id = ?
    """, (
        task.strip(),
        str(assigned_to).strip(),
        str(deadline).strip(),
        status,
        task_id
    ))

    connection.commit()

    updated = connection.execute(
        "SELECT * FROM action_items WHERE id = ?",
        (task_id,)
    ).fetchone()

    connection.close()

    return jsonify({
        "message": "Task updated successfully",
        "task": dict(updated)
    })


# ==========================================
# DELETE ACTION ITEM
# ==========================================

@app.route("/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def delete_task(task_id):

    connection = get_db()

    cursor = connection.execute("""
        DELETE FROM action_items
        WHERE id = ?
        AND meeting_id IN (
            SELECT id FROM meetings WHERE user_id = ?
        )
    """, (
        task_id,
        session["user_id"]
    ))

    connection.commit()
    connection.close()

    if cursor.rowcount == 0:
        return jsonify({
            "error": "Task not found"
        }), 404

    return jsonify({
        "message": "Task deleted successfully"
    })


# ==========================================
# DASHBOARD STATISTICS
# ==========================================

@app.route("/stats", methods=["GET"])
@login_required
def dashboard_stats():

    connection = get_db()

    total_meetings = connection.execute("""
        SELECT COUNT(*)
        FROM meetings
        WHERE user_id = ?
    """, (session["user_id"],)).fetchone()[0]

    total_actions = connection.execute("""
        SELECT COUNT(*)
        FROM action_items
        JOIN meetings
        ON meetings.id = action_items.meeting_id
        WHERE meetings.user_id = ?
    """, (session["user_id"],)).fetchone()[0]

    rows = connection.execute("""
        SELECT summary_json
        FROM meetings
        WHERE user_id = ?
    """, (session["user_id"],)).fetchall()

    total_decisions = 0

    for row in rows:

        try:
            summary = json.loads(row["summary_json"])
            total_decisions += len(summary.get("decisions", []))
        except (ValueError, TypeError):
            pass

    connection.close()

    return jsonify({
        "total_meetings": total_meetings,
        "summaries_generated": total_meetings,
        "total_action_items": total_actions,
        "total_decisions": total_decisions
    })


# ==========================================
# ERROR HANDLERS
# ==========================================

@app.errorhandler(413)
def file_too_large(error):

    return jsonify({
        "error": "Audio file is too large. Maximum size is 200 MB."
    }), 413


@app.errorhandler(404)
def not_found(error):

    return jsonify({
        "error": "API endpoint not found"
    }), 404


# ==========================================
# START SERVER
# ==========================================

if __name__ == "__main__":

    print("Starting AI Meeting Summarizer...")

    app.run(
        host="127.0.0.1",
        port=5001,
        debug=False,
        use_reloader=False
    )
