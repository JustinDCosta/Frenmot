// Firebase Authentication and Cloud Firestore, loaded on demand from
// Google's CDN. Only account.js imports this file, and only once someone
// opens the account section or has signed in before.
//
// Firestore layout, readable and writable only by the signed-in owner
// (see firestore.rules):
//   users/{uid}/words/{wordId}  { w: word, m: stamp, del: bool, t: server time }
//   users/{uid}/meta/main       { profile, settings, settingsM, log, stats, starterAdded, t }

const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';

// These values identify the Firebase project; they are not secrets.
// Access is controlled by Authentication and the Firestore rules.
const CONFIG = {
  apiKey: 'AIzaSyBhza2OSnVaFP9EeWsBlB-bZURqgsBImHI',
  projectId: 'frenmot',
  appId: '1:777010235211:web:366c1fea2796469f69cace',
  messagingSenderId: '777010235211'
};

// The sign-in window must come from the same site as the app, or browsers
// that block third-party storage (Safari, Firefox) lose the session.
function authDomain() {
  const host = location.hostname;
  return host === 'frenmot.web.app' || host === 'frenmot.firebaseapp.com' ? host : 'frenmot.firebaseapp.com';
}

const BATCH = 400;
const plain = (v) => JSON.parse(JSON.stringify(v));

export async function connect() {
  const [{ initializeApp }, A] = await Promise.all([
    import(`${SDK}firebase-app.js`),
    import(`${SDK}firebase-auth.js`)
  ]);
  const app = initializeApp({ ...CONFIG, authDomain: authDomain() });
  const auth = A.getAuth(app);
  A.useDeviceLanguage(auth);

  let store = null;
  const firestore = () => {
    store ||= import(`${SDK}firebase-firestore-lite.js`).then((F) => ({ F, db: F.getFirestore(app) }));
    return store;
  };

  const wordsCol = (F, db, uid) => F.collection(db, 'users', uid, 'words');
  const metaRef = (F, db, uid) => F.doc(db, 'users', uid, 'meta', 'main');

  async function inBatches(items, write) {
    const { F, db } = await firestore();
    for (let i = 0; i < items.length; i += BATCH) {
      const batch = F.writeBatch(db);
      for (const item of items.slice(i, i + BATCH)) write(batch, F, db, item);
      await batch.commit();
    }
  }

  return {
    onAuth: (fn) => A.onAuthStateChanged(auth, fn),
    // Called straight from a click so the browser allows the window. Where
    // pop-ups are blocked (some installed apps), sign in on a full page instead.
    signInGoogle: () => {
      const provider = new A.GoogleAuthProvider();
      return A.signInWithPopup(auth, provider).catch((err) => {
        if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
          return A.signInWithRedirect(auth, provider);
        }
        throw err;
      });
    },
    signInEmail: (email, password) => A.signInWithEmailAndPassword(auth, email, password),
    createAccount: (email, password) => A.createUserWithEmailAndPassword(auth, email, password),
    resetPassword: (email) => A.sendPasswordResetEmail(auth, email),
    signOut: () => A.signOut(auth),
    deleteUser: () => A.deleteUser(auth.currentUser),
    preloadStore: () => firestore().then(() => {}),

    /** Word documents changed after `since` (server time in ms), or all of them. */
    async getWords(uid, since = 0) {
      const { F, db } = await firestore();
      const col = wordsCol(F, db, uid);
      const q = since > 0 ? F.query(col, F.where('t', '>', F.Timestamp.fromMillis(since))) : col;
      const snap = await F.getDocs(q);
      return snap.docs.map((d) => {
        const x = d.data();
        return { id: d.id, m: Number(x.m) || 0, del: !!x.del, w: x.w || null, t: x.t?.toMillis?.() || 0 };
      });
    },

    putWords(uid, items) {
      return inBatches(items, (batch, F, db, { id, doc }) => {
        batch.set(F.doc(wordsCol(F, db, uid), id), { ...plain(doc), t: F.serverTimestamp() });
      });
    },

    async getMeta(uid) {
      const { F, db } = await firestore();
      const snap = await F.getDoc(metaRef(F, db, uid));
      if (!snap.exists()) return null;
      const { t, ...rest } = snap.data();
      return rest;
    },

    async putMeta(uid, meta) {
      const { F, db } = await firestore();
      await F.setDoc(metaRef(F, db, uid), { ...plain(meta), t: F.serverTimestamp() });
    },

    /** Delete every document this account stored. */
    async deleteAll(uid) {
      const { F, db } = await firestore();
      const snap = await F.getDocs(wordsCol(F, db, uid));
      await inBatches(snap.docs, (batch, _F, _db, d) => batch.delete(d.ref));
      await F.deleteDoc(metaRef(F, db, uid));
    }
  };
}
