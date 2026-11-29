(function loadCampaignCalculation(initialize) {
  "use strict";

  if (typeof module !== "undefined") {
    module.exports = require("./campaign-calculation-rules.js");
    return;
  }

  if (typeof document === "undefined") return;
  const rules = globalThis.CampaignCalculationRules;
  if (rules) initialize(rules);
  else {
    // A previously installed home-screen app can load this script with cached HTML.
    const script = document.createElement("script");
    script.src = "./campaign-calculation-rules.js?v=20261128-tour-calculation";
    script.onload = () => initialize(globalThis.CampaignCalculationRules);
    document.head.append(script);
  }

})(function initializeCampaignCalculation(rules) {
  "use strict";

  const {calculate, campaignPeriod, availableMonthsForDate, commonLists, defaultFields} = rules;
  const tokyoDate = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"});
  const form = document.querySelector("#campaignCalculationForm");
  if (!form) return;
  const view = document.querySelector("#campaignCalculationView");
  const table = view.querySelector("tbody");
  const fullWidthRows = new Set([20, 29, 30, 31, 32, 33]);
  const number = new Intl.NumberFormat("ja-JP", {maximumFractionDigits: 0});
  const formatDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ?
    value.split("-").map(Number).join("/") : value;
  const formatMoney = (value, regularPrice = false) => {
    if (typeof value !== "number") return value ?? "";
    const amount = `${value < 0 ? "▲" : ""}${number.format(Math.abs(value))}円`;
    return regularPrice ? `（通常${amount}）` : amount;
  };

  if (!view.querySelector("#campaignCalculationChannel")) {
    view.querySelector("#campaignCalculationPrint").insertAdjacentHTML("beforebegin",
      '<label>受付 <select id="campaignCalculationChannel"><option value="store">見学・店頭</option><option value="web">WEB</option></select></label> ' +
      '<label>対象月 <select id="campaignCalculationMonth"></select></label>');
  }
  const channelField = view.querySelector("#campaignCalculationChannel");
  const monthField = view.querySelector("#campaignCalculationMonth");
  const title = view.querySelector(".campaign-title");
  let selectedMonth = "";

  function setChoices(field, choices, selected) {
    field.replaceChildren(...choices.map(value =>
      new Option(formatDate(value) || "（空欄）", value, value === selected)));
    field.value = selected;
  }

  for (const [name, choices] of Object.entries(commonLists)) {
    setChoices(form.elements.namedItem(name), choices, defaultFields[name]);
  }

  function refreshCampaign(now = new Date()) {
    const today = tokyoDate.format(now);
    const months = availableMonthsForDate(today, channelField.value);
    const allowed = Array.from(monthField.options, option => option.value);
    const nextMonth = months.includes(monthField.value) ? monthField.value : months[0];
    if (months.join() !== allowed.join()) setChoices(monthField, months, nextMonth);
    monthField.disabled = months.length === 1;
    if (selectedMonth !== nextMonth) {
      const period = campaignPeriod(nextMonth);
      selectedMonth = nextMonth;
      setChoices(form.elements.created, period.created, period.created.includes(today) ? today : period.created[0]);
      setChoices(form.elements.start, period.start, period.start.includes(today) ? today : period.start[0]);
      title.textContent = period.title;
    }
  }

  const printFields = Array.from(form.querySelectorAll("input, select"), field => {
    const value = document.createElement("span");
    value.className = "campaign-print-value";
    const label = field.closest("label");
    label.append(value);
    if (field.tagName === "SELECT" && field.name !== "created") label.classList.add("campaign-print-underlined");
    return [field, value];
  });

  const memberNameField = form.elements.namedItem("memberName");
  const memberNumberLabel = form.querySelector(".campaign-member-number");

  function updateMemberNumberVisibility() {
    const empty = !memberNameField.value.trim();
    memberNameField.closest("label").classList.toggle("is-name-empty", empty);
    memberNumberLabel.classList.toggle("is-name-empty", empty);
  }

  function updatePrintFields() {
    for (const [field, value] of printFields) {
      const text = field.value.trim();
      value.textContent = field.name === "memberName" && text ? `${text} さま` : formatDate(text);
      const label = field.closest("label");
      label.classList.toggle("campaign-print-empty-member",
        field.name === "memberName" && !text);
    }
  }

  function render() {
    refreshCampaign();
    updateMemberNumberVisibility();
    const data = Object.fromEntries(printFields.map(([field]) => [field.name, field.value]));
    const result = calculate(data, selectedMonth);
    const rows = [];
    for (let row = 10; row <= 38; row++) {
      const [label, amount, due, note] = result.rows[row] || [];
      const tr = document.createElement("tr");
      tr.classList.toggle("campaign-emphasis", row === 15 || (row >= 22 && row <= 24));
      const cells = fullWidthRows.has(row) ? [label] :
        [label, formatMoney(amount, row === 11 || row === 16), formatDate(due || ""), note];
      cells.forEach((value, index) => {
        const td = document.createElement("td");
        if (cells.length === 1) td.colSpan = 4;
        if (index === 1 && amount < 0) td.className = "campaign-negative";
        td.textContent = value ?? "";
        tr.append(td);
      });
      rows.push(tr);
    }
    table.replaceChildren(...rows);
    const total = view.querySelector("#campaignCalculationTotal");
    view.querySelector("#campaignCalculationTotalLabel").textContent = result.totalLabel;
    total.closest(".campaign-total").classList.toggle("is-hidden", !result.totalLabel);
    total.textContent = formatMoney(result.total).replace(/^([^▲#]+)円$/, "$1");
    total.classList.toggle("campaign-negative", result.total < 0);
    form.elements.benefit.closest("label").classList.toggle("campaign-no-benefit-label", !data.plan.includes("キャンペーン"));
  }

  const sheet = view.querySelector(".campaign-sheet");
  const printButton = view.querySelector("#campaignCalculationPrint");
  let pdfButton = view.querySelector("#campaignCalculationPdf");
  let pdfStatus = view.querySelector("#campaignCalculationPdfStatus");
  // A standalone iPad window can retain older HTML while its scripts refresh.
  if (!pdfButton) {
    printButton.textContent = "印刷";
    pdfButton = document.createElement("button");
    pdfButton.id = "campaignCalculationPdf";
    pdfButton.type = "button";
    pdfButton.className = "ghost-button";
    pdfButton.textContent = "PDF保存";
    pdfStatus = document.createElement("span");
    pdfStatus.id = "campaignCalculationPdfStatus";
    pdfStatus.setAttribute("role", "status");
    printButton.after(pdfButton, pdfStatus);

    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "./admin-campaign-calculation.css?v=20261129-calculation-row-rules";
    document.head.append(stylesheet);
  }

  function loadPdfLibrary(path, isLoaded) {
    if (isLoaded()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = path;
      script.onload = () => isLoaded() ? resolve() : reject(new Error(path));
      script.onerror = () => {
        script.remove();
        reject(new Error(path));
      };
      document.head.append(script);
    });
  }

  async function createPdf() {
    const stage = document.createElement("div");
    stage.className = "campaign-pdf-stage";
    stage.setAttribute("aria-hidden", "true");
    try {
      render();
      updatePrintFields();
      const copy = sheet.cloneNode(true);
      copy.classList.add("campaign-paper");
      copy.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
      stage.append(copy);
      document.body.append(stage);
      await Promise.all([
        loadPdfLibrary("./vendor/html2canvas.min.js", () => typeof window.html2canvas === "function"),
        loadPdfLibrary("./vendor/jspdf.umd.min.js", () => typeof window.jspdf?.jsPDF === "function"),
        document.fonts.ready,
        ...Array.from(copy.querySelectorAll("img"), image => image.decode())
      ]);
      const canvas = await window.html2canvas(copy, {scale: 2.5, backgroundColor: "#fff", logging: false});
      const pdf = new window.jspdf.jsPDF({unit: "mm", format: "a4", compress: true});
      const scale = Math.min(209 / canvas.width, 295 / canvas.height);
      const width = canvas.width * scale;
      pdf.addImage(canvas, "PNG", (210 - width) / 2, 1, width, canvas.height * scale);
      return pdf;
    } finally {
      stage.remove();
    }
  }

  const pdfType = "application/pdf";
  let printUrl;

  async function outputPdf(forPrint) {
    if (pdfButton.disabled) return;
    const name = memberNameField.value.trim();
    const filename = name ? `計算書／${name}さま.pdf` : "計算書.pdf";
    printButton.disabled = true;
    pdfButton.disabled = true;
    pdfStatus.textContent = forPrint ? "印刷用PDFを作成中…" : "PDFを作成中…";

    let preview;
    try {
      const shareOnTouchDevice = forPrint && navigator.maxTouchPoints > 0 &&
        typeof navigator.share === "function" &&
        navigator.canShare?.({files: [new File([], "計算書.pdf", {type: pdfType})]});
      if (forPrint && !shareOnTouchDevice) {
        // Reserve the window during the click, before loading PDF libraries.
        preview = window.open("", "_blank");
        if (preview) {
          preview.opener = null;
          preview.document.title = "計算書";
          preview.document.body.textContent = pdfStatus.textContent;
        }
      }

      const pdf = await createPdf();
      pdfStatus.textContent = "";
      if (!forPrint) {
        pdf.save(filename);
        return;
      }

      if (shareOnTouchDevice) {
        try {
          await navigator.share({files: [new File([pdf.output("blob")], filename, {type: pdfType})]});
          return;
        } catch (error) {
          if (error.name === "AbortError") return;
          // A slow render can use up the click's time limit for opening the share menu.
        }
      }

      pdf.autoPrint();
      if (printUrl) URL.revokeObjectURL(printUrl);
      printUrl = URL.createObjectURL(pdf.output("blob"));
      if (preview && !preview.closed) {
        try {
          preview.location.replace(printUrl);
          return;
        } catch {
          preview.close();
        }
      }
      const link = document.createElement("a");
      link.href = printUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "印刷用PDFを開く";
      pdfStatus.replaceChildren(link);
    } catch (error) {
      preview?.close();
      console.error("Campaign PDF generation failed", error);
      pdfStatus.textContent = "PDFを作成できませんでした。もう一度お試しください。";
    } finally {
      printButton.disabled = false;
      pdfButton.disabled = false;
    }
  }

  window.addEventListener("beforeprint", () => {
    if (!view.classList.contains("is-active")) return;
    render();
    updatePrintFields();
    sheet.classList.add("campaign-paper");
  });
  window.addEventListener("afterprint", () => sheet.classList.remove("campaign-paper"));
  printButton.addEventListener("click", () => outputPdf(true));
  pdfButton.addEventListener("click", () => outputPdf(false));
  channelField.addEventListener("change", render);
  monthField.addEventListener("change", render);
  function refreshAtTokyoMidnight() {
    const now = new Date();
    const [year, month, day] = tokyoDate.format(now).split("-").map(Number);
    const midnight = Date.UTC(year, month - 1, day + 1) - 9 * 60 * 60 * 1000;
    window.setTimeout(() => {
      render();
      refreshAtTokyoMidnight();
    }, Math.max(1, midnight - now.getTime()));
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
  refreshAtTokyoMidnight();
  memberNameField.addEventListener("input", updateMemberNumberVisibility);
  form.addEventListener("change", render);
  form.addEventListener("submit", event => event.preventDefault());
  form.addEventListener("reset", () => queueMicrotask(render));
  document.querySelector("#logoutButton")?.addEventListener("click", () => {
    if (printUrl) URL.revokeObjectURL(printUrl);
    printUrl = undefined;
    pdfStatus.textContent = "";
    form.reset();
  });
  render();
});
