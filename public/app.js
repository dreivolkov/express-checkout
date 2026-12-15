const PADDLE_TOKEN = "test_2f6b795252cc4d8c11f14e8b26f";
const SUBSCRIPTION_PRICE_ID = "pri_01m9vfhsw57nc0r9bxfhszsarp";

Paddle.Environment.set("sandbox");
Paddle.Initialize({
  token: PADDLE_TOKEN,
  eventCallback: (event) => {
    if (event.name === "checkout.completed") {
      handleCheckoutCompleted(event.data);
    }
  },
});

const statusOverlay = document.getElementById("status-overlay");
const statusText = document.getElementById("status-text");
const choiceGrid = document.getElementById("choice-grid");
const selfservePanel = document.getElementById("selfserve-panel");
const selfserveFormStep = document.getElementById("selfserve-form-step");
const selfserveCheckoutStep = document.getElementById("selfserve-checkout-step");
const emailInput = document.getElementById("ss-email");
const countryInput = document.getElementById("ss-country");
const postalInput = document.getElementById("ss-postal");
const companyInput = document.getElementById("ss-company");
const streetInput = document.getElementById("ss-street");
const cityInput = document.getElementById("ss-city");
const stateInput = document.getElementById("ss-state");

function showStatus(text) {
  statusText.textContent = text;
  statusOverlay.hidden = false;
}

document.getElementById("choice-selfserve").addEventListener("click", () => {
  choiceGrid.hidden = true;
  selfservePanel.hidden = false;
});

document.getElementById("selfserve-back").addEventListener("click", () => {
  selfservePanel.hidden = true;
  choiceGrid.hidden = false;
});

document.getElementById("choice-b2b").addEventListener("click", () => {
  window.location.href = "tracker.html?mode=b2b";
});

document.getElementById("selfserve-continue").addEventListener("click", () => {
  const customer = buildCustomerPayload();
  if (!customer) return;
  selfserveFormStep.hidden = true;
  selfserveCheckoutStep.hidden = false;
  openSelfServeCheckout(customer);
});

// Email, country code and postal code are mandatory; everything else is optional.
function buildCustomerPayload() {
  for (const el of [emailInput, countryInput, postalInput]) {
    if (!el.checkValidity()) {
      el.reportValidity();
      return null;
    }
  }

  const email = emailInput.value.trim();
  const countryCode = countryInput.value.trim().toUpperCase();
  const postalCode = postalInput.value.trim();
  const address = { countryCode, postalCode };

  const city = cityInput.value.trim();
  const region = stateInput.value.trim();
  const firstLine = streetInput.value.trim();
  if (city) address.city = city;
  if (region) address.region = region;
  if (firstLine) address.firstLine = firstLine;

  const customer = { email, address };
  const companyName = companyInput.value.trim();
  if (companyName && city && region && firstLine) {
    customer.business = { name: companyName };
  }

  return customer;
}

let checkoutOpened = false;

function openSelfServeCheckout(customer) {
  if (checkoutOpened) return;
  Paddle.Checkout.open({
    items: [{ priceId: SUBSCRIPTION_PRICE_ID, quantity: 1 }],
    customer,
    settings: {
      displayMode: "inline",
      theme: "light",
      frameTarget: "selfserve-checkout-container",
      frameInitialHeight: "450",
      frameStyle: "width: 100%; min-width: 300px; background-color: transparent; border: none;",
    },
  });
  checkoutOpened = true;
}

const statusSpinner = document.getElementById("status-spinner");
const statusRetry = document.getElementById("status-retry");
let pendingTransactionId = null;

async function handleCheckoutCompleted(data) {
  pendingTransactionId = data.transaction_id;
  await trySetupSubscription();
}

statusRetry.addEventListener("click", trySetupSubscription);

async function trySetupSubscription() {
  statusRetry.hidden = true;
  statusSpinner.hidden = false;
  showStatus("Setting up your subscription…");
  try {
    const subscriptionId = await resolveSubscriptionId(pendingTransactionId);
    window.location.href = `tracker.html?mode=selfserve&subscriptionId=${encodeURIComponent(subscriptionId)}`;
  } catch (err) {
    console.error(err);
    statusSpinner.hidden = true;
    statusText.textContent =
      "This is taking longer than expected to set up. Paddle sandbox transactions can occasionally take a bit to link a subscription — try again in a moment.";
    statusRetry.hidden = false;
  }
}

// The transaction's subscription_id isn't always linked immediately after
// checkout.completed fires — Paddle sandbox can lag a few seconds — so a
// 404/missing subscriptionId just means "not ready yet," not a failure.
async function resolveSubscriptionId(transactionId, attempts = 25, intervalMs = 2000) {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`/api/transactions/${transactionId}`);
    if (res.ok) {
      const data = await res.json();
      if (data.subscriptionId) return data.subscriptionId;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("Timed out waiting for the subscription to be created.");
}
