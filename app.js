// קוד משותף: אתחול Firebase, התחברות עם Google, ושמירת רשומת משתמש.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
const provider = new GoogleAuthProvider();

export function signInWithGoogle() { return signInWithPopup(auth, provider); }
export function signOutUser() { return signOut(auth); }
export function onUser(cb) { return onAuthStateChanged(auth, cb); }

// יוצר רשומת משתמש בכניסה ראשונה, ומעדכן "נראה לאחרונה". מחזיר את נתוני המשתמש (כולל blocked).
export async function ensureUserDoc(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const data = {
      email: user.email, name: user.displayName || "",
      blocked: false, createdAt: serverTimestamp(), lastSeen: serverTimestamp()
    };
    await setDoc(ref, data);
    return data;
  }
  try { await setDoc(ref, { lastSeen: serverTimestamp() }, { merge: true }); } catch (e) { /* חסום: אין הרשאת עדכון */ }
  return snap.data();
}

// קוד חיבור קצר לחשבון: נוצר פעם אחת ונשמר ב-users/{uid}.enrollCode; הגארד מקליד אותו כדי להשתייך.
// 8 תווים מתוך סט ללא תווים מבלבלים (0/O/1/I/L). מחזיר את הקוד הקיים אם כבר יש.
export async function ensureEnrollCode(user, me) {
  if (me && me.enrollCode) return me.enrollCode;
  const code = genEnrollCode();
  // enrollCodes/{code} = { uid }  — קריא לכולם (הגארד פותר קוד->uid), ניתן ליצירה רק ע"י בעל ה-uid.
  await setDoc(doc(db, "enrollCodes", code), { uid: user.uid, createdAt: serverTimestamp() });
  await setDoc(doc(db, "users", user.uid), { enrollCode: code }, { merge: true });
  return code;
}

function genEnrollCode() {
  const cs = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const arr = new Uint32Array(8);
  crypto.getRandomValues(arr);
  let s = "";
  for (let i = 0; i < 8; i++) s += cs[arr[i] % cs.length];
  return s;
}
