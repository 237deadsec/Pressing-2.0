/* ══════════════════════════════════════════════════════════════════════
 *  PressingPro — Application Frontend SPA
 *  ──────────────────────────────────────────────────────────────────
 *  Structure :
 *    Section 1  : Globals & Utilitaires
 *    Section 2  : Authentification
 *    Section 3  : Bootstrap & Initialisation
 *    Section 4  : Navigation & UI
 *    Section 5  : Dashboard
 *    Section 6  : Catalogue (grille commande) & Panier
 *    Section 7  : Commande — Création & Soumission
 *    Section 8  : Reçu / Facture & Impression
 *    Section 9  : Commandes — Liste & Détail
 *    Section 10 : Clients
 *    Section 11 : Catalogue — Administration CRUD
 *    Section 12 : Paramètres
 *    Section 13 : Gestion des Utilisateurs
 *    Section 14 : Rapports
 *    Section 15 : Modal & Écouteurs globaux
 * ══════════════════════════════════════════════════════════════════════ */


/* ══════ SECTION 1 : GLOBALS & UTILITAIRES ══════════════════════════ */

let U = null,
    S = {},
    CAT = [],
    CART = [],
    PERMS = {},
    orderType = "article",
    currentPage = "dashboard",
    ordersPage = 1,
    $ = t => document.getElementById(t),
    $$ = t => document.querySelectorAll(t),
    // Espace insécable classique : la police ne dessine pas l'espace fine (U+202F) de fr-FR.
    fmt = t => (t || 0).toLocaleString("fr-FR").replace(/\u202f/g, "\u00a0") + "\u00a0F",
    // Numéro WhatsApp : uniquement des chiffres, sinon un numéro saisi avec " sortait de l'attribut href.
    // Numéro camerounais saisi sans indicatif (9 chiffres) : wa.me exige l'indicatif 237.
    waPhone = t => { const d = String(t ?? "").replace(/\D/g, ""); return d.length === 9 ? "237" + d : d },
    // Fin des messages WhatsApp aux clients : lien de téléchargement de l'application Android.
    // Sur iPhone, le lien de suivi du message suffit (application web).
    appInvite = () => `\n\nSur Android, installez l'application ${S.shop_name || "Light Pressing"} pour suivre vos commandes et recevoir les notifications :\n${location.origin}/app\nSur iPhone : ouvrez le lien de suivi ci-dessus, puis Partager > « Sur l'écran d'accueil ».`,
    esc = t => String(t ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;"),
    api = async (t, e = {}, data) => {
        // Accepte aussi la forme api(url, "POST", données) utilisée par les écrans
        // clients et abonnements : sans ça la requête partait en GET et rien n'était enregistré.
        if (typeof e === "string") e = data === undefined ? { method: e } : { method: e, body: JSON.stringify(data) };
        // Mode hors ligne (public/offline.js) : cache de lecture et file d'attente des saisies.
        if (!window.LPOFF) return rawApi(t, e);
        if (String(e.method || "GET").toUpperCase() !== "GET") {
            const r = await LPOFF.call(t, e, rawApi);
            // Après une saisie, les écrans suivants attendent le serveur (pas d'ancienne copie).
            LIVE.clear(), SWR_PAUSE = Date.now() + 15e3;
            return r;
        }
        return SWR_URL.test(t) ? swrGet(t, e) : LPOFF.call(t, e, rawApi);
    },
    // Onglets affichés tout de suite avec la dernière copie connue, puis mis à
    // jour dès que le serveur répond (sur une connexion lente, chaque onglet
    // attendait le serveur ~0,5 s ou plus avant de s'afficher).
    SWR_URL = /^\/api\/(stats|late-orders|orders\?|clients$|creances$|reminders$|invoices\?|expenses\?|cash(\?|\/history$|$))/,
    LIVE = new Map(),
    swrGet = async (url, opts) => {
        const hit = LIVE.get(url);
        if (hit && Date.now() - hit.at < 5e3) return structuredClone(hit.data);
        const page = currentPage;
        let old = null;
        if (REFRESH[page] && Date.now() > SWR_PAUSE && LPOFF.peek) old = await LPOFF.peek(url).catch(() => null);
        const net = LPOFF.call(url, opts, rawApi).then(d => (LIVE.set(url, { at: Date.now(), data: structuredClone(d) }), d));
        if (!old) return net;
        net.then(d => { if (currentPage === page && JSON.stringify(d) !== JSON.stringify(old)) refreshPage(page) }).catch(() => {});
        return old;
    },
    rawApi = async (t, e = {}) => {
        t = await fetch(t, {
            headers: {
                "Content-Type": "application/json"
            },
            ...e
        }), e = await t.json().catch(() => ({
            error: "Erreur réseau"
        }));
        if (t.ok) return e;
        throw Object.assign(new Error(e.error || "Erreur"), { status: t.status })
    };

let SEARCH_RESULTS = [], USERS_LIST = [], SWR_PAUSE = 0, CLIENT_DETAIL_SEQ = 0;

// Réaffiche l'écran courant quand des données plus récentes sont arrivées
// (elles sont alors servies par LIVE, sans nouvel appel au serveur).
// Seuls ces écrans utilisent la copie locale (ailleurs, on attend le serveur).
const REFRESH = { dashboard: () => loadDashboard(true), orders: () => loadOrders(), clients: () => $("client-detail-card").style.display === "none" && loadClients(),
    creances: () => loadCreances(), pickup: () => loadPickup(), invoices: () => loadInvoices(), expenses: () => loadExpenses(), cash: () => loadCash() };
function refreshPage(p) {
    if (REFRESH[p] && !document.querySelector(".modal-overlay.open")) REFRESH[p]();
}


/* ══════ SECTION 2 : AUTHENTIFICATION ══════════════════════════════ */

async function doLogin() {
    var e = $("l-btn");
    e.disabled = !0, e.innerHTML = '<span class="spinner"></span>';
    try {
        var t = await api("/api/login", {
            method: "POST",
            body: JSON.stringify({
                username: $("l-user").value.trim(),
                password: $("l-pwd").value
            })
        });
        (U = t.user).must_change ? ($("chpwd-modal").classList.add("open"), e.disabled = !1, e.textContent = "Se connecter") : await bootstrap()
    } catch (t) {
        $("login-error").style.display = "block", $("login-error").textContent = t.message, e.disabled = !1, e.textContent = "Se connecter"
    }
}

async function doChangePwd() {
    var t = $("ch-new").value;
    if (t !== $("ch-conf").value) $("chpwd-error").style.display = "block", $("chpwd-error").textContent = "Les mots de passe ne correspondent pas";
    else try {
        await api("/api/password", {
            method: "POST",
            body: JSON.stringify({
                current: $("ch-cur").value,
                password: t
            })
        }), U.must_change = !1, $("chpwd-modal").classList.remove("open"), toast("Mot de passe changé", "ok"), await bootstrap()
    } catch (t) {
        $("chpwd-error").style.display = "block", $("chpwd-error").textContent = t.message
    }
}

async function doLogout() {
    if (window.LPOFF && !(await LPOFF.beforeLogout())) return;
    await fetch("/api/logout", {
        method: "POST"
    }).catch(() => {}), location.reload()
}


/* ══════ SECTION 3 : BOOTSTRAP & INITIALISATION ═══════════════════ */

async function bootstrap(silent) {
    try {
        var t = await api("/api/bootstrap");
        // Mot de passe initial : le serveur refuse tout le reste tant qu'il n'est pas changé
        if (t.user.must_change) { U = t.user; $("chpwd-modal").classList.add("open"); return; }
        var e = (U = t.user, S = t.settings, CAT = t.catalog, PERMS = t.permissions || {}, $("login").style.display = "none", $("app").style.display = "block", $("shop-title").textContent = S.shop_name || "PressingPro", $("user-badge").textContent = U.name, $("role-badge").textContent = ROLE_LABELS[U.role] || U.role, $("user-avatar").textContent = initials(U.name), document.title = S.shop_name || "PressingPro", buildNav(), renderCatalogGrid(), $("o-pkg").value = S.kilo_price, new Date);
        e.setDate(e.getDate() + (S.default_delay || 2)), $("o-promise").value = e.toISOString().slice(0, 10), $("discount-section").classList.remove("hidden");
        try {
            var a = sessionStorage.getItem("pp_cart");
            a && (CART = JSON.parse(a))
        } catch (t) {}
        renderCart();
        // Raccourcis de l'appli installée (manifest) : /?page=neworder.
        // Sinon on revient sur la page affichée avant le rafraîchissement (#orders, #commande-12).
        const want = new URLSearchParams(location.search).get("page");
        if (want && pageAllowed(want)) return nav(want);
        if (!restoreFromHash()) nav(homePage())
    } catch (t) {
        // Premier chargement sans session : on montre le formulaire, sans message d'erreur.
        silent || toast(t.message, "err")
    }
}


(async () => {
    try {
        await bootstrap(true)
    } catch (t) {}
})();


/* ══════ SECTION 4 : NAVIGATION & UI ══════════════════════════════ */

function hasPerm(p) { return !!PERMS[p]; }

let PAGES = [{
    id: "dashboard",
    icon: "home",
    group: "Comptoir",
    label: "Tableau de bord",
    perm: "stats.view"
}, {
    id: "neworder",
    icon: "plus-square",
    group: "Comptoir",
    label: "Nouvelle commande",
    perm: "orders.create"
}, {
    id: "orders",
    icon: "clipboard",
    group: "Comptoir",
    label: "Commandes",
    perm: "orders.view"
}, {
    id: "ironing",
    icon: "shirt",
    group: "Comptoir",
    label: "Repassage",
    perm: "orders.view"
}, {
    id: "pickup",
    icon: "bell",
    group: "Comptoir",
    label: "À retirer",
    perm: "orders.view"
}, {
    id: "clients",
    icon: "users",
    group: "Comptoir",
    label: "Clients",
    perm: "clients.view"
}, {
    id: "invoices",
    icon: "invoice",
    group: "Comptoir",
    label: "Factures",
    perm: "orders.view"
}, {
    id: "finances",
    icon: "vault",
    group: "Finances",
    label: "Finances",
    perm: "finances.view"
}, {
    id: "creances",
    icon: "wallet",
    group: "Finances",
    label: "Créances",
    perm: "creances.view"
}, {
    id: "subscriptions",
    icon: "ticket",
    group: "Finances",
    label: "Abonnements",
    perm: "subscriptions.view"
}, {
    id: "cash",
    icon: "cash",
    group: "Finances",
    label: "Clôture du jour",
    perm: "cash.close"
}, {
    id: "expenses",
    icon: "banknote",
    group: "Finances",
    label: "Dépenses",
    perm: "expenses.create"
}, {
    id: "catalog",
    icon: "tag",
    group: "Administration",
    label: "Catalogue",
    perm: "catalog.manage"
}, {
    id: "reports",
    icon: "chart",
    group: "Finances",
    label: "Rapports",
    perm: "reports.view"
}, {
    id: "print",
    icon: "printer",
    group: "Administration",
    label: "Impression",
    perm: "settings.manage"
}, {
    id: "settings",
    icon: "settings",
    group: "Administration",
    label: "Paramètres",
    perm: "settings.manage"
}, {
    id: "users",
    icon: "user-cog",
    group: "Administration",
    label: "Utilisateurs",
    perm: "users.manage"
}, {
    id: "activity",
    icon: "history",
    group: "Administration",
    label: "Journal",
    perm: "activity.view"
}];

function syncOrderChips() { const v = $("os-status").value; document.querySelectorAll("#os-chips button").forEach(b => b.classList.toggle("on", b.dataset.s === v)); }
const frDay = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(d || ""); };
const ROLE_LABELS = { gerant: "Gérant", superviseur: "Superviseur", caissier: "Caissier" };
const initials = n => String(n || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase();

/* Icônes SVG (trait 24 px). Un nom inconnu est affiché tel quel (emoji). */
const ICONS = {
    "home": '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    "plus-square": '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/>',
    "plus": '<path d="M12 5v14M5 12h14"/>',
    "clipboard": '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
    "users": '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2A6.5 6.5 0 0 1 21.5 20"/>',
    "wallet": '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 9h-5a3 3 0 0 0 0 6h5z"/>',
    "ticket": '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M13 6v2M13 11v2M13 16v2"/>',
    "banknote": '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    "chart": '<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-9"/>',
    "tag": '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    "settings": '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    "user-cog": '<circle cx="10" cy="8" r="4"/><path d="M3 21a7 7 0 0 1 10.5-6"/><circle cx="18" cy="17.5" r="2.5"/><path d="M18 13.5V15M18 20v1.5M21.5 17.5H20M16 17.5h-1.5"/>',
    "history": '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    "invoice": '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    "printer": '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/>',
    "minus": '<path d="M5 12h14"/>',
    "x": '<path d="M6 6l12 12M18 6 6 18"/>',
    "search": '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    "pencil": '<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/>',
    "trash": '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
    "download": '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    "message": '<path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/>',
    "copy": '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    "refresh": '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    "ban": '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    "receipt": '<path d="M5 2v20l2.5-1.5L10 22l2-1.5 2 1.5 2.5-1.5L19 22V2l-2.5 1.5L14 2l-2 1.5L10 2 7.5 3.5z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    "vault": '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5V7M12 17v-1.5M15.5 12H17M7 12h1.5M7 20v1M17 20v1"/>',
    "cash": '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M7 8V6a5 5 0 0 1 10 0v2M12 12v4"/>',
    "menu": '<path d="M4 7h16M4 12h16M4 17h16"/>',
    "alert": '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    "check": '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    "arrow": '<path d="M5 12h14M13 6l6 6-6 6"/>',
    "trend": '<path d="m3 17 6-6 4 4 8-8M15 7h6v6"/>',
    "box": '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    "bell": '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    "shirt": '<path d="M20.4 6.6 16 4a4 4 0 0 1-8 0L3.6 6.6a1 1 0 0 0-.5 1.2l1.2 3.5a1 1 0 0 0 1.3.6L7 11.4V20a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-8.6l1.4.5a1 1 0 0 0 1.3-.6l1.2-3.5a1 1 0 0 0-.5-1.2z"/>'
};
const icon = (n, cls = "svg-i") => ICONS[n] ? `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>` : `<span class="nav-emoji" aria-hidden="true">${esc(n || "")}</span>`;

// Les pages sans groupe (ajoutées plus tard) vont dans « Finances ».
const NAV_GROUPS = ["Comptoir", "Finances", "Administration"];
// Page d'accueil : le tableau de bord si le rôle peut le voir, sinon la
// première page permise (la caisse arrive sur « Nouvelle commande »).
const homePage = () => (PAGES.find(p => p.perm === null || hasPerm(p.perm)) || PAGES[1]).id;
const pageAllowed = id => PAGES.some(p => p.id === id && (p.perm === null || hasPerm(p.perm)));

function buildNav() {
    let a = $("nav"), group = null;
    a.innerHTML = "";
    const gi = p => { const i = NAV_GROUPS.indexOf(p.group || "Finances"); return i < 0 ? NAV_GROUPS.length : i; };
    PAGES.map((p, i) => [p, i]).filter(([t]) => t.perm === null || hasPerm(t.perm))
        .sort((x, y) => gi(x[0]) - gi(y[0]) || x[1] - y[1]).forEach(([t]) => {
        const g = t.group || "Finances";
        if (g !== group) {
            group = g;
            const h = document.createElement("div");
            h.className = "nav-group", h.textContent = g, a.appendChild(h);
        }
        var e = document.createElement("button");
        e.innerHTML = icon(t.icon) + `<span>${esc(t.label)}</span>`, e.onclick = () => nav(t.id), e.dataset.page = t.id, a.appendChild(e)
    });
    // Mobile : 4 raccourcis + « Menu » (la liste complète reste dans le tiroir).
    const tabs = [["dashboard", "home", "Accueil"], ["neworder", "plus", "Nouvelle"], ["orders", "clipboard", "Commandes"], ["clients", "users", "Clients"]].filter(t => pageAllowed(t[0]));
    $("tabbar").innerHTML = tabs.map(t => `<button data-tab="${t[0]}" class="${t[0] === "neworder" ? "tab-new" : ""}" onclick="nav('${t[0]}')">${icon(t[1])}<span>${t[2]}</span></button>`).join("")
        + `<button onclick="toggleSidebar()">${icon("menu")}<span>Menu</span></button>`;
    $("tabbar").style.gridTemplateColumns = `repeat(${tabs.length + 1}, 1fr)`;
    $("cta-new").classList.toggle("hidden", !pageAllowed("neworder"));
}

/* La page affichée est gardée dans l'adresse (#orders, #commande-12) :
   un rafraîchissement, une mise à jour automatique ou le bouton « retour »
   ramènent au même endroit au lieu du tableau de bord. */
let NAV_FROM_HISTORY = false;
function setRoute(hash) {
    if (NAV_FROM_HISTORY || location.hash === "#" + hash) return;
    try { history.pushState(null, "", location.pathname + "#" + hash) } catch (_) {}
}
function restoreFromHash() {
    let h = "";
    try { h = decodeURIComponent(location.hash.slice(1)) } catch (_) {}
    const m = /^commande-(\d+)$/.exec(h);
    if (m && pageAllowed("orders")) { showOrder(+m[1]); return true; }
    if (h && h !== "order-detail" && /^[a-z-]+$/.test(h) && $("p-" + h) && pageAllowed(h)) { nav(h); return true; }
    return false;
}
window.addEventListener("popstate", () => {
    if (!U || !PERMS) return;
    NAV_FROM_HISTORY = true;
    try { restoreFromHash() || nav(homePage()) } finally { NAV_FROM_HISTORY = false }
});

/* Changement de page : immédiat (aucun clic n'est retardé), puis animé —
   la page entre par le bas (ou le haut si on remonte dans le menu), le titre
   se fond, et la pastille du menu glisse de l'ancien bouton au nouveau. */
const SPRING = "cubic-bezier(.2, 1.25, .35, 1)";
function nav(e) {
    const from = currentPage, ids = PAGES.map(p => p.id), a = ids.indexOf(from), b = ids.indexOf(e);
    const old = document.querySelector("#nav button.active"), oldRect = old && old.getBoundingClientRect();
    document.documentElement.dataset.navDir = b >= 0 && a > b ? "back" : "fwd";
    navNow(e);
    if (REDUCED_MOTION || !from || from === e) return;
    const t = $("page-title");
    t.animate && t.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(.23,1,.32,1)" });
    const cur = document.querySelector("#nav button.active");
    if (!cur || !oldRect || !cur.animate || !$("sidebar").offsetWidth) return;
    const r = cur.getBoundingClientRect(), dy = oldRect.top - r.top;
    if (!dy || Math.abs(dy) > 900) return;
    const kf = [{ transform: `translateY(${dy}px)` }, { transform: "none" }], o = { duration: 380, easing: SPRING };
    try { cur.animate(kf, { ...o, pseudoElement: "::after" }); cur.animate(kf, { ...o, pseudoElement: "::before" }); } catch (_) {}
}

function navNow(e) {
    // ".page" (classe) : l'ancien sélecteur "page" ciblait une balise <page> inexistante,
    // donc les vues précédentes ne se masquaient jamais et s'empilaient à l'écran.
    if (e !== "order-detail") setRoute(e);
    currentPage = e, $$(".page").forEach(t => t.classList.remove("active"));
    window.scrollTo(0, 0);
    var t = $("p-" + e);
    const meta = PAGES.find(p => p.id === e);
    $("page-title").textContent = meta ? meta.label : (e === "order-detail" ? "Détail de la commande" : "");
    $("page-sub").textContent = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    $("cta-new").style.visibility = e === "neworder" ? "hidden" : "";
    // Le titre de la page est déjà dans la barre du haut : on masque le doublon de la première carte.
    const pg = $("p-" + e), h2 = pg && pg.querySelector(".card h2");
    if (h2 && meta && h2.textContent.trim().startsWith(meta.label)) h2.classList.add("dup-title");
    $$("#tabbar button[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === e));
    t && t.classList.add("active"), $$("#nav button").forEach(t => t.classList.toggle("active", t.dataset.page === e)), $("sidebar").classList.remove("open"), $("overlay").classList.remove("open"), "dashboard" === e && loadDashboard(), "orders" === e && (ordersPage = 1, loadOrders()), "clients" === e && loadClients(), "creances" === e && loadCreances(), "catalog" === e && loadCatalogAdmin(), "subscriptions" === e && loadSubscriptions(), "users" === e && loadUsers(), "settings" === e && loadSettings(), "print" === e && loadPrintPage(), "reports" === e && initReports(), "activity" === e && loadActivityLog(), "expenses" === e && initExpenses(), "invoices" === e && initInvoices(), "cash" === e && initCash(), "finances" === e && initFinances(), "pickup" === e && (loadPickup(), loadPortalLinks()), "ironing" === e && loadIroning()
}

// Bordure sous la barre du haut dès qu'on fait défiler.
window.addEventListener("scroll", () => { const b = $("topbar"); b && b.classList.toggle("scrolled", scrollY > 4); }, { passive: true });

/* Thème clair / sombre (mémorisé sur cet appareil) */
function toggleTheme() {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("lp_theme", root.dataset.theme) } catch (_) {}
}

/* Installation de l'application : PC et Android via l'invite du navigateur,
   iPhone/iPad via Safari (« Sur l'écran d'accueil »), expliqué à l'écran. */
let INSTALL_EVT = null;
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const IS_STANDALONE = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
window.addEventListener("beforeinstallprompt", ev => { ev.preventDefault(); INSTALL_EVT = ev; $("install-btn").hidden = false; });
window.addEventListener("appinstalled", () => { INSTALL_EVT = null; $("install-btn").hidden = true; toast("Application installée"); });
if (IS_IOS && !IS_STANDALONE) $("install-btn").hidden = false;
async function installApp() {
    if (INSTALL_EVT) { INSTALL_EVT.prompt(); await INSTALL_EVT.userChoice.catch(() => {}); INSTALL_EVT = null; $("install-btn").hidden = true; return; }
    modal("Installer sur l'iPhone ou l'iPad", `<ol style="padding-left:20px;display:grid;gap:10px;color:var(--ink-2)">
      <li>Ouvrez cette page dans <b>Safari</b>.</li>
      <li>Touchez le bouton <b>Partager</b> (le carré avec une flèche vers le haut).</li>
      <li>Choisissez <b>« Sur l'écran d'accueil »</b>, puis <b>Ajouter</b>.</li></ol>`, `<button class="btn" onclick="closeModal()">Compris</button>`);
}

function toggleSidebar() {
    $("sidebar").classList.toggle("open"), $("overlay").classList.toggle("open")
}

function toast(t, e = "ok") {
    let a = document.createElement("div");
    a.className = "toast toast-" + e, a.textContent = t, document.body.appendChild(a);
    setTimeout(() => {
        a.classList.add("toast-exit");
        a.addEventListener("animationend", () => a.remove(), { once: true });
    }, 3200)
}


/* ══════ SECTION 5 : DASHBOARD ════════════════════════════════════ */

/* Le tableau de bord répond d'abord à quatre questions du comptoir :
   combien a-t-on fait aujourd'hui, qu'est-ce qui attend le client,
   qu'est-ce qui est en retard, et combien nous doit-on. */
let LAST_STATS = null, DASH_SEEN = false;
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ST_ORDER = [["depose", "Déposées"], ["traitement", "En traitement"], ["pret", "Prêtes"], ["livre", "Livrées"]];
const shortDate = d => d ? new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "-";
const fmtN = n => (n || 0).toLocaleString("fr-FR").replace(/\u202f/g, "\u00a0");
const compact = n => { n = Math.round(n); const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " M" : a >= 1e3 ? (n / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: a < 1e4 ? 1 : 0 }) + " k" : String(n); };
// Graduations "rondes" pour un axe : pas de 1, 2, 2,5 ou 5 × 10^k, environ 4 intervalles (jamais 666 / 1333)
function niceTicks(max, target = 4) {
    max = Math.max(1, max);
    const raw = max / target, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= raw);
    const s = step < 1 ? 1 : step, top = Math.ceil(max / s) * s, ticks = [];
    for (let v = 0; v <= top + 1e-9; v += s) ticks.push(Math.round(v));
    return { top, ticks };
}

// Compteur animé : part de la valeur affichée avant (0 au premier affichage),
// pour que l'actualisation en direct fasse « rouler » les chiffres qui changent.
function countUp(el, to, suffix = "") {
    if (!el) return;
    const from = el.dataset.v !== undefined ? +el.dataset.v : 0;
    el.dataset.v = to || 0;
    const paint = v => { el.textContent = fmtN(v); if (suffix) el.insertAdjacentHTML("beforeend", `<small>${suffix}</small>`); };
    if (REDUCED_MOTION || from === (to || 0)) return paint(to);
    if (from !== 0) { const k = el.closest(".kpi"); k && (k.classList.remove("bump"), void k.offsetWidth, k.classList.add("bump")); }
    const t0 = performance.now(), d = from ? 600 : 900;
    const step = now => {
        const k = Math.min(1, (now - t0) / d), e = 1 - Math.pow(1 - k, 4);
        paint(Math.round(from + (to - from) * e));
        if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

function goOrders(status) {
    $("os-status").value = status || "all"; $("os-q").value = "";
    nav("orders");
}

// Tableau de bord en direct : actualisé toutes les 60 s tant qu'il est affiché.
let DASH_TIMER = null;
function dashLive() {
    clearInterval(DASH_TIMER);
    DASH_TIMER = setInterval(() => {
        if (currentPage !== "dashboard" || document.hidden) return;
        loadDashboard(true);
    }, 60000);
}

async function loadDashboard(live) {
    const h = new Date().getHours();
    $("dash-greet").textContent = (h < 12 ? "Bonjour" : h < 18 ? "Bon après-midi" : "Bonsoir") + (U && U.name ? ", " + U.name.split(" ")[0] : "");
    $("dash-date").textContent = "Voici l'activité du pressing aujourd'hui, " + new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) + ".";
    dashLive();
    if (!live) $("p-dashboard").classList.remove("dash-in"), void $("p-dashboard").offsetWidth, $("p-dashboard").classList.add("dash-in");
    if (!LAST_STATS) $("dash-stats").innerHTML = Array(4).fill('<div class="kpi"><div class="kpi-top"><span class="skel" style="width:60%">.</span></div><div class="kpi-val"><span class="skel" style="display:inline-block;width:70%">0</span></div><div class="kpi-foot"><span class="skel" style="width:50%">.</span></div></div>').join("");
    try {
        const t = await api("/api/stats");
        LAST_STATS = t;
        renderKpis(t, live);
        const live_ = $("dash-live");
        if (live_) live_.innerHTML = `<i></i> En direct · ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
        drawRevenueChart(t.days);
        renderPipeline(t.byStatus || []);
        renderPaidToday(t.paidToday || []);
        renderReady(t.readyList || [], t.ready);
        DASH_SEEN = true;
        loadLateAlerts()
    } catch (t) {
        toast(t.message, "err")
    }
}

function renderKpis(t, live) {
    const yest = t.days && t.days.length > 1 ? t.days[t.days.length - 2].ca : 0;
    let delta = "";
    if (yest > 0) {
        const p = Math.round((t.today.ca - yest) / yest * 100);
        delta = `<span class="delta ${p > 0 ? "up" : p < 0 ? "down" : "flat"}">${p > 0 ? "+" : ""}${p} %</span> vs hier`;
    } else delta = "Hier : aucune vente";
    const due = t.due || { v: 0, n: 0 };
    const canCred = hasPerm("creances.view"), canRep = hasPerm("reports.view");
    const card = (o) => `<${o.click ? "button" : "div"} class="kpi tone-${o.tone}${o.alert ? " alert" : ""}" ${o.click ? `onclick="${o.click}"` : ""} data-kpi="${o.id}">
        <div class="kpi-top"><span class="kpi-ico">${icon(o.icon)}</span>${o.label}</div>
        <div class="kpi-val" id="kv-${o.id}"></div>
        <div class="kpi-foot">${o.foot}</div>
        ${o.click ? `<span class="go">${icon("arrow")}</span>` : ""}<span class="sheen"></span>
      </${o.click ? "button" : "div"}>`;
    const kpis = [
        { id: "ca", tone: "accent", icon: "trend", label: "Ventes du jour", foot: `${t.today.n} commande${t.today.n > 1 ? "s" : ""} · ${delta}`, click: canRep ? "nav('reports')" : "" },
        { id: "ready", tone: "ok", icon: "check", label: "Prêtes à retirer", foot: t.ready ? "Relancer les clients par WhatsApp" : "Rien en attente de retrait", click: "nav('pickup')" },
        { id: "late", tone: t.late ? "danger" : "ok", alert: t.late > 0, icon: "clock", label: "En retard", foot: t.late ? "Date de retrait dépassée" : "Aucun retard, bravo", click: t.late ? "document.getElementById('dash-alerts-card').scrollIntoView({behavior:'smooth',block:'center'})" : "" },
        { id: "due", tone: due.v ? "warn" : "ok", icon: "wallet", label: "Reste à encaisser", foot: due.n ? `${due.n} commande${due.n > 1 ? "s" : ""} non soldée${due.n > 1 ? "s" : ""}` : "Tout est soldé", click: canCred ? "nav('creances')" : "" }
    ];
    // Actualisation en direct : on garde les cartes (et leurs chiffres) et on ne
    // met à jour que le texte, pour que les compteurs roulent depuis l'ancienne valeur.
    if (live && $("kv-ca")) {
        kpis.forEach(o => { const el = document.querySelector(`[data-kpi="${o.id}"]`); if (!el) return; el.querySelector(".kpi-foot").innerHTML = o.foot; el.classList.toggle("alert", !!o.alert); el.className = el.className.replace(/tone-\w+/, "tone-" + o.tone); });
    } else $("dash-stats").innerHTML = kpis.map(card).join("");
    countUp($("kv-ca"), t.today.ca, "F");
    countUp($("kv-ready"), t.ready);
    countUp($("kv-late"), t.late);
    countUp($("kv-due"), due.v, "F");
}

function drawRevenueChart(days) {
    const box = $("dash-chart");
    if (!box || !days) return;
    const max = Math.max(...days.map(d => d.ca), 1);
    const { top: nice, ticks } = niceTicks(max);
    // Marge gauche calculée sur l'étiquette la plus longue : rien ne déborde du cadre
    const labels = ticks.map(compact), padL = 14 + Math.max(...labels.map(l => l.length)) * 6.6;
    const W = Math.max(280, box.clientWidth), H = 220, padB = 26, padT = 24, padR = 6;
    const iw = W - padL - padR, ih = H - padB - padT, slot = iw / days.length, bw = Math.min(44, slot * .56);
    const y = v => padT + ih - v / nice * ih;
    let g = "";
    ticks.forEach((v, i) => {
        const yy = y(v);
        g += `<line class="gridline" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/><text class="axis" x="${padL - 8}" y="${yy + 4}" text-anchor="end">${labels[i]}</text>`;
    });
    const bars = days.map((d, i) => {
        const x = padL + slot * i + (slot - bw) / 2, hgt = Math.max(d.ca ? 3 : 0, ih * d.ca / nice), isToday = i === days.length - 1;
        const r = Math.min(8, bw / 2, hgt);
        const path = hgt ? `M${x},${padT + ih} V${padT + ih - hgt + r} Q${x},${padT + ih - hgt} ${x + r},${padT + ih - hgt} H${x + bw - r} Q${x + bw},${padT + ih - hgt} ${x + bw},${padT + ih - hgt + r} V${padT + ih} Z` : "";
        return `<path class="bar${isToday ? " today" : ""}" data-i="${i}" d="${path}" style="animation-delay:${i * 40}ms"/>
          ${isToday && d.ca ? `<text class="axis" x="${x + bw / 2}" y="${padT + ih - hgt - 8}" text-anchor="middle" style="fill:var(--ink);font-weight:700">${compact(d.ca)}</text>` : ""}
          <text class="axis" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" ${isToday ? 'style="fill:var(--ink);font-weight:700"' : ""}>${isToday ? "Auj." : esc(d.label)}</text>
          <rect class="hit" data-i="${i}" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${ih}"/>`;
    }).join("");
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chiffre d'affaires des 7 derniers jours"><defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent)"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:.35"/></linearGradient></defs>${g}${bars}</svg><div class="chart-tip" id="chart-tip"></div>`;
    const total = days.reduce((s, d) => s + d.ca, 0);
    $("dash-week-total").innerHTML = `Total : <b style="color:var(--ink)">${fmt(total)}</b>`;
    const tip = $("chart-tip"), svg = box.querySelector("svg");
    const show = i => {
        const d = days[i], x = padL + slot * i + slot / 2, hgt = ih * d.ca / nice;
        svg.querySelectorAll(".bar").forEach(b => b.classList.toggle("hl", +b.dataset.i === i));
        const dt = d.day ? new Date(d.day + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" }) : d.label;
        tip.innerHTML = `${esc(dt)}<b>${fmt(d.ca)}</b>`;
        tip.style.left = (x / W * 100) + "%";
        tip.style.top = (Math.max(padT, padT + ih - hgt) / H * box.clientHeight - 10) + "px";
        tip.classList.add("on");
    };
    svg.querySelectorAll(".hit").forEach(r => { r.addEventListener("pointerenter", () => show(+r.dataset.i)); r.addEventListener("click", () => show(+r.dataset.i)); });
    svg.addEventListener("pointerleave", () => { tip.classList.remove("on"); svg.querySelectorAll(".bar").forEach(b => b.classList.remove("hl")); });
}
window.addEventListener("resize", () => { if (currentPage === "dashboard" && LAST_STATS) drawRevenueChart(LAST_STATS.days); });

function renderPipeline(byStatus) {
    const m = Object.fromEntries(byStatus.map(r => [r.status, r.n]));
    const max = Math.max(1, ...ST_ORDER.map(([k]) => m[k] || 0));
    $("dash-pipe").innerHTML = ST_ORDER.map(([k, l], i) => `<button class="pipe-step" style="--c:var(--st-${k})" onclick="goOrders('${k}')">
        <div class="l"><i></i>${l}</div><div class="n">${fmtN(m[k] || 0)}</div>
        <span class="bar" style="width:${Math.round((m[k] || 0) / max * 100)}%;animation-delay:${i * 60}ms"></span></button>`).join("");
}

function renderPaidToday(rows) {
    const total = rows.reduce((s, r) => s + r.v, 0);
    const modes = [["Espèces", "var(--success)"], ["Mobile Money", "var(--warning)"]];
    rows.forEach(r => { if (!modes.some(m => m[0] === r.method)) modes.push([r.method, "var(--accent)"]); });
    $("dash-pay").innerHTML = `<div style="font-size:var(--fs-xl);font-weight:700;letter-spacing:-.02em;margin-bottom:var(--sp-4)" class="num">${fmt(total)}</div>
      <div class="split">${modes.map(([name, c], i) => {
        const r = rows.find(x => x.method === name) || { v: 0, n: 0 };
        return `<div class="split-row"><div class="lbl"><span>${esc(name)} <span class="muted">· ${r.n} paiement${r.n > 1 ? "s" : ""}</span></span><b>${fmt(r.v)}</b></div>
          <div class="split-track"><i style="--c:${c};width:${total ? Math.round(r.v / total * 100) : 0}%;animation-delay:${i * 80}ms"></i></div></div>`;
      }).join("")}</div>`;
}

function renderReady(rows, n) {
    $("dash-ready-n").innerHTML = n ? `<span class="badge badge-pret">${n}</span>` : "";
    $("dash-ready").innerHTML = rows.length ? `<div class="rows">${rows.map(r => `<button class="row" onclick="showOrder(${+r.id})">
        <span class="dot" style="background:var(--success-soft);color:var(--success)">${esc(initials(r.client_name))}</span>
        <span style="min-width:0"><div class="t">${esc(r.client_name)}</div><div class="s">${esc(r.code)} · déposée le ${esc(shortDate(r.day))}</div></span>
        <span class="r">${fmt(r.total)}</span></button>`).join("")}</div>`
        : `<div class="empty">${icon("box")}<div>Aucune commande prête en attente.</div></div>`;
}

async function loadLateAlerts() {
    const el = $("dash-alerts");
    try {
        const rows = await api("/api/late-orders");
        $("dash-late-n").innerHTML = rows.length ? `<span class="badge badge-annule">${rows.length}</span>` : "";
        if (!rows.length) { el.innerHTML = `<div class="empty">${icon("check")}<div>Aucune commande en retard.</div></div>`; return; }
        el.innerHTML = `<div class="rows">${rows.slice(0, 6).map(r => `<button class="row" onclick="showOrder(${+r.id})">
            <span class="dot" style="background:var(--danger-soft);color:var(--danger)">${+r.days_late}j</span>
            <span style="min-width:0"><div class="t">${esc(r.client_name)}</div><div class="s">${esc(r.code)} · ${esc(statusLabel(r.status))} · promis le ${esc(shortDate(r.promise_date))}</div></span>
            <span class="r">${icon("arrow")}</span></button>`).join("")}</div>
            ${rows.length > 6 ? `<button class="btn-ghost w-full" style="justify-content:center;margin-top:8px" onclick="goOrders('all')">Voir les ${rows.length} commandes en retard</button>` : ""}`;
    } catch (e) { el.innerHTML = ""; }
}


/* ══════ SECTION 6 : CATALOGUE (GRILLE COMMANDE) & PANIER ════════ */

function renderCatalogGrid() {
    const cats = {};
    CAT.filter(t => isIroningItem(t) === (SERVICE === "repassage")).forEach(t => { const c = t.category || 'Divers'; (cats[c] = cats[c] || []).push(t); });
    let html = SERVICE === "repassage" && !Object.keys(cats).length ? '<p class="pos-empty">Aucun article de repassage. Ajoutez-les dans le Catalogue (catégorie « Repassage »).</p>' : '';
    for (const [cat, items] of Object.entries(cats)) {
      html += `<div class="cat-group"><div class="cat-title">${esc(cat)}</div>
        <div class="cat-tiles">${items.map(t => `<button class="cat-tile" data-id="${t.id}" onclick="addToCart(${t.id})">
          <span class="cq" aria-hidden="true"></span>
          <span class="ci">${esc(t.icon)}</span>
          <span class="cn">${esc(t.name)}</span>
          <span class="cp">${SERVICE === "repassage" && !(unitPrice(t) > 0) ? "Prix à définir" : fmt(unitPrice(t))}${EXPRESS && t.price_express > 0 ? '<i class="xp">Express</i>' : ""}</span>
        </button>`).join("")}</div></div>`;
    }
    $("catalog-grid").innerHTML = html;
    $("o-express") && ($("o-express").checked = EXPRESS);
    if (CART.length) renderCart();
}

/* Lavage express : bascule tous les prix (catalogue + panier) sur le prix express.
   Un article sans prix express (0) garde son prix normal, comme côté serveur. */
let EXPRESS = false;
try { EXPRESS = sessionStorage.getItem("pp_express") === "1"; } catch (e) {}
const unitPrice = c => EXPRESS && c.price_express > 0 ? c.price_express : c.price;
function setExpress(on) {
    EXPRESS = !!on;
    try { sessionStorage.setItem("pp_express", EXPRESS ? "1" : "0"); } catch (e) {}
    $("o-express") && ($("o-express").checked = EXPRESS);
    $("p-neworder") && $("p-neworder").classList.toggle("is-express", EXPRESS);
    CART.forEach(it => { const c = CAT.find(x => x.id === it.id); if (c) it.price = unitPrice(c); });
    renderCatalogGrid();
    renderCart();
}

function addToCart(e) {
    var t, a = CAT.find(t => t.id === e);
    a && ((t = CART.find(t => t.id === e)) ? t.qty++ : CART.push({
        id: a.id,
        name: a.name,
        icon: a.icon,
        price: unitPrice(a),
        qty: 1
    }), SERVICE === "repassage" && /^D[ÉE]TACHAGE/i.test(a.name) && $("o-stained") && ($("o-stained").checked = !0), renderCart())
}

function renderCart() {
    try {
        sessionStorage.setItem("pp_cart", JSON.stringify(CART))
    } catch (t) {}
    const n = CART.reduce((a, t) => a + t.qty, 0);
    $("cart-section").classList.toggle("hidden", !CART.length);
    $("cart-empty") && $("cart-empty").classList.toggle("hidden", !!CART.length);
    $("cart-count") && ($("cart-count").innerHTML = (n ? n + (n > 1 ? " articles" : " article") : "") + (EXPRESS && "article" === orderType ? ' <span class="badge badge-xp">Express</span>' : ""));
    $("cart-body").innerHTML = CART.map((t, e) => `<tr>
    <td class="cart-n"><span class="ci">${esc(t.icon)}</span><span><b>${esc(t.name)}</b><small>${fmt(t.price)} l'unité</small></span></td>
    <td class="cart-q"><div class="stepper">
      <button onclick="cartQty(${e},-1)" aria-label="Retirer un">${icon("minus")}</button>
      <span>${t.qty}</span>
      <button onclick="cartQty(${e},1)" aria-label="Ajouter un">${icon("plus")}</button>
    </div></td>
    <td class="text-right cart-p">${fmt(t.price*t.qty)}</td>
    <td class="cart-x"><button onclick="cartRemove(${e})" aria-label="Supprimer la ligne">${icon("x")}</button></td>
  </tr>`).join("");
    document.querySelectorAll("#catalog-grid .cat-tile").forEach(b => {
        const it = CART.find(t => t.id === +b.dataset.id);
        b.classList.toggle("in", !!it);
        b.querySelector(".cq").textContent = it ? it.qty : "";
    });
    updateTotal()
}

function cartQty(t, e) {
    CART[t].qty = Math.max(1, CART[t].qty + e), renderCart()
}

function cartRemove(t) {
    CART.splice(t, 1), renderCart()
}

function getSubtotal() {
    var t, e;
    return "article" === orderType ? CART.reduce((t, e) => t + e.price * e.qty, 0) : (t = parseFloat($("o-weight")?.value) || 0, e = parseInt($("o-pkg")?.value) || 0, Math.round(t * e))
}

function updateTotal() {
    var t = getSubtotal(),
        e = parseInt($("o-discount")?.value) || 0;
    $("order-total").textContent = fmt(Math.max(0, t - e))
}

function setOrderType(a) {
    // « repassage » = commande par article, catalogue limité à la catégorie Repassage (voir ironing.js).
    const svc = "repassage" === a ? "repassage" : "nettoyage", tab = "repassage" === a ? 2 : "kilo" === a ? 1 : 0;
    "repassage" === a && (a = "article");
    if (svc !== SERVICE) setService(svc);
    orderType = a, $$("#order-type-tabs button").forEach((t, e) => t.classList.toggle("active", e === tab)), $("article-section").classList.toggle("hidden", "article" !== a), $("kilo-section").classList.toggle("hidden", "kilo" !== a), $("express-toggle") && $("express-toggle").classList.toggle("hidden", "kilo" === a), renderCart()
}

document.addEventListener("input", t => {
    ["o-weight", "o-pkg", "o-discount"].includes(t.target?.id) && updateTotal()
});

$("o-payment").addEventListener("change", t => {
    $("acompte-section").classList.toggle("hidden", "Crédit" !== t.target.value)
});
// Choix de l'impression après validation (bon, facture ou les deux), retenu sur ce poste.
$("o-print").value = localStorage.getItem("pp_print_choice") || "bon";
$("o-print").addEventListener("change", t => localStorage.setItem("pp_print_choice", t.target.value));


/* ══════ SECTION 7 : COMMANDE — CRÉATION & SOUMISSION ════════════ */

let searchTimer;

function searchClient(e) {
    clearTimeout(searchTimer), e.length < 2 ? $("client-suggest").innerHTML = "" : searchTimer = setTimeout(async () => {
        try {
            SEARCH_RESULTS = await api("/api/clients/search?q=" + encodeURIComponent(e));
            SEARCH_RESULTS.length ? $("client-suggest").innerHTML = '<div style="position:absolute;top:0;left:0;right:0;background:var(--bg2);border:1px solid var(--brd);border-radius:6px;box-shadow:var(--shadow);z-index:10;max-height:200px;overflow-y:auto">' + SEARCH_RESULTS.map((t,i) => `<div style="padding:10px;cursor:pointer;min-height:44px;display:flex;align-items:center;border-bottom:1px solid var(--brd)" onmouseover="this.style.background='var(--glass)'" onmouseout="this.style.background=''" onclick="pickClient(${i})">${esc(t.name)} <span style="color:var(--txt2);margin-left:8px">${esc(t.phone||"")}</span></div>`).join("") + "</div>" : $("client-suggest").innerHTML = ""
        } catch (t) {}
    }, 300)
}

function pickClient(i) {
    var t = SEARCH_RESULTS[i];
    if(t) $("o-client").value = t.name, $("o-phone").value = t.phone||"";
    $("client-suggest").innerHTML = ""
}

async function submitOrder() {
    var t = $("submit-order-btn");
    t.disabled = !0, t.innerHTML = '<span class="spinner"></span>';
    try {
        var e = {
                client: $("o-client").value,
                phone: $("o-phone").value,
                type: orderType,
                payment: $("o-payment").value,
                promise_date: $("o-promise").value,
                discount: parseInt($("o-discount")?.value) || 0,
                discount_reason: $("o-disc-reason")?.value || "",
                acompte: parseInt($("o-acompte")?.value) || 0,
                acompte_method: $("o-acompte-method")?.value || "Espèces",
                express: "article" === orderType && EXPRESS,
                // Facture demandée dès le dépôt : numéro FAC attribué même sans paiement.
                invoice: "bon" !== $("o-print").value,
                service: SERVICE,
                stained: "repassage" === SERVICE && !!$("o-stained")?.checked
            },
            a = ("article" === orderType ? e.items = CART.map(t => ({
                id: t.id,
                qty: t.qty
            })) : (e.weight = parseFloat($("o-weight").value), e.price_kg = parseInt($("o-pkg").value), e.kilo_items = $("o-kitems").value), await api("/api/orders", {
                method: "POST",
                body: JSON.stringify(e)
            }));
        toast("Commande " + a.code + " créée !", "ok"), CART = [], sessionStorage.removeItem("pp_cart"), EXPRESS && setExpress(false), renderCart(), $("o-client").value = "", $("o-phone").value = "", $("o-discount").value = "0", $("o-disc-reason").value = "", $("o-acompte").value = "0", $("o-stained") && ($("o-stained").checked = !1), "kilo" === orderType && ($("o-weight").value = "", $("o-kitems").value = ""), afterOrderPrint(a, $("o-print").value)
    } catch (t) {
        toast(t.message, "err")
    }
    t.disabled = !1, t.textContent = "Valider la commande"
}


/* ══════ SECTION 8 : REÇU / FACTURE & IMPRESSION ════════════════ */

// Après validation : la caissière choisit ce qu'elle imprime. « Bon + facture » ouvre
// le bon ; le bouton Facture du même écran sort la facture (même numéro FAC).
function afterOrderPrint(a, choice) {
    if ("facture" === choice && a.invoice_no) return showReceipt(a, "facture");
    if ("bon" !== choice && !a.invoice_no) toast("Hors ligne : la facture aura son numéro quand la connexion reviendra. Bon de dépôt affiché.", "warn");
    showReceipt(a, "depot", { justCreated: true });
}

// Facture établie à la demande, avant paiement complet (un seul numéro par commande).
async function makeInvoice(id) {
    try {
        const o = await api("/api/orders/" + id + "/invoice", { method: "POST" });
        showReceipt(o, "facture");
    } catch (e) {
        toast(e.message, "err");
    }
}

// Rendu, aperçu et impression : public/print.js (formats adaptés à l'Epson LQ-590).
// kind : "depot" (bon de dépôt) ou "facture". opts.duplicata : réimpression depuis l'historique.
function showReceipt(t, e, opts) {
    opts = opts || {};
    const isBon = "depot" === e, shop = S.shop_name || "PressingPro";
    let wa = "";
    if (isBon && t.phone && (t.portal_url || t.track_token)) {
        // Espace client : lien personnel permanent s'il existe, sinon le suivi de cette commande.
        const link = t.portal_url || location.origin + "/suivi/" + t.track_token;
        const intro = t.portal_url ? "Suivez toutes vos commandes dans votre espace client :" : "Suivez l'avancement ici :";
        const keep = t.portal_url && t.portal_link_new ? "\nGardez ce lien : il reste valable pour vos prochains dépôts.\n" : "";
        const msg = encodeURIComponent(`Bonjour ${t.client_name},\nVotre dépôt ${t.code} a été enregistré chez ${shop}.\n\n${intro}\n${link}\n${keep}\nMerci pour votre confiance !${appInvite()}`);
        wa = `<a href="https://wa.me/${waPhone(t.phone)}?text=${msg}" target="_blank" rel="noopener" onclick="markPortalSent(${+t.client_id || 0})" class="btn btn-sm" style="background:#25D366;border:none;display:inline-flex;align-items:center;gap:6px;text-decoration:none;color:#fff"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg> Envoyer sur WhatsApp</a>`;
    }
    // Commande déjà encaissée : sa facture existe, on peut la sortir tout de suite.
    if (isBon && t.invoice_no && t.id) wa += `<button class="btn-o btn-sm" onclick="printOrder(${+t.id},'facture')">${icon("receipt")} Facture ${esc(t.invoice_no)}</button>`;
    // Facture possible dès le dépôt, même sans paiement (décision du 05/12/2026).
    else if (isBon && t.id > 0 && t.kind !== "dette" && t.status !== "annule") wa += `<button class="btn-o btn-sm" onclick="makeInvoice(${+t.id})">${icon("receipt")} Établir la facture</button>`;
    const L = PRINT.layoutOf(S);
    PRINT.openDialog({
        kind: isBon ? "bon" : "facture",
        S,
        heading: isBon ? "🧾 Bon de dépôt " + t.code : "🧾 Facture " + (t.invoice_no || t.code),
        duplicata: !!opts.duplicata,
        extraActions: wa,
        autoPrint: isBon && opts.justCreated && L.auto_print_bon,
        build: (fmt, orient, duplicata) => isBon
            ? PRINT.bon(t, S, { fmt, orient, origin: location.origin })
            : PRINT.facture(t, S, { fmt, orient, duplicata })
    });
}

function printReceipt() {
    PRINT.last && PRINT.print(PRINT.last)
}


/* ══════ SECTION 9 : COMMANDES — LISTE & DÉTAIL ══════════════════ */

async function loadOrders() {
    syncOrderChips();
    var t = $("os-status").value,
        e = $("os-q").value;
    try {
        var a = await api(`/api/orders?status=${t}&q=${encodeURIComponent(e)}&page=` + ordersPage);
        $("orders-body").innerHTML = a.orders.map(t => `<tr style="cursor:pointer" onclick="showOrder(${t.id})">\n      <td><strong>${esc(t.code)}</strong>${t.service === "repassage" ? ' <span class="badge badge-iron">Repassage</span>' : ""}</td>\n      <td class="truncate">${esc(t.client_name)}</td>\n      <td class="text-right">${fmt(t.total)}</td>\n      <td class="text-right" style="color:${0<t.balance?"var(--err)":"var(--ok)"}">${0<t.balance?fmt(t.balance):"Soldé"}</td>\n      <td><span class="badge badge-${t.status}">${orderStepLabel(t)}</span></td>\n      <td style="white-space:nowrap">${frDay(t.day)}</td>\n      <td><button class="btn-o btn-sm">Voir</button></td>\n    </tr>`).join("") || '<tr><td colspan="7" class="text-center" style="padding:20px;color:var(--txt2)">Aucune commande</td></tr>', $("orders-pag").innerHTML = "", 1 < a.pages && (1 < ordersPage && ($("orders-pag").innerHTML += '<button class="btn-o btn-sm" onclick="ordersPage--;loadOrders()">← Préc</button>'), $("orders-pag").innerHTML += `<span style="padding:8px">${ordersPage}/${a.pages}</span>`, ordersPage < a.pages) && ($("orders-pag").innerHTML += '<button class="btn-o btn-sm" onclick="ordersPage++;loadOrders()">Suiv →</button>')
    } catch (t) {
        toast(t.message, "err")
    }
}

function statusLabel(t) {
    return {
        depose: "Déposé",
        traitement: "En traitement",
        pret: "Prêt",
        livre: "Livré",
        annule: "Annulé",
        detachage: "Détachage",
        repassage: "Repassage"
    } [t] || t
}

async function showOrder(t) {
    setRoute("commande-" + (+t));
    nav("order-detail"), $("order-detail-content").innerHTML = '<div class="loading"><span class="spinner"></span></div>';
    try {
        let a = await api("/api/orders/" + t);
        var e, o, i, n = a.items || [],
            r = {
                depose: ["traitement"],
                traitement: ["pret"],
                pret: ["livre"]
            } [a.status] || [],
            l = ["depose", "traitement", "pret"].includes(a.status),
            d = 0 < a.balance && "annule" !== a.status;
        let s = `<div class="card od">
      <div class="od-top">
        <button class="btn-o btn-sm" onclick="nav('orders')">← Retour</button>
        <h2>${esc(a.code)} ${a.service === "repassage" ? '<span class="badge badge-iron">Repassage</span> ' : ""}<span class="badge badge-${a.status}">${orderStepLabel(a)}</span></h2>
      </div>
      ${a.kind === "dette" ? `<p class="od-debt">📒 Dette antérieure reprise du cahier : elle se règle à la caisse mais ne compte pas dans le chiffre d'affaires.</p>` : a.status === "annule" ? "" : `<ol class="od-steps" style="grid-template-columns:repeat(${orderSteps(a).length},1fr)">${orderSteps(a).map((k, i, arr) => { const cur = arr.indexOf(orderStepKey(a)); return `<li class="${i < cur ? "done" : i === cur ? "cur" : ""}"><i></i><span>${statusLabel(k)}</span></li>`; }).join("")}</ol>`}
      ${a.service === "repassage" && a.stained ? '<p class="alert-box" style="margin:8px 0">Vêtements tachés : détachage avant repassage.</p>' : ""}
      <div class="od-facts">
        <div><span>Client</span><b>${esc(a.client_name)}</b>${a.phone ? `<small>${esc(a.phone)}</small>` : ""}</div>
        ${a.kind === "dette" ? `<div><span>Dette du</span><b>${frDay(a.day)}</b><small>saisie le ${new Date(a.created_at).toLocaleDateString("fr-FR")} par ${esc(a.created_by)}</small></div>
        <div><span>Note</span><b>${esc(a.debt_note || "—")}</b></div>` : `<div><span>Déposée le</span><b>${new Date(a.created_at).toLocaleDateString("fr-FR")}</b><small>${new Date(a.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</small></div>
        <div><span>Retrait prévu</span><b>${a.promise_date ? frDay(a.promise_date) : "—"}</b></div>`}
        <div><span>Paiement</span><b>${esc(a.payment_mode)}</b></div>
      </div>`;
        "article" === a.type && n.length ? (s += '<table><thead><tr><th>Article</th><th>Qté</th><th class="text-right">Prix</th></tr></thead><tbody>', n.forEach(t => {
            s += `<tr><td>${esc(t.icon||"")} ${esc(t.name)}</td><td>${t.qty}</td><td class="text-right">${fmt(t.price*t.qty)}</td></tr>`
        }), s += "</tbody></table>") : "kilo" === a.type && (s += `<p>${a.weight} kg × ${fmt(a.price_kg)}/kg${a.kilo_items?" — "+esc(a.kilo_items):""}</p>`), s += '<div class="od-sum"><div><span>Sous-total</span><b>' + fmt(a.subtotal) + '</b></div>', a.discount && (s += '<div><span>Remise' + (a.discount_reason ? " (" + esc(a.discount_reason) + ")" : "") + '</span><b>−' + fmt(a.discount) + '</b></div>'), s += `<div class="tot"><span>Total</span><b>${fmt(a.total)}</b></div><div><span>${0<a.balance?"Avance":"Payé"}</span><b>${fmt(a.paid_total)}</b></div><div class="${0<a.balance?"due":"ok"}"><span>Reste à payer</span><b>${0<a.balance?fmt(a.balance):"Soldé"}</b></div></div>`, a.payments && a.payments.length && (s += `<details class="mt-8"><summary>Paiements (${a.payments.length})</summary><table><thead><tr><th>Date</th><th>Montant</th><th>Mode</th><th>Par</th></tr></thead><tbody>`, a.payments.forEach(t => {
            s += `<tr><td>${new Date(t.created_at).toLocaleString("fr-FR")}${t.entered_at ? `<br><small style="color:var(--txt2)">saisi le ${new Date(t.entered_at).toLocaleString("fr-FR")}</small>` : ""}</td><td>${fmt(t.amount)}</td><td>${esc(t.method)}</td><td>${esc(t.created_by)}</td></tr>`
        }), s += "</tbody></table></details>"), a.status_history && a.status_history.length && (s += `<details class="mt-8"><summary>Historique des étapes (${a.status_history.length})</summary><table><thead><tr><th>Date</th><th>Transition</th><th>Par</th><th>Note</th></tr></thead><tbody>`, a.status_history.forEach(t => {
            s += `<tr><td>${new Date(t.changed_at).toLocaleString("fr-FR")}</td><td>${t.old_status?statusLabel(t.old_status)+" → ":""}${statusLabel(t.new_status)}</td><td>${esc(t.changed_by)}</td><td>${esc(t.note||"")}</td></tr>`
        }), s += "</tbody></table></details>"), s += '<div class="od-actions">', d && (s += `<button class="btn btn-ok btn-sm" onclick="showPayModal(${a.id},${a.balance})"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg> Encaisser</button>`), r.forEach(t => {
            var e = {
                traitement: a.service === "repassage" ? (a.stained ? "▶ Détachage" : "▶ Repassage") : "▶ Traitement",
                pret: "✅ Prêt",
                livre: "📦 Livrer"
            } [t] || t;
            a.service === "repassage" && "pret" === t && "detachage" === a.stage
              ? s += `<button class="btn btn-sm" onclick="advanceIroning(${a.id})">▶ Repassage</button>`
              : s += `<button class="btn btn-sm" onclick="changeStatus(${a.id},'${t}')">${e}</button>`
        }), "depose"===a.status&&hasPerm('orders.edit')&&(!a.invoice_no||"gerant"===U.role)&&(s+=`<button class="btn-o btn-sm" onclick="showEditOrderModal(${a.id})"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/></svg> Éditer</button>`), l && (s += `<button class="btn-o btn-sm btn-danger-ghost" onclick="changeStatus(${a.id},'annule')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg> Annuler</button>`), a.kind === "dette" && "annule" !== a.status && !a.paid_total && hasPerm("debts.create") && (s += `<button class="btn-o btn-sm btn-danger-ghost" onclick="cancelDebt(${a.id})">Annuler la dette</button>`), "annule" !== a.status && a.kind !== "dette" && (s += `<button class="btn-o btn-sm" onclick="printOrder(${a.id},'depot')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/></svg> Bon</button>`), !a.invoice_no && "annule" !== a.status && a.kind !== "dette" && (s += `<button class="btn-o btn-sm" onclick="makeInvoice(${a.id})">${icon("receipt")} Établir la facture</button>`), a.invoice_no && (s += `<button class="btn-o btn-sm" onclick="printOrder(${a.id},'facture')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/></svg> Facture</button>`), a.kind !== "dette" && (a.portal_url || a.track_token) && a.phone && (e = a.portal_url || location.origin + "/suivi/" + a.track_token, o = waPhone(a.phone), i = encodeURIComponent("Bonjour " + a.client_name + ",\n" + (a.portal_url ? "Suivez votre commande " + a.code + " et toutes vos commandes dans votre espace client :\n" : "Suivez votre commande " + a.code + " ici :\n") + e + appInvite()), s = s + `<a href="https://wa.me/${o}?text=${i}" target="_blank" rel="noopener" onclick="markPortalSent(${a.portal_url ? +a.client_id : 0})" class="btn btn-sm" style="background:#25D366;border:none;display:inline-flex;align-items:center;gap:6px;text-decoration:none;color:#fff"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg> WhatsApp</a>` + `<button class="btn-o btn-sm" onclick="navigator.clipboard.writeText('${e}');toast('Lien copié !','ok')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg> Copier lien suivi</button>`), s += "</div></div>", $("order-detail-content").innerHTML = s
    } catch (t) {
        toast(t.message, "err"), nav("orders")
    }
}

async function changeStatus(t, e) {
    var a = "annule" === e ? prompt("Motif d'annulation :") : null;
    if ("annule" !== e || null !== a) try {
        await api(`/api/orders/${t}/status`, {
            method: "PUT",
            body: JSON.stringify({
                status: e,
                note: a
            })
        }), toast("Statut mis à jour", "ok"), showOrder(t)
    } catch (t) {
        toast(t.message, "err")
    }
}

// Heure locale au format attendu par <input type="datetime-local">.
const localDT = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

function showPayModal(t, e) {
    showModal(`<h3>Encaisser un paiement</h3>\n    <div class="form-group"><label>Montant (max ${fmt(e)})</label><input id="pay-amt" type="number" min="1" max="${e}" value="${e}"></div>\n    <div class="form-group"><label>Mode</label><select id="pay-met"><option>Espèces</option><option>Mobile Money</option></select></div>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:.88rem;margin:4px 0 8px"><input type="checkbox" id="pay-late" style="width:auto;margin-top:3px" onchange="$('pay-late-box').classList.toggle('hidden',!this.checked)"> <span>Déjà payé pendant une coupure de courant<br><small style="color:var(--txt2)">« Payé comptant » tamponné sur la facture papier</small></span></label>
    <div id="pay-late-box" class="hidden"><div class="form-group"><label>Date et heure réelles du paiement</label><input id="pay-at" type="datetime-local" max="${localDT()}" min="${localDT(new Date(Date.now() - 7 * 864e5))}" value="${localDT()}"></div>
    <p style="font-size:.8rem;color:var(--txt2);margin:-4px 0 8px">Si la journée est déjà clôturée, ce paiement compte dans la prochaine clôture (signalé « saisi en retard »). Saisissez-le avant de clôturer la caisse.</p></div>\n    <div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>\n    <button class="btn btn-ok" onclick="doPay(${t})">Valider</button></div>`)
}

async function doPay(t) {
    try {
        const body = { amount: parseInt($("pay-amt").value), method: $("pay-met").value };
        if ($("pay-late")?.checked) {
            const d = new Date($("pay-at").value);
            if (isNaN(d)) return toast("Indiquez la date et l'heure du paiement", "err");
            body.paid_at = d.toISOString();
        }
        const r = await api(`/api/orders/${t}/pay`, { method: "POST", body: JSON.stringify(body) });
        (r && r.warnings || []).forEach(w => toast(w, "warn"));
        closeModal(), await showOrder(t);
        // Facture créée par le serveur au paiement : on la propose aussitôt (hors ligne, elle viendra à la synchronisation).
        const inv = await api("/api/orders/" + t).catch(() => null);
        inv && inv.invoice_no ? (toast("Paiement enregistré : facture " + inv.invoice_no + " prête", "ok"), showReceipt(inv, "facture")) : toast("Paiement enregistré", "ok")
    } catch (t) {
        toast(t.message, "err")
    }
}

async function printOrder(t, e, opts) {
    try {
        showReceipt(await api("/api/orders/" + t), e, opts)
    } catch (t) {
        toast(t.message, "err")
    }
}

/* ── P2.5 : Édition commande post-création ── */
let EDIT_CART = [], EDIT_ORDER_TYPE = "article", EDIT_CATALOG = [];

async function showEditOrderModal(orderId) {
    try {
        const o = await api("/api/orders/" + orderId);
        if (o.status !== "depose") return toast("Seules les commandes au statut déposé peuvent être modifiées", "err");

        EDIT_ORDER_TYPE = o.type;
        let html = `<h3>Modifier la commande ${esc(o.code)}</h3>`;
        html += `<p style="margin-bottom:12px"><strong>Client :</strong> ${esc(o.client_name)} | <strong>Type :</strong> ${o.type === "article" ? "Par article" : "Au kilo"}</p>`;

        if (o.type === "article") {
            // Load catalog for article editing
            const catalog = await api("/api/catalog");
            EDIT_CATALOG = catalog;
            const items = o.items || [];
            EDIT_CART = items.map(it => ({ id: it.id, name: it.name, icon: it.icon || "", price: it.price, qty: it.qty, express: it.express || false }));

            html += `<div style="margin-bottom:12px"><label><input type="checkbox" id="edit-express" ${EDIT_CART.length && EDIT_CART[0].express ? "checked" : ""} onchange="editRecalcExpress()"> Express</label></div>`;
            html += `<div id="edit-cart-list"></div>`;
            html += `<details style="margin:12px 0"><summary style="cursor:pointer;font-weight:600">➕ Ajouter un article</summary>`;
            html += `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin-top:8px">`;
            // /api/catalog ne renvoie que les articles actifs, sans champ « active » : filtrer dessus vidait la liste.
            catalog.filter(c => c.active !== false && isIroningItem(c) === (o.service === "repassage")).forEach(c => {
                html += `<button class="btn-o btn-sm" style="text-align:left" onclick="editAddItem(${+c.id})">${esc(c.icon||"")} ${esc(c.name)} — ${fmt(c.price)}</button>`;
            });
            html += `</div></details>`;
        } else {
            html += `<div class="form-group"><label>Poids (kg)</label><input id="edit-weight" type="number" step="0.01" min="0.01" value="${o.weight}" oninput="editRecalcKilo()"></div>`;
            html += `<div class="form-group"><label>Tarif au kg (FCFA)</label><input id="edit-pkg" type="number" min="1" value="${o.price_kg}" oninput="editRecalcKilo()"></div>`;
            html += `<div class="form-group"><label>Description du linge</label><textarea id="edit-kitems" rows="2" maxlength="2000">${esc(o.kilo_items || "")}</textarea></div>`;
        }

        html += `<div class="form-group"><label>Remise (FCFA)</label><input id="edit-discount" type="number" min="0" value="${o.discount || 0}" oninput="editRecalcTotal()"></div>`;
        html += `<div class="form-group" id="edit-disc-reason-wrap" style="display:${o.discount > 0 ? "" : "none"}"><label>Motif de la remise</label><input id="edit-disc-reason" value="${esc(o.discount_reason || "")}"></div>`;
        html += `<div class="form-group"><label>Date retrait prévue</label><input id="edit-promise" type="date" value="${esc(o.promise_date || "")}"></div>`;

        if (o.paid_total > 0) {
            html += `<p style="color:var(--warn);font-size:13px">⚠️ Paiements déjà effectués : <strong>${fmt(o.paid_total)}</strong> — le nouveau total ne peut pas être inférieur.</p>`;
        }

        html += `<div id="edit-total-display" style="font-size:18px;font-weight:700;margin:12px 0"></div>`;
        html += `<div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>`;
        html += `<button class="btn btn-ok" id="edit-submit-btn" onclick="submitEditOrder(${orderId})">Enregistrer</button></div>`;

        showModal(html);

        // After modal rendered, update totals
        if (o.type === "article") {
            renderEditCart();
        } else {
            editRecalcKilo();
        }
    } catch (e) {
        toast(e.message, "err");
    }
}

function renderEditCart() {
    let el = document.getElementById("edit-cart-list");
    if (!el) return;
    if (!EDIT_CART.length) {
        el.innerHTML = '<p style="color:var(--txt2)">Panier vide</p>';
        editRecalcTotal();
        return;
    }
    let h = '<table><thead><tr><th>Article</th><th>Qté</th><th class="text-right">Prix</th><th></th></tr></thead><tbody>';
    EDIT_CART.forEach((it, i) => {
        h += `<tr><td>${esc(it.icon)} ${esc(it.name)}</td>`;
        h += `<td style="display:flex;align-items:center;gap:4px">`;
        h += `<button class="btn-o btn-sm" onclick="editCartQty(${i},-1)">−</button>`;
        h += `<span style="min-width:24px;text-align:center">${it.qty}</span>`;
        h += `<button class="btn-o btn-sm" onclick="editCartQty(${i},1)">+</button></td>`;
        h += `<td class="text-right">${fmt(it.price * it.qty)}</td>`;
        h += `<td><button class="btn-d btn-sm" onclick="editCartRemove(${i})" aria-label="Supprimer"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg></button></td></tr>`;
    });
    h += '</tbody></table>';
    el.innerHTML = h;
    editRecalcTotal();
}

function editCartQty(idx, delta) {
    EDIT_CART[idx].qty = Math.max(1, EDIT_CART[idx].qty + delta);
    renderEditCart();
}

function editCartRemove(idx) {
    EDIT_CART.splice(idx, 1);
    renderEditCart();
}

// Les données du catalogue sont relues ici plutôt que passées dans l'attribut onclick :
// un nom contenant ' ou " cassait le code JavaScript de l'attribut.
function editAddItem(id) {
    const c = EDIT_CATALOG.find(x => x.id === id);
    if (!c) return;
    const name = c.name, icon = c.icon || "", price = c.price, priceExpress = c.price_express || 0;
    const isExpress = document.getElementById("edit-express")?.checked || false;
    const unitPrice = isExpress && priceExpress > 0 ? priceExpress : price;
    const existing = EDIT_CART.findIndex(it => it.id === id);
    if (existing >= 0) {
        EDIT_CART[existing].qty++;
        EDIT_CART[existing].price = unitPrice;
    } else {
        EDIT_CART.push({ id, name, icon, price: unitPrice, qty: 1, express: isExpress });
    }
    renderEditCart();
}

function editRecalcExpress() {
    // Re-fetch prices — for simplicity, just toggle flag. Full price update would need catalog reload
    // For now we mark the flag; the server will recalculate based on catalog at save time
    const isExpress = document.getElementById("edit-express")?.checked || false;
    EDIT_CART.forEach(it => { it.express = isExpress; });
    // We'd need to re-lookup prices from catalog. Let's do it via a re-open approach:
    // Actually the server recalculates prices from catalog on PUT, so we can just keep quantities
    renderEditCart();
}

function editRecalcKilo() {
    const w = parseFloat(document.getElementById("edit-weight")?.value) || 0;
    const p = parseInt(document.getElementById("edit-pkg")?.value) || 0;
    editRecalcTotal(Math.round(w * p));
}

function editRecalcTotal(forcedSubtotal) {
    let subtotal;
    if (forcedSubtotal !== undefined) {
        subtotal = forcedSubtotal;
    } else {
        subtotal = EDIT_CART.reduce((s, it) => s + it.price * it.qty, 0);
    }
    const disc = parseInt(document.getElementById("edit-discount")?.value) || 0;
    const total = Math.max(0, subtotal - disc);
    const el = document.getElementById("edit-total-display");
    if (el) el.textContent = "Total : " + fmt(total);
    // Show/hide discount reason
    const wrap = document.getElementById("edit-disc-reason-wrap");
    if (wrap) wrap.style.display = disc > 0 ? "" : "none";
}

async function submitEditOrder(orderId) {
    const btn = document.getElementById("edit-submit-btn");
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; }
    try {
        const body = {
            discount: parseInt(document.getElementById("edit-discount")?.value) || 0,
            discount_reason: document.getElementById("edit-disc-reason")?.value || "",
            promise_date: document.getElementById("edit-promise")?.value || ""
        };

        if (EDIT_ORDER_TYPE === "article") {
            if (!EDIT_CART.length) { toast("Le panier est vide", "err"); if(btn){btn.disabled=false;btn.textContent="💾 Enregistrer";} return; }
            body.items = EDIT_CART.map(it => ({ id: it.id, qty: it.qty }));
            body.express = document.getElementById("edit-express")?.checked || false;
        } else {
            body.weight = parseFloat(document.getElementById("edit-weight")?.value) || 0;
            body.price_kg = parseInt(document.getElementById("edit-pkg")?.value) || 0;
            body.kilo_items = document.getElementById("edit-kitems")?.value || "";
        }

        await api(`/api/orders/${orderId}`, {
            method: "PUT",
            body: JSON.stringify(body)
        });
        closeModal();
        toast("Commande modifiée", "ok");
        showOrder(orderId);
    } catch (e) {
        toast(e.message, "err");
        if (btn) { btn.disabled = false; btn.textContent = "💾 Enregistrer"; }
    }
}


/* ══════ SECTION 10 : CLIENTS ════════════════════════════════════ */
var CLIENTS_LIST = [];

async function loadClients() {
    const seq = CLIENT_DETAIL_SEQ;
    try {
        CLIENTS_LIST = await api("/api/clients");
        renderClientsTable();
        // Une fiche ouverte pendant le chargement de la liste reste affichée.
        if (seq !== CLIENT_DETAIL_SEQ) return;
        $("clients-list-card").style.display = "";
        $("client-detail-card").style.display = "none";
        // Show add-client button for superviseur/gerant only
        var btnAdd = $("btn-add-client");
        if (btnAdd) btnAdd.style.display = hasPerm('clients.create') ? "" : "none";
    } catch (t) {
        toast(t.message, "err")
    }
}

function newClientModal() {
    modal("Nouveau client",
        '<div class="form-group"><label>Nom *</label><input id="nc-name" class="w100" placeholder="Nom complet"></div>' +
        '<div class="form-group"><label>Téléphone</label><input id="nc-phone" class="w100" placeholder="Téléphone"></div>' +
        '<div class="form-group"><label>Email</label><input id="nc-email" class="w100" placeholder="Email"></div>' +
        '<div class="form-group"><label>Adresse</label><input id="nc-address" class="w100" placeholder="Adresse"></div>' +
        '<div class="form-group"><label>Notes</label><textarea id="nc-notes" class="w100" rows="3" placeholder="Notes"></textarea></div>',
        '<button class="btn" onclick="createClient()">Enregistrer</button>'
    );
}

async function createClient() {
    var name = ($("nc-name").value || "").trim();
    if (!name) return toast("Le nom est requis", "err");
    try {
        var c = await api("/api/clients", "POST", {
            name: name,
            phone: ($("nc-phone").value || "").trim(),
            email: ($("nc-email").value || "").trim(),
            address: ($("nc-address").value || "").trim(),
            notes: ($("nc-notes").value || "").trim()
        });
        closeModal();
        toast("Client créé : " + c.name, "ok");
        loadClients();
    } catch (t) {
        toast(t.message, "err");
    }
}

function renderClientsTable() {
    var search = ($("clients-search-input").value || "").toLowerCase();
    var dueOnly = $("clients-due-only").checked;
    var filtered = CLIENTS_LIST.filter(function(c) {
        if (dueOnly && c.due <= 0) return false;
        if (search && !(c.name||"").toLowerCase().includes(search) && !(c.phone||"").toLowerCase().includes(search)) return false;
        return true;
    });
    $("clients-body").innerHTML = filtered.map(function(t, idx) {
        return '<tr style="cursor:pointer" onclick="showClientDetail(' + t.id + ')">' +
            '<td><div class="cl-cell"><span class="avatar">' + esc(initials(t.name)) + '</span><b>' + esc(t.name) + '</b></div></td>' +
            '<td>' + esc(t.phone || "—") + '</td>' +
            '<td>' + t.n + '</td>' +
            '<td class="text-right">' + fmt(t.ca) + '</td>' +
            '<td class="text-right">' + (t.due > 0 ? '<span class="due">' + fmt(t.due) + '</span>' : '<span class="muted">—</span>') + '</td>' +
            (hasPerm('clients.edit') ? '<td><button class="btn-o btn-sm" onclick="event.stopPropagation();editClientModal(' + t.id + ')" aria-label="Modifier"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/></svg></button></td>' : '<td></td>') +
            '</tr>';
    }).join("") || '<tr><td colspan="6" class="text-center">Aucun client</td></tr>';
}

function filterClientsTable() { renderClientsTable(); }

function backToClientsList() {
    $("clients-list-card").style.display = "";
    $("client-detail-card").style.display = "none";
}

async function showClientDetail(id) {
    CLIENT_DETAIL_SEQ++;
    try {
        var c = await api("/api/clients/" + id);
        $("clients-list-card").style.display = "none";
        $("client-detail-card").style.display = "";
        $("client-detail-title").textContent = c.name;

        var statsHtml = '<div class="cl-head">' +
            '<div class="avatar cl-av">' + esc(initials(c.name)) + '</div>' +
            '<div class="cl-id"><div class="cl-name">' + esc(c.name) + '</div><div class="cl-meta">' +
            [c.phone, c.email, c.address].filter(Boolean).map(esc).join(' · ') + '</div>' +
            (c.notes ? '<div class="cl-notes">' + esc(c.notes) + '</div>' : '') + '</div>' +
            '<div class="cl-actions">' +
            (hasPerm('clients.edit') ? '<button class="btn btn-sm" onclick="editClientModal(' + c.id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/></svg> Modifier</button>' : '') +
            (c.due > 0 && hasPerm('payments.create') ? '<button class="btn btn-ok btn-sm" onclick="quickPayment(' + (+c.id) + ',\'client\')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg> Encaisser</button>' : '') +
            (hasPerm('debts.create') ? '<button class="btn-o btn-sm" onclick="showDebtEntry(' + c.id + ')">📒 Dette antérieure</button>' : '') +
            '<button class="btn-o btn-sm" onclick="showRecapDialog(' + c.id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/></svg> Récapitulatif</button></div>' +
            '</div></div>' +
            '<div class="rp-kpis cl-kpis">' +
            '<div class="stat-card"><div class="lbl">Commandes</div><div class="val">' + c.total_orders + '</div></div>' +
            '<div class="stat-card"><div class="lbl">Chiffre d\'affaires</div><div class="val">' + fmt(c.ca) + '</div></div>' +
            '<div class="stat-card ' + (c.due > 0 ? 'neg' : 'pos') + '"><div class="lbl">Reste à payer</div><div class="val">' + (c.due > 0 ? fmt(c.due) : 'Rien') + '</div>' +
            (c.prior_due > 0 ? '<div class="sub">dont dettes antérieures ' + fmt(c.prior_due) + '</div>' : '') + '</div>' +
            '</div>';

        var infoHtml = (c.phone ? '<div class="cl-portal">' + portalLinkButtons(c.id) + '</div>' : '');

        var ordersHtml = '<h3 class="mt-16">Historique des commandes</h3>';
        if (c.orders && c.orders.length > 0) {
            ordersHtml += '<div style="overflow-x:auto"><table><thead><tr><th>Code</th><th>Date</th><th>Type</th><th>Statut</th><th class="text-right">Total</th><th class="text-right">Payé</th><th class="text-right">Solde</th></tr></thead><tbody>';
            ordersHtml += c.orders.map(function(o) {
                var statusClass = 'badge-' + o.status;
                var stLabel = statusLabel(o.status);
                return '<tr style="cursor:pointer" onclick="showOrder(' + o.id + ')">' +
                    '<td><b>' + esc(o.code) + '</b></td>' +
                    '<td>' + frDay(o.day) + '</td>' +
                    '<td>' + (o.kind === 'dette' ? '📒 Dette antérieure' + (o.debt_note ? '<div class="muted" style="font-size:.78rem">' + esc(o.debt_note) + '</div>' : '') : o.type === 'kilo' ? 'Au kilo' : 'Par article') + '</td>' +
                    '<td><span class="badge ' + statusClass + '">' + stLabel + '</span></td>' +
                    '<td class="text-right">' + fmt(o.total) + '</td>' +
                    '<td class="text-right">' + fmt(o.paid) + '</td>' +
                    '<td class="text-right" style="color:' + (o.balance > 0 ? "var(--danger);font-weight:700" : "var(--ink-3)") + '">' + (o.balance > 0 ? fmt(o.balance) : "Soldé") + '</td>' +
                    '</tr>';
            }).join("");
            ordersHtml += '</tbody></table></div>';
        } else {
            ordersHtml += '<p style="color:var(--txt2);text-align:center;padding:20px">Aucune commande</p>';
        }

        $("client-detail-content").innerHTML = statsHtml + infoHtml + ordersHtml;
    } catch (t) {
        toast(t.message, "err")
    }
}

async function editClientModal(id) {
    try {
        var c = await api("/api/clients/" + id);
        showModal(
            '<h3>Modifier le client</h3>' +
            '<div class="form-group"><label>Nom *</label><input id="edit-cl-name" value="' + esc(c.name) + '"></div>' +
            '<div class="form-group"><label>Téléphone</label><input id="edit-cl-phone" value="' + esc(c.phone || "") + '"></div>' +
            '<div class="form-group"><label>Email</label><input id="edit-cl-email" type="email" value="' + esc(c.email || "") + '"></div>' +
            '<div class="form-group"><label>Adresse</label><input id="edit-cl-address" value="' + esc(c.address || "") + '"></div>' +
            '<div class="form-group"><label>Notes</label><textarea id="edit-cl-notes" rows="3" style="width:100%;padding:8px;border:1px solid var(--brd);border-radius:8px;background:var(--glass);color:var(--txt)">' + esc(c.notes || "") + '</textarea></div>' +
            '<div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>' +
            '<button class="btn" onclick="saveClient(' + id + ')">Enregistrer</button></div>'
        );
    } catch(t) {
        toast(t.message, "err");
    }
}

async function saveClient(id) {
    var data = {
        name: $("edit-cl-name").value,
        phone: $("edit-cl-phone").value,
        email: $("edit-cl-email").value,
        address: $("edit-cl-address").value,
        notes: $("edit-cl-notes").value
    };
    if (!data.name.trim()) return toast("Le nom est requis", "err");
    try {
        await api("/api/clients/" + id, { method: "PUT", body: JSON.stringify(data) });
        closeModal();
        toast("Client modifié", "ok");
        // Dans l'ordre : loadClients() réaffiche la liste et masque la fiche ;
        // lancés en parallèle, la liste pouvait arriver après la fiche et la cacher.
        await loadClients();
        await showClientDetail(id);
    } catch(t) {
        toast(t.message, "err");
    }
}


/* ══════ SECTION 10b : CRÉANCES ═════════════════════════════════ */

async function loadCreances() {
    try {
        var data = await api("/api/creances");
        $("debt-entry-btn").style.display = hasPerm("debts.create") ? "" : "none";
        $("creances-summary").textContent = data.count + " client" + (data.count > 1 ? "s" : "") + " · Total dû : " + fmt(data.total_due) +
            (data.prior_due ? " (dont dettes antérieures : " + fmt(data.prior_due) + ")" : "");
        $("creances-body").innerHTML = data.clients.map(function(c) {
            return '<tr>' +
                '<td><a href="#" onclick="openClientFile(' + c.id + ');return false">' + esc(c.name) + '</a></td>' +
                '<td>' + esc(c.phone || '-') + '</td>' +
                '<td class="text-right">' + c.unpaid_orders + '</td>' +
                '<td class="text-right">' + fmt(c.total) + '</td>' +
                '<td class="text-right">' + fmt(c.paid) + '</td>' +
                '<td class="text-right" style="color:var(--warn);font-weight:600">' + fmt(c.due) +
                (c.prior_due ? '<div class="muted" style="font-weight:400;font-size:.78rem">dont cahier ' + fmt(c.prior_due) + '</div>' : '') + '</td>' +
                (hasPerm('payments.create') ? '<td><button class="btn btn-sm" onclick="quickPayment(' + (+c.id) + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg> Encaisser</button></td>' : '<td></td>') +
                '</tr>';
        }).join("") || '<tr><td colspan="7" class="text-center" style="padding:20px;color:var(--txt2)">Aucune créance</td></tr>';
    } catch(t) {
        toast(t.message, "err");
    }
}

function openClientFile(id) {
    nav('clients');
    setTimeout(function() { showClientDetail(id); }, 300);
}

/* Encaissement d'un client : le montant est réparti par le serveur sur ses
   impayés, du plus ancien au plus récent (dettes du cahier comprises). */
async function quickPayment(clientId, after) {
    try {
        var c = await api("/api/clients/" + clientId);
        if (!(c.due > 0)) return toast("Ce client ne doit rien", "ok");
        QP_AFTER = after || null;
        showModal('<h3>Encaisser — ' + esc(c.name) + '</h3>' +
            '<p style="margin-bottom:12px">Reste à payer : <strong style="color:var(--warn)">' + fmt(c.due) + '</strong>' +
            (c.prior_due ? '<br><small class="muted">dont dettes antérieures (cahier) : ' + fmt(c.prior_due) + '</small>' : '') + '</p>' +
            '<div class="form-group"><label>Montant reçu</label><input id="qp-amount" type="number" inputmode="numeric" value="' + c.due + '" min="1" max="' + c.due + '"></div>' +
            '<div class="form-group"><label>Mode</label><select id="qp-method"><option>Espèces</option><option>Mobile Money</option></select></div>' +
            '<p class="muted" style="font-size:.82rem">Le montant solde d\'abord les dettes et commandes les plus anciennes.</p>' +
            '<div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>' +
            '<button class="btn btn-ok" id="qp-submit" onclick="submitQuickPayment(' + clientId + ')">Valider le paiement</button></div>');
    } catch (t) {
        toast(t.message, "err");
    }
}
let QP_AFTER = null;

async function submitQuickPayment(clientId) {
    var amount = parseInt($("qp-amount").value);
    if (!amount || amount <= 0) return toast("Montant invalide", "err");
    var btn = $("qp-submit");
    if (btn) btn.disabled = true;
    try {
        var r = await api("/api/clients/" + clientId + "/pay", { method: "POST", body: JSON.stringify({ amount: amount, method: $("qp-method").value }) });
        closeModal();
        toast("Paiement de " + fmt(r.amount) + " enregistré (" + r.applied.length + " ligne" + (r.applied.length > 1 ? "s" : "") + " soldée" + (r.applied.length > 1 ? "s" : "") + " ou réduite" + (r.applied.length > 1 ? "s" : "") + ")", "ok");
        if (QP_AFTER === "client") showClientDetail(clientId); else loadCreances();
        // Commande encaissée = facture émise : on l'ouvre quand une seule commande est réglée.
        var billed = r.applied.filter(function(x) { return x.invoice_no; });
        if (billed.length === 1) printOrder(billed[0].order_id, "facture");
    } catch(t) {
        if (btn) btn.disabled = false;
        toast(t.message, "err");
    }
}

/* ══════ Dettes antérieures (cahiers papier) ══════════════════════
   Saisie rapide : une ligne par dette notée dans le cahier. Entrée passe au
   champ suivant et ajoute une ligne à la fin ; on peut aussi coller un bloc
   copié d'Excel ou d'un bloc-notes (Nom ; Téléphone ; Montant ; Date ; Note). */
let DEBT_CLIENTS = [], DEBT_FIXED = null;

function debtToday() { return new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }

function debtRowHtml(l) {
    l = l || {};
    var fixed = !!DEBT_FIXED;
    return '<tr class="debt-row">' +
        '<td class="debt-n"></td>' +
        '<td><input class="d-name" list="debt-clients" placeholder="Nom du client" value="' + esc(l.name || '') + '"' + (fixed ? ' disabled' : '') + ' oninput="debtFillPhone(this)"></td>' +
        '<td><input class="d-phone" inputmode="tel" placeholder="6xx xx xx xx" value="' + esc(l.phone || '') + '"' + (fixed ? ' disabled' : '') + '></td>' +
        '<td><input class="d-amount" type="number" inputmode="numeric" min="1" placeholder="Montant" value="' + esc(l.amount || '') + '" oninput="debtTotal()"></td>' +
        '<td><input class="d-date" type="date" max="' + debtToday() + '" value="' + esc(l.date || '') + '"></td>' +
        '<td><input class="d-note" placeholder="Note (facultatif)" value="' + esc(l.note || '') + '"></td>' +
        '<td>' + (fixed ? '' : '<button class="btn-o btn-sm" title="Retirer la ligne" onclick="debtRemove(this)">✕</button>') + '</td>' +
        '</tr>';
}

async function showDebtEntry(clientId) {
    DEBT_FIXED = null;
    try {
        if (clientId) {
            var c = await api("/api/clients/" + clientId);
            DEBT_FIXED = { id: c.id, name: c.name, phone: c.phone || '' };
        } else if (hasPerm('clients.view')) {
            DEBT_CLIENTS = await api("/api/clients");
        }
    } catch (t) { return toast(t.message, "err"); }
    var f = DEBT_FIXED;
    showModal('<div class="debt-entry"><h3>📒 Dettes antérieures' + (f ? ' — ' + esc(f.name) : ' — saisie du cahier') + '</h3>' +
        '<p class="muted" style="font-size:.85rem;margin-bottom:10px">Montants dus <b>avant</b> l\'application. Ils s\'ajoutent au reste à payer du client, se règlent à la caisse, mais ne comptent pas dans le chiffre d\'affaires.' +
        (f ? '' : ' Entrée = champ suivant. Un client déjà connu est reconnu par son nom et son téléphone.') + '</p>' +
        '<datalist id="debt-clients">' + (f ? '' : DEBT_CLIENTS.map(function(c) { return '<option value="' + esc(c.name) + '">' + esc(c.phone || '') + '</option>'; }).join('')) + '</datalist>' +
        '<div class="form-group"><label>Date par défaut (si la ligne n\'en a pas)</label><input id="debt-default-date" type="date" max="' + debtToday() + '" value="' + debtToday() + '" style="max-width:200px"></div>' +
        '<div style="overflow-x:auto"><table class="debt-table"><thead><tr><th>#</th><th>Client</th><th>Téléphone</th><th>Montant (F)</th><th>Date</th><th>Note</th><th></th></tr></thead>' +
        '<tbody id="debt-rows">' + debtRowHtml(f ? { name: f.name, phone: f.phone } : null) + '</tbody></table></div>' +
        (f ? '' : '<div class="flex" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn-o btn-sm" onclick="debtAddRow(true)">+ Ajouter une ligne</button>' +
        '<button class="btn-o btn-sm" onclick="debtTogglePaste()">📋 Coller depuis Excel / texte</button></div>' +
        '<div id="debt-paste" hidden style="margin-top:8px"><textarea id="debt-paste-text" rows="5" style="width:100%" placeholder="Une dette par ligne : Nom ; Téléphone ; Montant ; Date (JJ/MM/AAAA) ; Note\nEx. : Mballa Paul ; 677 12 34 56 ; 4500 ; 12/10/2026 ; 2 costumes"></textarea>' +
        '<button class="btn btn-sm" style="margin-top:6px" onclick="debtImportPaste()">Ajouter ces lignes</button></div>') +
        '<div id="debt-errors" class="debt-errors"></div>' +
        '<div class="actions" style="align-items:center"><span id="debt-total" class="muted" style="margin-right:auto"></span><button class="btn-o" onclick="closeModal()">Annuler</button>' +
        '<button class="btn btn-ok" id="debt-save" onclick="saveDebts()">Enregistrer</button></div></div>');
    debtNumber();
    var tb = $("debt-rows");
    tb.addEventListener("keydown", debtKey);
    var first = tb.querySelector(f ? ".d-amount" : ".d-name");
    first && first.focus();
}

function debtFillPhone(inp) {
    var tr = inp.closest("tr"), ph = tr.querySelector(".d-phone");
    var m = DEBT_CLIENTS.filter(function(c) { return c.name.toLowerCase() === inp.value.trim().toLowerCase(); });
    if (m.length === 1 && !ph.value) ph.value = m[0].phone || "";
}

function debtNumber() {
    document.querySelectorAll("#debt-rows .debt-row").forEach(function(tr, i) { tr.querySelector(".debt-n").textContent = i + 1; });
    debtTotal();
}

function debtTotal() {
    var n = 0, t = 0;
    document.querySelectorAll("#debt-rows .d-amount").forEach(function(i) { var v = parseInt(i.value); if (v > 0) { n++; t += v; } });
    var el = $("debt-total");
    if (el) el.textContent = n ? n + " dette" + (n > 1 ? "s" : "") + " · " + fmt(t) : "";
}

function debtAddRow(focus, l) {
    $("debt-rows").insertAdjacentHTML("beforeend", debtRowHtml(l));
    debtNumber();
    if (focus) { var rows = document.querySelectorAll("#debt-rows .debt-row"); rows[rows.length - 1].querySelector(".d-name").focus(); }
}

function debtRemove(btn) {
    btn.closest("tr").remove();
    if (!document.querySelector("#debt-rows .debt-row")) debtAddRow(true);
    debtNumber();
}

function debtKey(e) {
    if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
    e.preventDefault();
    var inputs = Array.from(document.querySelectorAll("#debt-rows input:not([disabled])"));
    var i = inputs.indexOf(e.target);
    if (i < inputs.length - 1) return inputs[i + 1].focus();
    if (DEBT_FIXED) return saveDebts();
    debtAddRow(true);
}

function debtTogglePaste() { var p = $("debt-paste"); p.hidden = !p.hidden; if (!p.hidden) $("debt-paste-text").focus(); }

/* JJ/MM/AAAA, JJ-MM-AA, AAAA-MM-JJ → AAAA-MM-JJ ; sinon chaîne vide. */
function debtParseDate(s) {
    s = String(s || "").trim();
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0");
    m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/);
    if (m) return (m[3].length === 2 ? "20" + m[3] : m[3]) + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
    return "";
}

function debtImportPaste() {
    var lines = $("debt-paste-text").value.split(/\r?\n/).map(function(l) { return l.trim(); }).filter(Boolean);
    var added = 0;
    // Retire les lignes vides laissées à l'ouverture.
    document.querySelectorAll("#debt-rows .debt-row").forEach(function(tr) {
        if (!tr.querySelector(".d-name").value && !tr.querySelector(".d-amount").value) tr.remove();
    });
    lines.forEach(function(l) {
        var p = l.split(/\t|;/).map(function(x) { return x.trim(); });
        if (p.length < 2) return;
        // « Nom ; Montant » sans téléphone : le 2e champ est le montant.
        if (p.length === 2 || (p.length >= 3 && !/\d{6,}/.test(p[1].replace(/\D/g, "")) && /^\d[\d\s.]*$/.test(p[1]))) p.splice(1, 0, "");
        debtAddRow(false, { name: p[0], phone: p[1], amount: String(p[2] || "").replace(/[^\d]/g, ""), date: debtParseDate(p[3]), note: p.slice(4).join(" ; ") });
        added++;
    });
    if (!document.querySelector("#debt-rows .debt-row")) debtAddRow(false);
    debtNumber();
    $("debt-paste-text").value = "";
    $("debt-paste").hidden = true;
    toast(added + " ligne" + (added > 1 ? "s" : "") + " ajoutée" + (added > 1 ? "s" : "") + " : vérifiez puis enregistrez", "ok");
}

async function saveDebts() {
    var def = $("debt-default-date").value;
    var rows = Array.from(document.querySelectorAll("#debt-rows .debt-row"));
    rows.forEach(function(tr) { tr.classList.remove("debt-bad"); });
    var lines = [], map = [];
    rows.forEach(function(tr, i) {
        var g = function(c) { return tr.querySelector(c).value.trim(); };
        if (!DEBT_FIXED && !g(".d-name") && !g(".d-amount")) return; // ligne vide ignorée
        lines.push({ client_id: DEBT_FIXED ? DEBT_FIXED.id : undefined, name: g(".d-name"), phone: g(".d-phone"),
            amount: g(".d-amount"), date: g(".d-date") || def, note: g(".d-note") });
        map.push(i);
    });
    if (!lines.length) return toast("Aucune dette à enregistrer", "err");
    var btn = $("debt-save");
    btn.disabled = true;
    try {
        var r = await fetch("/api/debts", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ lines: lines }) });
        var body = await r.json().catch(function() { return {}; });
        if (!r.ok) {
            btn.disabled = false;
            if (body.errors) {
                $("debt-errors").innerHTML = body.errors.map(function(e) {
                    var tr = rows[map[e.line - 1]];
                    tr && tr.classList.add("debt-bad");
                    return '<div>Ligne ' + (map[e.line - 1] + 1) + ' : ' + esc(e.error) + '</div>';
                }).join("");
            }
            return toast(body.error || "Erreur", "err");
        }
        // Requête directe (pour lire la liste des lignes en erreur) : on vide
        // aussi la copie locale des écrans, comme api() après une saisie.
        LIVE.clear(), SWR_PAUSE = Date.now() + 15e3;
        closeModal();
        toast(r.status === 200 ? body.count + " dette" + (body.count > 1 ? "s" : "") + " enregistrée" + (body.count > 1 ? "s" : "") + " · " + fmt(body.total) : "Enregistré", "ok");
        if (DEBT_FIXED) showClientDetail(DEBT_FIXED.id); else loadCreances();
    } catch (t) {
        btn.disabled = false;
        toast(t.message, "err");
    }
}

async function cancelDebt(id) {
    var reason = prompt("Motif de l'annulation de cette dette (ex. : erreur de saisie) :");
    if (reason === null) return;
    if (!reason.trim()) return toast("Motif obligatoire", "err");
    try {
        await api("/api/debts/" + id, { method: "DELETE", body: JSON.stringify({ reason: reason }) });
        toast("Dette annulée", "ok");
        showOrder(id);
    } catch (t) {
        toast(t.message, "err");
    } finally { if (btn) btn.disabled = false; }
}

/* ══════ SECTION 11 : CATALOGUE — ADMINISTRATION CRUD ════════════ */

async function loadCatalogAdmin() {
    try {
        CAT = await api("/api/catalog");
        $("catalog-body").innerHTML = CAT.map(t => `<tr>
      <td style="font-size:1.3rem">${esc(t.icon)}</td><td>${esc(t.name)}</td>
      <td>${esc(t.category||'Divers')}</td><td class="text-right">${fmt(t.price)}</td>
      <td class="text-right">${fmt(t.price_express||0)}</td>
      <td><button class="btn-o btn-sm" onclick="editCatalogItem(${t.id})" aria-label="Modifier"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/></svg></button>
      <button class="btn-o btn-sm" onclick="showPriceHistory(${t.id})" title="Historique prix" aria-label="Historique des prix"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 17 6-6 4 4 8-8M15 7h6v6"/></svg></button>
      <button class="btn-sm" style="background:none;color:var(--err)" onclick="deleteCatalogItem(${t.id})" aria-label="Supprimer"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg></button></td>
    </tr>`).join("")
    } catch (t) {
        toast(t.message, "err")
    }
}

function showCatalogModal(t, e, a, s, cat, pe) {
    const cats = [...new Set(CAT.map(c => c.category || 'Divers'))].sort();
    const catOptions = cats.map(c => `<option value="${esc(c)}" ${c===(cat||'Divers')?'selected':''}>${esc(c)}</option>`).join('');
    showModal(`<h3>${t?"Modifier":"Ajouter"} un article</h3>
    <div class="form-group"><label>Nom</label><input id="cat-name" value="${esc(e||"")}"></div>
    <div class="grid2"><div class="form-group"><label>Prix normal (FCFA)</label><input id="cat-price" type="number" value="${a||""}"></div>
    <div class="form-group"><label>Prix express (FCFA)</label><input id="cat-price-express" type="number" value="${pe||0}"></div></div>
    <div class="grid2"><div class="form-group"><label>Ic&#244;ne</label><input id="cat-icon" value="${esc(s||"🧺")}" maxlength="4"></div>
    <div class="form-group"><label>Cat&#233;gorie</label>
      <div style="display:flex;gap:8px"><select id="cat-category" style="flex:1">${catOptions}<option value="__new">+ Nouvelle...</option></select>
      <input id="cat-category-new" placeholder="Nouvelle cat&#233;gorie" style="flex:1;display:none"></div></div></div>
    <div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>
    <button class="btn" onclick="saveCatalogItem(${t||0})">Enregistrer</button></div>`);
    $('cat-category').onchange = function() {
      $('cat-category-new').style.display = this.value === '__new' ? '' : 'none';
    };
}

function editCatalogItem(id) {
    var t = CAT.find(c => c.id === id);
    if(t) showCatalogModal(t.id, t.name, t.price, t.icon, t.category, t.price_express || 0)
}

async function saveCatalogItem(t) {
    const selCat = $("cat-category").value;
    var e = {
        name: $("cat-name").value,
        price: parseInt($("cat-price").value),
        price_express: parseInt($("cat-price-express").value) || 0,
        icon: $("cat-icon").value,
        category: selCat === '__new' ? ($("cat-category-new").value.trim() || 'Divers') : selCat
    };
    try {
        t ? await api("/api/catalog/" + t, {
            method: "PUT",
            body: JSON.stringify(e)
        }) : await api("/api/catalog", {
            method: "POST",
            body: JSON.stringify(e)
        }), closeModal(), toast("Article enregistré", "ok");
        var a = await api("/api/catalog");
        CAT = a, renderCatalogGrid(), loadCatalogAdmin()
    } catch (t) {
        toast(t.message, "err")
    }
}

async function deleteCatalogItem(t) {
    if (confirm("Supprimer cet article ?")) try {
        await api("/api/catalog/" + t, {
            method: "DELETE"
        });
        var e = await api("/api/catalog");
        CAT = e, renderCatalogGrid(), loadCatalogAdmin(), toast("Article supprimé", "ok")
    } catch (t) {
        toast(t.message, "err")
    }
}


// P3.1 — Price history display
async function showPriceHistory(id) {
    var item = CAT.find(c => c.id === id);
    var name = item ? esc(item.name) : 'Article #' + id;
    try {
        var rows = await api("/api/catalog/" + id + "/price-history");
        var html = '<h3>Historique des prix — ' + name + '</h3>';
        if (!rows.length) {
            html += '<p style="text-align:center;opacity:.75;padding:20px 0">Aucun changement de prix enregistré</p>';
        } else {
            html += '<table class="table" style="font-size:.85rem"><thead><tr><th>Date</th><th>Ancien prix</th><th>Nouveau prix</th><th>Modifié par</th></tr></thead><tbody>';
            rows.forEach(function(r) {
                var d = new Date(r.changed_at);
                var dateStr = d.toLocaleDateString('fr-FR') + ' ' + d.toLocaleTimeString('fr-FR', {hour:'2-digit',minute:'2-digit'});
                var oldP = fmt(r.old_price);
                var newP = fmt(r.new_price);
                var diff = r.new_price - r.old_price;
                var diffClass = diff > 0 ? 'color:var(--err)' : 'color:var(--ok)';
                var diffStr = diff > 0 ? '+' + fmt(diff) : fmt(diff);
                html += '<tr><td>' + esc(dateStr) + '</td><td class="text-right">' + oldP + '</td><td class="text-right">' + newP + ' <small style="' + diffClass + '">(' + diffStr + ')</small></td><td>' + esc(r.changed_by_name || '—') + '</td></tr>';
                // Show express price change if different
                if (r.old_price_express !== r.new_price_express) {
                    var diffE = r.new_price_express - r.old_price_express;
                    var diffEClass = diffE > 0 ? 'color:var(--err)' : 'color:var(--ok)';
                    var diffEStr = diffE > 0 ? '+' + fmt(diffE) : fmt(diffE);
                    html += '<tr style="opacity:.8"><td><small>↳ Express</small></td><td class="text-right"><small>' + fmt(r.old_price_express) + '</small></td><td class="text-right"><small>' + fmt(r.new_price_express) + ' <span style="' + diffEClass + '">(' + diffEStr + ')</span></small></td><td></td></tr>';
                }
            });
            html += '</tbody></table>';
        }
        html += '<div class="actions" style="margin-top:12px"><button class="btn-o" onclick="closeModal()">Fermer</button></div>';
        showModal(html);
    } catch(e) {
        toast(e.message, "err");
    }
}

/* ══════ SECTION 12 : PARAMÈTRES ═════════════════════════════════ */

function loadSettings() {
    $("s-name").value = S.shop_name || "", $("s-addr").value = S.shop_address || "", $("s-phone").value = S.shop_phone || "", $("s-niu").value = S.shop_niu || "", $("s-kilo").value = S.kilo_price || 700, $("s-delay").value = S.default_delay || 2, $("s-maxdisc").value = S.max_discount_percent ?? 100
}

async function saveSettings() {
    try {
        S = await api("/api/settings", {
            method: "PUT",
            body: JSON.stringify({
                shop_name: $("s-name").value,
                shop_address: $("s-addr").value,
                shop_phone: $("s-phone").value,
                shop_niu: $("s-niu").value,
                kilo_price: $("s-kilo").value,
                default_delay: $("s-delay").value,
                max_discount_percent: $("s-maxdisc").value
            })
        }), $("shop-title").textContent = S.shop_name, document.title = S.shop_name, toast("Paramètres enregistrés", "ok")
    } catch (t) {
        toast(t.message, "err")
    }
}

function showLogoPreview() {
    $("s-logo-preview").innerHTML = S.invoice_logo
        ? `<img src="${esc(S.invoice_logo)}" alt="Logo" style="max-height:60px;max-width:160px">`
        : '<span style="color:var(--txt2);font-size:.85rem">Aucun logo</span>';
}

function previewLogo(t) {
    t = t.files[0];
    if (t)
        if (1048576 < t.size) toast("Logo trop volumineux (max 1 Mo)", "err");
        else {
            let e = new FileReader;
            e.onload = async function() {
                var t = e.result;
                $("s-logo-preview").innerHTML = `<img src="${esc(t)}" style="max-height:60px;max-width:160px">`;
                try {
                    await api("/api/settings/logo", {
                        method: "POST",
                        body: JSON.stringify({
                            logo: t
                        })
                    }), S.invoice_logo = t, renderLayoutPreview(), toast("Logo enregistré", "ok")
                } catch (t) {
                    toast(t.message, "err")
                }
            }, e.readAsDataURL(t)
        }
}

async function removeLogo() {
    try {
        await api("/api/settings/logo", {
            method: "DELETE"
        }), S.invoice_logo = "", showLogoPreview(), $("s-logo-file").value = "", renderLayoutPreview(), toast("Logo supprimé", "ok")
    } catch (t) {
        toast(t.message, "err")
    }
}


/* ══════ SECTION 13 : GESTION DES UTILISATEURS ═══════════════════ */

/* Rôles alignés : caissier, superviseur, gerant (DB + server.js + frontend) */

async function loadUsers() {
    try {
        USERS_LIST = await api("/api/users");
        $("users-body").innerHTML = USERS_LIST.map((t,i) => `<tr>\n      <td>${esc(t.username)}</td><td>${esc(t.name)}</td>\n      <td><span class="badge" style="background:var(--pri-l);color:var(--pri)">${esc(ROLE_LABELS[t.role] || t.role)}</span></td>\n      <td>${t.active?'<span class="badge badge-pret">Actif</span>':'<span class="badge badge-annule">Désactivé</span>'}</td>\n      <td><button class="btn-o btn-sm" onclick="editUser(${i})" aria-label="Modifier"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/><path d="m15 5 4 4"/></svg></button></td>\n    </tr>`).join("")
    } catch (t) {
        toast(t.message, "err")
    }
    if (hasPerm('users.manage')) loadPermissionsAdmin();
}

function showUserModal(t) {
    var e = !!t;
    showModal(`<h3>${e?"Modifier":"Nouvel"} utilisateur</h3>\n    ${e?"":'<div class="form-group"><label>Identifiant</label><input id="u-login"></div>'}\n    <div class="form-group"><label>Nom</label><input id="u-name" value="${esc(t?.name||"")}"></div>\n    <div class="form-group"><label>Rôle</label><select id="u-role">\n      <option ${"caissier"===t?.role?"selected":""}>caissier</option>\n      <option ${"superviseur"===t?.role?"selected":""}>superviseur</option>\n      <option ${"gerant"===t?.role?"selected":""}>gerant</option></select></div>\n    <p style="font-size:.8rem;color:var(--ink-2);margin:-4px 0 12px">Ce que chaque rôle peut voir (tableau de bord, rapports…) se règle dans le tableau « Permissions par rôle » sous la liste des utilisateurs.</p>\n    <div class="form-group"><label>${e?"Nouveau mot de passe (vide = inchangé)":"Mot de passe"}</label><input id="u-pwd" type="password"></div>\n    ${e?`<div class="form-group"><label><input type="checkbox" id="u-active" ${t.active?"checked":""}> Actif</label></div>`:""} \n    <div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>\n    <button class="btn" onclick="saveUser(${t?.id||0})">Enregistrer</button></div>`)
}

function editUser(i) {
    var t = USERS_LIST[i];
    if(t) showUserModal(t)
}

async function saveUser(t) {
    var e = {
            name: $("u-name").value,
            role: $("u-role").value
        },
        a = (t || (e.username = $("u-login").value), $("u-pwd").value);
    if (a && (e.password = a), t) e.active = $("u-active")?.checked ?? !0;
    else if (!a) return void toast("Mot de passe requis", "err");
    try {
        t ? await api("/api/users/" + t, {
            method: "PUT",
            body: JSON.stringify(e)
        }) : await api("/api/users", {
            method: "POST",
            body: JSON.stringify(e)
        }), closeModal(), toast("Utilisateur enregistré", "ok"), loadUsers()
    } catch (t) {
        toast(t.message, "err")
    }
}


/* ══════ SECTION 13c : PERMISSIONS (P3.2) ════════════════════════ */
const PERM_LABELS = {
  'orders.create': 'Créer commande', 'orders.view': 'Voir commandes', 'orders.edit': 'Éditer commande',
  'orders.cancel': 'Annuler commande', 'orders.status': 'Changer statut',
  'payments.create': 'Encaisser', 'payments.view': 'Voir paiements',
  'clients.view': 'Voir clients', 'clients.create': 'Créer client', 'clients.edit': 'Éditer client',
  'catalog.view': 'Voir catalogue', 'catalog.manage': 'Gérer catalogue',
  'subscriptions.view': 'Voir abonnements', 'subscriptions.manage': 'Gérer abonnements', 'subscriptions.use': 'Utiliser abonnement',
  'stats.view': 'Voir le tableau de bord (chiffres du jour)', 'reports.view': 'Voir rapports', 'reports.export': 'Exporter rapports',
  'creances.view': 'Voir créances', 'settings.manage': 'Gérer paramètres',
  'users.manage': 'Gérer utilisateurs', 'activity.view': 'Voir journal', 'backup.create': 'Sauvegardes',
  'expenses.view': 'Voir toutes les dépenses', 'expenses.create': 'Saisir une dépense', 'expenses.manage': 'Annuler / antidater une dépense',
  'cash.close': 'Clôturer la journée', 'cash.view': 'Voir et clôturer les journées passées',
  'debts.create': 'Saisir / annuler les dettes antérieures (cahiers)',
  'finances.view': 'Voir les finances (caisse, versements)', 'deposits.manage': 'Valider / annuler un versement (bordereau)'
};

let PERMS_DATA = null;

// Applique de nouveaux droits sans recharger la page (menu, accueil).
function applyPerms(p) {
  PERMS = p || {};
  buildNav();
  if (currentPage && currentPage !== 'order-detail' && !pageAllowed(currentPage)) nav(homePage());
}

// Un compte déjà connecté (la caisse) reçoit les droits modifiés par le gérant
// sans se reconnecter : on les relit au retour sur l'onglet et chaque minute.
async function refreshMyPerms() {
  if (!U || document.hidden) return;
  try {
    const r = await api('/api/permissions/me');
    if (JSON.stringify(r.permissions) !== JSON.stringify(PERMS)) applyPerms(r.permissions);
  } catch (e) { /* hors ligne ou session expirée : on réessaiera */ }
}
document.addEventListener('visibilitychange', refreshMyPerms);
setInterval(refreshMyPerms, 60000);

async function loadPermissionsAdmin() {
  try {
    PERMS_DATA = await api('/api/permissions');
    renderPermissionsTable();
  } catch(e) { /* silently ignore if not authorized */ }
}

function renderPermissionsTable() {
  if (!PERMS_DATA) return;
  const roles = PERMS_DATA.roles.filter(r => r !== 'gerant');
  const allKeys = Object.keys(PERM_LABELS);
  let h = '<table style="font-size:.85rem"><thead><tr><th style="min-width:180px">Permission</th>';
  roles.forEach(r => { h += '<th style="text-align:center">' + esc(r.charAt(0).toUpperCase() + r.slice(1)) + '</th>'; });
  h += '<th style="text-align:center;opacity:.75">Gérant</th></tr></thead><tbody>';
  // Group by module
  let lastMod = '';
  allKeys.forEach(k => {
    const mod = k.split('.')[0];
    if (mod !== lastMod) {
      lastMod = mod;
      h += '<tr><td colspan="' + (roles.length + 2) + '" style="font-weight:700;padding-top:16px;color:var(--ink)">' + esc(({stats:'Tableau de bord',orders:'Commandes',payments:'Encaissements',clients:'Clients',creances:'Créances',catalog:'Catalogue',subscriptions:'Abonnements',reports:'Rapports',settings:'Paramètres',users:'Utilisateurs',activity:'Journal',expenses:'Dépenses',cash:'Caisse',invoices:'Factures',debts:'Dettes antérieures'})[mod] || mod.charAt(0).toUpperCase() + mod.slice(1)) + '</td></tr>';
    }
    h += '<tr><td style="padding-left:1.5rem">' + esc(PERM_LABELS[k] || k) + '</td>';
    roles.forEach(r => {
      const checked = !!(PERMS_DATA.permissions[r] && PERMS_DATA.permissions[r][k]);
      h += '<td style="text-align:center"><input type="checkbox" data-role="' + r + '" data-perm="' + k + '"' + (checked ? ' checked' : '') + '></td>';
    });
    h += '<td style="text-align:center"><input type="checkbox" checked disabled></td></tr>';
  });
  h += '</tbody></table>';
  $('perms-table-wrap').innerHTML = h;
  // Enregistrement à chaque case cochée : avant, il fallait penser à cliquer
  // sur « Enregistrer » en haut du tableau, sinon rien n'était gardé.
  $('perms-table-wrap').onchange = (e) => { if (e.target.matches('input[type=checkbox]')) savePermissions(); };
}

async function savePermissions() {
  const custom = {};
  document.querySelectorAll('#perms-table-wrap input[type=checkbox]:not(:disabled)').forEach(cb => {
    const r = cb.dataset.role, p = cb.dataset.perm;
    if (!custom[r]) custom[r] = {};
    custom[r][p] = cb.checked;
  });
  try {
    const res = await api('/api/permissions', { method: 'PUT', body: JSON.stringify(custom) });
    PERMS_DATA.permissions = res.permissions;
    applyPerms(res.permissions[U.role] || {});
    toast('Accès enregistrés. Les autres comptes les reçoivent sous une minute.', 'ok');
  } catch(e) { toast(e.message, 'err'); }
}

/* ══════ SECTION 13b : ABONNEMENTS (P2.2) ════════════════════════ */

async function loadSubscriptions() {
    try {
        const rows = await api('/api/subscriptions');
        const tb = $('subs-body');
        if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" style="text-align:center;opacity:.75">Aucun abonnement</td></tr>'; return; }
        tb.innerHTML = rows.map(s => {
            const pct = s.total_articles ? Math.round(s.used_articles / s.total_articles * 100) : 0;
            const statusColor = s.status === 'actif' ? 'var(--ok)' : s.status === 'épuisé' ? 'var(--warn)' : 'var(--err)';
            return `<tr>
              <td><b>${esc(s.client_name)}</b><br><small style="opacity:.75">${esc(s.client_phone||'')}</small></td>
              <td>${esc(s.plan_name)}</td>
              <td><div style="display:flex;align-items:center;gap:6px"><div style="flex:1;background:rgba(255,255,255,.1);border-radius:4px;height:8px;min-width:60px"><div style="width:${pct}%;height:100%;border-radius:4px;background:${statusColor}"></div></div><span style="font-size:.8rem">${s.used_articles}/${s.total_articles}</span></div></td>
              <td class="text-right">${fmt(s.amount_paid)}</td>
              <td>${s.end_date||'-'}</td>
              <td><span style="color:${statusColor};font-weight:600;font-size:.85rem">${esc(s.status)}</span></td>
              <td><button class="btn-sm" onclick="showSubModal(${s.id})">Modifier</button>
              ${s.status==='actif'?`<button class="btn-sm" style="margin-left:4px" onclick="useSub(${s.id})">Utiliser</button>`:''}</td>
            </tr>`;
        }).join('');
    } catch(e) { console.error('loadSubs', e); }
}

async function showSubModal(editId) {
    let sub = null;
    if (editId) {
        const all = await api('/api/subscriptions');
        sub = all.find(s => s.id === editId);
    }
    const clientsHtml = CLIENTS_CACHE.length
        ? CLIENTS_CACHE.map(c => `<option value="${c.id}" ${sub && sub.client_id===c.id?'selected':''}>${esc(c.name)} - ${esc(c.phone)}</option>`).join('')
        : '<option value="" disabled>Chargement...</option>';
    const defaultEnd = new Date(Date.now()+30*86400000).toISOString().slice(0,10);
    showModal(`<h3>${sub?'Modifier':'Nouvel'} abonnement</h3>
      <div class="form-group"><label>Client</label><select id="sub-client" ${sub?'disabled':''}><option value="">-- Sélectionner --</option>${clientsHtml}</select></div>
      <div class="form-group"><label>Formule</label><input id="sub-plan" placeholder="Ex: Forfait 20 articles" value="${esc(sub?.plan_name||'')}"></div>
      <div class="grid2">
        <div class="form-group"><label>Nb articles</label><input id="sub-total" type="number" min="1" value="${sub?.total_articles||20}"></div>
        <div class="form-group"><label>Montant payé</label><input id="sub-paid" type="number" min="0" value="${sub?.amount_paid||0}"></div>
      </div>
      <div class="form-group"><label>Date fin</label><input id="sub-end" type="date" value="${sub?.end_date||defaultEnd}"></div>
      ${sub?`<div class="form-group"><label>Statut</label><select id="sub-status">
        ${['actif','expiré','épuisé','annulé'].map(s=>`<option value="${s}" ${sub.status===s?'selected':''}>${s}</option>`).join('')}</select></div>`:''}
      <div class="form-group"><label>Notes</label><textarea id="sub-notes" rows="2">${esc(sub?.notes||'')}</textarea></div>
      <button class="btn" onclick="saveSub(${editId||0})" style="width:100%;margin-top:8px">${sub?'Enregistrer':'Créer'}</button>`);
    if (!CLIENTS_CACHE.length) {
        const cls = await api('/api/clients?limit=500');
        CLIENTS_CACHE = cls.clients || cls;
        $('sub-client').innerHTML = '<option value="">-- Sélectionner --</option>' + CLIENTS_CACHE.map(c => `<option value="${c.id}">${esc(c.name)} - ${esc(c.phone)}</option>`).join('');
    }
}

var CLIENTS_CACHE = [];

async function saveSub(editId) {
    const data = {
        client_id: +$('sub-client')?.value,
        plan_name: $('sub-plan').value,
        total_articles: +$('sub-total').value,
        amount_paid: +$('sub-paid').value,
        end_date: $('sub-end').value,
        notes: $('sub-notes').value
    };
    if (!editId && !data.client_id) return alert('Sélectionnez un client');
    if (!data.plan_name) return alert('Nom de formule requis');
    if (data.total_articles < 1) return alert('Nombre d\'articles invalide');
    try {
        if (editId) {
            const statusEl = $('sub-status');
            if (statusEl) data.status = statusEl.value;
            await api('/api/subscriptions/' + editId, 'PUT', data);
        } else {
            await api('/api/subscriptions', 'POST', data);
        }
        closeModal();
        loadSubscriptions();
    } catch(e) { alert(e.message || 'Erreur'); }
}

async function useSub(id) {
    const qty = prompt('Nombre d\'articles à déduire :', '1');
    if (!qty || +qty < 1) return;
    try {
        await api('/api/subscriptions/' + id + '/use', 'POST', { quantity: +qty });
        loadSubscriptions();
    } catch(e) { alert(e.message || 'Erreur'); }
}

/* ══════ SECTION 14 : RAPPORTS ═══════════════════════════════════ */

/* Rapports des ventes par jour, semaine ou mois.
   Le regroupement choisit aussi une plage par défaut adaptée (30 jours, 12 semaines, 12 mois). */
let RP_GROUP = "day", RP_BOUND = false;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const RP_UNIT = { day: "jour", week: "semaine", month: "mois" };
function rpRange(kind) {
    const t = new Date(), f = new Date(t), to = new Date(t);
    if (kind === "day") f.setDate(t.getDate() - 29);
    else if (kind === "weekGroup") f.setDate(t.getDate() - ((t.getDay() + 6) % 7) - 7 * 11);
    else if (kind === "monthGroup") { f.setDate(1); f.setMonth(t.getMonth() - 11); }
    else if (kind === "week") f.setDate(t.getDate() - ((t.getDay() + 6) % 7));
    else if (kind === "month") f.setDate(1);
    else if (kind === "lastmonth") { f.setDate(1); f.setMonth(t.getMonth() - 1); to.setDate(0); }
    else if (kind === "year") f.setMonth(0, 1);
    return [ymd(f), ymd(to)];
}
function rpSetGroup(g, withRange) {
    RP_GROUP = g;
    $$("#rp-group button").forEach(b => { const on = b.dataset.g === g; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    if (withRange) { const [f, t] = rpRange(g === "day" ? "day" : g + "Group"); $("rp-from").value = f; $("rp-to").value = t; }
    $$("#rp-presets button").forEach(b => b.classList.remove("on"));
}
function initReports() {
    if (!RP_BOUND) {
        RP_BOUND = true;
        $("rp-group").addEventListener("click", e => { const b = e.target.closest("button[data-g]"); if (!b) return; rpSetGroup(b.dataset.g, true); loadReports(); });
        $("rp-presets").addEventListener("click", e => {
            const b = e.target.closest("button[data-p]"); if (!b) return;
            const [f, t] = rpRange(b.dataset.p);
            // L'année se lit par mois ; les plages courtes par jour
            rpSetGroup(b.dataset.p === "year" ? "month" : "day", false);
            $("rp-from").value = f; $("rp-to").value = t;
            b.classList.add("on");
            loadReports();
        });
        ["rp-from", "rp-to"].forEach(id => $(id).addEventListener("change", () => $$("#rp-presets button").forEach(b => b.classList.remove("on"))));
    }
    if (!$("rp-from").value) rpSetGroup(RP_GROUP, true);
    loadReports();
}

// Libellé lisible d'une période : "lun. 24 nov. 2026", "Du 24 nov. au 30 nov.", "Novembre 2026"
function rpLabel(p, g, short) {
    const d = new Date(p.key + "T12:00:00"), e = new Date(p.to + "T12:00:00"), f = new Date(p.from + "T12:00:00");
    if (g === "month") return short ? d.toLocaleDateString("fr-FR", { month: "short" }).replace(".", "") : d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }).replace(/^./, c => c.toUpperCase());
    if (g === "week") return short ? f.toLocaleDateString("fr-FR", { day: "numeric", month: "numeric" }) : `Du ${f.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} au ${e.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`;
    return short ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "numeric" }) : d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

// Histogramme des ventes par période (même style que le tableau de bord)
function drawPeriodChart(box, periods, g) {
    if (!box) return;
    if (!periods.length) { box.innerHTML = ""; return; }
    const max = Math.max(1, ...periods.map(p => p.ca)), { top, ticks } = niceTicks(max), labels = ticks.map(compact);
    const padL = 14 + Math.max(...labels.map(l => l.length)) * 6.6, padR = 6, padT = 16, padB = 26;
    const W = Math.max(280, box.clientWidth), H = 200, iw = W - padL - padR, ih = H - padT - padB;
    const slot = iw / periods.length, bw = Math.max(2, Math.min(40, slot * .62));
    const every = Math.ceil(periods.length / Math.max(1, Math.floor(iw / 46)));
    const yv = v => padT + ih - v / top * ih;
    let svg = ticks.map((v, i) => `<line class="gridline" x1="${padL}" x2="${W - padR}" y1="${yv(v)}" y2="${yv(v)}"/><text class="axis" x="${padL - 8}" y="${yv(v) + 4}" text-anchor="end">${labels[i]}</text>`).join("");
    svg += periods.map((p, i) => {
        const x = padL + slot * i + (slot - bw) / 2, h = p.ca ? Math.max(3, ih * p.ca / top) : 0, r = Math.min(6, bw / 2, h);
        const bar = h ? `<path class="bar" d="M${x},${padT + ih} V${padT + ih - h + r} Q${x},${padT + ih - h} ${x + r},${padT + ih - h} H${x + bw - r} Q${x + bw},${padT + ih - h} ${x + bw},${padT + ih - h + r} V${padT + ih} Z" style="animation-delay:${Math.min(i, 30) * 20}ms"><title>${esc(rpLabel(p, g))} : ${fmt(p.ca)}</title></path>` : "";
        const lab = i % every === 0 ? `<text class="axis" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(rpLabel(p, g, true))}</text>` : "";
        return bar + lab;
    }).join("");
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ventes par ${RP_UNIT[g]}">${svg}</svg>`;
}
window.addEventListener("resize", () => { if (currentPage === "reports" && lastReport && lastReport.periods) drawPeriodChart($("rp-chart"), lastReport.periods, lastReport.group); });

// Tableau des ventes par période, la plus récente en premier, avec une ligne de total
function periodTable(r) {
    const hasExp = r.expenses != null, P = r.periods || [];
    const sum = k => P.reduce((s, p) => s + p[k], 0);
    const unit = RP_UNIT[r.group].replace(/^./, c => c.toUpperCase());
    const head = `<tr><th>${unit}</th><th class="text-right">Commandes</th><th class="text-right">Ventes</th><th class="text-right">Panier moyen</th><th class="text-right">Encaissé</th>${hasExp ? '<th class="text-right">Dépenses</th><th class="text-right">Solde</th>' : ""}</tr>`;
    const row = (lbl, n, ca, en, dp, cls) => `<tr class="${cls}"><td>${lbl}</td><td class="text-right">${n}</td><td class="text-right"><b>${fmt(ca)}</b></td><td class="text-right">${n ? fmt(Math.round(ca / n)) : "—"}</td><td class="text-right">${fmt(en)}</td>${hasExp ? `<td class="text-right">${fmt(dp)}</td><td class="text-right${en - dp < 0 ? " neg" : ""}">${fmt(en - dp)}</td>` : ""}</tr>`;
    const body = P.slice().reverse().map(p => row(esc(rpLabel(p, r.group)), p.n, p.ca, p.encaisse, p.depenses, p.n || p.depenses ? "" : "muted")).join("");
    return `<div class="table-wrap"><table class="rp-periods"><thead>${head}</thead><tbody>${body}</tbody><tfoot>${row("Total", sum("n"), sum("ca"), sum("encaisse"), sum("depenses"), "total")}</tfoot></table></div>`;
}

async function loadReports() {
    try {
        var t = await api(`/api/reports?from=${$("rp-from").value}&to=${$("rp-to").value}&group=${RP_GROUP}`);
        lastReport = t;
        const st = (v, l, sub, cls = "") => `<div class="stat-card ${cls}"><div class="lbl">${l}</div><div class="val">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
        const hasExp = t.expenses != null, net = (t.encaissements || 0) - (t.expenses || 0);
        let a = `<div class="rp-kpis">
          ${st(fmt(t.ca), "Chiffre d'affaires", `${t.n} commande${t.n > 1 ? "s" : ""} · panier moyen ${fmt(t.avg)}`, "hero")}
          ${st(fmt(t.encaissements), "Encaissé", t.debts_collected ? `dont ${fmt(t.debts_collected)} de dettes antérieures` : "argent réellement reçu")}
          ${hasExp ? st(fmt(t.expenses), "Dépenses", "sorties de caisse") : ""}
          ${hasExp ? st(fmt(net), "Encaissé − dépenses", net >= 0 ? "solde positif" : "solde négatif", net >= 0 ? "pos" : "neg") : ""}
        </div>
        <div class="rp-minor">
          <span>Remises <b>${fmt(t.discounts)}</b></span>
          <span>Annulées <b>${t.cancelled?.n || 0}</b> (${fmt(t.cancelled?.v || 0)})</span>
          ${t.kg ? `<span>Au kilo <b>${t.kg} kg</b> · ${fmt(t.caKilo)}</span>` : ""}
          ${t.closed && t.closed.of ? `<span class="${t.closed.n === t.closed.of ? "rp-closed ok" : "rp-closed"}">Jours clôturés <b>${t.closed.n}/${t.closed.of}</b></span>` : ""}
        </div>`;
        if (t.periods) a += `<section class="rp-box rp-sales"><div class="card-head"><div><h3>Ventes par ${RP_UNIT[t.group]}</h3><div class="card-sub">${t.periods.length} ${RP_UNIT[t.group]}${t.periods.length > 1 && t.group !== "month" ? "s" : ""} · du ${frDay(t.from)} au ${frDay(t.to)}</div></div></div><div class="chart rp-chart" id="rp-chart"></div>${periodTable(t)}</section>`;
        const pay = Object.entries(t.byPay || {}), payTot = pay.reduce((s, [, v]) => s + v, 0) || 1;
        const PC = { "Espèces": "var(--success)", "Mobile Money": "var(--warning)", "Crédit": "var(--danger)" };
        a += `<div class="rp-grid"><section class="rp-box"><h3>Par mode de paiement</h3><div class="split">${pay.map(([k, v]) =>
          `<div class="split-row" style="--c:${PC[k] || "var(--accent)"}"><div class="lbl"><span>${esc(k)}</span><b>${fmt(v)}</b></div><div class="split-track"><i style="width:${Math.round(v / payTot * 100)}%"></i></div></div>`).join("") || '<div class="empty">Aucune vente</div>'}</div></section>`;
        const topMax = Math.max(1, ...(t.top || []).map(x => x.ca));
        a += `<section class="rp-box"><h3>Articles les plus demandés</h3>${(t.top || []).length ? `<table class="rp-top"><thead><tr><th>Article</th><th class="text-right">Qté</th><th class="text-right">CA</th></tr></thead><tbody>${t.top.map(x =>
          `<tr><td><div class="rp-bar" style="--w:${Math.round(x.ca / topMax * 100)}%">${esc(x.name)}</div></td><td class="text-right">${x.qty}</td><td class="text-right">${fmt(x.ca)}</td></tr>`).join("")}</tbody></table>` : '<div class="empty">Aucun article</div>'}</section></div>`;
        t.credits && t.credits.length && (a += `<section class="rp-box mt-16"><h3>Créances en cours <span class="badge badge-annule">${t.credits.length}</span></h3>
        <div class="table-wrap"><table><thead><tr><th>Code</th><th>Client</th><th class="text-right">Total</th><th class="text-right">Payé</th><th class="text-right">Dû</th></tr></thead><tbody>`, t.credits.forEach(t => {
            a += `<tr style="cursor:pointer" onclick="showOrder(${t.id})"><td><b>${esc(t.code)}</b></td><td>${esc(t.client_name)}</td><td class="text-right">${fmt(t.total)}</td><td class="text-right">${fmt(t.paid_total)}</td><td class="text-right" style="color:var(--danger);font-weight:700">${fmt(t.balance)}</td></tr>`
        }), a += "</tbody></table></div></section>"), $("report-content").innerHTML = a;
        drawPeriodChart($("rp-chart"), t.periods || [], t.group)
    } catch (t) {
        toast(t.message, "err")
    }
}


/* ══════ SECTION 14b : EXPORT RAPPORTS (P2.3) ════════════════════ */

var lastReport = null;

/* Export des rapports : PDF (fenêtre d'impression du navigateur), Excel et Word.
   Un document = { title, subtitle, sections: [{ heading, kv: [[libellé, valeur]], table: { cols, rows, total } }] }.
   Les montants restent des nombres : Excel peut les additionner. */
const DOC_DATE = () => new Date().toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function reportDoc(r) {
    const hasExp = r.expenses != null;
    const kv = [["Chiffre d'affaires (F)", r.ca], ["Commandes", r.n], ["Panier moyen (F)", r.avg],
        ["Encaissé (F)", r.encaissements]];
    if (hasExp) kv.push(["Dépenses (F)", r.expenses], ["Encaissé − dépenses (F)", (r.encaissements || 0) - (r.expenses || 0)]);
    kv.push(["Remises (F)", r.discounts], ["Commandes annulées", r.cancelled?.n || 0], ["Montant annulé (F)", r.cancelled?.v || 0]);
    if (r.kg) kv.push(["Poids au kilo (kg)", r.kg], ["CA au kilo (F)", r.caKilo]);
    if (r.closed) kv.push(["Jours clôturés", `${r.closed.n} / ${r.closed.of}`]);
    const sections = [{ heading: "Synthèse", kv }];
    if (r.periods?.length) {
        const cols = ["Du", "Au", "Commandes", "Ventes (F)", "Encaissé (F)"].concat(hasExp ? ["Dépenses (F)", "Solde (F)"] : []);
        const rows = r.periods.map(p => [frDay(p.from), frDay(p.to), p.n, p.ca, p.encaisse].concat(hasExp ? [p.depenses, p.encaisse - p.depenses] : []));
        const sum = k => r.periods.reduce((s, p) => s + (p[k] || 0), 0);
        const total = ["Total", "", sum("n"), sum("ca"), sum("encaisse")].concat(hasExp ? [sum("depenses"), sum("encaisse") - sum("depenses")] : []);
        sections.push({ heading: "Ventes par " + RP_UNIT[r.group], table: { cols, rows, total } });
    }
    const pay = Object.entries(r.byPay || {});
    if (pay.length) sections.push({ heading: "Par mode de paiement", table: { cols: ["Mode", "Montant (F)"], rows: pay } });
    if (r.top?.length) sections.push({ heading: "Articles les plus vendus", table: { cols: ["Article", "Quantité", "CA (F)"], rows: r.top.map(t => [t.name, t.qty, t.ca]) } });
    if (r.credits?.length) sections.push({ heading: "Créances en cours", table: { cols: ["Code", "Client", "Total (F)", "Payé (F)", "Dû (F)"],
        rows: r.credits.map(c => [c.code, c.client_name, c.total, c.paid_total, c.balance]),
        total: ["Total", "", "", "", r.credits.reduce((s, c) => s + c.balance, 0)] } });
    return {
        title: `${S.shop_name || "Light Pressing"} — Rapport du ${frDay($("rp-from").value)} au ${frDay($("rp-to").value)}`,
        subtitle: `Édité le ${DOC_DATE()} par ${U?.name || U?.username || ""}`,
        sections
    };
}

function closingDoc(c) {
    const r = c.report || {};
    const p = r.payments || {}, ex = r.expenses || {}, a = r.activity || {}, o = a.orders || {};
    const sections = [
        { heading: "Caisse", kv: [["Espèces reçues (F)", p.cash || 0], ["Dépenses payées en espèces (F)", ex.cash || 0],
            ["Attendu dans la caisse (F)", c.expected_cash], ["Compté (F)", c.counted_cash], ["Écart (F)", c.diff],
            ["Remarque", c.note || "—"], ["Mobile Money reçu (F)", p.momo || 0], ["Total encaissé (F)", p.total || 0]] },
        { heading: "Activité de la journée", kv: [["Commandes déposées", o.n || 0], ["Chiffre d'affaires (F)", o.ca || 0],
            ["Remises (F)", o.discounts || 0], ["Commandes livrées", a.delivered || 0], ["Ventes à crédit (nombre)", a.credit?.n || 0],
            ["Reste dû sur ces ventes (F)", a.credit?.v || 0], ["Annulations", o.cancelled_n || 0], ["Linge prêt non retiré (tout)", a.readyWaiting || 0]] },
    ];
    if (p.byUser?.length) sections.push({ heading: "Encaissements par caissier", table: { cols: ["Caissier", "Paiements", "Espèces (F)", "Mobile Money (F)"],
        rows: p.byUser.map(u => [u.user, u.n, u.cash, u.momo]), total: ["Total", p.n || 0, p.cash || 0, p.momo || 0] } });
    if (ex.byCategory?.length) sections.push({ heading: "Dépenses du jour par catégorie", table: { cols: ["Catégorie", "Montant (F)"], rows: ex.byCategory.map(x => [x.category, x.total]) } });
    const notes = [];
    if (p.late?.n) notes.push([`${p.late.n} paiement(s) de jours précédents saisis en retard (hors ligne), inclus`, (p.late.cash || 0) + (p.late.momo || 0)]);
    if (p.cancelled?.n) notes.push([`${p.cancelled.n} paiement(s) sur des commandes annulées : vérifier le remboursement`, p.cancelled.v]);
    if (notes.length) sections.push({ heading: "À vérifier", kv: notes });
    return {
        title: `${r.shop || S.shop_name || "Light Pressing"} — Clôture du ${frDay(c.day)}`,
        subtitle: `${c.reference ? "Réf. " + c.reference + " · " : ""}Clôturée le ${new Date(c.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} par ${c.created_by}`,
        sections
    };
}

function printDoc(doc) {
    const cell = v => typeof v === "number" ? `<td class="n">${esc(fmtN(v))}</td>` : `<td>${esc(v)}</td>`;
    const body = doc.sections.map(s => `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ""}
      ${s.kv ? `<table class="kv">${s.kv.map(([k, v]) => `<tr><th>${esc(k)}</th>${cell(v)}</tr>`).join("")}</table>` : ""}
      ${s.table ? `<table><thead><tr>${s.table.cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${s.table.rows.map(r => `<tr>${r.map(cell).join("")}</tr>`).join("")}</tbody>${s.table.total ? `<tfoot><tr>${s.table.total.map(cell).join("")}</tr></tfoot>` : ""}</table>` : ""}`).join("");
    const w = window.open("", "_blank");
    if (!w) return toast("Autorisez les fenêtres pour imprimer", "err");
    w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(doc.title)}</title>
    <style>@page{size:A4;margin:14mm}body{font-family:system-ui,Arial,sans-serif;color:#1d2433;font-size:10.5pt}
    h1{font-size:15pt;margin:0 0 2px;color:#0f3d2e}.sub{color:#666;font-size:9pt;margin-bottom:10px}
    h2{font-size:11.5pt;margin:14px 0 4px;color:#0f3d2e;border-bottom:1.5px solid #3ab72a;padding-bottom:2px}
    table{border-collapse:collapse;width:100%;margin:4px 0 6px;font-size:9.5pt}th,td{border:1px solid #c9d3cc;padding:3px 6px;text-align:left}
    thead th{background:#eaf6e7}.kv th{width:60%;font-weight:500;background:#fafafa}td.n{text-align:right;white-space:nowrap}
    tfoot td{font-weight:700;background:#f3f5f4}tr{break-inside:avoid}</style></head>
    <body><h1>${esc(doc.title)}</h1><div class="sub">${esc(doc.subtitle || "")}</div>${body}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
}

async function downloadDoc(fmtName, doc, filename) {
    if (fmtName === "pdf") return printDoc(doc);
    if (!navigator.onLine) return toast("Pas de connexion Internet : l'export Excel/Word en a besoin. Le PDF marche hors ligne.", "err");
    try {
        const r = await fetch("/api/export/" + fmtName, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doc, filename }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Export impossible");
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement("a");
        a.href = url; a.download = `${filename}.${fmtName}`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        toast(fmtName === "xlsx" ? "Fichier Excel téléchargé" : "Fichier Word téléchargé", "ok");
    } catch (e) { toast(e.message, "err") }
}

function exportReport(fmtName) {
    if (!lastReport) return toast("Générez d'abord un rapport", "err");
    downloadDoc(fmtName, reportDoc(lastReport), `rapport_${$("rp-from").value}_${$("rp-to").value}`);
}

/* ══════ SECTION 14d : JOURNAL D'ACTIVITÉS (P2.4) ═══════════════ */

let actPage = 1;
async function loadActivityLog() {
    // Avant : on cherchait un élément "page-activity" qui n'existe pas, et on
    // lisait r.ok / r.data alors qu'api() renvoie directement les données.
    // Le journal restait donc toujours vide.
    const box = $("activity-list");
    if (!box) return;
    const action = ($("act-action") || {}).value || "";
    const entity = ($("act-entity") || {}).value || "";
    const userName = ($("act-user") || {}).value || "";
    const from = ($("act-from") || {}).value || "";
    const to = ($("act-to") || {}).value || "";
    const qs = new URLSearchParams({ page: actPage, limit: 50 });
    if (action) qs.set("action", action);
    if (entity) qs.set("entity", entity);
    if (userName) qs.set("user_name", userName);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    let d;
    try { d = await api("/api/activity-log?" + qs); }
    catch (e) { toast(e.message, "err"); return; }
    let h = `<table class="table"><thead><tr>
        <th>Date</th><th>Utilisateur</th><th>Rôle</th>
        <th>Action</th><th>Entité</th><th>Détail</th>
    </tr></thead><tbody>`;
    if (!d.rows.length) {
        h += `<tr><td colspan="6" style="text-align:center;opacity:.75">Aucune activité</td></tr>`;
    }
    const ACT = { login: "Connexion", create_order: "Nouvelle commande", edit_order: "Commande modifiée", status_change: "Changement d'étape",
        payment: "Encaissement", create_client: "Nouveau client", update_client: "Client modifié", create_expense: "Dépense", delete_expense: "Dépense annulée", create_deposit: "Versement", delete_deposit: "Versement annulé", cash_close: "Clôture du jour",
        create_catalog: "Article ajouté", update_catalog: "Article modifié", delete_catalog: "Article supprimé", create_subscription: "Abonnement créé",
        update_subscription: "Abonnement modifié", use_subscription: "Abonnement utilisé", create_user: "Utilisateur créé", update_user: "Utilisateur modifié",
        update_permissions: "Droits modifiés", update_settings: "Paramètres modifiés", portal_link_create: "Lien client créé",
        portal_link_reset: "Lien client renouvelé", portal_link_revoke: "Lien client révoqué" };
    const ENT = { order: "Commande", client: "Client", expense: "Dépense", catalog: "Catalogue", subscription: "Abonnement", user: "Utilisateur", settings: "Paramètres", payment: "Paiement" };
    for (const r of d.rows) {
        const dt = new Date(r.created_at);
        const ds = dt.toLocaleDateString("fr-FR") + " " + dt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        h += `<tr>
            <td>${esc(ds)}</td>
            <td>${esc(r.user_name)}</td>
            <td><span class="badge">${esc(ROLE_LABELS[r.user_role] || r.user_role)}</span></td>
            <td><b>${esc(ACT[r.action] || r.action)}</b></td>
            <td>${esc(ENT[r.entity] || r.entity || "—")}</td>
            <td>${esc(r.detail || "—")}</td>
        </tr>`;
    }
    h += "</tbody></table>";
    // pagination
    if (d.pages > 1) {
        h += `<div style="display:flex;justify-content:center;gap:.5rem;margin-top:1rem">`;
        if (actPage > 1) h += `<button class="btn btn-sm" onclick="actPage--;loadActivityLog()">← Précédent</button>`;
        h += `<span class="badge" style="padding:.5rem 1rem">Page ${d.page} / ${d.pages}</span>`;
        if (actPage < d.pages) h += `<button class="btn btn-sm" onclick="actPage++;loadActivityLog()">Suivant →</button>`;
        h += `</div>`;
    }
    box.innerHTML = h;
}

function resetActivityFilters() {
    const ids = ["act-action", "act-entity", "act-user", "act-from", "act-to"];
    ids.forEach(id => { const el = $(id); if (el) el.value = ""; });
    actPage = 1;
    loadActivityLog();
}

/* ══════ SECTION 14e : DÉPENSES (P4.1) ══════════════════════════ */

let EXP_META = null;

async function initExpenses() {
    try {
        if (!EXP_META) EXP_META = await api("/api/expenses/meta");
        $("ex-cat").innerHTML = EXP_META.categories.map(c => `<option>${esc(c)}</option>`).join("");
        $("ex-method").innerHTML = EXP_META.methods.map(c => `<option>${esc(c)}</option>`).join("");
        const canView = hasPerm("expenses.view"), canManage = hasPerm("expenses.manage");
        $("ex-filter").style.display = canView ? "" : "none";
        $("ex-day-wrap").style.display = canManage ? "" : "none";
        const today = localDay();
        $("ex-day").value = today; $("ex-day").max = today;
        if (!$("ex-to").value) {
            const d = new Date(); d.setDate(d.getDate() - 29);
            $("ex-from").value = localDay(d); $("ex-to").value = today;
        }
        await loadExpenses();
    } catch (e) { toast(e.message, "err") }
}

function localDay(d = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Douala", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

async function loadExpenses() {
    try {
        const qs = hasPerm("expenses.view") ? `?from=${$("ex-from").value}&to=${$("ex-to").value}` : "";
        const d = await api("/api/expenses" + qs);
        const canManage = hasPerm("expenses.manage");
        let h = `<div class="grid3 mt-16"><div class="stat-card"><div class="val">${fmt(d.total)}</div><div class="lbl">${d.limited ? "Mes dépenses du jour" : "Total de la période"}</div></div>`;
        Object.entries(d.byCategory).sort((a, b) => b[1] - a[1]).forEach(([c, v]) => {
            h += `<div class="stat-card"><div class="val">${fmt(v)}</div><div class="lbl">${esc(c)}</div></div>`;
        });
        h += `</div><div style="overflow-x:auto"><table class="mt-16"><thead><tr><th>Date</th><th>Catégorie</th><th>Libellé</th><th>Mode</th><th>Saisi par</th><th class="text-right">Montant</th>${canManage ? "<th></th>" : ""}</tr></thead><tbody>`;
        if (!d.rows.length) h += `<tr><td colspan="7" style="text-align:center;opacity:.75">Aucune dépense</td></tr>`;
        d.rows.forEach(e => {
            h += `<tr><td>${frDay(e.day)}</td><td>${esc(e.category)}</td><td>${esc(e.label)}</td><td>${esc(e.method)}</td><td>${esc(e.created_by)}</td><td class="text-right">${fmt(e.amount)}</td>${canManage ? `<td><button class="btn-o btn-sm btn-danger-ghost" onclick="deleteExpense(${+e.id})">Annuler</button></td>` : ""}</tr>`;
        });
        $("expenses-list").innerHTML = h + "</tbody></table></div>";
    } catch (e) { toast(e.message, "err") }
}

async function saveExpense() {
    const body = { category: $("ex-cat").value, method: $("ex-method").value, label: $("ex-label").value.trim(), amount: +$("ex-amount").value };
    if (hasPerm("expenses.manage")) body.day = $("ex-day").value;
    if (!body.label) return toast("Indiquez un libellé", "err");
    if (!(body.amount > 0)) return toast("Indiquez un montant", "err");
    try {
        await api("/api/expenses", "POST", body);
        $("ex-label").value = ""; $("ex-amount").value = "";
        toast("Dépense enregistrée", "ok");
        loadExpenses();
    } catch (e) { toast(e.message, "err") }
}

async function deleteExpense(id) {
    if (!confirm("Annuler cette dépense ? Elle restera visible dans le journal d'activité.")) return;
    try { await api("/api/expenses/" + id, "DELETE"); toast("Dépense annulée", "ok"); loadExpenses(); }
    catch (e) { toast(e.message, "err") }
}

/* ══════ SECTION 14b : FACTURES, RÉCAPITULATIFS & MISE EN PAGE (impression) ══ */

let invoicesPage = 1;
const isoDay = (d = new Date()) => d.toLocaleDateString("en-CA");

function initInvoices() {
    if (!$("inv-from").value) {
        const d = new Date();
        $("inv-from").value = isoDay(new Date(d.getFullYear(), d.getMonth(), 1));
        $("inv-to").value = isoDay(d);
    }
    invoicesPage = 1;
    loadInvoices();
}

async function loadInvoices() {
    const qs = new URLSearchParams({ q: $("inv-q").value.trim(), from: $("inv-from").value, to: $("inv-to").value, page: invoicesPage });
    try {
        const r = await api("/api/invoices?" + qs);
        $("inv-summary").textContent = `${r.total} facture${r.total > 1 ? "s" : ""} — facturé ${fmt(r.amount)} · encaissé ${fmt(r.paid || 0)}` +
            (r.balance > 0 ? ` · reste à encaisser ${fmt(r.balance)} (${r.unpaid_n} non soldée${r.unpaid_n > 1 ? "s" : ""})` : "");
        $("invoices-body").innerHTML = r.invoices.map(i => `<tr>
          <td><strong>${esc(i.invoice_no)}</strong></td>
          <td style="white-space:nowrap">${esc(i.invoiced_at ? new Date(i.invoiced_at).toLocaleDateString("fr-FR") : i.day)}</td>
          <td><a href="#" onclick="showOrder(${+i.id});return false">${esc(i.code)}</a></td>
          <td class="truncate">${esc(i.client_name)}</td>
          <td class="text-right">${fmt(i.total)}</td>
          <td class="text-right" style="color:${i.status === "annule" ? "var(--txt2)" : i.balance > 0 ? "var(--err)" : "var(--ok)"}">${i.status === "annule" ? "Annulée" : i.balance > 0 ? fmt(i.balance) : "Soldé"}</td>
          <td style="white-space:nowrap"><button class="btn-o btn-sm" onclick="printOrder(${+i.id},'facture',{duplicata:true})"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/></svg> Réimprimer</button>
          ${i.status !== "annule" && i.balance > 0 && hasPerm("payments.create") ? `<button class="btn btn-ok btn-sm" onclick="showPayModal(${+i.id},${+i.balance})">Encaisser</button>` : ""}
          ${i.client_id ? `<button class="btn-o btn-sm" onclick="showRecapDialog(${+i.client_id})">Récap client</button>` : ""}</td>
        </tr>`).join("") || '<tr><td colspan="7" class="text-center" style="padding:20px;color:var(--txt2)">Aucune facture sur cette période</td></tr>';
        let pag = "";
        if (r.pages > 1) {
            if (invoicesPage > 1) pag += '<button class="btn-o btn-sm" onclick="invoicesPage--;loadInvoices()">← Préc</button>';
            pag += `<span style="padding:8px">${invoicesPage}/${r.pages}</span>`;
            if (invoicesPage < r.pages) pag += '<button class="btn-o btn-sm" onclick="invoicesPage++;loadInvoices()">Suiv →</button>';
        }
        $("invoices-pag").innerHTML = pag;
    } catch (e) {
        toast(e.message, "err")
    }
}

// Récapitulatif des commandes d'un client sur une période, imprimé en A4.
// from/to : undefined = mois en cours ; "" = tout l'historique.
async function showRecapDialog(clientId, from, to) {
    if (from === undefined) {
        const d = new Date();
        from = isoDay(new Date(d.getFullYear(), d.getMonth(), 1));
        to = isoDay(d);
    }
    try {
        const data = await api(`/api/clients/${+clientId}/statement?` + new URLSearchParams({ from: from || "", to: to || "" }));
        PRINT.openDialog({
            kind: "recap",
            S,
            heading: "🖨️ Récapitulatif — " + data.client.name,
            intro: `<div class="flex gap-8 items-center" style="flex-wrap:wrap;margin-bottom:12px;font-size:.85rem">
                Du <input type="date" id="rc-from" value="${esc(from || "")}"> au <input type="date" id="rc-to" value="${esc(to || "")}">
                <button class="btn-o btn-sm" onclick="showRecapDialog(${+clientId}, $('rc-from').value, $('rc-to').value)">Actualiser</button>
                <button class="btn-o btn-sm" onclick="showRecapDialog(${+clientId}, '', '')">Tout l'historique</button></div>`,
            build: () => PRINT.recap(data, S)
        });
    } catch (e) {
        toast(e.message, "err")
    }
}

/* ── Page « Impression » : identité imprimée, modèle et mise en page ── */
const PL_CHECKS = ["show_logo", "show_address", "show_phone", "show_email", "show_niu", "show_rccm", "show_header_text",
    "show_items_on_bon", "show_tracking", "show_payments", "show_amount_words", "show_signatures", "auto_print_bon"];
const PL_VALUES = ["bon_format", "bon_orientation", "invoice_orientation", "margin_top_mm", "margin_side_mm",
    "font_size_pt", "font_family", "accent_color", "title_bon", "title_invoice", "bon_note", "conditions"];
// Champs d'identité : id à l'écran → clé des paramètres.
const PI_FIELDS = { "pi-name": "shop_name", "pi-phone": "shop_phone", "pi-addr": "shop_address", "pi-email": "shop_email",
    "pi-niu": "shop_niu", "pi-rccm": "shop_rccm", "s-invoice-header": "invoice_header", "s-invoice-footer": "invoice_footer" };

function loadPrintPage() {
    Object.entries(PI_FIELDS).forEach(([id, k]) => { $(id).value = S[k] || ""; });
    $("s-invoice-fmt").value = S.invoice_format || "A6";
    showLogoPreview();
    const L = PRINT.layoutOf(S);
    PL_VALUES.forEach(k => { const el = $("pl-" + k); if (el) el.value = L[k]; });
    PL_CHECKS.forEach(k => { const el = $("pl-" + k); if (el) el.checked = !!L[k]; });
    $$('input[name="pl-style"]').forEach(r => { r.checked = r.value === L.style; });
    if (!loadPrintPage.bound) {
        loadPrintPage.bound = true;
        // Toute modification (identité, modèle, format…) met l'aperçu à jour aussitôt.
        $("p-print").addEventListener("input", () => renderLayoutPreview());
        $("p-print").addEventListener("change", () => renderLayoutPreview());
    }
    renderLayoutPreview();
}

function readPrintLayoutForm() {
    const L = {};
    PL_VALUES.forEach(k => { const el = $("pl-" + k); if (el) L[k] = /_mm$|_pt$/.test(k) ? +el.value : el.value; });
    PL_CHECKS.forEach(k => { const el = $("pl-" + k); if (el) L[k] = el.checked; });
    const st = document.querySelector('input[name="pl-style"]:checked');
    if (st) L.style = st.value;
    return L;
}

function readPrintIdentity() {
    const o = {};
    Object.entries(PI_FIELDS).forEach(([id, k]) => { o[k] = $(id).value; });
    return o;
}

// Paramètres tels qu'à l'écran (non encore enregistrés), pour l'aperçu.
function settingsFromForm() {
    return Object.assign({}, S, readPrintIdentity(), {
        invoice_format: $("s-invoice-fmt").value,
        print_layout: Object.assign({}, PRINT.layoutOf(S), readPrintLayoutForm())
    });
}

function layoutPreviewDoc() {
    const s = settingsFromForm(), kind = $("pl-preview-kind").value, L = s.print_layout;
    if (kind === "bon") return PRINT.bon(PRINT.sampleOrder(), s, { origin: location.origin });
    if (kind === "facture") return PRINT.facture(PRINT.sampleOrder(), s);
    if (kind === "recap") return PRINT.recap(PRINT.sampleRecap(), s);
    const fmt = kind.replace("test-", "");
    const orient = fmt !== "A5" ? "portrait" : (s.invoice_format === "A5" ? L.invoice_orientation : L.bon_orientation);
    return PRINT.testPage(s, { fmt, orient });
}

// Le paysage n'existe qu'en A5 : l'A4 paysage dépasse la LQ-590, le ticket est toujours vertical.
function syncOrientation(fmtId, orientId) {
    const o = $(orientId);
    if (!o) return;
    const a5 = $(fmtId).value === "A5";
    o.disabled = !a5;
    if (!a5) o.value = "portrait";
}

function renderLayoutPreview() {
    const box = $("pl-preview");
    if (!box || currentPage !== "print") return;
    syncOrientation("s-invoice-fmt", "pl-invoice_orientation");
    syncOrientation("pl-bon_format", "pl-bon_orientation");
    const couleur = (document.querySelector('input[name="pl-style"]:checked') || {}).value === "couleur";
    $("pl-accent_color").disabled = !couleur;
    const doc = layoutPreviewDoc();
    box.innerHTML = PRINT.previewHTML(doc, Math.min(box.clientWidth || 360, 420));
    PRINT.fitPreview(box);
    $("pl-hint").innerHTML = PRINT.paperHint(doc);
}

function printLayoutPreview() {
    PRINT.print(layoutPreviewDoc());
}

async function savePrintLayout() {
    try {
        S = await api("/api/settings/print-layout", "PUT",
            Object.assign(readPrintLayoutForm(), readPrintIdentity(), { invoice_format: $("s-invoice-fmt").value }));
        $("shop-title").textContent = S.shop_name, document.title = S.shop_name;
        loadPrintPage();
        toast("Impression enregistrée", "ok");
    } catch (e) {
        toast(e.message, "err")
    }
}



/* ══════ SECTION 14f : CLÔTURE DU JOUR (P4.0) ════════════════════ */

let cashExpected = 0, CASH_CLOSING = null;

function initCash() {
    const canView = hasPerm("cash.view");
    $("cash-day-wrap").style.display = canView ? "" : "none";
    $("cash-history-card").style.display = canView ? "" : "none";
    if (!$("cash-day").value) $("cash-day").value = localDay();
    $("cash-day").max = localDay();
    loadCash();
    if (canView) loadCashHistory();
}

const cashStat = (v, l, sub, cls = "", id = "") => `<div class="stat-card ${cls}"><div class="lbl">${l}</div><div class="val"${id ? ` id="${id}"` : ""}>${v}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
const cashExportBtns = day => `<div class="export-btns">
    <button class="btn-o btn-sm" onclick="exportClosing('${esc(day)}','pdf')">PDF</button>
    <button class="btn-o btn-sm" onclick="exportClosing('${esc(day)}','xlsx')">Excel</button>
    <button class="btn-o btn-sm" onclick="exportClosing('${esc(day)}','docx')">Word</button></div>`;

async function loadCash() {
    try {
        const qs = hasPerm("cash.view") ? "?day=" + encodeURIComponent($("cash-day").value) : "";
        const d = await api("/api/cash" + qs);
        CASH_CLOSING = d.closing;
        let h = "";
        if (d.closing) {
            const c = d.closing, r = c.report || {}, a = r.activity || {}, o = a.orders || {};
            h += `<div class="cash-closed"><div><b>Journée du ${frDay(c.day)} clôturée</b> par ${esc(c.created_by)} le ${esc(new Date(c.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }))}.
                Le rapport ci-dessous est figé.${c.reference ? `<div class="mt-8">Référence du bordereau : <b id="cash-ref" style="font-size:1.15em;letter-spacing:.04em">${esc(c.reference)}</b></div>` : ""}</div>
                <div class="export-btns"><button class="btn btn-sm" onclick="printBordereau('${esc(c.day)}')">Bordereau de versement</button>${cashExportBtns(c.day)}</div></div>
              <div class="rp-kpis mt-16">
                ${cashStat(fmt(c.expected_cash), "Attendu en caisse", `${fmt(c.cash_in)} reçus − ${fmt(c.expenses_cash)} de dépenses`)}
                ${cashStat(fmt(c.counted_cash), "Compté")}
                ${cashStat((c.diff > 0 ? "+" : "") + fmt(c.diff), "Écart", c.note ? esc(c.note) : "", c.diff === 0 ? "pos" : "neg")}
                ${cashStat(fmt(c.momo), "Mobile Money")}
              </div>
              <div class="rp-minor"><span>Commandes <b>${o.n || 0}</b> · ${fmt(o.ca || 0)}</span><span>Livrées <b>${a.delivered || 0}</b></span>
                <span>Crédit <b>${a.credit?.n || 0}</b> (${fmt(a.credit?.v || 0)})</span><span>Annulées <b>${o.cancelled_n || 0}</b></span></div>`;
            if (c.late_n) h += `<p class="card-sub">Inclut ${c.late_n} paiement(s) de jours précédents saisis hors ligne (${fmt(c.late_cash)} en espèces).</p>`;
            if (d.after_close?.n) h += `<div class="alert-box mt-8">${d.after_close.n} paiement(s) (${fmt(d.after_close.v)}) reçus ce jour après la clôture : ils seront comptés dans la clôture suivante.</div>`;
            $("cash-close-form").hidden = true;
        } else {
            const s = d.summary;
            cashExpected = s.expected_cash;
            h += `<div class="rp-kpis mt-8">
                ${cashStat(fmt(s.cash), "Reçu en espèces", `${s.n} paiement${s.n > 1 ? "s" : ""}`)}
                ${cashStat(fmt(s.expenses_cash), "Dépenses en espèces", s.expenses_other ? fmt(s.expenses_other) + " payées autrement" : "")}
                ${cashStat(fmt(s.expected_cash), "Attendu dans la caisse", "", "hero", "cash-expected")}
                ${cashStat(fmt(s.momo), "Reçu en Mobile Money")}
              </div>`;
            if (s.late.n) h += `<p class="card-sub">Dont ${s.late.n} paiement(s) de jours précédents pas encore clôturés (saisie hors ligne ou journée non clôturée) : ${fmt(s.late.cash)} en espèces.</p>`;
            if (s.cancelled.n) h += `<div class="alert-box mt-8">${s.cancelled.n} paiement(s) (${fmt(s.cancelled.v)}) concernent des commandes annulées depuis : vérifiez s'ils ont été remboursés.</div>`;
            h += `<h3 class="mt-16">Par caissier</h3><div style="overflow-x:auto"><table><thead><tr><th>Caissier</th><th class="text-right">Paiements</th><th class="text-right">Espèces</th><th class="text-right">Mobile Money</th></tr></thead><tbody>`;
            h += s.byUser.map(u => `<tr><td>${esc(u.user)}</td><td class="text-right">${u.n}</td><td class="text-right">${fmt(u.cash)}</td><td class="text-right">${fmt(u.momo)}</td></tr>`).join("")
                || `<tr><td colspan="4" class="text-center" style="padding:16px;color:var(--txt2)">Aucun paiement à clôturer</td></tr>`;
            h += "</tbody></table></div>";
            if (!d.can_close) h += `<p class="card-sub mt-8">${esc(d.reason || "")}</p>`;
            $("cash-close-form").hidden = !d.can_close;
        }
        $("cash-content").innerHTML = h;
        updateCashDiff();
    } catch (e) { toast(e.message, "err") }
}

function updateCashDiff() {
    const v = $("cash-counted").value, box = $("cash-diff");
    if (v === "") { box.textContent = ""; box.className = "cash-diff"; return; }
    const diff = Math.round(+v) - cashExpected;
    box.textContent = diff === 0 ? "Pas d'écart" : "Écart : " + (diff > 0 ? "+" : "") + fmt(diff);
    box.className = "cash-diff " + (diff === 0 ? "ok" : "bad");
}

async function closeCash() {
    const counted = $("cash-counted").value;
    if (counted === "") return toast("Saisissez le montant compté", "err");
    const body = { counted_cash: +counted, note: $("cash-note").value.trim() };
    if (hasPerm("cash.view")) body.day = $("cash-day").value;
    if (!confirm("Clôturer la journée ? La caisse et le rapport du jour seront figés.")) return;
    try {
        const c = await api("/api/cash/close", "POST", body);
        $("cash-counted").value = ""; $("cash-note").value = "";
        toast("Journée clôturée — référence " + (c.reference || ""), "ok");
        CASH_CLOSING = c;
        await loadCash();
        printBordereau(c.day);
        if (hasPerm("cash.view")) loadCashHistory();
    } catch (e) { toast(e.message, "err") }
}

/* Bordereau de versement : accompagne l'argent remis au superviseur ou au gérant,
   qui saisit sa référence dans Finances pour valider le versement. */
async function printBordereau(day) {
    try {
        const c = CASH_CLOSING && CASH_CLOSING.day === day ? CASH_CLOSING : await api("/api/cash/report/" + encodeURIComponent(day));
        printDoc({
            title: `${S.shop_name || "Light Pressing"} — Bordereau de versement`,
            subtitle: `Référence ${c.reference || "—"} · clôture du ${frDay(c.day)}`,
            sections: [{ kv: [["Référence", c.reference || "—"], ["Journée du", frDay(c.day)], ["Clôturée par", c.created_by],
                ["Clôturée le", new Date(c.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })],
                ["Espèces attendues (F)", c.expected_cash], ["Espèces comptées et remises (F)", c.counted_cash], ["Écart de caisse (F)", c.diff],
                ["Remarque", c.note || "—"], ["Mobile Money du jour (F, pas dans l'enveloppe)", c.momo], ["Destination", "Caisse comptabilité"]] },
                { heading: "Signatures", kv: [["Remis par (caisse)", " "], ["Reçu par (superviseur / gérant)", " "], ["Date de réception", " "]] }]
        });
    } catch (e) { toast(e.message, "err") }
}

async function exportClosing(day, fmtName) {
    try {
        const c = CASH_CLOSING && CASH_CLOSING.day === day ? CASH_CLOSING : await api("/api/cash/report/" + encodeURIComponent(day));
        downloadDoc(fmtName, closingDoc(c), "cloture_" + day);
    } catch (e) { toast(e.message, "err") }
}

async function loadCashHistory() {
    try {
        const rows = await api("/api/cash/history");
        let h = `<table><thead><tr><th>Jour</th><th>Par</th><th class="text-right">Attendu</th><th class="text-right">Compté</th><th class="text-right">Écart</th><th>Remarque</th><th></th></tr></thead><tbody>`;
        if (!rows.length) h += `<tr><td colspan="7" class="text-center" style="padding:16px;color:var(--txt2)">Aucune clôture</td></tr>`;
        rows.forEach(c => {
            h += `<tr><td style="white-space:nowrap"><a href="#" onclick="$('cash-day').value='${esc(c.day)}';loadCash();scrollTo(0,0);return false">${frDay(c.day)}</a></td><td>${esc(c.created_by)}</td><td class="text-right">${fmt(c.expected_cash)}</td><td class="text-right">${fmt(c.counted_cash)}</td><td class="text-right" style="color:${c.diff === 0 ? "inherit" : "var(--danger)"}">${c.diff > 0 ? "+" : ""}${fmt(c.diff)}</td><td>${esc(c.note || "")}</td><td style="white-space:nowrap">${cashExportBtns(c.day)}</td></tr>`;
        });
        $("cash-history").innerHTML = h + "</tbody></table>";
    } catch (e) { toast(e.message, "err") }
}


/* ══════ SECTION 14f2 : FINANCES (tableau de bord, versements par bordereau) ══ */

let FIN = null, FIN_CLOSING = null;

function initFinances() {
    if (!$("fin-to").value) {
        const d = new Date(); d.setDate(d.getDate() - 29);
        $("fin-from").value = localDay(d); $("fin-to").value = localDay();
    }
    $("fin-deposit-card").hidden = !hasPerm("deposits.manage");
    loadFinances();
}

async function loadFinances() {
    try {
        const d = FIN = await api(`/api/finances?from=${encodeURIComponent($("fin-from").value)}&to=${encodeURIComponent($("fin-to").value)}`);
        const t = d.to_deposit, o = d.open, p = d.period;
        let h = `<div class="rp-kpis">
            ${cashStat(fmt(d.ca.today), "Chiffre d'affaires du jour", `${d.ca.today_n} commande${d.ca.today_n > 1 ? "s" : ""}`, "hero", "fin-ca-today")}
            ${cashStat(fmt(d.ca.month), "Chiffre d'affaires du mois")}
            ${cashStat(fmt(d.ca.total), "Chiffre d'affaires total", "Depuis le début, hors dettes antérieures", "", "fin-ca-total")}
            ${cashStat(fmt(d.paid_today.cash + d.paid_today.momo), "Encaissé aujourd'hui", `${fmt(d.paid_today.cash)} espèces · ${fmt(d.paid_today.momo)} Mobile Money`)}
          </div>
          <div class="rp-kpis mt-8">
            ${cashStat(fmt(t.cash), "Clôtures pas encore versées", `${t.n} clôture${t.n > 1 ? "s" : ""} en espèces (hors Mobile Money)`, t.late_n ? "neg" : "", "fin-to-deposit")}
            ${cashStat(fmt(o.expected), "Espèces non clôturées", `${fmt(o.cash_in)} reçus − ${fmt(o.expenses_cash)} de dépenses`)}
            ${cashStat(fmt(d.in_shop), "Total espèces à la boutique", "Clôturé non versé + non clôturé", "", "fin-in-shop")}
            <div class="stat-card" id="fin-creances-kpi" hidden><div class="lbl">Créances clients</div><div class="val" id="fin-creances-total">…</div><div class="sub"><a href="#" onclick="nav('creances');return false" id="fin-creances-sub"></a></div></div>
          </div>`;
        if (t.late_n) h += `<div class="alert-box mt-8">${t.late_n} clôture${t.late_n > 1 ? "s" : ""} de plus d'un jour ${t.late_n > 1 ? "attendent" : "attend"} encore d'être versée${t.late_n > 1 ? "s" : ""} à la comptabilité.</div>`;
        h += `<h3 class="mt-16">Sur la période du ${frDay(d.from)} au ${frDay(d.to)}</h3>
          <div class="rp-minor"><span>Chiffre d'affaires <b>${fmt(d.ca.period)}</b></span><span>Clôtures <b>${p.closings_n}</b></span>
            <span>Espèces reçues <b>${fmt(p.cash_in)}</b></span><span>Mobile Money <b>${fmt(p.momo)}</b></span>
            <span>Écarts de caisse <b style="color:${p.diff ? "var(--danger)" : "inherit"}">${p.diff > 0 ? "+" : ""}${fmt(p.diff)}</b></span>
            <span>Versé à la comptabilité <b>${fmt(p.deposits)}</b> (${p.deposits_n})</span></div>`;
        $("fin-content").innerHTML = h;

        let w = `<table><thead><tr><th>Clôture du</th><th>Référence</th><th>Par</th><th class="text-right">Espèces comptées</th><th></th></tr></thead><tbody>`;
        if (!t.closings.length) w += `<tr><td colspan="5" class="text-center" style="padding:16px;color:var(--txt2)">Tout est versé</td></tr>`;
        t.closings.slice().reverse().forEach(c => {
            w += `<tr><td style="white-space:nowrap">${frDay(c.day)}</td><td><code>${esc(c.reference || "")}</code></td><td>${esc(c.created_by)}</td><td class="text-right">${fmt(c.counted_cash)}</td><td>${c.late ? '<span class="badge badge-danger">En retard</span>' : ""}</td></tr>`;
        });
        $("fin-waiting").innerHTML = w + "</tbody></table>";

        const canManage = hasPerm("deposits.manage");
        let v = `<table><thead><tr><th>Versé le</th><th>Référence</th><th>Clôture du</th><th class="text-right">Bordereau</th><th class="text-right">Reçu</th><th>Remarque</th><th>Validé par</th>${canManage ? "<th></th>" : ""}</tr></thead><tbody>`;
        if (!d.deposits.length) v += `<tr><td colspan="8" class="text-center" style="padding:16px;color:var(--txt2)">Aucun versement sur la période</td></tr>`;
        d.deposits.forEach(x => {
            const gap = x.counted_cash != null ? x.amount - x.counted_cash : 0;
            v += `<tr><td style="white-space:nowrap">${frDay(x.day)}</td><td><code>${esc(x.reference || "—")}</code></td><td>${x.closing_day ? frDay(x.closing_day) : "—"}</td>
              <td class="text-right">${x.counted_cash != null ? fmt(x.counted_cash) : "—"}</td>
              <td class="text-right" style="color:${gap ? "var(--danger)" : "inherit"}">${fmt(x.amount)}</td><td>${esc(x.note || "")}</td><td>${esc(x.created_by)}</td>
              ${canManage ? `<td style="white-space:nowrap"><button class="btn-o btn-sm" onclick="printDepositReceipt(${+x.id})">Reçu</button> <button class="btn-o btn-sm btn-danger-ghost" onclick="deleteDeposit(${+x.id})">Annuler</button></td>` : ""}</tr>`;
        });
        $("fin-deposits").innerHTML = v + "</tbody></table>";

        let k = `<table><thead><tr><th>Jour</th><th>Référence</th><th>Par</th><th class="text-right">Attendu</th><th class="text-right">Compté</th><th class="text-right">Écart</th><th class="text-right">Mobile Money</th><th>Versement</th></tr></thead><tbody>`;
        if (!d.closings.length) k += `<tr><td colspan="8" class="text-center" style="padding:16px;color:var(--txt2)">Aucune clôture sur la période</td></tr>`;
        const canCash = pageAllowed("cash") && hasPerm("cash.view");
        d.closings.forEach(x => {
            const day = canCash ? `<a href="#" onclick="openClosing('${esc(x.day)}');return false">${frDay(x.day)}</a>` : frDay(x.day);
            const dep = x.deposit_id ? `${frDay(x.deposit_day)} · ${esc(x.deposit_by)}` : x.legacy ? '<span style="color:var(--ink-3)">Ancien versement</span>' : !(x.counted_cash > 0) ? '<span style="color:var(--ink-3)">Rien à verser</span>' : '<span style="color:var(--warn)">À verser</span>';
            k += `<tr><td style="white-space:nowrap">${day}</td><td><code>${esc(x.reference || "")}</code></td><td>${esc(x.created_by)}</td><td class="text-right">${fmt(x.expected_cash)}</td><td class="text-right">${fmt(x.counted_cash)}</td><td class="text-right" style="color:${x.diff === 0 ? "inherit" : "var(--danger)"}" title="${esc(x.note || "")}">${x.diff > 0 ? "+" : ""}${fmt(x.diff)}</td><td class="text-right">${fmt(x.momo)}</td><td style="white-space:nowrap">${dep}</td></tr>`;
        });
        $("fin-closings").innerHTML = k + "</tbody></table>";
        if (hasPerm("creances.view")) loadFinanceCreances();
    } catch (e) { toast(e.message, "err") }
}

async function loadFinanceCreances() {
    try {
        const r = await api("/api/creances");
        $("fin-creances-kpi").hidden = false;
        $("fin-creances-total").textContent = fmt(r.total_due);
        $("fin-creances-sub").textContent = `${r.count} client${r.count > 1 ? "s" : ""} · voir les créances`;
    } catch (_) {}
}

function openClosing(day) { $("cash-day").value = day; nav("cash"); }

/* Étape 1 : la référence du bordereau → la clôture correspondante. */
async function findDepositClosing() {
    const ref = $("fin-ref").value.trim();
    FIN_CLOSING = null;
    $("fin-dep-form").hidden = true;
    if (!ref) return toast("Saisissez la référence du bordereau", "err");
    try {
        const c = await api("/api/finances/closing?ref=" + encodeURIComponent(ref));
        let h = `<div class="rp-minor"><span>Clôture du <b>${frDay(c.day)}</b></span><span>Par <b>${esc(c.created_by)}</b></span>
            <span>Espèces comptées <b>${fmt(c.counted_cash)}</b></span><span>Écart de caisse <b>${c.diff > 0 ? "+" : ""}${fmt(c.diff)}</b></span>
            <span>Mobile Money (pas dans l'enveloppe) <b>${fmt(c.momo)}</b></span></div>`;
        if (c.deposit_id) {
            h += `<div class="alert-box mt-8">Déjà versée le ${frDay(c.deposit_day)} (${fmt(c.deposited)}, validé par ${esc(c.deposit_by)}).</div>`;
        } else if (c.blocked) {
            h += `<div class="alert-box mt-8">${esc(c.blocked)}</div>`;
        } else {
            FIN_CLOSING = c;
            $("fin-amount").value = c.counted_cash;
            $("fin-note").value = "";
            $("fin-dep-form").hidden = false;
            updateDepositGap();
        }
        $("fin-closing-info").innerHTML = h;
    } catch (e) { $("fin-closing-info").innerHTML = `<div class="alert-box">${esc(e.message)}</div>` }
}

function updateDepositGap() {
    const box = $("fin-gap");
    if (!FIN_CLOSING || $("fin-amount").value === "") { box.textContent = ""; box.className = "cash-diff"; return; }
    const gap = Math.round(+$("fin-amount").value) - FIN_CLOSING.counted_cash;
    box.textContent = gap === 0 ? "Conforme au bordereau" : "Écart : " + (gap > 0 ? "+" : "") + fmt(gap) + " (remarque obligatoire)";
    box.className = "cash-diff " + (gap === 0 ? "ok" : "bad");
}

/* Étape 2 : valider le montant reçu. */
async function saveDeposit() {
    if (!FIN_CLOSING) return toast("Recherchez d'abord le bordereau", "err");
    const body = { reference: FIN_CLOSING.reference, amount: +$("fin-amount").value, note: $("fin-note").value.trim() };
    if (!(body.amount > 0)) return toast("Indiquez le montant reçu", "err");
    if (body.amount !== FIN_CLOSING.counted_cash && !body.note) return toast("Montant différent du bordereau : expliquez dans la remarque", "err");
    if (!confirm(`Valider la réception de ${fmt(body.amount)} pour la clôture du ${frDay(FIN_CLOSING.day)} ?`)) return;
    try {
        const d = await api("/api/finances/deposits", "POST", body);
        toast("Versement validé", "ok");
        $("fin-ref").value = ""; $("fin-closing-info").innerHTML = ""; $("fin-dep-form").hidden = true; FIN_CLOSING = null;
        await loadFinances();
        printDepositReceipt(d.id);
    } catch (e) { toast(e.message, "err") }
}

function printDepositReceipt(id) {
    const x = FIN && FIN.deposits.find(d => d.id === id);
    if (!x) return;
    const gap = x.counted_cash != null ? x.amount - x.counted_cash : 0;
    printDoc({
        title: `${S.shop_name || "Light Pressing"} — Reçu de versement`,
        subtitle: `${x.reference || ""} · versé le ${frDay(x.day)} à la ${x.destination || "caisse comptabilité"}`,
        sections: [{ kv: [["Référence du bordereau", x.reference || "—"], ["Clôture du", x.closing_day ? frDay(x.closing_day) : "—"],
            ["Clôturée par", x.closed_by || "—"], ["Montant du bordereau (F)", x.counted_cash ?? "—"], ["Montant reçu (F)", x.amount],
            ["Écart (F)", gap], ["Remarque", x.note || "—"], ["Reçu par", x.created_by]] },
            { heading: "Signatures", kv: [["Remis par (caisse)", " "], ["Reçu par (comptabilité)", " "]] }]
    });
}

async function deleteDeposit(id) {
    if (!confirm("Annuler ce versement ? La clôture redevient « à verser ». L'annulation reste dans le journal.")) return;
    try { await api("/api/finances/deposits/" + id, "DELETE"); toast("Versement annulé", "ok"); loadFinances(); }
    catch (e) { toast(e.message, "err") }
}


/* ══════ SECTION 14g : COMMANDES PRÊTES NON RETIRÉES (P4.8) ═════════ */

let PICKUP = null;

async function loadPickup() {
    const box = $("pickup-list");
    try {
        PICKUP = await api("/api/reminders");
        const s = PICKUP.settings;
        $("pickup-auto").checked = s.auto;
        $("pickup-after").value = s.after; $("pickup-every").value = s.every; $("pickup-max").value = s.max;
        $("pickup-settings").hidden = !hasPerm("settings.manage");
        $("pickup-push-off").hidden = PICKUP.push_enabled;
        const rows = PICKUP.orders;
        const due = rows.reduce((a, o) => a + Math.max(0, o.balance), 0);
        $("pickup-summary").innerHTML = rows.length
            ? `<b>${rows.length}</b> commande${rows.length > 1 ? "s" : ""} prête${rows.length > 1 ? "s" : ""} · <b>${fmt(due)}</b> restant à encaisser`
            : "";
        if (!rows.length) { box.innerHTML = `<div class="empty">${icon("check")}<div>Tout le linge prêt a été retiré.</div></div>`; return; }
        box.innerHTML = `<div style="overflow-x:auto"><table class="pickup-table"><thead><tr><th>Commande</th><th>Client</th><th class="text-right">Prête depuis</th><th class="text-right">Reste dû</th><th>Relances</th><th></th></tr></thead><tbody>${rows.map((o, i) => `
          <tr class="${o.days >= (s.after || 3) ? "pickup-late" : ""}">
            <td><a href="#" onclick="showOrder(${+o.id});return false"><b>${esc(o.code)}</b></a></td>
            <td class="truncate">${esc(o.client_name)}<div class="card-sub">${esc(o.phone || "pas de numéro")}</div></td>
            <td class="text-right"><span class="pickup-days">${o.days} j</span></td>
            <td class="text-right">${o.balance > 0 ? fmt(o.balance) : '<span style="color:var(--success)">Soldé</span>'}</td>
            <td class="card-sub">${o.reminders ? `${o.reminders} · dernière ${esc(o.last_channel === "push" ? "notification" : "WhatsApp")} le ${esc(new Date(o.last_reminder_at).toLocaleDateString("fr-FR"))}` : "aucune"}${o.push ? '<div><span class="badge badge-pret">notifications actives</span></div>' : ""}</td>
            <td style="white-space:nowrap">
              ${o.phone ? `<button class="btn btn-sm btn-wa" onclick="remindWhatsApp(${i})">${icon("message")} WhatsApp</button>` : ""}
              ${o.push && PICKUP.push_enabled && hasPerm("orders.status") ? `<button class="btn-o btn-sm" onclick="remindPush(${i})">${icon("bell")} Notifier</button>` : ""}
            </td>
          </tr>`).join("")}</tbody></table></div>`;
    } catch (e) { toast(e.message, "err") }
}

function pickupMessage(o) {
    const shop = S.shop_name || "le pressing";
    let m = `Bonjour ${o.client_name},\nVotre linge (commande ${o.code}) est prêt chez ${shop}`;
    m += o.days > 1 ? ` depuis ${o.days} jours.` : ".";
    if (o.balance > 0) m += `\nReste à régler : ${fmtN(o.balance)} F.`;
    m += `\nNous vous attendons !`;
    if (o.link) m += `\nSuivre vos commandes : ${o.link}`;
    if (S.shop_phone) m += `\nAppel / WhatsApp : ${S.shop_phone}`;
    return m + appInvite();
}

async function remindWhatsApp(i) {
    const o = PICKUP && PICKUP.orders[i];
    if (!o) return;
    window.open(`https://wa.me/${waPhone(o.phone)}?text=${encodeURIComponent(pickupMessage(o))}`, "_blank", "noopener");
    try { await api(`/api/reminders/${+o.id}/whatsapp`, "POST", {}); loadPickup(); } catch (e) { toast(e.message, "err") }
}

async function remindPush(i) {
    const o = PICKUP && PICKUP.orders[i];
    if (!o) return;
    try { await api(`/api/reminders/${+o.id}/push`, "POST", {}); toast("Notification envoyée à " + o.client_name, "ok"); loadPickup(); }
    catch (e) { toast(e.message, "err") }
}

/* Liens de suivi jamais envoyés : un bouton WhatsApp par client. */
let LINKS = [];
async function loadPortalLinks() {
    const box = $("links-list");
    if (!box) return;
    try {
        LINKS = (await api("/api/reminders/links")).clients;
        $("links-summary").innerHTML = LINKS.length
            ? `<b>${LINKS.length}</b> client${LINKS.length > 1 ? "s" : ""} sans lien de suivi : envoyez-le, il reste valable pour toutes ses commandes.`
            : "Tous les clients en cours ont reçu leur lien de suivi.";
        box.innerHTML = LINKS.length ? `<div style="overflow-x:auto"><table class="pickup-table"><thead><tr><th>Client</th><th>Commandes en cours</th><th></th></tr></thead><tbody>${LINKS.map((c, i) => `
          <tr><td class="truncate">${esc(c.name)}<div class="card-sub">${esc(c.phone)}</div></td>
            <td>${c.orders} · ${esc(c.last_code)}</td>
            <td style="white-space:nowrap"><button class="btn btn-sm btn-wa" onclick="sendLinkWhatsApp(${i})">${icon("message")} Envoyer le lien</button></td></tr>`).join("")}</tbody></table></div>` : "";
    } catch (e) { box.innerHTML = ""; }
}

async function sendLinkWhatsApp(i) {
    const c = LINKS[i];
    if (!c) return;
    window.open(portalWaUrl({ name: c.name, phone: c.phone, url: c.url }), "_blank", "noopener");
    await markPortalSent(c.id);
    loadPortalLinks();
}

// Le lien de suivi est parti (WhatsApp ouvert depuis la caisse) : le client sort de la liste « à envoyer ».
async function markPortalSent(clientId) {
    if (!(+clientId > 0)) return;
    try { await api(`/api/reminders/links/${+clientId}/sent`, "POST", {}); } catch (e) {}
}

async function savePickupSettings() {
    try {
        await api("/api/reminders/settings", "PUT", { auto: $("pickup-auto").checked, after: +$("pickup-after").value, every: +$("pickup-every").value, max: +$("pickup-max").value });
        toast("Réglages des relances enregistrés", "ok");
    } catch (e) { toast(e.message, "err") }
}

/* ══════ SECTION 15 : MODAL & ÉCOUTEURS GLOBAUX ══════════════════ */

// Dernier clic : la fenêtre s'ouvre depuis le bouton qui l'a demandée.
let LAST_PTR = null;
document.addEventListener("pointerdown", ev => { LAST_PTR = { x: ev.clientX, y: ev.clientY, t: performance.now() } }, true);
function originFrom(m) {
    const box = m.querySelector(".modal");
    if (!box) return;
    if (!LAST_PTR || performance.now() - LAST_PTR.t > 1500) { box.style.removeProperty("--ox"); box.style.removeProperty("--oy"); return; }
    const r = box.getBoundingClientRect();
    box.style.setProperty("--ox", (LAST_PTR.x - r.left) + "px");
    box.style.setProperty("--oy", (LAST_PTR.y - r.top) + "px");
}

function showModal(t) {
    const m = $("generic-modal");
    // Annule une fermeture en cours : sinon la fin de l'animation refermait la nouvelle fenêtre.
    clearTimeout(closeModal.timer);
    const wasOpen = m.classList.contains("open") && !m.classList.contains("closing");
    $("generic-modal-body").innerHTML = t, m.classList.remove("closing"), m.classList.add("open");
    if (!wasOpen) originFrom(m);
}

/* Reflet et légère inclinaison des cartes KPI sous la souris (une mise à jour par image) */
if (matchMedia("(hover: hover) and (pointer: fine)").matches && !REDUCED_MOTION) {
    let raf = 0, last = null;
    document.addEventListener("pointermove", ev => {
        last = ev;
        if (raf) return;
        raf = requestAnimationFrame(() => {
            raf = 0;
            const k = last.target.closest && last.target.closest(".kpi");
            if (!k || document.documentElement.classList.contains("fx-lite")) return;
            const r = k.getBoundingClientRect(), x = (last.clientX - r.left) / r.width, y = (last.clientY - r.top) / r.height;
            k.style.setProperty("--mx", x * 100 + "%"); k.style.setProperty("--my", y * 100 + "%");
            k.style.setProperty("--ry", ((x - .5) * 6).toFixed(2) + "deg"); k.style.setProperty("--rx", ((.5 - y) * 6).toFixed(2) + "deg");
        });
    }, { passive: true });
}

/* Effets visuels : auto (allégés si l'appareil est lent), complets ou allégés.
   Le choix est gardé sur cet appareil. */
const FX_LABEL = { auto: "Effets : auto", full: "Effets : complets", lite: "Effets : allégés" };
function fxMode() { try { return localStorage.getItem("lp_fx") || "auto" } catch (_) { return "auto" } }
function applyFx(slow) {
    const mode = fxMode();
    const lite = mode === "lite" || (mode === "auto" && (slow || FX_SLOW));
    document.documentElement.classList.toggle("fx-lite", lite);
    const b = $("fx-btn"); if (b) b.title = FX_LABEL[mode] + (mode === "auto" ? (lite ? " (allégés sur cet appareil)" : " (complets sur cet appareil)") : "") + ". Cliquer pour changer.";
}
let FX_SLOW = (navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2 || !!(navigator.connection && navigator.connection.saveData);
try { FX_SLOW = FX_SLOW || sessionStorage.getItem("lp_fx_slow") === "1" } catch (_) {}
function cycleFx() {
    const next = { auto: "full", full: "lite", lite: "auto" }[fxMode()];
    try { localStorage.setItem("lp_fx", next) } catch (_) {}
    applyFx(); toast(FX_LABEL[next]);
}
// Mesure de fluidité : si l'écran affiche moins de ~30 images/s pendant deux
// secondes au démarrage, on passe en effets allégés (mode auto seulement).
(function probeFx() {
    applyFx();
    if (FX_SLOW || fxMode() !== "auto") return;
    const t = []; let prev = 0;
    const tick = now => {
        if (prev) t.push(now - prev);
        prev = now;
        if (t.length < 120) return requestAnimationFrame(tick);
        t.sort((a, b) => a - b);
        if (t[t.length >> 1] > 34) { FX_SLOW = true; try { sessionStorage.setItem("lp_fx_slow", "1") } catch (_) {} applyFx(); }
    };
    setTimeout(() => !document.hidden && requestAnimationFrame(tick), 1500);
})();

// Fenêtre avec titre, contenu et boutons (utilisée par « Nouveau client »).
function modal(title, body, actions) {
    showModal(`<h3>${esc(title)}</h3>${body}<div class="actions"><button class="btn-o" onclick="closeModal()">Annuler</button>${actions || ""}</div>`);
}

function closeModal() {
    const m = $("generic-modal");
    if (!m.classList.contains("open") || m.classList.contains("closing")) return;
    m.classList.add("closing");
    clearTimeout(closeModal.timer);
    closeModal.timer = setTimeout(() => m.classList.remove("open", "closing"), 250);
}

$("os-chips").addEventListener("click", ev => {
    const b = ev.target.closest("button[data-s]"); if (!b) return;
    $("os-status").value = b.dataset.s; syncOrderChips(); ordersPage = 1; loadOrders();
});
let osTimer; $("os-q").addEventListener("input", () => { clearTimeout(osTimer); osTimer = setTimeout(() => { ordersPage = 1; loadOrders(); }, 300); });
$("os-q").addEventListener("keydown", t => {
    "Enter" === t.key && loadOrders()
});

document.addEventListener("keydown", t => {
    "Escape" === t.key && closeModal()
});

/* P3.5 (ripple) supprimé : la refonte (#16) avait retiré le CSS .ripple, donc
   le <span> ajouté à chaque clic n'était jamais animé ni retiré et, dans un
   bouton inline-flex, prenait sa largeur/hauteur : le bouton grossissait à
   chaque clic. Le retour visuel au clic est assuré par :active (app.css). */


/* ══════ ESPACE CLIENT : lien personnel (WhatsApp) ═══════════════════
   Chaque client a un lien permanent vers son espace de suivi (/client/…).
   Envoyer : ouvre WhatsApp avec le message prérempli.
   Nouveau lien : l'ancien ne marche plus (téléphone perdu, lien transféré).
   Révoquer : plus aucun accès ni notification. */
function portalLinkButtons(id) {
    var h = '<div id="portal-link-box" style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center">' +
        '<strong style="font-size:.9rem">Espace client :</strong>' +
        '<button class="btn btn-sm" style="background:#25D366;border:none;color:#fff" onclick="sendPortalLink(' + id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/></svg> Envoyer le lien</button>' +
        '<button class="btn-o btn-sm" onclick="copyPortalLink(' + id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg> Copier</button>';
    if (hasPerm('clients.edit')) h +=
        '<button class="btn-o btn-sm" onclick="resetPortalLink(' + id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg> Nouveau lien</button>' +
        '<button class="btn-o btn-sm btn-danger-ghost" onclick="revokePortalLink(' + id + ')"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg> Révoquer</button>';
    return h + '</div>';
}
function portalWaUrl(r) {
    var p = String(r.phone || '').replace(/\D/g, '');
    if (p.length === 9) p = '237' + p;
    var msg = 'Bonjour ' + r.name + ',\nVoici votre espace personnel pour suivre vos vêtements chez ' + (S.shop_name || 'Light Pressing') +
        ' : étapes, montant restant à payer et notifications.\n\n' + r.url +
        appInvite();
    return 'https://wa.me/' + p + '?text=' + encodeURIComponent(msg);
}
async function sendPortalLink(id) {
    try { var r = await api('/api/clients/' + id + '/portal-link'); window.open(portalWaUrl(r), '_blank'); markPortalSent(id); }
    catch (e) { toast(e.message, 'err'); }
}
async function copyPortalLink(id) {
    try { var r = await api('/api/clients/' + id + '/portal-link'); await navigator.clipboard.writeText(r.url); toast('Lien copié !', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
}
async function resetPortalLink(id) {
    if (!confirm("Créer un nouveau lien ? L'ancien ne marchera plus et le client devra recevoir le nouveau.")) return;
    try { var r = await api('/api/clients/' + id + '/portal-link', { method: 'POST' }); toast('Nouveau lien créé', 'ok'); window.open(portalWaUrl(r), '_blank'); }
    catch (e) { toast(e.message, 'err'); }
}
async function revokePortalLink(id) {
    if (!confirm("Révoquer le lien ? Le client n'aura plus accès à son espace ni aux notifications.")) return;
    try { await api('/api/clients/' + id + '/portal-link', { method: 'DELETE' }); toast('Lien révoqué', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
}

