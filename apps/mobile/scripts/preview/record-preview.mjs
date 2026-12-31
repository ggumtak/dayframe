// Local fake of just the compare-and-set record RPC. The harness blocks external requests.
export const rpc = `(() => {
  const fetch = window.fetch.bind(window), rows = new Map();
  window.previewRecord = key => rows.get(key);
  window.previewRecordChange = (key, payload) => {
    rows.set(key, { record_key: key, revision: (rows.get(key)?.revision ?? 0) + 1, payload });
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  };
  window.fetch = async (url, args) => {
    if (!String(url).endsWith('/rpc/dayframe_exchange_records')) return fetch(url, args);
    const {known, changes} = JSON.parse(args.body);
    if (changes.length > 24) throw Error('batch');
    for (const {key, revision, value} of changes) {
      if ((rows.get(key)?.revision ?? known[key] ?? 0) !== revision) continue;
      rows.set(key, {record_key:key, revision:revision+1, payload:value});
    }
    return Response.json([...rows.values()].filter(row => known[row.record_key] !== row.revision).slice(0,48));
  };
})();`;
export const offline = `Object.defineProperty(navigator, 'onLine', { get: () => false });`;
// Keep even the unrelated app update check local.
export const releases = `(() => {
  const original = window.fetch.bind(window);
  window.fetch = (url, options) => String(url).startsWith('https://api.github.com/')
    ? Promise.resolve(Response.json({ tag_name: 'v1.0.0', assets: [] })) : original(url, options);
})();`;
export const scaleText = factor => `document.addEventListener('DOMContentLoaded', () => {
  const scale = () => document.querySelectorAll('[dir], input, textarea').forEach(el => {
    if (el.dataset.scaled || (!el.matches('input, textarea') && (!el.childNodes.length || el.childElementCount))) return;
    const s = getComputedStyle(el);
    if (/Feather/i.test(s.fontFamily)) return;
    const px = parseFloat(s.fontSize), h = parseFloat(s.lineHeight);
    // A field can change typography as it goes from placeholder to value.
    // Reapply the preview scale when React replaces both inline metrics.
    if (el.matches('input, textarea')) {
      const observer = new MutationObserver(() => {
        if (el.style.fontSize === el.dataset.scaled) return;
        const style = getComputedStyle(el);
        const size = parseFloat(style.fontSize), height = parseFloat(style.lineHeight);
        el.dataset.scaled = el.style.fontSize = ${factor} * size + 'px';
        if (height) el.style.lineHeight = ${factor} * height + 'px';
      });
      observer.observe(el, { attributes: true, attributeFilter: ['style'] });
    }
    el.dataset.scaled = ${factor} * px + 'px';
    el.style.fontSize = ${factor} * px + 'px';
    if (h) el.style.lineHeight = ${factor} * h + 'px';
  });
  new MutationObserver(scale).observe(document.body, { childList:true, subtree:true });
  scale();
});`;
export const largeText = scaleText(2);

/** The big key. It names the set it finishes, and ignores a second press this soon after the last. */
export const record = { measure: async page => {
  await page.waitForTimeout(420);
  await page.locator('[aria-label*="세트 완료하기"]:visible').click({ timeout: 5000 });
}, noSettle: true };

/** 할 일 → 더 보기 → 시간대: shows only the rows of that part of the day (전체, 오전, 오후, 저녁). */
export const pickSlot = name => async page => {
  await page.getByLabel('더 보기', { exact: true }).last().click({ timeout: 3000 });
  await page.getByLabel(/^시간대/).last().click({ timeout: 3000 });
  await page.getByRole('tab', { name: new RegExp('^' + name + '( \\d+)?$') }).last().click({ timeout: 3000 });
  await page.waitForTimeout(450);
};
