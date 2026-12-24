const films = [
  { title: "Big Buck Bunny", year: "2008", genre: "ANIMATION", license: "CC BY 3.0", hue: 112, description: "A giant rabbit, a sunny meadow, and a trio of tiny troublemakers.", stream: "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4", source: "https://peach.blender.org/", credit: "Blender Foundation and the artists of the Peach open movie project." },
  { title: "Elephants Dream", year: "2006", genre: "SCI-FI SHORT", license: "CC BY 2.5", hue: 276, description: "Two characters explore a surreal world in the first open movie from Blender.", stream: "https://download.blender.org/ed/ed_1024_512kb.mp4", source: "https://orange.blender.org/", credit: "Blender Foundation and the artists of the Orange open movie project." },
  { title: "Sintel · Official Trailer", year: "2010", genre: "FANTASY", license: "CC BY 3.0", hue: 18, description: "A lone wanderer searches for a lost friend in this fantasy adventure trailer.", stream: "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4", source: "https://durian.blender.org/", credit: "Blender Foundation and the artists of the Durian open movie project." }
];

const movieGrid = document.querySelector("#movieGrid");
const searchInput = document.querySelector("#searchInput");
const modal = document.querySelector("#playerModal");
const video = document.querySelector("#filmPlayer");
const jwPlayerElement = document.querySelector("#jwPlayer");
const jwLibraryId = window.REELWAVE_CONFIG?.jwPlayerLibraryId?.trim() || "";
let activeView = "For you";
let toastTimer;
let jwLoaderPromise;
let jwPlayerInstance;
let savedTitles = new Set();

function renderFilms(query = "") {
  const search = query.trim().toLowerCase();
  const filtered = films.filter((film) => {
    const matchesSearch = `${film.title} ${film.genre} ${film.year}`.toLowerCase().includes(search);
    return matchesSearch && (activeView !== "My list" || savedTitles.has(film.title));
  });
  movieGrid.innerHTML = filtered.length ? filtered.map((film) => `
    <article class="movie-card" data-title="${film.title}">
      <div class="poster">
        <button class="poster-art" style="--art-hue:${film.hue}" aria-label="Play ${film.title}"></button>
        <span class="card-play"><span>▶</span></span>
        <span class="poster-genre">${film.genre}</span>
      </div>
      <div class="movie-title-row">
        <span class="movie-title">${film.title}</span>
        <button class="save-button ${savedTitles.has(film.title) ? "saved" : ""}" data-save="${film.title}" aria-label="${savedTitles.has(film.title) ? "Remove from" : "Add to"} My list">${savedTitles.has(film.title) ? "♥" : "♡"}</button>
      </div>
      <div class="movie-detail">${film.year}<span>•</span>${film.license}</div>
    </article>`).join("") : `<p class="empty-state">${activeView === "My list" ? "Your list is empty. Save a film to find it here." : "No films found. Try a different search."}</p>`;
}

function renderSoundCloudEmbed() {
  const container = document.querySelector("#soundcloudEmbed");
  const trackUrl = window.REELWAVE_CONFIG?.soundcloudTrackUrl?.trim() || "";
  let parsedUrl;
  try {
    parsedUrl = new URL(trackUrl);
  } catch {
    container.innerHTML = `
      <div class="soundcloud-placeholder">
        <strong>Connect a public SoundCloud track or playlist</strong>
        <span>Add an artist-authorized SoundCloud URL in <code>config.js</code>.</span>
        <a href="https://soundcloud.com/search/sounds?q=Creative%20Commons" target="_blank" rel="noopener noreferrer">Browse Creative Commons tracks ↗</a>
      </div>`;
    return;
  }
  const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
  if (
    parsedUrl.protocol !== "https:" ||
    !["soundcloud.com", "www.soundcloud.com"].includes(parsedUrl.hostname) ||
    pathParts.length < 2
  ) {
    container.innerHTML = `<div class="soundcloud-placeholder"><strong>SoundCloud URL required</strong><span>Use an https://soundcloud.com track or playlist URL in config.js.</span></div>`;
    return;
  }
  const frame = document.createElement("iframe");
  frame.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(parsedUrl.href)}&color=%23c8f169&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=true&visual=false`;
  frame.title = "SoundCloud player for an artist-authorized track or playlist";
  frame.allow = "autoplay";
  frame.loading = "lazy";
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  frame.height = "166";
  container.replaceChildren(frame);
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
}

async function loadGitHubAccount() {
  const accountLink = document.querySelector("#accountLink");
  const headerAccount = document.querySelector("#headerAccount");
  try {
    const response = await fetch("/api/me", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return;
    const { user } = await response.json();
    if (!user || typeof user.login !== "string") return;
    const displayName = typeof user.name === "string" && user.name.trim() ? user.name : user.login;
    const initial = Array.from(displayName)[0]?.toUpperCase() || "G";
    accountLink.href = "/auth/logout";
    document.querySelector("#accountAvatar").textContent = initial;
    document.querySelector("#accountName").textContent = displayName;
    document.querySelector("#accountStatus").textContent = `@${user.login} · GitHub`;
    document.querySelector("#accountMore").textContent = "↗";
    headerAccount.href = "/auth/logout";
    headerAccount.textContent = initial;
    headerAccount.setAttribute("aria-label", `Signed in as ${displayName}; sign out`);
  } catch (error) {
    console.error("Could not load the GitHub account session:", error);
  }
}

function openPlayer(film = films[0]) {
  document.querySelector("#modalTitle").textContent = `Player preview · ${film.title}`;
  document.querySelector("#modalDescription").textContent = `${film.description} ${film.credit} Licensed ${film.license}.`;
  document.querySelector("#modalLicense").textContent = `OPEN MOVIE · ${film.license}`;
  const sourceLink = document.querySelector("#sourceLink");
  sourceLink.href = film.source;
  sourceLink.textContent = "Film details and license ↗";
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  if (!jwLibraryId) {
    showToast("JW Player library ID missing in config.js; using the browser player.");
    mountNativePlayer(film);
    return;
  }
  jwPlayerElement.hidden = false;
  video.hidden = true;
  loadJwPlayer()
    .then((jwplayer) => {
      if (!modal.classList.contains("open")) return;
      jwPlayerInstance?.remove();
      jwPlayerInstance = jwplayer("jwPlayer").setup({
        file: film.stream,
        width: "100%",
        aspectratio: "16:9",
        controls: true,
        autostart: true,
        stretching: "uniform",
        displaytitle: false,
        preload: "metadata"
      });
      jwPlayerInstance.on("error", () => showToast("Preview unavailable. Check your internet connection."));
    })
    .catch((error) => {
      console.error("JW Player could not be loaded:", error);
      showToast("JW Player could not load; using the browser player.");
      mountNativePlayer(film);
    });
}

function loadJwPlayer() {
  if (typeof window.jwplayer === "function") return Promise.resolve(window.jwplayer);
  if (jwLoaderPromise) return jwLoaderPromise;
  jwLoaderPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://cdn.jwplayer.com/libraries/${encodeURIComponent(jwLibraryId)}.js`;
    script.async = true;
    script.onload = () => {
      if (typeof window.jwplayer === "function") resolve(window.jwplayer);
      else reject(new Error("JW Player loaded without its player API."));
    };
    script.onerror = () => reject(new Error("JW Player library request failed."));
    document.head.appendChild(script);
  });
  return jwLoaderPromise;
}

function mountNativePlayer(film) {
  jwPlayerElement.hidden = true;
  video.hidden = false;
  video.src = film.stream;
  video.play().catch(() => {
    if (video.error) showToast("Preview unavailable. Check your internet connection.");
  });
}

function closePlayer() {
  jwPlayerInstance?.remove();
  jwPlayerInstance = null;
  jwPlayerElement.hidden = true;
  video.pause();
  video.removeAttribute("src");
  video.hidden = true;
  video.load();
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

movieGrid.addEventListener("click", (event) => {
  const saveButton = event.target.closest("[data-save]");
  if (saveButton) {
    const title = saveButton.dataset.save;
    savedTitles.has(title) ? savedTitles.delete(title) : savedTitles.add(title);
    renderFilms(searchInput.value);
    showToast(savedTitles.has(title) ? `${title} added to My list` : `${title} removed from My list`);
    return;
  }
  const card = event.target.closest(".movie-card");
  if (card) openPlayer(films.find((film) => film.title === card.dataset.title));
});

document.querySelector("#heroPlay").addEventListener("click", () => openPlayer());
document.querySelector("#heroInfo").addEventListener("click", () => openPlayer(films[0]));
video.addEventListener("error", () => {
  if (modal.classList.contains("open")) showToast("Preview unavailable. Check your internet connection.");
});
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", closePlayer));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && modal.classList.contains("open")) closePlayer();
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
  if (!event.key.startsWith("Arrow") || event.target === searchInput || modal.classList.contains("open")) return;
  const candidates = [...document.querySelectorAll(
    "button:not([disabled]), [role='button'][tabindex='0'], a[href], input:not([disabled])"
  )].filter((element) => element.getClientRects().length && getComputedStyle(element).visibility !== "hidden");
  if (!candidates.length) return;
  event.preventDefault();
  const current = document.activeElement;
  if (!candidates.includes(current)) {
    (document.querySelector("#heroPlay") || candidates[0]).focus();
    return;
  }
  const currentBox = current.getBoundingClientRect();
  const originX = currentBox.left + currentBox.width / 2;
  const originY = currentBox.top + currentBox.height / 2;
  const direction = event.key.slice(5).toLowerCase();
  const next = candidates
    .filter((element) => element !== current)
    .map((element) => {
      const box = element.getBoundingClientRect();
      const dx = box.left + box.width / 2 - originX;
      const dy = box.top + box.height / 2 - originY;
      const forward = direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
      const cross = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
      return { element, score: forward > 0 ? forward + cross * 1.8 : Infinity };
    })
    .sort((a, b) => a.score - b.score)[0];
  if (next && Number.isFinite(next.score)) next.element.focus();
});
searchInput.addEventListener("input", () => renderFilms(searchInput.value));

document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => {
  activeView = button.dataset.view;
  document.querySelector("#currentView").textContent = activeView;
  document.querySelectorAll(".side-link").forEach((link) => link.classList.toggle("active", link.dataset.view === activeView));
  renderFilms(searchInput.value);
  if (activeView === "Films" || activeView === "My list") {
    document.querySelector("#filmsSection").scrollIntoView({ behavior: "smooth", block: "start" });
    if (activeView === "My list") {
    showToast(savedTitles.size ? `${savedTitles.size} saved ${savedTitles.size === 1 ? "film" : "films"} in your list` : "Save a film to build your list");
    }
  } else if (activeView === "Music") document.querySelector("#musicSection").scrollIntoView({ behavior: "smooth", block: "start" });
  else if (activeView !== "For you") showToast(`${activeView} is coming to your library soon`);
  else window.scrollTo({ top: 0, behavior: "smooth" });
}));
document.querySelector("#learnFree").addEventListener("click", () => showToast("Free to watch, supported by occasional ads."));

renderFilms();
renderSoundCloudEmbed();
loadGitHubAccount();

const authMessage = new URLSearchParams(window.location.search).get("auth_error");
if (authMessage) {
  const messages = {
    access_denied: "GitHub sign-in was cancelled.",
    configuration: "GitHub sign-in is not configured yet.",
    invalid_state: "Sign-in could not be verified. Please try again.",
    unavailable: "GitHub sign-in is temporarily unavailable."
  };
  showToast(messages[authMessage] || "GitHub sign-in could not be completed.");
  window.history.replaceState({}, "", window.location.pathname);
}
