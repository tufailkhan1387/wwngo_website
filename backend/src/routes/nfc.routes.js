import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import * as nfcService from '../services/nfc.service.js';
import * as handoverOtpService from '../services/handover_otp.service.js';
import { asyncHandler, AppError } from '../utils/errors.js';

const router = Router();

function normalizeHandoverType(raw) {
  const value = String(raw || '').toLowerCase();
  if (value === 'collection' || value === '1' || value === 'cp1') {
    return 'collection';
  }
  if (value === 'delivery' || value === '2' || value === 'cp2') {
    return 'delivery';
  }
  throw new AppError(
    'handoverType must be collection or delivery',
    400,
    'VALIDATION_ERROR'
  );
}

router.post(
  '/deliveries/:deliveryId/checkpoints/:checkpoint',
  authenticate,
  asyncHandler(async (req, res) => {
    const checkpoint =
      req.params.checkpoint === '1'
        ? 'handoff_sender_traveler'
        : req.params.checkpoint === '2'
          ? 'delivery_traveler_receiver'
          : req.params.checkpoint;

    const record = await nfcService.recordCheckpoint({
      deliveryId: req.params.deliveryId,
      userId: req.user.id,
      checkpoint,
      deviceId: req.body.deviceId,
      gpsLat: req.body.gpsLat,
      gpsLng: req.body.gpsLng,
      confirm: req.body.confirm !== false,
      paymentIntentId: req.body.paymentIntentId || null,
    });
    res.json({ success: true, data: { checkpoint: record } });
  })
);

router.get(
  '/deliveries/:deliveryId/checkpoints',
  authenticate,
  asyncHandler(async (req, res) => {
    const checkpoints = await nfcService.listCheckpoints(
      req.params.deliveryId,
      req.user.id
    );
    res.json({ success: true, data: { checkpoints } });
  })
);

router.get(
  '/deliveries/:deliveryId/handover-otp/:handoverType',
  authenticate,
  asyncHandler(async (req, res) => {
    const session = await handoverOtpService.getSession({
      deliveryId: req.params.deliveryId,
      handoverType: normalizeHandoverType(req.params.handoverType),
      userId: req.user.id,
    });
    res.json({ success: true, data: { session } });
  })
);

router.post(
  '/deliveries/:deliveryId/handover-otp/:handoverType/resend',
  authenticate,
  asyncHandler(async (req, res) => {
    const session = await handoverOtpService.resendSession({
      deliveryId: req.params.deliveryId,
      handoverType: normalizeHandoverType(req.params.handoverType),
      userId: req.user.id,
    });
    res.json({ success: true, data: { session } });
  })
);

router.post(
  '/deliveries/:deliveryId/handover-otp/:handoverType/confirm',
  authenticate,
  asyncHandler(async (req, res) => {
    const result = await handoverOtpService.confirmOtp({
      deliveryId: req.params.deliveryId,
      handoverType: normalizeHandoverType(req.params.handoverType),
      userId: req.user.id,
      code: req.body.code ?? req.body.otp,
      gpsLat: req.body.gpsLat,
      gpsLng: req.body.gpsLng,
    });
    res.json({ success: true, data: result });
  })
);

export default router;
