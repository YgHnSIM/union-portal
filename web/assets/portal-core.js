(function (global) {
  'use strict';

  var popoverPolyfillRequested = false;

  function ensurePopoverPolyfill() {
    if (popoverPolyfillRequested) return;
    if (typeof HTMLElement === 'undefined' || Object.hasOwn(HTMLElement.prototype, 'popover')) {
      return;
    }
    popoverPolyfillRequested = true;
    var s = document.createElement('script');
    s.src = 'https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js';
    s.defer = true;
    document.head.appendChild(s);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function preferredScrollBehavior() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth';
  }

  function fallbackCopy(text) {
    var activeElement = document.activeElement;
    var textarea = document.createElement('textarea');
    var copied = false;
    textarea.value = String(text || '');
    textarea.setAttribute('readonly', '');
    textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      copied = document.execCommand('copy') === true;
    } catch (_err) {
      copied = false;
    } finally {
      textarea.remove();
      if (activeElement && typeof activeElement.focus === 'function') {
        activeElement.focus({ preventScroll: true });
      }
    }
    return copied;
  }

  function copyText(text) {
    var str = String(text || '');
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(str).then(
        function () { return true; },
        function () { return fallbackCopy(str); },
      );
    }
    return Promise.resolve(fallbackCopy(str));
  }

  function initThemeToggle(opts) {
    var button = opts && opts.button;
    var metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (!button || !metaScheme) return;

    var notify = !(opts && opts.notify === false);
    var setAriaPressed = !(opts && opts.setAriaPressed === false);
    var darkMql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    function getSystemScheme() {
      return darkMql && darkMql.matches ? 'dark' : 'light';
    }

    function resolveEffective(contentValue) {
      if (contentValue === 'dark') return 'dark';
      if (contentValue === 'light') return 'light';
      return getSystemScheme();
    }

    function applyScheme(schemeContent, shouldNotify) {
      var normalized =
        schemeContent === 'dark' || schemeContent === 'light' ? schemeContent : 'light dark';
      var effective = resolveEffective(normalized);
      metaScheme.content = normalized;
      document.documentElement.dataset.theme = effective;
      if (setAriaPressed) {
        button.setAttribute('aria-pressed', String(effective === 'dark'));
      }
      button.setAttribute(
        'aria-label',
        effective === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환',
      );
      if (shouldNotify && notify) {
        window.dispatchEvent(
          new CustomEvent('themechange', { detail: { theme: effective, mode: normalized } }),
        );
      }
    }

    applyScheme(metaScheme.content, false);

    button.addEventListener('click', function () {
      var next = resolveEffective(metaScheme.content) === 'dark' ? 'light' : 'dark';
      var systemScheme = getSystemScheme();
      try {
        if (next === systemScheme) {
          localStorage.removeItem('color-scheme');
          applyScheme('light dark', true);
        } else {
          localStorage.setItem('color-scheme', next);
          applyScheme(next, true);
        }
      } catch (_err) {
        applyScheme(next === systemScheme ? 'light dark' : next, true);
      }
    });

    window.addEventListener('storage', function (e) {
      if (e.key === 'color-scheme') {
        var nextMode = e.newValue === 'dark' || e.newValue === 'light' ? e.newValue : 'light dark';
        applyScheme(nextMode, true);
      }
    });

    if (darkMql && typeof darkMql.addEventListener === 'function') {
      darkMql.addEventListener('change', function () {
        if (metaScheme.content === 'light dark') {
          applyScheme('light dark', true);
        }
      });
    }
  }

  function bindImeSafeSearch(opts) {
    var form = opts && opts.form;
    var input = opts && opts.input;
    var clearBtn = opts && opts.clearBtn;
    var onApply = opts && opts.onApply;
    var onEnter = opts && opts.onEnter;
    if (!input) return;

    var debounceTimer = 0;
    function flushApply() {
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = 0;
      }
      if (typeof onApply === 'function') onApply();
    }

    function syncClearBtn() {
      if (clearBtn) clearBtn.hidden = input.value.trim().length === 0;
    }

    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) return;
      if (typeof onEnter === 'function') {
        if (debounceTimer) {
          window.clearTimeout(debounceTimer);
          debounceTimer = 0;
        }
        onEnter();
      } else if (form && typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        flushApply();
      }
    });

    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        syncClearBtn();
        flushApply();
      });
    }

    input.addEventListener('input', function () {
      syncClearBtn();
      if (typeof onApply !== 'function') return;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(function () {
        debounceTimer = 0;
        onApply();
      }, 120);
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        input.value = '';
        syncClearBtn();
        flushApply();
        input.focus();
      });
    }

    syncClearBtn();
  }

  global.UnionPortalCore = {
    ensurePopoverPolyfill: ensurePopoverPolyfill,
    escapeHtml: escapeHtml,
    normalizeText: normalizeText,
    preferredScrollBehavior: preferredScrollBehavior,
    copyText: copyText,
    initThemeToggle: initThemeToggle,
    bindImeSafeSearch: bindImeSafeSearch,
  };
})(window);
