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

async function handleCheckoutCompleted(data) {
  showStatus("Setting up your subscription…");
  try {
    const transactionId = data.transaction_id;
    const subscriptionId = await resolveSubscriptionId(transactionId);
    window.location.href = `tracker.html?mode=selfserve&subscriptionId=${encodeURIComponent(subscriptionId)}`;
  } catch (err) {
    console.error(err);
    statusText.textContent = "Something went wrong setting up your subscription. Please refresh and try again.";
  }
}

async function resolveSubscriptionId(transactionId, attempts = 12) {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`/api/transactions/${transactionId}`);
    if (res.ok) {
      const data = await res.json();
      if (data.subscriptionId) return data.subscriptionId;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error("Timed out waiting for the subscription to be created.");
}
