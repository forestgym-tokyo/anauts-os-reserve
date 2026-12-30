const API_URL = "https://script.google.com/macros/s/AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0/exec";
const DAYS = 7;
const SERVICES_SESSION_CACHE_KEY = "anauts-reserve-services-v2";
const SERVICES_SESSION_CACHE_MS = 5 * 60 * 1000;
const TOUR_RANGE_TIMEOUT_MS = 45000;
const TOUR_RANGE_MAX_ATTEMPTS = 3;
const TOUR_RANGE_RETRY_DELAY_MS = 1200;
const DIET_COUNSELING_SUBMIT_DISPLAY_LIMIT_MS = 9000;
const DIET_COUNSELING_CONFIRM_INITIAL_DELAY_MS = 250;
const DIET_COUNSELING_CONFIRM_POLL_MS = 500;
const DIET_COUNSELING_BACKGROUND_CONFIRM_LIMIT_MS = 60000;
const TOUR_WEEK_CACHE_PREFIX = "anauts-tour-week-v2:";
const TOUR_WEEK_CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const TOUR_BACKGROUND_REFRESH_MS = 60 * 60 * 1000;
// TOUR deadlines are provided by the server, including the first-candidate rule.

const ROUTES = {
  personal: {
    title: "パーソナルトレーニング予約",
    lead: "プランを選択し、7日分の空き時間からご希望の日時をお選びください。",
    mode: "GROUP",
    category: "PERSONAL",
    exclude: ["PT60", "PT_TRIAL60"]
  },
  trial: {
    title: "パーソナル無料体験",
    lead: "対象会員さま専用の予約ページです。",
    mode: "FIXED",
    serviceCode: "PT_TRIAL60"
  },
  tour: {
    title: "店内見学",
    lead: "7日分の空き時間からご希望の日時をお選びください。",
    mode: "FIXED",
    serviceCode: "TOUR",
    // 店内見学は固定サービスのため、表示前の全サービス一覧取得を省く。
    // 空き枠取得・予約確定時はGAS側の最新services設定で再検証される。
    embeddedService: {
      service_code: "TOUR",
      service_name: "店内見学",
      form_type: "VISITOR",
      public_days: 30
    }
  },
  counsel: {
    title: "ダイエットカウンセリング",
    lead: "会員様・非会員様どちらもご予約いただけます。",
    mode: "FIXED",
    serviceCode: "COUNSEL"
  },
  procedure: {
    title: "各種手続き",
    lead: "会員様向け手続きのご来店予約です。",
    mode: "FIXED",
    serviceCode: "PROCEDURE"
  },
  "meal-planning": {
    title: "Meal Planning",
    lead: "Meal Planningのご予約です。",
    mode: "FIXED",
    serviceCode: "MEAL_PLANNING"
  },
  "training-support": {
    title: "トレーニングサポート",
    lead: "会員様向けトレーニングサポート（45分）のご予約です。",
    mode: "FIXED",
    serviceCode: "TRAINING_SUPPORT45"
  },
  "mpg-training-support": {
    title: "My Private Gym トレーニングサポート",
    lead: "My Private Gym会員様向けトレーニングサポート（45分）のご予約です。1会員につき月4回までご予約いただけます。",
    mode: "FIXED",
    serviceCode: "MPG_TRAINING_SUPPORT45"
  },
  "mpg-tour": {
    title: "My Private Gym 見学",
    lead: "My Private Gymの見学予約（45分）です。",
    mode: "FIXED",
    serviceCode: "MPG_TOUR45"
  },
  unsubscribe: {
    title: "退会手続き",
    lead: "退会手続きのご来店予約です。",
    mode: "FIXED",
    serviceCode: "UNSUBSCRIBE"
  }
};

const el = {
  pageTitle: document.querySelector("#pageTitle"),
  pageLead: document.querySelector("#pageLead"),
  serviceSection: document.querySelector("#serviceSection"),
  serviceGrid: document.querySelector("#serviceGrid"),
  consultationMethodSection: document.querySelector("#consultationMethodSection"),
  consultationMethodInputs: [...document.querySelectorAll('input[name="consultation_method"]')],
  consultationMethodNote: document.querySelector("#consultationMethodNote"),
  availabilitySection: document.querySelector("#availabilitySection"),
  availabilityStep: document.querySelector("#availabilityStep"),
  prevWeekButton: document.querySelector("#prevWeekButton"),
  nextWeekButton: document.querySelector("#nextWeekButton"),
  reloadButton: document.querySelector("#reloadButton"),
  weekRange: document.querySelector("#weekRange"),
  weekStatus: document.querySelector("#weekStatus"),
  weekList: document.querySelector("#weekList"),
  customerSection: document.querySelector("#customerSection"),
  customerStep: document.querySelector("#customerStep"),
  selectedSlotText: document.querySelector("#selectedSlotText"),
  reservationForm: document.querySelector("#reservationForm"),
  customerTypeField: document.querySelector("#customerTypeField"),
  memberNoField: document.querySelector("#memberNoField"),
  memberNumberHelpButton: document.querySelector("#memberNumberHelpButton"),
  memberNumberHelpPanel: document.querySelector("#memberNumberHelpPanel"),
  memberNumberLookupEmail: document.querySelector("#memberNumberLookupEmail"),
  memberNumberLookupSendButton: document.querySelector("#memberNumberLookupSendButton"),
  memberNumberLookupStatus: document.querySelector("#memberNumberLookupStatus"),
  nameField: document.querySelector("#nameField"),
  phoneField: document.querySelector("#phoneField"),
  postalField: document.querySelector("#postalField"),
  addressField: document.querySelector("#addressField"),
  prefectureField: document.querySelector("#prefectureField"),
  cityField: document.querySelector("#cityField"),
  addressDetailField: document.querySelector("#addressDetailField"),
  memberNo: document.querySelector("#memberNo"),
  customerName: document.querySelector("#customerName"),
  customerLastName: document.querySelector("#customerLastName"),
  customerFirstName: document.querySelector("#customerFirstName"),
  customerEmail: document.querySelector("#customerEmail"),
  customerPhone: document.querySelector("#customerPhone"),
  postalCode: document.querySelector("#postalCode"),
  address: document.querySelector("#address"),
  prefecture: document.querySelector("#prefecture"),
  city: document.querySelector("#city"),
  addressDetail: document.querySelector("#addressDetail"),
  note: document.querySelector("#note"),
  formError: document.querySelector("#formError"),
  submitButton: document.querySelector("#submitButton"),
  completeSection: document.querySelector("#completeSection"),
  completeSummary: document.querySelector("#completeSummary"),
  reservationId: document.querySelector("#reservationId"),
  newReservationButton: document.querySelector("#newReservationButton"),
  fatalErrorSection: document.querySelector("#fatalErrorSection"),
  fatalError: document.querySelector("#fatalError")
};

let route = null;
let services = [];
let selectedService = null;
let selectedSlot = null;
const today = startOfDay(new Date());
let weekStart = new Date(today);
let publicDays = 30;
let loading = false;
let weekLoadVersion = 0;
let pendingWeekReload = false;
let tourVersionCheckInFlight = false;
let tourBackgroundRefreshTimer = null;

init();

async function init() {
  const key = location.pathname.split("/").filter(Boolean).pop() || "personal";
  route = ROUTES[key];

  if (!route) {
    showFatal("この予約URLは存在しません。");
    return;
  }

  el.pageTitle.textContent = route.title;
  el.pageLead.textContent = route.lead;

  try {
    selectedService = getEmbeddedRouteService_(route);
    if (!selectedService) {
      services = await fetchServices();
    }

    if (route.mode === "GROUP") {
      const candidates = services.filter((service) => {
        const category = String(service.category || "").toUpperCase();
        const code = String(service.service_code || "");
        return category === route.category &&
          !route.exclude.includes(code) &&
          isEnabled(service);
      });

      if (!candidates.length) {
        showFatal("表示できるパーソナルサービスがありません。servicesシートを確認してください。");
        return;
      }

      renderServiceCards(candidates);
      el.serviceSection.classList.remove("is-hidden");
      el.availabilityStep.textContent = "2";
      el.customerStep.textContent = "3";
    } else {
      if (!selectedService) {
        selectedService = services.find((service) =>
          String(service.service_code || "") === route.serviceCode &&
          isEnabled(service)
        );
      }

      if (!selectedService) {
        showFatal(`サービス ${route.serviceCode} が未登録または非公開です。`);
        return;
      }

      const isCounselRoute = key === "counsel";
      if (isCounselRoute && el.consultationMethodSection) {
        el.consultationMethodSection.classList.remove("is-hidden");
      }
      el.availabilityStep.textContent = isCounselRoute ? "2" : "1";
      el.customerStep.textContent = isCounselRoute ? "3" : "2";
      publicDays = Number(selectedService.public_days) || 30;
      configureCustomerForm();
      el.availabilitySection.classList.remove("is-hidden");
      // 無料体験は会員確認後に専用の週次一括処理を開始する。
      // 初期化中の不要な空き枠リクエストを送らない。
      if (String(selectedService.service_code || "").toUpperCase() !== "PT_TRIAL60") {
        loadWeek();
        if (String(selectedService.service_code || "").toUpperCase() === "TOUR") {
          startTourBackgroundRefresh_();
        }
      }
    }
  } catch (error) {
    showFatal(error.message || "サービス情報を取得できませんでした。");
  }
}

function getEmbeddedRouteService_(routeValue) {
  const service = routeValue && routeValue.embeddedService;
  return service ? Object.assign({}, service) : null;
}

async function fetchServices() {
  const cached = readServicesSessionCache_();
  if (cached) return cached;

  const url = new URL(API_URL);
  url.searchParams.set("action", "getServices");
  url.searchParams.set("_", Date.now().toString());

  const response = await fetch(url.toString(), { cache: "no-store" });
  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.message || "サービス情報を取得できませんでした。");
  }

  const list = Array.isArray(result.data)
    ? result.data
    : (result.data && Array.isArray(result.data.services) ? result.data.services : null);

  if (list) {
    writeServicesSessionCache_(list);
    return list;
  }

  throw new Error("getServicesのレスポンス形式を確認してください。");
}

function readServicesSessionCache_() {
  try {
    const raw = sessionStorage.getItem(SERVICES_SESSION_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (!cached || !Array.isArray(cached.data)) return null;
    if (Date.now() - Number(cached.saved_at || 0) > SERVICES_SESSION_CACHE_MS) {
      sessionStorage.removeItem(SERVICES_SESSION_CACHE_KEY);
      return null;
    }
    return cached.data;
  } catch (_) {
    return null;
  }
}

function writeServicesSessionCache_(servicesValue) {
  try {
    sessionStorage.setItem(
      SERVICES_SESSION_CACHE_KEY,
      JSON.stringify({ saved_at: Date.now(), data: servicesValue })
    );
  } catch (_) {
    // Safariのプライベートモード等ではキャッシュなしで継続する。
  }
}

function isEnabled(service) {
  const active = service.active === true || String(service.active).toUpperCase() === "TRUE";
  const isPublic = service.public === true || String(service.public).toUpperCase() === "TRUE";
  return active && isPublic;
}

function renderServiceCards(list) {
  el.serviceGrid.textContent = "";

  list.forEach((service) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "service-card";
    button.innerHTML =
      `${escapeHtml(service.service_name || service.service_code)}` +
      `<small>${Number(service.duration) || ""}分</small>`;

    button.addEventListener("click", () => {
      document.querySelectorAll(".service-card").forEach((item) => item.classList.remove("is-selected"));
      button.classList.add("is-selected");

      selectedService = service;
      selectedSlot = null;
      weekStart = new Date(today);

      configureCustomerForm();
      el.availabilitySection.classList.remove("is-hidden");
      el.customerSection.classList.add("is-hidden");
      el.completeSection.classList.add("is-hidden");

      loadWeek();
      el.availabilitySection.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    el.serviceGrid.append(button);
  });
}


function ensureSplitNameFields_() {
  if (!el.reservationForm) return;

  // すでに新しい姓・名欄がある場合
  let last = document.querySelector("#customerLastName");
  let first = document.querySelector("#customerFirstName");

  if (last && first) {
    el.customerLastName = last;
    el.customerFirstName = first;
    if (el.customerName) {
      const customerNameField = el.customerName.closest("label, .field");
      if (customerNameField) customerNameField.classList.add("is-hidden");
    }
    return;
  }

  // 旧 customerName 欄の位置を利用して姓・名に置換
  const legacy = el.customerName;
  const legacyField = (legacy && legacy.closest("label, .field")) || el.nameField;

  if (!legacyField) return;

  const wrapper = document.createElement("div");
  wrapper.id = "splitNameField";
  wrapper.className = "field";
  wrapper.innerHTML = `
    <span>氏名</span>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <input id="customerLastName"
             type="text"
             autocomplete="family-name"
             placeholder="姓">
      <input id="customerFirstName"
             type="text"
             autocomplete="given-name"
             placeholder="名">
    </div>
  `;

  legacyField.insertAdjacentElement("afterend", wrapper);
  legacyField.classList.add("is-hidden");

  el.customerLastName = wrapper.querySelector("#customerLastName");
  el.customerFirstName = wrapper.querySelector("#customerFirstName");
}

function getCustomerNameParts_() {
  ensureSplitNameFields_();

  const lastName = String((el.customerLastName && el.customerLastName.value) || "").trim();
  const firstName = String((el.customerFirstName && el.customerFirstName.value) || "").trim();

  return {
    lastName,
    firstName,
    fullName: `${lastName} ${firstName}`.trim()
  };
}


function isCustomerNameRequired_(serviceCode, customerType) {
  const code = String(serviceCode || "").toUpperCase();
  const type = String(customerType || "").toUpperCase();

  // 会員向けで氏名入力を不要にするサービス
  if ([
    "TRAINING_SUPPORT45",
    "MPG_TRAINING_SUPPORT45",
    "PROCEDURE",
    "UNSUBSCRIBE",
    "MEAL_PLANNING"
  ].includes(code)) {
    return false;
  }

  // ダイエット無料カウンセリング
  // 会員：氏名入力不要 / 非会員：氏名入力必須
  if (code === "COUNSEL") {
    return type !== "MEMBER";
  }

  // 店内見学・パーソナル等は従来どおり
  return true;
}

function setCustomerNameVisible_(visible) {
  if (el.nameField) el.nameField.classList.add("is-hidden");

  const splitNameField =
    document.querySelector("#splitNameField");

  if (splitNameField) {
    splitNameField.classList.toggle(
      "is-hidden",
      !visible
    );
  }

  if (el.customerLastName) {
    el.customerLastName.required = !!visible;
  }

  if (el.customerFirstName) {
    el.customerFirstName.required = !!visible;
  }
}

function getCurrentCustomerType_(formType) {
  const normalized =
    String(formType || "").toUpperCase();

  if (normalized === "BOTH") {
    const checked = document.querySelector(
      'input[name="customer_type"]:checked'
    );
    return (checked && checked.value) || "";
  }

  return normalized;
}


function configureCustomerForm() {
  ensureSplitNameFields_();

  const formType =
    String(
      (selectedService && selectedService.form_type) || ""
    ).toUpperCase();

  const code =
    String(
      (selectedService && selectedService.service_code) || ""
    ).toUpperCase();

  const isTour =
    code === "TOUR" ||
    code === "MPG_TOUR45";

  const isCounsel =
    code === "COUNSEL";

  const isTrainingSupport =
    code === "TRAINING_SUPPORT45" ||
    code === "MPG_TRAINING_SUPPORT45";

  // トレーニングサポートは会員専用
  if (isTrainingSupport) {
    if (el.customerTypeField) {
      el.customerTypeField.classList.add(
        "is-hidden"
      );
    }

    if (el.memberNoField) {
      el.memberNoField.classList.remove(
        "is-hidden"
      );
    }

    setCustomerNameVisible_(false);

    if (el.phoneField) {
      el.phoneField.classList.add(
        "is-hidden"
      );
    }

    setAddressFieldsVisible_(false);

    configureMemberNumberInput_();

    return;
  }

  if (el.customerTypeField) {
    el.customerTypeField.classList.toggle(
      "is-hidden",
      formType !== "BOTH"
    );
  }

  if (el.memberNoField) {
    el.memberNoField.classList.toggle(
      "is-hidden",
      formType === "VISITOR"
    );
  }

  const initialCustomerType =
    getCurrentCustomerType_(formType);

  setCustomerNameVisible_(
    isCustomerNameRequired_(
      code,
      initialCustomerType
    )
  );

  // 店内見学は従来どおり住所必須
  if (isTour) {
    setAddressFieldsVisible_(true);

  } else if (isCounsel) {
    // カウンセリングは会員なら住所不要、非会員なら住所必須
    setAddressFieldsVisible_(
      initialCustomerType !== "MEMBER"
    );

  } else {
    setAddressFieldsVisible_(false);
  }

  configureMemberNumberInput_();

  document
    .querySelectorAll(
      'input[name="customer_type"]'
    )
    .forEach((radio) => {

      radio.onchange = () => {
        const customerType =
          radio.value;

        if (el.memberNoField) {
          el.memberNoField.classList.toggle(
            "is-hidden",
            customerType !== "MEMBER"
          );
        }

        setCustomerNameVisible_(
          isCustomerNameRequired_(
            code,
            customerType
          )
        );

        if (isCounsel) {
          setAddressFieldsVisible_(
            customerType !== "MEMBER"
          );
        }
      };
    });

  if (el.memberNo) {
    el.memberNo.oninput = () => {
      const code = String(
        selectedService && selectedService.service_code || ""
      ).trim().toUpperCase();

      if (code === "MPG_TRAINING_SUPPORT45") {
        el.memberNo.value =
          el.memberNo.value
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "")
            .slice(0, 9);
      } else {
        el.memberNo.value =
          el.memberNo.value.replace(
            /\D/g,
            ""
          );
      }
    };
  }

  if (el.postalCode) {
    el.postalCode.oninput =
      handlePostalCodeInput_;

    el.postalCode.onblur =
      handlePostalCodeInput_;
  }
}

const MPG_TRAINING_DEFAULTS_KEY_ =
  "anauts-mpg-training-defaults-v1";

function readMpgTrainingDefaults_() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(
        MPG_TRAINING_DEFAULTS_KEY_
      ) || "null"
    );

    if (!saved || typeof saved !== "object") {
      return { memberNo: "", email: "" };
    }

    return {
      memberNo: String(saved.memberNo || "")
        .replace(/\D/g, "")
        .slice(-6),
      email: String(saved.email || "")
        .trim()
        .slice(0, 254)
    };
  } catch (_) {
    return { memberNo: "", email: "" };
  }
}

function saveMpgTrainingDefaults_() {
  try {
    const memberNo = String(
      (el.memberNo && el.memberNo.value) || ""
    )
      .replace(/\D/g, "")
      .slice(0, 6);

    const email = String(
      (el.customerEmail && el.customerEmail.value) || ""
    )
      .trim()
      .slice(0, 254);

    localStorage.setItem(
      MPG_TRAINING_DEFAULTS_KEY_,
      JSON.stringify({
        memberNo: memberNo,
        email: email
      })
    );
  } catch (_) {
    // localStorageが使えない環境では通常入力を継続する。
  }
}

function restoreMpgTrainingDefaults_() {
  const saved = readMpgTrainingDefaults_();

  if (
    el.memberNo &&
    !String(el.memberNo.value || "").trim() &&
    /^\d{6}$/.test(saved.memberNo)
  ) {
    el.memberNo.value = saved.memberNo;
  }

  if (
    el.customerEmail &&
    !String(el.customerEmail.value || "").trim() &&
    saved.email
  ) {
    el.customerEmail.value = saved.email;
  }
}

function configureMemberNumberInput_() {
  if (!el.memberNo) return;

  const code = String(
    selectedService && selectedService.service_code || ""
  ).trim().toUpperCase();

  const isMpgTrainingSupport =
    code === "MPG_TRAINING_SUPPORT45";

  el.memberNo.setAttribute(
    "inputmode",
    "numeric"
  );
  el.memberNo.setAttribute(
    "pattern",
    "[0-9]{6}"
  );
  el.memberNo.setAttribute(
    "maxlength",
    "6"
  );
  el.memberNo.setAttribute("autocomplete", "off");
  el.memberNo.setAttribute(
    "placeholder",
    isMpgTrainingSupport ? "例：123456" : "例：108035"
  );

  el.memberNo.oninput = () => {
    el.memberNo.value =
      el.memberNo.value
        .replace(/\D/g, "")
        .slice(0, 6);

    if (isMpgTrainingSupport) {
      saveMpgTrainingDefaults_();
    }
  };

  if (isMpgTrainingSupport) {
    restoreMpgTrainingDefaults_();
    setupMpgMemberNumberReminder_();

    if (el.customerEmail) {
      el.customerEmail.oninput =
        saveMpgTrainingDefaults_;
      el.customerEmail.onchange =
        saveMpgTrainingDefaults_;
    }
  }
}


function setupMpgMemberNumberReminder_() {
  if (
    !el.memberNumberHelpButton ||
    !el.memberNumberHelpPanel ||
    !el.memberNumberLookupEmail ||
    !el.memberNumberLookupSendButton
  ) {
    return;
  }

  if (el.memberNumberHelpButton.dataset.bound === "1") {
    return;
  }

  el.memberNumberHelpButton.dataset.bound = "1";

  el.memberNumberHelpButton.addEventListener("click", () => {
    const willOpen =
      el.memberNumberHelpPanel.classList.contains("is-hidden");

    el.memberNumberHelpPanel.classList.toggle("is-hidden", !willOpen);

    if (willOpen) {
      const currentEmail = String(
        (el.customerEmail && el.customerEmail.value) || ""
      ).trim();

      const savedEmail = readMpgTrainingDefaults_().email;

      if (!String(el.memberNumberLookupEmail.value || "").trim()) {
        el.memberNumberLookupEmail.value =
          currentEmail || savedEmail || "";
      }

      el.memberNumberLookupEmail.focus();
    }
  });

  el.memberNumberLookupSendButton.addEventListener(
    "click",
    sendMpgMemberNumberReminder_
  );

  el.memberNumberLookupEmail.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      sendMpgMemberNumberReminder_();
    }
  });
}

function setMpgMemberNumberReminderStatus_(message, isError) {
  if (!el.memberNumberLookupStatus) return;

  el.memberNumberLookupStatus.textContent =
    String(message || "");

  el.memberNumberLookupStatus.classList.toggle(
    "member-number-help-error",
    !!isError
  );
}

async function sendMpgMemberNumberReminder_() {
  if (
    !el.memberNumberLookupEmail ||
    !el.memberNumberLookupSendButton
  ) {
    return;
  }

  const email = String(
    el.memberNumberLookupEmail.value || ""
  ).trim();

  if (
    !email ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    setMpgMemberNumberReminderStatus_(
      "メールアドレスを正しく入力してください。",
      true
    );
    el.memberNumberLookupEmail.focus();
    return;
  }

  setMpgMemberNumberReminderStatus_("送信しています…", false);
  el.memberNumberLookupSendButton.disabled = true;

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8"
      },
      body: JSON.stringify({
        action: "sendMpgMemberNumberReminder",
        email: email
      })
    });

    const result = await response.json();

    if (!result.ok) {
      throw new Error(
        result.message ||
        "会員番号メールを送信できませんでした。"
      );
    }

    if (el.customerEmail) {
      el.customerEmail.value = email;
      saveMpgTrainingDefaults_();
    }

    setMpgMemberNumberReminderStatus_(
      result.message ||
      "入力したメールアドレスが登録情報と一致する場合、会員番号をメールでお送りしました。",
      false
    );

  } catch (error) {
    setMpgMemberNumberReminderStatus_(
      error.message ||
      "送信中にエラーが発生しました。時間をおいて再度お試しください。",
      true
    );
  } finally {
    el.memberNumberLookupSendButton.disabled = false;
  }
}

function hasCounselMemberNo_() {
  return /^\d{6}$/.test(String((el.memberNo && el.memberNo.value) || "").trim());
}

function setAddressFieldsVisible_(visible) {
  [el.postalField, el.addressField, el.prefectureField, el.cityField, el.addressDetailField]
    .filter(Boolean)
    .forEach(node => node.classList.toggle("is-hidden", !visible));

  // 旧HTMLのaddressFieldしかない場合でも、新3項目を自動生成する。
  ensureSplitAddressFields_();

  [el.postalField, el.prefectureField, el.cityField, el.addressDetailField]
    .filter(Boolean)
    .forEach(node => node.classList.toggle("is-hidden", !visible));

  if (el.addressField) {
    el.addressField.classList.add("is-hidden");
  }
}

function ensureSplitAddressFields_() {
  if (!el.reservationForm || !el.postalField) return;

  if (!document.querySelector("#prefecture")) {
    const prefectureField = document.createElement("label");
    prefectureField.id = "prefectureField";
    prefectureField.className = "field";
    prefectureField.innerHTML =
      '<span>都道府県</span>' +
      '<input id="prefecture" type="text" autocomplete="address-level1" placeholder="例：千葉県">';
    el.postalField.insertAdjacentElement("afterend", prefectureField);
    el.prefectureField = prefectureField;
    el.prefecture = prefectureField.querySelector("#prefecture");
  }

  if (!document.querySelector("#city")) {
    const cityField = document.createElement("label");
    cityField.id = "cityField";
    cityField.className = "field";
    cityField.innerHTML =
      '<span>市区町村</span>' +
      '<input id="city" type="text" autocomplete="address-level2" placeholder="例：八千代市">';
    el.prefectureField.insertAdjacentElement("afterend", cityField);
    el.cityField = cityField;
    el.city = cityField.querySelector("#city");
  }

  if (!document.querySelector("#addressDetail")) {
    const detailField = document.createElement("label");
    detailField.id = "addressDetailField";
    detailField.className = "field";
    detailField.innerHTML =
      '<span>続きの住所</span>' +
      '<input id="addressDetail" type="text" autocomplete="street-address" placeholder="町名・番地・建物名・部屋番号">';
    el.cityField.insertAdjacentElement("afterend", detailField);
    el.addressDetailField = detailField;
    el.addressDetail = detailField.querySelector("#addressDetail");
  }

  if (el.postalCode) {
    el.postalCode.setAttribute("inputmode", "numeric");
    el.postalCode.setAttribute("maxlength", "8");
    el.postalCode.setAttribute("placeholder", "2760040");
  }
}

let postalLookupTimer_ = null;

function handlePostalCodeInput_() {
  if (!el.postalCode) return;

  const digits = el.postalCode.value.replace(/\D/g, "").slice(0, 7);
  el.postalCode.value = digits;

  clearTimeout(postalLookupTimer_);

  if (digits.length !== 7) return;

  postalLookupTimer_ = setTimeout(() => lookupPostalAddress_(digits), 180);
}

async function lookupPostalAddress_(postalCode) {
  try {
    const response = await fetch(
      `https://zipcloud.ibsnet.co.jp/api/search?zipcode=${encodeURIComponent(postalCode)}`,
      { cache: "no-store" }
    );

    if (!response.ok) return;

    const data = await response.json();
    const row = Array.isArray(data.results) ? data.results[0] : null;

    if (!row) return;

    ensureSplitAddressFields_();

    if (el.prefecture) el.prefecture.value = row.address1 || "";
    if (el.city) el.city.value = `${row.address2 || ""}${row.address3 || ""}`;
    if (el.addressDetail) el.addressDetail.focus();

  } catch (error) {
    // 郵便番号検索失敗時も手入力は可能。
  }
}

function getAddressParts_() {
  ensureSplitAddressFields_();

  const postalCode = String((el.postalCode && el.postalCode.value) || "").trim();
  const prefecture = String((el.prefecture && el.prefecture.value) || "").trim();
  const city = String((el.city && el.city.value) || "").trim();
  const addressDetail = String((el.addressDetail && el.addressDetail.value) || "").trim();

  return {
    postalCode,
    prefecture,
    city,
    addressDetail,
    fullAddress: `${prefecture}${city}${addressDetail}`
  };
}


el.prevWeekButton.addEventListener("click", () => changeWeek(-7));
el.nextWeekButton.addEventListener("click", () => changeWeek(7));
el.reloadButton.addEventListener("click", () => loadWeek({ force: true }));
el.reservationForm.addEventListener("submit", submitReservation);
el.newReservationButton.addEventListener("click", () => {
  el.completeSection.classList.add("is-hidden");
  selectedSlot = null;
  loadWeek();
});

el.consultationMethodInputs.forEach((input) => {
  input.addEventListener("change", () => {
    selectedSlot = null;
    el.customerSection.classList.add("is-hidden");
    el.completeSection.classList.add("is-hidden");
    if (el.consultationMethodNote) {
      el.consultationMethodNote.textContent = getConsultationMethod_() === "ONLINE"
        ? "ONLINEの日程を表示しています。"
        : "対面はThe Forest Gymで実施します。";
    }
    loadWeek();
  });
});

function getConsultationMethod_() {
  if (!selectedService || String(selectedService.service_code || "").toUpperCase() !== "COUNSEL") {
    return "";
  }
  const checked = el.consultationMethodInputs.find((input) => input.checked);
  return (checked && checked.value) || "ONLINE";
}

async function loadWeek(options = {}) {
  const requestVersion = ++weekLoadVersion;

  if (!selectedService) return;

  const isTour = isTourService_();
  const force = options.force === true;
  const silent = options.silent === true;
  const preserveComplete = options.preserveComplete === true;
  const cached = isTour ? readTourWeekCache_() : null;

  // 店内見学は、保存済みの前回画面を通信前に同期描画する。
  if (cached && !force) {
    selectedSlot = null;
    el.customerSection.classList.add("is-hidden");
    if (!preserveComplete) el.completeSection.classList.add("is-hidden");
    renderWeek(cached.results);
    renderWeekStatus_(cached.results);
    updateNav();

    // 前回画面は即時表示する。1時間以上経過している場合だけ裏で再取得する。
    const cacheAge = Math.max(0, Date.now() - Number(cached.saved_at || 0));
    if (cacheAge >= TOUR_WEEK_CACHE_MAX_AGE_MS) {
      window.setTimeout(() => {
        loadWeek({ force: true, silent: true, preserveComplete: true });
      }, 0);
    } else {
      // 新規予約だけは1時間を待たず、軽量な世代番号確認で即時反映する。
      checkTourWeekVersion_(cached);
    }
    return;
  }

  if (loading) {
    pendingWeekReload = true;
    return;
  }

  loading = true;
  if (!preserveComplete) {
    selectedSlot = null;
    el.customerSection.classList.add("is-hidden");
    el.completeSection.classList.add("is-hidden");
  }
  if (!silent) {
    el.weekStatus.textContent = "7日分の空き時間を確認しています…";
    if (!cached) renderLoadingWeek_();
  }
  updateNav();

  const dates = weekDates_();

  try {
    let results = null;

    if (typeof window.ANAUTS_FETCH_WEEK_SLOTS === "function") {
      results = await window.ANAUTS_FETCH_WEEK_SLOTS(dates.slice());
    } else {
      results = await fetchWeekSlotsRange_(dates);
    }

    if (requestVersion !== weekLoadVersion) return;

    if (!Array.isArray(results) || results.length !== dates.length) {
      if (isTour) {
        throw new Error("空き時間を取得できませんでした。");
      }
      results = await fetchSlotsWithLimit_(dates, requestVersion);
    }

    if (requestVersion !== weekLoadVersion) return;

    const first = results.find((result) => result.ok && result.data);
    if (first && first.data && first.data.public_days !== undefined) {
      publicDays = Number(first.data.public_days) || 30;
    }

    renderWeek(results);
    renderWeekStatus_(results);

    if (isTour) {
      writeTourWeekCache_(results, cached && cached.version);
      fetchTourReservationVersion_().then((version) => {
        if (version) writeTourWeekCache_(results, version);
      }).catch(() => {});
    }
  } catch (error) {
    if (!cached) {
      el.weekStatus.textContent = error.message || "空き時間の取得に失敗しました。";
    } else if (!silent) {
      renderWeek(cached.results);
      renderWeekStatus_(cached.results);
    }
  } finally {
    loading = false;
    updateNav();

    if (pendingWeekReload) {
      pendingWeekReload = false;
      loadWeek(options);
    }
  }
}

function isTourService_() {
  return String(selectedService && selectedService.service_code || "").toUpperCase() === "TOUR";
}

function isTourSlotBookableNow_(slot, fallbackDate = "") {
  if (!isTourService_()) return true;
  const date = String(slot && slot.date || fallbackDate || "").trim();
  const start = String(slot && slot.start_time || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}$/.test(start)) {
    return false;
  }

  const normalizedStart = start.length === 4 ? "0" + start : start;
  const startAt = new Date(date + "T" + normalizedStart + ":00+09:00");
  if (Number.isNaN(startAt.getTime())) return false;
  const deadline = Date.parse(slot.booking_deadline_at || "");
  return Number.isFinite(deadline) && Date.now() < deadline;
}

// Forest Gym staff accept only tours on New Year's Eve 2026.
function isTfgStaffBookingClosed_(date) {
  return String(date || "").replace(/\//g, "-").slice(0, 10) === "2026-12-31" &&
    ["COUNSEL", "PROCEDURE", "MEAL_PLANNING", "TRAINING_SUPPORT45", "UNSUBSCRIBE"]
      .includes(String(selectedService?.service_code || "").trim().toUpperCase());
}

function getRenderableSlots_(result) {
  const rawSlots = result && result.data && Array.isArray(result.data.slots)
    ? result.data.slots
    : [];
  if (!isTourService_()) {
    return rawSlots.filter(slot => !isTfgStaffBookingClosed_(slot?.date || result.data.date));
  }

  const fallbackDate = result && result.data ? result.data.date : "";
  return rawSlots.filter((slot) =>
    Number((slot == null || slot.capacity == null) ? 1 : slot.capacity) > 0 &&
    isTourSlotBookableNow_(slot, fallbackDate)
  );
}

function startTourBackgroundRefresh_() {
  if (!isTourService_() || tourBackgroundRefreshTimer) return;

  tourBackgroundRefreshTimer = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    loadWeek({ force: true, silent: true, preserveComplete: true });
  }, TOUR_BACKGROUND_REFRESH_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !isTourService_()) return;
    const cached = readTourWeekCache_();
    const cacheAge = cached
      ? Math.max(0, Date.now() - Number(cached.saved_at || 0))
      : TOUR_WEEK_CACHE_MAX_AGE_MS;
    if (cacheAge >= TOUR_WEEK_CACHE_MAX_AGE_MS) {
      loadWeek({ force: true, silent: true, preserveComplete: true });
    }
  });
}

function weekDates_() {
  return Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + index);
    return apiDate(date);
  });
}

function tourWeekCacheKey_() {
  return TOUR_WEEK_CACHE_PREFIX + apiDate(weekStart);
}

function readTourWeekCache_() {
  if (!isTourService_()) return null;
  try {
    const cached = JSON.parse(localStorage.getItem(tourWeekCacheKey_()) || "null");
    if (
      !cached ||
      cached.start_date !== apiDate(weekStart) ||
      !Array.isArray(cached.results) ||
      cached.results.length !== DAYS
    ) return null;
    if (cached.public_days !== undefined) {
      publicDays = Number(cached.public_days) || 30;
    }
    return cached;
  } catch (_) {
    return null;
  }
}

function writeTourWeekCache_(results, version = "") {
  if (!isTourService_() || !Array.isArray(results) || results.length !== DAYS) return;
  try {
    localStorage.setItem(tourWeekCacheKey_(), JSON.stringify({
      start_date: apiDate(weekStart),
      saved_at: Date.now(),
      public_days: publicDays,
      version: String(version || ""),
      results
    }));
  } catch (_) {
    // 保存できない環境では通常取得を継続する。
  }
}

function renderWeekStatus_(results) {
  const total = results.reduce((sum, result) =>
    sum + getRenderableSlots_(result).length, 0
  );
  const failed = results.filter((result) => !result.ok).length;

  if (failed) {
    el.weekStatus.textContent = `${DAYS - failed}日分を表示しました。${failed}日分は取得できませんでした。`;
  } else {
    el.weekStatus.textContent = total
      ? `この7日間に${total}件の空きがあります。`
      : "この7日間に空きはありません。";
  }
}

async function fetchTourReservationVersion_() {
  const url = new URL(API_URL);
  url.searchParams.set("action", "getTourReservationVersion");
  url.searchParams.set("_", Date.now().toString());
  const response = await fetch(url.toString(), { cache: "no-store" });
  if (!response.ok) return "";
  const result = await response.json();
  return String(result && result.ok && result.data && result.data.version || "");
}

function checkTourWeekVersion_(cached) {
  if (tourVersionCheckInFlight || !cached) return;
  tourVersionCheckInFlight = true;
  fetchTourReservationVersion_().then((version) => {
    if (!version) return;
    if (!cached.version) {
      writeTourWeekCache_(cached.results, version);
      return;
    }
    if (version !== String(cached.version)) {
      loadWeek({ force: true, silent: true });
    }
  }).catch(() => {
    // 前回画面を維持する。
  }).finally(() => {
    tourVersionCheckInFlight = false;
  });
}

function updateTourCacheAfterReservation_(slot) {
  if (!isTourService_() || !slot) return;
  const cached = readTourWeekCache_();
  if (!cached) return;

  const results = cached.results.map((result) => {
    if (!result || !result.data || result.data.date !== slot.date) return result;
    const slots = Array.isArray(result.data.slots) ? result.data.slots : [];
    return Object.assign({}, result, {
      data: Object.assign({}, result.data, {
        slots: slots.filter((item) =>
          !(item.date === slot.date && item.start_time === slot.start_time)
        )
      })
    });
  });

  writeTourWeekCache_(results, cached.version);
  renderWeek(results);
  renderWeekStatus_(results);
}

function refreshTourWeekAfterReservation_() {
  window.setTimeout(() => {
    loadWeek({ force: true, silent: true, preserveComplete: true });
  }, 0);
}

async function fetchWeekSlotsRange_(dates) {
  if (!selectedService || !Array.isArray(dates) || !dates.length) return null;

  const serviceCode =
    String(selectedService.service_code || "")
      .trim()
      .toUpperCase();
  const isTour = serviceCode === "TOUR";
  const isMpgService =
    serviceCode === "MPG_TOUR45" ||
    serviceCode === "MPG_TRAINING_SUPPORT45";

  // MPGも世代管理付きの週次一括APIを使う。
  // 予約・シフト更新時はキャッシュ世代が切り替わり、
  // 予約確定時にも最新状態を再検証するため、日別HTTPを7本送る必要はない。
  const url = new URL(API_URL);
  url.searchParams.set("action", "getAvailableSlotsRange");
  url.searchParams.set("service_code", selectedService.service_code);
  if (getConsultationMethod_()) {
    url.searchParams.set("consultation_method", getConsultationMethod_());
  }
  url.searchParams.set("start_date", dates[0]);
  url.searchParams.set("days", String(dates.length));
  const maxAttempts = isTour ? TOUR_RANGE_MAX_ATTEMPTS : 1;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    url.searchParams.set("_", `${Date.now()}-${attempt}`);

    const controller = isTour && typeof AbortController === "function"
      ? new AbortController()
      : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), TOUR_RANGE_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(url.toString(), {
        cache: "no-store",
        ...(controller ? { signal: controller.signal } : {})
      });

      if (!response.ok) {
        const httpError = new Error(`HTTP ${response.status}`);
        httpError.retryable = response.status === 429 || response.status >= 500;
        throw httpError;
      }

      const result = await response.json();
      const rangeResults = result && result.ok === true && result.data &&
        Array.isArray(result.data.results)
        ? result.data.results
        : null;

      if (rangeResults && rangeResults.length === dates.length) {
        return rangeResults;
      }

      if (!isTour) return null;

      const resultError = new Error(
        result && result.message
          ? result.message
          : "空き時間を取得できませんでした。"
      );
      resultError.code = String((result && result.code) || "");
      resultError.userMessage = String((result && result.message) || "");
      resultError.retryable = resultError.code === "TOUR_AVAILABILITY_BUSY";
      resultError.retryAfterMs = Math.min(
        5000,
        Math.max(0, Number(result && result.data && result.data.retry_after_seconds) * 1000 || 0)
      );
      throw resultError;
    } catch (error) {
      if (!isTour) {
        // 一括APIが利用できない間も、従来の日別取得へ自動で戻す。
        return null;
      }

      lastError = error;
      const canRetry =
        attempt + 1 < maxAttempts &&
        isRetryableTourRangeError_(error, attempt);

      if (!canRetry) break;

      el.weekStatus.textContent =
        `通信が不安定なため、空き時間を再確認しています…（${attempt + 2}/${maxAttempts}）`;
      await waitForTourRangeRetry_(tourRangeRetryDelay_(error, attempt));
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  throw new Error(tourRangeUserMessage_(lastError));
}

function isRetryableTourRangeError_(error, attempt) {
  if (!error) return false;
  // 初回のコールドスタートが45秒を超えても、GAS側の計算は継続して
  // キャッシュされるため、タイムアウト後は1回だけ自動で取り直す。
  if (error.name === "AbortError") return attempt === 0;
  if (error.retryable === true) return true;

  return error.name === "TypeError" ||
    error.name === "SyntaxError" ||
    /failed to fetch|networkerror|load failed/i.test(String(error.message || ""));
}

function tourRangeRetryDelay_(error, attempt) {
  const retryAfterMs = Number(error && error.retryAfterMs);
  return retryAfterMs > 0
    ? retryAfterMs
    : TOUR_RANGE_RETRY_DELAY_MS * (attempt + 1);
}

function waitForTourRangeRetry_(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function tourRangeUserMessage_(error) {
  if (error && error.name === "AbortError") {
    return "空き時間の取得に時間がかかっています。「空き状況を更新」を押して、もう一度お試しください。";
  }
  if (error && error.userMessage) return error.userMessage;

  return "通信が一時的に不安定です。少し待ってから「空き状況を更新」を押してください。";
}

async function fetchSlotsWithLimit_(dates, requestVersion) {
  const pending = dates.map((date) => ({
    ok: true,
    pending: true,
    data: { date, slots: [] }
  }));
  let cursor = 0;
  let completed = 0;

  renderWeek(pending);

  async function worker_() {
    while (cursor < dates.length && requestVersion === weekLoadVersion) {
      const index = cursor++;
      pending[index] = await fetchSlots(dates[index]);
      completed += 1;

      if (requestVersion !== weekLoadVersion) return;
      renderWeek(pending);
      el.weekStatus.textContent = `予約可能時間を確認しています… ${completed}/${dates.length}日`;
    }
  }

  const workerServiceCode =
    String(selectedService && selectedService.service_code || "")
      .trim()
      .toUpperCase();
  const isTour = workerServiceCode === "TOUR";
  const isMpgService =
    workerServiceCode === "MPG_TOUR45" ||
    workerServiceCode === "MPG_TRAINING_SUPPORT45";
  const workerCount =
    isMpgService
      ? Math.min(4, dates.length)
      : (
          isTour ||
          typeof window.ANAUTS_FETCH_WEEK_SLOTS === "function"
            ? Math.min(2, dates.length)
            : dates.length
        );
  await Promise.all(Array.from({ length: workerCount }, () => worker_()));
  return pending;
}

async function fetchSlots(date) {
  const url = new URL(API_URL);
  url.searchParams.set("action", "getAvailableSlots");
  url.searchParams.set("service_code", selectedService.service_code);
  if (getConsultationMethod_()) {
    url.searchParams.set("consultation_method", getConsultationMethod_());
  }
  url.searchParams.set("date", date);
  url.searchParams.set("_", Date.now().toString());

  try {
    const response = await fetch(url.toString(), { cache: "no-store" });
    return await response.json();
  } catch (error) {
    return { ok: false, message: error.message, data: { date, slots: [] } };
  }
}

function renderWeek(results) {
  el.weekList.textContent = "";

  results.forEach((result, index) => {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + index);

    const row = document.createElement("section");
    row.className = "day-row";

    const label = document.createElement("div");
    label.className = "day-label";
    label.innerHTML =
      `<strong>${date.getMonth() + 1}/${date.getDate()}</strong>` +
      `<span>（${["日","月","火","水","木","金","土"][date.getDay()]}）</span>`;

    const area = document.createElement("div");
    area.className = "day-slots";

    const slots = getRenderableSlots_(result);

    if (result.pending) {
      const p = document.createElement("p");
      p.className = "no-slots";
      p.textContent = "読込中…";
      area.append(p);
    } else if (!result.ok || !slots.length) {
      const p = document.createElement("p");
      p.className = "no-slots";
      p.textContent = result.ok ? "空きなし" : (result.message || "取得失敗");
      area.append(p);
    } else {
      slots.forEach((slot) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "slot-button";
        button.textContent = slot.start_time;
        button.addEventListener("click", () => selectSlot(slot, button));
        area.append(button);
      });
    }

    row.append(label, area);
    el.weekList.append(row);
  });

  updateWeekRange_();
}

function selectSlot(slot, button) {
  document.querySelectorAll(".slot-button").forEach((item) => item.classList.remove("is-selected"));
  button.classList.add("is-selected");
  selectedSlot = slot;

  el.selectedSlotText.textContent =
    `${jpDate(slot.date)} ${slot.start_time}〜${slot.end_time} / ` +
    `${selectedService.service_name}`;

  el.customerSection.classList.remove("is-hidden");
  el.customerSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function changeWeek(days) {
  const next = new Date(weekStart);
  next.setDate(next.getDate() + days);

  const max = new Date(today);
  max.setDate(max.getDate() + publicDays);

  if (next < today) weekStart = new Date(today);
  else if (next <= max) weekStart = next;

  renderLoadingWeek_();
  el.weekStatus.textContent = "選択した週の空き時間を確認しています…";
  updateNav();
  loadWeek();
}

function renderLoadingWeek_() {
  const pending = Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + index);
    return {
      ok: true,
      pending: true,
      data: { date: apiDate(date), slots: [] }
    };
  });
  renderWeek(pending);
}

function updateWeekRange_() {
  const end = new Date(weekStart);
  end.setDate(end.getDate() + 6);
  el.weekRange.textContent =
    `${weekStart.getMonth() + 1}月${weekStart.getDate()}日〜` +
    `${end.getMonth() + 1}月${end.getDate()}日`;
}

function updateNav() {
  const max = new Date(today);
  max.setDate(max.getDate() + publicDays);

  const next = new Date(weekStart);
  next.setDate(next.getDate() + 7);

  // 週の取得中でも移動先は選べる。進行中の取得結果は version で破棄し、
  // 選択された最新の週を pendingWeekReload で続けて取得する。
  el.prevWeekButton.disabled = weekStart <= today;
  el.nextWeekButton.disabled = next > max;
  el.reloadButton.disabled = loading;
}

function waitForDietCounseling_(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function createDietCounselingSubmissionKey_() {
  let randomPart = "";
  if (
    window.crypto &&
    typeof window.crypto.randomUUID === "function"
  ) {
    randomPart = window.crypto.randomUUID().replace(/-/g, "");
  } else {
    randomPart = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  }
  return `DCR-${randomPart}`.toUpperCase();
}

async function getDietCounselingReservationStatus_(submissionKey) {
  try {
    const url = new URL(API_URL);
    url.searchParams.set("action", "getDietCounselingReservationStatus");
    url.searchParams.set("submission_key", submissionKey);
    url.searchParams.set("_", Date.now().toString());
    const response = await fetch(url.toString(), { cache: "no-store" });
    const result = await response.json();
    return result && result.ok === true && result.data && result.data.found === true
      ? result
      : null;
  } catch (_) {
    return null;
  }
}

async function waitForDietCounselingReservation_(submissionKey, shouldStop) {
  const backgroundDeadline = Date.now() + DIET_COUNSELING_BACKGROUND_CONFIRM_LIMIT_MS;
  await waitForDietCounseling_(DIET_COUNSELING_CONFIRM_INITIAL_DELAY_MS);
  while (!shouldStop() && Date.now() < backgroundDeadline) {
    const confirmed = await getDietCounselingReservationStatus_(submissionKey);
    if (confirmed) return confirmed;
    await waitForDietCounseling_(DIET_COUNSELING_CONFIRM_POLL_MS);
  }
  return null;
}

function createDietCounselingAcceptedReservation_(payload) {
  return {
    ok: true,
    data: {
      date: payload.date,
      start_time: payload.start_time,
      end_time: (selectedSlot && selectedSlot.end_time) || "",
      reservation_id: "受付済み",
      pending_confirmation: true
    }
  };
}

async function submitDietCounselingReservationWithConfirmation_(payload) {
  let stopBackgroundConfirmation = false;
  const postOutcome = fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  })
    .then((response) => response.json())
    .then((result) => ({ type: "post", result }))
    .catch((error) => ({ type: "post-error", error }));
  const statusOutcome = waitForDietCounselingReservation_(
    payload.submission_key,
    () => stopBackgroundConfirmation
  )
    .then((result) => ({ type: "status", result }))
    .catch((error) => ({ type: "status-error", error }));
  const displayLimitOutcome = waitForDietCounseling_(DIET_COUNSELING_SUBMIT_DISPLAY_LIMIT_MS)
    .then(() => ({ type: "display-limit" }));

  const first = await Promise.race([postOutcome, statusOutcome, displayLimitOutcome]);
  if (first.type === "status" && first.result) {
    stopBackgroundConfirmation = true;
    return first.result;
  }
  if (first.type === "post") {
    stopBackgroundConfirmation = true;
    return first.result;
  }
  if (first.type === "post-error") {
    const recovery = await Promise.race([statusOutcome, displayLimitOutcome]);
    if (recovery.type === "status" && recovery.result) {
      stopBackgroundConfirmation = true;
      return recovery.result;
    }
  }
  return createDietCounselingAcceptedReservation_(payload);
}

async function submitReservation(event) {
  event.preventDefault();
  hideError();

  if (isTfgStaffBookingClosed_(selectedSlot?.date)) {
    showError("12月31日のスタッフ対応は店内見学のみです。別の日を選択してください。");
    return;
  }

  if (!selectedSlot) {
    showError("予約時間を選択してください。");
    return;
  }

  const formType = String(selectedService.form_type || "").toUpperCase();
  let customerType = formType;

  if (formType === "BOTH") {
    const checkedCustomerType = document.querySelector('input[name="customer_type"]:checked');
    customerType = (checkedCustomerType && checkedCustomerType.value) || "";
    if (!customerType) {
      showError("会員または非会員を選択してください。");
      return;
    }
  }

  const memberNo = el.memberNo.value.trim();
  const nameParts = getCustomerNameParts_();
  const email = el.customerEmail.value.trim();
  const phone = el.customerPhone.value.trim();
  const serviceCode = String(selectedService.service_code || "").toUpperCase();
  const nameRequired = isCustomerNameRequired_(
    serviceCode,
    customerType
  );
  const name = nameRequired
    ? nameParts.fullName
    : "";
  const isTour =
    serviceCode === "TOUR" ||
    serviceCode === "MPG_TOUR45";
  const isCounsel = serviceCode === "COUNSEL";
  const isTrainingSupport =
    serviceCode === "TRAINING_SUPPORT45" ||
    serviceCode === "MPG_TRAINING_SUPPORT45";
  const isMpgTrainingSupport =
    serviceCode === "MPG_TRAINING_SUPPORT45";
  const addressParts = getAddressParts_();

  if ((customerType === "MEMBER" || isTrainingSupport) && !memberNo) {
    showError("会員番号を入力してください。");
    return;
  }

  if (
    (customerType === "MEMBER" || isTrainingSupport) &&
    !/^\d{6}$/.test(memberNo)
  ) {
    showError("会員番号は6桁の数字で入力してください。");
    return;
  }

  if (
    nameRequired &&
    !nameParts.lastName
  ) {
    showError("姓を入力してください。");
    return;
  }

  if (
    nameRequired &&
    !nameParts.firstName
  ) {
    showError("名を入力してください。");
    return;
  }

  if (!email) {
    showError("メールアドレスを入力してください。");
    return;
  }

  if (customerType === "VISITOR" && !phone) {
    showError("電話番号を入力してください。");
    return;
  }

  const needsAddress =
    isTour ||
    (isCounsel && !/^\d{6}$/.test(memberNo));

  if (needsAddress) {
    if (!/^\d{7}$/.test(addressParts.postalCode)) {
      showError("郵便番号を7桁の数字で入力してください。");
      return;
    }
    if (!addressParts.prefecture) {
      showError("都道府県を入力してください。");
      return;
    }
    if (!addressParts.city) {
      showError("市区町村を入力してください。");
      return;
    }
    if (!addressParts.addressDetail) {
      showError("続きの住所を入力してください。");
      return;
    }
  }

  el.submitButton.disabled = true;
  el.submitButton.textContent = "予約処理中…";

  try {
    const payload = {
      action: "createReservation",
      service_code: selectedService.service_code,
      consultation_method: getConsultationMethod_(),
      date: selectedSlot.date,
      start_time: selectedSlot.start_time,
      customer_type: customerType,
      // MPGは画面上は6桁の数字だけを入力。既存会員マスターとの互換性のため
      // API送信時のみ内部的にMPG接頭辞を補う。
      member_no:
        isMpgTrainingSupport
          ? "MPG" + memberNo
          : memberNo,
      customer_name: name,
      customer_last_name:
        nameRequired
          ? nameParts.lastName
          : "",
      customer_first_name:
        nameRequired
          ? nameParts.firstName
          : "",
      customer_email: email,
      customer_phone: phone,
      postal_code: needsAddress ? addressParts.postalCode : "",
      prefecture: needsAddress ? addressParts.prefecture : "",
      city: needsAddress ? addressParts.city : "",
      address_detail: needsAddress ? addressParts.addressDetail : "",
      address: needsAddress ? addressParts.fullAddress : "",
      note: el.note.value.trim()
    };

    if (isCounsel) {
      payload.submission_key = createDietCounselingSubmissionKey_();
    }

    let result;
    if (isCounsel) {
      result = await submitDietCounselingReservationWithConfirmation_(payload);
    } else {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
      result = await response.json();
    }

    if (!result.ok) {
      throw new Error(userMessage(result));
    }

    if (isTour) {
      updateTourCacheAfterReservation_(selectedSlot);

      if (typeof window.gtag === "function") {
        window.gtag("event", "visit_reservation_complete", {
          service_code: serviceCode
        });
      }
    }

    el.submitButton.disabled = false;
    el.submitButton.textContent = "この内容で予約する";
    el.customerSection.classList.add("is-hidden");
    el.completeSection.classList.remove("is-hidden");
    el.completeSummary.textContent =
      `${jpDate(result.data.date)} ${result.data.start_time}〜${result.data.end_time} / ` +
      `${selectedService.service_name}` +
      (getConsultationMethod_() ? ` / ${getConsultationMethod_() === "ONLINE" ? "ONLINE" : "対面"}` : "");
    el.reservationId.textContent = result.data.reservation_id || "予約済み";
    el.completeSection.scrollIntoView({ behavior: "smooth", block: "start" });
    if (isTour) refreshTourWeekAfterReservation_();
  } catch (error) {
    showError(error.message || "予約に失敗しました。");
  } finally {
    el.submitButton.disabled = false;
    el.submitButton.textContent = "この内容で予約する";
  }
}

function userMessage(result) {
  const messages = {
    MEMBER_NOT_FOUND: "会員番号が確認できません。",
    MEMBER_EMAIL_MISMATCH: "会員番号と登録メールが一致しません。",
    MEMBER_INACTIVE: "現在有効な会員番号ではありません。",
    PERSONAL_TRAINER_REQUIRED: "担当トレーナーを確認できませんでした。空き状況を更新し、日時を選び直してください。",
    SLOT_NOT_AVAILABLE: "選択した時間は埋まりました。空き状況を更新してください。",
    CUSTOMER_TYPE_REQUIRED: "会員または非会員を選択してください。",
    CUSTOMER_PHONE_REQUIRED: "電話番号を入力してください。",
    MPG_MONTHLY_BOOKING_LIMIT: "トレーニングサポートは1会員につき月4回までご予約いただけます。",
    INVALID_MEMBER_NO: "会員番号は6桁の数字で入力してください。"
  };

  return messages[result.code] || result.message || "予約に失敗しました。";
}

function showFatal(message) {
  el.fatalError.textContent = message;
  el.fatalErrorSection.classList.remove("is-hidden");
}

function showError(message) {
  el.formError.textContent = message;
  el.formError.classList.remove("is-hidden");
}

function hideError() {
  el.formError.textContent = "";
  el.formError.classList.add("is-hidden");
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function apiDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function jpDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return `${year}年${month}月${day}日（${["日","月","火","水","木","金","土"][date.getDay()]}）`;
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
