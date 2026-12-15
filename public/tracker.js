const PRICES = {
  server: { id: "pri_01m9vf65dssg27mh9n2k20gxj7", unitPrice: 35.0, label: "Server usage" },
  pc: { id: "pri_01m9vf4xfsxtkwzdwmdxcewgwm", unitPrice: 4.0, label: "PC usage" },
  storage: { id: "pri_01m9vf8fd8tyag65sg6hv5ptme", unitPrice: 0.1, label: "Cloud storage" },
};

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "b2b" ? "b2b" : params.get("mode") === "selfserve" ? "selfserve" : null;
const subscriptionId = params.get("subscriptionId");

const modeBadge = document.getElementById("mode-badge");
const b2bForm = document.getElementById("b2b-form");
const submitBtn = document.getElementById("submit-btn");
const submitError = document.getElementById("submit-error");
const resultPanel = document.getElementById("result-panel");
const resultTitle = document.getElementById("result-title");
const resultBody = document.getElementById("result-body");
const resultLink = document.getElementById("result-link");
const usagePanel = document.getElementById("usage-panel");
const summaryRow = document.querySelector(".summary-panel");

if (!mode || (mode === "selfserve" && !subscriptionId)) {
  window.location.href = "index.html";
}

if (mode === "selfserve") {
  modeBadge.hidden = false;
  modeBadge.innerHTML = `Self-Serve · <code>${subscriptionId}</code>`;
  submitBtn.textContent = "Enter usage to continue";
} else {
  modeBadge.hidden = false;
  modeBadge.textContent = "B2B Invoice";
  b2bForm.hidden = false;
  submitBtn.textContent = "Enter usage to continue";
}

const quantities = { server: 0, pc: 0, storage: 0 };

const money = (n) => `$${n.toFixed(2)}`;

function updateCard(key) {
  const card = document.querySelector(`.usage-card[data-key="${key}"]`);
  const input = card.querySelector(".qty-input");
  const lineTotal = card.querySelector(".line-total");
  const qty = Math.max(0, Math.floor(Number(input.value) || 0));
  quantities[key] = qty;
  input.value = qty;
  lineTotal.textContent = money(qty * PRICES[key].unitPrice);
  updateSummary();
}

function updateSummary() {
  let total = 0;
  for (const key of Object.keys(PRICES)) {
    const lineTotal = quantities[key] * PRICES[key].unitPrice;
    total += lineTotal;
    document.getElementById(`sum-${key}`).textContent = money(lineTotal);
  }
  document.getElementById("sum-total").textContent = money(total);

  const hasUsage = total > 0;
  const formOk = mode === "selfserve" || isB2bFormValid();
  submitBtn.disabled = !(hasUsage && formOk);
  submitBtn.textContent = hasUsage
    ? mode === "selfserve"
      ? `Charge Subscription — ${money(total)}`
      : `Send Invoice — ${money(total)}`
    : "Enter usage to continue";

  submitError.hidden = true;
}

// Only email, postal code and country code are mandatory; everything else is optional.
function isB2bFormValid() {
  if (mode !== "b2b") return true;
  return Boolean(
    document.getElementById("biz-email").value.trim() &&
      document.getElementById("addr-postal").value.trim() &&
      document.getElementById("addr-country").value.trim().length === 2
  );
}

document.querySelectorAll(".usage-card").forEach((card) => {
  const key = card.dataset.key;
  const input = card.querySelector(".qty-input");
  card.querySelector('[data-action="inc"]').addEventListener("click", () => {
    input.value = Math.max(0, Math.floor(Number(input.value) || 0)) + 1;
    updateCard(key);
  });
  card.querySelector('[data-action="dec"]').addEventListener("click", () => {
    input.value = Math.max(0, Math.floor(Number(input.value) || 0) - 1);
    updateCard(key);
  });
  input.addEventListener("input", () => updateCard(key));
});

if (mode === "b2b") {
  ["biz-name", "biz-email", "addr-line", "addr-city", "addr-region", "addr-postal", "addr-country"].forEach((id) => {
    document.getElementById(id).addEventListener("input", updateSummary);
  });
}

function buildItems() {
  return Object.entries(quantities)
    .filter(([, qty]) => qty > 0)
    .map(([key, qty]) => ({ priceId: PRICES[key].id, quantity: qty }));
}

submitBtn.addEventListener("click", async () => {
  submitError.hidden = true;
  submitBtn.disabled = true;
  const originalLabel = submitBtn.textContent;
  submitBtn.textContent = mode === "selfserve" ? "Charging…" : "Sending invoice…";

  try {
    const items = buildItems();
    if (mode === "selfserve") {
      const res = await fetch("/api/charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId, items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to charge subscription.");
      showResult({
        title: "Subscription charged",
        body: `Charged ${subscriptionId} for this month's usage.${
          data.transaction ? ` Transaction ${data.transaction.id} — ${data.transaction.status}.` : ""
        }`,
      });
    } else {
      const bizName = document.getElementById("biz-name").value.trim();
      const email = document.getElementById("biz-email").value.trim();
      const firstLine = document.getElementById("addr-line").value.trim();
      const city = document.getElementById("addr-city").value.trim();
      const region = document.getElementById("addr-region").value.trim();

      const payload = {
        items,
        // Paddle requires a name on the customer, and a first line + region on the
        // address, for manual-collection (invoice) transactions — fall back to
        // placeholders for those since this form only requires email/postal/country.
        customer: { email, name: bizName || email },
        business: bizName ? { name: bizName } : undefined,
        address: {
          countryCode: document.getElementById("addr-country").value.trim().toUpperCase(),
          postalCode: document.getElementById("addr-postal").value.trim(),
          firstLine: firstLine || "N/A",
          region: region || "N/A",
          city: city || undefined,
        },
        purchaseOrderNumber: document.getElementById("po-number").value.trim() || undefined,
      };
      const res = await fetch("/api/invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create invoice.");
      showResult({
        title: "Invoice sent",
        body: `Invoice ${data.transaction?.invoice_number || data.transaction?.id || ""} sent to ${payload.customer.email}. Due in 14 days.`,
        invoiceUrl: data.invoiceUrl,
      });
    }
  } catch (err) {
    submitError.textContent = err.message || "Something went wrong.";
    submitError.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = originalLabel;
  }
});

function showResult({ title, body, invoiceUrl }) {
  usagePanel.style.display = "none";
  submitBtn.hidden = true;
  resultTitle.textContent = title;
  resultBody.textContent = body;
  if (invoiceUrl) {
    resultLink.href = invoiceUrl;
    resultLink.hidden = false;
  }
  resultPanel.hidden = false;
}

updateSummary();
