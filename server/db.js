const path = require("path");
const fs = require("fs");
const { DatabaseSync } = require("node:sqlite");

const dataDir = path.join(__dirname, "..", "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(path.join(dataDir, "bsvz.db"));
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    verein TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entered_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_name TEXT NOT NULL,
    subject_verein TEXT NOT NULL,
    disziplin TEXT NOT NULL,
    wettkampf TEXT NOT NULL,
    jahr INTEGER NOT NULL,
    kategorie TEXT,
    punkte REAL NOT NULL,
    rang INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT,
    location TEXT,
    start_date TEXT NOT NULL,
    end_date TEXT,
    description TEXT,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS event_registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(event_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS internal_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS anmeldungen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    typ TEXT NOT NULL,
    title TEXT NOT NULL,
    deadline TEXT NOT NULL,
    info TEXT,
    contact_name TEXT,
    contact_email TEXT,
    slots TEXT,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS anmeldung_teilnehmer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    anmeldung_id INTEGER NOT NULL REFERENCES anmeldungen(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    vorname TEXT NOT NULL,
    verein TEXT NOT NULL,
    jahrgang INTEGER,
    geb_datum TEXT,
    tel TEXT,
    lizenz TEXT,
    email TEXT,
    op REAL,
    fs REAL,
    bs REAL,
    slots TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS result_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    jahr INTEGER,
    disziplin TEXT,
    uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// One-off migration: add users.avatar_filename if it doesn't exist yet.
const userColumns = db.prepare("PRAGMA table_info(users)").all();
if (!userColumns.some((c) => c.name === "avatar_filename")) {
  db.exec("ALTER TABLE users ADD COLUMN avatar_filename TEXT");
}

// One-off migration: new accounts wait for admin approval (existing accounts stay approved).
if (!db.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "approved")) {
  db.exec("ALTER TABLE users ADD COLUMN approved INTEGER NOT NULL DEFAULT 1");
}

// One-off migration: optional sign-up link per calendar event.
const eventColumns = db.prepare("PRAGMA table_info(events)").all();
if (!eventColumns.some((c) => c.name === "link")) {
  db.exec("ALTER TABLE events ADD COLUMN link TEXT");
}

// One-off migration: calendar event can point to an online registration.
if (!db.prepare("PRAGMA table_info(events)").all().some((c) => c.name === "anmeldung_id")) {
  db.exec("ALTER TABLE events ADD COLUMN anmeldung_id INTEGER REFERENCES anmeldungen(id) ON DELETE SET NULL");
}

// One-off migration: calendar events can be internal (only visible to logged-in users).
if (!db.prepare("PRAGMA table_info(events)").all().some((c) => c.name === "visibility")) {
  db.exec("ALTER TABLE events ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'");
}

// One-off migration: documents are either a Schiessplan or a Resultat.
if (!db.prepare("PRAGMA table_info(result_documents)").all().some((c) => c.name === "art")) {
  db.exec("ALTER TABLE result_documents ADD COLUMN art TEXT NOT NULL DEFAULT 'resultat'");
}
// Renamed: "Lupi Bezirks-Einzelmatch" is now "Lupi Bezirksmatch".
db.exec("UPDATE result_documents SET disziplin = 'Lupi Bezirksmatch' WHERE disziplin = 'Lupi Bezirks-Einzelmatch'");

db.exec("UPDATE result_documents SET disziplin = 'Jugend Gewehr 300m' WHERE disziplin = 'Jugend / Nachwuchs'");

// One-off migration: earlier versions had results.user_id (self-entry only).
// If that old column is still around, rebuild the table with the new
// entered_by_user_id / subject_name / subject_verein columns instead.
const resultsColumns = db.prepare("PRAGMA table_info(results)").all();
if (resultsColumns.some((c) => c.name === "user_id")) {
  db.exec("DROP TABLE results");
  db.exec(`
    CREATE TABLE results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entered_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_name TEXT NOT NULL,
      subject_verein TEXT NOT NULL,
      disziplin TEXT NOT NULL,
      wettkampf TEXT NOT NULL,
      jahr INTEGER NOT NULL,
      kategorie TEXT,
      punkte REAL NOT NULL,
      rang INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
}

module.exports = db;
