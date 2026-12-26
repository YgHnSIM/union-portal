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

  // Close mobile popover menu if viewport widens to desktop CSS layout
  const menu = document.getElementById("site-menu");
  if (!menu || !window.matchMedia) return;

  const wideMql = window.matchMedia("(min-width: 44rem)");
  const closeIfWide = (e) => {
    if (!e.matches) return;
    if (typeof menu.hidePopover === "function" && menu.matches(":popover-open")) {
      try { menu.hidePopover(); } catch (_) {}
    }
  };
  if (typeof wideMql.addEventListener === "function") {
    wideMql.addEventListener("change", closeIfWide);
  }
})();
