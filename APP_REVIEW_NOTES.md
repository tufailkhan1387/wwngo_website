# WWNGO – Apple App Store Review Information

Prepared from a code review of the three parts of WWNGO:

- `backend/` (Node.js/Express API, PostgreSQL)
- `frontend/` (website wwngo.com + admin dashboard)
- `wwngo_mobile_app/` (Flutter iOS/Android app)

No secret values are included. Labels used below:

- **CONFIRMED (code)** – seen directly in the code (file references given).
- **VERIFY (owner)** – cannot be decided from code; the project owner or senior developer must confirm.

---

## ⚠️ Fix before submitting (likely rejection reasons)

These were found in the code and will probably cause the review to fail. They should be fixed first.

| # | Problem | Where | Apple guideline |
|---|---------|-------|-----------------|
| 1 | **"Delete account" does not delete anything.** The button only opens the "account permanently suspended for fraud" screen. The backend has no delete endpoint for logged-in users; the website form only records a request. | `wwngo_mobile_app/lib/features/profile/profile_screens.dart:1174-1178`, `backend/src/routes/delete-account.routes.js` | 5.1.1(v) – in-app account deletion is required |
| 2 | **Chat has no Report or Block option.** Users can send text and images to each other, and write reviews. There is no report, block, or content filter. | `backend/src/routes/chat.routes.js`, `wwngo_mobile_app/lib/features/chat/` | 1.2 – user-generated content |
| 3 | **iOS bundle id is still the Flutter placeholder** `com.example.wwngoApp`. Firebase iOS expects `com.wwngo.wwngoApp`. | `ios/Runner.xcodeproj/project.pbxproj` | Cannot upload with placeholder ID |
| 4 | **API address in the app currently points to a local network IP** (uncommitted change). A release build made without `--dart-define=API_BASE_URL=https://wwngo.com/backend` will not work for the reviewer. It will also show a **"Bypass Sumsub verification"** button. That button is not hidden in release builds. | `lib/core/config/api_config.dart:21`, `lib/features/onboarding/kyc_screens.dart:341-353` | 2.1 – app completeness |
| 5 | **Fixed OTP `123456` is accepted in every environment, including production.** It works for login OTP, email verification and phone verification. Anyone can verify any email or phone with it. | `backend/src/utils/otp.js:9`, `backend/src/services/auth.service.js:432, 571, 1057, 1183` | Security; also must not be the reviewer's access method unless deliberate |
| 6 | **No iOS entitlements file.** The app has no Push Notifications (`aps-environment`) and no NFC Tag Reading entitlement. The NFC key was placed in Info.plist instead. iOS Firebase config reuses the Android app ID, and `GoogleService-Info.plist` is missing. | `ios/Runner/Info.plist:94-98`, `lib/firebase_options.dart` | 2.1 / push and NFC will not work |
| 7 | **NFC handover silently falls back to a "simulated tap"** after 1.5 seconds. The screen can show the text "Using simulated tap". | `lib/core/nfc/nfc_handoff_service.dart` | 2.1 / 2.3 – reviewer may see this as unfinished |
| 8 | **Legal pages are incomplete.** No company name, address, or jurisdiction. Privacy and Terms have no "last updated" date. The Cookie Policy and phone number are placeholders. | `frontend/src/site/i18n/en.ts` | 5.1.1 – privacy policy must be complete |
| 9 | Minor issues: | | |
| | • The Settings screen shows "v1.0.0", but pubspec says 1.0.5. | `profile_screens.dart:1181` | |
| | • A Stripe **test** publishable key is used if the server does not return one. | `api_config.dart:39-43` | |
| | • The photo-library permission text mentions only chat. | `Info.plist:82-83` | |

---

## 1. App Purpose

**CONFIRMED (code + website text)**

**What it is.** WWNGO is a peer-to-peer (crowdshipping) parcel delivery marketplace. It connects three types of users:

- **Senders** want to send a parcel (documents or small objects) to another city or country.
- **Travelers** are already making that trip (by plane or road). They carry the parcel for a fee.
- **Receivers** collect the parcel at the destination.

**Problem it solves.** Sending small items across cities or borders is expensive and slow. WWNGO lets people use spare luggage space of verified travelers who are already going there. This makes delivery cheaper and faster.

**How it works:**

1. The sender posts a parcel: route, dates, photos, receiver details, meetup point and budget.
2. A traveler posts a trip. Travelers send offers, and either side can counter-offer.
3. The sender accepts an offer and pays through Stripe. The money is held in escrow, not paid to the traveler yet.
4. Handover from sender to traveler is confirmed in the app (NFC checkpoint 1).
5. Delivery from traveler to receiver is confirmed in the app (NFC checkpoint 2). The escrow is then released to the traveler's wallet.
6. The traveler withdraws money to a bank account through Stripe Connect.

**Safety features:**

- Identity verification (KYC) through Sumsub
- In-app chat
- Status tracking
- Ratings and reviews
- Trust metrics
- Disputes handled by admins
- A prohibited-items policy

**Target audience.** Adults aged 18 and over (stated in the Terms, Privacy Policy and in-app legal text).

**Value.** Lower-cost delivery for senders, extra income for travelers, and payment protection through escrow for both sides.

The website states that WWNGO is a technology platform. It is not a courier, airline, freight forwarder, or customs broker (`en.ts:936`).

---

## 2. App Access Instructions

### How a user gets started (CONFIRMED – code)

1. **Sign up**:
   - Enter name, email, country, phone number and password (minimum 8 characters).
   - Optionally add a profile photo.
   - Accept the Terms and Privacy Policy (required).
2. **Log in** with one of these options:
   - Email and password.
   - A one-time code (OTP) sent by email, SMS or WhatsApp.

   Every 7 days, password login also asks for an OTP sent by email. There is no Sign in with Apple or Google sign-in.
3. **Verify email and phone** with OTP codes. This is required before using the marketplace.
4. **Verify identity (KYC)** through the Sumsub SDK: ID document, selfie and liveness check. This is required before posting a parcel, posting a trip, or sending or accepting offers.
5. **Choose a role** (Sender, Traveler or Receiver). The role can be switched later in the profile.

### Main features to test

| Role | What to test |
|------|--------------|
| **Sender** | Create a parcel (city-to-city or country-to-country). Find travelers. Accept or counter offers. Pay escrow by card. Chat. Track the parcel. Leave a review. |
| **Traveler** | Post a trip. View matching parcels. Place a bid or counter-offer. Confirm pickup and delivery handovers. Wallet and withdrawal. |
| **Receiver** | Accept the incoming parcel request. Pay the receiver fee. Track the parcel. Confirm delivery. |
| **All roles** | Wallet top-up, notifications, language (11) and currency (14) settings, Face ID login, Help and Legal pages. |

### What the reviewer will need — VERIFY (owner)

The app cannot be used without verified email and phone and approved KYC. The owner must prepare the following before submission:

- [ ] **A demo account that is already fully verified**:
  - email and phone verified
  - KYC status `approved`
  - some wallet balance
  
  An admin can set the KYC status on the user detail page of the admin dashboard.
- [ ] Ideally, a **second demo account** (for example, a traveler) with an existing trip or parcel. This lets the reviewer see matching, chat and tracking without waiting for another user.
- [ ] **A plan for the weekly login OTP.** The OTP is sent by email, which the reviewer cannot read. Options:
  - Exempt the demo account from the weekly OTP.
  - Give the reviewer a reviewer-only code.

  Do **not** rely on the global `123456` code (see the fixes table, item 5).
- [ ] Decide whether the reviewer should **complete a real card payment**. If the production Stripe key is live, the reviewer cannot use test cards. The owner should either:
  - give the demo account wallet balance, or
  - state in the notes that payment can be skipped.
- [ ] **NFC handover** needs two devices in person. Tell the reviewer that this step cannot be tested by one person, and how it is confirmed instead.
- [ ] No sample files are needed. Only photos from the camera or gallery are uploaded.

### Draft text for "App Review Information → Notes"

*(Fill in the bracketed parts after the fixes above are done.)*

```
WWNGO is a peer-to-peer parcel delivery marketplace. Senders post parcels,
verified travelers who are already making the trip carry them, and receivers
collect them. Payments are held in escrow (Stripe) and released to the
traveler after delivery is confirmed. All payments are for a real-world,
person-to-person physical delivery service, so In-App Purchase does not apply
(Guideline 3.1.3(e)).

DEMO ACCOUNTS (already email/phone verified and identity-verified):
- Sender:   [email] / [password]
- Traveler: [email] / [password]
If a one-time code is requested, use: [reviewer code].

HOW TO TEST:
1. Log in with the Sender account. Choose "Sender" role.
2. Open "My parcels" to see an existing parcel, or create one
   (Country-to-Country or City-to-City).
3. Open "Find travelers" to see the demo Traveler's trip and send a request.
4. Log in with the Traveler account to see the request, place a bid/counter-offer.
5. Chat, tracking, notifications and reviews are available from each shipment.
6. Wallet: Profile > Wallet. [Explain whether card payment should be completed.]

NOTES:
- Identity verification uses Sumsub (ID + selfie). The demo accounts are
  already approved, so the reviewer does not need to submit documents.
- Parcel handover uses NFC between two phones in person; this step cannot be
  completed by one reviewer. [Explain alternative.]
- Account deletion: Profile > Settings > Delete account.
- Users can report or block other users from the chat screen.
- Support: support@wwngo.com | Privacy: https://wwngo.com/legal/privacy
```

---

## 3. External Services

**CONFIRMED (code)**

| Service | Used for | Where |
|---------|----------|-------|
| **Stripe** (PaymentIntents, PaymentSheet) | Card payments: escrow, platform fees, wallet top-up. Card only; no Apple Pay. | `backend/src/services/stripe.service.js`, `escrow.service.js`; app `flutter_stripe`, `lib/core/payments/` |
| **Stripe Connect (Express)** | Traveler payouts / withdrawals (minimum $10) | `stripe.service.js:87-132`, `wallet.service.js` |
| **Stripe FX Quotes** | Currency conversion for display / top-up | `backend/src/services/fx.service.js` |
| **Sumsub** | Identity verification (KYC): ID document, selfie, liveness. Results come back by webhook. | `backend/src/services/sumsub.client.js`, `kyc.service.js`; app `flutter_idensic_mobile_sdk_plugin` |
| **Firebase Cloud Messaging** (Google) | Push notifications | `backend/src/services/fcm.service.js`; app `firebase_messaging` |
| **Twilio** | OTP codes by SMS and WhatsApp | `backend/src/services/sms.service.js` |
| **SMTP email** (default host Gmail) | OTP codes and notification emails | `backend/src/services/email.service.js`, `config/env.js` |
| **Wati** (WhatsApp API) | Internal admin alerts for website contact and delete-account forms | `backend/src/services/whatsapp.service.js` |
| **Google Places API (New)** | City, airport and place search | `backend/src/services/places.service.js`; app `places_search_service.dart` |
| **Google Static Maps** | Route map image on shipment screen | app `shipment_route_map.dart` |
| **OpenStreetMap / Nominatim** | Fallback map and geocoding | app `shipment_route_map.dart` |
| **AWS S3** (optional) | File storage, if configured; otherwise files are stored on the server disk | `backend/src/services/storage.service.js` |
| **Socket.IO** (self-hosted) | Real-time chat and notifications | `backend/src/services/socket_hub.js` |
| **PostgreSQL** (self-hosted) | Main database | `backend/src/db/` |
| **Hosting** | Webuzo VPS (AlmaLinux, Apache) at `wwngo.com`; backend at `https://wwngo.com/backend` | `.github/workflows/`, `backend/scripts/deploy.sh` |
| **GitHub Actions** | Deploys backend and website | `.github/workflows/` |
| **Google Fonts** | Website fonts only | `frontend/index.html` |

**Not used:**

- Sign in with Apple, Google Sign-In, or other social login
- Apple Pay, In-App Purchase / StoreKit
- Analytics or advertising SDKs
- App Tracking Transparency (ATT) tracking

### VERIFY (owner)

- Whether production uses the **live** or **test** Stripe key.
- Whether Sumsub, Twilio, FCM and AWS keys are actually set on the production server. They are not injected by the deploy workflow; they must be in `~/.config/wwngo-backend.env` on the server.
- The email provider used in production. The code default is Gmail SMTP.

---

## 4. Regional Differences

**CONFIRMED (code) – there are no feature differences by country or region today:**

- **Countries:** any country can register. The backend accepts any 2-letter country code. A country allow-list exists (`ALLOWED_COUNTRY_CODES` in `backend/src/config/env.js:153-173`), but it is **not set** in the repo or the deploy workflow. There is no IP or geo-blocking in the backend or the app. (`backend/src/config/countries.js` exists but is not used anywhere.)
- **KYC:** one Sumsub verification level for all users (`SUMSUB_LEVEL_NAME`, default `basic-kyc-level`). There are no per-country KYC rules.
- **Payments and fees:** all charges, fees and wallet balances are in **USD**:
  - sender $2–3
  - receiver $0–2
  - traveler $3

  The user can pick one of 14 display currencies (USD, EUR, GBP, CAD, AUD, AED, SAR, QAR, KWD, BHD, OMR, INR, CNY, TRY). This choice is manual and not linked to country; amounts are converted with Stripe FX.
- **Payouts:** Stripe Connect Express accounts are created without a country setting. Payout availability therefore depends on the countries Stripe Connect supports, not on WWNGO code.
- **Languages:** the app supports 11 languages, chosen by the user: English, French, Spanish, Italian, Dutch, German, Arabic (RTL), Hindi, Chinese, Turkish, Russian. The website supports English and French only.
- **Content:** the same for all regions.

### VERIFY (owner)

- [ ] **Which countries** the app should be released in on the App Store. Even with no code restrictions, Stripe Connect payouts and Sumsub only work in their supported countries. The website text says "payout options may vary by region".
- [ ] Whether `ALLOWED_COUNTRY_CODES` is set on the production server.
- [ ] Sanctioned countries: no country is blocked in code. Decide whether App Store availability should exclude any regions.

---

## 5. Legal Authorization

**CONFIRMED (code) – regulated or sensitive areas in the app:**

| Area | What the app does | Possible requirement |
|------|-------------------|----------------------|
| **Payments / escrow / wallet** | Holds sender money in escrow, keeps user wallet balances, and pays travelers through Stripe Connect. | Stripe is the licensed payment processor. Confirm with Stripe that the "wallet + escrow" model is allowed under your Stripe agreement (marketplace / Connect terms). Apple may ask who holds the funds. |
| **Identity verification (KYC)** | Collects ID documents, selfie and liveness data (biometric) through Sumsub. The WWNGO server stores only the Sumsub applicant ID and status. | A Sumsub contract or DPA. The privacy policy must clearly describe biometric data and Sumsub as a processor (already partly listed). |
| **Parcel transport across borders** | Users carry other people's parcels across countries. | The prohibited-items policy exists (`/legal/prohibited`). The backend only requires the user to tick an "I acknowledge" checkbox; there is no item check. Customs and airline rules are the user's responsibility according to the Terms. Legal advice is recommended for each launch country. |
| **Personal data** | Collects name, email, phone, receiver contact details entered by the sender, GPS location at the two handover points, photos, chat messages and device info. | GDPR or other privacy law (default country for auto-created accounts is France). Fill in Apple's App Privacy "nutrition label" to match. |
| **User-generated content** | Chat (text and images), reviews, parcel photos. | Apple guideline 1.2 requires report, block and moderation (missing; see the fixes table). |
| **Third-party content** | Google Places and Maps data, OpenStreetMap tiles, Stripe and App Store badges on the website. | Follow Google Maps Platform terms (attribution) and OpenStreetMap attribution. No other licensed content was found in the code. |

### VERIFY (owner) – documents Apple may ask for

- [ ] **Legal entity** name and country that owns WWNGO. It is not found anywhere in the code or legal pages. The App Store seller name must match it.
- [ ] Registered **business address** and phone number. The website still shows placeholders.
- [ ] Whether a **money-transmitter / e-money / payment license** is needed in your country for holding wallet balances. Alternatively, confirm that all funds are held by Stripe and that WWNGO does not hold customer money.
- [ ] **Stripe** account in good standing for Connect / marketplace use.
- [ ] **Sumsub** contract.
- [ ] Any **courier / logistics** registration needed in launch countries. Usually none for a pure marketplace, but this needs legal confirmation.
- [ ] Insurance: none is offered in code. The FAQ still says "terms of service placeholder".
- [ ] Final, dated Privacy Policy and Terms, with the company name and governing law. These must be the same on the website and in the app.

---

## Useful URLs (CONFIRMED – code)

- Website: https://wwngo.com
- Privacy Policy: https://wwngo.com/legal/privacy
- Terms: https://wwngo.com/legal/terms
- Support / contact: https://wwngo.com/contact — support@wwngo.com
- Account deletion (web request form): https://wwngo.com/delete-account
- API used by the app: https://wwngo.com/backend
