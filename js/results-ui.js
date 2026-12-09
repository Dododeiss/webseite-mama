(function () {
  const DISZIPLINEN = [
    "Feldschiessen",
    "Feldstich",
    "Lupi Bezirksmatch",
    "Bezirksverbandsschiessen",
    "Bezirkskonkurrenz",
    "Bezirksmatch",
    "Jugend Gewehr 300m",
    "Goldig Züri-Träffer",
    "Sonstiges",
  ];
  // Art eines Dokuments: Ranglisten stehen nach Jahr geordnet, die anderen drei oben ohne Jahreszahl.
  const ARTEN = [
    ["resultat", "Rangliste / Resultat"],
    ["schiessplan", "Schiessplan"],
    ["formular", "Formular"],
    ["reglement", "Reglement"],
  ];
  const KIND_ORDER = { schiessplan: 0, formular: 1, reglement: 2, resultat: 3 };
  const KIND_LABEL = { schiessplan: "Schiessplan", formular: "Formular", reglement: "Reglement" };
  const KIND_PLURAL = { formular: "Formulare", schiessplan: "Schiessplan", reglement: "Reglemente" };
  const SCHIESSPLAN_RE = /schiessplan|schiessdaten/i;
  const FILE_RE = /\.(pdf|docx?|xlsx?)$/i;
  const docsById = new Map();

  // Ressort-Tabs zeigen automatisch das aktuelle und das letzte Jahr; Ältere und von Hand archivierte
  // Ranglisten stehen im Archiv.
  const CURRENT_YEAR = new Date().getFullYear();
  const RESSORT_FROM_YEAR = CURRENT_YEAR - 1;

  const YEAR_HEADING_RE = /^(?:Ranglisten?\s+|Archiv\s+)?(\d{4})\b/;

  function esc(str) {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
  }

  function isRecent(createdAt) {
    const ageMs = Date.now() - new Date(String(createdAt).replace(" ", "T") + "Z").getTime();
    return ageMs >= 0 && ageMs < 7 * 24 * 60 * 60 * 1000;
  }

  function isArchived(d) {
    return d.archiviert === 1 || (d.art === "resultat" && d.jahr != null && d.jahr < RESSORT_FROM_YEAR);
  }

  async function fetchDocs() {
    try {
      const res = await fetch("/api/results");
      if (!res.ok) return [];
      const docs = (await res.json()).documents || [];
      docsById.clear();
      docs.forEach((d) => docsById.set(String(d.id), d));
      return docs;
    } catch (e) {
      return [];
    }
  }

  async function fetchIsAdmin() {
    try {
      const res = await fetch("/api/auth/me");
      const data = await res.json();
      return !!(data.user && data.user.role === "admin");
    } catch (e) {
      return false;
    }
  }

  function kindChip(art) {
    return KIND_LABEL[art] ? `<span class="kind-chip">${KIND_LABEL[art]}</span>` : "";
  }

  // Reihenfolge in jeder Liste: Schiessplan, Formulare, Reglemente, danach die Ranglisten.
  // Auch fest eingetragene Dokumente (z. B. im Archiv) werden nach «Schiessplan» im Namen einsortiert.
  function sortKinds(root) {
    root.querySelectorAll("ul.doc-list").forEach((ul) => {
      const items = [...ul.children].filter((li) => li.tagName === "LI" && li.querySelector("a"));
      if (!items.length) return;
      items.forEach((li) => {
        if (li.hasAttribute("data-art")) return;
        const isPlan = SCHIESSPLAN_RE.test(li.querySelector("a").textContent);
        li.setAttribute("data-art", isPlan ? "schiessplan" : "resultat");
        if (isPlan) {
          const ext = li.querySelector(".doc-ext");
          const chip = document.createElement("span");
          chip.className = "kind-chip";
          chip.textContent = "Schiessplan";
          if (ext) ext.insertAdjacentElement("beforebegin", chip);
          else li.appendChild(chip);
        }
      });
      const rank = (li) => (KIND_ORDER[li.getAttribute("data-art")] ?? 3);
      items
        .map((li, i) => ({ li, i }))
        .sort((a, b) => rank(a.li) - rank(b.li) || a.i - b.i)
        .forEach(({ li }) => ul.appendChild(li));
    });
  }

  function docItem(doc, isAdmin, ctx) {
    const li = document.createElement("li");
    li.setAttribute("data-dynamic", "1");
    let buttons = "";
    if (isAdmin) {
      buttons += `<button type="button" class="icon-btn" data-edit-doc="${doc.id}">Bearbeiten</button>`;
      if (ctx === "archiv") {
        if (doc.archiviert === 1) {
          buttons += `<button type="button" class="icon-btn" data-archive-doc="${doc.id}" data-to="0">Zurück ins Ressort</button>`;
        }
      } else {
        buttons += `<button type="button" class="icon-btn" data-archive-doc="${doc.id}" data-to="1">Ins Archiv</button>`;
      }
      buttons += `<button type="button" class="icon-btn" data-delete-doc="${doc.id}">Löschen</button>`;
    }
    li.innerHTML =
      `<a href="${esc(encodeURI(doc.href || "/result-documents/" + doc.filename))}" target="_blank" rel="noopener">${esc(doc.title)}</a>` +
      `<span class="doc-extras">` +
      (isRecent(doc.created_at) ? '<span class="badge-new">Neu</span>' : "") +
      kindChip(doc.art) +
      `<span class="doc-ext">${esc(doc.ext || "PDF")}</span>` +
      buttons +
      `</span>`;
    li.setAttribute("data-art", KIND_ORDER[doc.art] !== undefined ? doc.art : "resultat");
    return li;
  }

  function yearOfCard(card) {
    const h4 = card.querySelector(":scope > h4");
    const m = h4 && h4.textContent.trim().match(YEAR_HEADING_RE);
    return m ? Number(m[1]) : null;
  }

  function newYearCard(year, label, archiveBtn) {
    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("data-dynamic-card", "1");
    card.innerHTML = `<h4>${esc(label || year)}</h4><ul class="doc-list"></ul>`;
    if (archiveBtn) card.setAttribute("data-year", String(year));
    return card;
  }

  // Fügt Dokumente einer Jahres-Karte hinzu: bestehende Karte desselben Jahres erweitern, sonst neue Karte einsortieren.
  function addToYearCards(scope, groups, docs, isAdmin, ctx) {
    const byYear = new Map();
    docs.forEach((d) => {
      const key = d.jahr == null ? "none" : d.jahr;
      if (!byYear.has(key)) byYear.set(key, []);
      byYear.get(key).push(d);
    });
    const years = [...byYear.keys()].sort((a, b) => {
      if (a === "none") return -1;
      if (b === "none") return 1;
      return b - a;
    });

    years.forEach((key) => {
      const items = byYear.get(key);
      let card = null;
      if (key !== "none") {
        card = [...scope.querySelectorAll(".card")].find((c) => yearOfCard(c) === key) || null;
      }
      if (!card) {
        card = newYearCard(key, key === "none" ? "Weitere" : key, ctx !== "archiv" && key !== "none");
        const cards = [...groups.children];
        const before = cards.find((c) => {
          const y = yearOfCard(c);
          return key === "none" ? true : y !== null && y < key;
        });
        if (before) groups.insertBefore(card, before);
        else groups.appendChild(card);
      }
      if (isAdmin && ctx !== "archiv" && key !== "none" && !card.querySelector("[data-archive-year]")) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "icon-btn year-archive-btn";
        btn.setAttribute("data-archive-year", String(key));
        btn.setAttribute("data-dynamic", "1");
        btn.textContent = "Ganzes Jahr ins Archiv";
        card.querySelector(":scope > h4").insertAdjacentElement("afterend", btn);
      }
      const ul = card.querySelector("ul.doc-list");
      items.forEach((d) => ul.appendChild(docItem(d, isAdmin, ctx)));
    });
  }

  // Oberer Kasten ohne Jahreszahl: Formulare, Schiessplan, Reglemente.
  function fixedTitle(docs) {
    const names = ["formular", "schiessplan", "reglement"].filter((k) => docs.some((d) => d.art === k)).map((k) => KIND_PLURAL[k]);
    if (names.length <= 1) return names[0] || "";
    return names.slice(0, -1).join(", ") + " & " + names[names.length - 1];
  }

  function clearDynamic(root) {
    root.querySelectorAll("[data-dynamic]").forEach((n) => n.remove());
    root.querySelectorAll("[data-dynamic-card]").forEach((n) => n.remove());
  }

  function suggestTitle(filename) {
    return filename
      .replace(FILE_RE, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function suggestYear(filename) {
    const m = filename.match(/(?:^|[^0-9])((?:19|20)\d{2})(?![0-9])/);
    return m ? Number(m[1]) : CURRENT_YEAR;
  }

  function suggestArt(filename) {
    if (SCHIESSPLAN_RE.test(filename)) return "schiessplan";
    if (/reglement/i.test(filename)) return "reglement";
    if (/anmeld|formular|bestell/i.test(filename)) return "formular";
    return "resultat";
  }

  // ---------- Upload-Baustein ----------
  // options: { disziplin?: string (fix) , onUploaded?: () => void }
  function buildUploader(options) {
    const opts = options || {};
    const root = document.createElement("div");
    root.className = "uploader";
    const selectHtml = opts.disziplin
      ? ""
      : `<div class="form-field uploader-discipline">
           <label>Disziplin</label>
           <select data-role="disziplin" aria-label="Disziplin">
             <option value="">Bitte wählen…</option>
             ${DISZIPLINEN.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("")}
           </select>
         </div>`;
    root.innerHTML = `
      ${selectHtml}
      <div class="uploader-drop" data-role="drop" tabindex="0" role="button" aria-label="Dateien auswählen oder hierher ziehen">
        <strong>Dateien hierher ziehen</strong>
        <span>oder klicken zum Auswählen – PDF, Word oder Excel, mehrere Dateien auf einmal möglich</span>
      </div>
      <input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,application/pdf" multiple hidden data-role="input">
      <ul class="uploader-list" data-role="list"></ul>
      <p class="hint">Schiessplan, Formulare und Reglemente stehen oben ohne Jahreszahl, Ranglisten darunter nach Jahr.</p>
      <div class="uploader-actions">
        <button type="button" class="btn primary" data-role="submit" disabled>Hochladen</button>
      </div>
      <p class="form-message" role="alert" data-role="message"></p>
    `;

    const drop = root.querySelector('[data-role="drop"]');
    const input = root.querySelector('[data-role="input"]');
    const list = root.querySelector('[data-role="list"]');
    const submit = root.querySelector('[data-role="submit"]');
    const message = root.querySelector('[data-role="message"]');
    const disziplinSelect = root.querySelector('[data-role="disziplin"]');

    let entries = [];

    function setMessage(text, kind) {
      message.className = "form-message" + (kind ? " " + kind : "");
      message.textContent = text || "";
    }

    function render() {
      list.innerHTML = "";
      entries.forEach((entry, i) => {
        const li = document.createElement("li");
        li.className = "uploader-row" + (entry.state ? " is-" + entry.state : "");
        const off = entry.state === "done" ? "disabled" : "";
        li.innerHTML = `
          <input type="text" class="uploader-title" value="${esc(entry.title)}" aria-label="Titel" ${off}>
          <input type="number" class="uploader-year" min="1900" max="2100" value="${entry.year}" aria-label="Jahr" ${off}>
          <select class="uploader-art" aria-label="Art" ${off}>
            ${ARTEN.map(([v, l]) => `<option value="${v}"${entry.art === v ? " selected" : ""}>${l}</option>`).join("")}
          </select>
          <span class="uploader-status">${esc(entry.status || "")}</span>
          <button type="button" class="icon-btn" aria-label="Entfernen" ${entry.state === "uploading" ? "disabled" : ""}>✕</button>`;
        li.querySelector(".uploader-title").addEventListener("input", (e) => (entry.title = e.target.value));
        li.querySelector(".uploader-year").addEventListener("input", (e) => (entry.year = e.target.value));
        li.querySelector(".uploader-art").addEventListener("change", (e) => (entry.art = e.target.value));
        li.querySelector(".icon-btn").addEventListener("click", () => {
          entries.splice(i, 1);
          render();
        });
        list.appendChild(li);
      });
      submit.disabled = !entries.some((e) => e.state !== "done");
    }

    function addFiles(fileList) {
      const files = Array.from(fileList).filter((f) => FILE_RE.test(f.name));
      const skipped = fileList.length - files.length;
      files.forEach((file) =>
        entries.push({
          file,
          title: suggestTitle(file.name),
          year: suggestYear(file.name),
          art: suggestArt(file.name),
          status: "",
          state: "",
        })
      );
      setMessage(skipped ? `${skipped} Datei(en) übersprungen – nur PDF, Word und Excel sind erlaubt.` : "", skipped ? "error" : "");
      render();
    }

    drop.addEventListener("click", () => input.click());
    drop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", () => {
      addFiles(input.files);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.add("is-over");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.remove("is-over");
      })
    );
    drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

    submit.addEventListener("click", async () => {
      const disziplin = opts.disziplin || (disziplinSelect && disziplinSelect.value);
      if (!disziplin) {
        setMessage("Bitte zuerst eine Disziplin wählen.", "error");
        return;
      }
      const pending = entries.filter((e) => e.state !== "done");
      if (pending.some((e) => !String(e.title).trim())) {
        setMessage("Bitte bei jeder Datei einen Titel eintragen.", "error");
        return;
      }
      setMessage("");
      submit.disabled = true;
      let ok = 0;
      let failed = 0;
      let archived = 0;
      for (const entry of pending) {
        entry.state = "uploading";
        entry.status = "Lädt hoch…";
        render();
        const fd = new FormData();
        fd.append("file", entry.file);
        fd.append("title", String(entry.title).trim());
        fd.append("jahr", entry.year);
        fd.append("disziplin", disziplin);
        fd.append("art", entry.art || "resultat");
        try {
          const res = await fetch("/api/results", { method: "POST", body: fd });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Fehler");
          entry.state = "done";
          entry.status = "✓ hochgeladen";
          ok++;
          if (entry.art === "resultat" && Number(entry.year) < RESSORT_FROM_YEAR) archived++;
        } catch (err) {
          entry.state = "error";
          entry.status = err.message;
          failed++;
        }
        render();
      }
      if (ok) {
        let text = `${ok} Datei(en) hochgeladen.`;
        if (archived) {
          text += ` ${archived} davon ${archived === 1 ? "erscheint" : "erscheinen"} wegen des Jahres im Archiv.`;
        }
        setMessage(text, "success");
        entries = entries.filter((e) => e.state !== "done");
        render();
        if (opts.onUploaded) opts.onUploaded();
      }
      if (failed) {
        setMessage(
          (ok ? message.textContent + " " : "") + `${failed} Datei(en) fehlgeschlagen – Fehler stehen in der Liste.`,
          "error"
        );
      }
      submit.disabled = !entries.some((e) => e.state !== "done");
    });

    return root;
  }

  async function deleteDoc(id) {
    const res = await fetch("/api/results/" + id, { method: "DELETE" });
    return res.ok;
  }

  async function patchDoc(id, fields) {
    const res = await fetch("/api/results/" + id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    return res.ok;
  }

  let editDialog = null;

  function ensureEditDialog() {
    if (editDialog) return editDialog;
    const dlg = document.createElement("dialog");
    dlg.className = "edit-dialog";
    dlg.innerHTML = `
      <form method="dialog" data-role="form">
        <h3>Dokument bearbeiten</h3>
        <div class="form-field"><label>Titel</label><input type="text" data-role="title"></div>
        <div class="form-row">
          <div class="form-field"><label>Jahr</label><input type="number" min="1900" max="2100" data-role="jahr"></div>
          <div class="form-field"><label>Art</label>
            <select data-role="art">${ARTEN.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
          </div>
        </div>
        <div class="form-field"><label>Disziplin</label>
          <select data-role="disziplin">${DISZIPLINEN.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("")}</select>
        </div>
        <div class="form-field">
          <label class="checkbox-row"><input type="checkbox" data-role="archiviert"> Im Archiv anzeigen statt im Ressort</label>
        </div>
        <p class="form-message" role="alert" data-role="message"></p>
        <div class="uploader-actions">
          <button type="button" class="btn ghost" data-role="cancel">Abbrechen</button>
          <button type="submit" class="btn primary" data-role="save">Speichern</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-role="cancel"]').addEventListener("click", () => dlg.close());
    editDialog = dlg;
    return dlg;
  }

  // Öffnet das Bearbeiten-Fenster; onSaved wird nach dem Speichern aufgerufen.
  function openEdit(id, onSaved) {
    const doc = docsById.get(String(id));
    if (!doc || typeof HTMLDialogElement === "undefined") return;
    const dlg = ensureEditDialog();
    const q = (r) => dlg.querySelector('[data-role="' + r + '"]');
    q("title").value = doc.title;
    q("jahr").value = doc.jahr == null ? "" : doc.jahr;
    q("art").value = KIND_ORDER[doc.art] !== undefined ? doc.art : "resultat";
    q("archiviert").checked = doc.archiviert === 1;
    const disz = q("disziplin");
    if (doc.disziplin && ![...disz.options].some((o) => o.value === doc.disziplin)) {
      const opt = document.createElement("option");
      opt.value = doc.disziplin;
      opt.textContent = doc.disziplin;
      disz.appendChild(opt);
    }
    disz.value = doc.disziplin || "Sonstiges";
    q("message").textContent = "";
    q("message").className = "form-message";
    const form = q("form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      q("save").disabled = true;
      try {
        const res = await fetch("/api/results/" + doc.id, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: q("title").value,
            jahr: q("jahr").value,
            art: q("art").value,
            disziplin: disz.value,
            archiviert: q("archiviert").checked,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Speichern fehlgeschlagen.");
        dlg.close();
        if (onSaved) onSaved();
      } catch (err) {
        q("message").className = "form-message error";
        q("message").textContent = err.message;
      } finally {
        q("save").disabled = false;
      }
    };
    dlg.showModal();
  }

  // Bearbeiten, Archivieren und Löschen per Knopf neben dem Dokument (nur für Admins sichtbar).
  function bindDelete(refresh) {
    document.addEventListener("click", async (event) => {
      const edit = event.target.closest("[data-edit-doc]");
      if (edit) {
        openEdit(edit.getAttribute("data-edit-doc"), refresh);
        return;
      }
      const arch = event.target.closest("[data-archive-doc]");
      if (arch) {
        const to = arch.getAttribute("data-to") === "1";
        if (await patchDoc(arch.getAttribute("data-archive-doc"), { archiviert: to })) refresh();
        return;
      }
      const yearBtn = event.target.closest("[data-archive-year]");
      if (yearBtn) {
        const card = yearBtn.closest(".card");
        const ids = [...card.querySelectorAll("[data-archive-doc]")].map((b) => b.getAttribute("data-archive-doc"));
        if (!ids.length) return;
        if (!confirm(`Alle ${ids.length} Dokumente von ${yearBtn.getAttribute("data-archive-year")} ins Archiv verschieben? Sie lassen sich dort einzeln wieder zurückholen.`)) return;
        await Promise.all(ids.map((id) => patchDoc(id, { archiviert: true })));
        refresh();
        return;
      }
      const btn = event.target.closest("[data-delete-doc]");
      if (!btn) return;
      if (!confirm("Dieses Dokument wirklich löschen?")) return;
      if (await deleteDoc(btn.getAttribute("data-delete-doc"))) refresh();
    });
  }

  // ---------- Ressorts-Seite ----------
  // map: { elementId: "Disziplin" }. Das Element enthält entweder eine .section-title-Zeile (Ressort)
  // oder eine Überschrift (Jugend); optional bestimmt ein [data-docs-here]-Element die Stelle.
  async function initRessorts(map) {
    const isAdmin = await fetchIsAdmin();

    Object.entries(map).forEach(([sectionId]) => {
      const section = document.getElementById(sectionId);
      if (!section) return;
      const wrap = document.createElement("div");
      wrap.className = "ressort-uploads";
      wrap.innerHTML =
        '<div class="fixed-docs" data-role="fixed"></div>' +
        '<h3 class="doc-group-title" data-role="results-title" hidden>Ranglisten</h3>' +
        '<div class="doc-groups" data-role="groups"></div>';
      const here = section.querySelector("[data-docs-here]");
      if (here) {
        here.appendChild(wrap);
      } else {
        const title = section.querySelector(".section-title") || section.querySelector("h3");
        title.insertAdjacentElement("afterend", wrap);
      }
    });

    function attachUploaders() {
      if (!isAdmin) return;
      Object.entries(map).forEach(([sectionId, disziplin]) => {
        const wrap = document.getElementById(sectionId).querySelector(".ressort-uploads");
        const details = document.createElement("details");
        details.className = "upload-box";
        details.innerHTML = `<summary class="btn ghost">＋ Dokument hochladen (Schiessplan, Formular, Reglement, Rangliste)</summary>`;
        details.appendChild(buildUploader({ disziplin, onUploaded: refresh }));
        wrap.insertBefore(details, wrap.firstChild);
      });
    }

    async function refresh() {
      const docs = await fetchDocs();
      Object.entries(map).forEach(([sectionId, disziplin]) => {
        const section = document.getElementById(sectionId);
        if (!section) return;
        clearDynamic(section);
        const mine = docs.filter((d) => d.disziplin === disziplin && !isArchived(d));
        const fixed = mine.filter((d) => d.art !== "resultat");
        const results = mine.filter((d) => d.art === "resultat");

        const fixedBox = section.querySelector('[data-role="fixed"]');
        fixedBox.innerHTML = "";
        if (fixed.length) {
          const card = document.createElement("div");
          card.className = "card";
          card.setAttribute("data-dynamic-card", "1");
          card.innerHTML = `<h4>${esc(fixedTitle(fixed))}</h4><ul class="doc-list"></ul>`;
          const ul = card.querySelector("ul");
          fixed.forEach((d) => ul.appendChild(docItem(d, isAdmin, "ressort")));
          fixedBox.appendChild(card);
        }

        section.querySelector('[data-role="results-title"]').hidden = !results.length;
        const groups = section.querySelector('[data-role="groups"]');
        if (results.length) addToYearCards(section, groups, results, isAdmin, "ressort");
        sortKinds(section);
      });
    }

    bindDelete(refresh);
    attachUploaders();
    refresh();
  }

  // ---------- Archiv-Seite ----------
  // blocks: { Disziplin: { id, title } }
  async function initArchiv(blocks) {
    const isAdmin = await fetchIsAdmin();
    const host = document.getElementById("ranglisten-schiessplaene");
    if (!host) return;

    async function refresh() {
      const docs = await fetchDocs();
      host.querySelectorAll("[data-dynamic-block]").forEach((n) => n.remove());
      host.querySelectorAll("[data-dynamic]").forEach((n) => n.remove());
      host.querySelectorAll("[data-dynamic-card]").forEach((n) => n.remove());

      Object.entries(blocks).forEach(([disziplin, cfg]) => {
        const old = docs.filter((d) => d.disziplin === disziplin && isArchived(d));
        if (!old.length) return;
        let block = document.getElementById(cfg.id);
        if (!block) {
          block = document.createElement("div");
          block.className = "discipline-block";
          block.id = cfg.id;
          block.setAttribute("data-dynamic-block", "1");
          block.innerHTML = `<h3>${esc(cfg.title)}</h3><div class="doc-groups"></div>`;
          host.appendChild(block);
        }
        let groups = block.querySelector(".doc-groups");
        if (!groups) {
          groups = document.createElement("div");
          groups.className = "doc-groups";
          const note = block.querySelector(".empty-note");
          block.insertBefore(groups, note);
        }
        addToYearCards(block, groups, old, isAdmin, "archiv");
      });
      sortKinds(host);
    }

    bindDelete(refresh);
    refresh();
  }

  window.ResultsUI = {
    DISZIPLINEN,
    ARTEN,
    RESSORT_FROM_YEAR,
    esc,
    isRecent,
    isArchived,
    fetchDocs,
    fetchIsAdmin,
    buildUploader,
    bindDelete,
    openEdit,
    sortKinds,
    initRessorts,
    initArchiv,
  };
})();
