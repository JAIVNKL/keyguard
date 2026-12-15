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
