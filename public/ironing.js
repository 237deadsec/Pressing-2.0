/* ══════ REPASSAGE SEUL ═══════════════════════════════════════════
   Service « repassage » : commande par article, avec les seuls articles de
   la catégorie « Repassage » du catalogue (tarifs par taille, fixés par le
   gérant). Étapes : Déposé → (Détachage si vêtements tachés) → Repassage →
   Prêt → Livré. Le statut serveur reste « traitement » pendant le détachage
   et le repassage ; l'étape est dans orders.stage.
   Chargé après app.js : utilise ses fonctions (api, nav, esc, fmt…).
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const IRONING_CATEGORY = "Repassage";
// Service de la nouvelle commande en cours de saisie (nettoyage ou repassage).
let SERVICE = "nettoyage";
try { SERVICE = sessionStorage.getItem("pp_service") === "repassage" ? "repassage" : "nettoyage"; } catch (e) {}

const isIroningItem = c => (c && c.category || "") === IRONING_CATEGORY;

function setService(svc) {
    SERVICE = svc === "repassage" ? "repassage" : "nettoyage";
    try { sessionStorage.setItem("pp_service", SERVICE); } catch (e) {}
    // Le panier ne mélange pas les deux services.
    const before = CART.length;
    CART = CART.filter(it => { const c = CAT.find(x => x.id === it.id); return c && isIroningItem(c) === (SERVICE === "repassage"); });
    if (CART.length < before) toast("Panier vidé : nettoyage et repassage se font sur deux bons séparés", "err");
    applyServiceUI();
    renderCatalogGrid();
    renderCart();
}

function applyServiceUI() {
    const iron = SERVICE === "repassage";
    const row = document.getElementById("stained-row");
    row && row.classList.toggle("hidden", !iron);
    const sw = document.querySelector("#express-toggle b");
    sw && (sw.textContent = iron ? "Repassage express" : "Lavage express");
    const p = document.getElementById("p-neworder");
    p && p.classList.toggle("is-ironing", iron);
    if (iron) document.querySelectorAll("#order-type-tabs button").forEach((b, i) => b.classList.toggle("active", i === 2));
}

/* Étapes affichées d'une commande (détail, listes). */
function orderSteps(o) {
    if (o.service !== "repassage") return ["depose", "traitement", "pret", "livre"];
    return o.stained ? ["depose", "detachage", "repassage", "pret", "livre"] : ["depose", "repassage", "pret", "livre"];
}
function orderStepKey(o) {
    if (o.service === "repassage" && o.status === "traitement") return o.stage === "detachage" ? "detachage" : "repassage";
    return o.status;
}
function orderStepLabel(o) {
    const k = orderStepKey(o);
    return o.service === "repassage" && (k === "detachage" || k === "repassage") ? (k === "detachage" ? "Détachage" : "Repassage") : statusLabel(o.status);
}

async function advanceIroning(id) {
    try {
        await api(`/api/orders/${id}/stage`, { method: "PUT", body: JSON.stringify({ stage: "repassage" }) });
        toast("Détachage terminé : passage au repassage", "ok");
        currentPage === "ironing" ? loadIroning() : showOrder(id);
    } catch (e) { toast(e.message, "err"); }
}

async function ironingStatus(id, st) {
    try {
        await api(`/api/orders/${id}/status`, { method: "PUT", body: JSON.stringify({ status: st }) });
        toast("Étape mise à jour", "ok");
        loadIroning();
    } catch (e) { toast(e.message, "err"); }
}

function newIroningOrder() {
    nav("neworder");
    setOrderType("repassage");
}

/* Page « Repassage » : les commandes de repassage en cours, par étape. */
async function loadIroning() {
    const box = document.getElementById("ironing-board");
    if (!box) return;
    box.innerHTML = '<div class="loading"><span class="spinner"></span></div>';
    const tariffs = CAT.filter(isIroningItem);
    const unpriced = tariffs.filter(c => !(c.price > 0)).length;
    const tip = document.getElementById("ironing-tariffs");
    if (tip) {
        tip.innerHTML = !tariffs.length
            ? "Aucun tarif de repassage : ajoutez des articles dans le Catalogue, catégorie « Repassage »."
            : unpriced
                ? `${unpriced} tarif${unpriced > 1 ? "s" : ""} de repassage à 0 F : fixez les prix dans le Catalogue avant de les utiliser.`
                : `Tarifs : ${tariffs.map(c => esc(c.name.replace(/^REPASSAGE\s+/i, "")) + " " + fmt(c.price)).join(" · ")}`;
        tip.classList.toggle("alert-box", !tariffs.length || unpriced > 0);
    }
    try {
        // La liste est paginée par 50 : on lit toutes les pages de chaque étape.
        const all = async st => {
            let out = [], page = 1, pages = 1;
            do {
                const r = await api(`/api/orders?service=repassage&status=${st}&page=${page}`);
                out = out.concat((r.orders || []).filter(o => o.service === "repassage"));
                pages = r.pages || 1;
            } while (++page <= pages && page <= 40);
            return out;
        };
        const [dep, trt, prt] = await Promise.all(["depose", "traitement", "pret"].map(all));
        const cols = [
            ["depose", "À commencer", dep],
            ["detachage", "Détachage", trt.filter(o => o.stage === "detachage")],
            ["repassage", "Repassage", trt.filter(o => o.stage !== "detachage")],
            ["pret", "Prêts à retirer", prt],
        ];
        const canMove = hasPerm("orders.status");
        const card = (o, col) => {
            let btn = "";
            if (canMove) {
                if (col === "depose") btn = `<button class="btn btn-sm" onclick="event.stopPropagation();ironingStatus(${o.id},'traitement')">${o.stained ? "▶ Détachage" : "▶ Repassage"}</button>`;
                else if (col === "detachage") btn = `<button class="btn btn-sm" onclick="event.stopPropagation();advanceIroning(${o.id})">▶ Repassage</button>`;
                else if (col === "repassage") btn = `<button class="btn btn-sm" onclick="event.stopPropagation();ironingStatus(${o.id},'pret')">✅ Prêt</button>`;
            }
            const n = (o.items || []).reduce((t, i) => t + (+i.qty || 0), 0);
            return `<div class="iron-card" role="button" tabindex="0" onclick="showOrder(${o.id})" onkeydown="event.key==='Enter'&&showOrder(${o.id})">
              <div class="iron-top"><b>${esc(o.code)}</b>${o.stained ? '<span class="badge badge-traitement">Taché</span>' : ""}</div>
              <div class="iron-client">${esc(o.client_name)}</div>
              <div class="iron-meta">${n} pièce${n > 1 ? "s" : ""} · ${fmt(o.total)}${o.promise_date ? " · retrait " + frDay(o.promise_date) : ""}</div>
              ${btn}
            </div>`;
        };
        box.innerHTML = cols.map(([k, label, list]) => `<section class="iron-col" data-col="${k}">
            <h3>${label} <span class="pos-count">${list.length}</span></h3>
            ${list.map(o => card(o, k)).join("") || '<p class="iron-empty">Rien ici</p>'}
          </section>`).join("");
    } catch (e) {
        box.innerHTML = "";
        toast(e.message, "err");
    }
}

applyServiceUI();
