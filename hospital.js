// hospital.js — لوحة المستشفى: المحفظة + شحن يدوي بتحويل (إنستاباي / محفظة موبايل) + خصومات الأكثر طلباً + اختيار السيارة + الفاتورة
const $ = id => document.getElementById(id);

const body = $("requestsBody");
const empty = $("emptyState");
const form = $("requestForm");
const msg = $("formMessage");
const searchInput = $("searchInput");
const statusFilter = $("statusFilter");

let me = null;
let myRequests = [];
let walletBalance = 0;
let myDiscountInfo = { discountPercent: 0, rank: null, badgeLabel: "" };
let leaderboard = [];
let transactions = [];
let selectedReq = null;
let payMethod = "instapay";

function renderStepper(status) {
  const step = STATUS_STEP[status] || 1;
  const isFinal = status === "closed";
  return `<div class="stepper" title="${esc(STATUS[status] || status)}">
    ${[1, 2, 3, 4].map(n => `<span class="step-dot ${n <= step ? "done" : ""} ${isFinal ? "final" : ""}"></span>`).join("")}
  </div>`;
}

function updateLiveInvoice() {
  if (!me) return;
  const wasteType = $("wasteType").value;
  const vehicleType = $("vehicleType").value;
  const quantity = $("quantity").value;
  const priority = $("priority").value;
  const calc = previewInvoiceCalc({
    wasteType,
    quantity,
    priority,
    vehicleType,
    hospitalType: me.hospital_type || "private",
    discountPercent: myDiscountInfo.discountPercent || 0
  });

  $("invoiceBalanceTag").textContent = "رصيدك: " + fmtMoney(walletBalance);

  if (!calc) {
    $("invoiceLines").innerHTML = '<div class="inv-line"><span>أدخل الكمية لحساب الفاتورة</span><strong>—</strong></div>';
    $("invoiceInsufficientWarn").hidden = true;
    return;
  }

  const lines = [
    `<div class="inv-line"><span>تكلفة المعالجة (${esc(quantity)} كجم × ${WASTE_RATES[wasteType] || 10} ج.م)</span><strong>${fmtMoney(calc.wasteCost)}</strong></div>`,
    `<div class="inv-line"><span>رسوم سيارة النقل (${esc((VEHICLES[vehicleType] || VEHICLES.small_van).label)})</span><strong>${fmtMoney(calc.vehicleFee)}</strong></div>`
  ];
  if (calc.urgencyFee > 0) {
    lines.push(`<div class="inv-line"><span>رسوم الأولوية العاجلة</span><strong>${fmtMoney(calc.urgencyFee)}</strong></div>`);
  }
  if (calc.activityDiscountAmount > 0) {
    lines.push(`<div class="inv-line inv-discount"><span>🏆 خصم المستشفى الأكثر طلباً (${calc.activityDiscountPercent}%)</span><strong>-${fmtMoney(calc.activityDiscountAmount)}</strong></div>`);
  }
  if (calc.govSubsidyAmount > 0) {
    lines.push(`<div class="inv-line inv-discount"><span>🏛️ دعم المستشفيات الحكومية (${calc.govSubsidyPercent}%)</span><strong>-${fmtMoney(calc.govSubsidyAmount)}</strong></div>`);
  }
  const afterBal = Math.round((walletBalance - calc.totalAmount) * 100) / 100;
  lines.push(`<div class="inv-line inv-total"><span>إجمالي الفاتورة (يُخصم من الرصيد)</span><strong>${fmtMoney(calc.totalAmount)}</strong></div>`);
  lines.push(`<div class="inv-line inv-after"><span>الرصيد المتبقي بعد الطلب</span><strong>${afterBal >= 0 ? fmtMoney(afterBal) : "غير كافٍ"}</strong></div>`);

  $("invoiceLines").innerHTML = lines.join("");
  $("invoiceInsufficientWarn").hidden = walletBalance >= calc.totalAmount;
}

function renderWalletAndDiscounts() {
  $("walletBalance").textContent = fmtMoney(walletBalance);

  const typeBadge = $("hospTypeBadge");
  const isGov = me && me.hospital_type === "government";
  typeBadge.textContent = isGov ? "🏛️ مستشفى حكومي (دعم 10%)" : "🏥 مستشفى خاص";
  typeBadge.className = "status " + (isGov ? "status-arrived" : "status-transit");

  const discBadge = $("hospDiscountBadge");
  if (myDiscountInfo.discountPercent > 0) {
    discBadge.hidden = false;
    discBadge.textContent = `🏆 خصم النشاط: ${myDiscountInfo.discountPercent}%`;
  } else {
    discBadge.hidden = true;
  }

  const rankBadge = $("myRankBadge");
  if (myDiscountInfo.rank) {
    rankBadge.textContent = `المركز #${myDiscountInfo.rank} — خصم ${myDiscountInfo.discountPercent}%`;
    rankBadge.className = "status " + (myDiscountInfo.discountPercent > 0 ? "status-closed" : "status-pending");
  } else {
    rankBadge.textContent = "لم تبدأ بعد";
    rankBadge.className = "status status-pending";
  }

  if (myDiscountInfo.rank === 1) {
    $("discountExplain").textContent = `🎉 مستشفاك في المركز الأول كأكثر مستشفى طلباً (${myDiscountInfo.requestCount} طلبات) وتحصل على أعلى خصم 20% تلقائياً!`;
  } else if (myDiscountInfo.topHospitalName) {
    $("discountExplain").textContent = `المركز 1 يحصل على 20%، المركز 2 على 10%، والمركز 3 على 5%. أضف ${myDiscountInfo.requestsToFirst} طلبات للوصول للصدارة.`;
  }

  $("miniLeaderboard").innerHTML = leaderboard.slice(0, 3).map(row => {
    const isMe = me && row.hospitalName === me.name;
    return `<div class="leader-item ${isMe ? "is-me" : ""}">
      <span><strong>#${row.rank}</strong> ${esc(row.hospitalName)} (${row.requestCount} طلبات)</span>
      <span class="leader-disc">خصم ${row.discountPercent}%</span>
    </div>`;
  }).join("") || '<div class="leader-item"><span>لا توجد طلبات مسجلة بعد</span></div>';

  updateLiveInvoice();
}

function draw() {
  $("myTotal").textContent = myRequests.length;
  $("myPending").textContent = myRequests.filter(r => r.status === "pending").length;
  $("myTransit").textContent = myRequests.filter(r => r.status === "transit" || r.status === "arrived").length;
  $("myWeight").textContent = myRequests.reduce((s, r) => s + Number(r.quantity || 0), 0).toFixed(1);

  const q = searchInput.value.trim().toLowerCase();
  const st = statusFilter.value;

  const filtered = myRequests.filter(r => {
    const matchSt = st === "all" || r.status === st;
    const code = reqCode(r.id).toLowerCase();
    const waste = (WASTE[r.waste_type] || r.waste_type || "").toLowerCase();
    const veh = ((VEHICLES[r.vehicle_type] || {}).label || "").toLowerCase();
    const notes = (r.notes || "").toLowerCase();
    const matchQ = !q || code.includes(q) || waste.includes(q) || veh.includes(q) || notes.includes(q);
    return matchSt && matchQ;
  });

  empty.hidden = filtered.length > 0;
  empty.classList.remove("error");
  empty.textContent = myRequests.length ? "لا توجد طلبات مطابقة للبحث أو التصفية." : "لا توجد طلبات مسجلة بعد. أرسل أول طلب من النموذج الجانبي.";

  body.innerHTML = filtered.map(r => {
    const icon = WASTE_ICONS[r.waste_type] || "♻️";
    const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
    return `<tr>
      <td data-label="رقم الطلب">
        <span class="request-id">${esc(reqCode(r.id))}</span>
        <div><small class="cell-date">${esc(fmtDate(r.created_at))}</small></div>
      </td>
      <td data-label="التصنيف والكمية">
        <div class="cell-val">
          <strong>${icon} ${esc(WASTE[r.waste_type] || r.waste_type)}</strong> — ${esc(r.quantity)} كجم
          ${r.priority === "high" ? '<span class="tag-high">عاجل</span>' : ""}
          ${r.notes ? `<span class="note-preview">${esc(r.notes)}</span>` : ""}
        </div>
      </td>
      <td data-label="السيارة والشركة">
        <div class="cell-val">
          <span>${v.icon} ${esc(v.label)}</span>
          <small class="cell-date">${r.transport_company_name ? "🚚 " + esc(r.transport_company_name) : "بانتظار شركة النقل"}</small>
        </div>
      </td>
      <td data-label="الفاتورة">
        <div class="cell-val">
          ${r.invoice_total !== null && r.invoice_total !== undefined
            ? `<strong>${fmtMoney(r.invoice_total)}</strong>
               ${Number(r.discount_amount || 0) > 0 ? `<small class="cell-discount">وفرت ${fmtMoney(r.discount_amount)}</small>` : `<small class="cell-date">مدفوعة من الرصيد</small>`}`
            : `<span class="cell-date">طلب سابق</span>`}
        </div>
      </td>
      <td data-label="حالة المسار">
        <div class="status-cell">
          <span class="status status-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span>
          ${renderStepper(r.status)}
        </div>
      </td>
      <td data-label="التفاصيل" class="td-actions">
        <button type="button" class="button button-secondary button-sm" data-view="${esc(r.id)}">📄 الفاتورة</button>
        ${(r.status === "transit" || r.status === "arrived")
          ? `<a class="button button-primary button-sm" href="tracking.html?req=${encodeURIComponent(r.id)}">🛰️ تتبع لايف</a>`
          : ""}
      </td>
    </tr>`;
  }).join("");
}

async function load(silent = false) {
  try {
    const [reqRes, walletRes, lbRes] = await Promise.all([
      apiFetch("/api/requests"),
      apiFetch("/api/wallet"),
      apiFetch("/api/leaderboard")
    ]);
    myRequests = reqRes.requests || [];
    if (window.EcoNotify) EcoNotify.check(myRequests);
    walletBalance = walletRes.balance || 0;
    transactions = walletRes.transactions || [];
    payments = walletRes.payments || payments;
    topupRequests = walletRes.topupRequests || [];
    myDiscountInfo = walletRes.discountInfo || myDiscountInfo;
    renderTopupRequests();
    leaderboard = lbRes.leaderboard || [];
    renderWalletAndDiscounts();
    draw();
  } catch (err) {
    if (!silent) {
      empty.hidden = false;
      empty.classList.add("error");
      empty.textContent = err.message || "تعذّر تحميل البيانات.";
    }
  }
}

// تحديث المعاينة الفورية للفاتورة
["wasteType", "vehicleType", "quantity", "priority"].forEach(id => {
  $(id).addEventListener("input", updateLiveInvoice);
  $(id).addEventListener("change", updateLiveInvoice);
});

form.addEventListener("submit", async e => {
  e.preventDefault();
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  msg.classList.remove("error");
  msg.textContent = "جاري إصدار الفاتورة والخصم من المحفظة...";

  try {
    const res = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        waste_type: $("wasteType").value,
        vehicle_type: $("vehicleType").value,
        quantity: Number($("quantity").value),
        priority: $("priority").value,
        notes: $("notes").value.trim()
      })
    });
    walletBalance = res.balance;
    if (res.queued) {
      msg.textContent = "لا يوجد اتصال: تم حفظ الطلب على جهازك وسيُرسل تلقائياً عند عودة الإنترنت.";
      toast("تم حفظ الطلب، في انتظار الإرسال", "info", 4500);
      $("notes").value = "";
      await load(true);
      return;
    }
    msg.textContent = `تم إرسال الطلب وخصم فاتورة بقيمة ${fmtMoney(res.invoice.totalAmount)} من رصيدك!`;
    toast(`تم تسجيل الطلب وخصم ${fmtMoney(res.invoice.totalAmount)}`, "success");
    $("notes").value = "";
    await load(true);
  } catch (err) {
    msg.classList.add("error");
    msg.textContent = err.message;
    if (err.data && err.data.code === "INSUFFICIENT_BALANCE") {
      toast("رصيد المحفظة غير كافٍ — يمكنك الشحن عبر إنستاباي أو محفظة الموبايل", "warn", 4500);
    }
  } finally {
    btn.disabled = false;
  }
});

// شحن الرصيد بتحويل يدوي (إنستاباي / محفظة موبايل)
let payments = null;
let topupRequests = [];
let payReceiptDataUrl = "";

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

function renderPayments() {
  const m = (payments && payments[payMethod]) || null;
  $("payTargetLabel").textContent = payMethod === "wallet" ? "حوّل على رقم المحفظة" : "حوّل على حساب إنستاباي";
  $("payTargetNumber").textContent = (m && m.number) || "لم تُضف بيانات التحويل بعد";
  $("payTargetName").textContent = (m && m.name) || "";
  const qr = $("payQr");
  if (m && m.qr_url) {
    qr.src = m.qr_url;
    qr.hidden = false;
  } else {
    qr.removeAttribute("src");
    qr.hidden = true;
  }
  const link = $("payLink");
  if (m && m.link) {
    link.href = m.link;
    link.hidden = false;
  } else {
    link.hidden = true;
  }
  $("payNote").textContent = (payments && payments.note) || "";
  const missing = !m || !m.number;
  const submit = $("paymentForm").querySelector("button[type=submit]");
  submit.disabled = missing;
  submit.textContent = missing ? "بيانات التحويل لم تُضف بعد" : "إرسال طلب الشحن للمراجعة";
}

function renderTopupRequests() {
  const panel = $("topupPanel");
  const list = $("topupList");
  const pending = topupRequests.filter(r => r.status === "pending").length;
  const badge = $("topupPendingBadge");
  badge.hidden = !pending;
  badge.textContent = pending + " في انتظار المراجعة";
  if (!topupRequests.length) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  list.innerHTML = topupRequests.map(r => `
    <div class="tx-item">
      <div>
        <strong>${fmtMoney(r.amount)} — ${methodLabel(r.method)}</strong>
        <div class="cell-sub">${esc(fmtDate(r.created_at))} • من ${esc(r.sender_number || "—")}${r.reference ? " • مرجع " + esc(r.reference) : ""}</div>
        ${r.admin_note ? `<div class="cell-sub">ملاحظة الإدارة: ${esc(r.admin_note)}</div>` : ""}
      </div>
      <div class="topup-actions">
        <span class="status ${topupStatusClass(r.status)}">${esc(TOPUP_STATUS[r.status] || r.status)}</span>
        ${r.has_receipt ? `<button type="button" class="button button-secondary button-sm" data-receipt="${esc(r.id)}">🧾 الإيصال</button>` : ""}
        ${r.status === "pending" ? `<button type="button" class="button button-secondary button-sm" data-cancel-topup="${esc(r.id)}">إلغاء</button>` : ""}
      </div>
    </div>`).join("");
}

function openPaymentModal(defaultMethod = "instapay") {
  payReceiptDataUrl = "";
  $("payReceipt").value = "";
  $("payReceiptPreview").hidden = true;
  $("payReceiptPreview").innerHTML = "";
  $("payMessage").textContent = "";
  $("payMessage").classList.remove("error");
  switchPayMethod(defaultMethod);
  $("paymentModal").hidden = false;
}

function switchPayMethod(method) {
  payMethod = method === "wallet" ? "wallet" : "instapay";
  const isInsta = payMethod === "instapay";
  $("payTabInsta").classList.toggle("active", isInsta);
  $("payTabWallet").classList.toggle("active", !isInsta);
  $("payTabInsta").setAttribute("aria-selected", String(isInsta));
  $("payTabWallet").setAttribute("aria-selected", String(!isInsta));
  renderPayments();
}

$("openPayBtn").onclick = () => openPaymentModal("instapay");
$("topupInstaBtn").onclick = () => openPaymentModal("instapay");
$("topupWalletBtn").onclick = () => openPaymentModal("wallet");
$("quickChargeFromForm").onclick = () => openPaymentModal("instapay");
$("closePayModal").onclick = () => { $("paymentModal").hidden = true; };
$("paymentModal").addEventListener("click", e => {
  if (e.target.id === "paymentModal") $("paymentModal").hidden = true;
});

$("payTabInsta").onclick = () => switchPayMethod("instapay");
$("payTabWallet").onclick = () => switchPayMethod("wallet");

document.querySelectorAll(".amount-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    $("payAmount").value = chip.dataset.amt;
  });
});

function readReceiptImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("اختر صورة إثبات التحويل"));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("صورة غير صالحة"));
      img.onload = () => {
        const max = 1600;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.75));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$("payReceipt").addEventListener("change", async e => {
  const file = e.target.files && e.target.files[0];
  const preview = $("payReceiptPreview");
  payReceiptDataUrl = "";
  preview.hidden = true;
  preview.innerHTML = "";
  if (!file) return;
  try {
    payReceiptDataUrl = await readReceiptImage(file);
    preview.innerHTML = `<img src="${payReceiptDataUrl}" alt="إثبات التحويل"><span>الصورة جاهزة — اضغط "إرسال طلب الشحن للمراجعة"</span>`;
    preview.hidden = false;
  } catch (err) {
    toast(err.message, "error");
  }
});

$("paymentForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("paymentForm").querySelector("button[type=submit]");
  const payMsg = $("payMessage");
  if (!payReceiptDataUrl) {
    payMsg.classList.add("error");
    payMsg.textContent = "ارفع صورة إثبات التحويل أولاً";
    return;
  }
  btn.disabled = true;
  payMsg.classList.remove("error");
  payMsg.textContent = "جاري إرسال طلب الشحن...";
  try {
    const res = await apiFetch("/api/wallet/topup-requests", {
      method: "POST",
      body: JSON.stringify({
        amount: Number($("payAmount").value),
        method: payMethod,
        sender_number: $("paySender").value.trim(),
        reference: $("payReference").value.trim(),
        note: $("payNoteInput").value.trim(),
        receipt: payReceiptDataUrl
      })
    });
    toast(res.message || "تم إرسال طلب الشحن", "success", 5000);
    $("paymentModal").hidden = true;
    $("paymentForm").reset();
    $("payAmount").value = "1000";
    payReceiptDataUrl = "";
    $("payReceiptPreview").hidden = true;
    await load(true);
  } catch (err) {
    payMsg.classList.add("error");
    payMsg.textContent = err.message;
  } finally {
    btn.disabled = false;
    renderPayments();
  }
});

$("topupList").addEventListener("click", async e => {
  const receiptBtn = e.target.closest("button[data-receipt]");
  if (receiptBtn) {
    $("receiptModalBody").innerHTML = `<img src="/api/topup-requests/${encodeURIComponent(receiptBtn.dataset.receipt)}/receipt" alt="إثبات التحويل" style="max-width:100%; border-radius:12px;">`;
    $("receiptModal").hidden = false;
    return;
  }
  const cancelBtn = e.target.closest("button[data-cancel-topup]");
  if (cancelBtn) {
    try {
      await apiFetch("/api/wallet/topup-requests/" + encodeURIComponent(cancelBtn.dataset.cancelTopup) + "/cancel", { method: "POST" });
      toast("تم إلغاء طلب الشحن", "info");
      await load(true);
    } catch (err) {
      toast(err.message, "error");
    }
  }
});
$("closeReceiptModal").onclick = () => { $("receiptModal").hidden = true; };
$("receiptModal").addEventListener("click", e => {
  if (e.target.id === "receiptModal") $("receiptModal").hidden = true;
});

// سجل المعاملات
$("openTxBtn").onclick = () => {
  const list = $("txList");
  list.innerHTML = transactions.length
    ? transactions.map(t => {
        const isPlus = Number(t.amount) > 0;
        return `<div class="tx-item">
          <div>
            <strong>${esc(t.note)}</strong>
            <div class="cell-sub">${esc(t.reference)} • ${esc(fmtDate(t.created_at))}</div>
          </div>
          <span class="tx-amount ${isPlus ? "plus" : "minus"}">${isPlus ? "+" : ""}${fmtMoney(t.amount)}</span>
        </div>`;
      }).join("")
    : '<div class="empty-state">لا توجد معاملات مالية مسجلة بعد.</div>';
  $("txModal").hidden = false;
};
$("closeTxModal").onclick = () => { $("txModal").hidden = true; };
$("txModal").addEventListener("click", e => {
  if (e.target.id === "txModal") $("txModal").hidden = true;
});

// تفاصيل الطلب والفاتورة القابلة للطباعة
body.addEventListener("click", e => {
  const btn = e.target.closest("button[data-view]");
  if (!btn) return;
  const r = myRequests.find(x => String(x.id) === btn.dataset.view);
  if (!r) return;
  selectedReq = r;
  const v = VEHICLES[r.vehicle_type] || VEHICLES.small_van;
  $("modalTitle").textContent = "فاتورة وإيصال طلب نقل — " + reqCode(r.id);
  $("printManifestArea").innerHTML = `
    <div style="text-align:center; margin-bottom:14px; padding-bottom:10px; border-bottom:1px dashed var(--line);">
      <strong style="font-size:18px; color:var(--accent);">♻ Eco Med Egypt</strong>
      <div style="font-size:12px; color:var(--muted);">وثيقة تتبع وفاتورة سداد إلكترونية للمخلفات الطبية</div>
    </div>
    <div class="detail-grid">
      <div class="detail-box"><span>رقم المرجع</span><strong>${esc(reqCode(r.id))}</strong></div>
      <div class="detail-box"><span>حالة الطلب</span><strong>${esc(STATUS[r.status] || r.status)}</strong></div>
      <div class="detail-box"><span>المستشفى (النوع)</span><strong>${esc(r.hospital_name)} (${HOSPITAL_TYPES[r.hospital_type] || "خاص"})</strong></div>
      <div class="detail-box"><span>تاريخ الإنشاء</span><strong>${esc(fmtDate(r.created_at))}</strong></div>
      <div class="detail-box"><span>تصنيف المخلفات</span><strong>${esc(WASTE[r.waste_type] || r.waste_type)} (${esc(r.quantity)} كجم)</strong></div>
      <div class="detail-box"><span>سيارة النقل المطلوبة</span><strong>${v.icon} ${esc(v.label)}</strong></div>
      <div class="detail-box"><span>شركة النقل المنفذة</span><strong>${esc(r.transport_company_name || "بانتظار التعيين")}</strong></div>
      <div class="detail-box"><span>الخصم المطبق</span><strong>${r.discount_percent ? `خصم نشاط ${r.discount_percent}%` : "لا يوجد"} ${r.gov_subsidy_percent ? `+ دعم حكومي ${r.gov_subsidy_percent}%` : ""}</strong></div>
    </div>
    <div class="detail-box" style="margin-bottom:10px;">
      <span>إجمالي الفاتورة المدفوعة من المحفظة</span>
      <strong style="font-size:17px; color:var(--accent);">${fmtMoney(r.invoice_total || 0)}</strong>
      ${Number(r.discount_amount || 0) > 0 ? `<small class="cell-discount"> (بدلاً من ${fmtMoney(r.invoice_subtotal || 0)} — توفير ${fmtMoney(r.discount_amount)})</small>` : ""}
    </div>
    <div class="detail-box" style="margin-bottom:10px;">
      <span>ملاحظات التسليم</span>
      <strong>${esc(r.notes || "لا توجد ملاحظات إضافية")}</strong>
    </div>
  `;
  const cancelBtn = $("cancelPendingBtn");
  cancelBtn.hidden = r.status !== "pending";
  $("detailModal").hidden = false;
});

$("closeModalBtn").onclick = () => { $("detailModal").hidden = true; };
$("detailModal").addEventListener("click", e => {
  if (e.target.id === "detailModal") $("detailModal").hidden = true;
});

$("cancelPendingBtn").onclick = async () => {
  if (!selectedReq || selectedReq.status !== "pending") return;
  try {
    const res = await apiFetch("/api/requests/" + encodeURIComponent(selectedReq.id), { method: "DELETE" });
    if (res.balance !== null && res.balance !== undefined) walletBalance = res.balance;
    toast("تم إلغاء الطلب واسترداد الفاتورة إلى محفظتك", "info");
    $("detailModal").hidden = true;
    await load(true);
  } catch (err) {
    toast(err.message, "error");
  }
};

$("exportHospitalBtn").onclick = () => {
  if (!myRequests.length) return toast("لا توجد بيانات لتصديرها", "warn");
  exportCSV(
    `EcoMed-${(me && me.name) || "Hospital"}-Report.csv`,
    ["رقم الطلب", "نوع المخلفات", "الكمية (كجم)", "نوع السيارة", "الفاتورة (ج.م)", "الخصم (ج.م)", "الحالة", "تاريخ الطلب"],
    myRequests.map(r => [
      reqCode(r.id),
      WASTE[r.waste_type] || r.waste_type,
      r.quantity,
      (VEHICLES[r.vehicle_type] || VEHICLES.small_van).label,
      r.invoice_total || 0,
      r.discount_amount || 0,
      STATUS[r.status] || r.status,
      fmtDate(r.created_at)
    ])
  );
};

searchInput.addEventListener("input", draw);
statusFilter.addEventListener("change", draw);

(async () => {
  me = await initPageSession("hospital");
  if (!me) return;
  $("welcomeTitle").textContent = "أهلاً، " + (me.name || "");
  if (window.EcoNotify) EcoNotify.init(me.name || me.id || "");
  await load();
  setInterval(() => load(true), 12000);
})();
