(function () {
  const core = window.UnionPortalCore;
  if (core) {
    core.ensurePopoverPolyfill();
    core.initThemeToggle({
      button: document.getElementById("theme-toggle"),
      notify: true,
      setAriaPressed: true,
    });
  }

  // Responsive Navigation Bar
  const header = document.querySelector(".site-header");
  const inner = header ? header.querySelector(".header-inner") : null;
  const menu = document.getElementById("site-menu");
  if (!header || !inner || !menu) return;

  let lastWidth = inner.clientWidth;

  function updateLayout(forceCheck) {
    const isCurrentlyWide = header.classList.contains("is-wide");
    const curW = inner.clientWidth;
    if (!forceCheck && !isCurrentlyWide && curW <= lastWidth) {
      lastWidth = curW;
      return;
    }
    lastWidth = curW;

    const wasOpen = !isCurrentlyWide && menu.matches(":popover-open");
    header.classList.add("is-measuring", "is-wide");
    menu.removeAttribute("popover");

    const fits = inner.scrollWidth <= inner.clientWidth + 1;
    if (!fits) {
      header.classList.remove("is-wide");
      menu.setAttribute("popover", "auto");
      if (wasOpen && typeof menu.showPopover === "function") {
        try { menu.showPopover(); } catch (_) {}
      }
    }

    requestAnimationFrame(() => {
      header.classList.remove("is-measuring");
    });
  }

  const ro = new ResizeObserver(() => updateLayout(false));
  ro.observe(inner);
  ro.observe(menu);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => updateLayout(true));
  }
  updateLayout(true);
})();
