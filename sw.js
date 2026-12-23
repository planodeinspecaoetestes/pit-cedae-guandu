// Service worker mínimo — existe só para o navegador aceitar instalar o app
// na tela inicial (PWA). Não faz cache agressivo: sempre busca a versão mais
// nova da rede, caindo pro cache só se estiver sem internet.
const CACHE = "pit-guandu-v1";
const CORE_ASSETS = ["./", "./index.html", "./css/styles.css", "./js/app.js", "./js/config.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
