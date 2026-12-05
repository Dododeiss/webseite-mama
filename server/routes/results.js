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
const ALLOWED_ART = ["resultat", "schiessplan"];

const SELECT_DOC = `SELECT result_documents.id, result_documents.title, result_documents.original_name,
              result_documents.filename, result_documents.jahr, result_documents.disziplin, result_documents.art,
              result_documents.created_at, users.name AS uploaded_by_name
       FROM result_documents
       JOIN users ON users.id = result_documents.uploaded_by`;

const uploadDir = path.join(__dirname, "..", "..", "data", "result-documents");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    cb(null, Date.now() + "-" + Math.round(Math.random() * 1e9) + ".pdf");
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== "application/pdf") {
      return cb(new Error("invalid_type"));
    }
    cb(null, true);
  },
});

router.get("/", (req, res) => {
  const rows = db
    .prepare(SELECT_DOC + " ORDER BY result_documents.jahr DESC, (result_documents.art = 'schiessplan') DESC, result_documents.created_at DESC")
    .all();
  res.json({ documents: rows });
});

router.post("/", requireAuth, requireAdmin, (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      const message =
        err.message === "invalid_type"
          ? "Bitte eine PDF-Datei auswählen."
          : "Datei zu gross (max. 20 MB) oder ungültig.";
      return res.status(400).json({ error: message });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Bitte eine PDF-Datei auswählen." });
    }

    const title = (req.body.title || req.file.originalname).trim();
    const jahr = req.body.jahr ? Number(req.body.jahr) : null;
    const disziplin = req.body.disziplin ? String(req.body.disziplin).trim() : null;
    if (disziplin && !ALLOWED_DISZIPLINEN.includes(disziplin)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Unbekannte Disziplin." });
    }

    const art = req.body.art ? String(req.body.art).trim() : "resultat";
    if (!ALLOWED_ART.includes(art)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Unbekannte Art (Schiessplan oder Resultat)." });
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

    const created = db
      .prepare(SELECT_DOC + " WHERE result_documents.id = ?")
      .get(info.lastInsertRowid);

    res.status(201).json({ document: created });
  });
});

// Admin: Titel, Jahr, Art oder Disziplin eines Dokuments ändern (ordnen).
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

  db.prepare("UPDATE result_documents SET title = ?, jahr = ?, art = ?, disziplin = ? WHERE id = ?").run(
    title, jahr, art, disziplin, doc.id
  );
  const updated = db.prepare(SELECT_DOC + " WHERE result_documents.id = ?").get(doc.id);
  res.json({ document: updated });
});

router.delete("/:id", requireAuth, requireAdmin, (req, res) => {
  const doc = db
    .prepare("SELECT * FROM result_documents WHERE id = ?")
    .get(req.params.id);
  if (!doc) {
    return res.status(404).json({ error: "Dokument nicht gefunden." });
  }
  fs.unlink(path.join(uploadDir, doc.filename), () => {});
  db.prepare("DELETE FROM result_documents WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
