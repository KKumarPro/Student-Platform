// Runs before the page is painted, so that a light page never flashes dark first. Dark until somebody switches
(() => {
  const read = () => { try { return localStorage.getItem("theme"); } catch { return null; } };
  const show = (name) => {
    document.documentElement.dataset.theme = name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", name === "light" ? "#f4f6fb" : "#020817");
    document.querySelectorAll(".theme").forEach((x) => x.setAttribute("aria-checked", String(name === "dark")));
  };
  show(read() === "light" ? "light" : "dark");
  window.switchTheme = () => {
    const root = document.documentElement, name = root.dataset.theme === "light" ? "dark" : "light";
    root.classList.add("fading");
    show(name);
    try { localStorage.setItem("theme", name); } catch { /* it still counts for this visit */ }
    setTimeout(() => root.classList.remove("fading"), 350);
  };
  addEventListener("storage", (e) => { if (e.key === "theme") show(e.newValue === "light" ? "light" : "dark"); }); // another tab
})();
