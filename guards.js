// רשימת הגארדים והתיקיות. משותף לדף המשתמש ולדף הניהול.
// כל גארד יכול להופיע בכמה תיקיות, ומוצג לפי הכינוי שלו. ההרשאות עצמן נאכפות בחוקי השרת.
import { db } from "./app.js";
import { collection, doc, setDoc, updateDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmtTime = ts => (ts && ts.toDate ? ts.toDate().toLocaleString("he-IL") : "—");
const titleOf = g => g.nickname || g.name || g.id;
const ms = t => (t && t.toMillis ? t.toMillis() : 0);
const HOUR = 3600e3, WEEK = 7 * 24 * HOUR;
// "הוסר" = ההסרה דיווחה לשרת, והגארד לא נראה מאז. "לא מחובר" = לא נראה יותר משעה (בדיקה כל 15 דקות).
const removedOf = g => g.removed === true && ms(g.lastSeen) <= ms(g.removedAt);
const staleOf = g => Date.now() - ms(g.lastSeen) > HOUR;

// opts: host, admin, folderPath (מערך נתיב האוסף), load() => { folders, guards, emailByUid }, log(msg), fail(err)
export function guardsView(opts) {
  const { host, admin, folderPath, load, log, fail } = opts;
  const open = new Set();              // אילו תפריטי תיקיות פתוחים, כדי שלא ייסגרו בכל סימון
  let data = { folders: [], guards: [], emailByUid: {} };

  // תיקיות הניהול והתיקיות האישיות נשמרות בשדות נפרדים. "folder" הוא השדה הישן (תיקייה אחת).
  const foldersOf = g => {
    const ids = admin ? (Array.isArray(g.folders) ? g.folders : (g.folder ? [g.folder] : []))
                      : (Array.isArray(g.userFolders) ? g.userFolders : []);
    return ids.filter(id => data.folders.some(f => f.id === id));
  };
  const foldersPatch = ids => admin ? { folders: ids, folder: null } : { userFolders: ids };
  const disabledPatch = off => admin ? { disabled: off, adminLock: off } : { disabled: off };
  const canToggle = g => admin || g.adminLock !== true;
  const canDelete = g => admin || removedOf(g) || Date.now() - ms(g.lastSeen) > WEEK; // כמו בחוקי השרת

  async function act(message, jobs) {
    try { await Promise.all(jobs); log(message); } catch (e) { fail(e); }
    await refresh();
  }
  const update = (g, patch) => updateDoc(doc(db, "guards", g.id), patch);

  async function refresh() {
    try { data = Object.assign({ emailByUid: {} }, await load()); render(); } catch (e) { fail(e); }
  }

  function guardRow(g, groupId) {
    const off = g.disabled === true, key = groupId + "/" + g.id, mine = foldersOf(g);
    const boxes = data.folders.map(f => `<label class="check"><input type="checkbox" data-a="folder" data-g="${esc(g.id)}" value="${esc(f.id)}"` +
      `${mine.includes(f.id) ? " checked" : ""}> ${esc(f.name)}</label>`).join("") || `<span class="gmeta">אין עדיין תיקיות.</span>`;
    return `<div class="guard-row"><span class="gname"><bdi>${esc(titleOf(g))}</bdi>` +
        (g.nickname ? ` <small class="gmeta">${esc(g.name || "")}</small>` : "") + `</span>` +
      (admin ? `<span class="gmeta">חשבון: ${esc(data.emailByUid[g.account] || g.account)}</span>` : "") +
      `<span class="gmeta">גרסה ${esc(g.version || "?")}</span><span class="gmeta">נראה ${esc(fmtTime(g.lastSeen))}</span>` +
      (removedOf(g) ? `<span class="pill gone">הוסר מהמחשב</span>`
        : `<span class="pill ${off ? "on" : "off"}">${off ? (g.adminLock === true ? "מושבת על ידי המנהל" : "מושבת") : "פעיל"}</span>` +
          (staleOf(g) ? `<span class="pill gone">לא מחובר</span>` : "")) +
      `<span class="gactions">` + (removedOf(g) ? "" : `<button data-a="toggle" data-g="${esc(g.id)}"${canToggle(g) ? "" : " disabled"}>${off ? "הפעלה" : "השבתה"}</button>`) +
      (canDelete(g) ? `<button class="link" data-a="forget" data-g="${esc(g.id)}">מחיקה מהרשימה</button>` : "") +
      `<button class="link" data-a="nick" data-g="${esc(g.id)}">כינוי</button>` +
      `<details data-key="${esc(key)}"${open.has(key) ? " open" : ""}><summary>תיקיות</summary><div class="checks">${boxes}</div></details></span></div>`;
  }

  function render() {
    const byTitle = (a, b) => titleOf(a).localeCompare(titleOf(b), "he");
    const groups = data.folders.slice().sort((a, b) => a.name.localeCompare(b.name, "he"))
      .map(f => ({ id: f.id, name: f.name, guards: data.guards.filter(g => foldersOf(g).includes(f.id)).sort(byTitle) }));
    const loose = data.guards.filter(g => foldersOf(g).length === 0).sort(byTitle);
    if (loose.length) groups.push({ id: "", name: "ללא תיקייה", guards: loose });
    if (!data.guards.length) host.innerHTML = `<p class="muted">אין עדיין גארדים מחוברים.</p>`;
    else host.innerHTML = "";
    groups.forEach(grp => {
      const box = document.createElement("div"); box.className = "folder";
      box.innerHTML = `<div class="folder-head"><b><bdi>${esc(grp.name)}</bdi></b> <span class="gmeta">${grp.guards.length === 1 ? "גארד אחד" : grp.guards.length + " גארדים"}</span>` +
        (grp.id ? `<button data-a="alloff" data-f="${esc(grp.id)}">השבתת הכול</button><button data-a="allon" data-f="${esc(grp.id)}">הפעלת הכול</button>` +
          `<button class="link" data-a="rename" data-f="${esc(grp.id)}">שינוי שם</button><button class="link" data-a="delete" data-f="${esc(grp.id)}">מחיקת תיקייה</button>` : "") +
        `</div>` + grp.guards.map(g => guardRow(g, grp.id)).join("");
      host.appendChild(box);
    });
    host.querySelectorAll("details").forEach(d => d.ontoggle = () => { d.open ? open.add(d.dataset.key) : open.delete(d.dataset.key); });
    host.querySelectorAll("[data-a]").forEach(el => { el[el.type === "checkbox" ? "onchange" : "onclick"] = () => handle(el); });
  }

  async function handle(el) {
    const g = data.guards.find(x => x.id === el.dataset.g), f = data.folders.find(x => x.id === el.dataset.f);
    const inFolder = f ? data.guards.filter(x => foldersOf(x).includes(f.id)) : [];
    switch (el.dataset.a) {
      case "toggle": {
        const off = g.disabled !== true;
        return act((off ? "הושבת: " : "הופעל: ") + titleOf(g), [update(g, disabledPatch(off))]);
      }
      case "forget":
        if (!confirm("למחוק את " + titleOf(g) + " מהרשימה?" + (removedOf(g) ? "" : "\nאם הוא עדיין מותקן, הוא יפסיק להתחבר לחשבון עד שיחובר מחדש."))) return;
        return act("נמחק מהרשימה: " + titleOf(g), [deleteDoc(doc(db, "guards", g.id))]);
      case "nick": {
        const v = prompt("כינוי לגארד " + (g.name || "") + " (ריק = בלי כינוי):", g.nickname || "");
        if (v === null) return;
        return act("הכינוי נשמר", [update(g, { nickname: v.trim().slice(0, 60) })]);
      }
      case "folder": {
        const ids = foldersOf(g).filter(id => id !== el.value);
        if (el.checked) ids.push(el.value);
        return act("התיקיות עודכנו: " + titleOf(g), [update(g, foldersPatch(ids))]);
      }
      case "alloff": case "allon": {
        const off = el.dataset.a === "alloff", list = inFolder.filter(canToggle);
        return act((off ? "הושבתו " : "הופעלו ") + list.length + " גארדים", list.map(x => update(x, disabledPatch(off))));
      }
      case "rename": {
        const v = (prompt("שם התיקייה:", f.name) || "").trim().slice(0, 60);
        if (!v) return;
        return act("שם התיקייה שונה", [updateDoc(doc(db, ...folderPath, f.id), { name: v })]);
      }
      case "delete":
        if (!confirm("למחוק את התיקייה \"" + f.name + "\"? הגארדים שבה לא יימחקו.")) return;
        try { await Promise.all(inFolder.map(x => update(x, foldersPatch(foldersOf(x).filter(id => id !== f.id))))); } catch (e) { fail(e); return refresh(); }
        return act("התיקייה נמחקה", [deleteDoc(doc(db, ...folderPath, f.id))]);
    }
  }

  async function addFolder(name) {
    name = name.trim().slice(0, 60);
    if (!name) { fail("יש להקליד שם תיקייה"); return; }
    await act("התיקייה נוצרה: " + name, [setDoc(doc(collection(db, ...folderPath)), { name, createdAt: serverTimestamp() })]);
  }

  return { refresh, addFolder };
}
