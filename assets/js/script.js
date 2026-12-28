'use strict';

const root = document.documentElement;
const track = path => window.goatcounter?.count?.({ path });

// ---------- Theme (the initial class is set in the <head> of index.html)

const portrait = theme => `./assets/images/portrait_carl_${theme}.jpg`;

function applyTheme(theme) {
  root.classList.toggle("light-theme", theme === "light");
  root.classList.toggle("dark-theme", theme === "dark");
  document.querySelectorAll("[data-favicon]").forEach(link => {
    link.href = `./assets/images/favicons/${theme}-theme/${link.dataset.favicon}`;
  });
  const img = document.querySelector(".avatar-box img");
  img.src = portrait(theme);
  return img.decode().catch(() => {});
}

applyTheme(root.classList.contains("light-theme") ? "light" : "dark");

document.querySelectorAll(".theme-toggle-switch").forEach(button => button.addEventListener("click", () => {
  const theme = root.classList.contains("light-theme") ? "dark" : "light";
  localStorage.setItem("theme", theme);
  // blur and knob animation: see "Theme switch" in style.css
  if (document.startViewTransition) {
    document.startViewTransition(() => applyTheme(theme));
  } else {
    applyTheme(theme);
  }
}));

// load the other portrait early so that switching never has to wait for it
window.addEventListener("load", () => {
  new Image().src = portrait(root.classList.contains("light-theme") ? "dark" : "light");
});

// ---------- "Show Contacts" on small screens

document.querySelector(".info_more-btn").addEventListener("click", () => {
  document.querySelector(".sidebar").classList.toggle("active");
});

// ---------- Contact form

const form = document.querySelector(".form");
form.addEventListener("input", () => {
  form.querySelector(".form-btn").disabled = !form.checkValidity();
});

// ---------- Navigation
// The URL hash decides what is shown, so back/forward and direct links work:
//   #resume                 a tab
//   #resume/tesla           a tab with the entries of a company highlighted
//   #projects/Solar_Home    a tab with a project opened on top

const navLinks = document.querySelectorAll(".navbar-link");
const pages = document.querySelectorAll("[data-page]");
const modal = document.querySelector(".project-modal-container");
const modalContent = document.querySelector(".project-modal-content");
let currentPage = "about";
let projectOpenedFrom = null;

function showPage(page) {
  pages.forEach(el => el.classList.toggle("active", el.dataset.page === page));
  navLinks.forEach(el => el.classList.toggle("active", el.dataset.tab === page));
  window.scrollTo(0, 0);
  currentPage = page;
}

function highlightOrg(org) {
  document.querySelectorAll("[data-org]").forEach(el => {
    const match = el.dataset.org.split(" ").includes(org);
    el.classList.toggle("highlight", match);
    if (match) el.closest("details").open = true;
  });
  document.querySelector("[data-org].highlight")?.scrollIntoView();
}

async function openProject(name) {
  const requestedHash = location.hash;
  let content = "<p>Error loading project content.</p>";
  try {
    const response = await fetch(`assets/project pages/${name}.html`);
    if (response.ok) content = await response.text();
  } catch (error) {
    console.error("Error loading project:", error);
  }
  // the user may have navigated away while the project was loading
  if (location.hash !== requestedHash) return;
  modalContent.innerHTML = content;
  modal.classList.add("active");
  document.body.style.overflow = "hidden";
  modalContent.scrollTop = 0;
}

// ---------- Click a project image or video to enlarge it

const zoom = document.querySelector(".zoom");

modalContent.addEventListener("click", event => {
  const media = event.target.closest(".project-image :is(img, video)");
  if (!media) return;
  const copy = media.cloneNode();
  if (copy.matches("video")) {
    copy.muted = true;
    copy.currentTime = media.currentTime;
  }
  zoom.append(copy);
  zoom.showModal();
  zoom.scrollTo(0, 0);
});

function closeZoom() {
  zoom.close();
  zoom.querySelector("img, video")?.remove();
}

zoom.addEventListener("click", closeZoom);

function hideProject() {
  closeZoom();
  modal.classList.remove("active");
  document.body.style.overflow = "";
  modalContent.querySelectorAll("video").forEach(video => video.pause());
}

function closeProject() {
  if (!modal.classList.contains("active")) return;
  hideProject();
  // step back if the project was opened from this tab, otherwise stay on the tab
  if (projectOpenedFrom === currentPage) {
    history.back();
  } else {
    location.replace("#" + currentPage);
  }
}

function route(event) {
  const [hashPage, item] = location.hash.slice(1).split("/");
  const page = [...pages].some(el => el.dataset.page === hashPage) ? hashPage : "about";
  const previousPage = event ? currentPage : null;

  hideProject();
  if (page !== currentPage) {
    showPage(page);
    track("/page/" + page);
  }
  highlightOrg(page === "resume" ? item : null);

  if ([...document.querySelectorAll(".project-link")].some(link => link.hash.split("/")[1] === item && item)) {
    projectOpenedFrom = previousPage;
    openProject(item);
    track("/project/" + item.replaceAll("_", "-"));
  }
}

navLinks.forEach(link => link.addEventListener("click", () => {
  const page = link.dataset.tab;
  if (page === currentPage && !location.hash.includes("/")) {
    window.scrollTo(0, 0);
  } else {
    location.hash = page;
  }
}));

document.querySelector(".project-modal-close-btn").addEventListener("click", closeProject);
document.querySelector(".project-modal-overlay").addEventListener("click", closeProject);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (zoom.open) closeZoom();
  else closeProject();
});

window.addEventListener("hashchange", route);
route();
