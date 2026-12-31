// All movement of the site, with GSAP. Nothing here may stop the work: without GSAP, with "less motion" switched on or in a
// hidden tab, everything happens at once.
const gsap = window.gsap;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const still = () => !gsap || calm.matches || document.hidden;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Ends with the animation, or a little later when the browser has stopped it. */
const end = (move) => Promise.race([move.then(), wait(move.totalDuration() * 1000 + 400)]);

const checkMark = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "tick-mark");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", "M5 12.5l4.6 4.6L19 7.5");
  path.setAttribute("pathLength", "1");
  svg.append(path);
  return [svg, path];
};
/** A slow or hidden browser must never leave a page half visible: after its time the animation is put at its end. */
const surely = (move) => { setTimeout(() => { if (move.progress() < 1) move.progress(1); }, move.totalDuration() * 1000 + 350); };
gsap?.ticker.lagSmoothing(0); // time that was lost is skipped, not added

/** Button to tick: the button closes to a circle and a tick is drawn in it. Use it only after the work has succeeded. */
export const ticked = async (button) => {
  if (!button?.isConnected) return;
  const [svg, path] = checkMark(), words = document.createElement("span"), { width, height } = button.getBoundingClientRect();
  words.className = "tick-words";
  const { marginLeft, marginRight } = getComputedStyle(button);
  words.append(...button.childNodes);
  button.append(words, svg);
  button.classList.add("ticking");
  const back = () => { button.classList.remove("ticking"); button.replaceChildren(...words.childNodes); if (gsap) gsap.set(button, { clearProps: "width,padding,margin,borderRadius,scale,transform" }); };
  if (still()) { button.classList.add("calm"); await wait(450); button.classList.remove("calm"); back(); return; }
  const size = Math.min(height, 48), side = (width - size) / 2; // the room it leaves stays empty, so nothing beside it moves
  await end(gsap.timeline()
    .set(button, { width, padding: 0, marginLeft, marginRight })
    .to(words, { opacity: 0, duration: 0.12 }, 0)
    .to(button, { width: size, marginLeft: parseFloat(marginLeft) + side, marginRight: parseFloat(marginRight) + side, borderRadius: size / 2, duration: 0.3, ease: "power3.inOut" }, 0.02)
    .fromTo(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.28, ease: "power2.out" }, 0.24)
    .to(button, { keyframes: { scale: [1, 1.12, 1] }, duration: 0.26, ease: "power1.inOut" }, 0.34)
    .to({}, { duration: 0.2 }));
  back();
};

/** Soft shake: a wrong answer. */
export const shake = async (el) => {
  if (!el || still()) return;
  await end(gsap.to(el, { keyframes: { x: [0, -7, 6, -5, 3, -1, 0] }, duration: 0.45, ease: "sine.inOut", clearProps: "transform" }));
};
/** A right answer lifts a little. */
export const lift = (el) => { if (el && !still()) gsap.to(el, { keyframes: { scale: [1, 1.02, 1] }, duration: 0.35, ease: "sine.inOut", clearProps: "transform" }); };

/** A part of a page, such as the next question, comes in from the side. */
export const slideIn = (el, way = 1) => {
  if (el && !still()) surely(gsap.fromTo(el, { x: 44 * way, opacity: 0 }, { x: 0, opacity: 1, duration: 0.32, ease: "power3.out", clearProps: "transform,opacity" }));
};
/** Page slide: the old page leaves to one side while the new one comes from the other. way: 1 forward, -1 back, 0 not at all. */
export const slidePage = (stage, fresh, way) => {
  stage.querySelectorAll(":scope > .leaving").forEach((x) => { gsap?.killTweensOf(x); x.remove(); });
  const old = stage.firstElementChild;
  if (!old || !way || still()) { if (old && gsap) gsap.killTweensOf(old); stage.replaceChildren(fresh); return; }
  gsap.killTweensOf(old);
  gsap.set(old, { clearProps: "transform,opacity" });
  const before = old.getBoundingClientRect().top;
  old.classList.add("leaving");
  old.inert = true;
  stage.prepend(fresh); // first, so that everything that looks for a heading or a field finds the new page
  scrollTo(0, 0);
  const far = Math.min(stage.clientWidth, 520), y = before - old.getBoundingClientRect().top; // it stays where it was on the screen
  surely(gsap.fromTo(old, { x: 0, y, opacity: 1 }, { x: -far * way, opacity: 0, duration: 0.38, ease: "power2.inOut", onComplete: () => old.remove() }));
  surely(gsap.fromTo(fresh, { x: far * way, opacity: 0 }, { x: 0, opacity: 1, duration: 0.46, ease: "power3.out", clearProps: "transform,opacity" }));
};
