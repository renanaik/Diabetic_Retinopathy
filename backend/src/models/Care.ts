import mongoose, { Schema, Types } from 'mongoose';

// Additive collections: existing screenings, review states and report contracts stay intact.
const ref = (model: string) => ({ type: Schema.Types.ObjectId, ref: model, required: true });
const captureSchema = new Schema({
  screeningId: { ...ref('Screening'), unique: true },
  bytes: { type: Buffer, select: false },
  mimeType: String,
  eye: { type: String, enum: ['unknown', 'left', 'right'], default: 'unknown' },
  quality: { type: String, enum: ['unassessed', 'adequate', 'limited', 'ungradable'], default: 'unassessed' },
  priority: { type: String, enum: ['automatic', 'high', 'routine'], default: 'automatic' },
  assessmentNote: { type: String, maxlength: 2000, default: '' },
  assessedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  assessedAt: Date,
}, { timestamps: true });
export const ScanCapture = mongoose.model('ScanCapture', captureSchema);

const referralSchema = new Schema({
  patientId: ref('User'),
  screeningId: ref('Screening'),
  fromDoctorId: ref('User'),
  toDoctorId: ref('User'),
  reason: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: ['pending', 'accepted', 'declined', 'completed', 'cancelled'], default: 'pending' },
  history: [{ _id: false, status: String, actorId: ref('User'), at: Date, note: String }],
  version: { type: Number, default: 0 },
}, { timestamps: true });
referralSchema.index({ fromDoctorId: 1, createdAt: -1 });
referralSchema.index({ toDoctorId: 1, createdAt: -1 });
referralSchema.index({ patientId: 1, createdAt: -1 });
export const Referral = mongoose.model('CareReferral', referralSchema);

const appointmentSchema = new Schema({
  patientId: ref('User'),
  doctorId: ref('User'),
  screeningId: ref('Screening'),
  referralId: { type: Schema.Types.ObjectId, ref: 'CareReferral' },
  kind: { type: String, enum: ['follow_up', 'consultation'], required: true },
  scheduledAt: { type: Date, required: true },
  location: { type: String, maxlength: 300, default: '' },
  notes: { type: String, maxlength: 2000, default: '' },
  status: { type: String, enum: ['scheduled', 'confirmed', 'completed', 'cancelled'], default: 'scheduled' },
  version: { type: Number, default: 0 },
  history: [{ _id: false, status: String, actorId: ref('User'), at: Date, note: String }],
  scheduleVersion: { type: Number, default: 0 },
}, { timestamps: true });
appointmentSchema.index({ status: 1, scheduledAt: 1 });
appointmentSchema.index({ patientId: 1, scheduledAt: 1 });
appointmentSchema.index({ doctorId: 1, scheduledAt: 1 });
export const Appointment = mongoose.model('CareAppointment', appointmentSchema);

const notificationSchema = new Schema({
  userId: ref('User'),
  key: { type: String, unique: true, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  href: { type: String, required: true },
  appointmentId: { type: Schema.Types.ObjectId, ref: 'CareAppointment' },
  readAt: Date,
}, { timestamps: true });
notificationSchema.index({ userId: 1, createdAt: -1 });
export const CareNotification = mongoose.model('CareNotification', notificationSchema);

const preferenceSchema = new Schema({
  userId: { ...ref('User'), unique: true },
  remindersEnabled: { type: Boolean, default: true },
}, { timestamps: true });
export const CarePreference = mongoose.model('CarePreference', preferenceSchema);

export type CareId = string | Types.ObjectId;
