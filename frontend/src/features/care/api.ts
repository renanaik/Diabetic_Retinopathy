export async function careApi<T = any>(token: string | null, path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/care${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers },
  });
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(body.message || 'Unable to complete this request.');
  return body.data;
}
export const stageNames = ['No DR', 'Mild NPDR', 'Moderate NPDR', 'Severe NPDR', 'Proliferative DR'];
export const dateTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const personId = (person: any): string => typeof person === 'string' ? person : person?._id || person?.id || '';
export interface Assessment {
  eye: string; quality: string; priority: string; assessmentNote: string;
}
export const defaultAssessment: Assessment = { eye: 'unknown', quality: 'unassessed', priority: 'automatic', assessmentNote: '' };
