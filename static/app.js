/* ── State ─────────────────────────────────────────────────────────────── */
let properties = [];
let people = [];
let nextSteps = [];
let pendingBroker = null;

/* ── Tabs ──────────────────────────────────────────────────────────────── */
document.querySelectorAll("nav button[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("nav button").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

/* ── Utilities ─────────────────────────────────────────────────────────── */
const fmt = {
  currency: v => v != null && v !== "" ? "$" + Number(v).toLocaleString() : "—",
  date: v => v ? new Date(v + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—",
};

function statusBadge(s) { return `<span class="badge badge-${s}">${s.replace("_", " ")}</span>`; }
function typeBadge(t)   { return `<span class="badge badge-${t}">${t}</span>`; }
function dealBadge(d)   {
  if (!d || d === "neutral") return `<span class="badge badge-neutral-deal">neutral</span>`;
  return `<span class="badge badge-${d}-deal">${d}</span>`;
}
function utilBadge(val, map) {
  if (!val || val === "unknown") return "—";
  return `<span class="badge badge-util">${map[val] || val}</span>`;
}

function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function totalCost(p) {
  const a = Number(p.asking_price) || 0;
  const r = Number(p.est_rehab_cost) || 0;
  return (a || r) ? fmt.currency(a + r) : "—";
}

/* ── API ───────────────────────────────────────────────────────────────── */
async function api(method, path, body) {
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  if (res.status === 204) return null;
  return res.json();
}

/* ── Bootstrap ─────────────────────────────────────────────────────────── */
async function loadAll() {
  [properties, people, nextSteps] = await Promise.all([
    api("GET", "/api/properties"),
    api("GET", "/api/people"),
    api("GET", "/api/nextsteps"),
  ]);
  renderProperties();
  renderPeople();
  renderNextSteps();
}
loadAll();

/* ════════════════════════════════════════════════════════════════════════
   PROPERTIES TABLE
════════════════════════════════════════════════════════════════════════ */
function renderProperties() {
  const tbody = document.getElementById("prop-tbody");
  if (!properties.length) {
    tbody.innerHTML = `<tr><td colspan="11">
      <div class="empty-state">
        <strong>No properties yet</strong>
        <p>Click "Import from Listing" to auto-fill from copied listing text, or "Add Property" to enter manually.</p>
      </div></td></tr>`;
    return;
  }
  tbody.innerHTML = properties.map(p => `
    <tr class="prop-row" onclick="openDetailModal(${p.id})">
      <td><strong>${escHtml(p.address)}</strong></td>
      <td>${typeBadge(p.property_type)}</td>
      <td>${statusBadge(p.status)}</td>
      <td>${dealBadge(p.deal_score)}</td>
      <td>${fmt.currency(p.asking_price)}</td>
      <td>${totalCost(p)}</td>
      <td>${p.acreage != null ? p.acreage + " ac" : "—"}</td>
      <td>${escHtml(p.zoning) || "—"}</td>
      <td>${utilBadge(p.water_source, {well:"Well", municipal:"Municipal"})}</td>
      <td>${utilBadge(p.sewer_type, {septic:"Septic", connected:"Connected"})}</td>
      <td onclick="event.stopPropagation()">
        <button class="btn btn-ghost btn-sm" onclick="openPropertyModal(${p.id})">Edit</button>
      </td>
    </tr>`).join("");
}

document.getElementById("add-property-btn").addEventListener("click", () => {
  pendingBroker = null;
  openPropertyModal(null);
});

/* ════════════════════════════════════════════════════════════════════════
   DETAIL MODAL
════════════════════════════════════════════════════════════════════════ */
function openDetailModal(id) {
  const p = properties.find(x => x.id === id);
  if (!p) return;

  document.getElementById("dm-address").textContent = p.address;

  // Badges
  const badges = document.getElementById("dm-badges");
  badges.innerHTML = typeBadge(p.property_type) + " " + statusBadge(p.status) + " " + dealBadge(p.deal_score);

  // Grid of fields
  const fields = [
    ["Asking Price",       fmt.currency(p.asking_price)],
    ["Est. Rehab Cost",    fmt.currency(p.est_rehab_cost)],
    ["Total Cost",         totalCost(p)],
    ["Proj. Airbnb / mo",  fmt.currency(p.proj_airbnb_revenue)],
    ["Acreage",            p.acreage != null ? p.acreage + " ac" : "—"],
    ["Zoning",             escHtml(p.zoning) || "—"],
    ["Water Source",       p.water_source === "well" ? "Well" : p.water_source === "municipal" ? "Municipal" : "Unknown"],
    ["Sewer",              p.sewer_type === "septic" ? "Septic" : p.sewer_type === "connected" ? "Connected" : "Unknown"],
    ["Distance from NYC",  escHtml(p.distance_from_nyc) || "—"],
  ];

  document.getElementById("dm-grid").innerHTML = fields.map(([label, val]) => `
    <div class="detail-item">
      <div class="detail-label">${label}</div>
      <div class="detail-value">${val}</div>
    </div>`).join("");

  // Deal scorecard rubric
  const rubricSection = document.getElementById("dm-rubric-section");
  const rubricEl = document.getElementById("dm-rubric");
  if (p.deal_analysis && Array.isArray(p.deal_analysis)) {
    rubricEl.innerHTML = p.deal_analysis.map(item => `
      <div class="rubric-row">
        <span class="rubric-dot rubric-${item.score}"></span>
        <div class="rubric-body">
          <span class="rubric-category">${escHtml(item.category)}</span>
          <span class="rubric-reason">${escHtml(item.reason)}</span>
        </div>
        <span class="rubric-badge rubric-badge-${item.score}">${item.score}</span>
      </div>`).join("");
    rubricSection.style.display = "block";
  } else {
    rubricSection.style.display = "none";
  }

  // Notes
  const notesSection = document.getElementById("dm-notes-section");
  if (p.notes) {
    document.getElementById("dm-notes").textContent = p.notes;
    notesSection.style.display = "block";
  } else {
    notesSection.style.display = "none";
  }

  // Listing link
  const listingSection = document.getElementById("dm-listing-section");
  if (p.listing_url) {
    document.getElementById("dm-listing-link").href = p.listing_url;
    listingSection.style.display = "block";
  } else {
    listingSection.style.display = "none";
  }

  // Edit button
  document.getElementById("dm-edit-btn").onclick = () => {
    document.getElementById("detail-modal").classList.remove("open");
    openPropertyModal(id);
  };

  document.getElementById("detail-modal").classList.add("open");
}

document.getElementById("detail-modal").querySelector(".modal-close")
  .addEventListener("click", () => document.getElementById("detail-modal").classList.remove("open"));
document.getElementById("detail-modal").addEventListener("click", e => {
  if (e.target === document.getElementById("detail-modal"))
    document.getElementById("detail-modal").classList.remove("open");
});

/* ════════════════════════════════════════════════════════════════════════
   PROPERTY EDIT MODAL
════════════════════════════════════════════════════════════════════════ */
function openPropertyModal(id, prefill) {
  const p = id ? properties.find(x => x.id === id) : null;
  const data = prefill || p || {};
  const modal = document.getElementById("property-modal");
  modal.querySelector(".modal-header h3").textContent = p ? "Edit Property" : "Add Property";
  modal.querySelector("#pm-id").value = p?.id ?? "";
  modal.querySelector("#pm-address").value       = data.address ?? "";
  modal.querySelector("#pm-asking_price").value  = data.asking_price ?? "";
  modal.querySelector("#pm-listing_url").value   = data.listing_url ?? "";
  modal.querySelector("#pm-property_type").value = data.property_type ?? "house";
  modal.querySelector("#pm-status").value        = data.status ?? "active";
  modal.querySelector("#pm-acreage").value       = data.acreage ?? "";
  modal.querySelector("#pm-est_rehab_cost").value       = data.est_rehab_cost ?? "";
  modal.querySelector("#pm-proj_airbnb_revenue").value  = data.proj_airbnb_revenue ?? "";
  modal.querySelector("#pm-distance_from_nyc").value    = data.distance_from_nyc ?? "";
  modal.querySelector("#pm-zoning").value        = data.zoning ?? "";
  modal.querySelector("#pm-water_source").value  = data.water_source ?? "unknown";
  modal.querySelector("#pm-sewer_type").value    = data.sewer_type ?? "unknown";
  modal.querySelector("#pm-deal_score").value    = data.deal_score ?? "neutral";
  modal.querySelector("#pm-notes").value         = data.notes ?? "";

  // Show delete button only when editing
  const deleteBtn = modal.querySelector("#pm-delete-btn");
  deleteBtn.style.display = p ? "inline-flex" : "none";
  deleteBtn.onclick = () => deleteProperty(p.id);

  modal.classList.add("open");
}

document.querySelectorAll("#property-modal .modal-close").forEach(btn =>
  btn.addEventListener("click", () => document.getElementById("property-modal").classList.remove("open"))
);
document.getElementById("property-modal").addEventListener("click", e => {
  if (e.target === document.getElementById("property-modal"))
    document.getElementById("property-modal").classList.remove("open");
});

document.getElementById("property-form").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target;
  const id = f.querySelector("#pm-id").value;
  const data = {
    address:             f.querySelector("#pm-address").value.trim(),
    asking_price:        f.querySelector("#pm-asking_price").value || null,
    listing_url:         f.querySelector("#pm-listing_url").value.trim() || null,
    property_type:       f.querySelector("#pm-property_type").value,
    status:              f.querySelector("#pm-status").value,
    acreage:             f.querySelector("#pm-acreage").value || null,
    est_rehab_cost:      f.querySelector("#pm-est_rehab_cost").value || null,
    proj_airbnb_revenue: f.querySelector("#pm-proj_airbnb_revenue").value || null,
    distance_from_nyc:   f.querySelector("#pm-distance_from_nyc").value.trim() || null,
    zoning:              f.querySelector("#pm-zoning").value.trim() || null,
    water_source:        f.querySelector("#pm-water_source").value,
    sewer_type:          f.querySelector("#pm-sewer_type").value,
    deal_score:          f.querySelector("#pm-deal_score").value,
    notes:               f.querySelector("#pm-notes").value.trim() || null,
  };

  let propertyId;
  if (id) {
    const updated = await api("PUT", `/api/properties/${id}`, data);
    propertyId = updated.id;
    properties = properties.map(p => p.id === updated.id ? updated : p);
  } else {
    const created = await api("POST", "/api/properties", data);
    propertyId = created.id;
    properties.unshift(created);
  }

  document.getElementById("property-modal").classList.remove("open");

  if (pendingBroker && !id) {
    const broker = await api("POST", "/api/people", pendingBroker);
    await api("POST", `/api/properties/${propertyId}/people`, { person_id: broker.id });
    people = await api("GET", "/api/people");
    renderPeople();
    pendingBroker = null;
  }

  renderProperties();
  nextSteps = await api("GET", "/api/nextsteps");
  renderNextSteps();
});

async function deleteProperty(id) {
  if (!confirm("Delete this property? Its next steps will also be removed.")) return;
  await api("DELETE", `/api/properties/${id}`);
  properties = properties.filter(p => p.id !== id);
  nextSteps = nextSteps.filter(s => s.property_id !== id);
  document.getElementById("property-modal").classList.remove("open");
  renderProperties();
  renderNextSteps();
}

/* ════════════════════════════════════════════════════════════════════════
   IMPORT MODAL
════════════════════════════════════════════════════════════════════════ */
let importExtracted = null;

document.getElementById("import-url-btn").addEventListener("click", openImportModal);
document.getElementById("import-cancel-btn").addEventListener("click", closeImportModal);
document.getElementById("import-modal").querySelector(".modal-close")
  .addEventListener("click", closeImportModal);
document.getElementById("import-modal").addEventListener("click", e => {
  if (e.target === document.getElementById("import-modal")) closeImportModal();
});

function openImportModal() {
  importExtracted = null;
  document.getElementById("import-text-input").value = "";
  document.getElementById("import-error").style.display = "none";
  showImportInput();
  document.getElementById("import-modal").classList.add("open");
}
function closeImportModal() {
  document.getElementById("import-modal").classList.remove("open");
}
function showImportInput() {
  document.getElementById("import-input-section").style.display = "block";
  document.getElementById("import-approval-section").style.display = "none";
  document.getElementById("import-fetch-wrap").style.display = "block";
  document.getElementById("import-apply-wrap").style.display = "none";
}
function showImportApproval() {
  document.getElementById("import-input-section").style.display = "none";
  document.getElementById("import-approval-section").style.display = "block";
  document.getElementById("import-fetch-wrap").style.display = "none";
  document.getElementById("import-apply-wrap").style.display = "block";
}

document.getElementById("import-fetch-btn").addEventListener("click", async () => {
  const text = document.getElementById("import-text-input").value.trim();
  if (!text) { showImportError("Please paste some listing text first."); return; }

  document.getElementById("import-fetch-label").style.display = "none";
  document.getElementById("import-spinner").style.display = "inline";
  document.getElementById("import-fetch-btn").disabled = true;
  document.getElementById("import-error").style.display = "none";

  try {
    const result = await api("POST", "/api/import", { text });
    if (result.error) { showImportError(result.error); return; }
    importExtracted = result;
    renderApprovalUI(result);
    showImportApproval();
  } catch {
    showImportError("Network error — is the server running?");
  } finally {
    document.getElementById("import-fetch-label").style.display = "inline";
    document.getElementById("import-spinner").style.display = "none";
    document.getElementById("import-fetch-btn").disabled = false;
  }
});

function showImportError(msg) {
  const el = document.getElementById("import-error");
  el.textContent = msg;
  el.style.display = "block";
}

const FIELD_LABELS = {
  address: "Address", asking_price: "Asking Price", property_type: "Type",
  acreage: "Acreage", zoning: "Zoning", water_source: "Water Source",
  sewer_type: "Sewer", notes: "Notes", deal_score: "Deal Score",
  deal_analysis: "Deal Scorecard",
};

function renderApprovalUI(data) {
  const list = document.getElementById("import-fields-list");
  const rows = [];
  for (const [key, label] of Object.entries(FIELD_LABELS)) {
    const field = data[key];
    if (!field) continue;

    let displayVal = field.value;
    if (key === "asking_price") displayVal = fmt.currency(displayVal);
    if (key === "acreage")      displayVal = displayVal + " ac";

    // Special rendering for deal_analysis rubric
    if (key === "deal_analysis" && Array.isArray(field.value)) {
      rows.push(`
        <div class="approval-row">
          <input type="checkbox" class="approval-cb" id="ap-${key}" data-key="${key}" checked>
          <div class="approval-body">
            <div class="approval-field-name">${label}</div>
            ${field.value.map(item => `
              <div style="display:flex;align-items:center;gap:8px;margin-top:5px;">
                <span class="rubric-dot rubric-${item.score}" style="flex-shrink:0;"></span>
                <span style="font-size:12px;font-weight:600;min-width:120px;">${escHtml(item.category)}</span>
                <span style="font-size:12px;color:#57534e;">${escHtml(item.reason)}</span>
              </div>`).join("")}
          </div>
        </div>`);
      continue;
    }

    rows.push(`
      <div class="approval-row">
        <input type="checkbox" class="approval-cb" id="ap-${key}" data-key="${key}" checked>
        <div class="approval-body">
          <div class="approval-field-name">${label}</div>
          <div class="approval-value">${escHtml(String(displayVal))}</div>
          ${field.source ? `<div class="approval-source">"${escHtml(field.source)}"</div>` : ""}
        </div>
      </div>`);
  }
  list.innerHTML = rows.length ? rows.join("") : `<p style="color:#a8a29e;font-size:13px;">No fields could be extracted.</p>`;

  const brokerSection = document.getElementById("import-broker-section");
  const brokerRow = document.getElementById("import-broker-row");
  if (data.broker?.name) {
    const b = data.broker;
    brokerRow.innerHTML = `
      <div class="approval-row">
        <input type="checkbox" class="approval-cb" id="ap-broker" checked>
        <div class="approval-body">
          <div class="approval-value"><strong>${escHtml(b.name)}</strong>${b.brokerage ? " · " + escHtml(b.brokerage) : ""}</div>
          ${b.phone ? `<div class="approval-source">📞 ${escHtml(b.phone)}</div>` : ""}
          ${b.email ? `<div class="approval-source">✉️ ${escHtml(b.email)}</div>` : ""}
          ${b.source ? `<div class="approval-source">"${escHtml(b.source)}"</div>` : ""}
        </div>
      </div>`;
    brokerSection.style.display = "block";
  } else {
    brokerSection.style.display = "none";
  }
}

document.getElementById("import-back-btn").addEventListener("click", showImportInput);

document.getElementById("import-apply-btn").addEventListener("click", () => {
  if (!importExtracted) return;
  const prefill = {};
  document.querySelectorAll(".approval-cb[data-key]").forEach(cb => {
    if (!cb.checked) return;
    const field = importExtracted[cb.dataset.key];
    if (field) prefill[cb.dataset.key] = field.value;
  });
  const brokerCb = document.getElementById("ap-broker");
  pendingBroker = (brokerCb?.checked && importExtracted.broker)
    ? { name: importExtracted.broker.name, brokerage: importExtracted.broker.brokerage || null,
        phone: importExtracted.broker.phone || null, email: importExtracted.broker.email || null, role: "broker" }
    : null;
  closeImportModal();
  openPropertyModal(null, prefill);
});

/* ════════════════════════════════════════════════════════════════════════
   PEOPLE
════════════════════════════════════════════════════════════════════════ */
function renderPeople() {
  const grid = document.getElementById("people-grid");
  if (!people.length) {
    grid.innerHTML = `<div class="empty-state"><strong>No people yet</strong><p>Brokers from imported listings appear here automatically.</p></div>`;
    return;
  }
  grid.innerHTML = people.map(p => `
    <div class="person-card">
      <h3>${escHtml(p.name)}</h3>
      <div class="person-role">${escHtml(p.role)}${p.brokerage ? " · " + escHtml(p.brokerage) : ""}</div>
      ${p.phone ? `<div class="person-detail"><span class="label">Phone</span><a href="tel:${escHtml(p.phone)}">${escHtml(p.phone)}</a></div>` : ""}
      ${p.email ? `<div class="person-detail"><span class="label">Email</span><a href="mailto:${escHtml(p.email)}">${escHtml(p.email)}</a></div>` : ""}
      ${p.notes ? `<div class="person-detail"><span class="label">Notes</span>${escHtml(p.notes)}</div>` : ""}
      ${p.properties?.length ? `
        <div class="person-props">
          <div class="label">Properties</div>
          ${p.properties.map(pr => pr.listing_url
            ? `<a href="${escHtml(pr.listing_url)}" target="_blank" class="prop-tag">${escHtml(pr.address)} ↗</a>`
            : `<span class="prop-tag">${escHtml(pr.address)}</span>`
          ).join("")}
        </div>` : ""}
      <div class="card-actions">
        <button class="btn btn-ghost btn-sm" onclick="openPersonModal(${p.id})">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="deletePerson(${p.id})">Delete</button>
      </div>
    </div>`).join("");
}

document.getElementById("add-person-btn").addEventListener("click", () => openPersonModal(null));

document.getElementById("merge-duplicates-btn").addEventListener("click", async () => {
  const btn = document.getElementById("merge-duplicates-btn");
  btn.textContent = "Merging…";
  btn.disabled = true;
  const result = await api("POST", "/api/people/merge-duplicates");
  btn.textContent = "⟳ Merge Duplicates";
  btn.disabled = false;
  if (result.merged === 0) {
    alert("No duplicates found.");
  } else {
    people = await api("GET", "/api/people");
    renderPeople();
  }
});

function openPersonModal(id) {
  const p = id ? people.find(x => x.id === id) : null;
  const modal = document.getElementById("person-modal");
  modal.querySelector(".modal-header h3").textContent = p ? "Edit Person" : "Add Person";
  modal.querySelector("#ppm-id").value        = p?.id ?? "";
  modal.querySelector("#ppm-name").value      = p?.name ?? "";
  modal.querySelector("#ppm-role").value      = p?.role ?? "broker";
  modal.querySelector("#ppm-brokerage").value = p?.brokerage ?? "";
  modal.querySelector("#ppm-phone").value     = p?.phone ?? "";
  modal.querySelector("#ppm-email").value     = p?.email ?? "";
  modal.querySelector("#ppm-notes").value     = p?.notes ?? "";
  const linked = new Set((p?.properties ?? []).map(x => x.id));
  modal.querySelector("#ppm-properties").innerHTML = properties.length
    ? properties.map(pr => `
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:400;font-size:13px;">
          <input type="checkbox" value="${pr.id}" ${linked.has(pr.id) ? "checked" : ""} style="width:auto;">
          ${escHtml(pr.address)}
        </label>`).join("")
    : `<p style="color:#a8a29e;font-size:13px;">No properties yet.</p>`;
  modal.classList.add("open");
}

document.querySelectorAll("#person-modal .modal-close").forEach(btn =>
  btn.addEventListener("click", () => document.getElementById("person-modal").classList.remove("open"))
);

document.getElementById("person-form").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target;
  const id = f.querySelector("#ppm-id").value;
  const data = {
    name: f.querySelector("#ppm-name").value.trim(), role: f.querySelector("#ppm-role").value,
    brokerage: f.querySelector("#ppm-brokerage").value.trim() || null,
    phone: f.querySelector("#ppm-phone").value.trim() || null,
    email: f.querySelector("#ppm-email").value.trim() || null,
    notes: f.querySelector("#ppm-notes").value.trim() || null,
  };
  let personId;
  if (id) {
    const updated = await api("PUT", `/api/people/${id}`, data);
    personId = updated.id;
  } else {
    const created = await api("POST", "/api/people", data);
    personId = created.id;
  }
  const checked = [...f.querySelectorAll("#ppm-properties input[type=checkbox]:checked")].map(cb => Number(cb.value));
  const prev = id ? (people.find(p => p.id === Number(id))?.properties ?? []).map(x => x.id) : [];
  await Promise.all([
    ...[...checked.filter(x => !prev.includes(x))].map(pid => api("POST", `/api/properties/${pid}/people`, { person_id: personId })),
    ...[...prev.filter(x => !checked.includes(x))].map(pid => api("DELETE", `/api/properties/${pid}/people/${personId}`)),
  ]);
  people = await api("GET", "/api/people");
  document.getElementById("person-modal").classList.remove("open");
  renderPeople();
});

async function deletePerson(id) {
  if (!confirm("Delete this person?")) return;
  await api("DELETE", `/api/people/${id}`);
  people = people.filter(p => p.id !== id);
  renderPeople();
}

/* ════════════════════════════════════════════════════════════════════════
   NEXT STEPS
════════════════════════════════════════════════════════════════════════ */
function renderNextSteps() {
  const container = document.getElementById("steps-container");
  if (!nextSteps.length) {
    container.innerHTML = `<div class="empty-state"><strong>No next steps yet</strong><p>Click "Add Step" to track your to-dos.</p></div>`;
    return;
  }
  const groups = {};
  for (const s of nextSteps) {
    const key = s.property_id ?? "__none__";
    if (!groups[key]) groups[key] = { label: s.property_address || "No property", steps: [] };
    groups[key].steps.push(s);
  }
  container.innerHTML = Object.entries(groups).map(([, g]) => `
    <div class="steps-group">
      <div class="steps-group-header">
        <span>${escHtml(g.label)}</span>
        <span style="color:#a8a29e;font-weight:400">${g.steps.length} step${g.steps.length !== 1 ? "s" : ""}</span>
      </div>
      ${g.steps.map(s => `
        <div class="step-item ${s.done ? "done" : ""}">
          <input type="checkbox" class="step-check" ${s.done ? "checked" : ""} onchange="toggleStep(${s.id}, this.checked)">
          <div class="step-body">
            <div class="step-title">${escHtml(s.title)}</div>
            ${s.due_date || s.notes ? `<div class="step-meta">${s.due_date ? "Due " + fmt.date(s.due_date) : ""}${s.due_date && s.notes ? " · " : ""}${s.notes ? escHtml(s.notes) : ""}</div>` : ""}
          </div>
          <div class="step-actions">
            <button class="btn btn-ghost btn-sm" onclick="openStepModal(${s.id})">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="deleteStep(${s.id})">Del</button>
          </div>
        </div>`).join("")}
    </div>`).join("");
}

document.getElementById("add-step-btn").addEventListener("click", () => openStepModal(null));

function openStepModal(id) {
  const s = id ? nextSteps.find(x => x.id === id) : null;
  const modal = document.getElementById("step-modal");
  modal.querySelector(".modal-header h3").textContent = s ? "Edit Step" : "Add Step";
  modal.querySelector("#sm-id").value       = s?.id ?? "";
  modal.querySelector("#sm-title").value    = s?.title ?? "";
  modal.querySelector("#sm-due_date").value = s?.due_date ?? "";
  modal.querySelector("#sm-notes").value    = s?.notes ?? "";
  modal.querySelector("#sm-property_id").innerHTML = `<option value="">— No property —</option>` +
    properties.map(p => `<option value="${p.id}" ${s?.property_id === p.id ? "selected" : ""}>${escHtml(p.address)}</option>`).join("");
  modal.classList.add("open");
}

document.querySelectorAll("#step-modal .modal-close").forEach(btn =>
  btn.addEventListener("click", () => document.getElementById("step-modal").classList.remove("open"))
);

document.getElementById("step-form").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target;
  const id = f.querySelector("#sm-id").value;
  const data = {
    title: f.querySelector("#sm-title").value.trim(),
    property_id: f.querySelector("#sm-property_id").value || null,
    due_date: f.querySelector("#sm-due_date").value || null,
    notes: f.querySelector("#sm-notes").value.trim() || null,
    done: 0,
  };
  if (id) {
    data.done = nextSteps.find(s => s.id === Number(id))?.done ?? 0;
    const updated = await api("PUT", `/api/nextsteps/${id}`, data);
    nextSteps = nextSteps.map(s => s.id === updated.id ? updated : s);
  } else {
    const created = await api("POST", "/api/nextsteps", data);
    nextSteps.unshift(created);
  }
  document.getElementById("step-modal").classList.remove("open");
  renderNextSteps();
});

async function toggleStep(id, done) {
  const s = nextSteps.find(x => x.id === id);
  if (!s) return;
  const updated = await api("PUT", `/api/nextsteps/${id}`, { ...s, done: done ? 1 : 0 });
  nextSteps = nextSteps.map(x => x.id === id ? updated : x);
  renderNextSteps();
}

async function deleteStep(id) {
  if (!confirm("Delete this step?")) return;
  await api("DELETE", `/api/nextsteps/${id}`);
  nextSteps = nextSteps.filter(s => s.id !== id);
  renderNextSteps();
}

/* ── Close modals on backdrop click ──────────────────────────────────── */
document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
  backdrop.addEventListener("click", e => {
    if (e.target === backdrop) backdrop.classList.remove("open");
  });
});
