import "./polyfills";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

/**
 * 🔴 NOTHING HERE REGISTERS A SERVICE WORKER, AND THAT IS THE POINT.
 *
 * This file used to call `registerServiceWorker()`, which registered `/sw.js` — a
 * generic offline cache — with no scope, so at `/`. `hcloud-sw.js`, which serves byte
 * ranges to the player, also registers at `/`. A registration is keyed by its scope, so
 * the two replaced each other, and this one ran inside `window.addEventListener('load')`
 * — after React mounts — so on a cold load of `/files` it always ran last and won. Every
 * file click then 404'd in 7 ms, because `sw.js` forwarded `/hcloud-stream/...` to the
 * network. See §21.13.
 *
 * Two Service Workers cannot own one scope. The streaming worker is the one that is
 * load-bearing, so it is the only one, and it is registered by the page that needs it
 * (`registerStreamWorker`), never here. Offline asset caching is gone with `sw.js`; if it
 * comes back it belongs INSIDE `hcloud-sw.js`, not in a second registration.
 */
createRoot(document.getElementById("root")!).render(<App />);
