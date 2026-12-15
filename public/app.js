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
const emailInput = document.getElementById("ss-email");
const countryInput = document.getElementById("ss-country");
const postalInput = document.getElementById("ss-postal");

function showStatus(text) {
  statusText.textContent = text;
  statusOverlay.hidden = false;
}

document.getElementById("choice-selfserve").addEventListener("click", () => {
  choiceGrid.hidden = true;
  selfservePanel.hidden = false;
  openSelfServeCheckout();
});

document.getElementById("selfserve-back").addEventListener("click", () => {
  selfservePanel.hidden = true;
  choiceGrid.hidden = false;
});

document.getElementById("choice-b2b").addEventListener("click", () => {
  window.location.href = "tracker.html?mode=b2b";
});

let checkoutOpened = false;

function openSelfServeCheckout() {
  if (checkoutOpened) return;
  Paddle.Checkout.open({
    items: [{ priceId: SUBSCRIPTION_PRICE_ID, quantity: 1 }],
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

// Push the email/country/postal fields into the already-open inline checkout
// as the user fills them in, so tax and payment options reflect them live.
const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
let updateTimer = null;

function scheduleCheckoutUpdate() {
  clearTimeout(updateTimer);
  updateTimer = setTimeout(pushCheckoutDetails, 500);
}

function pushCheckoutDetails() {
  if (!checkoutOpened) return;
  const email = emailInput.value.trim();
  const countryCode = countryInput.value.trim().toUpperCase();
  const postalCode = postalInput.value.trim();

  if (!isValidEmail(email) || countryCode.length !== 2) return;

  Paddle.Checkout.updateCheckout({
    customer: {
      email,
      address: {
        countryCode,
        postalCode: postalCode || undefined,
      },
    },
  });
}

[emailInput, countryInput, postalInput].forEach((el) => el.addEventListener("input", scheduleCheckoutUpdate));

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
