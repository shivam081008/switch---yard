/* Switchyard motion layer: aurora, scroll reveal, tilt, header depth.
   Progressive enhancement only — nothing here changes data or calls the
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

  function addAurora() {
    if (document.querySelector(".sy-aurora")) return;
    var field = document.createElement("div");
    field.className = "sy-aurora";
    field.setAttribute("aria-hidden", "true");
    field.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
    document.body.prepend(field);
  }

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
      ? scope.querySelectorAll(".card, .feature, .steps li, .faq-item, .dash-card, [data-reveal]")
      : [];
    for (var j = 0; j < nodes.length; j += 1) {
      var node = nodes[j];
      if (node.classList.contains("sy-reveal")) continue;
      node.classList.add("sy-reveal", "sy-reveal-armed");
      node.style.transitionDelay = (Math.min(j % 4, 3) * 60) + "ms";
      observer.observe(node);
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
      });
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
  }

  function headerDepth() {
    var header = document.querySelector(".site-header, .pub-header");
    if (!header) return;
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function () {
        ticking = false;
        header.style.boxShadow = window.scrollY > 8
          ? "0 10px 30px -14px rgba(76,29,149,.30), 0 1px 0 rgba(255,255,255,.35)"
          : "";
      });
    }, { passive: true });
  }

  function start() {
    addAurora();
    armReveal(document);
    addTilt(document);
    watchDynamic();
    headerDepth();
    document.documentElement.classList.add("sy-motion-ready");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
