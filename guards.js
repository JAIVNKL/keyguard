// סייר הגארדים: עץ תיקיות (תיקיות בתוך תיקיות), תוכן התיקייה כטבלה, חיפוש, סינון, מיון, בחירה מרובה,
// גרירה, תפריט בלחיצה ימנית ומקשי קיצור. משותף לדף המשתמש ולדף הניהול; ההרשאות נאכפות בחוקי השרת.
// גארד יכול להיות בכמה תיקיות. תיקייה שומרת את תיקיית האב שלה בשדה parent (ריק = בשורש).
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
const ROOT = "", ALL = "*";   // שורש העץ, ותצוגה של כל הגארדים
const cmp = (a, b) => String(a).localeCompare(String(b), "he", { numeric: true });

// opts: host, admin, folderPath (מערך נתיב האוסף), load() => { folders, guards, emailByUid }, log(msg), fail(err)
export function guardsView(opts) {
  const { host, admin, folderPath, load, log, fail } = opts;
  const KEY = "kg-explorer-" + (admin ? "admin" : "user");
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { }
  let data = { folders: [], guards: [], emailByUid: {} };
  let cur = saved.cur || ROOT, expanded = new Set(saved.expanded || []), query = "", filter = saved.filter || "all";
  let sortKey = saved.sortKey || "name", sortDir = saved.sortDir || 1;
  let sel = new Set(), anchor = null, fmap = {}, gmap = {};
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ cur, expanded: [...expanded], filter, sortKey, sortDir })); } catch (e) { } };

  // ---------- מבנה ----------
  const parentOf = f => (f && f.parent && fmap[f.parent] && f.parent !== f.id ? f.parent : ROOT);
  const childrenOf = pid => data.folders.filter(f => parentOf(f) === pid && !cycles.has(f.id)).sort((a, b) => cmp(a.name, b.name));
  let cycles = new Set(); // תיקיות שהאב שלהן יוצר מעגל (לא אמור לקרות): מוצגות בשורש
  const pathOf = fid => { const p = []; const seen = new Set(); for (let f = fmap[fid]; f && !seen.has(f.id); f = fmap[parentOf(f)]) { seen.add(f.id); p.unshift(f); } return p; };
  const descendants = fid => { const out = new Set([fid]); let grew = true; while (grew) { grew = false; data.folders.forEach(f => { if (!out.has(f.id) && out.has(parentOf(f))) { out.add(f.id); grew = true; } }); } return out; };
  const foldersOf = g => {
    const ids = admin ? (Array.isArray(g.folders) ? g.folders : (g.folder ? [g.folder] : []))
                      : (Array.isArray(g.userFolders) ? g.userFolders : []);
    return ids.filter(id => fmap[id]);
  };
  const foldersPatch = ids => admin ? { folders: ids, folder: null } : { userFolders: ids };
  const disabledPatch = off => admin ? { disabled: off, adminLock: off } : { disabled: off };
  const canToggle = g => !removedOf(g) && (admin || g.adminLock !== true);
  const canDelete = g => admin || removedOf(g) || Date.now() - ms(g.lastSeen) > WEEK; // כמו בחוקי השרת
  const countIn = fid => { const d = descendants(fid); return data.guards.filter(g => foldersOf(g).some(id => d.has(id))).length; };
  const rootName = admin ? "תיקיות" : "התיקיות שלי";
  const where = g => foldersOf(g).map(id => pathOf(id).map(f => f.name).join(" › ")).join(" · ") || "ללא תיקייה";
  const passes = g => filter === "all" || (filter === "removed" ? removedOf(g)
    : filter === "disabled" ? !removedOf(g) && g.disabled === true
    : filter === "offline" ? !removedOf(g) && staleOf(g)
    : !removedOf(g) && g.disabled !== true && !staleOf(g));
  const guardText = g => [titleOf(g), g.name, g.nickname, g.version, admin ? data.emailByUid[g.account] : ""].join(" ").toLowerCase();

  function items() {
    const q = query.trim().toLowerCase();
    let folders, guards;
    if (q) {
      folders = data.folders.filter(f => String(f.name).toLowerCase().includes(q));
      guards = data.guards.filter(g => guardText(g).includes(q));
    } else if (cur === ALL) { folders = []; guards = data.guards.slice(); }
    else {
      folders = childrenOf(cur);
      if (cur === ROOT) folders = folders.concat(data.folders.filter(f => cycles.has(f.id)));
      guards = data.guards.filter(g => cur === ROOT ? foldersOf(g).length === 0 : foldersOf(g).includes(cur));
    }
    guards = guards.filter(passes);
    const key = { name: titleOf, status: g => (removedOf(g) ? 3 : g.disabled ? 2 : staleOf(g) ? 1 : 0), version: g => g.version || "",
      seen: g => ms(g.lastSeen), account: g => data.emailByUid[g.account] || g.account || "", where }[sortKey] || titleOf;
    guards.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === "number" ? x - y : cmp(x, y)) * sortDir || cmp(titleOf(a), titleOf(b)); });
    folders.sort((a, b) => cmp(a.name, b.name) * (sortKey === "name" ? sortDir : 1));
    return { folders, guards, showWhere: !!q || cur === ALL };
  }

  // ---------- כתיבה ----------
  async function act(message, jobs) {
    try { await Promise.all(jobs); if (message) log(message); } catch (e) { fail(e); }
    await refresh();
  }
  const update = (g, patch) => updateDoc(doc(db, "guards", g.id), patch);
  const fdoc = id => doc(db, ...folderPath, id);
  const plural = (n, one, many) => n === 1 ? one : n + " " + many;

  // ---------- שלד ----------
  host.innerHTML = `<div class="xp" tabindex="0">
    <div class="xp-bar">
      <button class="xp-ico" data-x="up" title="תיקייה למעלה (Backspace)" aria-label="תיקייה למעלה">⬆</button>
      <nav class="xp-crumbs"></nav>
      <input class="xp-search" type="search" placeholder="חיפוש גארד או תיקייה (Ctrl+F)" aria-label="חיפוש">
    </div>
    <div class="xp-bar xp-tools">
      <button data-x="newfolder">תיקייה חדשה</button>
      <select class="xp-filter" aria-label="סינון לפי מצב">
        <option value="all">כל המצבים</option><option value="active">פעילים</option><option value="disabled">מושבתים</option>
        <option value="offline">לא מחוברים</option><option value="removed">הוסרו מהמחשב</option></select>
      <span class="xp-actions"></span>
    </div>
    <div class="xp-main"><div class="xp-tree" role="tree"></div><div class="xp-list"></div></div>
    <div class="xp-status muted"></div>
  </div>`;
  const $ = s => host.querySelector(s);
  const root = $(".xp"), searchBox = $(".xp-search"), filterBox = $(".xp-filter");
  filterBox.value = filter;
  searchBox.oninput = () => { query = searchBox.value; sel.clear(); renderList(); };
  filterBox.onchange = () => { filter = filterBox.value; persist(); sel.clear(); renderList(); };
  $("[data-x=up]").onclick = () => goUp();
  $("[data-x=newfolder]").onclick = () => newFolder();

  async function refresh() {
    try {
      data = Object.assign({ emailByUid: {} }, await load());
      fmap = {}; data.folders.forEach(f => fmap[f.id] = f);
      gmap = {}; data.guards.forEach(g => gmap[g.id] = g);
      cycles = new Set(data.folders.filter(f => { const seen = new Set(); for (let x = f; x; x = fmap[parentOf(x)]) { if (seen.has(x.id)) return true; seen.add(x.id); } return false; }).map(f => f.id));
      if (cur !== ROOT && cur !== ALL && !fmap[cur]) cur = ROOT;
      [...sel].forEach(k => { if (!(k[0] === "f" ? fmap[k.slice(2)] : gmap[k.slice(2)])) sel.delete(k); });
      render();
    } catch (e) { fail(e); }
  }

  function render() { renderTree(); renderList(); }

  function open(fid) {
    cur = fid; query = ""; searchBox.value = ""; sel.clear(); anchor = null;
    pathOf(fid).forEach(f => expanded.add(f.id)); persist(); render();
  }
  function goUp() {
    if (query) { searchBox.value = query = ""; renderList(); return; }
    if (cur === ALL) return open(ROOT);
    if (cur !== ROOT) open(parentOf(fmap[cur]));
  }

  // ---------- עץ ----------
  function renderTree() {
    const node = (id, label, depth, count, hasKids, drag) =>
      `<div class="xp-node${cur === id && !query ? " cur" : ""}" data-f="${esc(id)}" style="padding-inline-start:${6 + depth * 16}px"` +
      `${drag ? ` draggable="true"` : ""} role="treeitem">` +
      `<span class="xp-tog">${hasKids ? (expanded.has(id) || id === ROOT ? "▾" : "◂") : ""}</span>` +
      `<span class="xp-fi">${id === ALL ? "▦" : "📁"}</span><bdi>${esc(label)}</bdi>` +
      (count != null ? `<span class="xp-count">${count}</span>` : "") + `</div>`;
    const branch = (pid, depth) => childrenOf(pid).map(f => {
      const kids = childrenOf(f.id).length > 0;
      return node(f.id, f.name, depth, countIn(f.id), kids, true) + (kids && expanded.has(f.id) ? branch(f.id, depth + 1) : "");
    }).join("");
    const t = $(".xp-tree");
    t.innerHTML = node(ALL, "כל הגארדים", 0, data.guards.length, false) +
      node(ROOT, rootName, 0, null, data.folders.length > 0) + branch(ROOT, 1);
    t.querySelectorAll(".xp-node").forEach(n => {
      const id = n.dataset.f;
      n.onclick = e => {
        if (e.target.classList.contains("xp-tog") && id !== ROOT && id !== ALL) { expanded.has(id) ? expanded.delete(id) : expanded.add(id); persist(); renderTree(); }
        else open(id);
      };
      n.oncontextmenu = e => {
        e.preventDefault(); if (id === ALL) return;
        menu(e, id === ROOT ? [["תיקייה חדשה", () => newFolder(ROOT)]] : folderMenu(id));
      };
      dropTarget(n, id);
      if (n.draggable) n.ondragstart = e => { if (!sel.has("f:" + id)) sel = new Set(["f:" + id]); e.dataTransfer.setData("text/plain", [...sel].join(",")); e.dataTransfer.effectAllowed = "copyMove"; };
    });
  }

  // ---------- רשימה ----------
  function statusPills(g) {
    if (removedOf(g)) return `<span class="pill gone">הוסר מהמחשב</span>`;
    const off = g.disabled === true;
    return `<span class="pill ${off ? "on" : "off"}">${off ? (g.adminLock === true ? "מושבת על ידי המנהל" : "מושבת") : "פעיל"}</span>` +
      (staleOf(g) ? ` <span class="pill gone">לא מחובר</span>` : "");
  }

  function renderList() {
    const crumbs = query ? [`<span>תוצאות חיפוש: <bdi>${esc(query)}</bdi></span>`]
      : cur === ALL ? [`<a data-c="${ALL}">כל הגארדים</a>`]
      : [`<a data-c="">${rootName}</a>`].concat(pathOf(cur).map(f => `<a data-c="${esc(f.id)}"><bdi>${esc(f.name)}</bdi></a>`));
    $(".xp-crumbs").innerHTML = crumbs.join(`<span class="xp-sep">‹</span>`);
    $(".xp-crumbs").querySelectorAll("a").forEach(a => { a.onclick = () => open(a.dataset.c); dropTarget(a, a.dataset.c); });
    $("[data-x=up]").disabled = !query && cur === ROOT;

    const { folders, guards, showWhere } = items();
    const th = (k, label) => `<th data-s="${k}" class="${sortKey === k ? "sorted" : ""}">${label}${sortKey === k ? (sortDir > 0 ? " ▴" : " ▾") : ""}</th>`;
    const head = `<tr><th class="xp-ck"><input type="checkbox" data-all aria-label="בחירת הכול"></th>${th("name", "שם")}${th("status", "מצב")}` +
      `${th("version", "גרסה")}${th("seen", "נראה לאחרונה")}${admin ? th("account", "חשבון") : ""}${showWhere ? th("where", "מיקום") : ""}</tr>`;
    const cols = 5 + (admin ? 1 : 0) + (showWhere ? 1 : 0);
    const ck = k => `<td class="xp-ck"><input type="checkbox"${sel.has(k) ? " checked" : ""} aria-label="בחירה"></td>`;
    const frow = f => `<tr class="xp-row xp-frow${sel.has("f:" + f.id) ? " sel" : ""}" data-k="f:${esc(f.id)}" draggable="true">${ck("f:" + f.id)}` +
      `<td><span class="xp-fi">📁</span><bdi>${esc(f.name)}</bdi></td><td class="muted">תיקייה</td><td></td>` +
      `<td class="muted">${plural(countIn(f.id), "גארד אחד", "גארדים")}</td>${admin ? "<td></td>" : ""}` +
      `${showWhere ? `<td class="muted"><bdi>${esc(pathOf(parentOf(f)).map(x => x.name).join(" › ") || rootName)}</bdi></td>` : ""}</tr>`;
    const grow = g => `<tr class="xp-row${sel.has("g:" + g.id) ? " sel" : ""}" data-k="g:${esc(g.id)}" draggable="true">${ck("g:" + g.id)}` +
      `<td><span class="xp-fi">🛡</span><bdi>${esc(titleOf(g))}</bdi>${g.nickname ? ` <small class="muted"><bdi>${esc(g.name || "")}</bdi></small>` : ""}</td>` +
      `<td>${statusPills(g)}</td><td>${esc(g.version || "?")}</td><td>${esc(fmtTime(g.lastSeen))}</td>` +
      `${admin ? `<td><bdi>${esc(data.emailByUid[g.account] || g.account || "")}</bdi></td>` : ""}` +
      `${showWhere ? `<td class="muted"><bdi>${esc(where(g))}</bdi></td>` : ""}</tr>`;
    const rows = folders.map(frow).concat(guards.map(grow));
    const none = query ? "לא נמצא שום דבר." : filter !== "all" ? "אין כאן גארדים במצב הזה."
      : !data.guards.length && !data.folders.length ? "אין עדיין גארדים מחוברים." : "התיקייה ריקה.";
    $(".xp-list").innerHTML = `<table class="xp-table"><thead>${head}</thead><tbody>` +
      (rows.join("") || `<tr><td colspan="${cols}" class="muted xp-empty">${none}</td></tr>`) + `</tbody></table>`;

    const order = folders.map(f => "f:" + f.id).concat(guards.map(g => "g:" + g.id));
    [...sel].forEach(k => { if (!order.includes(k)) sel.delete(k); });
    $(".xp-list").querySelectorAll("th[data-s]").forEach(h => h.onclick = () => {
      sortDir = sortKey === h.dataset.s ? -sortDir : 1; sortKey = h.dataset.s; persist(); renderList(); });
    const all = $("[data-all]"); all.checked = order.length > 0 && order.every(k => sel.has(k));
    all.onchange = () => { sel = all.checked ? new Set(order) : new Set(); renderList(); };
    $(".xp-list").querySelectorAll(".xp-row").forEach(r => {
      const k = r.dataset.k;
      r.onclick = e => {
        if (e.target.type === "checkbox") { sel.has(k) ? sel.delete(k) : sel.add(k); anchor = k; return renderList(); }
        if (e.shiftKey && anchor && order.includes(anchor)) {
          const [a, b] = [order.indexOf(anchor), order.indexOf(k)].sort((x, y) => x - y);
          if (!e.ctrlKey) sel.clear(); order.slice(a, b + 1).forEach(x => sel.add(x));
        } else if (e.ctrlKey || e.metaKey) { sel.has(k) ? sel.delete(k) : sel.add(k); anchor = k; }
        else { sel = new Set([k]); anchor = k; }
        renderList(); root.focus();
      };
      r.ondblclick = () => k[0] === "f" ? open(k.slice(2)) : rename(k);
      r.oncontextmenu = e => { e.preventDefault(); if (!sel.has(k)) { sel = new Set([k]); anchor = k; renderList(); } menu(e, selectionMenu()); };
      r.ondragstart = e => { if (!sel.has(k)) { sel = new Set([k]); anchor = k; } e.dataTransfer.setData("text/plain", [...sel].join(",")); e.dataTransfer.effectAllowed = "copyMove"; };
      if (k[0] === "f") dropTarget(r, k.slice(2));
    });
    renderActions(order.length);
  }

  // ---------- פעולות על הבחירה ----------
  const selGuards = () => [...sel].filter(k => k[0] === "g").map(k => gmap[k.slice(2)]).filter(Boolean);
  const selFolders = () => [...sel].filter(k => k[0] === "f").map(k => k.slice(2)).filter(id => fmap[id]);
  const inRealFolder = () => !query && cur !== ROOT && cur !== ALL;

  function selectionMenu() {
    const gs = selGuards(), fs = selFolders(), out = [];
    if (gs.length) {
      if (gs.some(g => canToggle(g) && g.disabled !== true)) out.push(["השבתה", () => setDisabled(gs, true)]);
      if (gs.some(g => canToggle(g) && g.disabled === true)) out.push(["הפעלה", () => setDisabled(gs, false)]);
      if (gs.length === 1 && !fs.length) out.push(["כינוי", () => rename("g:" + gs[0].id)]);
    }
    if (fs.length === 1 && !gs.length) out.push(["פתיחה", () => open(fs[0])], ["שינוי שם", () => rename("f:" + fs[0])]);
    if (gs.length || fs.length) out.push(["העברה לתיקייה…", () => pick("לאן להעביר?").then(t => t != null && move([...sel], t, false))]);
    if (gs.length && !fs.length) out.push(["הוספה לתיקייה נוספת…", () => pick("לאיזו תיקייה להוסיף?", true).then(t => t != null && move([...sel], t, true))]);
    if (gs.length && inRealFolder()) out.push(["הוצאה מהתיקייה הזו", () => unfile(gs)]);
    if (fs.length && !gs.length) out.push(["מחיקת תיקייה", () => deleteFolders(fs)]);
    if (gs.length && !fs.length && gs.every(canDelete)) out.push(["מחיקה מהרשימה", () => forget(gs)]);
    return out;
  }
  function folderMenu(id) {
    sel = new Set(["f:" + id]);
    return [["פתיחה", () => open(id)], ["תיקייה חדשה בתוכה", () => newFolder(id)], ["שינוי שם", () => rename("f:" + id)],
      ["העברה לתיקייה…", () => pick("לאן להעביר?").then(t => t != null && move(["f:" + id], t, false))], ["מחיקת תיקייה", () => deleteFolders([id])]];
  }

  function renderActions(shown) {
    const box = $(".xp-actions"), list = sel.size ? selectionMenu() : [];
    box.innerHTML = (sel.size ? `<span class="muted">${plural(sel.size, "פריט אחד נבחר", "פריטים נבחרו")}</span>` : "") +
      list.map((a, i) => `<button class="secondary" data-i="${i}">${esc(a[0])}</button>`).join("");
    box.querySelectorAll("button").forEach(b => b.onclick = () => list[+b.dataset.i][1]());
    $(".xp-status").textContent = plural(shown, "פריט אחד", "פריטים") + (query ? " נמצאו" : "") +
      "  ·  לחיצה כפולה פותחת תיקייה, גרירה מעבירה (עם Ctrl: מוסיפה), לחיצה ימנית לפעולות";
  }

  // השבתה של גארד לא מחובר לא תגיע אליו עכשיו (מחשב כבוי, או רשומה של התקנה ישנה): מזהירים לפני ששומרים.
  function confirmOffline(list) {
    const away = list.filter(staleOf);
    if (!away.length) return true;
    const twins = data.guards.filter(g => !removedOf(g) && !staleOf(g) && !list.includes(g) &&
      away.some(x => x.account === g.account && x.name === g.name));
    return confirm((away.length === 1 ? "הגארד הזה לא מחובר כרגע:" : "הגארדים האלה לא מחוברים כרגע:") + "\n" +
      away.map(g => "• " + titleOf(g) + " (נראה לאחרונה: " + fmtTime(g.lastSeen) + ")").join("\n") +
      "\n\nההשבתה תישמר, אבל תיכנס לתוקף רק כשהגארד יתחבר שוב. אם המחשב דולק ומחובר לאינטרנט, כנראה זו רשומה של התקנה ישנה, " +
      "וצריך לחבר את הגארד שבמחשב מחדש: לוח הבקרה שלו ← \"חיבור לחשבון\"." +
      (twins.length ? "\n\nשימו לב: יש ברשימה גארד באותו שם שכן מחובר: " + twins.map(titleOf).join(", ") + ". אולי התכוונתם אליו." : "") +
      "\n\nלהשבית בכל זאת?");
  }
  async function setDisabled(gs, off) {
    if (off) { await refresh(); gs = gs.map(g => gmap[g.id]).filter(Boolean); } // הדף אולי פתוח הרבה זמן: בודקים מצב עדכני
    const list = gs.filter(g => canToggle(g) && (g.disabled === true) !== off);
    if (!list.length || (off && !confirmOffline(list))) return;
    return act((off ? "הושבתו: " : "הופעלו: ") + list.map(titleOf).join(", "), list.map(g => update(g, disabledPatch(off))));
  }
  function unfile(gs) {
    const fid = cur;
    return act("הוצאו מהתיקייה: " + gs.map(titleOf).join(", "), gs.map(g => update(g, foldersPatch(foldersOf(g).filter(id => id !== fid)))));
  }
  function forget(gs) {
    if (!confirm("למחוק מהרשימה באתר: " + gs.map(titleOf).join(", ") + "?\nזה לא מסיר שום דבר מהמחשב." +
      (gs.every(removedOf) ? "" : "\nגארד שעדיין מותקן ימשיך לעבוד, אבל יפסיק להתחבר לחשבון עד שיחובר מחדש."))) return;
    sel.clear();
    return act("נמחקו מהרשימה: " + gs.map(titleOf).join(", "), gs.map(g => deleteDoc(doc(db, "guards", g.id))));
  }

  // העברה: גארד עובר מהתיקייה הנוכחית ליעד (בתצוגת "כל הגארדים" או בחיפוש: מכל התיקיות שלו).
  // עם Ctrl או "הוספה" הוא נשאר גם במקומו. תיקייה עוברת עם כל מה שבתוכה; אי אפשר להעביר תיקייה לתוך עצמה.
  function move(keys, target, copy) {
    const jobs = [], names = [];
    for (const k of keys) {
      const id = k.slice(2);
      if (k[0] === "g" && gmap[id]) {
        const g = gmap[id], now = foldersOf(g);
        const ids = copy ? now.slice() : inRealFolder() ? now.filter(x => x !== cur) : [];
        if (target !== ROOT && !ids.includes(target)) ids.push(target);
        if (ids.join() !== now.join()) { jobs.push(update(g, foldersPatch(ids))); names.push(titleOf(g)); }
      } else if (k[0] === "f" && fmap[id]) {
        if (descendants(id).has(target)) { fail("אי אפשר להעביר תיקייה לתוך עצמה."); return; }
        if (parentOf(fmap[id]) !== target) { jobs.push(updateDoc(fdoc(id), { parent: target || null })); names.push(fmap[id].name); }
      }
    }
    if (!jobs.length) return;
    if (target) expanded.add(target);
    sel.clear(); persist();
    return act((copy ? "נוספו ל־" : "הועברו ל־") + (target === ROOT ? rootName : fmap[target].name) + ": " + names.join(", "), jobs);
  }

  function rename(k) {
    const id = k.slice(2);
    if (k[0] === "g") {
      const g = gmap[id]; if (!g) return;
      const v = prompt("כינוי לגארד " + (g.name || "") + " (ריק = בלי כינוי):", g.nickname || "");
      if (v === null) return;
      return act("הכינוי נשמר", [update(g, { nickname: v.trim().slice(0, 60) })]);
    }
    const f = fmap[id]; if (!f) return;
    const v = (prompt("שם התיקייה:", f.name) || "").trim().slice(0, 60);
    if (!v || v === f.name) return;
    return act("שם התיקייה שונה ל־" + v, [updateDoc(fdoc(id), { name: v })]);
  }

  async function createFolder(name, parent) {
    name = String(name || "").trim().slice(0, 60);
    if (!name) { fail("יש להקליד שם תיקייה"); return; }
    if (parent) expanded.add(parent);
    persist();
    await act("התיקייה נוצרה: " + name, [setDoc(doc(collection(db, ...folderPath)), { name, parent: parent || null, createdAt: serverTimestamp() })]);
  }
  function newFolder(parent) {
    const p = parent !== undefined ? parent : (query || cur === ALL ? ROOT : cur);
    const name = prompt("שם התיקייה החדשה" + (p ? " בתוך " + fmap[p].name : "") + ":");
    if (name !== null) return createFolder(name, p);
  }
  const addFolder = name => createFolder(name, query || cur === ALL ? ROOT : cur); // לשימוש מבחוץ

  async function deleteFolders(ids) {
    const all = new Set(); ids.forEach(id => descendants(id).forEach(x => all.add(x)));
    const sub = all.size - ids.length;
    if (!confirm("למחוק " + (ids.length === 1 ? "את התיקייה \"" + fmap[ids[0]].name + "\"" : ids.length + " תיקיות") +
      (sub ? " ועוד " + plural(sub, "תיקייה אחת שבתוכה", "תיקיות שבתוכן") : "") + "?\nהגארדים עצמם לא יימחקו.")) return;
    try {
      await Promise.all(data.guards.filter(g => foldersOf(g).some(id => all.has(id)))
        .map(g => update(g, foldersPatch(foldersOf(g).filter(id => !all.has(id))))));
    } catch (e) { fail(e); return refresh(); }
    if (all.has(cur)) cur = parentOf(fmap[ids[0]]);
    sel.clear(); persist();
    return act(ids.length === 1 ? "התיקייה נמחקה" : "התיקיות נמחקו", [...all].map(id => deleteDoc(fdoc(id))));
  }

  // ---------- גרירה ----------
  function dropTarget(el, target) {
    if (target === ALL) return;
    el.ondragover = e => { e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move"; el.classList.add("drop"); };
    el.ondragleave = () => el.classList.remove("drop");
    el.ondrop = e => {
      e.preventDefault(); el.classList.remove("drop");
      const keys = (e.dataTransfer.getData("text/plain") || "").split(",").filter(k => /^[fg]:/.test(k));
      if (keys.length) move(keys, target, e.ctrlKey);
    };
  }

  // ---------- בחירת תיקייה ----------
  function pick(title, onlyFolders) {
    return new Promise(resolve => {
      const bad = new Set(); selFolders().forEach(id => descendants(id).forEach(x => bad.add(x)));
      const opt = (id, label, depth) => `<button class="xp-pick" data-p="${esc(id)}"${bad.has(id) ? " disabled" : ""}` +
        ` style="padding-inline-start:${10 + depth * 18}px">📁 <bdi>${esc(label)}</bdi></button>`;
      const branch = (pid, depth) => childrenOf(pid).map(f => opt(f.id, f.name, depth) + branch(f.id, depth + 1)).join("");
      const box = document.createElement("div"); box.className = "xp-modal";
      box.innerHTML = `<div class="xp-dialog" role="dialog" aria-label="${esc(title)}"><b>${esc(title)}</b><div class="xp-picks">` +
        (onlyFolders ? "" : opt(ROOT, rootName + " (בלי תיקייה)", 0)) +
        (branch(ROOT, onlyFolders ? 0 : 1) || `<p class="muted">אין עדיין תיקיות.</p>`) +
        `</div><div class="row"><button class="secondary" data-p-new>תיקייה חדשה…</button><button class="secondary" data-p-cancel>ביטול</button></div></div>`;
      const done = v => { box.remove(); resolve(v); };
      box.onclick = e => { if (e.target === box) done(null); };
      box.querySelector("[data-p-cancel]").onclick = () => done(null);
      box.querySelector("[data-p-new]").onclick = async () => {
        const name = (prompt("שם התיקייה החדשה:") || "").trim().slice(0, 60); if (!name) return;
        const r = doc(collection(db, ...folderPath));
        try { await setDoc(r, { name, parent: null, createdAt: serverTimestamp() }); } catch (e) { fail(e); return done(null); }
        await refresh(); done(r.id);
      };
      box.querySelectorAll("[data-p]").forEach(b => b.onclick = () => done(b.dataset.p));
      box.onkeydown = e => { if (e.key === "Escape") done(null); };
      document.body.appendChild(box);
      (box.querySelector("[data-p]:not([disabled])") || box.querySelector("[data-p-cancel]")).focus();
    });
  }

  // ---------- תפריט לחיצה ימנית ----------
  function menu(e, list) {
    document.querySelectorAll(".xp-menu").forEach(m => m.remove());
    if (!list.length) return;
    const m = document.createElement("div"); m.className = "xp-menu"; m.setAttribute("role", "menu");
    m.innerHTML = list.map((a, i) => `<button data-i="${i}" role="menuitem">${esc(a[0])}</button>`).join("");
    document.body.appendChild(m);
    m.style.left = Math.max(8, Math.min(e.clientX, innerWidth - m.offsetWidth - 8)) + "px";
    m.style.top = Math.max(8, Math.min(e.clientY, innerHeight - m.offsetHeight - 8)) + "px";
    const close = () => { m.remove(); document.removeEventListener("click", close); };
    m.querySelectorAll("button").forEach(b => b.onclick = ev => { ev.stopPropagation(); close(); list[+b.dataset.i][1](); });
    setTimeout(() => document.addEventListener("click", close), 0);
  }

  // ---------- מקלדת ----------
  root.addEventListener("keydown", e => {
    const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k.toLowerCase() === "f") { e.preventDefault(); searchBox.focus(); searchBox.select(); return; }
    if (e.target.closest("input, select, textarea")) {
      if (e.target === searchBox && k === "Escape") { searchBox.value = query = ""; renderList(); root.focus(); }
      return;
    }
    if (ctrl && k.toLowerCase() === "a") { e.preventDefault(); sel = new Set([...$(".xp-list").querySelectorAll(".xp-row")].map(r => r.dataset.k)); renderList(); }
    else if (k === "Escape") { sel.clear(); renderList(); }
    else if (k === "Backspace") { e.preventDefault(); goUp(); }
    else if (k === "F2" && sel.size === 1) { e.preventDefault(); rename([...sel][0]); }
    else if (k === "Enter" && sel.size === 1 && [...sel][0][0] === "f") open([...sel][0].slice(2));
    else if (k === "Delete" && sel.size) {
      const fs = selFolders(), gs = selGuards();
      if (fs.length && !gs.length) deleteFolders(fs);
      else if (gs.length && !fs.length && inRealFolder()) unfile(gs);
      else if (gs.length && !fs.length && gs.every(canDelete)) forget(gs);
    }
  });

  return { refresh, addFolder };
}
