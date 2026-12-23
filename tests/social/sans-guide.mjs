// Les autres suites testent leur page, pas le tuto (V8, mission 5) : premier lancement, « Quoi de neuf » et
// astuces sont coupés sur l'appareil de test. Le tuto a sa propre suite : tests/guide/ui.test.mjs.
// CONTEXTE=/chemin/module.mjs (facultatif) : prépare chaque navigateur (ex. faire tourner les suites en mode serveur).
export function sansGuide(browser) {
  const make = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await make(options);
    await context.addInitScript(() => { try { localStorage.setItem('macinetheque:sans-guide', '1'); } catch { /* stockage indisponible */ } });
    if (process.env.CONTEXTE) (await import(process.env.CONTEXTE)).default(context);
    return context;
  };
  return browser;
}
