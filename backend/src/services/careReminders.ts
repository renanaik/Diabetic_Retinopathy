import { Appointment, CareNotification, CarePreference } from '../models/Care';
import { reminderPhase } from './careRules';
import { logger } from '../utils/logger';

export async function notify(userId: string, key: string, title: string, message: string, href: string, appointmentId?: string) {
  // Upsert plus a unique key makes retries, polling and multiple server processes idempotent.
  try {
    await CareNotification.init();
    await CareNotification.updateOne({ key }, { $setOnInsert: { userId, key, title, message, href, appointmentId } }, { upsert: true });
  } catch (err: any) { if (err.code !== 11000) throw err; }
}

let running = false;
export async function deliverCareReminders(now = new Date()) {
  if (running) return;
  running = true;
  try {
    const cursor = Appointment.find({ status: { $in: ['scheduled', 'confirmed'] }, scheduledAt: { $lte: new Date(now.getTime() + 86400000) } }).cursor();
    for await (const appointment of cursor) {
      const phase = reminderPhase(appointment.scheduledAt, now);
      if (!phase) continue;
      for (const [userId, role] of [[String(appointment.patientId), 'patient'], [String(appointment.doctorId), 'doctor']]) {
        const pref = await CarePreference.findOne({ userId });
        if (pref?.remindersEnabled === false) continue;
        // Recheck lifecycle so cancelled/completed appointments are not revived by the worker.
        if (!await Appointment.exists({ _id: appointment._id, version: appointment.version, status: { $in: ['scheduled', 'confirmed'] } })) continue;
        const key = `appointment:${appointment._id}:${appointment.scheduleVersion}:${phase}:${userId}`;
        await notify(userId, key,
          phase === 'overdue' ? 'Follow-up needs attention' : 'Upcoming care appointment',
          `${appointment.kind === 'follow_up' ? 'Follow-up' : 'Consultation'} ${phase === 'overdue' ? 'was scheduled for' : 'is scheduled for'} ${appointment.scheduledAt.toISOString()}. Open your care plan for details.`,
          `/${role}/care`, String(appointment._id));
        if (!await Appointment.exists({ _id: appointment._id, version: appointment.version, status: { $in: ['scheduled', 'confirmed'] } })) {
          await CareNotification.updateOne({ key }, { $set: { readAt: new Date() } });
        }
      }
    }
  } finally { running = false; }
}

export function startCareReminderWorker() {
  const tick = () => { void deliverCareReminders().catch(err => logger.warn('Care reminder delivery will retry:', err.message)); };
  tick();
  const timer = setInterval(tick, 60000);
  timer.unref();
  return timer;
}
