import { env } from '../config/env.js';

let stripe = null;

export function isConfigured() {
  return Boolean(env.stripe?.secretKey);
}

export function publishableKey() {
  return env.stripe?.publishableKey || null;
}

export async function getStripe() {
  if (!isConfigured()) return null;
  if (!stripe) {
    const mod = await import('stripe');
    stripe = mod.default(env.stripe.secretKey);
  }
  return stripe;
}

export async function createPaymentIntent({
  amountCents,
  customerId,
  metadata = {},
  currency = 'usd',
  stripeCustomerId = null,
}) {
  const s = await getStripe();
  if (!s) {
    return {
      id: `mock_pi_${Date.now()}`,
      status: 'succeeded',
      client_secret: null,
      mock: true,
    };
  }
  const params = {
    amount: amountCents,
    currency: normalizeCurrency(currency),
    metadata: { ...metadata, userId: customerId },
    automatic_payment_methods: { enabled: true },
  };
  // Attach to Stripe Customer so saved cards are available in Payment Sheet.
  if (stripeCustomerId) {
    params.customer = stripeCustomerId;
  }
  return s.paymentIntents.create(params);
}

/** App-supported ISO codes (lowercase). Used by Stripe charges and FX Quotes. */
export const SUPPORTED_CURRENCIES = new Set([
  'usd',
  'eur',
  'gbp',
  'cad',
  'aud',
  'aed',
  'sar',
  'qar',
  'kwd',
  'bhd',
  'omr',
  'inr',
  'cny',
  'try',
]);

export function isSupportedCurrency(currency) {
  const code = String(currency || '').trim().toLowerCase();
  return SUPPORTED_CURRENCIES.has(code);
}

/** Normalize for PaymentIntents / Transfers; unknown codes fall back to usd. */
export function normalizeCurrency(currency) {
  const code = String(currency || 'usd').trim().toLowerCase();
  return SUPPORTED_CURRENCIES.has(code) ? code : 'usd';
}

export async function retrievePaymentIntent(paymentIntentId) {
  const s = await getStripe();
  if (!s) {
    return {
      id: paymentIntentId,
      status: 'succeeded',
      mock: true,
      metadata: {},
    };
  }
  return s.paymentIntents.retrieve(paymentIntentId);
}

export async function createConnectAccount({ email, userId }) {
  const s = await getStripe();
  if (!s) {
    return { id: `mock_acct_${userId}`, mock: true };
  }
  return s.accounts.create({
    type: 'express',
    email,
    capabilities: {
      transfers: { requested: true },
    },
    metadata: { userId },
  });
}

export async function createConnectAccountLink(accountId, { refreshUrl, returnUrl }) {
  const s = await getStripe();
  if (!s) {
    return { url: `${returnUrl}?mock_connect=1`, mock: true };
  }
  return s.accountLinks.create({
    account: accountId,
    refresh_url: refreshUrl,
    return_url: returnUrl,
    type: 'account_onboarding',
  });
}

export async function getConnectAccount(accountId) {
  const s = await getStripe();
  if (!s) return { id: accountId, charges_enabled: false, payouts_enabled: false, mock: true };
  return s.accounts.retrieve(accountId);
}

// ── Saved Payment Methods (Customer + SetupIntent) ──

/**
 * Get or create a Stripe Customer for a WWNGO user.
 * Lazily creates the customer and stores the id in `users.stripe_customer_id`.
 */
export async function ensureStripeCustomer(userId, { email, name } = {}) {
  const { pool } = await import('../db/pool.js');
  const { rows } = await pool.query(
    `SELECT stripe_customer_id, email, name FROM users WHERE id = $1`,
    [userId]
  );
  const user = rows[0];
  if (!user) return null;

  if (user.stripe_customer_id) return user.stripe_customer_id;

  const s = await getStripe();
  if (!s) return null;

  const customer = await s.customers.create({
    email: email || user.email,
    name: name || user.name || undefined,
    metadata: { wwngo_user_id: userId },
  });

  await pool.query(
    `UPDATE users SET stripe_customer_id = $2, updated_at = NOW() WHERE id = $1`,
    [userId, customer.id]
  );

  return customer.id;
}

/**
 * Create a SetupIntent so the client can save a card via Payment Sheet.
 */
export async function createSetupIntent(customerId) {
  const s = await getStripe();
  if (!s) {
    return { id: `mock_seti_${Date.now()}`, client_secret: null, mock: true };
  }
  return s.setupIntents.create({
    customer: customerId,
    payment_method_types: ['card'],
  });
}

/**
 * List saved payment methods (cards) for a Stripe Customer.
 */
export async function listPaymentMethods(customerId) {
  const s = await getStripe();
  if (!s) return [];
  const result = await s.paymentMethods.list({
    customer: customerId,
    type: 'card',
  });
  return result.data || [];
}

/**
 * Detach (delete) a saved payment method.
 */
export async function detachPaymentMethod(paymentMethodId) {
  const s = await getStripe();
  if (!s) return { id: paymentMethodId, mock: true };
  return s.paymentMethods.detach(paymentMethodId);
}

/**
 * Create a PaymentIntent charged to a specific saved payment method.
 * confirm: true so it charges immediately without further client action.
 */
export async function createPaymentIntentWithSavedCard({
  amountCents,
  customerId,
  paymentMethodId,
  metadata = {},
  currency = 'usd',
}) {
  const s = await getStripe();
  if (!s) {
    return {
      id: `mock_pi_${Date.now()}`,
      status: 'succeeded',
      client_secret: null,
      mock: true,
    };
  }
  // Preserve caller metadata.userId (WWNGO UUID). Overwriting it with the
  // Stripe customer id broke confirmTopUp ownership checks after saved-card pay.
  return s.paymentIntents.create({
    amount: amountCents,
    currency: normalizeCurrency(currency),
    customer: customerId,
    payment_method: paymentMethodId,
    off_session: true,
    confirm: true,
    metadata: {
      ...metadata,
      stripeCustomerId: customerId,
    },
  });
}

/** Retrieve a PaymentMethod (for ownership checks before off-session charge). */
export async function retrievePaymentMethod(paymentMethodId) {
  const s = await getStripe();
  if (!s) return { id: paymentMethodId, customer: null, mock: true };
  return s.paymentMethods.retrieve(paymentMethodId);
}

export async function createConnectTransfer({ amountCents, destinationAccount, metadata = {}, currency = 'usd' }) {
  const s = await getStripe();
  if (!s) {
    return { id: `mock_tr_${Date.now()}`, mock: true };
  }
  return s.transfers.create({
    amount: amountCents,
    currency: normalizeCurrency(currency),
    destination: destinationAccount,
    metadata,
  });
}

export async function handleWebhook(rawBody, signature) {
  const s = await getStripe();
  if (!s || !env.stripe.webhookSecret) {
    return { received: true, mock: true };
  }
  const event = s.webhooks.constructEvent(rawBody, signature, env.stripe.webhookSecret);

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
    const purpose = intent.metadata?.purpose;
    if (purpose === 'wallet_top_up' || purpose === 'escrow_shortfall') {
      const walletService = await import('./wallet.service.js');
      await walletService.completeTopUpFromPaymentIntent(intent.id, {
        userId: intent.metadata?.userId,
        role: intent.metadata?.role,
        amountCents: Number(intent.amount) || Number(intent.metadata?.amountCents),
      });
    }
  }

  return { received: true, type: event.type, data: event.data.object };
}
