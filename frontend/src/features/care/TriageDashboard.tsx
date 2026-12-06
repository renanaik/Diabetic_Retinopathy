import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowUpRight, CheckCircle2, Filter, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { careApi, dateTime } from './api';
import { AssessmentEditor } from './AssessmentEditor';

export function TriageDashboard() {
  const { token } = useAuth();
  const [cases, setCases] = useState<any[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'), [query, setQuery] = useState(''), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    careApi(token, '/triage', { signal: controller.signal }).then(d => setCases(d.cases)).catch(err => { if (!controller.signal.aborted) setError(err.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, revision]);
  const visible = cases.filter(c => (filter === 'all' || c.priority === filter) && `${c.patient?.name} ${c.patient?.patientId}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="care-workspace">
    <header className="care-hero"><div><p className="care-eyebrow">Clinical workspace / review queue</p><h1>Every case. A clear next step.</h1><p>A prioritized view of screenings waiting for your review, with the reasons behind every position.</p></div><div className="care-hero-icon"><Activity size={42} /></div></header>
    <div className="care-metrics">{[{ label: 'Waiting for review', value: cases.length }, { label: 'Review first', value: cases.filter(c => c.priority === 'review_first').length }, { label: 'Quality needs attention', value: cases.filter(c => ['limited', 'ungradable'].includes(c.assessment?.quality)).length }, { label: 'Quality not assessed', value: cases.filter(c => !c.assessment || c.assessment.quality === 'unassessed').length }].map(m => <div className="care-metric" key={m.label}><span>{m.label}</span><strong>{m.value}</strong></div>)}</div>
    <section className="care-panel"><div className="care-section-heading"><div><h2><Filter size={20} /> Your review queue</h2><p>Highest workflow score first. Older cases break ties.</p></div><button className="care-button secondary" onClick={() => setRevision(v => v + 1)}><RefreshCw size={15} /> Refresh</button></div>
      <div className="care-toolbar"><label>Find a patient<input value={query} onChange={e => setQuery(e.target.value)} placeholder="Name or patient ID" /></label><label>Priority<select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All priorities</option><option value="review_first">Review first</option><option value="prioritized">Prioritized</option><option value="routine">Routine</option></select></label></div>
      {error && <p className="care-error" role="alert">{error}</p>}{loading ? <p className="care-empty" role="status">Loading review queue…</p> : !visible.length && !error ? <div className="care-empty"><CheckCircle2 /><h3>{cases.length ? 'No matching cases' : 'Your review queue is clear'}</h3><p>New screenings will appear here after analysis.</p></div> : <div className="care-case-list">{visible.map((c, index) => <article className="care-case" key={c.id}>
        <div className="care-case-top"><span className="care-rank">{index + 1}</span><div className="care-case-person"><h3>{c.patient?.name || 'Patient'}</h3><p>{c.patient?.patientId} · {dateTime(c.createdAt)}</p></div><span className={`care-pill priority-${c.priority}`}>{c.priority.replace('_', ' ')}</span></div>
        <div className="care-case-findings"><span className={`care-stage stage-${c.grade}`}>Stage {c.grade}</span><strong>{c.label}</strong><span>Confidence {(c.confidence * 100).toFixed(1)}%</span></div>
        <div className="care-reasons">{c.reasons.map((reason: string) => <span key={reason}>{reason}</span>)}</div>
        <div className="care-actions"><Link className="care-button" to={`/doctor/results?screeningId=${c.id}`}>Review screening <ArrowUpRight size={15} /></Link><Link className="care-button secondary" to={`/doctor/progress?patientId=${c.patient?._id || ''}`}>Compare scans</Link></div>
        <details><summary>Assess quality or adjust priority</summary><AssessmentEditor key={c.id + revision} screeningId={c.id} initial={c.assessment} onSaved={() => setRevision(v => v + 1)} /></details>
      </article>)}</div>}
    </section>
    <details className="care-panel care-method"><summary>How the queue is ordered</summary><p>Model grade contributes 20 points per stage. Limited quality adds 40, ungradable quality 120, confidence below 60% adds 35, and doctor-marked high priority adds 200. Waiting adds one point per day, capped at 30. A routine marker does not suppress other signals.</p><p>These are transparent prototype workflow rules, not clinically validated urgency thresholds. Quality is assessed by a doctor, not automatically inferred. No treatment deadline is calculated.</p></details>
  </div>;
}
