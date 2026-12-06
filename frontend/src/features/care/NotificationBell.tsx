import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { careApi } from './api';

export function NotificationBell({ doctor = false }: { doctor?: boolean }) {
  const { token } = useAuth();
  const [count, setCount] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (document.visibilityState === 'hidden') return; void careApi(token, '/notifications', { signal: controller.signal }).then(d => setCount(d.unreadCount)).catch(() => {}); };
    refresh(); const timer = window.setInterval(refresh, 30000);
    window.addEventListener('care-notifications-changed', refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('care-notifications-changed', refresh); };
  }, [token]);
  return <Link to={`/${doctor ? 'doctor' : 'patient'}/care?tab=notifications`} className="care-notification-link"><Bell size={16} /><span>Care notifications</span>{count > 0 && <span className="care-unread" aria-label={`${count} unread notifications`}>{count > 99 ? '99+' : count}</span>}</Link>;
}
