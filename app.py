import os
import json
import socket
import requests as req_lib
from bs4 import BeautifulSoup
import psycopg2
import psycopg2.extras
from flask import Flask, g, jsonify, request, render_template

app = Flask(__name__)


# ── DB connection ───────────────────────────────────────────────────────────

def get_db_url():
    return os.environ.get("DATABASE_URL")

def get_db():
    if "db" not in g:
        url = get_db_url()
        if not url:
            raise RuntimeError("DATABASE_URL environment variable is not set.")
        g.db = psycopg2.connect(url, cursor_factory=psycopg2.extras.RealDictCursor)
    return g.db

@app.teardown_appcontext
def close_db(e=None):
    db = g.pop("db", None)
    if db and not db.closed:
        db.close()


# ── Schema ─────────────────────────────────────────────────────────────────

TABLES = [
    """CREATE TABLE IF NOT EXISTS properties (
        id SERIAL PRIMARY KEY,
        address TEXT NOT NULL,
        asking_price REAL,
        listing_url TEXT,
        property_type TEXT DEFAULT 'house',
        status TEXT DEFAULT 'active',
        acreage REAL,
        est_rehab_cost REAL,
        proj_airbnb_revenue REAL,
        distance_from_nyc TEXT,
        zoning TEXT,
        water_source TEXT DEFAULT 'unknown',
        sewer_type TEXT DEFAULT 'unknown',
        deal_score TEXT DEFAULT 'neutral',
        deal_analysis TEXT,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE IF NOT EXISTS people (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'broker',
        brokerage TEXT,
        phone TEXT,
        email TEXT,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE IF NOT EXISTS property_people (
        property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE,
        person_id  INTEGER REFERENCES people(id)     ON DELETE CASCADE,
        PRIMARY KEY (property_id, person_id)
    )""",
    """CREATE TABLE IF NOT EXISTS next_steps (
        id SERIAL PRIMARY KEY,
        property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        due_date TEXT,
        done INTEGER DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )""",
]

MIGRATION_COLUMNS = [
    ("properties", "zoning",        "TEXT"),
    ("properties", "water_source",  "TEXT DEFAULT 'unknown'"),
    ("properties", "sewer_type",    "TEXT DEFAULT 'unknown'"),
    ("properties", "deal_score",    "TEXT DEFAULT 'neutral'"),
    ("properties", "deal_analysis", "TEXT"),
]

def init_db():
    url = get_db_url()
    if not url:
        return
    conn = psycopg2.connect(url)
    try:
        with conn.cursor() as cur:
            for sql in TABLES:
                cur.execute(sql)
            for table, col, col_type in MIGRATION_COLUMNS:
                cur.execute(
                    f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {col_type}"
                )
        conn.commit()
    finally:
        conn.close()

try:
    init_db()
except Exception as _e:
    print(f"DB init warning: {_e}")


# ── Helpers ────────────────────────────────────────────────────────────────

def q(db, sql, params=()):
    """Execute a query and return the cursor (supports .fetchall / .fetchone)."""
    sql = sql.replace("?", "%s")          # sqlite compat shim
    cur = db.cursor()
    cur.execute(sql, params)
    return cur

def get_anthropic_key():
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        key_file = os.path.join(os.path.dirname(__file__), "api_key.txt")
        if os.path.exists(key_file):
            key = open(key_file).read().strip()
    return key


# ── Main page ──────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


# ── Properties ─────────────────────────────────────────────────────────────

@app.route("/api/properties", methods=["GET"])
def list_properties():
    db = get_db()
    rows = q(db, "SELECT * FROM properties ORDER BY created_at DESC").fetchall()
    result = []
    for r in rows:
        p = dict(r)
        if p.get("deal_analysis"):
            try:
                p["deal_analysis"] = json.loads(p["deal_analysis"])
            except Exception:
                p["deal_analysis"] = None
        result.append(p)
    return jsonify(result)


@app.route("/api/properties", methods=["POST"])
def create_property():
    d = request.json
    db = get_db()
    cur = q(db,
        """INSERT INTO properties
           (address, asking_price, listing_url, property_type, status,
            acreage, est_rehab_cost, proj_airbnb_revenue, distance_from_nyc,
            zoning, water_source, sewer_type, deal_score, deal_analysis, notes)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           RETURNING id""",
        (d.get("address"), d.get("asking_price"), d.get("listing_url"),
         d.get("property_type", "house"), d.get("status", "active"),
         d.get("acreage"), d.get("est_rehab_cost"), d.get("proj_airbnb_revenue"),
         d.get("distance_from_nyc"), d.get("zoning"),
         d.get("water_source", "unknown"), d.get("sewer_type", "unknown"),
         d.get("deal_score", "neutral"),
         json.dumps(d["deal_analysis"]) if d.get("deal_analysis") else None,
         d.get("notes")),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    row = q(db, "SELECT * FROM properties WHERE id=?", (new_id,)).fetchone()
    p = dict(row)
    if p.get("deal_analysis"):
        try: p["deal_analysis"] = json.loads(p["deal_analysis"])
        except: p["deal_analysis"] = None
    return jsonify(p), 201


@app.route("/api/properties/<int:pid>", methods=["GET"])
def get_property(pid):
    row = q(get_db(), "SELECT * FROM properties WHERE id=?", (pid,)).fetchone()
    if not row:
        return jsonify({"error": "not found"}), 404
    return jsonify(dict(row))


@app.route("/api/properties/<int:pid>", methods=["PUT"])
def update_property(pid):
    d = request.json
    db = get_db()
    q(db,
        """UPDATE properties SET
           address=?, asking_price=?, listing_url=?, property_type=?, status=?,
           acreage=?, est_rehab_cost=?, proj_airbnb_revenue=?, distance_from_nyc=?,
           zoning=?, water_source=?, sewer_type=?, deal_score=?, deal_analysis=?, notes=?
           WHERE id=?""",
        (d.get("address"), d.get("asking_price"), d.get("listing_url"),
         d.get("property_type"), d.get("status"),
         d.get("acreage"), d.get("est_rehab_cost"), d.get("proj_airbnb_revenue"),
         d.get("distance_from_nyc"), d.get("zoning"),
         d.get("water_source", "unknown"), d.get("sewer_type", "unknown"),
         d.get("deal_score", "neutral"),
         json.dumps(d["deal_analysis"]) if d.get("deal_analysis") else None,
         d.get("notes"), pid),
    )
    db.commit()
    row = q(db, "SELECT * FROM properties WHERE id=?", (pid,)).fetchone()
    p = dict(row)
    if p.get("deal_analysis"):
        try: p["deal_analysis"] = json.loads(p["deal_analysis"])
        except: p["deal_analysis"] = None
    return jsonify(p)


@app.route("/api/properties/<int:pid>", methods=["DELETE"])
def delete_property(pid):
    db = get_db()
    q(db, "DELETE FROM properties WHERE id=?", (pid,))
    db.commit()
    return "", 204


# ── People ─────────────────────────────────────────────────────────────────

@app.route("/api/people", methods=["GET"])
def list_people():
    db = get_db()
    rows = q(db, "SELECT * FROM people ORDER BY name").fetchall()
    result = []
    for r in rows:
        p = dict(r)
        props = q(db,
            """SELECT pr.id, pr.address, pr.listing_url FROM properties pr
               JOIN property_people pp ON pp.property_id = pr.id
               WHERE pp.person_id=?""",
            (p["id"],),
        ).fetchall()
        p["properties"] = [dict(x) for x in props]
        result.append(p)
    return jsonify(result)


@app.route("/api/people", methods=["POST"])
def create_person():
    d = request.json
    db = get_db()
    cur = q(db,
        "INSERT INTO people (name, role, brokerage, phone, email, notes) VALUES (?,?,?,?,?,?) RETURNING id",
        (d.get("name"), d.get("role", "broker"), d.get("brokerage"),
         d.get("phone"), d.get("email"), d.get("notes")),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    row = q(db, "SELECT * FROM people WHERE id=?", (new_id,)).fetchone()
    return jsonify(dict(row)), 201


@app.route("/api/people/<int:pid>", methods=["PUT"])
def update_person(pid):
    d = request.json
    db = get_db()
    q(db,
        "UPDATE people SET name=?, role=?, brokerage=?, phone=?, email=?, notes=? WHERE id=?",
        (d.get("name"), d.get("role"), d.get("brokerage"),
         d.get("phone"), d.get("email"), d.get("notes"), pid),
    )
    db.commit()
    row = q(db, "SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    return jsonify(dict(row))


@app.route("/api/people/<int:pid>", methods=["DELETE"])
def delete_person(pid):
    db = get_db()
    q(db, "DELETE FROM people WHERE id=?", (pid,))
    db.commit()
    return "", 204


# ── Property ↔ Person links ────────────────────────────────────────────────

@app.route("/api/properties/<int:pid>/people", methods=["POST"])
def link_person(pid):
    person_id = request.json.get("person_id")
    db = get_db()
    q(db,
        "INSERT INTO property_people (property_id, person_id) VALUES (?,?) ON CONFLICT DO NOTHING",
        (pid, person_id),
    )
    db.commit()
    return "", 204


@app.route("/api/properties/<int:pid>/people/<int:person_id>", methods=["DELETE"])
def unlink_person(pid, person_id):
    db = get_db()
    q(db,
        "DELETE FROM property_people WHERE property_id=? AND person_id=?",
        (pid, person_id),
    )
    db.commit()
    return "", 204


# ── Merge duplicate people ─────────────────────────────────────────────────

@app.route("/api/people/merge-duplicates", methods=["POST"])
def merge_duplicates():
    db = get_db()
    rows = q(db, "SELECT * FROM people ORDER BY id").fetchall()

    groups = {}
    for r in rows:
        key = r["name"].strip().lower()
        groups.setdefault(key, []).append(dict(r))

    merged_count = 0
    for group in groups.values():
        if len(group) < 2:
            continue
        def link_count(p):
            return q(db, "SELECT COUNT(*) as c FROM property_people WHERE person_id=?", (p["id"],)).fetchone()["c"]
        group.sort(key=lambda p: (-link_count(p), p["id"]))
        keeper, duplicates = group[0], group[1:]
        updates = {}
        for field in ("brokerage", "phone", "email", "notes"):
            if not keeper.get(field):
                for dup in duplicates:
                    if dup.get(field):
                        updates[field] = dup[field]
                        break
        if updates:
            sets = ", ".join(f"{k}=%s" for k in updates)
            cur = db.cursor()
            cur.execute(f"UPDATE people SET {sets} WHERE id=%s", list(updates.values()) + [keeper["id"]])
        for dup in duplicates:
            dup_links = q(db, "SELECT property_id FROM property_people WHERE person_id=?", (dup["id"],)).fetchall()
            for link in dup_links:
                q(db, "INSERT INTO property_people (property_id, person_id) VALUES (?,?) ON CONFLICT DO NOTHING",
                  (link["property_id"], keeper["id"]))
            q(db, "DELETE FROM people WHERE id=?", (dup["id"],))
        merged_count += len(duplicates)

    db.commit()
    return jsonify({"merged": merged_count})


# ── Next Steps ─────────────────────────────────────────────────────────────

@app.route("/api/nextsteps", methods=["GET"])
def list_nextsteps():
    rows = q(get_db(),
        """SELECT ns.*, p.address as property_address
           FROM next_steps ns
           LEFT JOIN properties p ON p.id = ns.property_id
           ORDER BY ns.done ASC, ns.due_date ASC NULLS LAST, ns.created_at DESC"""
    ).fetchall()
    return jsonify([dict(r) for r in rows])


@app.route("/api/nextsteps", methods=["POST"])
def create_nextstep():
    d = request.json
    db = get_db()
    cur = q(db,
        "INSERT INTO next_steps (property_id, title, due_date, notes) VALUES (?,?,?,?) RETURNING id",
        (d.get("property_id") or None, d.get("title"),
         d.get("due_date") or None, d.get("notes")),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    row = q(db,
        """SELECT ns.*, p.address as property_address
           FROM next_steps ns LEFT JOIN properties p ON p.id=ns.property_id
           WHERE ns.id=?""", (new_id,),
    ).fetchone()
    return jsonify(dict(row)), 201


@app.route("/api/nextsteps/<int:nid>", methods=["PUT"])
def update_nextstep(nid):
    d = request.json
    db = get_db()
    q(db,
        "UPDATE next_steps SET property_id=?, title=?, due_date=?, done=?, notes=? WHERE id=?",
        (d.get("property_id") or None, d.get("title"),
         d.get("due_date") or None, d.get("done", 0), d.get("notes"), nid),
    )
    db.commit()
    row = q(db,
        """SELECT ns.*, p.address as property_address
           FROM next_steps ns LEFT JOIN properties p ON p.id=ns.property_id
           WHERE ns.id=?""", (nid,),
    ).fetchone()
    return jsonify(dict(row))


@app.route("/api/nextsteps/<int:nid>", methods=["DELETE"])
def delete_nextstep(nid):
    db = get_db()
    q(db, "DELETE FROM next_steps WHERE id=?", (nid,))
    db.commit()
    return "", 204


# ── Import / AI extraction ─────────────────────────────────────────────────

@app.route("/api/import", methods=["POST"])
def import_listing():
    d = request.json
    url  = (d.get("url")  or "").strip()
    text = (d.get("text") or "").strip()

    if url and not text:
        headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"}
        try:
            resp = req_lib.get(url, headers=headers, timeout=15)
            resp.raise_for_status()
            soup = BeautifulSoup(resp.text, "html.parser")
            for tag in soup(["script", "style", "nav", "header", "footer", "noscript"]):
                tag.decompose()
            text = soup.get_text(separator="\n", strip=True)[:7000]
        except Exception as e:
            return jsonify({"error": f"Could not fetch URL: {e}. Try pasting the listing text instead."}), 400

    if not text:
        return jsonify({"error": "No content to parse."}), 400

    api_key = get_anthropic_key()
    if not api_key:
        return jsonify({"error": "No API key found. Add ANTHROPIC_API_KEY to Vercel environment variables."}), 400

    try:
        import anthropic
        client = anthropic.Anthropic(api_key=api_key)

        prompt = f"""You are extracting real estate listing data for an Airbnb investor evaluating upstate New York properties. Return ONLY valid JSON — no markdown, no explanation.

For each field found, include the extracted value and the exact source snippet from the text.

Return this JSON shape (omit fields not found):
{{
  "address":       {{"value": "123 Main St, Woodstock, NY 12498", "source": "exact text"}},
  "asking_price":  {{"value": 350000, "source": "List Price $350,000"}},
  "property_type": {{"value": "house", "source": "Single Family Residence"}},
  "acreage":       {{"value": 2.5, "source": "Lot Size: 2.50 Acres"}},
  "zoning":        {{"value": "Agricultural A-1", "source": "Zoning: A-1"}},
  "water_source":  {{"value": "well", "source": "Water: Well"}},
  "sewer_type":    {{"value": "septic", "source": "Sewer: Septic"}},
  "notes":         {{"value": "Brief summary of key property details", "source": "various"}},
  "deal_score":    {{"value": "neutral", "source": "AI assessment"}},
  "deal_analysis": {{
    "value": [
      {{"category": "Price / Value",     "score": "solid|neutral|bad", "reason": "one sentence with specific numbers if available"}},
      {{"category": "Airbnb Potential",  "score": "solid|neutral|bad", "reason": "one sentence about rental demand, nightly rate potential"}},
      {{"category": "Property Condition","score": "solid|neutral|bad", "reason": "one sentence about age, condition, what needs work"}},
      {{"category": "Location",          "score": "solid|neutral|bad", "reason": "one sentence about distance from NYC, nearby attractions"}},
      {{"category": "Utilities",         "score": "solid|neutral|bad", "reason": "one sentence about well/septic/municipal and what that means"}},
      {{"category": "Zoning / Land Use", "score": "solid|neutral|bad", "reason": "one sentence about whether STR is allowed, build potential"}}
    ],
    "source": "AI analysis"
  }},
  "broker": {{"name": "Jane Smith", "brokerage": "Catskill Realty", "phone": "(845) 555-0100", "email": "jane@example.com", "source": "Listed by..."}}
}}

Rules:
- asking_price: number only (no $, commas)
- acreage: number only
- property_type: "house" or "land" only
- water_source: "well", "municipal", or "unknown" only
- sewer_type: "septic", "connected", or "unknown" only
- deal_score: overall "solid", "neutral", or "bad"
- deal_analysis: always include all 6 categories
- broker: omit entirely if no agent/broker contact info found

Listing text:
{text}"""

        message = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=1500,
            messages=[{"role": "user", "content": prompt}],
        )

        raw = message.content[0].text.strip()
        if raw.startswith("```"):
            parts = raw.split("```")
            raw = parts[1].lstrip("json").strip() if len(parts) > 1 else raw

        return jsonify(json.loads(raw))

    except json.JSONDecodeError:
        return jsonify({"error": "AI returned invalid JSON. Please try again."}), 500
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ── Local dev entry point ───────────────────────────────────────────────────

if __name__ == "__main__":
    hostname = socket.gethostname()
    try:
        lan_ip = socket.gethostbyname(hostname)
    except Exception:
        lan_ip = "unknown"
    print(f"\n  Deal Tracker running!")
    print(f"  Local:   http://localhost:5001")
    print(f"  Network: http://{lan_ip}:5001  (share with partner)\n")
    app.run(host="0.0.0.0", port=5001, debug=True)
