import crypto from 'crypto';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { resolveDeliveryId } from '../utils/delivery_resolve.js';
import {
  generateOtp,
  assertOtpFormat,
  createOtpRecord,
} from '../utils/otp.js';
import { verifyTokenHash } from '../utils/password.js';

const HANDOVER_OTP_EXPIRES_MINUTES =
  Number(process.env.HANDOVER_OTP_EXPIRES_MINUTES) || 2;
const HANDOVER_OTP_MAX_ATTEMPTS =
  Number(process.env.HANDOVER_OTP_MAX_ATTEMPTS) || 5;

function sameUserId(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

function cipherKey() {
  return crypto
    .createHash('sha256')
    .update(`${env.jwt.accessSecret}:handover-otp-v1`)
    .digest();
}

function encryptOtp(code) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv);
  const enc = Buffer.concat([cipher.update(String(code), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function decryptOtp(blob) {
  const raw = String(blob || '');
  let buf;
  try {
    buf = Buffer.from(raw, 'base64url');
  } catch {
    buf = Buffer.from(raw, 'base64');
  }
  if (buf.length < 29) throw new Error('Invalid OTP cipher');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function handoverAlreadyComplete(delivery, handoverType) {
  if (handoverType === 'collection') {
    return ['collected', 'in_transit', 'delivered'].includes(delivery.status);
  }
  return delivery.status === 'delivered';
}

export function handoverTypeForCheckpoint(checkpoint) {
  if (checkpoint === 'handoff_sender_traveler' || checkpoint === 1 || checkpoint === '1') {
    return 'collection';
  }
  if (
    checkpoint === 'delivery_traveler_receiver' ||
    checkpoint === 2 ||
    checkpoint === '2'
  ) {
    return 'delivery';
  }
  throw new AppError('Invalid handover type', 400, 'VALIDATION_ERROR');
}

function checkpointForHandoverType(handoverType) {
  return handoverType === 'collection'
    ? 'handoff_sender_traveler'
    : 'delivery_traveler_receiver';
}

function partiesForDelivery(delivery, handoverType) {
  if (handoverType === 'collection') {
    if (!delivery.sender_id || !delivery.traveler_id) {
      throw new AppError('Sender and traveler required', 400, 'NFC_NOT_READY');
    }
    return {
      party1UserId: delivery.sender_id,
      party2UserId: delivery.traveler_id,
    };
  }
  if (!delivery.traveler_id || !delivery.receiver_id) {
    throw new AppError('Traveler and receiver required', 400, 'NFC_NOT_READY');
  }
  return {
    party1UserId: delivery.traveler_id,
    party2UserId: delivery.receiver_id,
  };
}

function assertParticipant(delivery, handoverType, userId) {
  const { party1UserId, party2UserId } = partiesForDelivery(delivery, handoverType);
  if (!sameUserId(userId, party1UserId) && !sameUserId(userId, party2UserId)) {
    throw new AppError('Not authorized for this handover OTP', 403, 'FORBIDDEN');
  }
  return { party1UserId, party2UserId };
}

function mapSession(row, { includeCode = false } = {}) {
  let otpCode = null;
  if (includeCode && row.status === 'pending' && row.otp_cipher) {
    try {
      otpCode = decryptOtp(row.otp_cipher);
    } catch {
      otpCode = null;
    }
  }

  const expired =
    row.status === 'pending' &&
    row.expires_at &&
    new Date(row.expires_at).getTime() <= Date.now();

  return {
    id: row.id,
    deliveryId: row.delivery_id,
    handoverType: row.handover_type,
    status: expired ? 'expired' : row.status,
    otpCode,
    expiresAt: row.expires_at,
    nfcVerifiedAt: row.nfc_verified_at,
    party1UserId: row.party1_user_id,
    party2UserId: row.party2_user_id,
    party1ConfirmedAt: row.party1_confirmed_at,
    party2ConfirmedAt: row.party2_confirmed_at,
    bothConfirmed: Boolean(row.party1_confirmed_at && row.party2_confirmed_at),
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

async function loadDelivery(deliveryId) {
  const { rows } = await pool.query(`SELECT * FROM deliveries WHERE id = $1`, [
    deliveryId,
  ]);
  const delivery = rows[0];
  if (!delivery) throw new AppError('Delivery not found', 404, 'NOT_FOUND');
  return delivery;
}

async function markExpiredIfNeeded(row) {
  if (
    row &&
    row.status === 'pending' &&
    row.expires_at &&
    new Date(row.expires_at).getTime() <= Date.now()
  ) {
    const { rows } = await pool.query(
      `UPDATE handover_otp_verifications
       SET status = 'expired', updated_at = NOW()
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [row.id]
    );
    return rows[0] || row;
  }
  return row;
}

async function findActiveSession(deliveryId, handoverType) {
  const { rows } = await pool.query(
    `SELECT * FROM handover_otp_verifications
     WHERE delivery_id = $1 AND handover_type = $2 AND status = 'pending'
     ORDER BY created_at DESC
     LIMIT 1`,
    [deliveryId, handoverType]
  );
  return markExpiredIfNeeded(rows[0] || null);
}

async function findLatestSession(deliveryId, handoverType) {
  const { rows } = await pool.query(
    `SELECT * FROM handover_otp_verifications
     WHERE delivery_id = $1 AND handover_type = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [deliveryId, handoverType]
  );
  return markExpiredIfNeeded(rows[0] || null);
}

/**
 * Called right after mutual NFC confirm — creates a fresh OTP session and
 * does NOT advance delivery status yet.
 */
export async function createSessionAfterNfc({
  delivery,
  checkpoint,
  nfcCheckpointId = null,
  gpsLat = null,
  gpsLng = null,
}) {
  const handoverType = handoverTypeForCheckpoint(checkpoint);
  const { party1UserId, party2UserId } = partiesForDelivery(delivery, handoverType);

  // Idempotent: if a pending valid session already exists, reuse it.
  const existing = await findActiveSession(delivery.id, handoverType);
  if (existing && existing.status === 'pending') {
    const mapped = mapSession(existing, { includeCode: true });
    return mapped;
  }

  // Expire any leftover pending rows (e.g. race) then insert.
  await pool.query(
    `UPDATE handover_otp_verifications
     SET status = 'expired', updated_at = NOW()
     WHERE delivery_id = $1 AND handover_type = $2 AND status = 'pending'`,
    [delivery.id, handoverType]
  );

  const code = generateOtp();
  const { codeHash } = await createOtpRecord(code);
  const handoverExpiresAt = new Date(
    Date.now() + HANDOVER_OTP_EXPIRES_MINUTES * 60 * 1000
  );

  let row;
  try {
    const { rows } = await pool.query(
      `INSERT INTO handover_otp_verifications (
         delivery_id, handover_type, nfc_checkpoint_id,
         sender_id, traveler_id, receiver_id,
         otp_hash, otp_cipher, status,
         party1_user_id, party2_user_id,
         attempt_count, max_attempts, expires_at,
         nfc_verified_at, gps_lat, gps_lng
       ) VALUES (
         $1, $2, $3,
         $4, $5, $6,
         $7, $8, 'pending',
         $9, $10,
         0, $11, $12,
         NOW(), $13, $14
       )
       RETURNING *`,
      [
        delivery.id,
        handoverType,
        nfcCheckpointId,
        delivery.sender_id,
        delivery.traveler_id,
        delivery.receiver_id,
        codeHash,
        encryptOtp(code),
        party1UserId,
        party2UserId,
        HANDOVER_OTP_MAX_ATTEMPTS,
        handoverExpiresAt.toISOString(),
        gpsLat,
        gpsLng,
      ]
    );
    row = rows[0];
  } catch (err) {
    // Concurrent create from the other device — reuse the winner's session.
    if (err?.code === '23505') {
      const raced = await findActiveSession(delivery.id, handoverType);
      if (raced) return mapSession(raced, { includeCode: true });
    }
    throw err;
  }

  const mapped = mapSession(row, { includeCode: true });
  // Ensure display code even if cipher round-trip fails.
  return { ...mapped, otpCode: mapped.otpCode || code };
}

export async function getSession({
  deliveryId: deliveryIdOrPublic,
  handoverType,
  userId,
}) {
  const deliveryId = await resolveDeliveryId(deliveryIdOrPublic);
  const delivery = await loadDelivery(deliveryId);
  assertParticipant(delivery, handoverType, userId);

  const checkpoint = checkpointForHandoverType(handoverType);
  const { rows: cpRows } = await pool.query(
    `SELECT * FROM nfc_checkpoints
     WHERE delivery_id = $1 AND checkpoint = $2::nfc_checkpoint_type`,
    [deliveryId, checkpoint]
  );
  const cp = cpRows[0];
  const nfcConfirmed = Boolean(cp?.confirmed_at);
  const alreadyDone = handoverAlreadyComplete(delivery, handoverType);

  // Prefer the active pending session (not a stale expired/verified row).
  let session = await findActiveSession(deliveryId, handoverType);

  if ((!session || session.status !== 'pending') && nfcConfirmed && !alreadyDone) {
    await createSessionAfterNfc({
      delivery,
      checkpoint,
      nfcCheckpointId: cp.id,
      gpsLat: cp.gps_lat,
      gpsLng: cp.gps_lng,
    });
    session = await findActiveSession(deliveryId, handoverType);
  }

  if (!session) {
    session = await findLatestSession(deliveryId, handoverType);
  }

  if (!session) {
    throw new AppError(
      nfcConfirmed
        ? 'Handover OTP is not ready yet. Retry in a moment.'
        : 'Handover OTP is not available yet — complete NFC matching first',
      400,
      'OTP_NOT_READY'
    );
  }

  const mapped = mapSession(session, {
    includeCode: session.status === 'pending',
  });
  const youConfirmed = sameUserId(userId, session.party1_user_id)
    ? Boolean(session.party1_confirmed_at)
    : Boolean(session.party2_confirmed_at);
  const peerConfirmed = sameUserId(userId, session.party1_user_id)
    ? Boolean(session.party2_confirmed_at)
    : Boolean(session.party1_confirmed_at);
  const handoverComplete =
    session.status === 'verified' || alreadyDone;
  return {
    ...mapped,
    youConfirmed,
    peerConfirmed,
    handoverComplete,
    deliveryStatus: delivery.status,
    deliveryPublicId: delivery.public_id,
  };
}

export async function resendSession({
  deliveryId: deliveryIdOrPublic,
  handoverType,
  userId,
}) {
  const deliveryId = await resolveDeliveryId(deliveryIdOrPublic);
  const delivery = await loadDelivery(deliveryId);
  assertParticipant(delivery, handoverType, userId);

  const checkpoint = checkpointForHandoverType(handoverType);
  const { rows: cpRows } = await pool.query(
    `SELECT * FROM nfc_checkpoints
     WHERE delivery_id = $1 AND checkpoint = $2::nfc_checkpoint_type`,
    [deliveryId, checkpoint]
  );
  const cp = cpRows[0];
  if (!cp?.confirmed_at) {
    throw new AppError(
      'Handover OTP is not available yet — complete NFC matching first',
      400,
      'OTP_NOT_READY'
    );
  }

  if (
    (handoverType === 'collection' &&
      ['collected', 'in_transit', 'delivered'].includes(delivery.status)) ||
    (handoverType === 'delivery' && delivery.status === 'delivered')
  ) {
    throw new AppError('Handover already completed', 400, 'OTP_ALREADY_DONE');
  }

  await pool.query(
    `UPDATE handover_otp_verifications
     SET status = 'expired', updated_at = NOW()
     WHERE delivery_id = $1 AND handover_type = $2 AND status = 'pending'`,
    [deliveryId, handoverType]
  );

  const created = await createSessionAfterNfc({
    delivery,
    checkpoint,
    nfcCheckpointId: cp.id,
    gpsLat: cp.gps_lat,
    gpsLng: cp.gps_lng,
  });

  return {
    ...created,
    youConfirmed: false,
    peerConfirmed: false,
    deliveryStatus: delivery.status,
    deliveryPublicId: delivery.public_id,
  };
}

export async function confirmOtp({
  deliveryId: deliveryIdOrPublic,
  handoverType,
  userId,
  code,
  gpsLat = null,
  gpsLng = null,
}) {
  const deliveryId = await resolveDeliveryId(deliveryIdOrPublic);
  const delivery = await loadDelivery(deliveryId);
  const { party1UserId, party2UserId } = assertParticipant(
    delivery,
    handoverType,
    userId
  );

  if (
    (handoverType === 'collection' &&
      ['collected', 'in_transit', 'delivered'].includes(delivery.status)) ||
    (handoverType === 'delivery' && delivery.status === 'delivered')
  ) {
    return {
      handoverComplete: true,
      bothConfirmed: true,
      youConfirmed: true,
      peerConfirmed: true,
      deliveryStatus: delivery.status,
      deliveryPublicId: delivery.public_id,
      session: null,
    };
  }

  let session = await findActiveSession(deliveryId, handoverType);
  if (!session || session.status !== 'pending') {
    throw new AppError(
      session?.status === 'expired'
        ? 'OTP expired. Please resend a new code.'
        : 'No active handover OTP. Complete NFC or resend a code.',
      400,
      session?.status === 'expired' ? 'OTP_EXPIRED' : 'OTP_NOT_READY'
    );
  }

  if (
    session.expires_at &&
    new Date(session.expires_at).getTime() <= Date.now()
  ) {
    await markExpiredIfNeeded(session);
    throw new AppError('OTP expired. Please resend a new code.', 400, 'OTP_EXPIRED');
  }

  const normalized = assertOtpFormat(code);
  if (!normalized) {
    throw new AppError('OTP must be exactly 6 digits', 400, 'VALIDATION_ERROR');
  }

  const isParty1 = sameUserId(userId, party1UserId);
  const alreadyConfirmed = isParty1
    ? Boolean(session.party1_confirmed_at)
    : Boolean(session.party2_confirmed_at);

  if (alreadyConfirmed) {
    const refreshed = await findLatestSession(deliveryId, handoverType);
    const freshDelivery = await loadDelivery(deliveryId);
    const both = Boolean(
      refreshed?.party1_confirmed_at && refreshed?.party2_confirmed_at
    );
    const handoverComplete =
      (handoverType === 'collection' &&
        ['collected', 'in_transit', 'delivered'].includes(freshDelivery.status)) ||
      (handoverType === 'delivery' && freshDelivery.status === 'delivered');
    return {
      handoverComplete,
      bothConfirmed: both,
      youConfirmed: true,
      peerConfirmed: isParty1
        ? Boolean(refreshed?.party2_confirmed_at)
        : Boolean(refreshed?.party1_confirmed_at),
      deliveryStatus: freshDelivery.status,
      deliveryPublicId: delivery.public_id,
      session: mapSession(refreshed, { includeCode: !handoverComplete }),
    };
  }

  const ok = await verifyTokenHash(normalized, session.otp_hash);
  if (!ok) {
    const { rows } = await pool.query(
      `UPDATE handover_otp_verifications
       SET attempt_count = attempt_count + 1,
           status = CASE
             WHEN attempt_count + 1 >= max_attempts THEN 'failed'
             ELSE status
           END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [session.id]
    );
    const updated = rows[0];
    if (updated?.status === 'failed') {
      throw new AppError(
        'Too many incorrect OTP attempts. Please resend a new code.',
        400,
        'OTP_LOCKED'
      );
    }
    const remaining = Math.max(
      0,
      (updated?.max_attempts ?? HANDOVER_OTP_MAX_ATTEMPTS) -
        (updated?.attempt_count ?? 0)
    );
    throw new AppError(
      `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      400,
      'OTP_INVALID'
    );
  }

  const { rows: confirmRows } = await pool.query(
    `UPDATE handover_otp_verifications SET
       party1_confirmed_at = CASE WHEN $2::boolean THEN COALESCE(party1_confirmed_at, NOW()) ELSE party1_confirmed_at END,
       party2_confirmed_at = CASE WHEN $3::boolean THEN COALESCE(party2_confirmed_at, NOW()) ELSE party2_confirmed_at END,
       gps_lat = COALESCE($4, gps_lat),
       gps_lng = COALESCE($5, gps_lng),
       updated_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [session.id, isParty1, !isParty1, gpsLat, gpsLng]
  );
  let confirmed = confirmRows[0];
  if (!confirmed) {
    throw new AppError('OTP session is no longer active', 400, 'OTP_NOT_READY');
  }

  const bothConfirmed = Boolean(
    confirmed.party1_confirmed_at && confirmed.party2_confirmed_at
  );

  let handoverComplete = false;
  let deliveryStatus = delivery.status;

  if (bothConfirmed) {
    const checkpoint = checkpointForHandoverType(handoverType);
    // Guard against duplicate status transitions.
    const fresh = await loadDelivery(deliveryId);
    const alreadyDone =
      (handoverType === 'collection' &&
        ['collected', 'in_transit', 'delivered'].includes(fresh.status)) ||
      (handoverType === 'delivery' && fresh.status === 'delivered');

    if (!alreadyDone) {
      // Dynamic import avoids circular dependency with nfc.service.js
      const nfcService = await import('./nfc.service.js');
      await nfcService.applyCheckpointEffects(fresh, checkpoint, userId);
    }

    const { rows: doneRows } = await pool.query(
      `UPDATE handover_otp_verifications
       SET status = 'verified',
           completed_at = COALESCE(completed_at, NOW()),
           otp_cipher = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [confirmed.id]
    );
    confirmed = doneRows[0] || confirmed;
    handoverComplete = true;
    deliveryStatus = (await loadDelivery(deliveryId)).status;
  }

  return {
    handoverComplete,
    bothConfirmed,
    youConfirmed: true,
    peerConfirmed: isParty1
      ? Boolean(confirmed.party2_confirmed_at)
      : Boolean(confirmed.party1_confirmed_at),
    deliveryStatus,
    deliveryPublicId: delivery.public_id,
    session: mapSession(confirmed, { includeCode: !handoverComplete }),
  };
}

/** True when NFC is confirmed but handover OTP not yet verified. */
export async function isOtpPending(deliveryId, handoverType) {
  const session = await findActiveSession(deliveryId, handoverType);
  if (session?.status === 'pending') return true;
  const latest = await findLatestSession(deliveryId, handoverType);
  return latest?.status === 'pending';
}
