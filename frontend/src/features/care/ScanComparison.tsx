import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, ImageOff, ZoomIn, TrendingUp } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { careApi, dateTime, stageNames, Assessment } from './api';
import { AssessmentEditor } from './AssessmentEditor';

interface Scan { id: string; createdAt: string; grade: number; label: string; filename: string; status: string; hasImage: boolean; assessment: Assessment | null; review: { doctorNotes: string } | null }

function ArchivedImage({ scan, zoom }: { scan?: Scan; zoom: number }) {
  const { token } = useAuth();
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setUrl(''); setError('');
    if (!scan?.hasImage) return;
    const controller = new AbortController(); let objectUrl = '';
    fetch(`/api/care/images/${scan.id}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error('This archived image could not be loaded.'); return response.blob(); })
      .then(blob => { if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); } })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [scan?.id, scan?.hasImage, token]);
  if (!scan) return <div className="care-image-empty"><ArrowLeftRight /><p>Select a screening to compare</p></div>;
  if (!scan.hasImage) return <div className="care-image-empty"><ImageOff /><strong>Image not archived</strong><p>This earlier screening retains its results. Images are archived for new screenings.</p></div>;
  if (error) return <div className="care-image-empty" role="alert">{error}</div>;
  return <div className="care-image-pan">{url ? <img src={url} style={{ transform: `scale(${zoom})` }} alt={`${scan.assessment?.eye || 'Unspecified'} eye fundus from ${dateTime(scan.createdAt)}`} /> : <span role="status">Loading scan…</span>}</div>;
}

export function ScanComparison({ doctor = false }: { doctor?: boolean }) {
  const { token } = useAuth();
  const [params] = useSearchParams();
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [patientId, setPatientId] = useState('');
  const [scans, setScans] = useState<Scan[]>([]);
  const [eye, setEye] = useState('all');
  const [leftId, setLeftId] = useState(''), [rightId, setRightId] = useState('');
  const [zoom, setZoom] = useState(1), [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    if (!doctor) return;
    const controller = new AbortController();
    fetch('/api/connections/my-patients', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }).then(async r => { const b = await r.json(); if (!r.ok) throw new Error(b.message); return b; }).then(b => {
      const list = b.data.patients.map((p: any) => p.patient).filter(Boolean); setPatients(list); setPatientId(list.some((p: any) => p.id === params.get('patientId')) ? params.get('patientId')! : list[0]?.id || '');
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [doctor, token]);
  useEffect(() => {
    setScans([]); setLeftId(''); setRightId(''); setError('');
    if (doctor && !patientId) return;
    const controller = new AbortController(); setLoading(true);
    careApi<{ screenings: Scan[] }>(token, `/timeline${doctor ? `?patientId=${patientId}` : ''}`, { signal: controller.signal })
      .then(data => setScans(data.screenings))
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [doctor, patientId, token, revision]);
  const filtered = scans.filter(s => eye === 'all' || (s.assessment?.eye || 'unknown') === eye);
  useEffect(() => {
    setLeftId(current => filtered.some(s => s.id === current) ? current : filtered[0]?.id || '');
    setRightId(current => filtered.some(s => s.id === current) ? current : filtered.length > 1 ? filtered[filtered.length - 1].id : '');
  }, [scans, eye]);
  const left = filtered.find(s => s.id === leftId), right = filtered.find(s => s.id === rightId);
  const sameEye = left?.assessment?.eye && left.assessment.eye !== 'unknown' && left.assessment.eye === right?.assessment?.eye;
  const comparable = left && right && left.id !== right.id && sameEye && left.status === 'approved' && right.status === 'approved';
  const delta = comparable ? right.grade - left.grade : null;
  const reversed = left && right && new Date(left.createdAt) > new Date(right.createdAt);
  return <section className="care-panel care-comparison">
    <div className="care-section-heading"><div><p className="care-eyebrow">Longitudinal view</p><h2><ArrowLeftRight size={21} /> Retinal scan comparison</h2><p>Inspect images together, then read their reviewed findings.</p></div><span className="care-pill">{scans.length} screening{scans.length !== 1 ? 's' : ''}</span></div>
    <div className="care-toolbar">
      {doctor && <label>Connected patient<select value={patientId} onChange={e => setPatientId(e.target.value)}><option value="">Select a patient</option>{patients.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label>Eye filter<select value={eye} onChange={e => setEye(e.target.value)}><option value="all">All recorded eyes</option><option value="left">Left eye</option><option value="right">Right eye</option><option value="unknown">Not recorded</option></select></label>
      <label className="care-zoom"><span><ZoomIn size={15} /> Synchronized zoom · {zoom.toFixed(1)}×</span><input aria-label="Synchronized scan zoom" type="range" min="1" max="3" step="0.1" value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
    </div>
    {error && <div className="care-error" role="alert">{error}<button className="care-button secondary" onClick={() => setRevision(v => v + 1)}>Retry</button></div>}
    {loading ? <p role="status" className="care-empty">Loading screening history…</p> : !filtered.length ? <div className="care-empty"><TrendingUp /><h3>No scans in this view yet</h3><p>{doctor ? 'Choose a connected patient, or create their first screening.' : 'Doctor-approved screenings will appear here.'}</p>{doctor && <Link className="care-button" to="/doctor/new-screening">New screening</Link>}</div> : <>
      {doctor && <ReviewedTrend scans={filtered} />}
      <div className="care-compare-grid">{[{ label: 'Baseline scan', scan: left, value: leftId, change: setLeftId }, { label: 'Comparison scan', scan: right, value: rightId, change: setRightId }].map(side => <article className="care-scan" key={side.label}>
        <label>{side.label}<select aria-label={side.label} value={side.value} onChange={e => side.change(e.target.value)}><option value="">Select a screening</option>{filtered.map(s => <option key={s.id} value={s.id}>{dateTime(s.createdAt)} · {stageNames[s.grade]}</option>)}</select></label>
        <ArchivedImage scan={side.scan} zoom={zoom} />
        {side.scan && <div className="care-scan-caption"><span className={`care-stage stage-${side.scan.grade}`}>Stage {side.scan.grade}</span><div><strong>{side.scan.label}</strong><p>{side.scan.assessment?.eye === 'unknown' || !side.scan.assessment ? 'Eye not recorded' : `${side.scan.assessment.eye} eye`} · {side.scan.status.replace('_', ' ')}</p></div></div>}
        {side.scan?.review?.doctorNotes && <p className="care-note">{side.scan.review.doctorNotes}</p>}
        {doctor && side.scan && <details><summary>Record eye and image quality</summary><AssessmentEditor key={side.scan.id + revision} screeningId={side.scan.id} initial={side.scan.assessment} onSaved={() => setRevision(v => v + 1)} /></details>}
      </article>)}</div>
      <div className="care-comparison-summary"><ArrowLeftRight size={20} /><p>{comparable ? `${reversed ? 'Selected scans are in reverse date order. ' : ''}Grade difference: ${delta! > 0 ? '+' : ''}${delta}. ${delta === 0 ? 'Same recorded grade.' : 'A grade change is shown; the treating doctor should interpret its significance.'}` : 'Select two different doctor-approved scans of the same recorded eye to compare grades.'}</p></div>
      <p className="care-footnote">Images are shown as captured, without alignment or lesion detection. Grade differences alone do not establish disease progression.</p>
    </>}
  </section>;
}

function ReviewedTrend({ scans }: { scans: Scan[] }) {
  const reviewed = scans.filter(s => s.status === 'approved' && ['left', 'right'].includes(s.assessment?.eye || ''));
  if (!reviewed.length) return <p className="care-note">Record the eye on approved screenings to build a separate grade timeline for each eye.</p>;
  const first = new Date(reviewed[0].createdAt).getTime(), last = new Date(reviewed[reviewed.length - 1].createdAt).getTime();
  const x = (scan: Scan) => first === last ? 340 : 45 + ((new Date(scan.createdAt).getTime() - first) / (last - first)) * 590;
  const y = (scan: Scan) => 165 - scan.grade * 34;
  return <div className="care-trend"><div className="care-row"><h3>Reviewed grade timeline</h3><span className="care-footnote">Left eye · teal &nbsp; Right eye · violet</span></div><svg viewBox="0 0 680 210" role="img" aria-label="Doctor-approved DR grades over time, separated by eye">
    {[0,1,2,3,4].map(grade => <g key={grade}><line x1="45" x2="635" y1={165 - grade * 34} y2={165 - grade * 34} stroke="currentColor" opacity=".12" /><text x="24" y={169 - grade * 34} fontSize="10" fill="currentColor">{grade}</text></g>)}
    {['left', 'right'].map(eye => { const series = reviewed.filter(s => s.assessment?.eye === eye); return <g key={eye} stroke={eye === 'left' ? '#159c91' : '#8b71e1'} fill={eye === 'left' ? '#159c91' : '#8b71e1'}><polyline points={series.map(s => `${x(s)},${y(s)}`).join(' ')} fill="none" strokeWidth="2" />{series.map(s => <circle key={s.id} cx={x(s)} cy={y(s)} r="4"><title>{eye} eye · {dateTime(s.createdAt)} · {s.label}</title></circle>)}</g>; })}
    <text x="45" y="196" fill="currentColor" fontSize="10">{new Date(reviewed[0].createdAt).toLocaleDateString()}</text><text x="635" y="196" textAnchor="end" fill="currentColor" fontSize="10">{new Date(reviewed[reviewed.length - 1].createdAt).toLocaleDateString()}</text>
  </svg><p className="care-footnote">Only approved screenings with recorded eye laterality are plotted. Grades reflect reviewed AI screening outputs.</p></div>;
}
