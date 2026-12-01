# WWNGO — Developer Guide (Roman Urdu)

Ye guide naye developer ke liye hai. Is mein project ka poora flow simple alfaaz mein samjhaya gaya hai: kya cheez kahan hai, local par kaise chalani hai, aur app ka flow kya hai.

---

## 1. WWNGO kya hai?

WWNGO ek **peer-to-peer parcel delivery** app hai. Is mein 3 tarah ke users hain:

| Role | Kaam |
|------|------|
| **Sender** | Parcel bhejna chahta hai. Delivery request post karta hai. |
| **Traveler** | Safar kar raha hai (By Air ya By Land). Apni trip post karta hai aur parcel saath le jata hai. |
| **Receiver** | Parcel wusool karta hai. Kuch cases mein payment bhi approve karta hai. |

Paisa **escrow** mein rehta hai (Stripe / wallet). Parcel deliver hone par traveler ko milta hai.

---

## 2. Project ke hisse (3 parts, 2 git repos)

```
wwngo_website/                 ← Repo 1: github.com/tufailkhan1387/wwngo_website
├── backend/                   ← Node.js + Express API + PostgreSQL (app aur admin dono ke liye)
├── frontend/                  ← React (Vite): marketing website + Admin portal
└── wwngo_mobile_app/          ← Repo 2 (alag repo): github.com/QuratulainBabar/WWNDO_APP
                                 Flutter mobile app. Parent repo ke .gitignore mein hai.
```

**Zaroori baat:** `wwngo_mobile_app` ek **alag git repo** hai. Iski commits aur push alag se hoti hain.

```bash
git clone https://github.com/tufailkhan1387/wwngo_website.git
cd wwngo_website
git clone https://github.com/QuratulainBabar/WWNDO_APP.git wwngo_mobile_app
```

---

## 3. Zaroori software

- **Node.js** 18 ya us se naya (hum 24 use kar rahe hain)
- **PostgreSQL** 14 ya us se naya
- **Flutter** (stable channel; hum 3.50 use kar rahe hain)
- Android phone ya emulator. Sumsub aur NFC asli phone par hi theek chalte hain.

---

## 4. Backend chalana (`backend/`)

### 4.1 Database banayen
PostgreSQL mein ek khali database banayen, maslan `wango`.

### 4.2 `.env` file banayen
`backend/.env` file git mein **nahi** hoti. Isay khud banayen. Asal keys project owner se lein. **Kabhi bhi `.env` commit na karein.**

Kam se kam ye cheezen chahiyein:

```env
PORT=3000
HOST=0.0.0.0
NODE_ENV=development

# Ye 4 lazmi hain, inke baghair server start nahi hoga
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/wango
JWT_ACCESS_SECRET=koi-lambi-random-string
JWT_REFRESH_SECRET=koi-aur-random-string
JWT_RESET_SECRET=teesri-random-string

CORS_ORIGINS=*
APP_PUBLIC_URL=http://localhost:3000

# Email OTP (Gmail App Password)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM="WWNGO <email@example.com>"

# KYC — Sumsub (sandbox token "sbx:" se shuru hota hai)
SUMSUB_APP_TOKEN=
SUMSUB_SECRET_KEY=
SUMSUB_LEVEL_NAME=id-and-liveness

# Sirf local testing: app mein "Bypass Sumsub verification" button ko kaam karne deta hai
KYC_DEV_BYPASS=true

# Stripe (test keys)
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PUBLISHABLE_KEY=

# Push notifications (Firebase service account file)
FCM_SERVICE_ACCOUNT_PATH=./serviceAccount.json

# Google Places (backend proxy)
GOOGLE_MAPS_API_KEY=
```

Baaqi optional variables (Twilio SMS/WhatsApp, AWS S3, Wati, OTP/lockout settings, DB pool) [backend/src/config/env.js](backend/src/config/env.js) mein dekhein.

- `serviceAccount.json` (Firebase) bhi git mein nahi hai. Owner se lein aur `backend/` mein rakhein.
- `STRIPE_SECRET_KEY` na ho to wallet top-up "mock" mode mein chalta hai.

### 4.3 Install, migrate, start

```bash
cd backend
npm install
npm run db:migrate     # saari tables banata hai
npm run db:seed        # admin user banata hai
npm run dev            # server start (file change par khud restart)
```

- `db:seed` admin ka email/password `.env` ke `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` se leta hai. Na diye hon to [seed.js](backend/src/db/seed.js) wale default use hote hain.
- Server chal raha hai ya nahi, check karein: `http://localhost:3000/health`
- Terminal mein `Network: http://192.168.x.x:3000` likha aata hai. Phone isi IP se connect karega.

**Note:** `npm run dev` sirf code files dekhta hai. `.env` badalne ke baad server khud restart karein.

---

## 5. Frontend chalana (`frontend/`): Website + Admin

```bash
cd frontend
npm install
npm run dev
```

- Website: `http://localhost:5173/`
- Admin login: `http://localhost:5173/admin/login` (seed wala admin)
- `frontend/.env.local` mein `VITE_API_URL=http://<aap-ka-IP>:3000/api/v1` rakhein.
- Vite `/api` ko khud `localhost:3000` par bhej deta hai.

Admin portal mein: Dashboard, Users, Trips, Deliveries, Escrows, NFC audit.

---

## 6. Mobile app chalana (`wwngo_mobile_app/`)

### 6.1 Base URL (app kis backend se baat kare)
File: [lib/core/config/api_config.dart](wwngo_mobile_app/lib/core/config/api_config.dart)

- `liveBaseUrl` = `https://wwngo.com/backend` (live server)
- `localBaseUrl` = `http://192.168.1.4:3000` (local computer)
- Git mein **default live** hai.

Local backend ke liye do raste hain:
1. Run karte waqt flag dein: `--dart-define=API_BASE_URL=http://<aap-ka-IP>:3000`
2. Ya VS Code mein **"wwngo_app (local API)"** launch config chalayen ([.vscode/launch.json](wwngo_mobile_app/.vscode/launch.json)). Is mein apna IP likhein.

Apna IP pata karne ke liye Windows par `ipconfig` chalayen aur "IPv4 Address" dekhein. **Phone aur computer ek hi Wi-Fi par hone chahiyein.**

### 6.2 Google Maps key
`dart_defines.example.json` ko copy karke `dart_defines.json` banayen aur key daalein. Ye file git mein nahi jaati.

```json
{ "GOOGLE_MAPS_API_KEY": "yahan-key" }
```

### 6.3 Run

```bash
cd wwngo_mobile_app
flutter pub get
flutter run --dart-define=API_BASE_URL=http://192.168.1.4:3000 --dart-define-from-file=dart_defines.json
```

Code badalne ke baad terminal mein `r` (hot reload) ya `R` (hot restart) dabayen.

### 6.4 Live APK banana

```bash
flutter build apk --dart-define=API_BASE_URL=https://wwngo.com/backend --dart-define=WEBSITE_URL=https://wwngo.com --dart-define-from-file=dart_defines.json
```

**Dhyan dein:** Release abhi **debug signing** se sign hoti hai. Play Store ke liye alag keystore chahiye hoga.

---

## 7. App ka poora user flow (step by step)

1. **Splash → Welcome:** login ho to seedha aage, warna Register/Login.
2. **Register / Login**
   - Register: `/auth/register`
   - Login: password ke baad OTP (`/auth/login/password-otp/...`), ya sirf OTP se login.
   - Email/phone verification: `/auth/verify-email/*`, `/auth/verify-contact/*`
3. **Login ke baad order** ([post_auth_navigation.dart](wwngo_mobile_app/lib/core/auth/post_auth_navigation.dart)):
   1. Account suspended ho to `/account-suspended`
   2. Email/phone verify nahi to Role selection, phir verify account
   3. KYC approved nahi to KYC screen
   4. (Optional) Fingerprint/biometric setup
   5. Role ki home screen
4. **KYC (Sumsub):** "Verify your identity" screen par Sumsub SDK khulta hai, jo ID card + selfie leta hai.
   - Backend `/kyc/access-token` deta hai. Result Sumsub webhook (`/webhooks/sumsub`) se aata hai.
   - **Local testing:** agar Sumsub token kaam na kare to **"Bypass Sumsub verification"** button dabayen. Ye sirf local backend par dikhta hai, aur backend par `KYC_DEV_BYPASS=true` hona chahiye.
5. **Traveler trip post karta hai:** By Air ya By Land, kahan se kahan, tareekh, kitna wazan (`/trips`).
6. **Sender delivery post karta hai:** parcel ki details, photos, meetup locations (`POST /deliveries`). Phir matching travelers dekhta hai (`/deliveries/:id/matching-travelers`, `/trips/discover`) aur request bhejta hai.
7. **Counter offer / bid:** traveler aur sender qeemat par baat karte hain (`/trips/...counter-offers`).
8. **Payment / escrow:** offer accept hone par paisa wallet ya card (Stripe) se **escrow** mein chala jata hai. Kuch cases mein receiver payment approve karta hai (`/deliveries/:id/receiver-payment`).
9. **Meetup:** dono milne ki jagah tay karte hain (`/meetup/...`).
10. **Handover (NFC):** parcel dete aur lete waqt NFC scan hota hai (`/nfc/deliveries/:id/checkpoints`).
11. **Tracking:** collected → in transit → delivered (`/tracking/...`).
12. **Delivery complete:** escrow ka paisa traveler ke wallet mein. Traveler Stripe Connect se withdraw karta hai.
13. **Review:** dono ek doosre ko rating dete hain (`/reviews`).
14. Masla ho to **dispute** (`/deliveries/:id/dispute`), jo admin resolve karta hai.

Saath saath chalne wali cheezen:
- **Chat:** Socket.io par real-time (`/chats`)
- **Notifications:** Firebase push (FCM) + app ke andar list (`/notifications`)

### Delivery ke status (order mein)
`posted` → `waiting_receiver` → `bid_accepted` → `matched` → `ready_for_handoff` → `collected` → `in_transit` → `delivered`

Side status: `cancelled` (khatam) aur `disputed`.
Ye sab [delivery_state.service.js](backend/src/services/delivery_state.service.js) mein hain.

Background timer har 60 second chalta hai. Receiver ki payment waqt par na aaye to delivery khud cancel ho jati hai aur paisa refund ho jata hai ([timer.service.js](backend/src/services/timer.service.js)).

---

## 8. Code kahan hai

### Backend (`backend/src/`)
| Folder | Kaam |
|--------|------|
| `index.js` | Server start, saare routes yahan lagte hain |
| `routes/` | URL → kaunsa function chalega |
| `controllers/` | Request le kar service ko deta hai |
| `services/` | **Asal business logic** (sab se zaroori folder) |
| `repositories/` | Database queries |
| `middleware/` | Login check (`auth.js`), KYC/admin check (`requirements.js`), file upload |
| `db/migrations/` | Database tables ki SQL files |
| `config/env.js` | Saare `.env` variables |
| `scripts/` | Madadgaar scripts (admin banana, wallet credit, test push, deploy) |

Flow: **route → controller → service → repository → database**

Errors ke liye `AppError` aur `asyncHandler` use karein ([utils/errors.js](backend/src/utils/errors.js)). Response ka format:
- Success: `{ success: true, data }`
- Error: `{ success: false, error: { code, message } }`

### Mobile app (`wwngo_mobile_app/lib/`)
| Folder | Kaam |
|--------|------|
| `main.dart`, `app.dart` | App start, providers |
| `router/app_router.dart` | Saari screens ke routes |
| `features/` | Screens: `onboarding`, `sender`, `traveler`, `receiver`, `tracking`, `chat`, `notifications`, `profile` |
| `providers/` | State (Provider/ChangeNotifier): Auth, Kyc, Wallet, Chat, etc. |
| `data/services/` | Har backend hisse ki repository (API calls) |
| `data/models/` | Data models |
| `core/api/` | `ApiClient`: token lagata hai, 401 par token refresh karke dobara try karta hai |
| `core/config/` | Base URL, demo mode |
| `l10n/` | Translations |

**Demo mode:** app ke andar ek setting hai jis se backend ke baghair fake data chalta hai. Asal testing ke liye isay band rakhein.

### Frontend (`frontend/src/`)
- `site/`: marketing website
- `pages/`, `components/`: admin portal
- `lib/api.js`: API calls

---

## 9. Database migration kaise add karein

1. `backend/src/db/migrations/` mein agla number wali file banayen, maslan `030_kuch_naya.sql`.
2. Us mein SQL likhein.
3. `npm run db:migrate` chalayen. Pehle se chali hui files dobara nahi chalti.

Purani migration file **kabhi edit na karein**. Hamesha nayi file banayen.

---

## 10. Deployment (live server)

- `main` branch par push karte hi **GitHub Actions khud deploy** kar deta hai:
  - `backend/**` badla to `deploy-backend.yml` chalta hai. Ye server par upload karta hai, migrate karta hai aur pm2 restart karta hai. Live API: `https://wwngo.com/backend`
  - `frontend/**` badla to `deploy-frontend.yml` chalta hai. Ye build karke FTP se upload karta hai.
- Live server ka `.env` GitHub Secrets se banta hai. Wahan `NODE_ENV=production` hota hai, is liye KYC bypass wahan **kaam nahi karta**.
- Mobile app repo ka koi auto deploy nahi. APK haath se banti hai.

**Is liye:** `main` par sirf tested code push karein, kyunke wo seedha live jata hai.

---

## 11. Aam masle aur hal

| Masla | Hal |
|-------|-----|
| App backend se connect nahi ho rahi | Phone aur PC ek Wi-Fi par hon. IP sahi ho (`ipconfig`). Backend `HOST=0.0.0.0` par chal raha ho. Windows Firewall port 3000 allow kare. |
| Port 3000 / 5173 busy hai | Koi aur project chal raha hai. Usay band karein. |
| `App token is disabled` (Sumsub) | Sumsub dashboard → Developers → API tokens mein token enable karein ya naya banayen. `.env` update karke backend restart karein. Tab tak "Bypass Sumsub verification" button use karein. |
| `KYC_REQUIRED` error | User ka KYC approved nahi. KYC karein ya bypass button use karein. |
| Places/location search kaam nahi kar rahi | `dart_defines.json` mein `GOOGLE_MAPS_API_KEY` daalein aur app ko `--dart-define-from-file=dart_defines.json` ke saath chalayen. |
| Naya code app mein nazar nahi aa raha | `flutter run` wale terminal mein `R` dabayen. |
| `.env` change ka asar nahi hua | Backend band karke dobara `npm run dev` chalayen. |

---

## 12. Kuch zaroori usool

- **Secrets (keys, passwords, `.env`, `serviceAccount.json`, `dart_defines.json`) kabhi git mein na daalein.**
- Live APK ya release se pehle check karein ke `API_BASE_URL` live server par ho.
- Production server ke `.env` mein `KYC_DEV_BYPASS` **kabhi na** daalein.
- Push se pehle `git pull` karein. Doosre log bhi isi repo par kaam kar rahe hain.
