// auth.js — تسجيل الدخول + إنشاء حساب مستشفى (حكومي/خاص) + بوابة تسجيل شركات النقل
const loginForm = document.querySelector("#loginForm");
const registerForm = document.querySelector("#registerForm");
const transportRegisterForm = document.querySelector("#transportRegisterForm");
const msg = document.querySelector("#message");
const trMsg = document.querySelector("#trMessage");

function showMsg(el, text, isError) {
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("error", !!isError);
}

const togglePass = document.querySelector("#togglePass");
if (togglePass) {
  togglePass.addEventListener("click", () => {
    const inp = document.querySelector("#password");
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    togglePass.innerHTML = show ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a19.8 19.8 0 0 1 5.06-5.94M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 7 11 7a19.7 19.7 0 0 1-3.17 4.19M1 1l22 22"/></svg>' : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    togglePass.setAttribute("aria-label", show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
  });
}

// الدخول التجريبي: الزر بيبعت الدور بس (مستشفى / شركة نقل / سائق / مالك)،
// والخادم هو اللي بيحدد الحساب — ما فيش أي اسم مستخدم بيتمرر من الصفحة.
const demoButtons = document.querySelectorAll("[data-demo]");
if (demoButtons.length) {
  const demoMsg = document.querySelector("#demoMsg");
  demoButtons.forEach(btn => {
    btn.addEventListener("click", async () => {
      const role = btn.dataset.demo;
      demoButtons.forEach(b => { b.disabled = true; });
      btn.classList.add("is-loading");
      showMsg(demoMsg, "جاري تجهيز العرض التجريبي...");
      try {
        const res = await apiFetch("/api/auth/demo-login", {
          method: "POST",
          body: JSON.stringify({ role })
        });
        location.href = res.home || homeForRole(res.user.role);
      } catch (err) {
        showMsg(demoMsg, err.message, true);
        demoButtons.forEach(b => { b.disabled = false; });
        btn.classList.remove("is-loading");
      }
    });
  });
}

// تبديل التبويبات في صفحة التسجيل (مستشفى / شركة نقل)
const tabHospital = document.querySelector("#tabHospital");
const tabTransport = document.querySelector("#tabTransport");
if (tabHospital && tabTransport && registerForm && transportRegisterForm) {
  const switchTab = (mode) => {
    const isHosp = mode === "hospital";
    tabHospital.classList.toggle("active", isHosp);
    tabTransport.classList.toggle("active", !isHosp);
    tabHospital.setAttribute("aria-selected", String(isHosp));
    tabTransport.setAttribute("aria-selected", String(!isHosp));
    registerForm.hidden = !isHosp;
    transportRegisterForm.hidden = isHosp;
  };
  tabHospital.addEventListener("click", () => switchTab("hospital"));
  tabTransport.addEventListener("click", () => switchTab("transport"));
  if (new URLSearchParams(location.search).get("type") === "transport") {
    switchTab("transport");
  }
}

// تحديد الموقع الجغرافي GPS
const detectGpsBtn = document.querySelector("#detectGpsBtn");
if (detectGpsBtn && registerForm) {
  detectGpsBtn.addEventListener("click", () => {
    if (!navigator.geolocation) return showMsg(msg, "المتصفح لا يدعم تحديد الموقع الجغرافي.", true);
    detectGpsBtn.disabled = true;
    detectGpsBtn.textContent = "⏳";
    navigator.geolocation.getCurrentPosition(
      pos => {
        const { latitude, longitude } = pos.coords;
        registerForm.location.value = `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
        detectGpsBtn.disabled = false;
        detectGpsBtn.textContent = "📍 موقعي";
        toast("تم تحديد إحداثيات الموقع بنجاح", "success");
      },
      () => {
        detectGpsBtn.disabled = false;
        detectGpsBtn.textContent = "📍 موقعي";
        showMsg(msg, "تعذّر الوصول للموقع. تأكد من تفعيل الـ GPS أو الصق الرابط يدوياً.", true);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = () => reject(new Error("فشل قراءة الملف"));
    reader.readAsDataURL(file);
  });
}

// تسجيل الدخول وإعداد الإدارة لأول تشغيل
if (loginForm) {
  (async () => {
    try {
      const me = await apiFetch("/api/auth/me");
      if (me && me.user) {
        location.replace(homeForRole(me.user.role));
        return;
      }
    } catch {}

    try {
      const status = await apiFetch("/api/auth/bootstrap-status");
      const box = document.getElementById("adminSetupBox");
      if (box && status.needsAdminSetup) {
        box.hidden = false;
      }
    } catch {}
  })();

  const adminClaimForm = document.getElementById("adminClaimForm");
  if (adminClaimForm) {
    adminClaimForm.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = adminClaimForm.querySelector("button[type=submit]");
      const claimMsg = document.getElementById("adminClaimMsg");
      btn.disabled = true;
      showMsg(claimMsg, "جاري تفعيل حساب الإدارة...");
      try {
        const res = await apiFetch("/api/auth/admin-claim", {
          method: "POST",
          body: JSON.stringify({
            phone: document.getElementById("adminClaimPhone").value.trim(),
            password: document.getElementById("adminClaimPass").value
          })
        });
        toast("تم تفعيل حساب الإدارة بنجاح", "success");
        location.href = homeForRole(res.user.role);
      } catch (err) {
        showMsg(claimMsg, err.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  loginForm.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = loginForm.querySelector("button[type=submit]");
    btn.disabled = true;
    showMsg(msg, "جاري التحقق من البيانات...");
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: loginForm.phone.value.trim(),
          password: loginForm.password.value
        })
      });
      location.href = homeForRole(res.user.role);
    } catch (err) {
      showMsg(msg, err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // استعادة كلمة المرور عبر البريد الإلكتروني
  const forgotBtn = document.getElementById("forgotPassBtn");
  const forgotModal = document.getElementById("forgotModal");
  const closeForgotModal = document.getElementById("closeForgotModal");
  const forgotReqForm = document.getElementById("forgotRequestForm");
  const forgotResetForm = document.getElementById("forgotResetForm");
  const forgotEmailInput = document.getElementById("forgotEmail");
  const forgotReqMsg = document.getElementById("forgotReqMsg");
  const forgotResetMsg = document.getElementById("forgotResetMsg");
  const forgotTargetEmail = document.getElementById("forgotTargetEmail");
  const forgotPreviewBox = document.getElementById("forgotPreviewBox");
  const forgotPreviewCode = document.getElementById("forgotPreviewCode");
  const forgotBackBtn = document.getElementById("forgotBackBtn");
  const forgotResendBtn = document.getElementById("forgotResendBtn");
  let activeResetEmail = "";

  const openForgotModal = () => {
    if (!forgotModal) return;
    forgotReqForm.hidden = false;
    forgotResetForm.hidden = true;
    forgotPreviewBox.hidden = true;
    forgotPreviewCode.textContent = "";
    showMsg(forgotReqMsg, "");
    showMsg(forgotResetMsg, "");
    forgotModal.hidden = false;
    forgotEmailInput.focus();
  };

  const closeForgot = () => {
    if (forgotModal) forgotModal.hidden = true;
  };

  if (forgotBtn) forgotBtn.addEventListener("click", openForgotModal);
  if (closeForgotModal) closeForgotModal.addEventListener("click", closeForgot);
  if (forgotModal) {
    forgotModal.addEventListener("click", e => {
      if (e.target === forgotModal) closeForgot();
    });
  }

  async function requestResetOtp(email) {
    const res = await apiFetch("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    activeResetEmail = email;
    forgotTargetEmail.textContent = email;
    if (res.previewCode) {
      forgotPreviewCode.textContent = res.previewCode;
      forgotPreviewBox.hidden = false;
    } else {
      forgotPreviewCode.textContent = "";
      forgotPreviewBox.hidden = true;
    }
    forgotReqForm.hidden = true;
    forgotResetForm.hidden = false;
    showMsg(forgotResetMsg, res.message);
    document.getElementById("resetCode").focus();
  }

  if (forgotReqForm) {
    forgotReqForm.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = forgotReqForm.querySelector("button[type=submit]");
      const email = forgotEmailInput.value.trim();
      btn.disabled = true;
      showMsg(forgotReqMsg, "جاري إرسال كود التحقق...");
      try {
        await requestResetOtp(email);
      } catch (err) {
        showMsg(forgotReqMsg, err.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  if (forgotBackBtn) {
    forgotBackBtn.addEventListener("click", () => {
      forgotResetForm.hidden = true;
      forgotReqForm.hidden = false;
      showMsg(forgotReqMsg, "");
    });
  }

  if (forgotResendBtn) {
    forgotResendBtn.addEventListener("click", async () => {
      if (!activeResetEmail) return;
      forgotResendBtn.disabled = true;
      showMsg(forgotResetMsg, "جاري إعادة إرسال الكود...");
      try {
        await requestResetOtp(activeResetEmail);
        toast("تم إرسال كود جديد", "info");
      } catch (err) {
        showMsg(forgotResetMsg, err.message, true);
      } finally {
        forgotResendBtn.disabled = false;
      }
    });
  }

  if (forgotResetForm) {
    forgotResetForm.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = forgotResetForm.querySelector("button[type=submit]");
      btn.disabled = true;
      showMsg(forgotResetMsg, "جاري التحقق وتحديث كلمة المرور...");
      try {
        const res = await apiFetch("/api/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({
            email: activeResetEmail,
            code: document.getElementById("resetCode").value.trim(),
            newPassword: document.getElementById("resetNewPass").value
          })
        });
        toast(res.message || "تم تغيير كلمة المرور بنجاح", "success");
        forgotResetForm.reset();
        forgotReqForm.reset();
        closeForgot();
        showMsg(msg, res.message);
      } catch (err) {
        showMsg(forgotResetMsg, err.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  }
}

// نافذة كود التحقق عند إنشاء حساب (مستشفى / شركة نقل)
function startSignupVerification({ endpoint, payload, first, formMsg, onDone }) {
  const modal = document.getElementById("verifyModal");
  const form = document.getElementById("verifyForm");
  const vMsg = document.getElementById("verifyMsg");
  const resendBtn = document.getElementById("verifyResendBtn");
  const backBtn = document.getElementById("verifyBackBtn");
  const closeBtn = document.getElementById("closeVerifyModal");
  const preview = (res) => {
    const box = document.getElementById("verifyPreviewBox");
    const val = document.getElementById("verifyPreviewCode");
    val.textContent = res.previewCode || "";
    box.hidden = !res.previewCode;
  };
  document.getElementById("verifyTargetEmail").textContent = first.email || payload.email || "";
  preview(first);
  form.reset();
  showMsg(vMsg, first.message);
  modal.hidden = false;
  document.getElementById("verifyCode").focus();

  const close = () => { modal.hidden = true; };
  closeBtn.onclick = close;
  backBtn.onclick = close;
  modal.onclick = e => { if (e.target === modal) close(); };

  resendBtn.onclick = async () => {
    resendBtn.disabled = true;
    showMsg(vMsg, "جاري إعادة إرسال الكود...");
    try {
      const res = await apiFetch(endpoint, { method: "POST", body: JSON.stringify(payload) });
      preview(res);
      showMsg(vMsg, res.message);
      toast("تم إرسال كود جديد", "info");
    } catch (err) {
      showMsg(vMsg, err.message, true);
    } finally {
      resendBtn.disabled = false;
    }
  };

  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    showMsg(vMsg, "جاري التحقق وإنشاء الحساب...");
    try {
      const res = await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify({ email: first.email, code: document.getElementById("verifyCode").value.trim() })
      });
      close();
      showMsg(formMsg, res.message);
      onDone(res);
    } catch (err) {
      showMsg(vMsg, err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}

// تسجيل مستشفى (حكومي / خاص)
if (registerForm) {
  registerForm.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = registerForm.querySelector("button[type=submit]");
    const fileInput = registerForm.taxRegistry;
    const hospitalType = document.getElementById("hospitalType").value;

    if (!hospitalType) {
      return showMsg(msg, "يرجى اختيار نوع المستشفى (حكومي أو خاص).", true);
    }
    if (!fileInput.files || !fileInput.files[0]) {
      return showMsg(msg, "يرجى رفع صورة السجل الضريبي.", true);
    }
    const file = fileInput.files[0];
    if (file.size > 5 * 1024 * 1024) {
      return showMsg(msg, "حجم الصورة كبير جداً. الحد الأقصى هو 5 ميجابايت.", true);
    }

    btn.disabled = true;
    showMsg(msg, "جاري إرسال كود التحقق إلى بريدك...");
    try {
      const base64Image = await readFileBase64(file);
      const hospitalPayload = {
          hospital_name: registerForm.hospitalName.value.trim(),
          hospital_type: hospitalType,
          phone: registerForm.phone.value.trim(),
          email: registerForm.hospitalEmail.value.trim(),
          password: registerForm.password.value,
          address: registerForm.address.value.trim(),
          location: registerForm.location.value.trim(),
          tax_registry: base64Image
      };
      const res = await apiFetch("/api/auth/register-hospital", { method: "POST", body: JSON.stringify(hospitalPayload) });
      startSignupVerification({
        endpoint: "/api/auth/register-hospital",
        payload: hospitalPayload,
        first: res,
        formMsg: msg,
        onDone: () => {
          toast("تم إنشاء حساب المستشفى بنجاح", "success");
          registerForm.reset();
        }
      });
    } catch (err) {
      showMsg(msg, err.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}

// تسجيل شركة نقل
if (transportRegisterForm) {
  transportRegisterForm.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = transportRegisterForm.querySelector("button[type=submit]");
    const fleet = Array.from(document.querySelectorAll('#fleetChecks input[name="fleet"]:checked')).map(c => c.value);
    if (!fleet.length) {
      return showMsg(trMsg, "اختر نوع سيارة واحد على الأقل من أسطول الشركة.", true);
    }

    const docInput = document.getElementById("trLicenseDoc");
    let licenseDoc = null;
    if (docInput.files && docInput.files[0]) {
      if (docInput.files[0].size > 5 * 1024 * 1024) {
        return showMsg(trMsg, "حجم صورة الترخيص كبير جداً (الحد الأقصى 5 ميجابايت).", true);
      }
      licenseDoc = await readFileBase64(docInput.files[0]);
    }

    btn.disabled = true;
    showMsg(trMsg, "جاري إرسال كود التحقق إلى بريدك...");
    try {
      const transportPayload = {
          company_name: document.getElementById("trCompanyName").value.trim(),
          phone: document.getElementById("trPhone").value.trim(),
          email: document.getElementById("trEmail").value.trim(),
          address: document.getElementById("trAddress").value.trim(),
          license_number: document.getElementById("trLicenseNumber").value.trim(),
          fleet_types: fleet,
          license_doc: licenseDoc,
          password: document.getElementById("trPassword").value
      };
      const res = await apiFetch("/api/auth/register-transport", { method: "POST", body: JSON.stringify(transportPayload) });
      startSignupVerification({
        endpoint: "/api/auth/register-transport",
        payload: transportPayload,
        first: res,
        formMsg: trMsg,
        onDone: () => {
          toast("تم تسجيل شركة النقل بنجاح", "success");
          transportRegisterForm.reset();
        }
      });
    } catch (err) {
      showMsg(trMsg, err.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}
