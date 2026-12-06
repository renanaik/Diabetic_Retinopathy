/** Isolated integration suite. Never reads .env or connects to the application database.
 * Run with --serve to keep synthetic fixtures available for local UI review on port 5101.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { Server } from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import User from '../models/User';
import Screening from '../models/Screening';
import PatientProfile from '../models/PatientProfile';
import DoctorProfile from '../models/DoctorProfile';
import Connection from '../models/DoctorPatientConnection';
import { Appointment, Referral, ScanCapture, CareNotification, CarePreference } from '../models/Care';
import { rankScreening, reminderPhase, canTransitionReferral, imageMime } from '../services/careRules';
import { deliverCareReminders } from '../services/careReminders';
import { signToken } from '../utils/jwt';
import { errorHandler } from '../middleware/errorHandler';

let checks = 0;
function check(value: unknown, label: string) { assert.ok(value, label); checks++; console.log(`PASS ${label}`); }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5foAAAAASUVORK5CYII=', 'base64');
const prediction = { predictedClass: 2, predictedLabel: 'Moderate NPDR', confidence: 0.8, classProbabilities: { '0': 0.05, '1': 0.05, '2': 0.8, '3': 0.05, '4': 0.05 }, referable: true, referableProbability: 0.9, disclaimer: 'Synthetic test output; not a medical result.' };

async function main() {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.NODE_ENV = 'test';
  const mongo = await MongoMemoryServer.create();
  let apiServer: Server | undefined, mlServer: Server | undefined;
  const cleanup = async () => { if (apiServer) await new Promise<void>(resolve => apiServer!.close(() => resolve())); if (mlServer) await new Promise<void>(resolve => mlServer!.close(() => resolve())); await mongoose.disconnect(); await mongo.stop(); };
  try {
    await mongoose.connect(mongo.getUri('retinacare_care_test'));
    await Promise.all([User.init(), Screening.init(), PatientProfile.init(), DoctorProfile.init(), Connection.init(), Appointment.init(), Referral.init(), ScanCapture.init(), CareNotification.init(), CarePreference.init()]);
    const stub = express(); stub.post('/predict', (_req, res) => res.json({ success: true, data: prediction }));
    mlServer = stub.listen(0, '127.0.0.1'); await once(mlServer, 'listening');
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${(mlServer.address() as any).port}`;
    const { default: apiRouter } = await import('../routes/index');
    const app = express(); app.use(express.json()); app.use('/api', apiRouter); app.use(errorHandler);
    apiServer = app.listen(process.argv.includes('--serve') ? 5101 : 0, '127.0.0.1'); await once(apiServer, 'listening');
    const base = `http://127.0.0.1:${(apiServer.address() as any).port}/api`;
    const passwordHash = await bcrypt.hash('CareReview123!', 4);
    const makeUser = (name: string, role: 'patient' | 'doctor' | 'super_admin', verificationStatus: string = role === 'doctor' ? 'verified' : 'not_applicable') => User.create({ name, email: `${name.toLowerCase().replace(/\W+/g, '.')}@care.test`, passwordHash, role, verificationStatus, isActive: true });
    const doctor = await makeUser('Dr Mira Shah', 'doctor'), specialist = await makeUser('Dr Aarav Patel', 'doctor'), outsider = await makeUser('Dr Unconnected', 'doctor'), pendingDoctor = await makeUser('Dr Pending', 'doctor', 'pending'), admin = await makeUser('Care Admin', 'super_admin');
    const patient = await makeUser('Anaya Demo', 'patient'), otherPatient = await makeUser('Other Patient', 'patient');
    patient.patientId = 'RC-990001'; await patient.save();
    otherPatient.patientId = 'RC-990002'; await otherPatient.save();
    await PatientProfile.create({ userId: patient._id, patientId: patient.patientId, dateOfBirth: '1980-06-15', gender: 'female', phone: 'Test fixture', diabetesHistory: 'Synthetic demo record' });
    await PatientProfile.create({ userId: otherPatient._id, patientId: otherPatient.patientId, dateOfBirth: '1985-01-01', gender: 'other', phone: 'Test fixture' });
    for (const d of [doctor, specialist]) await DoctorProfile.create({ userId: d._id, licenseNumber: `TEST-${d._id}`, medicalCouncil: 'Synthetic test council', specialization: 'Ophthalmology', hospital: 'Demo Eye Centre', yearsOfExperience: 8 });
    await Connection.create([{ doctorId: doctor._id, patientId: patient._id, status: 'accepted' }, { doctorId: specialist._id, patientId: patient._id, status: 'accepted' }]);
    const tokens = new Map([doctor, specialist, outsider, pendingDoctor, admin, patient, otherPatient].map(u => [String(u._id), signToken(String(u._id), u.role)]));
    async function request(user: any, path: string, method = 'GET', body?: any, expected = 200) {
      const headers: Record<string, string> = user ? { Authorization: `Bearer ${tokens.get(String(user._id))}` } : {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const json: any = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(json)}`); checks++;
      return json.data;
    }
    const createScan = (grade: number, status = 'approved', age = 0) => Screening.create({ patientId: patient._id, doctorId: doctor._id, image: { originalFilename: 'synthetic-fundus.png', mimeType: 'image/png', size: png.length }, aiResult: { ...prediction, predictedClass: grade, predictedLabel: ['No DR', 'Mild NPDR', 'Moderate NPDR', 'Severe NPDR', 'Proliferative DR'][grade] }, status, ...(status === 'approved' ? { review: { decision: 'approved', doctorNotes: 'Synthetic clinician review for testing only.', reviewedBy: doctor._id, reviewedAt: new Date() } } : {}), createdAt: new Date(Date.now() - age * 86400000) });
    const baseline = await createScan(1, 'approved', 90), latest = await createScan(2, 'approved', 1), pending = await createScan(4, 'pending_review'), rejected = await createScan(3, 'rejected');
    await ScanCapture.create({ screeningId: latest._id, bytes: png, mimeType: 'image/png', eye: 'left', quality: 'adequate' });
    const before = JSON.stringify((await Screening.findById(latest._id))!.toObject());
    await request(null, '/care/overview', 'GET', undefined, 401);
    await request(pendingDoctor, '/care/overview', 'GET', undefined, 403);
    await request(admin, '/care/overview', 'GET', undefined, 403);
    await request(patient, '/care/triage', 'GET', undefined, 403);
    await request(outsider, `/care/timeline?patientId=${patient._id}`, 'GET', undefined, 403);
    await request(doctor, '/care/timeline?patientId=bad', 'GET', undefined, 400);
    const timeline = await request(patient, '/care/timeline');
    check(timeline.screenings.length === 2 && timeline.screenings.every((s: any) => s.status === 'approved'), 'Patient comparison only exposes approved screenings');
    check(!JSON.stringify(timeline).includes('confidence') && !JSON.stringify(timeline).includes('classProbabilities'), 'Patient timeline excludes internal model metrics');
    check(timeline.screenings.find((s: any) => s.id === String(baseline._id)).hasImage === false, 'Legacy screening without archive remains readable');
    check(timeline.screenings.find((s: any) => s.id === String(latest._id)).hasImage, 'New archived scan is discoverable');
    const image = await fetch(`${base}/care/images/${latest._id}`, { headers: { Authorization: `Bearer ${tokens.get(String(patient._id))}` } });
    check(image.status === 200 && image.headers.get('cache-control')?.includes('no-store'), 'Approved image is authenticated and not publicly cached');
    check(Buffer.from(await image.arrayBuffer()).equals(png), 'Archived image round trips without modification');
    await request(otherPatient, `/care/images/${latest._id}`, 'GET', undefined, 404);
    await request(patient, `/care/images/${pending._id}`, 'GET', undefined, 404);
    await request(patient, `/care/images/${baseline._id}`, 'GET', undefined, 404);
    const assessment = { eye: 'left', quality: 'ungradable', priority: 'high', assessmentNote: 'Please recapture before interpretation.' };
    await request(patient, `/care/screenings/${pending._id}/assessment`, 'PATCH', assessment, 403);
    await request(outsider, `/care/screenings/${pending._id}/assessment`, 'PATCH', assessment, 404);
    await request(doctor, `/care/screenings/${pending._id}/assessment`, 'PATCH', { ...assessment, quality: 'invented' }, 400);
    await request(doctor, `/care/screenings/${pending._id}/assessment`, 'PATCH', assessment);
    const triage = await request(doctor, '/care/triage');
    check(triage.cases[0].id === String(pending._id) && triage.cases[0].priority === 'review_first', 'High priority and poor quality reach the top of the review queue');
    check(triage.cases[0].reasons.some((r: string) => r.includes('ungradable')), 'Triage explains image quality priority');
    const opts = await request(doctor, `/care/options?patientId=${patient._id}`);
    check(opts.doctors.length === 1 && opts.doctors[0]._id === String(specialist._id), 'Referral choices contain only connected verified specialists');
    const referralBody = { screeningId: String(latest._id), toDoctorId: String(specialist._id), reason: 'Request specialist assessment.' };
    await request(doctor, '/care/referrals', 'POST', { ...referralBody, screeningId: String(pending._id) }, 409);
    await request(doctor, '/care/referrals', 'POST', { ...referralBody, toDoctorId: String(outsider._id) }, 403);
    await request(patient, '/care/referrals', 'POST', referralBody, 403);
    const { referral } = await request(doctor, '/care/referrals', 'POST', referralBody, 201);
    await request(specialist, `/care/referrals/${referral._id}/screening`, 'GET', undefined, 404);
    await request(otherPatient, `/care/referrals/${referral._id}`, 'PATCH', { status: 'cancelled' }, 404);
    await request(doctor, `/care/referrals/${referral._id}`, 'PATCH', { status: 'accepted' }, 409);
    await request(specialist, `/care/referrals/${referral._id}`, 'PATCH', { status: 'accepted' });
    const referred = await request(specialist, `/care/referrals/${referral._id}/screening`);
    check(referred.screening.label === latest.aiResult.predictedLabel, 'Accepted referral shares only its approved findings');
    // Existing ownership rules stay unchanged, even after a referral is accepted.
    await request(specialist, `/screenings/${latest._id}`, 'GET', undefined, 403);
    const appointmentBody = { screeningId: String(latest._id), kind: 'follow_up', scheduledAt: new Date(Date.now() + 3600000).toISOString(), notes: 'Bring prior reports.', location: 'Demo Eye Centre' };
    await request(doctor, '/care/appointments', 'POST', { ...appointmentBody, scheduledAt: 'invalid' }, 400);
    await request(doctor, '/care/appointments', 'POST', { ...appointmentBody, scheduledAt: new Date(0).toISOString() }, 400);
    await request(patient, '/care/appointments', 'POST', appointmentBody, 403);
    const { appointment } = await request(doctor, '/care/appointments', 'POST', appointmentBody, 201);
    await request(otherPatient, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'confirmed' }, 404);
    await deliverCareReminders(); await deliverCareReminders();
    const upcomingCount = await CareNotification.countDocuments({ appointmentId: appointment._id, key: /:upcoming:/ });
    check(upcomingCount === 2, 'Reminder retries produce exactly one upcoming reminder per participant');
    await request(patient, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'confirmed' });
    await deliverCareReminders();
    check(await CareNotification.countDocuments({ appointmentId: appointment._id, key: /:upcoming:/ }) === upcomingCount, 'Confirmation does not duplicate delivered reminders');
    await request(patient, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'completed' }, 409);
    await request(doctor, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'completed' }, 409);
    await request(doctor, `/care/appointments/${appointment._id}`, 'PATCH', { scheduledAt: new Date(Date.now() + 7200000).toISOString() });
    check((await Appointment.findById(appointment._id))!.status === 'scheduled', 'Rescheduling resets patient confirmation');
    await request(patient, '/care/preferences', 'PUT', { remindersEnabled: false });
    await deliverCareReminders();
    check(await CareNotification.countDocuments({ userId: patient._id, appointmentId: appointment._id, key: /:1:upcoming:/ }) === 0, 'Account reminder opt-out is enforced server-side');
    await request(patient, '/care/preferences', 'PUT', { remindersEnabled: 'yes' }, 400);
    await request(patient, '/care/preferences', 'PUT', { remindersEnabled: true });
    await deliverCareReminders();
    await Appointment.updateOne({ _id: appointment._id }, { $set: { scheduledAt: new Date(Date.now() - 3600000) } });
    await deliverCareReminders(); await deliverCareReminders();
    check(await CareNotification.countDocuments({ appointmentId: appointment._id, key: /:overdue:/ }) === 2, 'Overdue reminders are delivered once, including after a missed worker run');
    await request(doctor, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'completed' });
    await request(patient, `/care/appointments/${appointment._id}`, 'PATCH', { status: 'cancelled' }, 409);
    const consultation = (await request(specialist, '/care/appointments', 'POST', { ...appointmentBody, referralId: referral._id, kind: 'consultation' }, 201)).appointment;
    await request(specialist, `/care/referrals/${referral._id}`, 'PATCH', { status: 'completed' }, 409);
    await request(patient, `/care/referrals/${referral._id}`, 'PATCH', { status: 'cancelled' });
    check((await Appointment.findById(consultation._id))!.status === 'cancelled', 'Cancelling a referral cancels its active consultation');
    await request(specialist, '/care/appointments', 'POST', { ...appointmentBody, referralId: referral._id, kind: 'consultation' }, 404);
    const completedReferral = (await request(doctor, '/care/referrals', 'POST', referralBody, 201)).referral;
    await request(specialist, `/care/referrals/${completedReferral._id}`, 'PATCH', { status: 'accepted' });
    await request(specialist, `/care/referrals/${completedReferral._id}`, 'PATCH', { status: 'completed' });
    await request(specialist, `/care/referrals/${completedReferral._id}`, 'PATCH', { status: 'declined' }, 409);
    check((await Referral.findById(completedReferral._id))!.history.length === 3, 'Completed referrals retain their full transition history');
    await request(specialist, `/care/referrals/${referral._id}`, 'PATCH', { status: 'accepted' }, 409);
    await request(specialist, `/care/referrals/${referral._id}/screening`, 'GET', undefined, 404);
    const ownNotifications = await request(patient, '/care/notifications');
    check(ownNotifications.notifications.length > 0 && ownNotifications.notifications.every((n: any) => n.userId === String(patient._id)), 'Inbox only returns the signed-in user’s updates');
    const doctorNotification = await CareNotification.findOne({ userId: doctor._id, readAt: { $exists: false } });
    if (doctorNotification) { await request(patient, '/care/notifications/read', 'PATCH', { id: String(doctorNotification._id) }); check(!(await CareNotification.findById(doctorNotification._id))?.readAt, 'Cannot mark another user’s notification read'); }
    await request(patient, '/care/notifications/read', 'PATCH', {});
    check((await request(patient, '/care/notifications')).unreadCount === 0, 'Mark all read persists to the account');
    check(JSON.stringify((await Screening.findById(latest._id))!.toObject()) === before, 'Care operations do not modify an existing screening or its AI result');
    const oldPatientList = await request(patient, '/patient/screenings');
    check(oldPatientList.screenings.length === 2, 'Existing patient report API still returns approved history');
    await request(patient, `/patient/screenings/${pending._id}`, 'GET', undefined, 404);
    await request(patient, `/patient/screenings/${rejected._id}`, 'GET', undefined, 404);
    await request(doctor, `/screenings/${pending._id}/review`, 'PATCH', { decision: 'approved', doctorNotes: 'Synthetic approval.' });
    await request(doctor, `/screenings/${pending._id}/review`, 'PATCH', { decision: 'rejected' }, 409);
    check((await request(doctor, '/care/triage')).cases.length === 0, 'Existing doctor review removes the case from new triage');
    // Exercise the unchanged multipart screening endpoint with deterministic mock inference.
    const form = new FormData(); form.append('patientId', String(patient._id)); form.append('file', new Blob([png], { type: 'image/png' }), 'new-scan.png');
    const createdResponse = await fetch(`${base}/screenings`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(String(doctor._id))}` }, body: form });
    const created = await createdResponse.json() as any;
    check(createdResponse.status === 201 && created.data.screening.status === 'pending_review', 'Existing screening creation still succeeds with the same response lifecycle');
    check(!!await ScanCapture.exists({ screeningId: created.data.screening.id, bytes: { $exists: true } }), 'New screenings archive image bytes separately');
    const originalCaptureCreate = ScanCapture.create;
    try {
      (ScanCapture as any).create = async () => { throw new Error('Simulated archive outage'); };
      const retryForm = new FormData(); retryForm.append('patientId', String(patient._id)); retryForm.append('file', new Blob([png], { type: 'image/png' }), 'archive-outage.png');
      const response = await fetch(`${base}/screenings`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(String(doctor._id))}` }, body: retryForm });
      const body: any = await response.json();
      check(response.status === 201 && !!await Screening.exists({ _id: body.data.screening.id }), 'Archive outage cannot fail an otherwise successful existing screening');
    } finally { ScanCapture.create = originalCaptureCreate; }
    check(imageMime(Buffer.from('<html>')) === null && imageMime(png) === 'image/png', 'Archive does not serve unsupported active content');
    check(reminderPhase(new Date(Date.now() + 2 * 86400000)) === null, 'No reminders sent outside the upcoming window');
    check(!canTransitionReferral('completed', 'accepted', 'recipient'), 'Terminal referral states cannot reopen');
    check(rankScreening({ aiResult: { predictedClass: 0, confidence: 0.99 }, createdAt: new Date() }, { quality: 'ungradable' }).score > rankScreening({ aiResult: { predictedClass: 4, confidence: 0.99 }, createdAt: new Date() }, { quality: 'adequate' }).score, 'Ungradable images remain visible ahead of routine grading');
    console.log(`\n${checks} checks passed. Isolated database only; inference was mocked.`);
    if (process.argv.includes('--serve')) {
      // Restore useful synthetic examples after destructive lifecycle checks.
      await createScan(3, 'pending_review', 3);
      await request(doctor, '/care/appointments', 'POST', { ...appointmentBody, scheduledAt: new Date(Date.now() + 4 * 3600000).toISOString() }, 201);
      await request(doctor, '/care/referrals', 'POST', referralBody, 201);
      console.log('Synthetic UI review API: http://127.0.0.1:5101/api');
      console.log('Demo doctor: dr.mira.shah@care.test | Demo patient: anaya.demo@care.test | Test-only password: CareReview123!');
      process.once('SIGINT', () => { void cleanup().then(() => process.exit(0)); });
      return;
    }
  } catch (err) { await cleanup(); throw err; }
  await cleanup();
}
void main().catch(err => { console.error(err); process.exitCode = 1; });
