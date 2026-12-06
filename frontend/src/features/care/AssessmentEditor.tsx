import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Assessment, defaultAssessment, careApi } from './api';

export function AssessmentEditor({ screeningId, initial, onSaved }: { screeningId: string; initial?: Partial<Assessment> | null; onSaved: () => void }) {
  const { token } = useAuth();
  const [value, setValue] = useState<Assessment>({ ...defaultAssessment, ...initial });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const field = (key: keyof Assessment, next: string) => setValue(v => ({ ...v, [key]: next }));
  return <form className="care-assessment" onSubmit={async e => {
    e.preventDefault(); setSaving(true); setError('');
    try { await careApi(token, `/screenings/${screeningId}/assessment`, { method: 'PATCH', body: JSON.stringify(value) }); onSaved(); }
    catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }}>
    <div className="care-form-grid">
      <label>Eye<select value={value.eye} onChange={e => field('eye', e.target.value)}><option value="unknown">Not recorded</option><option value="left">Left eye</option><option value="right">Right eye</option></select></label>
      <label>Clinician image assessment<select value={value.quality} onChange={e => field('quality', e.target.value)}><option value="unassessed">Not assessed</option><option value="adequate">Adequate</option><option value="limited">Limited quality</option><option value="ungradable">Ungradable / recapture</option></select></label>
      <label>Review priority<select value={value.priority} onChange={e => field('priority', e.target.value)}><option value="automatic">Workflow ranking</option><option value="high">Doctor marked high</option><option value="routine">Doctor marked routine</option></select></label>
    </div>
    <label>Assessment notes<textarea maxLength={2000} value={value.assessmentNote} onChange={e => field('assessmentNote', e.target.value)} placeholder="Image limitations, eye identification, or reason for priority" /></label>
    {error && <p className="care-error" role="alert">{error}</p>}
    <button className="care-button" disabled={saving}>{saving ? 'Saving…' : 'Save assessment'}</button>
  </form>;
}
