// admin.js — إدارة المستشفيات وشركات النقل وطلبات شحن المحافظ (للمالك)
const $ = id => document.getElementById(id);

const list = $("hospitalsList");
const transList = $("transportsList");
const hospSearch = $("hospSearch");
const hospTypeFilter = $("hospTypeFilter");
const hospFilter = $("hospFilter");
const transSearch = $("transSearch");
const transFilter = $("transFilter");

let hospitals = [];
let transports = [];
let reqStatsByHosp = {};
let reqStatsByTrans = {};
let passTarget = null; // { kind: 'hospital' | 'transport', id }

// تبديل بين المستشفيات وشركات النقل
$("tabManageHospitals").onclick = () => {
  $("tabManageHospitals").classList.add("active");
  $("tabManageTransports").classList.remove("active");
  $("hospitalsPanel").hidden = false;
  $("transportsPanel").hidden = true;
  $("topupsPanel").hidden = true;
  $("visitsPanel").hidden = true;
};

$("tabManageTransports").onclick = () => {
  $("tabManageTransports").classList.add("active");
  $("tabManageHospitals").classList.remove("active");
  $("transportsPanel").hidden = false;
  $("hospitalsPanel").hidden = true;
  $("topupsPanel").hidden = true;
  $("visitsPanel").hidden = true;
};

async function render() {
  try {
    const res = await apiFetch("/api/admin/overview");
    hospitals = res.hospitals || [];
    transports = res.transports || [];
    reqStatsByHosp = res.reqStatsByHosp || {};
    reqStatsByTrans = res.reqStatsByTrans || {};

    $("hospTotal").textContent = hospitals.length;
    $("hospApproved").textContent = hospitals.filter(h => h.status === "approved").length;
    $("hospPending").textContent = hospitals.filter(h => h.status !== "approved").length;

    $("transTotal").textContent = transports.length;
    $("transApproved").textContent = transports.filter(t => t.status === "approved").length;
    $("transPending").textContent = transports.filter(t => t.status !== "approved").length;

    drawHospitals();
    drawTransports();
    if (!$("topupsPanel").hidden) loadTopups();
  } catch (err) {
    list.innerHTML = `<div class="empty-state error">${esc(err.message)}</div>`;
  }
}

function drawHospitals() {
  const q = hospSearch.value.trim().toLowerCase();
  const tf = hospTypeFilter.value;
  const st = hospFilter.value;

  const filtered = hospitals.filter(u => {
    const ok = u.status === "approved";
    const hType = u.hospital_type || "private";
    const matchSt = st === "all" || (st === "approved" ? ok : !ok);
    const matchType = tf === "all" || hType === tf;
    const matchQ = !q ||
      (u.hospital_name || "").toLowerCase().includes(q) ||
      (u.phone || "").includes(q) ||
      (u.email || "").toLowerCase().includes(q) ||
      (u.address || "").toLowerCase().includes(q);
    return matchSt && matchType && matchQ;
  });

  if (!filtered.length) {
    list.innerHTML = '<div class="empty-state">لا توجد مستشفيات مطابقة للبحث.</div>';
    return;
  }

  list.innerHTML = filtered.map(u => {
    const ok = u.status === "approved";
    const isGov = u.hospital_type === "government";
    const stInfo = reqStatsByHosp[u.hospital_name] || { count: 0, weight: 0, spent: 0 };
    return `<article class="hospital-card">
      <div class="hospital-info">
        <div class="hospital-head">
          <strong>🏥 ${esc(u.hospital_name)}</strong>
          <span class="badge-soft">${isGov ? "🏛️ حكومي" : "🏥 خاص"}</span>
          <span class="status ${ok ? "status-arrived" : "status-pending"}">${ok ? "حساب مفعّل" : "في انتظار الموافقة"}</span>
        </div>
        <div class="hospital-meta">
          <span>📞 <a href="tel:${esc(u.phone)}" dir="ltr" class="ltr-inline">${esc(u.phone)}</a></span>
          ${u.email ? `<span>📧 <span dir="ltr" class="ltr-inline">${esc(u.email)}</span></span>` : ""}
          <span class="hosp-address">📍 ${esc(u.address)}</span>
          <a href="${esc(mapLink(u.location, u.address))}" target="_blank" rel="noopener noreferrer">🗺️ الخريطة ↗</a>
        </div>
        <div class="hospital-meta">
          <span>💳 الرصيد: <strong>${fmtMoney(u.wallet_balance || 0)}</strong></span>
          <span>📦 الطلبات: <strong>${stInfo.count}</strong></span>
          <span>⚖️ الأوزان: <strong>${Number(stInfo.weight || 0).toFixed(1)} كجم</strong></span>
        </div>
      </div>

      <div class="row-actions">
        ${u.has_tax_registry ? `<button class="button button-secondary button-sm" data-act="tax" data-id="${esc(u.id)}">📄 السجل الضريبي</button>` : ""}
        <button class="button ${ok ? "button-secondary" : "button-primary"} button-sm" data-act="status" data-id="${esc(u.id)}" data-to="${ok ? "pending" : "approved"}">
          ${ok ? "⏸️ إيقاف مؤقت" : "✅ تفعيل الحساب"}
        </button>
        <button class="button button-secondary button-sm" data-act="pass" data-id="${esc(u.id)}">🔑 كلمة المرور</button>
        <button class="button button-danger" data-act="del" data-id="${esc(u.id)}">🗑️ حذف</button>
      </div>
    </article>`;
  }).join("");
}

function drawTransports() {
  const q = transSearch.value.trim().toLowerCase();
  const st = transFilter.value;

  const filtered = transports.filter(t => {
    const ok = t.status === "approved";
    const matchSt = st === "all" || (st === "approved" ? ok : !ok);
    const matchQ = !q ||
      (t.company_name || "").toLowerCase().includes(q) ||
      (t.phone || "").includes(q) ||
      (t.email || "").toLowerCase().includes(q) ||
      (t.license_number || "").toLowerCase().includes(q);
    return matchSt && matchQ;
  });

  if (!filtered.length) {
    transList.innerHTML = '<div class="empty-state">لا توجد شركات نقل مطابقة للبحث.</div>';
    return;
  }

  transList.innerHTML = filtered.map(t => {
    const ok = t.status === "approved";
    const stInfo = reqStatsByTrans[t.id] || { count: 0, weight: 0 };
    const fleetStr = (t.fleet_types || []).map(f => (VEHICLES[f] ? `${VEHICLES[f].icon} ${VEHICLES[f].label}` : f)).join(" • ");
    return `<article class="hospital-card">
      <div class="hospital-info">
        <div class="hospital-head">
          <strong>🚚 ${esc(t.company_name)}</strong>
          <span class="badge-soft">ترخيص: ${esc(t.license_number)}</span>
          <span class="status ${ok ? "status-arrived" : "status-pending"}">${ok ? "شركة معتمدة" : "في انتظار الموافقة"}</span>
        </div>
        <div class="hospital-meta">
          <span>📞 <a href="tel:${esc(t.phone)}" dir="ltr" class="ltr-inline">${esc(t.phone)}</a></span>
          ${t.email ? `<span>📧 <span dir="ltr" class="ltr-inline">${esc(t.email)}</span></span>` : ""}
          <span class="hosp-address">📍 ${esc(t.address)}</span>
        </div>
        <div class="hospital-meta">
          <span>🚐 الأسطول: <strong>${esc(fleetStr || "غير محدد")}</strong></span>
          <span>📦 الشحنات المنفذة: <strong>${stInfo.count}</strong></span>
        </div>
      </div>

      <div class="row-actions">
        ${t.license_doc ? `<button class="button button-secondary button-sm" data-tact="doc" data-id="${esc(t.id)}">📄 وثيقة الترخيص</button>` : ""}
        <button class="button ${ok ? "button-secondary" : "button-primary"} button-sm" data-tact="status" data-id="${esc(t.id)}" data-to="${ok ? "pending" : "approved"}">
          ${ok ? "⏸️ إيقاف مؤقت" : "✅ اعتماد الشركة"}
        </button>
        <button class="button button-secondary button-sm" data-tact="pass" data-id="${esc(t.id)}">🔑 كلمة المرور</button>
        <button class="button button-danger" data-tact="del" data-id="${esc(t.id)}">🗑️ حذف</button>
      </div>
    </article>`;
  }).join("");
}

hospSearch.addEventListener("input", drawHospitals);
hospTypeFilter.addEventListener("change", drawHospitals);
hospFilter.addEventListener("change", drawHospitals);
transSearch.addEventListener("input", drawTransports);
transFilter.addEventListener("change", drawTransports);

function showDocPreview(title, dataUrl) {
  $("docModalTitle").textContent = title;
  const isSafeDataImg = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(dataUrl || "");
  $("docModalBody").innerHTML = isSafeDataImg
    ? `<img src="${dataUrl}" alt="${esc(title)}" style="max-width:100%; border-radius:12px;">`
    : '<p class="empty-state">لا توجد صورة صالحة للعرض.</p>';
  $("docModal").hidden = false;
}

$("closeDocModal").onclick = () => { $("docModal").hidden = true; };
$("docModal").addEventListener("click", e => {
  if (e.target.id === "docModal") $("docModal").hidden = true;
});

list.addEventListener("click", async e => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const h = hospitals.find(x => String(x.id) === b.dataset.id);
  if (!h) return;

  if (b.dataset.act === "tax") {
    try {
      const r = await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id) + "/tax-registry");
      return showDocPreview("السجل الضريبي — " + h.hospital_name, r.tax_registry);
    } catch (err) {
      return alert(err.message);
    }
  }
  if (b.dataset.act === "del") {
    if (!confirm(`حذف حساب المستشفى "${h.hospital_name}" نهائياً؟ سيُحذف الحساب وكل طلباته ورصيده، ولا يمكن التراجع.`)) return;
    try {
      await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id), { method: "DELETE" });
      toast("تم حذف حساب المستشفى", "info");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.act === "status") {
    try {
      await apiFetch("/api/admin/hospitals/" + encodeURIComponent(h.id), {
        method: "PATCH",
        body: JSON.stringify({ status: b.dataset.to })
      });
      toast(b.dataset.to === "approved" ? "تم تفعيل حساب المستشفى" : "تم إيقاف الحساب", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.act === "pass") {
    passTarget = { kind: "hospital", id: h.id };
    $("passModalTitle").textContent = "تغيير كلمة المرور — " + h.hospital_name;
    $("newPassInput").value = "";
    $("passModal").hidden = false;
  }
});

transList.addEventListener("click", async e => {
  const b = e.target.closest("button[data-tact]");
  if (!b) return;
  const t = transports.find(x => String(x.id) === b.dataset.id);
  if (!t) return;

  if (b.dataset.tact === "doc") {
    return showDocPreview("ترخيص شركة النقل — " + t.company_name, t.license_doc);
  }
  if (b.dataset.tact === "del") {
    if (!confirm(`حذف شركة النقل "${t.company_name}" نهائياً؟ سيُحذف الحساب وبيانات الأسطول، ولا يمكن التراجع.`)) return;
    try {
      await apiFetch("/api/admin/transports/" + encodeURIComponent(t.id), { method: "DELETE" });
      toast("تم حذف شركة النقل", "info");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.tact === "status") {
    try {
      await apiFetch("/api/admin/transports/" + encodeURIComponent(t.id), {
        method: "PATCH",
        body: JSON.stringify({ status: b.dataset.to })
      });
      toast(b.dataset.to === "approved" ? "تم اعتماد شركة النقل" : "تم إيقاف شركة النقل", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (b.dataset.tact === "pass") {
    passTarget = { kind: "transport", id: t.id };
    $("passModalTitle").textContent = "تغيير كلمة المرور — " + t.company_name;
    $("newPassInput").value = "";
    $("passModal").hidden = false;
  }
});

$("closePassModal").onclick = () => { $("passModal").hidden = true; };
$("passModal").addEventListener("click", e => {
  if (e.target.id === "passModal") $("passModal").hidden = true;
});

$("passForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!passTarget) return;
  const p = $("newPassInput").value.trim();
  if (p.length < 6) return toast("كلمة المرور يجب أن تكون 6 أحرف على الأقل", "warn");
  const base = passTarget.kind === "hospital" ? "/api/admin/hospitals/" : "/api/admin/transports/";
  try {
    await apiFetch(base + encodeURIComponent(passTarget.id), {
      method: "PATCH",
      body: JSON.stringify({ password: p })
    });
    toast("تم تحديث كلمة المرور بنجاح", "success");
    $("passModal").hidden = true;
  } catch (err) {
    toast(err.message, "error");
  }
});


// --- طلبات شحن المحافظ (تحويل يدوي) ---
let topups = [];
let currentTopup = null;

const TOPUP_STATUS = {
  pending: "في انتظار المراجعة",
  approved: "تمت الموافقة",
  rejected: "مرفوض",
  canceled: "ملغي"
};

function methodLabel(method) {
  return method === "wallet" ? "📱 محفظة موبايل" : "⚡ إنستاباي";
}

function topupStatusClass(status) {
  if (status === "approved") return "status-arrived";
  if (status === "pending") return "status-pending";
  return "status-closed";
}

function setTopupBadge(count) {
  const badge = $("topupBadge");
  badge.hidden = !count;
  badge.textContent = count;
}

async function loadTopups() {
  try {
    const status = $("topupFilter").value;
    const res = await apiFetch("/api/admin/topup-requests?status=" + encodeURIComponent(status));
    topups = res.requests || [];
    setTopupBadge(res.pendingCount || 0);
    drawTopups();
  } catch (err) {
    $("topupsList").innerHTML = `<div class="empty-state error">${esc(err.message)}</div>`;
  }
}

function drawTopups() {
  const list = $("topupsList");
  if (!topups.length) {
    list.innerHTML = '<div class="empty-state">لا توجد طلبات شحن في هذا التصنيف.</div>';
    return;
  }
  list.innerHTML = topups.map(r => `
    <article class="hospital-card">
      <div class="hospital-info">
        <div class="hospital-head">
          <strong>🏥 ${esc(r.hospital_name)}</strong>
          <span class="badge-soft">${methodLabel(r.method)}</span>
          <span class="status ${topupStatusClass(r.status)}">${esc(TOPUP_STATUS[r.status] || r.status)}</span>
        </div>
        <div class="hospital-meta">
          <span>💰 المبلغ: <strong>${fmtMoney(r.amount)}</strong></span>
          <span>📱 من: <span dir="ltr">${esc(r.sender_number || "—")}</span></span>
          ${r.reference ? `<span>🔖 مرجع: <span dir="ltr">${esc(r.reference)}</span></span>` : ""}
        </div>
        <div class="hospital-meta">
          <span>🕒 ${esc(fmtDate(r.created_at))}</span>
          ${r.decided_at ? `<span>✅ القرار: ${esc(fmtDate(r.decided_at))}</span>` : ""}
          ${r.admin_note ? `<span>📝 ${esc(r.admin_note)}</span>` : ""}
        </div>
        ${r.note ? `<div class="hospital-meta"><span>🗒️ ${esc(r.note)}</span></div>` : ""}
      </div>
      <div class="row-actions">
        <button class="button button-primary button-sm" data-topup="${esc(r.id)}">${r.status === "pending" ? "🔍 مراجعة الطلب" : "👁️ تفاصيل"}</button>
      </div>
    </article>`).join("");
}

function openTopupModal(id) {
  const r = topups.find(x => String(x.id) === String(id));
  if (!r) return;
  currentTopup = r;
  $("topupModalTitle").textContent = "مراجعة طلب شحن — " + r.hospital_name;
  $("topupAdminNote").value = r.admin_note || "";
  $("topupModalBody").innerHTML = `
    <div class="detail-grid" style="margin-bottom:12px">
      <div class="detail-box"><span>المستشفى</span><strong>${esc(r.hospital_name)}</strong></div>
      <div class="detail-box"><span>المبلغ المطلوب</span><strong>${fmtMoney(r.amount)}</strong></div>
      <div class="detail-box"><span>وسيلة التحويل</span><strong>${methodLabel(r.method)}</strong></div>
      <div class="detail-box"><span>الرقم المحوّل منه</span><strong dir="ltr">${esc(r.sender_number || "—")}</strong></div>
      <div class="detail-box"><span>رقم عملية التحويل</span><strong dir="ltr">${esc(r.reference || "—")}</strong></div>
      <div class="detail-box"><span>تاريخ الطلب</span><strong>${esc(fmtDate(r.created_at))}</strong></div>
    </div>
    ${r.note ? `<div class="detail-box" style="margin-bottom:12px"><span>ملاحظة المستشفى</span><strong>${esc(r.note)}</strong></div>` : ""}
    <div id="topupReceiptBox" style="text-align:center; margin-bottom:12px">
      ${r.has_receipt ? '<p class="cell-sub">جاري تحميل صورة التحويل...</p>' : '<p class="empty-state">لا توجد صورة تحويل مرفقة.</p>'}
    </div>`;
  const canDecide = r.status === "pending";
  $("approveTopupBtn").hidden = !canDecide;
  $("rejectTopupBtn").hidden = !canDecide;
  $("topupAdminNote").disabled = !canDecide;
  $("topupModal").hidden = false;

  if (r.has_receipt) {
    const img = new Image();
    img.alt = "إثبات التحويل";
    img.style.cssText = "max-width:100%; border-radius:12px;";
    img.onload = () => {
      const box = $("topupReceiptBox");
      if (box) box.innerHTML = "";
      if (box) box.appendChild(img);
    };
    img.onerror = () => {
      const box = $("topupReceiptBox");
      if (box) box.innerHTML = '<p class="empty-state error">تعذّر تحميل صورة التحويل.</p>';
    };
    img.src = "/api/topup-requests/" + encodeURIComponent(r.id) + "/receipt";
  }
}

async function decideTopup(action) {
  if (!currentTopup) return;
  const btn = action === "approve" ? $("approveTopupBtn") : $("rejectTopupBtn");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "جاري التنفيذ...";
  try {
    const res = await apiFetch("/api/admin/topup-requests/" + encodeURIComponent(currentTopup.id), {
      method: "PATCH",
      body: JSON.stringify({ action, admin_note: $("topupAdminNote").value.trim() })
    });
    toast(
      action === "approve"
        ? `تمت الموافقة وإضافة ${fmtMoney(currentTopup.amount)} لرصيد ${currentTopup.hospital_name}`
        : "تم رفض طلب الشحن",
      action === "approve" ? "success" : "info",
      5000
    );
    $("topupModal").hidden = true;
    currentTopup = null;
    await Promise.all([loadTopups(), render()]);
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

$("tabManageTopups").onclick = () => {
  ["tabManageHospitals", "tabManageTransports"].forEach(id => {
    $(id).classList.remove("active");
    $(id).setAttribute("aria-selected", "false");
  });
  $("tabManageTopups").classList.add("active");
  $("tabManageTopups").setAttribute("aria-selected", "true");
  $("hospitalsPanel").hidden = true;
  $("transportsPanel").hidden = true;
  $("topupsPanel").hidden = false;
  $("visitsPanel").hidden = true;
  loadTopups();
};

$("topupFilter").addEventListener("change", loadTopups);
$("topupsList").addEventListener("click", e => {
  const b = e.target.closest("button[data-topup]");
  if (b) openTopupModal(b.dataset.topup);
});
$("closeTopupModal").onclick = () => { $("topupModal").hidden = true; currentTopup = null; };
$("topupModal").addEventListener("click", e => {
  if (e.target.id === "topupModal") { $("topupModal").hidden = true; currentTopup = null; }
});
$("approveTopupBtn").onclick = () => decideTopup("approve");
$("rejectTopupBtn").onclick = () => decideTopup("reject");

// --- إعدادات حسابات التحويل ---
let paySettings = null;

function fillPaySettings(s) {
  paySettings = s;
  $("setInstaNumber").value = s.instapay.number || "";
  $("setInstaName").value = s.instapay.name || "";
  $("setInstaLink").value = s.instapay.link || "";
  $("setWalletNumber").value = s.wallet.number || "";
  $("setWalletName").value = s.wallet.name || "";
  $("setPayNote").value = s.note || "";
  $("payQrStatus").textContent =
    "QR إنستاباي: " + (s.instapay.qr_url ? "مضاف" : "غير مضاف") +
    " • QR المحفظة: " + (s.wallet.qr_url ? "مضاف" : "غير مضاف");
}

async function loadPaySettings() {
  try {
    const res = await apiFetch("/api/admin/payment-settings");
    fillPaySettings(res.settings);
  } catch (err) {
    $("paySettingsMsg").textContent = err.message;
  }
}

$("paySettingsForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msgEl = $("paySettingsMsg");
  msgEl.classList.remove("error");
  msgEl.textContent = "جاري الحفظ...";
  try {
    const res = await apiFetch("/api/admin/payment-settings", {
      method: "PATCH",
      body: JSON.stringify({
        instapay: {
          number: $("setInstaNumber").value.trim(),
          name: $("setInstaName").value.trim(),
          link: $("setInstaLink").value.trim()
        },
        wallet: {
          number: $("setWalletNumber").value.trim(),
          name: $("setWalletName").value.trim()
        },
        note: $("setPayNote").value.trim()
      })
    });
    fillPaySettings(res.settings);
    msgEl.textContent = "تم حفظ إعدادات الدفع.";
    toast("تم حفظ إعدادات الدفع", "success");
  } catch (err) {
    msgEl.classList.add("error");
    msgEl.textContent = err.message;
  }
});

async function uploadQr(method, inputId) {
  const input = $(inputId);
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const dataUrl = await readImageFile(file);
    const res = await apiFetch("/api/admin/payment-settings/qr", {
      method: "POST",
      body: JSON.stringify({ method, image: dataUrl })
    });
    fillPaySettings(res.settings);
    toast("تم تحديث صورة QR", "success");
  } catch (err) {
    toast(err.message, "error");
  } finally {
    input.value = "";
  }
}

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return reject(new Error("اختر صورة صحيحة"));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("صورة غير صالحة"));
      img.onload = () => {
        const max = 1200;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$("setQrInsta").addEventListener("change", () => uploadQr("instapay", "setQrInsta"));
$("setQrWallet").addEventListener("change", () => uploadQr("wallet", "setQrWallet"));

(async () => {
  const me = await initPageSession("owner");
  if (!me) return;
  await Promise.all([render(), loadTopups(), loadPaySettings()]);
})();

// --- زيارات الموقع ---
let visitsData = { summary: null, visits: [], settings: null };

function fmtVisitTime(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      timeZone: "Africa/Cairo",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(iso));
  } catch { return "—"; }
}

$("tabManageVisits").onclick = () => {
  ["tabManageHospitals", "tabManageTransports", "tabManageTopups"].forEach(id => {
    $(id).classList.remove("active");
    $(id).setAttribute("aria-selected", "false");
  });
  $("tabManageVisits").classList.add("active");
  $("tabManageVisits").setAttribute("aria-selected", "true");
  $("hospitalsPanel").hidden = true;
  $("transportsPanel").hidden = true;
  $("topupsPanel").hidden = true;
  $("visitsPanel").hidden = false;
  loadVisits();
};

$("visitsFilter").addEventListener("change", loadVisits);

async function loadVisits() {
  const list = $("visitsList");
  try {
    const scope = $("visitsFilter").value === "all" ? "all" : "visitors";
    const res = await apiFetch("/api/admin/visits?limit=300&scope=" + scope);
    visitsData = res;
    const s = res.summary || {};
    $("visitsToday").textContent = s.today ?? 0;
    $("visitsWeek").textContent = s.week ?? 0;
    $("visitsUnique").textContent = s.uniques ?? 0;
    const last = s.last;
    $("visitsLast").textContent = last ? fmtVisitTime(last.ts) : "—";
    $("visitsLastMeta").textContent = last
      ? `${last.pageLabel || last.page} · ${last.source || "مباشر"}`
      : "لسه مفيش زيارات";
    const badge = $("visitsBadge");
    badge.hidden = !s.today;
    badge.textContent = s.today || 0;

    const settings = res.settings || {};
    if (document.activeElement !== $("visitNotifyEmail")) {
      $("visitNotifyEmail").value = settings.notifyEmail || "";
    }
    $("visitNotifyEnabled").value = settings.notifyEnabled ? "1" : "0";

    drawVisits(res.visits || []);
  } catch (err) {
    list.innerHTML = `<div class="empty-state error">${esc(err.message)}</div>`;
  }
}

function drawVisits(rows) {
  const list = $("visitsList");
  if (!rows.length) {
    list.innerHTML = '<div class="empty-state">لسه مفيش زيارات مسجّلة.</div>';
    return;
  }
  const body = rows.map(v => {
    const device = v.app ? v.app : `${v.device} · ${v.os}`;
    const tags = [
      v.isNew ? '<span class="badge-soft">جديد</span>' : "",
      v.demo ? '<span class="badge-soft">تجريبي</span>' : "",
      v.internal ? '<span class="badge-soft">إدارة</span>' : "",
      v.bot ? '<span class="badge-soft">بوت</span>' : ""
    ].filter(Boolean).join(" ");
    const place = v.countryName || v.city || "";
    return `<tr>
      <td>${esc(fmtVisitTime(v.ts))}</td>
      <td><strong>${esc(v.pageLabel || v.page)}</strong></td>
      <td>${esc(device)}<div class="cell-sub">${esc(v.browser || "")}</div></td>
      <td>${esc(v.source || "مباشر")} ${tags}</td>
      <td>${place ? esc(place) : "—"}</td>
      <td><span dir="ltr" class="ltr-inline">${esc(v.ip || "—")}</span></td>
      <td><button class="button button-secondary button-sm" data-visit-del="${esc(v.id)}">حذف</button></td>
    </tr>`;
  }).join("");

  list.innerHTML = `<div class="table-wrap"><table>
    <thead><tr>
      <th>الوقت</th><th>الصفحة</th><th>الجهاز</th><th>المصدر</th><th>المكان</th><th>IP</th><th></th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

$("visitsList").addEventListener("click", async e => {
  const btn = e.target.closest("button[data-visit-del]");
  if (!btn) return;
  btn.disabled = true;
  try {
    await apiFetch("/api/admin/visits/" + encodeURIComponent(btn.dataset.visitDel), { method: "DELETE" });
    await loadVisits();
    toast("تم حذف الزيارة", "success");
  } catch (err) {
    btn.disabled = false;
    toast(err.message, "error");
  }
});

$("clearVisitsBtn").onclick = async () => {
  if (!confirm("مسح كل سجل الزيارات؟ الأرقام هترجع صفر.")) return;
  const btn = $("clearVisitsBtn");
  btn.disabled = true;
  try {
    await apiFetch("/api/admin/visits", { method: "DELETE" });
    await loadVisits();
    toast("تم مسح السجل", "success");
  } catch (err) {
    toast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
};

$("visitNotifyForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("visitNotifyMsg");
  const btn = e.target.querySelector("button[type=submit]");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "جارٍ الحفظ...";
  msg.textContent = "";
  try {
    await apiFetch("/api/admin/visits/settings", {
      method: "PATCH",
      body: JSON.stringify({
        notifyEmail: $("visitNotifyEmail").value.trim(),
        notifyEnabled: $("visitNotifyEnabled").value === "1"
      })
    });
    msg.textContent = "تم حفظ إعدادات الإشعار.";
    msg.className = "form-message success";
    toast("تم حفظ إعدادات الإشعار", "success");
    await loadVisits();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = "form-message error";
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});
