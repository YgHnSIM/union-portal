(function () {
  "use strict";

  // Conditional Popover polyfill only when native support is missing (modern-web-guidance)
  if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
    const poly = document.createElement("script");
    poly.src = "https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js";
    poly.defer = true;
    document.head.appendChild(poly);
  }

  const configEl = document.getElementById("study-guide-config");
  let config = {
    slug: "",
    preset: "guide",
    modes: ["summary", "basic", "standard", "deep"],
    modeDescriptions: {},
    glossaryCategories: [],
    glossary: {},
  };
  if (configEl && configEl.textContent) {
    try {
      config = JSON.parse(configEl.textContent);
    } catch (_) {}
  }

  const GLOSSARY = config.glossary || {};
  const CATEGORY_ORDER = Array.isArray(config.glossaryCategories)
    ? config.glossaryCategories
    : [];
  const VALID_MODES = Array.isArray(config.modes) && config.modes.length > 0
    ? config.modes
    : ["summary", "basic", "standard", "deep"];
  const MODE_STORAGE_KEY = "study-view-mode:" + (config.preset || "guide");

  // =========================================================
  // 1. Searchable & Category-Filterable Glossary Directory
  // =========================================================
  const glossaryDir = document.getElementById("glossary-directory");
  const searchInput = document.getElementById("glossary-search-input");
  const filterChips = document.querySelectorAll(".filter-chip");
  let activeGlossaryFilter = "all";

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderGlossaryDirectory() {
    if (!glossaryDir) return;
    const query = (searchInput ? searchInput.value : "").trim().toLowerCase();
    const htmlParts = [];

    for (const cat of CATEGORY_ORDER) {
      if (activeGlossaryFilter !== "all" && activeGlossaryFilter !== cat) continue;
      const items = Object.entries(GLOSSARY).filter(function (pair) {
        const entry = pair[1];
        if (!entry || entry.category !== cat) return false;
        if (!query) return true;
        const hay = [entry.term, entry.hanja || "", entry.short, entry.detail || ""]
          .join(" ")
          .toLowerCase();
        return hay.includes(query);
      });
      if (items.length === 0) continue;

      const cards = items
        .map(function (pair) {
          const key = pair[0];
          const entry = pair[1];
          const hanjaHtml = entry.hanja ? "<span>" + escapeHtml(entry.hanja) + "</span>" : "";
          const noteHtml = entry.detail
            ? '<div class="glossary-item__note">' + escapeHtml(entry.detail) + "</div>"
            : "";
          return (
            '<div class="glossary-item" id="term-' +
            escapeHtml(key) +
            '">' +
            "<dt>" +
            escapeHtml(entry.term) +
            hanjaHtml +
            "</dt>" +
            "<dd>" +
            escapeHtml(entry.short) +
            noteHtml +
            "</dd>" +
            "</div>"
          );
        })
        .join("");

      htmlParts.push(
        '<div class="glossary-group">' +
          '<h3 class="glossary-group__title">' +
          escapeHtml(cat) +
          "</h3>" +
          '<dl class="glossary-list">' +
          cards +
          "</dl>" +
          "</div>",
      );
    }

    if (htmlParts.length === 0) {
      glossaryDir.innerHTML =
        '<p class="glossary-empty">검색 조건에 일치하는 용어가 없습니다. 검색어나 분야 필터를 초기화해 보세요.</p>';
    } else {
      glossaryDir.innerHTML = htmlParts.join("");
    }
  }

  if (searchInput) {
    searchInput.addEventListener("input", renderGlossaryDirectory);
  }
  filterChips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      activeGlossaryFilter = chip.dataset.filter || "all";
      filterChips.forEach(function (c) {
        c.setAttribute("aria-pressed", String(c === chip));
      });
      renderGlossaryDirectory();
    });
  });

  // =========================================================
  // 2. 4-Mode View Switcher
  // =========================================================
  const modeButtons = document.querySelectorAll("[data-mode-btn]");
  const modeBanner = document.getElementById("mode-banner");

  function applyViewMode(mode, persist) {
    const nextMode = VALID_MODES.includes(mode) ? mode : "standard";
    document.documentElement.dataset.mode = nextMode;

    modeButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(btn.dataset.modeBtn === nextMode));
    });

    if (modeBanner && config.modeDescriptions && config.modeDescriptions[nextMode]) {
      modeBanner.innerHTML = config.modeDescriptions[nextMode];
    }

    // Sync default open/closed states of <details.study-card>
    document.querySelectorAll("details.study-card").forEach(function (details) {
      const layer = details.dataset.layer;
      if (nextMode === "deep") {
        details.open = true;
      } else if (nextMode === "standard" || nextMode === "basic") {
        details.open = layer === "basic";
      } else {
        details.open = false;
      }
    });

    if (nextMode === "original" || nextMode === "summary") {
      closePopoverSafe();
    }

    if (persist !== false) {
      try {
        localStorage.setItem(MODE_STORAGE_KEY, nextMode);
      } catch (_) {}
    }

    updateProgressAndSpy();
  }

  modeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      applyViewMode(btn.dataset.modeBtn || "standard", true);
    });
  });

  // =========================================================
  // 3. Font Size Controls (md | lg | xl)
  // =========================================================
  const fontButtons = document.querySelectorAll("[data-font-btn]");

  function applyFontSize(size, persist) {
    const next = ["md", "lg", "xl"].includes(size) ? size : "md";
    document.documentElement.dataset.fontSize = next;
    fontButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(btn.dataset.fontBtn === next));
    });
    if (persist !== false) {
      try {
        localStorage.setItem("study-font-size", next);
      } catch (_) {}
    }
  }

  fontButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      applyFontSize(btn.dataset.fontBtn || "md", true);
    });
  });

  // =========================================================
  // 4. Two-State Dark Mode Toggle synced with Portal ("color-scheme")
  //    (modern-web-guidance: dark-mode-toggle)
  // =========================================================
  const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
  const themeToggleBtn = document.getElementById("theme-toggle-btn");
  const darkMql = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function getSystemScheme() {
    return darkMql && darkMql.matches ? "dark" : "light";
  }

  function getRenderedScheme() {
    const val = metaColorScheme ? metaColorScheme.content : "light dark";
    if (val === "dark" || val === "light") return val;
    return getSystemScheme();
  }

  function applySchemeMeta(contentValue) {
    const normalized =
      contentValue === "dark" || contentValue === "light" ? contentValue : "light dark";
    if (metaColorScheme) metaColorScheme.content = normalized;
    const effective = normalized === "light dark" ? getSystemScheme() : normalized;
    document.documentElement.dataset.theme = effective;
    if (themeToggleBtn) {
      themeToggleBtn.setAttribute(
        "aria-label",
        effective === "dark" ? "라이트 모드로 전환" : "다크 모드로 전환",
      );
    }
  }

  if (themeToggleBtn && metaColorScheme) {
    applySchemeMeta(metaColorScheme.content);

    themeToggleBtn.addEventListener("click", function () {
      const target = getRenderedScheme() === "dark" ? "light" : "dark";
      const system = getSystemScheme();
      try {
        if (target === system) {
          localStorage.removeItem("color-scheme");
          applySchemeMeta("light dark");
        } else {
          localStorage.setItem("color-scheme", target);
          applySchemeMeta(target);
        }
      } catch (_) {
        applySchemeMeta(target === system ? "light dark" : target);
      }
    });

    window.addEventListener("storage", function (e) {
      if (e.key === "color-scheme") {
        const nextMode =
          e.newValue === "dark" || e.newValue === "light" ? e.newValue : "light dark";
        applySchemeMeta(nextMode);
      }
    });

    if (darkMql && typeof darkMql.addEventListener === "function") {
      darkMql.addEventListener("change", function () {
        // Never clear a stored override retroactively when OS matches it
        if (metaColorScheme.content === "light dark") {
          applySchemeMeta("light dark");
        }
      });
    }
  }

  // =========================================================
  // 5. Print Button
  // =========================================================
  const printBtn = document.getElementById("print-btn");
  if (printBtn) {
    printBtn.addEventListener("click", function () {
      window.print();
    });
  }

  // =========================================================
  // 6. Accessible Tabs (.study-tabs + hidden="until-found" + beforematch)
  //    (modern-web-guidance: tabs, search-hidden-content)
  // =========================================================
  document.querySelectorAll(".study-tabs").forEach(function (tabsContainer) {
    const tabs = Array.from(tabsContainer.querySelectorAll(".study-tab"));
    const panels = Array.from(tabsContainer.querySelectorAll(".study-panel"));
    if (tabs.length === 0 || tabs.length !== panels.length) return;

    function selectTab(selectedTab, moveFocus) {
      const idx = tabs.indexOf(selectedTab);
      if (idx === -1) return;

      tabs.forEach(function (tab, i) {
        const active = i === idx;
        tab.setAttribute("aria-selected", String(active));
        tab.setAttribute("tabindex", active ? "0" : "-1");
      });

      panels.forEach(function (panel, i) {
        const active = i === idx;
        if (active) {
          panel.removeAttribute("hidden");
          panel.setAttribute("tabindex", "0");
        } else {
          panel.setAttribute("hidden", "until-found");
          panel.removeAttribute("tabindex");
        }
      });

      try {
        selectedTab.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          container: "nearest",
        });
      } catch (_) {
        try {
          selectedTab.scrollIntoView({ block: "nearest", inline: "nearest" });
        } catch (_) {}
      }

      if (moveFocus) selectedTab.focus();
    }

    tabs.forEach(function (tab, idx) {
      tab.addEventListener("click", function () {
        selectTab(tab, false);
      });
      tab.addEventListener("keydown", function (event) {
        let nextIdx = -1;
        if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
        else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") nextIdx = 0;
        else if (event.key === "End") nextIdx = tabs.length - 1;
        if (nextIdx !== -1) {
          event.preventDefault();
          selectTab(tabs[nextIdx], true);
        }
      });
    });

    // Synchronize tab state when Find-in-Page reveals a hidden="until-found" panel
    tabsContainer.addEventListener("beforematch", function (event) {
      const matchedPanel =
        event.target && event.target.closest ? event.target.closest(".study-panel") : null;
      if (!matchedPanel) return;
      const idx = panels.indexOf(matchedPanel);
      if (idx !== -1) selectTab(tabs[idx], false);
    });
  });

  // =========================================================
  // 7. Copy Buttons (modern-web-guidance: copy-button)
  // =========================================================
  const copyTimers = new WeakMap();
  let lastCopyAnnouncement = "";

  function legacyCopy(text) {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try {
      return document.execCommand("copy");
    } finally {
      field.remove();
      if (previousFocus && typeof previousFocus.focus === "function") {
        previousFocus.focus({ preventScroll: true });
      }
    }
  }

  function reportCopy(button, ok) {
    const tip = button.nextElementSibling;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");

    let message = ok ? "복사 완료" : "복사 실패";
    if (message === lastCopyAnnouncement) message += "\u00A0";
    lastCopyAnnouncement = message;

    if (tip) tip.textContent = "";
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    requestAnimationFrame(function () {
      if (tip) tip.textContent = message;
    });

    copyTimers.set(
      button,
      setTimeout(function () {
        button.removeAttribute("data-copied");
        button.removeAttribute("data-failed");
        if (tip) tip.textContent = "";
      }, 2200),
    );
  }

  async function handleCopy(button, target) {
    if (!target) return;
    const text = target.matches("input, textarea")
      ? target.value
      : (target.innerText || target.textContent || "").trim();
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (!legacyCopy(text)) {
        throw new Error("Copy failed");
      }
      reportCopy(button, true);
    } catch (_) {
      const ok = legacyCopy(text);
      reportCopy(button, ok);
    }
  }

  // Register ONLY ONE path so clicks never copy twice
  if ("CommandEvent" in window) {
    document.addEventListener(
      "command",
      function (event) {
        if (event.command === "--copy" && event.source && event.target) {
          handleCopy(event.source, event.target);
        }
      },
      true,
    );
  } else {
    document.addEventListener("click", function (event) {
      if (event.defaultPrevented) return;
      const button =
        event.target && event.target.closest
          ? event.target.closest('button[command="--copy"]')
          : null;
      if (!button) return;
      const targetId = button.getAttribute("commandfor");
      const target = targetId ? document.getElementById(targetId) : null;
      if (target) handleCopy(button, target);
    });
  }

  // Support data-copy-target convenience attribute too
  document.addEventListener("click", function (event) {
    if (event.defaultPrevented) return;
    const button =
      event.target && event.target.closest
        ? event.target.closest("button[data-copy-target]")
        : null;
    if (!button || button.hasAttribute("command")) return;
    const targetId = button.getAttribute("data-copy-target");
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) handleCopy(button, target);
  });

  // =========================================================
  // 8. Inline Glossary Popover (Native Popover + Progressive Anchor)
  // =========================================================
  const popover = document.getElementById("term-popover");
  const popCategory = document.getElementById("popover-category");
  const popTitle = document.getElementById("popover-term-title");
  const popShort = document.getElementById("popover-short");
  const popDetail = document.getElementById("popover-detail");
  const popJump = document.getElementById("popover-jump-link");
  const popClose = document.getElementById("popover-close-btn");
  let activeTermBtn = null;

  function clearActiveAnchor() {
    if (activeTermBtn) {
      activeTermBtn.style.removeProperty("anchor-name");
      activeTermBtn.setAttribute("aria-expanded", "false");
      activeTermBtn = null;
    }
  }

  function closePopoverSafe() {
    if (!popover) return;
    try {
      if (typeof popover.hidePopover === "function") {
        if (popover.matches(":popover-open")) {
          popover.hidePopover();
        }
      } else {
        popover.classList.remove(":popover-open");
        popover.style.display = "none";
      }
    } catch (_) {
      popover.style.display = "none";
    }
    clearActiveAnchor();
  }

  function openTermPopover(btn) {
    if (!popover) return;
    const key = btn.dataset.term;
    const entry = key ? GLOSSARY[key] : null;
    if (!entry) return;

    const hasNativePopover = typeof popover.showPopover === "function";
    const isOpen = hasNativePopover
      ? popover.matches(":popover-open")
      : popover.style.display === "block";

    if (activeTermBtn === btn && isOpen) {
      closePopoverSafe();
      return;
    }

    clearActiveAnchor();
    activeTermBtn = btn;
    btn.style.setProperty("anchor-name", "--active-term");
    btn.setAttribute("aria-expanded", "true");

    if (popCategory) popCategory.textContent = entry.category || "";
    if (popTitle) {
      popTitle.innerHTML =
        escapeHtml(entry.term) +
        (entry.hanja
          ? '<span class="popover-hanja">' + escapeHtml(entry.hanja) + "</span>"
          : "");
    }
    if (popShort) popShort.textContent = entry.short || "";
    if (popDetail) {
      popDetail.textContent = entry.detail || "";
      popDetail.style.display = entry.detail ? "block" : "none";
    }
    if (popJump) {
      popJump.setAttribute("href", "#term-" + key);
      popJump.dataset.termKey = key;
    }

    try {
      if (hasNativePopover) {
        popover.style.removeProperty("display");
        popover.showPopover();
      } else {
        popover.classList.add(":popover-open");
        popover.style.display = "block";
      }
    } catch (_) {
      popover.style.display = "block";
    }
  }

  document.querySelectorAll(".term-btn").forEach(function (btn) {
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", function () {
      openTermPopover(btn);
    });
  });

  if (popClose) {
    popClose.addEventListener("click", closePopoverSafe);
  }

  if (popJump) {
    popJump.addEventListener("click", function (event) {
      const targetKey = popJump.dataset.termKey;
      const curMode = document.documentElement.dataset.mode;
      // Ensure glossary is visible and unfiltered before jumping
      if (curMode === "original" || curMode === "summary") {
        applyViewMode("standard", true);
      }
      if (searchInput && searchInput.value) {
        searchInput.value = "";
      }
      if (activeGlossaryFilter !== "all") {
        activeGlossaryFilter = "all";
        filterChips.forEach(function (c) {
          c.setAttribute("aria-pressed", String(c.dataset.filter === "all"));
        });
      }
      renderGlossaryDirectory();
      closePopoverSafe();

      if (targetKey) {
        const dest = document.getElementById("term-" + targetKey);
        if (dest) {
          event.preventDefault();
          dest.scrollIntoView({ behavior: "smooth", block: "center" });
          try {
            history.replaceState(null, "", "#term-" + targetKey);
          } catch (_) {}
        }
      }
    });
  }

  if (popover) {
    popover.addEventListener(
      "toggle",
      function (event) {
        if (event.newState === "closed") {
          clearActiveAnchor();
        }
      },
      true,
    );

    if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
      document.addEventListener("click", function (event) {
        if (
          popover.style.display === "block" &&
          !popover.contains(event.target) &&
          !(event.target.closest && event.target.closest(".term-btn"))
        ) {
          closePopoverSafe();
        }
      });
    }
  }

  // =========================================================
  // 9. Mobile TOC Drawer + Desktop ScrollSpy + Progress Bar
  // =========================================================
  const tocDesktopNav = document.getElementById("toc-desktop-nav");
  const tocMobileNav = document.getElementById("toc-mobile-nav");
  const tocDrawer = document.getElementById("toc-drawer");
  const tocBackdrop = document.getElementById("toc-backdrop");
  const tocOpenBtn = document.getElementById("toc-open-btn");
  const tocCloseBtn = document.getElementById("toc-close-btn");

  if (tocDesktopNav && tocMobileNav) {
    tocMobileNav.innerHTML = tocDesktopNav.innerHTML;
  }

  function setDrawerOpen(open) {
    if (!tocDrawer || !tocBackdrop || !tocOpenBtn) return;
    tocDrawer.classList.toggle("is-open", open);
    tocBackdrop.classList.toggle("is-open", open);
    tocDrawer.setAttribute("aria-hidden", String(!open));
    tocOpenBtn.setAttribute("aria-expanded", String(open));
    if (open && tocCloseBtn) {
      tocCloseBtn.focus();
    } else if (!open) {
      tocOpenBtn.focus();
    }
  }

  if (tocOpenBtn) tocOpenBtn.addEventListener("click", function () { setDrawerOpen(true); });
  if (tocCloseBtn) tocCloseBtn.addEventListener("click", function () { setDrawerOpen(false); });
  if (tocBackdrop) tocBackdrop.addEventListener("click", function () { setDrawerOpen(false); });
  if (tocMobileNav) {
    tocMobileNav.addEventListener("click", function (event) {
      if (event.target && event.target.closest && event.target.closest("a.toc-link")) {
        setDrawerOpen(false);
      }
    });
  }

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      if (tocDrawer && tocDrawer.classList.contains("is-open")) {
        setDrawerOpen(false);
      }
      closePopoverSafe();
    }
  });

  const progressBar = document.getElementById("progress-bar");
  const allTocLinks = Array.from(document.querySelectorAll(".toc-link"));

  function updateProgressAndSpy() {
    const scrollTop = window.scrollY;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
    if (progressBar) progressBar.style.width = pct.toFixed(1) + "%";

    const anchors = Array.from(
      document.querySelectorAll("main section.chapter[id], main h3[id]"),
    ).filter(function (el) {
      return el.offsetParent !== null;
    });

    const threshold = window.scrollY + 125;
    let currentId = anchors.length > 0 ? anchors[0].id : "";
    for (const el of anchors) {
      const top = el.getBoundingClientRect().top + window.scrollY;
      if (top <= threshold) {
        currentId = el.id;
      }
    }

    allTocLinks.forEach(function (link) {
      const isMatch = link.getAttribute("href") === "#" + currentId;
      link.classList.toggle("is-active", isMatch);
    });
  }

  window.addEventListener("scroll", updateProgressAndSpy, { passive: true });
  window.addEventListener("resize", updateProgressAndSpy, { passive: true });

  // =========================================================
  // 10. Initialize State
  // =========================================================
  const initialMode = document.documentElement.dataset.mode || "standard";
  const initialFont = document.documentElement.dataset.fontSize || "md";
  applyFontSize(initialFont, false);
  applyViewMode(initialMode, false);
  renderGlossaryDirectory();
  updateProgressAndSpy();
})();
