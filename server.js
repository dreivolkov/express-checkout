import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 4173;
const PADDLE_ENV = process.env.PADDLE_ENV === "production" ? "production" : "sandbox";
const PADDLE_API_BASE =
  PADDLE_ENV === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
const PADDLE_API_KEY = process.env.PADDLE_API_KEY || "";

// The only prices this demo is allowed to bill. Keeps the invoicing/charge
// endpoints from being used to bill arbitrary catalog items.
const SUBSCRIPTION_PRICE_ID = "pri_01m9vfhsw57nc0r9bxfhszsarp";
const ALLOWED_USAGE_PRICE_IDS = new Set([
  "pri_01m9vf65dssg27mh9n2k20gxj7", // Server usage
  "pri_01m9vf4xfsxtkwzdwmdxcewgwm", // PC usage
  "pri_01m9vf8fd8tyag65sg6hv5ptme", // Cloud storage usage
]);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function paddleFetch(apiPath, options = {}) {
  if (!PADDLE_API_KEY) {
    throw new ApiError(
      500,
      "PADDLE_API_KEY is not configured on the server. Copy .env.example to .env and add your Paddle sandbox API key, then restart the server."
    );
  }

  const res = await fetch(`${PADDLE_API_BASE}${apiPath}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${PADDLE_API_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    const detail = body?.error?.detail || body?.error?.code || `Paddle API error (${res.status})`;
    throw new ApiError(res.status === 401 || res.status === 403 ? 502 : res.status, detail);
  }

  return body.data;
}

function sanitizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, "At least one usage item with a quantity is required.");
  }
  const items = [];
  for (const raw of rawItems) {
    const priceId = raw?.priceId;
    const quantity = Number(raw?.quantity);
    if (!ALLOWED_USAGE_PRICE_IDS.has(priceId)) {
      throw new ApiError(400, `Unknown or disallowed price id: ${priceId}`);
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      continue; // skip zero/invalid quantities instead of billing them
    }
    items.push({ price_id: priceId, quantity });
  }
  if (items.length === 0) {
    throw new ApiError(400, "At least one usage item with a quantity of 1 or more is required.");
  }
  return items;
}

// ---- Resolve the subscription created by a completed checkout ----
// Paddle.js's checkout.completed event only carries a transaction_id, not the
// subscription_id, so the frontend polls this until the transaction's
// subscription has been linked.
app.get("/api/transactions/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^txn_/.test(id)) throw new ApiError(400, "Invalid transaction id.");
    const data = await paddleFetch(`/transactions/${id}`);
    res.json({
      id: data.id,
      status: data.status,
      subscriptionId: data.subscription_id || null,
      customerId: data.customer_id || null,
    });
  } catch (err) {
    respondError(res, err);
  }
});

// ---- Self-serve path: one-time charge against the subscription ----
app.post("/api/charge", async (req, res) => {
  try {
    const { subscriptionId } = req.body || {};
    if (!/^sub_/.test(subscriptionId || "")) {
      throw new ApiError(400, "A valid subscriptionId is required.");
    }
    const items = sanitizeItems(req.body?.items);

    const subscription = await paddleFetch(`/subscriptions/${subscriptionId}/charge`, {
      method: "POST",
      body: JSON.stringify({
        effective_from: "immediately",
        items,
      }),
    });

    // The charge endpoint doesn't return the resulting transaction, so look
    // up the most recent one for this subscription to show the user what
    // was actually billed.
    let transaction = null;
    try {
      const txns = await paddleFetch(
        `/transactions?subscription_id=${subscriptionId}&order_by=created_at[DESC]&per_page=1`
      );
      transaction = Array.isArray(txns) ? txns[0] || null : null;
    } catch {
      // Non-fatal — the charge itself succeeded.
    }

    res.json({ subscription, transaction });
  } catch (err) {
    respondError(res, err);
  }
});

// ---- B2B path: manual invoice via a billed transaction ----
app.post("/api/invoice", async (req, res) => {
  try {
    const { customer, business, address, purchaseOrderNumber } = req.body || {};
    const items = sanitizeItems(req.body?.items);

    // Email, postal code and country code are the only mandatory fields —
    // everything else (name, business, street/city/region, PO number) is optional.
    if (!customer?.email) throw new ApiError(400, "A billing contact email is required.");
    if (!address?.countryCode) throw new ApiError(400, "A billing address country is required.");
    if (!address?.postalCode) throw new ApiError(400, "A billing address postal code is required.");

    // Find or create the customer by email.
    let customerId;
    const existing = await paddleFetch(`/customers?email=${encodeURIComponent(customer.email)}`);
    if (Array.isArray(existing) && existing.length > 0) {
      customerId = existing[0].id;
    } else {
      // Paddle requires a name on the customer entity for manual-collection
      // (invoice) transactions, so fall back to the email if none was given.
      const created = await paddleFetch(`/customers`, {
        method: "POST",
        body: JSON.stringify({ email: customer.email, name: customer.name || customer.email }),
      });
      customerId = created.id;
    }

    // Paddle requires first_line and region on the address for manual-collection
    // (invoice) transactions, so fall back to a placeholder if either is missing.
    const createdAddress = await paddleFetch(`/customers/${customerId}/addresses`, {
      method: "POST",
      body: JSON.stringify({
        country_code: address.countryCode,
        postal_code: address.postalCode,
        region: address.region || "N/A",
        city: address.city || undefined,
        first_line: address.firstLine || "N/A",
      }),
    });

    let businessId;
    if (business?.name) {
      const createdBusiness = await paddleFetch(`/customers/${customerId}/businesses`, {
        method: "POST",
        body: JSON.stringify({ name: business.name }),
      });
      businessId = createdBusiness.id;
    }

    const transaction = await paddleFetch(`/transactions`, {
      method: "POST",
      body: JSON.stringify({
        collection_mode: "manual",
        status: "billed",
        customer_id: customerId,
        address_id: createdAddress.id,
        business_id: businessId,
        billing_details: {
          payment_terms: { interval: "day", frequency: 14 },
          purchase_order_number: purchaseOrderNumber || undefined,
          enable_checkout: false,
        },
        items,
      }),
    });

    // Invoice PDF generation can lag slightly behind transaction creation, so
    // retry a few times before giving up (non-fatal either way).
    let invoiceUrl = null;
    for (let attempt = 0; attempt < 4 && !invoiceUrl; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1000));
      try {
        const invoice = await paddleFetch(`/transactions/${transaction.id}/invoice?disposition=inline`);
        invoiceUrl = invoice?.url || null;
      } catch {
        // keep retrying
      }
    }

    res.json({ transaction, invoiceUrl });
  } catch (err) {
    respondError(res, err);
  }
});

app.get("/api/config", (_req, res) => {
  res.json({
    subscriptionPriceId: SUBSCRIPTION_PRICE_ID,
    usagePriceIds: [...ALLOWED_USAGE_PRICE_IDS],
    paddleConfigured: Boolean(PADDLE_API_KEY),
  });
});

function respondError(res, err) {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message });
  } else {
    console.error(err);
    res.status(500).json({ error: "Unexpected server error." });
  }
}

// On Vercel the app is invoked per-request as a serverless function instead
// of listening on a port, so only bind a port when actually running locally.
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`NovaBackup end-of-month demo running at http://localhost:${PORT}`);
    if (!PADDLE_API_KEY) {
      console.warn(
        "Warning: PADDLE_API_KEY is not set. Copy .env.example to .env and add a sandbox API key to enable live charges/invoices."
      );
    }
  });
}

export default app;
