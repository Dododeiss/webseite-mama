const path = require("path");
const fs = require("fs");
const express = require("express");
const multer = require("multer");
const db = require("../db");
const { requireAuth, requireAdmin } = require("../auth");

const router = express.Router();

const ALLOWED_DISZIPLINEN = [
  "Feldschiessen",
  "Feldstich",
  "Lupi Bezirksmatch",
  "Bezirksverbandsschiessen",
  "Bezirkskonkurrenz",
  "Bezirksmatch",
  "Jugend Gewehr 300m",
  "Goldig Züri-Träffer",
  "Jugend / Nachwuchs", // älterer Eintrag, wird weiterhin akzeptiert
  "Sonstiges",
];
// resultat = Rangliste/Resultat (nach Jahr geordnet); die anderen drei stehen oben ohne Jahreszahl.
const ALLOWED_ART = ["resultat", "schiessplan", "formular", "reglement"];

// Erlaubte Dateitypen mit den ersten Bytes, an denen man sie erkennt.
const FILE_TYPES = {
  ".pdf": [Buffer.from("%PDF")],
  ".docx": [Buffer.from("PK")],
  ".xlsx": [Buffer.from("PK")],
  ".doc": [Buffer.from([0xd0, 0xcf, 0x11, 0xe0])],
  ".xls": [Buffer.from([0xd0, 0xcf, 0x11, 0xe0])],
};

const SELECT_DOC = `SELECT result_documents.id, result_documents.title, result_documents.original_name,
              result_documents.filename, result_documents.url, result_documents.jahr, result_documents.disziplin,
              result_documents.art, result_documents.archiviert,
              result_documents.created_at, users.name AS uploaded_by_name
       FROM result_documents
       JOIN users ON users.id = result_documents.uploaded_by`;

// Fügt den fertigen Link und die Dateiendung hinzu; interne Dateinamen bleiben Sache des Servers.
function present(row) {
  const name = row.url || row.filename || row.original_name || "";
  const ext = path.extname(name).replace(".", "").toUpperCase();
  return {
    id: row.id,
    title: row.title,
    original_name: row.original_name,
    href: row.url ? "/" + row.url : "/result-documents/" + row.filename,
    ext: ext || "Datei",
    jahr: row.jahr,
    disziplin: row.disziplin,
    art: row.art,
    archiviert: row.archiviert ? 1 : 0,
    created_at: row.created_at,
    uploaded_by_name: row.uploaded_by_name,
    // für ältere Seiten, die noch filename erwarten
    filename: row.filename,
  };
}

const uploadDir = path.join(__dirname, "..", "..", "data", "result-documents");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + "-" + Math.round(Math.random() * 1e9) + ext);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!FILE_TYPES[ext]) {
      return cb(new Error("invalid_type"));
    }
    cb(null, true);
  },
});

function looksLikeItsType(filePath, ext) {
  try {
    const fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    return FILE_TYPES[ext].some((sig) => head.subarray(0, sig.length).equals(sig));
  } catch (e) {
    return false;
  }
}

router.get("/", (req, res) => {
  const rows = db
    .prepare(
      SELECT_DOC +
        " ORDER BY result_documents.jahr DESC, result_documents.title COLLATE NOCASE ASC, result_documents.created_at DESC"
    )
    .all();
  res.json({ documents: rows.map(present) });
});

router.post("/", requireAuth, requireAdmin, (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      const message =
        err.message === "invalid_type"
          ? "Bitte eine PDF-, Word- oder Excel-Datei auswählen."
          : "Datei zu gross (max. 20 MB) oder ungültig.";
      return res.status(400).json({ error: message });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Bitte eine PDF-, Word- oder Excel-Datei auswählen." });
    }
    const reject = (status, message) => {
      fs.unlink(req.file.path, () => {});
      return res.status(status).json({ error: message });
    };

    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!looksLikeItsType(req.file.path, ext)) {
      return reject(400, "Die Datei ist beschädigt oder keine echte " + ext.slice(1).toUpperCase() + "-Datei.");
    }

    const title = (req.body.title || req.file.originalname).trim();
    const jahr = req.body.jahr ? Number(req.body.jahr) : null;
    const disziplin = req.body.disziplin ? String(req.body.disziplin).trim() : null;
    if (disziplin && !ALLOWED_DISZIPLINEN.includes(disziplin)) {
      return reject(400, "Unbekannte Disziplin.");
    }
    const art = req.body.art ? String(req.body.art).trim() : "resultat";
    if (!ALLOWED_ART.includes(art)) {
      return reject(400, "Unbekannte Art (Rangliste, Schiessplan, Formular oder Reglement).");
    }

    const info = db
      .prepare(
        `INSERT INTO result_documents (title, filename, original_name, jahr, disziplin, art, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title,
        req.file.filename,
        req.file.originalname,
        Number.isInteger(jahr) ? jahr : null,
        disziplin || null,
        art,
        req.session.userId
      );

    const created = db.prepare(SELECT_DOC + " WHERE result_documents.id = ?").get(info.lastInsertRowid);
    res.status(201).json({ document: present(created) });
  });
});

// Admin: Titel, Jahr, Art, Disziplin oder Archiv-Status eines Dokuments ändern.
router.patch("/:id", requireAuth, requireAdmin, (req, res) => {
  const doc = db.prepare("SELECT * FROM result_documents WHERE id = ?").get(req.params.id);
  if (!doc) return res.status(404).json({ error: "Dokument nicht gefunden." });
  const body = req.body || {};

  let title = doc.title;
  if (body.title !== undefined) {
    title = String(body.title).trim();
    if (!title) return res.status(400).json({ error: "Der Titel darf nicht leer sein." });
  }
  let jahr = doc.jahr;
  if (body.jahr !== undefined) {
    if (body.jahr === "" || body.jahr === null) jahr = null;
    else {
      jahr = Number(body.jahr);
      if (!Number.isInteger(jahr) || jahr < 1900 || jahr > 2100) {
        return res.status(400).json({ error: "Bitte ein gültiges Jahr angeben." });
      }
    }
  }
  let art = doc.art;
  if (body.art !== undefined) {
    art = String(body.art);
    if (!ALLOWED_ART.includes(art)) return res.status(400).json({ error: "Unbekannte Art." });
  }
  let disziplin = doc.disziplin;
  if (body.disziplin !== undefined) {
    disziplin = body.disziplin ? String(body.disziplin).trim() : null;
    if (disziplin && !ALLOWED_DISZIPLINEN.includes(disziplin)) {
      return res.status(400).json({ error: "Unbekannte Disziplin." });
    }
  }
  let archiviert = doc.archiviert ? 1 : 0;
  if (body.archiviert !== undefined) {
    archiviert = body.archiviert === true || body.archiviert === 1 || body.archiviert === "1" ? 1 : 0;
  }

  db.prepare(
    "UPDATE result_documents SET title = ?, jahr = ?, art = ?, disziplin = ?, archiviert = ? WHERE id = ?"
  ).run(title, jahr, art, disziplin, archiviert, doc.id);
  const updated = db.prepare(SELECT_DOC + " WHERE result_documents.id = ?").get(doc.id);
  res.json({ document: present(updated) });
});

router.delete("/:id", requireAuth, requireAdmin, (req, res) => {
  const doc = db.prepare("SELECT * FROM result_documents WHERE id = ?").get(req.params.id);
  if (!doc) {
    return res.status(404).json({ error: "Dokument nicht gefunden." });
  }
  // Dateien aus dem Projektordner (url) bleiben liegen, nur hochgeladene Dateien werden gelöscht.
  if (doc.filename) fs.unlink(path.join(uploadDir, doc.filename), () => {});
  db.prepare("DELETE FROM result_documents WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
