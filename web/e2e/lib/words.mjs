export const WORD = /[A-Za-z][A-Za-z'’]*/g;

export function screenWords(rootSelector) {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) return { count: 0, words: [] };
  const word = /[A-Za-z][A-Za-z'’]*/g;
  const memo = new Map();
  const hidden = (el) => {
    if (!el || el === document.documentElement || el === document.body) return false;
    if (memo.has(el)) return memo.get(el);
    let h = el.hasAttribute('data-catalog') || el.getAttribute('aria-hidden') === 'true' || el.hidden || ['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TITLE'].includes(el.tagName);
    if (!h) {
      const cs = getComputedStyle(el);
      h = cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0;
      if (!h && cs.display !== 'contents') {
        const r = el.getBoundingClientRect();
        h = r.width <= 1 && r.height <= 1 && (cs.overflow === 'hidden' || cs.clip !== 'auto' || cs.clipPath !== 'none');
      }
    }
    h = h || hidden(el.parentElement);
    memo.set(el, h);
    return h;
  };
  const words = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement || hidden(node.parentElement)) continue;
    words.push(...(node.textContent.match(word) ?? []));
  }
  for (const input of root.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (!input.value && !hidden(input)) words.push(...(input.getAttribute('placeholder').match(word) ?? []));
  }
  return { count: words.length, words };
}

export function wordBudget(design) {
  return Math.ceil((design * 11) / 10);
}
