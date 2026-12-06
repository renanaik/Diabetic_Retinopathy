import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ArrowUpRight, Bell, CheckCircle2, Route, RefreshCw, Clock3 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { careApi, dateTime, personId } from './api';

function localDateTime(value: string) {
  const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function CareWorkspace({ doctor = false }: { doctor?: boolean }) {
  const { token, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'appointments';
  const setTab = (value: string) => setParams({ tab: value });
  const [data, setData] = useState<{ appointments: any[]; referrals: any[] }>({ appointments: [], referrals: [] });
  const [notifications, setNotifications] = useState<any[]>([]), [remindersEnabled, setRemindersEnabled] = useState(true);
  const [error, setError] = useState(''), [success, setSuccess] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [patients, setPatients] = useState<any[]>([]), [patientId, setPatientId] = useState(params.get('patientId') || '');
  const [options, setOptions] = useState<any>({ doctors: [], screenings: [], incoming: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [formOpen, setFormOpen] = useState<'appointment' | 'referral' | null>(params.get('screeningId') ? 'appointment' : null);
  const [screeningId, setScreeningId] = useState(''), [toDoctorId, setToDoctorId] = useState(''), [referralId, setReferralId] = useState('');
  const [kind, setKind] = useState('follow_up'), [location, setLocation] = useState(''), [notes, setNotes] = useState('');
  const [optionsEpoch, setOptionsEpoch] = useState(0);
  const [rescheduling, setRescheduling] = useState(''), [newDate, setNewDate] = useState('');
  const [referralDetail, setReferralDetail] = useState<any>(null);
  useEffect(() => {
    const controller = new AbortController(); if (revision === 0) setLoading(true); setError('');
    Promise.all([careApi(token, '/overview', { signal: controller.signal }), careApi(token, '/notifications', { signal: controller.signal })]).then(([overview, inbox]) => {
      setData(overview); setNotifications(inbox.notifications); setRemindersEnabled(inbox.remindersEnabled);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, revision]);
  useEffect(() => {
    if (!doctor) return;
    const controller = new AbortController();
    fetch('/api/connections/my-patients', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }).then(async r => { const b = await r.json(); if (!r.ok) throw new Error(b.message); return b; }).then(b => setPatients(b.data.patients.map((p: any) => p.patient).filter(Boolean))).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [doctor, token]);
  useEffect(() => {
    setOptions({ doctors: [], screenings: [], incoming: [] }); setScreeningId(''); setToDoctorId(''); setReferralId('');
    if (!patientId || !doctor) return;
    const controller = new AbortController(); setOptionsLoading(true);
    careApi(token, `/options?patientId=${patientId}`, { signal: controller.signal }).then(data => {
      setOptions(data);
      const incoming = data.incoming.find((r: any) => r._id === params.get('referralId'));
      if (incoming) { setReferralId(incoming._id); setScreeningId(personId(incoming.screeningId)); setKind('consultation'); }
      else if (data.screenings.some((s: any) => s._id === params.get('screeningId'))) setScreeningId(params.get('screeningId')!);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setOptionsLoading(false); });
    return () => controller.abort();
  }, [patientId, doctor, token, optionsEpoch]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') setRevision(v => v + 1); }, 60000);
    return () => window.clearInterval(timer);
  }, []);
  const mutate = async (path: string, body: any, message: string, method = 'PATCH') => {
    setBusy(true); setError(''); setSuccess('');
    try {
      await careApi(token, path, { method, body: JSON.stringify(body) });
      setSuccess(message); setRevision(v => v + 1); setOptionsEpoch(v => v + 1); window.dispatchEvent(new Event('care-notifications-changed')); return true;
    } catch (err) { setError((err as Error).message); return false; } finally { setBusy(false); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const date = new Date(String(new FormData(e.currentTarget as HTMLFormElement).get('scheduledAt') || ''));
    if (formOpen !== 'referral' && !Number.isFinite(date.getTime())) { setError('Choose a valid appointment date and time.'); return; }
    const body = formOpen === 'referral' ? { screeningId, toDoctorId, reason: notes } : { screeningId, referralId: referralId || undefined, kind, scheduledAt: date.toISOString(), location, notes };
    if (await mutate(formOpen === 'referral' ? '/referrals' : '/appointments', body, formOpen === 'referral' ? 'Referral sent to the specialist.' : 'Appointment scheduled. The patient can now confirm it.', 'POST')) { setFormOpen(null); setNotes(''); setLocation(''); }
  };
  const active = data.appointments.filter(a => ['scheduled', 'confirmed'].includes(a.status));
  const overdue = active.filter(a => new Date(a.scheduledAt).getTime() < Date.now());
  const pending = data.referrals.filter(r => r.status === 'pending');
  const unread = notifications.filter(n => !n.readAt).length;
  return <div className="care-workspace">
    <header className="care-hero"><div><p className="care-eyebrow">{doctor ? 'Clinical workspace / continuity of care' : 'Your health / next steps'}</p><h1>{doctor ? 'Care that keeps moving.' : 'Your next step, in one place.'}</h1><p>{doctor ? 'Coordinate specialist referrals, plan consultations, and keep every follow-up visible.' : 'Track your referrals, confirm appointments, and stay connected to your care team.'}</p></div><div className="care-hero-icon"><Route size={42} /></div></header>
    <div className="care-metrics"><div className="care-metric"><span>Active appointments</span><strong>{active.length}</strong></div><div className="care-metric"><span>Need follow-up</span><strong>{overdue.length}</strong></div><div className="care-metric"><span>Pending referrals</span><strong>{pending.length}</strong></div><div className="care-metric"><span>Unread updates</span><strong>{unread}</strong></div></div>
    {error && <div className="care-error" role="alert">{error}</div>}{success && <div className="care-success" role="status">{success}</div>}
    <div className="care-tabs" role="tablist" aria-label="Care workspace"><button role="tab" aria-selected={tab === 'appointments'} onClick={() => setTab('appointments')}><CalendarDays size={16} /> Appointments</button><button role="tab" aria-selected={tab === 'referrals'} onClick={() => setTab('referrals')}><Route size={16} /> Referrals</button><button role="tab" aria-selected={tab === 'notifications'} onClick={() => setTab('notifications')}><Bell size={16} /> Updates {unread > 0 && <span className="care-unread">{unread}</span>}</button></div>
    {doctor && tab !== 'notifications' && <div className="care-create-bar"><p>{tab === 'referrals' ? 'Give a connected specialist the context they need.' : 'Choose the follow-up interval appropriate for your patient.'}</p><button className="care-button" onClick={() => { setNotes(''); setFormOpen(tab === 'referrals' ? 'referral' : 'appointment'); }}>{tab === 'referrals' ? 'Create referral' : 'Schedule appointment'} <ArrowUpRight size={15} /></button></div>}
    {formOpen && doctor && <section className="care-panel"><div className="care-section-heading"><div><p className="care-eyebrow">Plan the next step</p><h2>{formOpen === 'referral' ? 'New specialist referral' : 'New care appointment'}</h2></div><button className="care-button secondary" onClick={() => setFormOpen(null)}>Close</button></div>
      <form onSubmit={submit} className="care-form"><div className="care-form-grid"><label>Connected patient<select required value={patientId} onChange={e => setPatientId(e.target.value)}><option value="">Select patient</option>{patients.map(p => <option value={p.id} key={p.id}>{p.name} · {p.patientId}</option>)}</select></label>
        {formOpen === 'appointment' && <label>Visit type<select value={kind} onChange={e => setKind(e.target.value)}><option value="follow_up">Follow-up examination</option><option value="consultation">Specialist consultation</option></select></label>}
      </div>
      {optionsLoading && <p role="status">Loading approved screenings and connected specialists…</p>}
      <label>Approved screening<select required disabled={optionsLoading || !patientId} value={referralId ? `ref:${referralId}` : screeningId} onChange={e => { if (e.target.value.startsWith('ref:')) { const r = options.incoming.find((i: any) => i._id === e.target.value.slice(4)); setReferralId(r._id); setScreeningId(personId(r.screeningId)); setKind('consultation'); } else { setReferralId(''); setScreeningId(e.target.value); } }}><option value="">Select screening</option>{options.screenings.map((s: any) => <option key={s._id} value={s._id}>{dateTime(s.createdAt)} · {s.aiResult.predictedLabel}</option>)}{formOpen === 'appointment' && options.incoming.map((r: any) => <option key={r._id} value={`ref:${r._id}`}>Accepted referral · {r.screeningId?.aiResult?.predictedLabel || 'Approved screening'}</option>)}</select></label>
      {patientId && !optionsLoading && !options.screenings.length && !options.incoming.length && <p className="care-note">Approve a screening before planning care. Accepted incoming referrals can also be used for consultations.</p>}
      {formOpen === 'referral' ? <><label>Receiving specialist<select required value={toDoctorId} disabled={!patientId || optionsLoading} onChange={e => setToDoctorId(e.target.value)}><option value="">Select specialist</option>{options.doctors.map((d: any) => <option key={d._id} value={d._id}>{d.name}</option>)}</select></label><p className="care-footnote">Only verified doctors already connected to this patient are available. The patient can connect with another specialist through Find Doctors.</p></> : <div className="care-form-grid"><label>Date and time · {Intl.DateTimeFormat().resolvedOptions().timeZone}<input required type="datetime-local" name="scheduledAt" min={localDateTime(new Date().toISOString())} /></label><label>Clinic / consultation location<input maxLength={300} value={location} onChange={e => setLocation(e.target.value)} placeholder="Clinic name, room or consultation details" /></label></div>}
      <label>{formOpen === 'referral' ? 'Reason for referral' : 'Patient instructions'}<textarea required={formOpen === 'referral'} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} placeholder={formOpen === 'referral' ? 'Clinical context and reason for specialist review' : 'Preparation, follow-up instructions, or what to bring'} /></label>
      <button className="care-button" disabled={busy || optionsLoading || !screeningId}>{busy ? 'Saving…' : formOpen === 'referral' ? 'Send referral' : 'Schedule appointment'}</button></form>
    </section>}
    <section className="care-panel" role="tabpanel" aria-label={tab}><div className="care-section-heading"><div><h2>{tab === 'appointments' ? 'Appointments & follow-ups' : tab === 'referrals' ? 'Specialist referrals' : 'Your care updates'}</h2><p>{tab === 'notifications' ? 'Persistent in-app delivery, even when you were away.' : 'Every change stays recorded in the care timeline.'}</p></div><button className="care-button secondary" onClick={() => setRevision(v => v + 1)}><RefreshCw size={15} /> Refresh</button></div>
      {loading ? <p className="care-empty" role="status">Updating care workspace…</p> : tab === 'appointments' ? <>
        {!data.appointments.length && <div className="care-empty"><CalendarDays /><h3>Your next chapter starts here</h3><p>{doctor ? 'Schedule a follow-up from a doctor-approved screening.' : 'Appointments scheduled by your doctor will appear here.'}</p></div>}
        <div className="care-visit-list">{data.appointments.map(a => { const open = ['scheduled', 'confirmed'].includes(a.status); const late = open && new Date(a.scheduledAt).getTime() < Date.now(); const d = new Date(a.scheduledAt); return <article key={a._id} className={`care-visit ${late ? 'care-visit-overdue' : ''}`}>
          <div className="care-date-tile"><span>{d.toLocaleDateString(undefined, { month: 'short' })}</span><strong>{d.getDate()}</strong><span>{d.getFullYear()}</span></div><div className="care-visit-body"><div className="care-row"><h3>{a.kind === 'follow_up' ? 'Follow-up examination' : 'Specialist consultation'}</h3><span className={`care-pill ${late ? 'priority-review_first' : ''}`}>{late ? 'Needs follow-up' : a.status}</span></div><p><strong>{doctor ? a.patientId?.name : a.doctorId?.name}</strong> · {dateTime(a.scheduledAt)}</p>{a.location && <p>{a.location}</p>}{a.notes && <p className="care-note">{a.notes}</p>}
          <div className="care-actions">{!doctor && a.status === 'scheduled' && <button disabled={busy} className="care-button" onClick={() => void mutate(`/appointments/${a._id}`, { status: 'confirmed' }, 'Appointment confirmed.')}>Confirm attendance</button>}{doctor && open && <><button disabled={busy || new Date(a.scheduledAt).getTime() > Date.now()} className="care-button" title="Available after the appointment time" onClick={() => void mutate(`/appointments/${a._id}`, { status: 'completed' }, 'Visit marked completed.')}>Complete visit</button><button className="care-button secondary" onClick={() => { setRescheduling(a._id); setNewDate(localDateTime(a.scheduledAt)); }}>Reschedule</button></>}{open && <button disabled={busy} className="care-button subtle" onClick={() => void mutate(`/appointments/${a._id}`, { status: 'cancelled' }, 'Appointment cancelled.')}>Cancel appointment</button>}</div>
          {rescheduling === a._id && <form className="care-inline-form" onSubmit={async e => { e.preventDefault(); const date = new Date(String(new FormData(e.currentTarget).get('scheduledAt') || '')); if (!Number.isFinite(date.getTime())) { setError('Choose a valid appointment date and time.'); return; } if (await mutate(`/appointments/${a._id}`, { scheduledAt: date.toISOString() }, 'Appointment rescheduled; patient confirmation is needed again.')) setRescheduling(''); }}><label>New appointment time<input required type="datetime-local" name="scheduledAt" defaultValue={newDate} min={localDateTime(new Date().toISOString())} /></label><button disabled={busy} className="care-button">Save new time</button><button type="button" className="care-button secondary" onClick={() => setRescheduling('')}>Keep current time</button></form>}
          <details><summary>Appointment timeline</summary><ol className="care-timeline">{a.history.map((h: any, i: number) => <li key={i}><strong>{h.status}</strong><span>{dateTime(h.at)}</span>{h.note && <p>{h.note}</p>}</li>)}</ol></details></div>
        </article>; })}</div>
      </> : tab === 'referrals' ? <>
        {!data.referrals.length && <div className="care-empty"><Route /><h3>No referrals yet</h3><p>Specialist referrals will stay visible from request to completion.</p></div>}
        {data.referrals.map(r => { const recipient = doctor && personId(r.toDoctorId) === user?.id; const activeReferral = ['pending', 'accepted'].includes(r.status); return <article key={r._id} className="care-referral"><div className="care-row"><div><p className="care-eyebrow">{doctor ? r.patientId?.name : 'Your specialist referral'}</p><h3>{r.fromDoctorId?.name} <span className="care-muted">→</span> {r.toDoctorId?.name}</h3></div><span className="care-pill">{r.status}</span></div><p className="care-note">{r.reason}</p><div className="care-actions">{recipient && r.status === 'pending' && <><button disabled={busy} className="care-button" onClick={() => void mutate(`/referrals/${r._id}`, { status: 'accepted' }, 'Referral accepted. You can now review the approved screening and schedule a consultation.')}>Accept referral</button><button disabled={busy} className="care-button secondary" onClick={() => void mutate(`/referrals/${r._id}`, { status: 'declined' }, 'Referral declined.')}>Decline</button></>}{recipient && ['accepted', 'completed'].includes(r.status) && <button className="care-button secondary" onClick={async () => { try { const detail = await careApi(token, `/referrals/${r._id}/screening`); setReferralDetail({ ...detail.screening, referralId: r._id }); } catch (err) { setError((err as Error).message); } }}>View approved findings</button>}{recipient && r.status === 'accepted' && <><button className="care-button secondary" onClick={() => { setParams({ tab: 'appointments', patientId: personId(r.patientId), screeningId: personId(r.screeningId), referralId: r._id }); setPatientId(personId(r.patientId)); setFormOpen('appointment'); setKind('consultation'); setReferralId(r._id); setScreeningId(personId(r.screeningId)); setOptionsEpoch(v => v + 1); }}>Plan consultation</button><button disabled={busy} className="care-button" onClick={() => void mutate(`/referrals/${r._id}`, { status: 'completed' }, 'Referral completed.')}>Complete referral</button></>}{activeReferral && (!doctor || !recipient) && <button disabled={busy} className="care-button subtle" onClick={() => void mutate(`/referrals/${r._id}`, { status: 'cancelled' }, 'Referral cancelled.')}>Cancel referral</button>}</div>
        {referralDetail?.referralId === r._id && <div className="care-note"><strong>{referralDetail.label}</strong><p>{dateTime(referralDetail.createdAt)}</p><p>{referralDetail.review?.doctorNotes || 'No additional review notes.'}</p><button className="care-button subtle" onClick={() => setReferralDetail(null)}>Close findings</button></div>}
        <details><summary>Referral timeline</summary><ol className="care-timeline">{r.history.map((h: any, i: number) => <li key={i}><strong>{h.status}</strong><span>{dateTime(h.at)}</span>{h.note && <p>{h.note}</p>}</li>)}</ol></details></article>; })}
      </> : <>
        <div className="care-reminder-setting"><div><h3><Bell size={17} /> Appointment reminders</h3><p>Deliver one reminder within 24 hours before a visit, and one if it becomes overdue. Updates stay in your inbox.</p></div><label className="care-check"><input type="checkbox" checked={remindersEnabled} disabled={busy} onChange={e => void mutate('/preferences', { remindersEnabled: e.target.checked }, 'Reminder preference saved to your account.', 'PUT')} /> Enabled</label></div>
        <div className="care-actions"><button disabled={busy || unread === 0} className="care-button secondary" onClick={() => void mutate('/notifications/read', {}, 'All updates marked read.')}><CheckCircle2 size={15} /> Mark all read</button></div>
        {!notifications.length && <div className="care-empty"><Bell /><h3>All quiet for now</h3><p>Your care team’s updates and appointment reminders will appear here.</p></div>}
        {notifications.map(n => <article key={n._id} className={`care-update ${!n.readAt ? 'unread' : ''}`}><div className="care-update-icon"><Clock3 size={18} /></div><div><h3>{n.title}</h3><p>{n.message}</p><small>{dateTime(n.createdAt)}</small></div>{!n.readAt && <button disabled={busy} className="care-button subtle" onClick={() => void mutate('/notifications/read', { id: n._id }, 'Update marked read.')}>Mark read</button>}</article>)}
      </>}
    </section>
    {!doctor && <p className="care-footnote">Need another specialist? <Link to="/patient/doctors">Find a doctor</Link> and establish a connection before your doctor creates a referral.</p>}
  </div>;
}
