// Préchargement des fichiers du démarrage, APRÈS la première image à l'écran.
// Pourquoi : demandés dès le début, les ~40 fichiers du site se disputent le réseau avec les feuilles de style,
// et sur un téléphone en 4G lent la première image arrivait 0,9 s plus tard (1,8 s au lieu de 0,9 s) sans que le
// site soit prêt plus tôt. Ici la mise en page passe d'abord, puis tous les fichiers sont demandés ensemble
// (au lieu d'un niveau après l'autre). La liste est dans index.html (#modules-demarrage), générée et vérifiée par
// tests/unit/modulepreload.test.mjs. Script classique tout petit : aucune dépendance.
(() => {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    let files = [];
    try { files = JSON.parse(document.getElementById('modules-demarrage')?.textContent || '[]'); } catch { files = []; }
    for (const href of files) {
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.href = href;
      document.head.append(link);
    }
  };
  try {
    new PerformanceObserver((list, observer) => {
      if (list.getEntries().length) { observer.disconnect(); go(); }
    }).observe({ type: 'paint', buffered: true });
  } catch { go(); } // navigateur sans cette mesure : tout de suite
  setTimeout(go, 1200); // sécurité : si aucune « première image » n'est signalée (onglet caché…), on y va quand même
})();
