(function () {
  function initChartDeck(opts) {
    const track = opts && opts.track;
    const tabsWrap = opts && opts.tabsWrap;
    const statusEl = (opts && opts.statusEl) || null;
    if (!track || !tabsWrap || track.dataset.deckBound === "1") return;
    track.dataset.deckBound = "1";

    const slides = [...track.querySelectorAll(".chart-card")];
    const tabs = [...tabsWrap.querySelectorAll(".chart-deck-tab")];
    if (!slides.length || !tabs.length) return;

    let pendingIndex = null;
    let settledIndex = 0;
    let rafId = 0;

    function setActiveTab(idx) {
      tabs.forEach((btn, i) => {
        if (i === idx) btn.setAttribute("aria-current", "true");
        else btn.removeAttribute("aria-current");
      });
    }

    function nearestIndex() {
      const center = track.scrollLeft + track.clientWidth / 2;
      let best = 0;
      let bestDist = Infinity;
      slides.forEach((sl, i) => {
        const slCenter = sl.offsetLeft - track.offsetLeft + sl.offsetWidth / 2;
        const d = Math.abs(slCenter - center);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      });
      return best;
    }

    function onSettle() {
      pendingIndex = null;
      const idx = nearestIndex();
      setActiveTab(idx);
      if (idx !== settledIndex) {
        settledIndex = idx;
        if (statusEl && tabs[idx]) {
          statusEl.textContent = `${slides.length}개 차트 중 ${idx + 1}번째: ${tabs[idx].textContent}`;
        }
      }
    }

    tabs.forEach((btn, i) => {
      btn.addEventListener("click", () => {
        const slide = slides[i];
        if (!slide) return;
        pendingIndex = i;
        setActiveTab(i);
        const reduce =
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        track.scrollTo({
          left: slide.offsetLeft - track.offsetLeft,
          behavior: reduce ? "auto" : "smooth",
        });
        if (typeof btn.scrollIntoView === "function") {
          btn.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
    });

    track.addEventListener(
      "scroll",
      () => {
        if (pendingIndex !== null || rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          setActiveTab(nearestIndex());
        });
      },
      { passive: true },
    );

    if ("onscrollend" in window) {
      track.addEventListener("scrollend", onSettle);
    } else {
      let timer = 0;
      track.addEventListener(
        "scroll",
        () => {
          clearTimeout(timer);
          timer = setTimeout(onSettle, 140);
        },
        { passive: true },
      );
    }
  }

  function bindSyncedHighlight(container, selector, onFocusTarget, onReset) {
    if (!container) return;
    container.classList.remove("has-hover");
    const clear = () => {
      container.classList.remove("has-hover");
      container
        .querySelectorAll(".is-active")
        .forEach((el) => el.classList.remove("is-active"));
      if (onReset) onReset();
    };
    const activate = (target) => {
      const idxStr = target.getAttribute("data-idx");
      container.classList.add("has-hover");
      container.querySelectorAll(selector).forEach((el) => {
        el.classList.toggle("is-active", el.getAttribute("data-idx") === idxStr);
      });
      if (onFocusTarget) onFocusTarget(Number(idxStr), target);
    };

    container.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      const target = e.target.closest(selector);
      if (target) activate(target);
      else clear();
    });
    container.addEventListener("focusin", (e) => {
      const target = e.target.closest(selector);
      if (target && target.matches(":focus-visible")) activate(target);
    });
    container.addEventListener("pointerleave", clear);
    container.addEventListener("mouseleave", clear);
    container.addEventListener("pointercancel", clear);
    container.addEventListener("focusout", (e) => {
      if (!e.relatedTarget || !container.contains(e.relatedTarget)) clear();
    });
  }

  function initDeclarativeReadoutSyncs() {
    document.querySelectorAll("[data-sync-readout]").forEach((wrap) => {
      if (wrap.dataset.syncBound === "1") return;
      const readoutId = wrap.getAttribute("data-sync-readout");
      const readout = readoutId ? document.getElementById(readoutId) : null;
      if (!readout) return;
      wrap.dataset.syncBound = "1";

      const defaultHtml = readout.innerHTML;
      const metaByIdx = new Map();
      wrap.querySelectorAll(".waffle-legend-btn[data-idx], [data-idx][data-label]").forEach((node) => {
        const idx = node.getAttribute("data-idx");
        if (idx === null || metaByIdx.has(idx)) return;
        metaByIdx.set(idx, {
          label: node.getAttribute("data-label") || "",
          val: node.getAttribute("data-val") || "",
          color: node.getAttribute("data-color") || "",
        });
      });
      bindSyncedHighlight(
        wrap,
        "[data-idx]",
        (idx, el) => {
          const fallback = metaByIdx.get(String(idx));
          const keyEl = readout.querySelector(".readout-key");
          const valEl = readout.querySelector(".readout-val");
          const itemEl = readout.querySelector(".readout-item");
          if (keyEl) keyEl.textContent = el.getAttribute("data-label") || (fallback ? fallback.label : "");
          if (valEl) valEl.textContent = el.getAttribute("data-val") || (fallback ? fallback.val : "");
          if (itemEl) {
            itemEl.style.setProperty(
              "--swatch-color",
              el.getAttribute("data-color") || (fallback ? fallback.color : ""),
            );
          }
        },
        () => {
          readout.innerHTML = defaultHtml;
        },
      );
    });
  }

  function initDeclarativeChartDecks() {
    document.querySelectorAll(".chart-deck").forEach((deck) => {
      const track = deck.querySelector(".chart-deck-track");
      const tabsWrap = deck.querySelector(".chart-deck-tabs");
      const statusEl = deck.querySelector('[role="status"]');
      if (track && tabsWrap) {
        initChartDeck({ track, tabsWrap, statusEl });
      }
    });
  }

  function initYearFilterChips() {
    const reportChips = document.querySelectorAll(".year-chip[data-filter-year]");
    if (reportChips.length) {
      const groups = document.querySelectorAll(".year-group");
      const moreBtn = document.querySelector(".year-chip--more");
      const morePanel = document.getElementById("older-years-panel");
      reportChips.forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = btn.getAttribute("data-filter-year");
          reportChips.forEach((c) => c.setAttribute("aria-pressed", String(c === btn)));
          groups.forEach((g) => {
            g.hidden = target !== "all" && g.getAttribute("data-year") !== target;
          });
          if (moreBtn && morePanel) {
            const inMore = morePanel.contains(btn);
            moreBtn.setAttribute("aria-pressed", String(inMore));
            const mainEl = moreBtn.querySelector(".year-chip-main");
            const metaEl = moreBtn.querySelector(".year-chip-meta");
            if (inMore) {
              const yTone = btn.getAttribute("data-year-tone");
              if (yTone) moreBtn.setAttribute("data-year-tone", yTone);
              if (mainEl) mainEl.textContent = `${target}년`;
              const mTxt = btn.querySelector(".year-chip-meta");
              if (metaEl) metaEl.textContent = `${mTxt ? `${mTxt.textContent} ` : ""}▾`;
              if (typeof morePanel.hidePopover === "function") {
                try {
                  morePanel.hidePopover();
                } catch (_) {}
              }
            } else {
              moreBtn.removeAttribute("data-year-tone");
              if (mainEl) {
                mainEl.textContent =
                  moreBtn.getAttribute("data-default-label") || "이전 연도";
              }
              if (metaEl) {
                metaEl.textContent = moreBtn.getAttribute("data-default-meta") || "";
              }
            }
          }
        });
      });
    }

    const branchChips = document.querySelectorAll(".year-chip[data-branch-year]");
    if (branchChips.length) {
      const secs = document.querySelectorAll(".branch-year-section[data-branch-section]");
      branchChips.forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = btn.getAttribute("data-branch-year");
          branchChips.forEach((c) => c.setAttribute("aria-pressed", String(c === btn)));
          secs.forEach((s) => {
            s.hidden =
              target !== "all" && s.getAttribute("data-branch-section") !== target;
          });
        });
      });
    }
  }

  window.addEventListener("pageshow", () => {
    document
      .querySelectorAll(".has-hover")
      .forEach((el) => el.classList.remove("has-hover"));
    document
      .querySelectorAll(".is-active[data-idx]")
      .forEach((el) => el.classList.remove("is-active"));
  });

  window.UnionAccountingWidgets = {
    initChartDeck,
    bindSyncedHighlight,
  };

  function boot() {
    initDeclarativeChartDecks();
    initDeclarativeReadoutSyncs();
    initYearFilterChips();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
