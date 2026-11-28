// hospital.js — لوحة المستشفى: المحفظة + بوابة الدفع إنستاباي وفيزا + خصومات الأكثر طلباً + اختيار السيارة + الفاتورة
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
    walletBalance = walletRes.balance || 0;
    transactions = walletRes.transactions || [];
    myDiscountInfo = walletRes.discountInfo || myDiscountInfo;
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
    msg.textContent = `تم إرسال الطلب وخصم فاتورة بقيمة ${fmtMoney(res.invoice.totalAmount)} من رصيدك!`;
    toast(`تم تسجيل الطلب وخصم ${fmtMoney(res.invoice.totalAmount)}`, "success");
    $("notes").value = "";
    await load(true);
  } catch (err) {
    msg.classList.add("error");
    msg.textContent = err.message;
    if (err.data && err.data.code === "INSUFFICIENT_BALANCE") {
      toast("رصيد المحفظة غير كافٍ — يمكنك الشحن عبر إنستاباي أو فيزا", "warn", 4500);
    }
  } finally {
    btn.disabled = false;
  }
});

// بوابة الدفع (InstaPay / Visa)
function openPaymentModal(defaultMethod = "instapay") {
  switchPayMethod(defaultMethod);
  $("payMessage").textContent = "";
  $("payMessage").classList.remove("error");
  $("paymentModal").hidden = false;
}

function switchPayMethod(method) {
  payMethod = method;
  const isInsta = method === "instapay";
  $("payTabInsta").classList.toggle("active", isInsta);
  $("payTabVisa").classList.toggle("active", !isInsta);
  $("payTabInsta").setAttribute("aria-selected", String(isInsta));
  $("payTabVisa").setAttribute("aria-selected", String(!isInsta));
  $("instapayFields").hidden = !isInsta;
  $("visaFields").hidden = isInsta;
  $("instapayHandle").required = isInsta;
  $("cardHolder").required = !isInsta;
  $("cardNumber").required = !isInsta;
  $("cardExpiry").required = !isInsta;
  $("cardCvv").required = !isInsta;
}

$("openPayBtn").onclick = () => openPaymentModal("instapay");
$("topupInstaBtn").onclick = () => openPaymentModal("instapay");
$("topupVisaBtn").onclick = () => openPaymentModal("visa");
$("quickChargeFromForm").onclick = () => openPaymentModal("instapay");
$("closePayModal").onclick = () => { $("paymentModal").hidden = true; };
$("paymentModal").addEventListener("click", e => {
  if (e.target.id === "paymentModal") $("paymentModal").hidden = true;
});

$("payTabInsta").onclick = () => switchPayMethod("instapay");
$("payTabVisa").onclick = () => switchPayMethod("visa");

document.querySelectorAll(".amount-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    $("payAmount").value = chip.dataset.amt;
  });
});

$("cardNumber").addEventListener("input", e => {
  const digits = e.target.value.replace(/\D/g, "").slice(0, 16);
  e.target.value = digits.replace(/(.{4})/g, "$1 ").trim();
});

$("cardExpiry").addEventListener("input", e => {
  const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
  e.target.value = digits.length > 2 ? digits.slice(0, 2) + "/" + digits.slice(2) : digits;
});

$("paymentForm").addEventListener("submit", async e => {
  e.preventDefault();
  const btn = $("paymentForm").querySelector("button[type=submit]");
  const payMsg = $("payMessage");
  btn.disabled = true;
  payMsg.classList.remove("error");
  payMsg.textContent = "جاري تنفيذ عملية الدفع والتحقق...";

  try {
    const payload = {
      method: payMethod,
      amount: Number($("payAmount").value)
    };
    if (payMethod === "instapay") {
      payload.instapayHandle = $("instapayHandle").value.trim();
    } else {
      payload.cardHolder = $("cardHolder").value.trim();
      payload.cardNumber = $("cardNumber").value.trim();
      payload.expiry = $("cardExpiry").value.trim();
      payload.cvv = $("cardCvv").value.trim();
    }
    const res = await apiFetch("/api/wallet/topup", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    walletBalance = res.balance;
    toast(`تم شحن ${fmtMoney(payload.amount)} بنجاح! رقم المرجع: ${res.transaction.reference}`, "success", 4500);
    $("paymentModal").hidden = true;
    $("paymentForm").reset();
    $("payAmount").value = "1000";
    await load(true);
  } catch (err) {
    payMsg.classList.add("error");
    payMsg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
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
  await load();
  setInterval(() => load(true), 12000);
})();
