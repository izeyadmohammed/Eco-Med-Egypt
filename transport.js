// transport.js — لوحة شركة النقل الطبي
const $ = id => document.getElementById(id);

let me = null;
let requests = [];
let hospitalsMeta = {};

function renderFleet() {
  if (!me) return;
  $("trWelcomeTitle").textContent = "أهلاً، " + me.name;
  $("trLicenseBadge").textContent = "🛡️ ترخيص: " + (me.license_number || "معتمد");
  const fleet = me.fleet_types || [];
  $("fleetBadges").innerHTML = fleet.map(f => {
    const v = VEHICLES[f] || VEHICLES.small_van;
    return `<span class="fleet-pill">${v.icon} ${esc(v.label)}</span>`;
  }).join("");
}

function draw() {
  const availableList = requests.filter(r => r.status === "pending");
  const mineActive = requests.filter(r => r.transport_company_id === me.id && (r.status === "transit" || r.status === "arrived"));
  const mineDone = requests.filter(r => r.transport_company_id === me.id && r.status === "closed");
  const mineWeight = requests
    .filter(r => r.transport_company_id === me.id)
    .reduce((s, r) => s + Number(r.quantity || 0), 0);

  $("trAvailable").textContent = availableList.length;
  $("trActive").textContent = mineActive.length;
  $("trCompleted").textContent = mineDone.length;
  $("trWeight").textContent = mineWeight.toFixed(1);

  const q = $("trSearch").value.trim().toLowerCase();
  const flt = $("trFilter").value;
  const myFleet = me.fleet_types || [];

  const rows = requests.filter(r => {
    const isMine = r.transport_company_id === me.id;
    const matchFlt =
      flt === "all" ||
      (flt === "available" && r.status === "pending") ||
      (flt === "mine" && isMine) ||
      (flt === "closed" && isMine && r.status === "closed");
    const code = reqCode(r.id).toLowerCase();
    const hosp = (r.hospital_name || "").toLowerCase();
    const veh = ((VEHICLES[r.vehicle_type] || {}).label || "").toLowerCase();
    const matchQ = !q || code.includes(q) || hosp.includes(q) || veh.includes(q);
    return matchFlt && matchQ;
  });

  $("trEmpty").hidden = rows.length > 0;
  $("trBody").innerHTML = rows.map(r => {
    const h = hospitalsMeta[r.hospital_name];
    const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
    const icon = WASTE_ICONS[r.waste_type] || "♻️";
    const fleetMatches = !myFleet.length || myFleet.includes(r.vehicle_type);

    let actionBtn = `<span class="cell-date">مكتمل ✅</span>`;
    if (r.status === "pending") {
      actionBtn = fleetMatches
        ? `<button type="button" class="button button-primary button-sm" data-act="transit" data-id="${esc(r.id)}">🚚 قبول وبدء النقل</button>`
        : `<span class="cell-date">🚫 خارج أسطول شركتك</span>`;
    } else if (r.status === "transit" && r.transport_company_id === me.id) {
      actionBtn = `<button type="button" class="button button-primary button-sm" data-act="arrived" data-id="${esc(r.id)}">🏭 تأكيد الوصول للمنشأة</button>
        <a class="button button-secondary button-sm" href="tracking.html?req=${encodeURIComponent(r.id)}">🛰️ الخريطة</a>
        <span class="cell-date">${r.driver_name ? "السائق: " + esc(r.driver_name) : "بدون سائق بعد"}</span>`;
    } else if (r.status === "arrived" && r.transport_company_id === me.id) {
      actionBtn = `<button type="button" class="button button-secondary button-sm" data-act="closed" data-id="${esc(r.id)}">✅ إتمام التسليم</button>
        <span class="cell-date">${r.driver_name ? "السائق: " + esc(r.driver_name) : "بدون سائق"}</span>`;
    }

    return `<tr>
      <td data-label="رقم الطلب"><span class="request-id">${esc(reqCode(r.id))}</span></td>
      <td data-label="المستشفى والموقع">
        <div class="cell-val">
          <strong>${esc(r.hospital_name)}</strong>
          ${h ? `<div class="cell-sub">
            <a href="${esc(mapLink(h.location, h.address))}" target="_blank" rel="noopener">📍 الخريطة</a> •
            <a href="tel:${esc(h.phone)}" dir="ltr" class="ltr-inline">📞 ${esc(h.phone)}</a>
          </div>` : ""}
        </div>
      </td>
      <td data-label="التصنيف والوزن">
        <div class="cell-val">
          <span>${icon} ${esc(WASTE[r.waste_type] || r.waste_type)} — <strong>${esc(r.quantity)} كجم</strong></span>
          ${r.priority === "high" ? '<span class="tag-high">عاجل</span>' : ""}
        </div>
      </td>
      <td data-label="السيارة المطلوبة">
        <div class="cell-val">
          <span>${v.icon} ${esc(v.label)}</span>
          <small class="cell-date">${fleetMatches ? "متوافق مع أسطولك ✓" : "خارج نطاق أسطولك المسجل"}</small>
        </div>
      </td>
      <td data-label="الحالة"><span class="status status-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span></td>
      <td data-label="إجراء النقل" class="td-actions">${actionBtn}</td>
    </tr>`;
  }).join("");
}

async function load(silent = false) {
  try {
    const res = await apiFetch("/api/requests");
    requests = res.requests || [];
    hospitalsMeta = res.hospitalsMeta || {};
    draw();
  } catch (err) {
    if (!silent) {
      $("trEmpty").hidden = false;
      $("trEmpty").classList.add("error");
      $("trEmpty").textContent = err.message;
    }
  }
}

// فريق السائقين: قائمة سائقي الشركة وإسناد الشحنات اللي بدأت النقل
let team = { drivers: [], assignable: [] };

function drawTeam() {
  const list = team.drivers || [];
  $("drvTeamEmpty").hidden = list.length > 0;
  $("drvTeam").innerHTML = list.map(d => {
    const cur = d.current;
    return `<div class="demo-btn" style="cursor:default">
      <strong>${esc(d.name)}</strong>
      <small dir="ltr" style="text-align:start">${esc(d.phone || "")}</small>
      <small>${cur ? `في شحنة ${esc(cur.code)} — ${esc(cur.hospital_name)}` : "متاح للاسناد"}</small>
    </div>`;
  }).join("");

  const assignable = team.assignable || [];
  $("assignBar").hidden = !(assignable.length && list.length);
  if (!assignable.length || !list.length) return;

  const shipVal = $("assignShipment").value;
  $("assignShipment").innerHTML = assignable.map(s =>
    `<option value="${esc(s.id)}">${esc(s.code)} — ${esc(s.hospital_name)}${s.driver_name ? " (السائق: " + esc(s.driver_name) + ")" : ""}</option>`
  ).join("");
  if (shipVal && assignable.some(s => s.id === shipVal)) $("assignShipment").value = shipVal;

  const drvVal = $("assignDriver").value;
  $("assignDriver").innerHTML = list.map(d =>
    `<option value="${esc(d.id)}">${esc(d.name)}</option>`
  ).join("");
  if (drvVal && list.some(d => d.id === drvVal)) $("assignDriver").value = drvVal;
}

async function loadTeam(silent = false) {
  try {
    team = await apiFetch("/api/transport/drivers");
    drawTeam();
  } catch (err) {
    if (!silent) toast(err.message, "error");
  }
}

$("assignBtn").onclick = async () => {
  const requestId = $("assignShipment").value;
  const driverId = $("assignDriver").value;
  if (!requestId || !driverId) return;
  const btn = $("assignBtn");
  btn.disabled = true;
  try {
    await apiFetch("/api/transport/assign", {
      method: "POST",
      body: JSON.stringify({ requestId, driverId })
    });
    toast("تم إسناد الشحنة للسائق", "success");
    await Promise.all([load(true), loadTeam(true)]);
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
};

$("trBody").addEventListener("click", async e => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  btn.disabled = true;
  try {
    await apiFetch(`/api/requests/${encodeURIComponent(btn.dataset.id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: btn.dataset.act })
    });
    toast("تم تحديث حالة الشحنة إلى: " + (STATUS[btn.dataset.act] || btn.dataset.act), "success");
    await load(true);
  } catch (err) {
    toast(err.message, "error");
    btn.disabled = false;
  }
});

$("trSearch").addEventListener("input", draw);
$("trFilter").addEventListener("change", draw);

$("exportTransportBtn").onclick = () => {
  const mine = requests.filter(r => r.transport_company_id === me.id);
  if (!mine.length) return toast("لا توجد شحنات مخصصة لشركتك لتصديرها", "warn");
  exportCSV(
    `EcoMed-Transport-${me.name}.csv`,
    ["رقم الطلب", "المستشفى", "نوع المخلفات", "الوزن (كجم)", "نوع السيارة", "الحالة", "التاريخ"],
    mine.map(r => [
      reqCode(r.id),
      r.hospital_name,
      WASTE[r.waste_type] || r.waste_type,
      r.quantity,
      (VEHICLES[r.vehicle_type] || VEHICLES.small_van).label,
      STATUS[r.status] || r.status,
      fmtDate(r.created_at)
    ])
  );
};

(async () => {
  me = await initPageSession("transport");
  if (!me) return;
  renderFleet();
  await load();
  await loadTeam();
  setInterval(() => { load(true).catch(() => {}); }, 12000);
  setInterval(() => { loadTeam(true).catch(() => {}); }, 20000);
})();
