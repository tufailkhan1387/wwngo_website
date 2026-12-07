import crypto from 'crypto';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { resolveDeliveryId } from '../utils/delivery_resolve.js';
import * as deliveryState from './delivery_state.service.js';
import * as escrowService from './escrow.service.js';
import * as chatRepository from '../repositories/chat.repository.js';
import * as notificationCreateService from './notification_create.service.js';
import * as handoverOtpService from './handover_otp.service.js';

function hashDevice(deviceId) {
  return crypto.createHash('sha256').update(String(deviceId || 'unknown')).digest('hex');
}

/** Block client-side simulated taps outside development (no proximity). */
function assertGenuineNfcDeviceId(deviceId) {
  if (env.isDev) return;
  const id = String(deviceId || '');
  if (!id || id.startsWith('sim-')) {
    throw new AppError(
      'Genuine NFC tap required. Simulated NFC is not allowed.',
      400,
      'NFC_SIMULATED'
    );
  }
}

function sameUserId(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

async function loadCheckpointRow(deliveryId, checkpoint) {
  const { rows } = await pool.query(
    `SELECT * FROM nfc_checkpoints WHERE delivery_id = $1 AND checkpoint = $2::nfc_checkpoint_type`,
    [deliveryId, checkpoint]
  );
  return rows[0] || null;
}

export async function recordCheckpoint({
  deliveryId: deliveryIdOrPublic,
  userId,
  checkpoint,
  deviceId = null,
  gpsLat = null,
  gpsLng = null,
  confirm = false,
  paymentIntentId = null,
}) {
  const deliveryId = await resolveDeliveryId(deliveryIdOrPublic);
  const delivery = await getDeliveryForCheckpoint(deliveryId, userId, checkpoint);
  assertGenuineNfcDeviceId(deviceId);
  const deviceHash = deviceId ? hashDevice(deviceId) : null;

  let existing = await loadCheckpointRow(deliveryId, checkpoint);

  if (existing?.confirmed_at) {
    const mapped = mapCheckpoint(existing);
    const handoverType = handoverOtpService.handoverTypeForCheckpoint(checkpoint);
    const otpPending = await handoverOtpService.isOtpPending(deliveryId, handoverType);
    const { rows: statusRows } = await pool.query(
      `SELECT status FROM deliveries WHERE id = $1`,
      [delivery.id]
    );
    const deliveryStatus = statusRows[0]?.status || delivery.status;
    if (otpPending) {
      const otpSession = await handoverOtpService.getSession({
        deliveryId,
        handoverType,
        userId,
      });
      return {
        ...mapped,
        deliveryStatus,
        otpRequired: true,
        otpSession,
      };
    }
    return { ...mapped, deliveryStatus, otpRequired: false };
  }

  // Traveler pays (or gets 402) on their own device. Actual debit happens
  // when they complete the handshake, or when the sender completes it.
  if (
    checkpoint === 'handoff_sender_traveler' &&
    sameUserId(userId, delivery.traveler_id)
  ) {
    const completing =
      Boolean(existing) &&
      !sameUserId(existing.initiator_id, userId) &&
      !existing.confirmer_id;
    if (completing) {
      await escrowService.chargeTravelerHandoffFee(
        delivery.traveler_id,
        delivery.public_id,
        delivery.parcel_category,
        {
          paymentIntentId: paymentIntentId || null,
          allowPaymentRequired: true,
        }
      );
    } else {
      await escrowService.assertTravelerCanPayHandoffFee(
        delivery.traveler_id,
        delivery.public_id,
        delivery.parcel_category,
        { paymentIntentId: paymentIntentId || null }
      );
    }
  }

  let record;
  if (!existing) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO nfc_checkpoints (delivery_id, checkpoint, initiator_id, device_hash, gps_lat, gps_lng, confirmed_at)
         VALUES ($1, $2::nfc_checkpoint_type, $3, $4, $5, $6, NULL)
         RETURNING *`,
        [deliveryId, checkpoint, userId, deviceHash, gpsLat, gpsLng]
      );
      record = rows[0];
    } catch (err) {
      if (err?.code !== '23505') throw err;
      existing = await loadCheckpointRow(deliveryId, checkpoint);
      if (existing?.confirmed_at) return mapCheckpoint(existing);
      if (!existing) throw err;
    }
  }

  if (existing) {
    const isSecondParty =
      confirm &&
      !sameUserId(existing.initiator_id, userId) &&
      !existing.confirmer_id;
    const { rows } = await pool.query(
      `UPDATE nfc_checkpoints SET
         confirmer_id = CASE WHEN $2::boolean THEN $3 ELSE confirmer_id END,
         device_hash = COALESCE($4, device_hash),
         gps_lat = COALESCE($5, gps_lat),
         gps_lng = COALESCE($6, gps_lng),
         confirmed_at = CASE WHEN $2::boolean THEN NOW() ELSE confirmed_at END
       WHERE delivery_id = $1 AND checkpoint = $7::nfc_checkpoint_type
       RETURNING *`,
      [
        deliveryId,
        isSecondParty,
        userId,
        deviceHash,
        gpsLat,
        gpsLng,
        checkpoint,
      ]
    );
    record = rows[0];
  }

  if (
    confirm &&
    existing &&
    sameUserId(existing.initiator_id, userId) &&
    !existing.confirmer_id
  ) {
    throw new AppError(
      checkpoint === 'delivery_traveler_receiver'
        ? 'Waiting for the receiver to confirm NFC Checkpoint 2 on their device'
        : 'Waiting for the other party to confirm NFC on their device',
      400,
      'NFC_PENDING_PEER'
    );
  }

  // Mutual NFC confirm no longer advances Collected/Delivered.
  // Handover Verification OTP must complete first (both parties).
  let otpSession = null;
  if (record.confirmed_at) {
    try {
      otpSession = await handoverOtpService.createSessionAfterNfc({
        delivery,
        checkpoint,
        nfcCheckpointId: record.id,
        gpsLat: record.gps_lat != null ? Number(record.gps_lat) : gpsLat,
        gpsLng: record.gps_lng != null ? Number(record.gps_lng) : gpsLng,
      });
    } catch (err) {
      await pool.query(
        `UPDATE nfc_checkpoints SET
           confirmer_id = NULL,
           confirmed_at = NULL
         WHERE delivery_id = $1 AND checkpoint = $2::nfc_checkpoint_type`,
        [deliveryId, checkpoint]
      );
      console.error(
        `[nfc] handover OTP create failed for ${delivery.public_id}:`,
        err?.message || err
      );
      throw err;
    }
  }

  const { rows: freshDelivery } = await pool.query(
    `SELECT status FROM deliveries WHERE id = $1`,
    [delivery.id]
  );
  const mapped = mapCheckpoint(record);
  return {
    ...mapped,
    deliveryStatus: freshDelivery[0]?.status || delivery.status,
    otpRequired: Boolean(record.confirmed_at),
    otpSession,
  };
}

async function getDeliveryForCheckpoint(deliveryId, userId, checkpoint) {
  const { rows } = await pool.query(`SELECT * FROM deliveries WHERE id = $1`, [deliveryId]);
  const d = rows[0];
  if (!d) throw new AppError('Delivery not found', 404, 'NOT_FOUND');

  if (checkpoint === 'handoff_sender_traveler') {
    const allowed = [d.sender_id, d.traveler_id].filter(Boolean);
    if (!allowed.some((id) => sameUserId(id, userId))) {
      throw new AppError('Not authorized for this checkpoint', 403, 'FORBIDDEN');
    }
    if (!d.traveler_id) {
      throw new AppError('No traveler is assigned to this delivery', 400, 'NFC_NOT_READY');
    }
    if (
      !['bid_accepted', 'matched', 'ready_for_handoff', 'collected'].includes(
        d.status
      )
    ) {
      throw new AppError(
        'NFC Checkpoint 1 is not available for this delivery yet',
        400,
        'NFC_NOT_READY'
      );
    }
  } else if (checkpoint === 'delivery_traveler_receiver') {
    const allowed = [d.traveler_id, d.receiver_id].filter(Boolean);
    if (!allowed.some((id) => sameUserId(id, userId))) {
      throw new AppError('Not authorized for this checkpoint', 403, 'FORBIDDEN');
    }
    if (d.status === 'handoff_refused' || d.handoff_refused_at) {
      throw new AppError(
        'NFC Checkpoint 2 is not available because the receiver refused the handoff',
        400,
        'HANDOFF_REFUSED'
      );
    }
    if (d.disputed || d.status === 'disputed') {
      throw new AppError(
        'NFC Checkpoint 2 is not available while this delivery is disputed',
        400,
        'NFC_NOT_READY'
      );
    }
    if (!['in_transit', 'collected'].includes(d.status)) {
      throw new AppError(
        'NFC Checkpoint 2 is only available while the parcel is with the traveler',
        400,
        'NFC_NOT_READY'
      );
    }
  }

  return d;
}

/** Runs only after both parties confirm the Handover Verification OTP. */
export async function applyCheckpointEffects(delivery, checkpoint, userId) {
  const publicId = delivery.public_id;

  if (checkpoint === 'handoff_sender_traveler') {
    if (delivery.traveler_id) {
      await escrowService.chargeTravelerHandoffFee(
        delivery.traveler_id,
        publicId,
        delivery.parcel_category,
        { allowPaymentRequired: true }
      );
    }

    await deliveryState.transitionDelivery({
      deliveryId: delivery.id,
      toStatus: 'collected',
      actorId: userId,
      note: 'Handover OTP verified — sender/traveler collection',
    });

    if (delivery.traveler_id && delivery.receiver_id) {
      await chatRepository.ensureConversation({
        deliveryId: delivery.id,
        participantAId: delivery.traveler_id,
        participantBId: delivery.receiver_id,
        threadType: 'traveler_receiver',
        unlocked: true,
      });
    }

    for (const [uid, role, title, body, route] of [
      [
        delivery.sender_id,
        'sender',
        'Parcel handed over',
        `Parcel successfully handed over to Traveler. Delivery ID: ${publicId}. Status is now Collected.`,
        `/shipment/${publicId}`,
      ],
      [
        delivery.traveler_id,
        'traveler',
        'Parcel collected',
        `Parcel successfully collected. Delivery ID: ${publicId}. Status is now Collected. Mark in transit when you begin travel.`,
        `/shipment/${publicId}?traveler=true`,
      ],
      [
        delivery.receiver_id,
        'receiver',
        'Parcel collected',
        `Your parcel ${publicId} has been collected by the traveler after successful handover verification.`,
        `/receiver-tracking`,
      ],
    ]) {
      if (!uid) continue;
      await notificationCreateService
        .createNotification({
          userId: uid,
          role,
          type: 'deliveryStatus',
          title,
          body,
          route,
        })
        .catch(() => {});
    }
  }

  if (checkpoint === 'delivery_traveler_receiver') {
    await deliveryState.transitionDelivery({
      deliveryId: delivery.id,
      toStatus: 'delivered',
      actorId: userId,
      note: 'Handover OTP verified — traveler/receiver delivery',
    });

    if (delivery.traveler_id) {
      await escrowService.releaseEscrowForDelivery(publicId, delivery.traveler_id);
    }

    await notificationCreateService
      .createNotification({
        userId: delivery.sender_id,
        role: 'sender',
        type: 'deliveryStatus',
        title: 'Delivery complete',
        body: `Parcel ${publicId} was delivered successfully.`,
        route: `/shipment/${publicId}`,
      })
      .catch(() => {});

    if (delivery.traveler_id) {
      await notificationCreateService
        .createNotification({
          userId: delivery.traveler_id,
          role: 'traveler',
          type: 'deliveryStatus',
          title: 'Parcel handed over',
          body: `Parcel successfully handed over to Receiver. Delivery ID: ${publicId}. Status is now Delivered. Escrow released.`,
          route: `/shipment/${publicId}?traveler=true`,
        })
        .catch(() => {});
    }

    if (delivery.receiver_id) {
      await notificationCreateService
        .createNotification({
          userId: delivery.receiver_id,
          role: 'receiver',
          type: 'deliveryStatus',
          title: 'Parcel received',
          body: `Parcel successfully received. Delivery ID: ${publicId}. Status is now Delivered. You can leave a review.`,
          route: `/delivery-review?shipmentId=${encodeURIComponent(publicId)}&role=receiver`,
        })
        .catch(() => {});
    }
  }
}

export async function listCheckpoints(deliveryIdOrPublic, userId) {
  const deliveryId = await resolveDeliveryId(deliveryIdOrPublic);
  const { rows: dRows } = await pool.query(
    `SELECT sender_id, traveler_id, receiver_id FROM deliveries WHERE id = $1`,
    [deliveryId]
  );
  const d = dRows[0];
  if (!d) throw new AppError('Delivery not found', 404, 'NOT_FOUND');
  const allowed = [d.sender_id, d.traveler_id, d.receiver_id].filter(Boolean);
  if (!allowed.some((id) => sameUserId(id, userId))) {
    throw new AppError('Not authorized', 403, 'FORBIDDEN');
  }

  const { rows } = await pool.query(
    `SELECT * FROM nfc_checkpoints WHERE delivery_id = $1 ORDER BY created_at ASC`,
    [deliveryId]
  );
  return rows.map(mapCheckpoint);
}

function mapCheckpoint(row) {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    checkpoint: row.checkpoint,
    initiatorId: row.initiator_id,
    confirmerId: row.confirmer_id,
    deviceHash: row.device_hash,
    gpsLat: row.gps_lat != null ? Number(row.gps_lat) : null,
    gpsLng: row.gps_lng != null ? Number(row.gps_lng) : null,
    confirmedAt: row.confirmed_at,
    pendingPeer: Boolean(row.initiator_id && !row.confirmer_id && !row.confirmed_at),
    fraudFlag: row.fraud_flag,
    createdAt: row.created_at,
  };
}
