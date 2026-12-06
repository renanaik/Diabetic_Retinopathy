import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireVerifiedDoctor } from '../middleware/requireVerifiedDoctor';
import { AppError } from '../middleware/errorHandler';
import Screening from '../models/Screening';
import User from '../models/User';
import DoctorPatientConnection from '../models/DoctorPatientConnection';
import { Appointment, Referral, ScanCapture, CareNotification, CarePreference } from '../models/Care';
import { rankScreening, canTransitionReferral, canTransitionAppointment } from '../services/careRules';
import { notify, deliverCareReminders } from '../services/careReminders';
import { logger } from '../utils/logger';

const router = Router();
const route = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { Promise.resolve(fn(req, res)).catch(next); };
const id = (value: unknown) => {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError('Invalid resource ID.', 400);
  return value;
};
const text = (value: unknown, max: number, required = false) => {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) throw new AppError(`Please provide valid text (maximum ${max} characters).`, 400);
  return value.trim();
};
const ok = (res: Response, data: unknown, code = 200) => res.status(code).json({ success: true, data });
const connected = async (doctorId: string, patientId: string) => {
  if (!await DoctorPatientConnection.exists({ doctorId, patientId, status: 'accepted' })) throw new AppError('An accepted doctor–patient connection is required.', 403);
};
const event = async (...args: Parameters<typeof notify>) => {
  try { await notify(...args); } catch (err: any) { logger.warn('Care event notification could not be delivered:', err.message); }
};
const participantFilter = (req: Request) => req.user!.role === 'patient' ? { patientId: req.user!.id } : { $or: [{ fromDoctorId: req.user!.id }, { toDoctorId: req.user!.id }] };

router.use(authenticate, (req, _res, next) => {
  if (req.user!.role === 'patient') return next();
  requireVerifiedDoctor(req, _res, next);
});

async function ownScreening(req: Request, screeningId: string) {
  const screening = await Screening.findOne({ _id: id(screeningId), doctorId: req.user!.id });
  if (!screening) throw new AppError('Screening not found.', 404);
  await connected(req.user!.id, String(screening.patientId));
  return screening;
}

async function readableScreening(req: Request, screeningId: string) {
  const screening = await Screening.findById(id(screeningId));
  if (!screening) throw new AppError('Screening not found.', 404);
  if (req.user!.role === 'patient') {
    if (String(screening.patientId) !== req.user!.id || screening.status !== 'approved') throw new AppError('Screening not found.', 404);
  } else {
    await connected(req.user!.id, String(screening.patientId));
    if (String(screening.doctorId) !== req.user!.id && !(screening.status === 'approved' && await Referral.exists({ screeningId, toDoctorId: req.user!.id, status: { $in: ['accepted', 'completed'] } }))) throw new AppError('Screening not found.', 404);
  }
  return screening;
}

router.get('/timeline', route(async (req, res) => {
  const patientId = req.user!.role === 'patient' ? req.user!.id : id(req.query.patientId);
  if (req.user!.role === 'doctor') await connected(req.user!.id, patientId);
  const filter = req.user!.role === 'patient' ? { patientId, status: 'approved' } : { patientId, doctorId: req.user!.id };
  const screenings = await Screening.find(filter).sort({ createdAt: 1 }).lean();
  const captures = await ScanCapture.find({ screeningId: { $in: screenings.map(s => s._id) } }).select('-bytes').lean();
  const captured = new Map(captures.map(c => [String(c.screeningId), c]));
  const images = await ScanCapture.find({ screeningId: { $in: screenings.map(s => s._id) }, bytes: { $exists: true } }).select('screeningId').lean();
  const available = new Set(images.map(i => String(i.screeningId)));
  return ok(res, { screenings: screenings.map(s => ({
    id: String(s._id), createdAt: s.createdAt, status: s.status,
    grade: s.aiResult.predictedClass, label: s.aiResult.predictedLabel,
    review: s.review ? { decision: s.review.decision, doctorNotes: s.review.doctorNotes, reviewedAt: s.review.reviewedAt } : null,
    filename: s.image.originalFilename, hasImage: available.has(String(s._id)),
    assessment: captured.get(String(s._id)) || null,
  })) });
}));

router.get('/images/:id', route(async (req, res) => {
  await readableScreening(req, req.params.id);
  const capture = await ScanCapture.findOne({ screeningId: req.params.id }).select('+bytes');
  if (!capture?.bytes || !capture.mimeType) throw new AppError('No archived image exists for this screening. Older screenings retain their original results.', 404);
  res.set({ 'Content-Type': capture.mimeType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  res.send(capture.bytes);
}));

router.patch('/screenings/:id/assessment', requireVerifiedDoctor, route(async (req, res) => {
  const screening = await ownScreening(req, req.params.id);
  const { eye, quality, priority, assessmentNote } = req.body;
  if (!['unknown', 'left', 'right'].includes(eye) || !['unassessed', 'adequate', 'limited', 'ungradable'].includes(quality) || !['automatic', 'high', 'routine'].includes(priority)) throw new AppError('Invalid eye, quality or priority assessment.', 400);
  const assessment = await ScanCapture.findOneAndUpdate({ screeningId: screening._id }, { $set: {
    eye, quality, priority, assessmentNote: text(assessmentNote, 2000), assessedBy: req.user!.id, assessedAt: new Date(),
  } }, { upsert: true, new: true, runValidators: true });
  return ok(res, { assessment });
}));

router.get('/triage', requireVerifiedDoctor, route(async (req, res) => {
  const connections = await DoctorPatientConnection.find({ doctorId: req.user!.id, status: 'accepted' }).select('patientId').lean();
  const screenings = await Screening.find({ doctorId: req.user!.id, patientId: { $in: connections.map(c => c.patientId) }, status: 'pending_review' }).populate('patientId', 'name patientId').lean();
  const captures = await ScanCapture.find({ screeningId: { $in: screenings.map(s => s._id) } }).select('-bytes').lean();
  const map = new Map(captures.map(c => [String(c.screeningId), c]));
  const cases = screenings.map(s => ({
    id: String(s._id), patient: s.patientId, createdAt: s.createdAt,
    grade: s.aiResult.predictedClass, label: s.aiResult.predictedLabel, confidence: s.aiResult.confidence,
    assessment: map.get(String(s._id)) || null,
    ...rankScreening(s, map.get(String(s._id))),
  })).sort((a, b) => b.score - a.score || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id));
  return ok(res, { cases });
}));

router.get('/options', requireVerifiedDoctor, route(async (req, res) => {
  const patientId = id(req.query.patientId);
  await connected(req.user!.id, patientId);
  const connections = await DoctorPatientConnection.find({ patientId, status: 'accepted', doctorId: { $ne: req.user!.id } }).lean();
  const doctors = await User.find({ _id: { $in: connections.map(c => c.doctorId) }, role: 'doctor', verificationStatus: 'verified', isActive: true }).select('name').lean();
  const screenings = await Screening.find({ doctorId: req.user!.id, patientId, status: 'approved' }).select('aiResult.predictedLabel createdAt').sort({ createdAt: -1 }).lean();
  const incoming = await Referral.find({ toDoctorId: req.user!.id, patientId, status: 'accepted' }).populate('screeningId', 'aiResult.predictedLabel createdAt').lean();
  return ok(res, { doctors, screenings, incoming });
}));

router.get('/overview', route(async (req, res) => {
  const [referrals, appointments] = await Promise.all([
    Referral.find(participantFilter(req)).populate('patientId', 'name patientId').populate('fromDoctorId', 'name').populate('toDoctorId', 'name').sort({ createdAt: -1 }).lean(),
    Appointment.find(req.user!.role === 'patient' ? { patientId: req.user!.id } : { doctorId: req.user!.id }).populate('patientId', 'name patientId').populate('doctorId', 'name').sort({ scheduledAt: 1 }).lean(),
  ]);
  return ok(res, { referrals, appointments });
}));

router.post('/referrals', requireVerifiedDoctor, route(async (req, res) => {
  const screening = await ownScreening(req, id(req.body.screeningId));
  if (screening.status !== 'approved') throw new AppError('Approve the screening before referring it.', 409);
  const patientId = String(screening.patientId), toDoctorId = id(req.body.toDoctorId);
  if (toDoctorId === req.user!.id) throw new AppError('Select a different specialist.', 400);
  await connected(toDoctorId, patientId);
  if (!await User.exists({ _id: toDoctorId, role: 'doctor', verificationStatus: 'verified', isActive: true })) throw new AppError('Verified specialist not found.', 404);
  const reason = text(req.body.reason, 2000, true);
  const referral = await Referral.create({ patientId, screeningId: screening._id, fromDoctorId: req.user!.id, toDoctorId, reason, history: [{ status: 'pending', actorId: req.user!.id, at: new Date(), note: reason }] });
  await Promise.all([event(toDoctorId, `referral:${referral._id}:created:doctor`, 'New specialist referral', 'A connected patient has been referred to you. Review the referral in Care Coordination.', '/doctor/care'), event(patientId, `referral:${referral._id}:created:patient`, 'Your doctor created a referral', 'View the specialist referral and next steps in your care plan.', '/patient/care')]);
  return ok(res, { referral }, 201);
}));

router.patch('/referrals/:id', route(async (req, res) => {
  const referral = await Referral.findOne({ _id: id(req.params.id), ...participantFilter(req) });
  if (!referral) throw new AppError('Referral not found.', 404);
  const actor = req.user!.role === 'patient' ? 'patient' : String(referral.toDoctorId) === req.user!.id ? 'recipient' : 'sender';
  const status = req.body.status;
  if (!canTransitionReferral(referral.status, status, actor)) throw new AppError('This referral transition is not allowed.', 409);
  if (status === 'accepted' || status === 'completed') await connected(req.user!.id, String(referral.patientId));
  if (status === 'completed' && await Appointment.exists({ referralId: referral._id, status: { $in: ['scheduled', 'confirmed'] } })) throw new AppError('Complete or cancel the linked consultation first.', 409);
  const note = text(req.body.note, 2000);
  const updated = await Referral.findOneAndUpdate({ _id: referral._id, version: referral.version }, { $set: { status }, $inc: { version: 1 }, $push: { history: { status, actorId: req.user!.id, at: new Date(), note } } }, { new: true });
  if (!updated) throw new AppError('Referral changed. Refresh and try again.', 409);
  if (['cancelled', 'declined'].includes(status)) {
    await Appointment.updateMany({ referralId: referral._id, status: { $in: ['scheduled', 'confirmed'] } }, { $set: { status: 'cancelled' }, $inc: { version: 1 }, $push: { history: { status: 'cancelled', actorId: req.user!.id, at: new Date(), note: 'Linked referral closed.' } } });
    const appointments = await Appointment.find({ referralId: referral._id }).select('_id').lean();
    await CareNotification.updateMany({ appointmentId: { $in: appointments.map(a => a._id) }, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  }
  await Promise.all([String(referral.patientId), String(referral.fromDoctorId), String(referral.toDoctorId)].filter(uid => uid !== req.user!.id).map(uid => event(uid, `referral:${referral._id}:${updated.version}:${uid}`, `Referral ${status}`, 'Your referral status has changed. Open the care plan for details.', `/${uid === String(referral.patientId) ? 'patient' : 'doctor'}/care`)));
  return ok(res, { referral: updated });
}));

router.get('/referrals/:id/screening', requireVerifiedDoctor, route(async (req, res) => {
  const referral = await Referral.findOne({ _id: id(req.params.id), toDoctorId: req.user!.id, status: { $in: ['accepted', 'completed'] } });
  if (!referral) throw new AppError('Accepted referral not found.', 404);
  const screening = await readableScreening(req, String(referral.screeningId));
  return ok(res, { screening: { id: screening._id, label: screening.aiResult.predictedLabel, createdAt: screening.createdAt, review: screening.review } });
}));

router.post('/appointments', requireVerifiedDoctor, route(async (req, res) => {
  const screeningId = id(req.body.screeningId);
  const screening = await readableScreening(req, screeningId);
  if (screening.status !== 'approved') throw new AppError('A doctor-approved screening is required.', 409);
  let referralId: string | undefined;
  if (req.body.referralId) {
    referralId = id(req.body.referralId);
    if (!await Referral.exists({ _id: referralId, screeningId, toDoctorId: req.user!.id, status: 'accepted' })) throw new AppError('Accepted referral not found.', 404);
  } else if (String(screening.doctorId) !== req.user!.id) throw new AppError('Schedule referred consultations through their accepted referral.', 403);
  const { kind } = req.body;
  if (!['follow_up', 'consultation'].includes(kind)) throw new AppError('Invalid appointment type.', 400);
  const scheduledAt = new Date(req.body.scheduledAt);
  if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) throw new AppError('Select a future appointment date and time.', 400);
  const appointment = await Appointment.create({ patientId: screening.patientId, doctorId: req.user!.id, screeningId, referralId, kind, scheduledAt, location: text(req.body.location, 300), notes: text(req.body.notes, 2000), history: [{ status: 'scheduled', actorId: req.user!.id, at: new Date() }] });
  // Bump the referral version after insertion: a concurrent close either loses
  // its optimistic update, sees this visit, or wins and this visit is cancelled.
  if (referralId && !await Referral.findOneAndUpdate({ _id: referralId, status: 'accepted' }, { $inc: { version: 1 } })) {
    await Appointment.updateOne({ _id: appointment._id }, { $set: { status: 'cancelled' }, $inc: { version: 1 }, $push: { history: { status: 'cancelled', actorId: req.user!.id, at: new Date(), note: 'Referral closed while scheduling.' } } });
    throw new AppError('Referral changed while scheduling. Refresh and try again.', 409);
  }
  await event(String(screening.patientId), `appointment:${appointment._id}:created`, 'New care appointment', 'Your doctor scheduled an appointment. Confirm it from your care plan.', '/patient/care', String(appointment._id));
  return ok(res, { appointment }, 201);
}));

router.patch('/appointments/:id', route(async (req, res) => {
  const patient = req.user!.role === 'patient';
  const appointment = await Appointment.findOne({ _id: id(req.params.id), ...(patient ? { patientId: req.user!.id } : { doctorId: req.user!.id }) });
  if (!appointment) throw new AppError('Appointment not found.', 404);
  if (!patient) await connected(req.user!.id, String(appointment.patientId));
  const status = req.body.status;
  const reschedule = req.body.scheduledAt !== undefined;
  if (reschedule && (patient || !['scheduled', 'confirmed'].includes(appointment.status))) throw new AppError('Only the treating doctor may reschedule an active appointment.', 403);
  let scheduledAt = appointment.scheduledAt;
  if (reschedule) {
    scheduledAt = new Date(req.body.scheduledAt);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) throw new AppError('Select a future appointment date and time.', 400);
  } else if (!canTransitionAppointment(appointment.status, status, patient)) throw new AppError('This appointment transition is not allowed.', 409);
  if (status === 'completed' && appointment.scheduledAt.getTime() > Date.now()) throw new AppError('Future appointments cannot be marked completed.', 409);
  const updated = await Appointment.findOneAndUpdate({ _id: appointment._id, version: appointment.version }, { $set: { status: reschedule ? 'scheduled' : status, scheduledAt }, $inc: { version: 1, ...(reschedule ? { scheduleVersion: 1 } : {}) }, $push: { history: { status: reschedule ? 'rescheduled' : status, actorId: req.user!.id, at: new Date(), note: text(req.body.note, 2000) } } }, { new: true });
  if (!updated) throw new AppError('Appointment changed. Refresh and try again.', 409);
  await CareNotification.updateMany({ appointmentId: appointment._id, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  const recipient = patient ? String(appointment.doctorId) : String(appointment.patientId);
  await event(recipient, `appointment:${appointment._id}:changed:${updated.version}`, `Appointment ${reschedule ? 'rescheduled' : status}`, 'Your care appointment has changed. Open the care plan for details.', `/${patient ? 'doctor' : 'patient'}/care`, String(appointment._id));
  return ok(res, { appointment: updated });
}));

router.get('/notifications', route(async (req, res) => {
  await deliverCareReminders().catch(err => logger.warn('Care reminders will retry:', err.message));
  const [notifications, unreadCount, preference] = await Promise.all([
    CareNotification.find({ userId: req.user!.id }).sort({ createdAt: -1 }).limit(100).lean(),
    CareNotification.countDocuments({ userId: req.user!.id, readAt: { $exists: false } }),
    CarePreference.findOne({ userId: req.user!.id }).lean(),
  ]);
  return ok(res, { notifications, unreadCount, remindersEnabled: preference?.remindersEnabled ?? true });
}));
router.patch('/notifications/read', route(async (req, res) => {
  const filter = req.body.id ? { _id: id(req.body.id) } : {};
  await CareNotification.updateMany({ ...filter, userId: req.user!.id, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  return ok(res, {});
}));
router.put('/preferences', route(async (req, res) => {
  if (typeof req.body.remindersEnabled !== 'boolean') throw new AppError('remindersEnabled must be true or false.', 400);
  await CarePreference.updateOne({ userId: req.user!.id }, { $set: { remindersEnabled: req.body.remindersEnabled } }, { upsert: true });
  return ok(res, { remindersEnabled: req.body.remindersEnabled });
}));

export default router;
