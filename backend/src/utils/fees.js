/** Platform fee rules aligned with product spec (USD cents unless noted). */

export const MIN_WALLET_SENDER_CENTS = 200; // $2
export const MIN_WALLET_RECEIVER_CENTS = 200; // $2

/** Legacy traveler min — superseded by country-based traveler fee helpers below. */
export const MIN_WALLET_TRAVELER_CENTS = 500;

/**
 * Traveler platform / trip fee presentment amount (minor units).
 * Europe → EUR 5.00 · Non-Europe → USD 5.00
 */
export const TRAVELER_FEE_AMOUNT_CENTS = 500;

/** ISO-3166 alpha-2 countries treated as Europe for traveler pricing. */
export const EUROPE_TRAVELER_COUNTRY_CODES = new Set([
  'AL', // Albania
  'AD', // Andorra
  'AT', // Austria
  'BY', // Belarus
  'BE', // Belgium
  'BA', // Bosnia and Herzegovina
  'BG', // Bulgaria
  'HR', // Croatia
  'CZ', // Czechia
  'DK', // Denmark
  'EE', // Estonia
  'FI', // Finland
  'FR', // France
  'DE', // Germany
  'GR', // Greece
  'HU', // Hungary
  'IS', // Iceland
  'IE', // Ireland
  'IT', // Italy
  'LV', // Latvia
  'LI', // Liechtenstein
  'LT', // Lithuania
  'LU', // Luxembourg
  'MT', // Malta
  'MD', // Moldova
  'MC', // Monaco
  'ME', // Montenegro
  'NL', // Netherlands
  'MK', // North Macedonia
  'NO', // Norway
  'PL', // Poland
  'PT', // Portugal
  'RO', // Romania
  'RU', // Russia
  'SM', // San Marino
  'RS', // Serbia
  'SK', // Slovakia
  'SI', // Slovenia
  'ES', // Spain
  'SE', // Sweden
  'CH', // Switzerland
  'UA', // Ukraine
  'VA', // Vatican City (Holy See)
]);

/** @deprecated Use TRAVELER_FEE_AMOUNT_CENTS + resolveTravelerFeePresentment. */
export const TRAVELER_PLATFORM_FEE_CENTS = TRAVELER_FEE_AMOUNT_CENTS;

export const MAX_TRAVELER_REQUESTS_PER_DELIVERY = 2;
export const MAX_MEETUP_LOCATIONS = 3;

export function isDocumentCategory(category) {
  return String(category || '').toLowerCase() === 'documents';
}

export function normalizeCountryCode(countryCode) {
  const code = String(countryCode || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

export function isEuropeTravelerCountry(countryCode) {
  const code = normalizeCountryCode(countryCode);
  return code !== '' && EUROPE_TRAVELER_COUNTRY_CODES.has(code);
}

/**
 * Traveler fee presentment by profile country.
 * Backend always resolves this from the user's stored country_code — never trust client amounts.
 */
export function resolveTravelerFeePresentment(countryCode) {
  const europe = isEuropeTravelerCountry(countryCode);
  return {
    amountCents: TRAVELER_FEE_AMOUNT_CENTS,
    currency: europe ? 'EUR' : 'USD',
    isEurope: europe,
  };
}

/**
 * Convert traveler presentment fee into USD cents for the wallet ledger.
 */
export async function travelerFeeUsdCents(countryCode) {
  const presentment = resolveTravelerFeePresentment(countryCode);
  if (presentment.currency === 'USD') {
    return presentment.amountCents;
  }

  const fxService = await import('../services/fx.service.js');
  try {
    const fx = await fxService.convertAmount({
      fromCurrency: presentment.currency,
      toCurrency: 'USD',
      amountCents: presentment.amountCents,
    });
    const converted = Number(fx.convertedAmountCents);
    if (Number.isInteger(converted) && converted > 0) return converted;
  } catch (_) {
    // Local/dev fallback when Stripe FX Quotes are unavailable.
  }
  // Approx EUR→USD fallback so gates still work offline.
  return Math.round(presentment.amountCents * 1.08);
}

/** Sender covers receiver platform fee when share is 0 (receiver owes nothing). */
export function senderPaysReceiverFee(delivery) {
  if (delivery?.paysReceiverFee === true) return true;
  if (delivery?.paysReceiverFee === false) return false;
  const share = Number(delivery?.platform_fee_share ?? delivery?.platformFeeShare ?? 0);
  return share <= 0;
}

export function parsePaysReceiverFee(body = {}) {
  const raw = body.paysReceiverFee;
  if (raw === true || raw === 'true' || raw === 1 || raw === '1') return true;
  if (raw === false || raw === 'false' || raw === 0 || raw === '0') return false;
  if (body.platformFeeShare != null && body.platformFeeShare !== '') {
    return Number(body.platformFeeShare) <= 0;
  }
  return false;
}

/** Derive stored platform fee fields from parcel category + sender fee choice. */
export function resolvePlatformFees(parcelCategory, paysReceiverFee = false) {
  const pays = Boolean(paysReceiverFee);
  return {
    paysReceiverFee: pays,
    platformFee: senderPlatformFeeCents(parcelCategory, pays) / 100,
    platformFeeShare: pays ? 0 : receiverPlatformFeeCents(parcelCategory, false) / 100,
  };
}

export function senderPlatformFeeCents(category, paysReceiverFee = false) {
  // Same for Document and Object: $2, or $3 when sender covers receiver fee.
  if (paysReceiverFee) return 300;
  return 200;
}

/**
 * Sender platform fee for a delivery row — uses stored platform_fee when valid,
 * otherwise recomputes from category + receiver-fee choice.
 *
 * Sender pays receiver fee: $3 (Document and Object).
 * Sender does not pay receiver fee: $2 (Document and Object).
 */
export function resolveSenderPlatformFeeCents(delivery) {
  const paysReceiver = senderPaysReceiverFee(delivery);
  const category = delivery?.parcel_category ?? delivery?.parcelCategory ?? 'documents';
  const expected = senderPlatformFeeCents(category, paysReceiver);
  const stored = Math.round(Number(delivery?.platform_fee ?? delivery?.platformFee ?? 0) * 100);
  if (stored > 0 && stored === expected) return stored;
  return expected;
}

export function receiverPlatformFeeCents(category, paysReceiverFee = false) {
  if (paysReceiverFee) return 0;
  // Same for Document and Object ($2).
  return 200;
}

/**
 * @deprecated Prefer travelerFeeUsdCents(countryCode). Kept for call sites that
 * still pass only category; returns non-Europe USD amount.
 */
export function travelerPlatformFeeCents(_category) {
  return TRAVELER_FEE_AMOUNT_CENTS;
}

export function travelerHandoffFeeCents(category) {
  return travelerPlatformFeeCents(category);
}

export function minWalletCentsForRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'traveler') return MIN_WALLET_TRAVELER_CENTS;
  if (r === 'receiver') return MIN_WALLET_RECEIVER_CENTS;
  return MIN_WALLET_SENDER_CENTS;
}

/**
 * Minimum sender balance to post a delivery.
 * Must not use senderPlatformFeeCents — posting does not debit $2/$3.
 */
export function minWalletCentsForSenderCreate(
  _parcelCategory = 'documents',
  _paysReceiverFee = false
) {
  return MIN_WALLET_SENDER_CENTS;
}

/**
 * Minimum receiver balance historically used at accept.
 * Receiver platform fee is now charged at sender Pay Now — accept is consent only.
 */
export function minWalletCentsForReceiverAccept(parcelCategory, paysReceiverFee = false) {
  return receiverPlatformFeeCents(parcelCategory, paysReceiverFee);
}

export function platformFeeDescription(shipmentId) {
  return `Platform fee for ${shipmentId}`;
}
