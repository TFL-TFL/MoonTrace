const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(scope) {
  return Array.from(scope.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.getAttribute('aria-hidden') === 'true') return false;
    return element.getClientRects().length > 0;
  });
}

export function createSheetManager(options) {
  const { root, appRoot, onEmpty } = options;
  const stack = [];
  let baseFocus = null;

  function syncInert() {
    const hasSheets = stack.length > 0;
    if (appRoot) appRoot.inert = hasSheets;
    document.body.classList.toggle('sheet-open', hasSheets);
    stack.forEach((entry, index) => {
      entry.overlay.inert = index !== stack.length - 1;
    });
  }

  function focusSheet(entry) {
    const candidates = focusableIn(entry.sheet);
    const target = candidates.find((element) => element.hasAttribute('data-autofocus')) || candidates[0] || entry.sheet;
    try { target.focus({ preventScroll: true }); } catch { target.focus(); }
  }

  function restoreFocus(entry) {
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      const previous = entry.previousFocus;
      if (previous && previous.isConnected && top.overlay.contains(previous)) {
        try { previous.focus({ preventScroll: true }); return; } catch { /* 继续回退 */ }
      }
      focusSheet(top);
      return;
    }
    if (entry.previousFocus && entry.previousFocus.isConnected) {
      try { entry.previousFocus.focus({ preventScroll: true }); return; } catch { /* 继续回退 */ }
    }
    if (baseFocus && baseFocus.isConnected) {
      try { baseFocus.focus({ preventScroll: true }); return; } catch { /* 继续回退 */ }
    }
    const fallback = appRoot ? appRoot.querySelector('[data-page-title]') : null;
    if (fallback) {
      if (!fallback.hasAttribute('tabindex')) fallback.setAttribute('tabindex', '-1');
      try { fallback.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    }
  }

  function closeTop(closeOptions = {}) {
    const entry = stack.pop();
    if (!entry) return;
    entry.overlay.remove();
    syncInert();
    if (closeOptions.restoreFocus !== false) restoreFocus(entry);
    if (stack.length === 0 && typeof onEmpty === 'function') onEmpty();
  }

  function closeAll(closeOptions = {}) {
    if (stack.length === 0) return;
    const first = stack[0];
    while (stack.length > 0) {
      const entry = stack.pop();
      entry.overlay.remove();
    }
    syncInert();
    if (closeOptions.restoreFocus !== false) restoreFocus(first);
    if (stack.length === 0 && typeof onEmpty === 'function') onEmpty();
  }

  function open(sheetOptions) {
    const { html, labelledBy, initialFocus } = sheetOptions;
    baseFocus = document.activeElement;
    const previousFocus = stack.length > 0 ? document.activeElement : baseFocus;
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop';
    overlay.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="' + labelledBy + '" tabindex="-1">' + html + '</div>';
    root.appendChild(overlay);
    const sheet = overlay.querySelector('.sheet');
    const entry = { overlay, sheet, previousFocus };
    stack.push(entry);
    syncInert();
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeTop();
    });
    let target = null;
    if (initialFocus) {
      try { target = sheet.querySelector(initialFocus); } catch { target = null; }
    }
    if (!target) target = sheet.querySelector('[data-autofocus]');
    if (!target) {
      const candidates = focusableIn(sheet);
      target = candidates[0] || sheet;
    }
    try { target.focus({ preventScroll: true }); } catch { target.focus(); }
    return entry;
  }

  function onKeydown(event) {
    if (stack.length === 0) return;
    const top = stack[stack.length - 1];
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTop();
      return;
    }
    if (event.key !== 'Tab') return;
    const candidates = focusableIn(top.sheet);
    if (candidates.length === 0) {
      event.preventDefault();
      top.sheet.focus();
      return;
    }
    const first = candidates[0];
    const last = candidates[candidates.length - 1];
    const active = document.activeElement;
    if (!top.sheet.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener('keydown', onKeydown);

  return {
    open,
    closeTop,
    closeAll,
    get size() { return stack.length; },
    get top() { return stack[stack.length - 1] || null; },
  };
}
