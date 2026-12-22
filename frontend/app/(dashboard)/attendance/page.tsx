'use client';

import { authFetch } from '@/lib/auth-fetch';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/lib/auth-context';
import { AttendanceShimmer } from '@/components/shared/ShimmerLoader';
import { PageHeader } from '@/components/shared/PageHeader';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { toast } from 'sonner';
import {
  Clock, LogIn, LogOut, MapPin, CheckCircle, AlertCircle, Calendar,
  UserCheck, Navigation, NavigationOff, ExternalLink, Loader2, Users,
  ChevronLeft, ChevronRight, TrendingUp, Download
} from 'lucide-react';

interface LocationCoords {
  lat: number | null;
  lng: number | null;
}

interface AttendanceRecord {
  _id?: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  status: 'Present' | 'Late' | 'Half-day' | 'Half Day' | 'Absent' | 'Weekly Off' | 'Leave' | 'LOP';
  workLocation: 'Office' | 'Remote' | 'On-site Shoot';
  notes?: string;
  checkInLocation?: LocationCoords;
  checkOutLocation?: LocationCoords;
  fullDayRequest?: boolean;
  fullDayRequestStatus?: 'None' | 'Pending' | 'Approved' | 'Rejected';
  lopApplied?: boolean;
  leaveBalance?: { remainingPL: number; totalPL: number; remainingSL: number; totalSL: number } | null;
  lopOverrideRequest?: { note?: string; status?: string };
}

interface LeaveRecord { _id: string; leaveType: 'Paid' | 'Sick'; startDate: string; endDate: string; totalDays: number; reason: string; status: 'Pending' | 'Approved' | 'Rejected'; certificateFileName?: string; }
interface LeaveBalance { financialYear: string; totalPL: number; usedPL: number; remainingPL: number; totalSL: number; usedSL: number; remainingSL: number; }
interface MonthStats {
  Present?: number; Late?: number; 'Half-day'?: number; Absent?: number;
  Leave?: number; LOP?: number; 'Weekly Off'?: number;
  totalWorkingDays?: number; effectiveWorkingDays?: number; attendancePercentage?: number;
}

// Newest records live on the first page; 10 records (≈ past 10 working days) per page.
const HISTORY_PAGE_SIZE = 10;
const ROSTER_PAGE_SIZE = 10;

// ─── Geolocation Helper ───────────────────────────────────────────────────────
const getCurrentLocation = (): Promise<LocationCoords> => {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ lat: null, lng: null });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve({ lat: null, lng: null }),
      { timeout: 8000, enableHighAccuracy: true }
    );
  });
};

const mapsUrl = (loc?: LocationCoords | null) => {
  if (!loc?.lat || !loc?.lng) return null;
  return `https://www.google.com/maps?q=${loc.lat},${loc.lng}`;
};

const formatCoords = (loc?: LocationCoords | null) => {
  if (!loc?.lat || !loc?.lng) return null;
  return `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
};

// Elapsed working hours between punch-in and punch-out ISO timestamps ('8h 05m').
// Falls back to '--:--' when the employee hasn't punched both yet (matches formatTime).
const formatElapsedHours = (checkIn?: string, checkOut?: string) => {
  if (!checkIn || !checkOut) return '--:--';
  const start = new Date(checkIn).getTime();
  const end = new Date(checkOut).getTime();
  if (isNaN(start) || isNaN(end) || end < start) return '--:--';
  const totalMinutes = Math.floor((end - start) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
};

// 'YYYY-MM' -> 'August 2026' (parsed as local midnight to avoid TZ drift)
const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

const statusBadgeClass = (status?: string) => {
  switch (status) {
    case 'Present': return 'bg-success/15 text-success border-success/30';
    case 'Late': return 'bg-warning/15 text-warning border-warning/30';
    case 'Half-day': case 'Half Day': return 'bg-info/15 text-info border-info/30';
    case 'Leave': return 'bg-info/15 text-info border-info/30';
    case 'Weekly Off': return 'bg-muted text-muted-foreground border-border';
    case 'LOP': return 'bg-danger/15 text-danger border-danger/30';
    default: return 'bg-danger/15 text-danger border-danger/30';
  }
};

const percentageBadgeClass = (pct: number) =>
  pct >= 85
    ? 'bg-success/10 text-success border-success/20'
    : pct >= 70
      ? 'bg-warning/10 text-warning border-warning/20'
      : 'bg-danger/10 text-danger border-danger/20';

// ─── Location Status Badge ────────────────────────────────────────────────────
function LocationStatusBadge({ status }: { status: 'idle' | 'acquiring' | 'captured' | 'denied' }) {
  if (status === 'acquiring') return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-info bg-info/10 border border-info/20 px-2.5 py-1 rounded-full">
      <Loader2 className="h-3 w-3 animate-spin" /> Acquiring Location…
    </span>
  );
  if (status === 'captured') return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success bg-success/10 border border-success/20 px-2.5 py-1 rounded-full">
      <Navigation className="h-3 w-3" /> Location Captured
    </span>
  );
  if (status === 'denied') return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning bg-warning/10 border border-warning/20 px-2.5 py-1 rounded-full">
      <NavigationOff className="h-3 w-3" /> Location Unavailable
    </span>
  );
  return null;
}

// ─── Location Cell for Manager Table ─────────────────────────────────────────
function LocationCell({ loc }: { loc?: LocationCoords | null }) {
  const url = mapsUrl(loc);
  const coords = formatCoords(loc);
  if (!coords || !url) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        Not shared
      </span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={coords}
      className="inline-flex whitespace-nowrap items-center gap-1.5 text-xs tabular-nums text-info hover:text-info hover:underline transition-colors group"
    >
      <MapPin className="h-3 w-3 text-info group-hover:text-info" />
      Map
    </a>
  );
}

function MonthBreakdown({ stats }: { stats: Partial<Record<string, any>> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-8">
      {[
        ['Present', stats.Present],
        ['Late', stats.Late],
        ['Half days', stats['Half-day']],
        ['Leave', stats.Leave],
        ['Loss of pay', stats.LOP],
        ['Absent', stats.Absent],
        ['Weekly offs', stats['Weekly Off']],
      ].map(([label, value]) => (
        <div key={label} className="flex justify-between border-b py-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{value || 0}</dd>
        </div>
      ))}
    </dl>
  );
}

// ─── Pagination Bar (newest records sit on the first page) ───────────────────
function PaginationBar({
  page, totalPages, totalItems, pageSize, onPageChange
}: {
  page: number; totalPages: number; totalItems: number; pageSize: number; onPageChange: (page: number) => void;
}) {
  if (totalItems === 0) return null;
  const from = page * pageSize + 1;
  const to = Math.min(totalItems, (page + 1) * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 pt-4">
      <p className="text-xs text-muted-foreground">
        Showing <span className="font-semibold text-foreground">{from}&ndash;{to}</span> of <span className="font-semibold text-foreground">{totalItems}</span> records
      </p>
      <div className="flex items-center gap-1">
        <Button
          variant="outline" size="icon" className="h-8 w-8"
          disabled={page === 0}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-xs font-medium text-muted-foreground px-2 whitespace-nowrap">
          Page {page + 1} of {totalPages}
        </span>
        <Button
          variant="outline" size="icon" className="h-8 w-8"
          disabled={page >= totalPages - 1}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export default function AttendancePage() {
  const { user } = useAuth();
  const [time, setTime] = useState<string>('');
  const [elapsedTime, setElapsedTime] = useState<string>('00:00:00');
  const [workLocation, setWorkLocation] = useState<'Office' | 'Remote' | 'On-site Shoot'>('Office');
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [history, setHistory] = useState<AttendanceRecord[]>([]);
  const [teamLogs, setTeamLogs] = useState<AttendanceRecord[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [locationStatus, setLocationStatus] = useState<'idle' | 'acquiring' | 'captured' | 'denied'>('idle');
  const [capturedLocation, setCapturedLocation] = useState<LocationCoords | null>(null);
  
  const [employeeSummaries, setEmployeeSummaries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingSummaries, setLoadingSummaries] = useState(false);
  const [summaryStartDate, setSummaryStartDate] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10));
  const [summaryEndDate, setSummaryEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance | null>(null);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [teamLeaves, setTeamLeaves] = useState<LeaveRecord[]>([]);
  const [weeklyOff, setWeeklyOff] = useState<{ used: boolean; date: string | null }>({ used: false, date: null });
  const [leaveType, setLeaveType] = useState<'Paid' | 'Sick'>('Paid');
  const [leaveStart, setLeaveStart] = useState('');
  const [leaveEnd, setLeaveEnd] = useState('');
  const [leaveReason, setLeaveReason] = useState('');
  const [certificate, setCertificate] = useState<File | null>(null);
  const [lopNote, setLopNote] = useState('');
  const [lopTarget, setLopTarget] = useState<AttendanceRecord | null>(null);
  const [lopOverrides, setLopOverrides] = useState<AttendanceRecord[]>([]);
  const [fullDayRequests, setFullDayRequests] = useState<AttendanceRecord[]>([]);
  const [historyMonth, setHistoryMonth] = useState<string>(''); // '' = All months
  const [historyPage, setHistoryPage] = useState(0);
  const [rosterPage, setRosterPage] = useState(0);
  const [myMonthlyStats, setMyMonthlyStats] = useState<Record<string, MonthStats>>({});
  const [statMonth, setStatMonth] = useState<string>('');

  const fetchFullDayRequests = useCallback(async () => {
    if (!['manager', 'admin', 'super_admin'].includes(user?.role || '')) return;
    const res = await authFetch('/api/attendance?action=full-day-requests');
    if (res.ok) setFullDayRequests((await res.json()).records || []);
  }, [user?.role]);

  const fetchLeaveData = useCallback(async () => {
    if (user?.role === 'super_admin') return;
    try {
      const [balanceRes, leavesRes, weeklyRes] = await Promise.all([
        authFetch('/api/attendance?action=leave-balance'), authFetch('/api/attendance?action=my-leaves'), authFetch('/api/attendance?action=weekly-off-status')
      ]);
      if (balanceRes.ok) setLeaveBalance((await balanceRes.json()).balance || null);
      if (leavesRes.ok) setLeaves((await leavesRes.json()).leaves || []);
      if (weeklyRes.ok) setWeeklyOff(await weeklyRes.json());
    } catch { toast.error('Failed to load leave information'); }
  }, [user?.role]);
  const fetchTeamLeaves = useCallback(async () => {
    if (!['manager', 'admin', 'super_admin'].includes(user?.role || '')) return;
    const res = await authFetch('/api/attendance?action=team-leaves');
    if (res.ok) setTeamLeaves((await res.json()).leaves || []);
  }, [user?.role]);
  const fetchLopOverrides = useCallback(async () => {
    if (user?.role !== 'super_admin') return;
    const res = await authFetch('/api/attendance?action=lop-overrides');
    if (res.ok) setLopOverrides((await res.json()).records || []);
  }, [user?.role]);

  const fetchSummaries = useCallback(async () => {
    setLoadingSummaries(true);
    try {
      const res = await authFetch(`/api/attendance?action=summary&startDate=${summaryStartDate}&endDate=${summaryEndDate}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.summaries)) {
        setEmployeeSummaries(data.summaries);
      } else if (res.ok && Array.isArray(data)) {
        setEmployeeSummaries(data);
      }
    } catch (e) {
      toast.error('Failed to load employee summaries');
    } finally {
      setLoadingSummaries(false);
    }
  }, [summaryStartDate, summaryEndDate]);
  // Personal month-by-month attendance breakdown (percentage + leave/LOP/late/absent counts)
  const fetchMySummary = useCallback(async () => {
    try {
      const res = await authFetch('/api/attendance?action=my-summary');
      const data = await res.json();
      if (res.ok && data.months) {
        setMyMonthlyStats(data.months);
        setStatMonth((prev) => (prev && data.months[prev] ? prev : Object.keys(data.months).sort().reverse()[0] || ''));
      }
    } catch (e) {
      console.error('Failed to load monthly summary:', e);
    }
  }, []);


  useEffect(() => {
    if (user?.role === 'super_admin') {
      fetchSummaries();
    }
  }, [user, fetchSummaries]);

  // Live Digital Clock & Shift Timer
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTime(now.toLocaleTimeString('en-US', { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      if (todayRecord?.checkIn) {
        const checkInTime = new Date(todayRecord.checkIn).getTime();
        const endTime = todayRecord.checkOut ? new Date(todayRecord.checkOut).getTime() : now.getTime();
        
        let diff = endTime - checkInTime;
        if (diff < 0) diff = 0;
        
        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);
        
        const formatted = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        setElapsedTime(formatted);
      } else {
        setElapsedTime('00:00:00');
      }
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, [todayRecord]);

  // Pre-fetch location when page loads (so it's ready when they punch)
  useEffect(() => {
    const roles = ['sales', 'shoot', 'editor', 'manager', 'admin'];
    if (!user?.role || !roles.includes(user.role)) return;
    setLocationStatus('acquiring');
    getCurrentLocation().then((loc) => {
      if (loc.lat && loc.lng) {
        setCapturedLocation(loc);
        setLocationStatus('captured');
      } else {
        setLocationStatus('denied');
      }
    });
  }, [user?.role]);

  const fetchAttendance = useCallback(async () => {
    try {
      const res = await authFetch('/api/attendance');
      const data = await res.json();
      if (res.ok) {
        setTodayRecord(data.today || null);
        setHistory(data.history || []);
      }
    } catch (e) {
      console.error('Failed to load attendance:', e);
    }
  }, []);

  const fetchTeamAttendance = useCallback(async (date: string) => {
    if (!['manager', 'admin', 'super_admin'].includes(user?.role || '')) return;
    try {
      const res = await fetch(`/api/attendance?date=${date}`);
      const data = await res.json();
      if (res.ok) {
        setTeamLogs(data.logs || []);
      }
    } catch (e) {
      console.error('Failed to load team attendance:', e);
    }
  }, [user]);

  useEffect(() => {
    fetchAttendance().finally(() => setLoading(false));
    fetchLeaveData();
    fetchTeamLeaves();
    fetchLopOverrides();
    fetchFullDayRequests();
    if (['manager', 'admin', 'super_admin'].includes(user?.role || '')) {
      fetchTeamAttendance(selectedDate);
    }
    fetchMySummary();
    setRosterPage(0);
  }, [fetchAttendance, fetchLeaveData, fetchLopOverrides, fetchTeamLeaves, fetchTeamAttendance, fetchFullDayRequests, fetchMySummary, selectedDate, user]);

  const submitLeave = async () => {
    if (!leaveStart || !leaveEnd || !leaveReason.trim()) return toast.error('Complete all leave details');
    if (leaveType === 'Sick' && !certificate) return toast.error('A medical certificate is required for Sick Leave');
    if (certificate && (!['application/pdf', 'image/jpeg', 'image/png'].includes(certificate.type) || certificate.size > 5 * 1024 * 1024)) return toast.error('Certificate must be PDF, JPG, or PNG up to 5MB');
    const form = new FormData(); form.set('proxyAction', 'apply-leave'); form.set('leaveType', leaveType); form.set('startDate', leaveStart); form.set('endDate', leaveEnd); form.set('reason', leaveReason); if (certificate) form.set('certificate', certificate);
    const res = await authFetch('/api/attendance', { method: 'POST', body: form }); const data = await res.json();
    if (!res.ok) return toast.error(data.error || 'Could not submit leave');
    toast.success('Leave request submitted'); setLeaveStart(''); setLeaveEnd(''); setLeaveReason(''); setCertificate(null); fetchLeaveData(); fetchTeamLeaves();
  };
  const reviewLeave = async (leaveId: string, action: 'Approved' | 'Rejected') => {
    const res = await authFetch('/api/attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proxyAction: 'review-leave', leaveId, action }) });
    const data = await res.json(); if (!res.ok) return toast.error(data.error || 'Could not review leave'); toast.success(`Leave ${action.toLowerCase()}`); fetchTeamLeaves(); fetchTeamAttendance(selectedDate);
  };
  const submitLopOverride = async () => {
    if (!lopTarget?._id || !lopNote.trim()) return;
    const res = await authFetch('/api/attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proxyAction: 'request-lop-override', attendanceId: lopTarget._id, note: lopNote }) });
    const data = await res.json(); if (!res.ok) return toast.error(data.error || 'Could not submit request'); toast.success('LOP override request submitted'); setLopTarget(null); setLopNote(''); fetchAttendance();
  };
  const reviewLopOverride = async (attendanceId: string, action: 'Approved' | 'Rejected') => {
    const res = await authFetch('/api/attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proxyAction: 'approve-lop-override', attendanceId, action }) });
    const data = await res.json(); if (!res.ok) return toast.error(data.error || 'Could not review LOP request'); toast.success(`LOP request ${action.toLowerCase()}`); fetchLopOverrides(); fetchTeamAttendance(selectedDate);
  };

  // ── Get fresh location before punch ───────────────────────────────────────
  const acquireLocation = async (): Promise<LocationCoords> => {
    setLocationStatus('acquiring');
    const loc = await getCurrentLocation();
    if (loc.lat && loc.lng) {
      setCapturedLocation(loc);
      setLocationStatus('captured');
    } else {
      setLocationStatus('denied');
    }
    return loc;
  };

  const handleCheckIn = async () => {
    setIsSubmitting(true);
    try {
      const loc = await acquireLocation();
      if (!loc.lat || !loc.lng) {
        toast.warning('Location not captured', {
          description: 'Check-in will proceed without GPS coordinates. Please allow location access next time.'
        });
      }
      const res = await authFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check-in', workLocation, checkInLocation: loc }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success('Check-in successful!', {
          description: `Status: ${data.attendance.status} | Location: ${data.attendance.workLocation}${loc.lat ? ', location saved' : ''}`
        });
        fetchAttendance();
        fetchMySummary();
        if (['manager', 'admin', 'super_admin'].includes(user?.role || '')) {
          fetchTeamAttendance(selectedDate);
        }
      } else {
        toast.error(data.error || 'Check-in failed');
      }
    } catch (e) {
      toast.error('Network error checking in');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckOut = async () => {
    setIsSubmitting(true);
    try {
      const loc = await acquireLocation();
      if (!loc.lat || !loc.lng) {
        toast.warning('Location not captured', {
          description: 'Check-out will proceed without GPS coordinates.'
        });
      }
      const res = await authFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check-out', checkOutLocation: loc }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success('Check-out successful!', {
          description: `Have a great rest of your day!${loc.lat ? ', location saved' : ''}`
        });
        fetchAttendance();
        fetchMySummary();
        if (['manager', 'admin', 'super_admin'].includes(user?.role || '')) {
          fetchTeamAttendance(selectedDate);
        }
      } else {
        toast.error(data.error || 'Check-out failed');
      }
    } catch (e) {
      toast.error('Network error checking out');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestFullDay = async (date: string) => {
    try {
      const res = await authFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request-full-day', date }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success('Request submitted!');
        fetchAttendance();
      } else {
        toast.error(data.error || 'Request failed');
      }
    } catch (e) {
      toast.error('Network error submitting request');
    }
  };

  const handleApproveFullDay = async (attendanceId: string, action: 'approve' | 'reject') => {
    try {
      const res = await authFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proxyAction: 'approve-full-day', attendanceId, action }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Request ${action}d successfully`);
        fetchTeamAttendance(selectedDate);
        fetchFullDayRequests();
      } else {
        toast.error(data.error || `Failed to ${action} request`);
      }
    } catch (e) {
      toast.error(`Network error attempting to ${action} request`);
    }
  };

  const formatTime = (iso?: string) => {
    if (!iso) return '--:--';
    return new Date(iso).toLocaleTimeString('en-US', { hour12: true, hour: '2-digit', minute: '2-digit' });
  };

  // ─── History month filter + pagination (history is already newest-first) ───
  const monthOptions = Array.from(new Set(history.map((r) => r.date.slice(0, 7)))).sort().reverse();
  const filteredHistory = historyMonth ? history.filter((r) => r.date.startsWith(historyMonth)) : history;
  const historyTotalPages = Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages - 1);
  const pagedHistory = filteredHistory.slice(safeHistoryPage * HISTORY_PAGE_SIZE, (safeHistoryPage + 1) * HISTORY_PAGE_SIZE);

  // ─── Team roster pagination ───
  const rosterTotalPages = Math.max(1, Math.ceil(teamLogs.length / ROSTER_PAGE_SIZE));
  const safeRosterPage = Math.min(rosterPage, rosterTotalPages - 1);
  const pagedTeamLogs = teamLogs.slice(safeRosterPage * ROSTER_PAGE_SIZE, (safeRosterPage + 1) * ROSTER_PAGE_SIZE);

  // ─── Monthly performance stats (current + past months) ───
  const statMonthKeys = Object.keys(myMonthlyStats).sort().reverse();
  const statMonthStats = statMonth && myMonthlyStats[statMonth] ? myMonthlyStats[statMonth] : null;

  const pendingFullDays = fullDayRequests.filter((r) => r.fullDayRequestStatus === 'Pending').length;

  if (loading) return <AttendanceShimmer />;

  return (
    <div>
      <PageHeader
        title="Attendance"
        description="Check-ins, leave and monthly records"
        actions={
          user?.role === 'super_admin' && (
            <Button
              variant="outline"
              onClick={() => import('@/lib/export').then(({ exportToExcel }) => exportToExcel(employeeSummaries, 'attendance_data'))}
            >
              <Download className="mr-2 h-4 w-4" />
              Export
            </Button>
          )
        }
      />

      <Tabs defaultValue="my-attendance">
        <div className="tabs-scroll-container mb-6 border-b">
          <TabsList className="flex w-max border-b-0">
            <TabsTrigger value="my-attendance">Yours</TabsTrigger>
            {['manager', 'admin', 'super_admin'].includes(user?.role || '') && <TabsTrigger value="team-roster">Team</TabsTrigger>}
            {user?.role === 'super_admin' && (
              <>
                <TabsTrigger value="full-day-requests" onClick={fetchFullDayRequests}>
                  Full-day requests
                  {pendingFullDays > 0 && <span className="ml-1.5 tabular-nums text-muted-foreground">{pendingFullDays}</span>}
                </TabsTrigger>
                <TabsTrigger value="lop-overrides" onClick={fetchLopOverrides}>
                  Loss-of-pay requests
                  {lopOverrides.length > 0 && <span className="ml-1.5 tabular-nums text-muted-foreground">{lopOverrides.length}</span>}
                </TabsTrigger>
                <TabsTrigger value="employee-summaries" onClick={fetchSummaries}>Monthly records</TabsTrigger>
              </>
            )}
          </TabsList>
        </div>

        <TabsContent value="my-attendance" className="mt-0">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Check-In / Check-Out Action Widget */}
        <Card className="lg:col-span-1 border-border bg-card">
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              Today
              {todayRecord?.checkOut ? (
                <Badge variant="outline" className="bg-success/10 text-success border-success/30">
                  Finished
                </Badge>
              ) : todayRecord?.checkIn ? (
                <Badge variant="outline" className="bg-info/10 text-info border-info/30">
                  Working
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-warning/10 text-warning border-warning/30">
                  Not checked in
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              {todayRecord?.checkIn ? `${elapsedTime} worked, now ${time}` : `It is ${time}`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <label className="text-[13px] text-muted-foreground mb-1.5 flex items-center gap-1">
                Working from
              </label>
              <Select
                value={workLocation}
                onValueChange={(val: any) => setWorkLocation(val)}
                disabled={Boolean(todayRecord?.checkIn)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select location" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Office">Studio</SelectItem>
                  <SelectItem value="Remote">Home</SelectItem>
                  <SelectItem value="On-site Shoot">On a shoot</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* GPS Location Status */}
            <div className={locationStatus === 'idle' ? 'hidden' : 'space-y-2'}>
              <label className="text-[13px] text-muted-foreground flex items-center gap-1">
                Location
              </label>
              <div className="flex items-center gap-2">
                <LocationStatusBadge status={locationStatus} />
              </div>
              {capturedLocation?.lat && capturedLocation?.lng && (
                <div className="flex items-center gap-2 mt-1">
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {capturedLocation.lat.toFixed(5)}, {capturedLocation.lng.toFixed(5)}
                  </p>
                  <a
                    href={mapsUrl(capturedLocation) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-info hover:text-info hover:underline flex items-center gap-0.5"
                  >
                    Preview <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
              {locationStatus === 'denied' && (
                <p className="text-[11px] text-warning">
                  Allow location access in browser settings for GPS tracking. Attendance still works without it.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t pt-4">
              <div>
                <span className="text-[11px] text-muted-foreground font-medium">Checked in</span>
                <p className="text-sm font-semibold text-foreground mt-0.5">{formatTime(todayRecord?.checkIn)}</p>
                {todayRecord?.checkInLocation?.lat && (
                  <a
                    href={mapsUrl(todayRecord.checkInLocation) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-info hover:underline flex items-center gap-0.5 mt-0.5"
                  >
                    <MapPin className="h-2.5 w-2.5" /> View location
                  </a>
                )}
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground font-medium">Checked out</span>
                <p className="text-sm font-semibold text-foreground mt-0.5">{formatTime(todayRecord?.checkOut)}</p>
                {todayRecord?.checkOutLocation?.lat && (
                  <a
                    href={mapsUrl(todayRecord.checkOutLocation) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-info hover:underline flex items-center gap-0.5 mt-0.5"
                  >
                    <MapPin className="h-2.5 w-2.5" /> View location
                  </a>
                )}
              </div>
            </div>

            {!todayRecord?.checkIn ? (
              <Button
                onClick={handleCheckIn}
                disabled={isSubmitting}
                className="h-11 w-full"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <LogIn className="h-4 w-4 mr-2" />}
                {isSubmitting ? 'Finding your location' : 'Check in'}
              </Button>
            ) : !todayRecord?.checkOut ? (
              <Button
                onClick={handleCheckOut}
                disabled={isSubmitting}
                variant="outline"
                className="h-11 w-full"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <LogOut className="h-4 w-4 mr-2" />}
                {isSubmitting ? 'Finding your location' : 'Check out'}
              </Button>
            ) : (
              <div className="text-muted-foreground">
                You are checked out for today.
              </div>
            )}
          </CardContent>
        </Card>

        {/* Monthly Attendance Performance */}
        <Card className="lg:col-span-1 border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between">
              Your month
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {statMonthKeys.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                No attendance records yet. Your monthly stats will appear here.
              </p>
            ) : (
              <>
                <Select value={statMonth} onValueChange={setStatMonth}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    {statMonthKeys.map((m) => (
                      <SelectItem key={m} value={m}>{monthLabel(m)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {statMonthStats && (
                  <>
                    <div>
                      <p className="text-3xl font-semibold tabular-nums">{statMonthStats.attendancePercentage || 0}%</p>
                      <p className="mt-1 text-[13px] text-muted-foreground">
                        of {(statMonthStats.effectiveWorkingDays ?? statMonthStats.totalWorkingDays) || 0} working days, weekly offs excluded
                      </p>
                    </div>
                    <MonthBreakdown stats={statMonthStats} />
                  </>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Attendance Summary & Log Table */}
        <Card className="lg:col-span-2 border-border bg-card">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 space-y-0">
            <div>
              <CardTitle>
                Your history
              </CardTitle>
            </div>
            <Select value={historyMonth || 'all'} onValueChange={(v) => { setHistoryMonth(v === 'all' ? '' : v); setHistoryPage(0); }}>
              <SelectTrigger className="w-full sm:w-[160px] h-9">
                <SelectValue placeholder="All months" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All months</SelectItem>
                {monthOptions.map((m) => (
                  <SelectItem key={m} value={m}>{monthLabel(m)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Checked in</TableHead>
                    <TableHead>Checked out</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>GPS</TableHead>
                    {user?.role !== 'super_admin' && <TableHead>Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredHistory.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-6 text-muted-foreground text-sm">
                        {historyMonth ? `No records found for ${monthLabel(historyMonth)}.` : 'No attendance records found yet.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    pagedHistory.map((record) => (
                      <TableRow key={record._id || record.date}>
                        <TableCell className="font-medium text-sm">{record.date}</TableCell>
                        <TableCell className="text-sm tabular-nums">{formatTime(record.checkIn)}</TableCell>
                        <TableCell className="text-sm tabular-nums">{formatTime(record.checkOut)}</TableCell>
                        <TableCell className="text-sm">{record.workLocation}</TableCell>
                        <TableCell>
                          <Badge className={statusBadgeClass(record.status)}>
                            {record.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {record.checkInLocation?.lat ? (
                            <a
                              href={mapsUrl(record.checkInLocation) || '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-info hover:text-info hover:underline"
                            >
                              <MapPin className="h-3 w-3" /> In
                            </a>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                          {record.checkOutLocation?.lat && (
                            <>
                              {' '}
                              <a
                                href={mapsUrl(record.checkOutLocation) || '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-info hover:text-info hover:underline"
                              >
                                <MapPin className="h-3 w-3" /> Out
                              </a>
                            </>
                          )}
                        </TableCell>
                        {user?.role !== 'super_admin' && <TableCell>
                          {(record.status === 'Half-day' || record.status === 'Half Day') && record.checkOut && (
                            <>
                              {(!record.fullDayRequest || record.fullDayRequestStatus === 'None') && (
                                <Button 
                                  variant="outline" 
                                  size="sm" 
                                  className="h-7 text-xs border-info/30 text-info hover:bg-info/10"
                                  onClick={() => handleRequestFullDay(record.date)}
                                >
                                  Ask for full day
                                </Button>
                              )}
                              {record.fullDayRequestStatus === 'Pending' && (
                                <span className="text-xs text-warning">Request sent</span>
                              )}
                              {record.fullDayRequestStatus === 'Rejected' && (
                                <span className="text-xs text-danger">Request rejected</span>
                              )}
                            </>
                          )}
                          {record.fullDayRequestStatus === 'Approved' && (
                            <span className="text-xs text-success">Full day approved</span>
                          )}
                          {(record.status === 'LOP' || record.lopApplied) && (
                            <Button variant="outline" size="sm" className="h-7 text-xs ml-1" onClick={() => setLopTarget(record)}>Dispute</Button>
                          )}
                        </TableCell>}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <PaginationBar
              page={safeHistoryPage}
              totalPages={historyTotalPages}
              totalItems={filteredHistory.length}
              pageSize={HISTORY_PAGE_SIZE}
              onPageChange={setHistoryPage}
            />
          </CardContent>
        </Card>
          </div>
          {user?.role !== 'super_admin' && <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-6">
            <Card>
              <CardHeader><CardTitle>Leave left</CardTitle><CardDescription>Financial year {leaveBalance?.financialYear || 'not set'}</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                <div className="border-b pb-3">Paid Leave <strong className="float-right">{leaveBalance ? `${leaveBalance.remainingPL} / ${leaveBalance.totalPL}` : '—'}</strong><p className="text-xs text-muted-foreground mt-1">{leaveBalance?.usedPL || 0} used</p></div>
                <div className="border-b pb-3">Sick Leave <strong className="float-right">{leaveBalance ? `${leaveBalance.remainingSL} / ${leaveBalance.totalSL}` : '—'}</strong><p className="text-xs text-muted-foreground mt-1">{leaveBalance?.usedSL || 0} used</p></div>
                <p className="text-xs text-muted-foreground">Weekly off: {weeklyOff.used ? `used on ${weeklyOff.date}` : 'not yet assigned this week'}.</p>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>Request leave</CardTitle><CardDescription>Days come off your balance once a manager approves.</CardDescription></CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Select value={leaveType} onValueChange={(value: 'Paid' | 'Sick') => setLeaveType(value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Paid">Paid Leave</SelectItem><SelectItem value="Sick">Sick Leave</SelectItem></SelectContent></Select>
                <div className="grid grid-cols-2 gap-2"><Input aria-label="First day" type="date" value={leaveStart} onChange={e => setLeaveStart(e.target.value)} /><Input aria-label="Last day" type="date" value={leaveEnd} onChange={e => setLeaveEnd(e.target.value)} /></div>
                <Textarea className="md:col-span-2" placeholder="Reason for leave" value={leaveReason} onChange={e => setLeaveReason(e.target.value)} />
                {leaveType === 'Sick' && <div className="md:col-span-2"><label className="text-sm font-medium">Medical certificate (PDF, JPG, PNG; max 5MB)</label><input className="block mt-1 text-sm" type="file" accept=".pdf,image/jpeg,image/png" onChange={e => setCertificate(e.target.files?.[0] || null)} /></div>}
                <Button onClick={submitLeave} className="md:col-span-2">Send request</Button>
              </CardContent>
            </Card>
          </div>
          <Card className="mt-6">
            <CardHeader><CardTitle>Your leave</CardTitle></CardHeader>
            <CardContent><Table><TableHeader><TableRow><TableHead>Dates</TableHead><TableHead>Type</TableHead><TableHead>Days</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead><TableHead>Certificate</TableHead></TableRow></TableHeader><TableBody>{leaves.length ? leaves.map(leave => <TableRow key={leave._id}><TableCell>{leave.startDate} – {leave.endDate}</TableCell><TableCell>{leave.leaveType}</TableCell><TableCell>{leave.totalDays}</TableCell><TableCell>{leave.reason}</TableCell><TableCell><Badge>{leave.status}</Badge></TableCell><TableCell>{leave.certificateFileName ? <a className="text-info hover:underline" href={`/api/attendance?action=leave-certificate&leaveId=${leave._id}`} target="_blank">View</a> : '—'}</TableCell></TableRow>) : <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No leave applications yet.</TableCell></TableRow>}</TableBody></Table></CardContent>
          </Card>
          </>}
        </TabsContent>

        <TabsContent value="full-day-requests" className="mt-0">
          {user?.role === 'super_admin' && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle>
                  Full-day requests
                </CardTitle>
                <CardDescription>Employees who checked out early (Half-day) and have requested their shift be counted as a full day.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Checked in</TableHead>
                      <TableHead>Checked out</TableHead>
                      <TableHead>Location</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fullDayRequests.length ? fullDayRequests.map(record => (
                      <TableRow key={record._id}>
                        <TableCell className="font-medium">{record.employeeName}</TableCell>
                        <TableCell>{record.date}</TableCell>
                        <TableCell className="tabular-nums text-sm">{formatTime(record.checkIn)}</TableCell>
                        <TableCell className="tabular-nums text-sm">{formatTime(record.checkOut)}</TableCell>
                        <TableCell className="text-sm">{record.workLocation}</TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => handleApproveFullDay(record._id!, 'approve')}
                            >
                              Approve Full Day
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-7 text-xs"
                              onClick={() => handleApproveFullDay(record._id!, 'reject')}
                            >
                              Reject
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )) : (
                      <TableRow>
                        <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                          No pending full-day requests.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="lop-overrides" className="mt-0">
          {user?.role === 'super_admin' && (
            <Card className="border-border bg-card">
              <CardHeader><CardTitle>Loss-of-pay requests</CardTitle><CardDescription>People asking for a loss-of-pay day to count as present.</CardDescription></CardHeader>
              <CardContent><Table><TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Date</TableHead><TableHead>Explanation</TableHead><TableHead>Action</TableHead></TableRow></TableHeader><TableBody>{lopOverrides.length ? lopOverrides.map(record => <TableRow key={record._id}><TableCell>{record.employeeName}</TableCell><TableCell>{record.date}</TableCell><TableCell>{record.lopOverrideRequest?.note}</TableCell><TableCell className="flex gap-2"><Button size="sm" onClick={() => reviewLopOverride(record._id!, 'Approved')}>Approve as Present</Button><Button size="sm" variant="destructive" onClick={() => reviewLopOverride(record._id!, 'Rejected')}>Reject</Button></TableCell></TableRow>) : <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No requests waiting.</TableCell></TableRow>}</TableBody></Table></CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="team-roster" className="mt-0">
          {['manager', 'admin', 'super_admin'].includes(user?.role || '') && (
        <>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>
                Team
              </CardTitle>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="date"
                aria-label="Date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-9 w-40"
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Checked in</TableHead>
                    <TableHead>Checked out</TableHead>
                    <TableHead>
                      Hours
                    </TableHead>
                    <TableHead>Working from</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Leave left</TableHead>
                    <TableHead>
                      In from
                    </TableHead>
                    <TableHead>
                      Out from
                    </TableHead>
                    <TableHead><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teamLogs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-6 text-muted-foreground text-sm">
                        No team attendance logged for {selectedDate}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    pagedTeamLogs.map((log) => (
                      <TableRow key={log._id || log.employeeEmail}>
                        <TableCell className="whitespace-nowrap">
                          <p className="font-medium">{log.employeeName}</p>
                          <p className="text-[13px] text-muted-foreground">{log.employeeEmail}</p>
                        </TableCell>
                        <TableCell className="text-sm whitespace-nowrap tabular-nums">{formatTime(log.checkIn)}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap tabular-nums">{formatTime(log.checkOut)}</TableCell>
                        <TableCell className="text-sm tabular-nums whitespace-nowrap">{formatElapsedHours(log.checkIn, log.checkOut)}</TableCell>
                        <TableCell className="text-sm">{log.workLocation}</TableCell>
                        <TableCell>
                          <Badge className={statusBadgeClass(log.status)}>
                            {log.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{log.leaveBalance ? `${log.leaveBalance.remainingPL}/${log.leaveBalance.totalPL} paid, ${log.leaveBalance.remainingSL}/${log.leaveBalance.totalSL} sick` : '—'}</TableCell>
                        <TableCell>
                          <LocationCell loc={log.checkInLocation} />
                        </TableCell>
                        <TableCell>
                          <LocationCell loc={log.checkOutLocation} />
                        </TableCell>
                        <TableCell>
                          {log.fullDayRequest && log.fullDayRequestStatus === 'Pending' ? (
                            <div className="flex gap-2">
                              <Button 
                                size="sm" 
                                className="h-7 text-xs"
                                onClick={() => handleApproveFullDay(log._id!, 'approve')}
                              >
                                Approve
                              </Button>
                              <Button 
                                size="sm" 
                                variant="destructive"
                                className="h-7 text-xs"
                                onClick={() => handleApproveFullDay(log._id!, 'reject')}
                              >
                                Reject
                              </Button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <PaginationBar
              page={safeRosterPage}
              totalPages={rosterTotalPages}
              totalItems={teamLogs.length}
              pageSize={ROSTER_PAGE_SIZE}
              onPageChange={setRosterPage}
            />
          </CardContent>
        </Card>
        <Card className="border-border bg-card mt-6">
          <CardHeader><CardTitle>Leave to approve</CardTitle><CardDescription>Check the certificate and balance first.</CardDescription></CardHeader>
          <CardContent><Table><TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Dates</TableHead><TableHead>Type</TableHead><TableHead>Reason</TableHead><TableHead>Certificate</TableHead><TableHead>Action</TableHead></TableRow></TableHeader><TableBody>{teamLeaves.length ? teamLeaves.map((leave: any) => <TableRow key={leave._id}><TableCell>{leave.employeeName || leave.employeeEmail}</TableCell><TableCell>{leave.startDate} – {leave.endDate}</TableCell><TableCell>{leave.leaveType} ({leave.totalDays})</TableCell><TableCell>{leave.reason}</TableCell><TableCell>{leave.certificateFileName ? <a className="text-info hover:underline" target="_blank" href={`/api/attendance?action=leave-certificate&leaveId=${leave._id}`}>View</a> : '—'}</TableCell><TableCell className="flex gap-2"><Button size="sm" onClick={() => reviewLeave(leave._id, 'Approved')}>Approve</Button><Button size="sm" variant="destructive" onClick={() => reviewLeave(leave._id, 'Rejected')}>Reject</Button></TableCell></TableRow>) : <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No pending leave requests.</TableCell></TableRow>}</TableBody></Table></CardContent>
        </Card>
        </>
          )}
        </TabsContent>

        <Dialog open={Boolean(lopTarget)} onOpenChange={(open) => !open && setLopTarget(null)}>
          <DialogContent><DialogHeader><DialogTitle>Dispute loss of pay</DialogTitle><DialogDescription>Explain why this day should count as present. A super admin decides.</DialogDescription></DialogHeader><Textarea value={lopNote} onChange={e => setLopNote(e.target.value)} placeholder="Explanation" /><Button onClick={submitLopOverride}>Send request</Button></DialogContent>
        </Dialog>

        <TabsContent value="employee-summaries" className="mt-0">
          {user?.role === 'super_admin' && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle>
                  Monthly records
                </CardTitle>
                <CardDescription>Pick a person to see each month.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap items-end gap-3 mb-6">
                  <label className="text-sm">From<Input type="date" value={summaryStartDate} onChange={(e) => setSummaryStartDate(e.target.value)} className="mt-1 h-9 w-40" /></label>
                  <label className="text-sm">To<Input type="date" value={summaryEndDate} onChange={(e) => setSummaryEndDate(e.target.value)} className="mt-1 h-9 w-40" /></label>
                  <Button onClick={fetchSummaries} disabled={loadingSummaries || !summaryStartDate || !summaryEndDate}>Apply</Button>
                </div>
                {loadingSummaries ? (
                  <div className="flex justify-center p-8">
                    <Loader2 className="h-8 w-8 animate-spin text-info" />
                  </div>
                ) : employeeSummaries.length === 0 ? (
                  <p className="text-muted-foreground text-sm text-center py-8">No attendance records found.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {employeeSummaries.map((summary) => (
                      <Dialog key={summary.email}>
                        <DialogTrigger asChild>
                          <Button variant="outline" className="h-auto py-4 flex flex-col items-start gap-1 justify-start border-border bg-secondary/20 hover:bg-secondary/50">
                            <span className="font-semibold">{summary.name}</span>
                            <span className="text-xs text-muted-foreground font-normal">{summary.email}</span>
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
                          <DialogHeader>
                            <DialogTitle>{summary.name}</DialogTitle>
                            <DialogDescription>{summary.email}</DialogDescription>
                          </DialogHeader>
                          <div className="mt-4">
                            {Object.keys(summary.months ?? {}).length === 0 ? (
                              <p className="text-muted-foreground text-sm">No monthly records found.</p>
                            ) : (
                              <Accordion type="single" collapsible className="w-full">
                                {Object.entries(summary.months ?? {}).reverse().map(([month, stats]: [string, any]) => (
                                  <AccordionItem key={month} value={month}>
                                    <AccordionTrigger className="text-base font-semibold">
                                      <div className="flex items-center justify-between w-full pr-4">
                                        <span>{new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
                                        <Badge 
                                          variant="outline" 
                                          className={
                                            (stats.attendancePercentage || 0) >= 85 
                                              ? "bg-success/10 text-success border-success/20" 
                                              : (stats.attendancePercentage || 0) >= 70 
                                              ? "bg-warning/10 text-warning border-warning/20" 
                                              : "bg-danger/10 text-danger border-danger/20"
                                          }
                                        >
                                          {stats.attendancePercentage || 0}%
                                        </Badge>
                                      </div>
                                    </AccordionTrigger>
                                    <AccordionContent>
                                      <MonthBreakdown stats={stats} />
                                      <p className="text-xs text-muted-foreground pb-2">
                                        Percentage credits Present + Late + ½×Half-day + Leave over effective working days
                                        ({stats.effectiveWorkingDays ?? stats.totalWorkingDays ?? 0} working days, weekly offs excluded; current month counts days so far).
                                      </p>
                                    </AccordionContent>
                                  </AccordionItem>
                                ))}
                              </Accordion>
                            )}
                          </div>
                        </DialogContent>
                      </Dialog>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
