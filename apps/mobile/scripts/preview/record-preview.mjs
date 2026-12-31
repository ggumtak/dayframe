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
// Keep the literal multipliers in largeText for shots that derive their 130% scale from it.
export const scaleText = factor => `document.addEventListener('DOMContentLoaded', () => {
  const scale = () => document.querySelectorAll('[dir], input, textarea').forEach(el => {
    // A task title has its own text and a nested priority mark that inherits its size.
    if (el.dataset.scaled || (!el.matches('input, textarea') && ![...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()))) return;
    const s = getComputedStyle(el);
    if (/Feather/i.test(s.fontFamily) || /^[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\u200d\\ufe0f]+$/u.test(el.textContent)) return;
    const px = parseFloat(s.fontSize), h = parseFloat(s.lineHeight);
    // A field can change typography as it goes from placeholder to value.
    // Reapply the preview scale when React replaces both inline metrics.
    if (el.matches('input, textarea')) {
      const observer = new MutationObserver(() => {
        if (el.style.fontSize === el.dataset.scaled) return;
        const style = getComputedStyle(el);
        const size = parseFloat(style.fontSize), height = parseFloat(style.lineHeight);
        el.style.fontSize = ${factor} * size + 'px';
        el.dataset.scaled = el.style.fontSize;
        if (height) el.style.lineHeight = ${factor} * height + 'px';
      });
      observer.observe(el, { attributes: true, attributeFilter: ['style'] });
    }
    el.style.fontSize = ${factor} * px + 'px';
    el.dataset.scaled = el.style.fontSize;
    if (h) el.style.lineHeight = ${factor} * h + 'px';
  });
  new MutationObserver(scale).observe(document.body, { childList:true, subtree:true });
  scale();
});`;
export const largeText = scaleText(2);

// Report the same scale to layout code that reads Dimensions on web.
export const fontScale = factor => ({ measure: async page => {
  await page.route('**/*.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll(/\bfontScale:\s*1(?=\s*[,}])/g, 'fontScale:' + factor) });
  });
  await page.reload();
  await page.waitForTimeout(1500);
} });

export const phoneSizes = [320, 360, 412].flatMap(width => [1, 1.3, 1.5, 2].map(scale => ({
  suffix: width + '-' + Math.round(scale * 100), viewport: { width, height: 780 }, scale,
  text: scale === 1 ? '' : scaleText(scale), steps: scale === 1 ? [] : [fontScale(scale)],
})));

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
