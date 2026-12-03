/* Switchyard motion layer: scroll reveal, tilt, scroll effects
   (progress bar, header shrink, hero parallax), counters.
   Progressive enhancement only - nothing here changes data or calls the
   backend. All effects are disabled under prefers-reduced-motion. */
(function () {
  "use strict";
  var reduced = false;
  try {
    reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (error) { reduced = false; }
  var finePointer = false;
  try {
    finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  } catch (error) { finePointer = false; }

  var observer = null;
  function armReveal(root) {
    if (reduced || !("IntersectionObserver" in window)) return;
    if (!observer) {
      observer = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i += 1) {
          if (entries[i].isIntersecting) {
            entries[i].target.classList.add("is-visible");
            observer.unobserve(entries[i].target);
          }
        }
      }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    }
    var scope = root || document;
    var nodes = scope.querySelectorAll
      ? scope.querySelectorAll(".card, .feature, .steps li, .faq-item, .dash-card, .sy-stat, .privacy-columns > div, .compare-column, .image-tile, .chat-row, .doc-page h2, [data-reveal]")
      : [];
    /* Stagger within each parent group (a grid row, a list) so cards rise
       one after another instead of all sharing one global delay. */
    var counts = new Map();
    for (var j = 0; j < nodes.length; j += 1) {
      var node = nodes[j];
      if (node.classList.contains("sy-reveal")) continue;
      var parent = node.parentElement;
      var seen = counts.get(parent) || 0;
      counts.set(parent, seen + 1);
      node.classList.add("sy-reveal", "sy-reveal-armed");
      node.style.transitionDelay = (Math.min(seen, 5) * 70) + "ms";
      observer.observe(node);
    }
  }

  /* Landing stat counters: 9+, 100%, 6 - count up once when visible. */
  function countStats(root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll ? scope.querySelectorAll(".sy-stat b") : [];
    if (reduced || !("IntersectionObserver" in window)) return;
    for (var i = 0; i < nodes.length; i += 1) {
      (function (el) {
        if (el.dataset.counted) return;
        var match = /^(-?\D*?)(\d+(?:\.\d+)?)(\D*)$/.exec(el.textContent.trim());
        if (!match || Number(match[2]) === 0) return;
        el.dataset.counted = "true";
        var target = Number(match[2]);
        var counter = new IntersectionObserver(function (entries) {
          if (!entries[0].isIntersecting) return;
          counter.disconnect();
          var start = null;
          var duration = 900;
          (function tick(now) {
            if (start === null) start = now;
            var p = Math.min((now - start) / duration, 1);
            var eased = 1 - Math.pow(1 - p, 3);
            el.textContent = match[1] + Math.round(target * eased) + match[3];
            if (p < 1) window.requestAnimationFrame(tick);
          })(performance.now());
        }, { threshold: 0.4 });
        counter.observe(el);
      })(nodes[i]);
    }
  }

  function addTilt(root) {
    if (reduced || !finePointer) return;
    var scope = root || document;
    var nodes = scope.querySelectorAll ? scope.querySelectorAll(".mock, .sy-tilt") : [];
    for (var i = 0; i < nodes.length; i += 1) {
      (function (node) {
        if (node.dataset.tiltReady) return;
        node.dataset.tiltReady = "true";
        node.classList.add("sy-tilt");
        node.addEventListener("mousemove", function (event) {
          var rect = node.getBoundingClientRect();
          var x = (event.clientX - rect.left) / rect.width - 0.5;
          var y = (event.clientY - rect.top) / rect.height - 0.5;
          node.style.setProperty("--ry", (x * 5).toFixed(2) + "deg");
          node.style.setProperty("--rx", (-y * 5).toFixed(2) + "deg");
        });
        node.addEventListener("mouseleave", function () {
          node.style.setProperty("--rx", "0deg");
          node.style.setProperty("--ry", "0deg");
        });
      })(nodes[i]);
    }
  }

  function watchDynamic() {
    if (!("MutationObserver" in window)) return;
    var pending = false;
    var mo = new MutationObserver(function () {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(function () {
        pending = false;
        armReveal(document);
        addTilt(document);
        countStats(document);
      });
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
  }

  /* One rAF-throttled scroll handler for header depth + shrink, the
     scroll progress bar, and the hero parallax. Transform/opacity only;
     everything is skipped under prefers-reduced-motion and on the chat
     page, whose log scrolls internally instead of the window. */
  function scrollEffects() {
    var header = document.querySelector(".site-header, .pub-header");
    var isChat = document.body.classList.contains("chat-app");
    var heroFigure = document.querySelector(".hero-grid");
    var bar = null;
    if (!reduced && !isChat && (document.body.classList.contains("sy-public") || document.querySelector(".doc-page, .page"))) {
      bar = document.createElement("div");
      bar.className = "sy-progress";
      bar.setAttribute("aria-hidden", "true");
      document.body.appendChild(bar);
    }
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function () {
        ticking = false;
        var y = window.scrollY || 0;
        if (header) {
          header.style.boxShadow = y > 8
            ? "0 10px 30px -14px rgba(32,29,23,.25), 0 1px 0 rgba(0,0,0,.04)"
            : "";
          if (!reduced) header.classList.toggle("is-scrolled", y > 8);
        }
        if (bar) {
          var max = document.documentElement.scrollHeight - window.innerHeight;
          bar.style.transform = "scaleX(" + (max > 0 ? Math.min(y / max, 1) : 0) + ")";
        }
        if (heroFigure && !reduced) {
          var rect = heroFigure.getBoundingClientRect();
          if (rect.bottom > 0 && rect.top < window.innerHeight) {
            heroFigure.style.transform = "translateY(" + Math.min(y * 0.08, 36).toFixed(1) + "px)";
          }
        }
      });
    }, { passive: true });
  }

  function start() {
    armReveal(document);
    countStats(document);
    addTilt(document);
    watchDynamic();
    scrollEffects();
    document.documentElement.classList.add("sy-motion-ready");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
