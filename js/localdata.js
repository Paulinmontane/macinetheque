// ============================================================================
//  Copie de MES données sur l'appareil (téléphone, ordinateur, tablette).
//
//  Pourquoi : avec une grosse collection, relire toutes les notes dans Supabase
//  à chaque ouverture prend plusieurs secondes sur un téléphone (266 Ko pour
//  11 000 notes). Le site garde donc une copie de mes données dans le
//  navigateur (IndexedDB, le « disque » des sites web) : à l'ouverture, il
//  affiche cette copie tout de suite, puis vérifie en arrière-plan auprès de
//  Supabase ce qui a changé (sur un autre appareil, par exemple) et ne
//  télécharge que ça (js/store.js, fonction syncAll).
//
//  Règles :
//    - une copie par compte (clé = identifiant du compte), jamais mélangées ;
//    - effacée à la déconnexion (ordinateur partagé : rien ne reste) ;
//    - format daté (FORMAT) : une copie d'un ancien format est ignorée ;
//    - si IndexedDB est indisponible (navigation privée, stockage plein) ou ne
//      répond pas vite, le site fonctionne exactement comme avant (lecture en ligne).
//  La copie n'est qu'une copie : la vraie référence reste Supabase.
// ============================================================================

const DB_NAME = 'macinetheque';
const STORE = 'copies';
export const FORMAT = 1; // à augmenter si la forme de la copie change (les anciennes sont alors ignorées)
const OPEN_TIMEOUT = 1500; // millisecondes : au-delà, on n'attend plus l'appareil (lecture en ligne à la place)

let opening = null;

/** Ouvre la base de l'appareil (une seule fois). Rejette si indisponible. */
function openDb() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB indisponible')); return; }
    let request;
    try { request = indexedDB.open(DB_NAME, 1); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = null; }; // (un autre onglet met la base à jour)
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('IndexedDB'));
    request.onblocked = () => reject(new Error('IndexedDB bloquée'));
  });
  opening.catch(() => { opening = null; });
  return opening;
}

/** Une opération sur le magasin « copies », avec une limite de temps (Safari peut rester muet). */
async function withStore(mode, fn, timeout = OPEN_TIMEOUT) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('IndexedDB trop lente')), timeout); });
  try {
    return await Promise.race([deadline, openDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB'));
    }))]);
  } finally { clearTimeout(timer); }
}

/** La copie gardée pour ce compte, ou null (absente, ancien format, autre compte, appareil muet). */
export async function readCopy(userId) {
  if (!userId) return null;
  try {
    const copy = await withStore('readonly', (store) => store.get(userId));
    if (!copy || copy.format !== FORMAT || copy.user !== userId || !copy.data) return null;
    return copy;
  } catch { return null; }
}

/** Enregistre la copie de ce compte (silencieux en cas d'échec : ce n'est qu'une copie). */
export async function writeCopy(userId, data) {
  if (!userId) return false;
  try {
    await withStore('readwrite', (store) => store.put({ format: FORMAT, user: userId, savedAt: Date.now(), data }, userId), 8000);
    return true;
  } catch { return false; }
}

/** Efface toutes les copies de cet appareil (déconnexion, suppression du compte). */
export async function clearCopies() {
  try { await withStore('readwrite', (store) => store.clear(), 4000); } catch { /* rien à effacer */ }
}
