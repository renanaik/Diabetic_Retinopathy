// Workflow ordering only. These scores do not prescribe treatment or a clinical deadline.
export function rankScreening(
  screening: { aiResult: { predictedClass: number; confidence: number }; createdAt: Date | string },
  assessment?: { quality?: string; priority?: string },
  now = new Date(),
) {
  const reasons: string[] = [];
  let score = screening.aiResult.predictedClass * 20;
  if (screening.aiResult.predictedClass >= 2) reasons.push('Model marked referable');
  if (assessment?.quality === 'ungradable') { score += 120; reasons.push('Clinician marked image ungradable: consider recapture'); }
  if (assessment?.quality === 'limited') { score += 40; reasons.push('Clinician marked image quality limited'); }
  if (!assessment || assessment.quality === 'unassessed') reasons.push('Image quality not yet assessed');
  if (screening.aiResult.confidence < 0.6) { score += 35; reasons.push('Model confidence below workflow threshold (60%)'); }
  const ageHours = Math.max(0, (now.getTime() - new Date(screening.createdAt).getTime()) / 3600000);
  score += Math.min(30, Math.floor(ageHours / 24));
  if (ageHours >= 48) reasons.push('Waiting more than 48 hours');
  if (assessment?.priority === 'high') { score += 200; reasons.unshift('Doctor requested high-priority review'); }
  if (assessment?.priority === 'routine') reasons.unshift('Doctor marked routine; safety signals remain visible');
  if (!reasons.length) reasons.push('Routine review');
  return { score, priority: score >= 100 ? 'review_first' : score >= 40 ? 'prioritized' : 'routine', reasons };
}

export function canTransitionReferral(status: string, next: string, actor: 'sender' | 'recipient' | 'patient') {
  if (actor === 'recipient') return (status === 'pending' && ['accepted', 'declined'].includes(next)) || (status === 'accepted' && next === 'completed');
  return ['pending', 'accepted'].includes(status) && next === 'cancelled';
}

export function canTransitionAppointment(status: string, next: string, patient: boolean) {
  if (!['scheduled', 'confirmed'].includes(status)) return false;
  return next === 'cancelled' || (patient ? status === 'scheduled' && next === 'confirmed' : next === 'completed');
}

export function reminderPhase(scheduledAt: Date, now = new Date()): 'upcoming' | 'overdue' | null {
  const delta = scheduledAt.getTime() - now.getTime();
  return delta < 0 ? 'overdue' : delta <= 86400000 ? 'upcoming' : null;
}

export function imageMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
