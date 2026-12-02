import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock, Users, CheckCircle2, IndianRupee,
  Ticket, FileEdit, ShieldCheck, ClipboardCheck, Globe, RotateCcw,
  AlertTriangle, Info, ArrowRight, Filter, RotateCw,
} from 'lucide-react';
import { getExamDashboard, listExamSessions, type ExamDashboardFilters } from '../../services/exams';
import { formatDateRange } from './ExamSessionsPage';
import {
  listAcademicYears,
  listSemesters,
  listProgrammes,
  listDepartments,
  listRegulations,
} from '../../services/academics';
import StatCard from '../../components/ui/StatCard';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import { Skeleton } from '../../components/ui/Skeleton';

const STATUS_BADGE: Record<string, string> = {
  draft: 'default',
  registration_open: 'info',
  registration_closed: 'warning',
  active: 'teal',
  completed: 'success',
  archived: 'default',
};

const READINESS_BADGE: Record<string, string> = {
  ready: 'success',
  in_progress: 'info',
  not_started: 'warning',
  unavailable: 'default',
};

const selectCls = 'border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-gray-700 focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamOverviewPage() {
  const navigate = useNavigate();
  const [filters, setFilters] = useState<ExamDashboardFilters>({});

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['exam-dashboard', filters],
    queryFn: () => getExamDashboard(filters),
  });

  const { data: yearsData } = useQuery({ queryKey: ['academics', 'years', 'filter'], queryFn: () => listAcademicYears(1, 50) });
  const { data: semData } = useQuery({ queryKey: ['academics', 'semesters', 'filter', filters.academicYearId], queryFn: () => listSemesters(1, 100, filters.academicYearId) });
  const { data: progData } = useQuery({ queryKey: ['academics', 'programmes', 'filter'], queryFn: () => listProgrammes(1, 100) });
  const { data: deptData } = useQuery({ queryKey: ['academics', 'departments', 'filter'], queryFn: () => listDepartments(1, 100) });
  const { data: regData } = useQuery({ queryKey: ['academics', 'regulations', 'filter'], queryFn: () => listRegulations(1, 50) });
  const { data: sessData } = useQuery({ queryKey: ['exam-sessions', 'filter'], queryFn: () => listExamSessions({ page: 1, limit: 50 }) });

  const s = data?.summary;

  function setFilter<K extends keyof ExamDashboardFilters>(key: K, val: string) {
    setFilters((prev) => {
      const next = { ...prev, [key]: val || undefined };
      if (key === 'academicYearId') delete next.semesterId;
      return next;
    });
  }

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy">Examination Branch Overview</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Live examination cycle health, readiness tracking, schedules, and configuration action items.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 bg-white rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            <RotateCw size={13} className={isFetching ? 'animate-spin' : ''} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => navigate('/exams/sessions')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700"
          >
            Manage Sessions <ArrowRight size={13} />
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 uppercase tracking-wide">
            <Filter size={12} /> Dashboard Scope Filters
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={() => setFilters({})}
              className="text-xs text-primary-600 hover:underline font-medium"
            >
              Clear all filters
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2">
          <select aria-label="Academic Year" value={filters.academicYearId || ''} onChange={(e) => setFilter('academicYearId', e.target.value)} className={selectCls}>
            <option value="">All Academic Years</option>
            {(yearsData?.items || []).map((y: any) => (
              <option key={y._id} value={y._id}>{y.label || y.code}</option>
            ))}
          </select>
          <select aria-label="Semester" value={filters.semesterId || ''} onChange={(e) => setFilter('semesterId', e.target.value)} className={selectCls}>
            <option value="">All Semesters</option>
            {(semData?.items || []).map((sem: any) => (
              <option key={sem._id} value={sem._id}>Sem {sem.number} ({sem.year})</option>
            ))}
          </select>
          <select aria-label="Programme" value={filters.programmeId || ''} onChange={(e) => setFilter('programmeId', e.target.value)} className={selectCls}>
            <option value="">All Programmes</option>
            {(progData?.items || []).map((p: any) => (
              <option key={p._id} value={p._id}>{p.code} — {p.name}</option>
            ))}
          </select>
          <select aria-label="Department" value={filters.departmentId || ''} onChange={(e) => setFilter('departmentId', e.target.value)} className={selectCls}>
            <option value="">All Departments</option>
            {(deptData?.items || []).map((d: any) => (
              <option key={d._id} value={d._id}>{d.code} — {d.name}</option>
            ))}
          </select>
          <select aria-label="Examination Session" value={filters.examSessionId || ''} onChange={(e) => setFilter('examSessionId', e.target.value)} className={selectCls}>
            <option value="">All Sessions</option>
            {(sessData?.items || []).map((ses: any) => (
              <option key={ses._id} value={ses._id}>{ses.code}</option>
            ))}
          </select>
          <select aria-label="Exam Type" value={filters.examType || ''} onChange={(e) => setFilter('examType', e.target.value)} className={selectCls}>
            <option value="">All Exam Types</option>
            {['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'].map((t) => (
              <option key={t} value={t} className="capitalize">{t}</option>
            ))}
          </select>
          <select aria-label="Regulation" value={filters.regulationId || ''} onChange={(e) => setFilter('regulationId', e.target.value)} className={selectCls}>
            <option value="">All Regulations</option>
            {(regData?.items || []).map((r: any) => (
              <option key={r._id} value={r._id}>{r.code}</option>
            ))}
          </select>
        </div>
      </div>

      {isError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-sm text-red-700">
          Failed to load dashboard metrics: {(error as any)?.response?.data?.error || (error as any)?.message || 'Unknown error'}
        </div>
      )}

      {/* Summary KPIs (2 balanced rows × 5 cards) */}
      <div>
        <h3 className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-2">Live Examination Metrics</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          <StatCard
            label="Active Sessions"
            value={s?.activeExamSessions ?? 0}
            icon={CalendarClock}
            color="bg-indigo-50 text-indigo-600"
            trend={s?.totalSessions !== undefined ? `of ${s.totalSessions} total cycles` : undefined}
            loading={isLoading}
            to="/exams/sessions"
          />
          <StatCard
            label="Registered Students"
            value={s?.registeredStudents ?? s?.totalRegistrations ?? 0}
            icon={Users}
            color="bg-blue-50 text-blue-600"
            trend={`${s?.totalRegistrations ?? 0} registration records`}
            loading={isLoading}
          />
          <StatCard
            label="Eligible / Ineligible"
            value={`${s?.eligibleStudents ?? 0} / ${s?.ineligibleStudents ?? 0}`}
            icon={CheckCircle2}
            color="bg-emerald-50 text-emerald-600"
            trend={`${s?.pendingEligibilityVerification ?? 0} pending checks`}
            loading={isLoading}
          />
          <StatCard
            label="Fee Clearance"
            value={s?.feeClearanceRate !== null && s?.feeClearanceRate !== undefined ? `${s.feeClearanceRate}%` : '—'}
            icon={IndianRupee}
            color="bg-green-50 text-green-600"
            trend={`${s?.feeClearedRegistrations ?? 0} / ${s?.activeRegistrations ?? s?.totalRegistrations ?? 0} cleared`}
            loading={isLoading}
          />
          <StatCard
            label="Hall Ticket Readiness"
            value={`${s?.hallTicketsIssued ?? 0} / ${s?.hallTicketDenominator ?? s?.hallTicketsGenerated ?? 0}`}
            icon={Ticket}
            color="bg-teal-50 text-teal-600"
            trend={`${s?.hallTicketsGenerated ?? 0} generated · Issued/Eligible`}
            loading={isLoading}
            to="/exams/hall-tickets"
          />
          <StatCard
            label="Seating & Invigilation"
            value={`${s?.publishedSeatingCount ?? 0} / ${s?.publishedRostersCount ?? 0}`}
            icon={ShieldCheck}
            color="bg-violet-50 text-violet-600"
            trend={`${s?.allocatedRoomsCount ?? 0} allocated room(s) · Plans/Rosters`}
            loading={isLoading}
            to="/exams/seating"
          />
          <StatCard
            label="Exam-Day Ops"
            value={`${s?.finalizedAttendanceCount ?? 0} · ${s?.reconciledBookletsCount ?? 0}`}
            icon={ClipboardCheck}
            color="bg-amber-50 text-amber-700"
            trend={`${s?.openIncidentsCount ?? 0} open incident(s) · ${s?.approvedAccommodationsCount ?? 0} accommodations`}
            loading={isLoading}
            to="/exams/operations"
          />
          <StatCard
            label="Upcoming Exams"
            value={s?.upcomingExams ?? 0}
            icon={ClipboardCheck}
            color="bg-sky-50 text-sky-600"
            trend="Future scheduled papers"
            loading={isLoading}
          />
          <StatCard
            label="Pending Marks Entry"
            value={s?.pendingMarksEntry ?? 0}
            icon={FileEdit}
            color="bg-orange-50 text-orange-600"
            trend={`of ${s?.expectedMarksCount ?? s?.eligibleRegistrations ?? 0} expected entries`}
            loading={isLoading}
          />
          <StatCard
            label="Pending Marks Verification"
            value={s?.pendingMarksVerification ?? 0}
            icon={ShieldCheck}
            color="bg-purple-50 text-purple-600"
            trend={`of ${s?.enteredMarksCount ?? 0} entered marks`}
            loading={isLoading}
          />
          <StatCard
            label="Published Results"
            value={s?.publishedResults ?? 0}
            icon={Globe}
            color="bg-emerald-50 text-emerald-700"
            trend={`${s?.pendingResultApproval ?? 0} awaiting approval`}
            loading={isLoading}
          />
          <StatCard
            label="Revaluation Requests"
            value={s?.revaluationRequests ?? 0}
            icon={RotateCcw}
            color="bg-cyan-50 text-cyan-600"
            trend={`${s?.pendingRevaluations ?? 0} open`}
            loading={isLoading}
          />
        </div>
      </div>

      {/* Action Items + Readiness Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Readiness Progress */}
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <h3 className="text-base font-semibold text-navy mb-1">Examination Readiness</h3>
          <p className="text-xs text-gray-500 mb-4">Operational readiness computed from persisted MongoDB records.</p>
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10 w-full rounded-lg" />)}
            </div>
          ) : (
            <div className="space-y-3.5">
              {(data?.readiness || []).map((stage) => (
                <div key={stage.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-gray-800">{stage.label}</span>
                      <Badge variant={READINESS_BADGE[stage.status]}>{stage.status.replace('_', ' ')}</Badge>
                    </div>
                    <span className="font-mono text-gray-600">
                      {stage.available && stage.percent !== null ? `${stage.percent}%` : 'Future phase'}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-gray-100 overflow-hidden">
                    {stage.available && stage.percent !== null ? (
                      <div
                        className={`h-full rounded-full transition-all ${stage.status === 'ready' ? 'bg-emerald-500' : stage.status === 'in_progress' ? 'bg-primary-500' : 'bg-amber-400'}`}
                        style={{ width: `${stage.percent}%` }}
                      />
                    ) : (
                      <div className="h-full w-full bg-gray-200/70" />
                    )}
                  </div>
                  <p className="text-[11px] text-gray-500">{stage.detail}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Action Items */}
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <h3 className="text-base font-semibold text-navy mb-1">Action Items & Configuration Alerts</h3>
          <p className="text-xs text-gray-500 mb-4">Missing grading rules, unlinked sessions, and active setup items.</p>
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
            </div>
          ) : (data?.actionItems || []).length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              All Phase 1 examination configurations, policies, and sessions look healthy.
            </div>
          ) : (
            <div className="space-y-3">
              {(data?.actionItems || []).map((item) => (
                <div
                  key={item.id}
                  className={`rounded-lg border p-3.5 ${
                    item.severity === 'warning'
                      ? 'bg-amber-50/70 border-amber-200'
                      : item.severity === 'action'
                        ? 'bg-indigo-50/60 border-indigo-200'
                        : 'bg-sky-50/60 border-sky-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      {item.severity === 'warning' ? (
                        <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                      ) : (
                        <Info size={16} className="text-indigo-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="text-sm font-medium text-navy-dark">{item.title}</p>
                        <p className="text-xs text-gray-600 mt-0.5">{item.detail}</p>
                      </div>
                    </div>
                    {item.to && item.ctaLabel && (
                      <button
                        type="button"
                        onClick={() => navigate(item.to!)}
                        className="shrink-0 px-2.5 py-1 bg-white border border-gray-300 rounded-md text-xs font-medium text-navy hover:bg-gray-50"
                      >
                        {item.ctaLabel}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Examination Sessions Overview */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-base font-semibold text-navy">Examination Sessions Overview</h3>
            <p className="text-xs text-gray-500">Recent and active examination cycles with live registration counts.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/exams/sessions')}
            className="text-xs font-medium text-primary-600 hover:underline"
          >
            View all sessions →
          </button>
        </div>
        <DataTable
          loading={isLoading}
          data={data?.sessionsOverview || []}
          rowKey={(r) => r._id}
          onRowClick={() => navigate('/exams/sessions')}
          emptyMessage="No examination sessions match the selected filters."
          columns={[
            {
              key: 'name',
              label: 'Session',
              className: 'min-w-[240px] max-w-[340px]',
              render: (r) => (
                <div>
                  <div className="font-medium text-navy leading-snug">{r.name}</div>
                  <div className="text-[11px] font-mono text-gray-500 mt-0.5">{r.code}</div>
                </div>
              ),
            },
            {
              key: 'examType',
              label: 'Type',
              className: 'whitespace-nowrap',
              render: (r) => <Badge variant="info"><span className="capitalize">{r.examType}</span></Badge>,
            },
            {
              key: 'academicYear',
              label: 'Year / Semester',
              className: 'whitespace-nowrap',
              render: (r) => (
                <div className="text-xs">
                  <div>{r.academicYear?.code || '—'}</div>
                  <div className="text-gray-500">
                    {(r.semesters || []).map((sem: any) => `Sem ${sem.number}`).join(', ') || 'All sems'}
                  </div>
                </div>
              ),
            },
            {
              key: 'registrationWindow',
              label: 'Registration Dates',
              className: 'whitespace-nowrap',
              render: (r) => (
                <span className="text-xs text-gray-600 tabular-nums">
                  {formatDateRange(r.registrationOpenAt, r.registrationCloseAt)}
                </span>
              ),
            },
            {
              key: 'examDates',
              label: 'Exam Period',
              className: 'whitespace-nowrap',
              render: (r) => (
                <span className="text-xs text-gray-600 tabular-nums">
                  {formatDateRange(r.examStartDate, r.examEndDate)}
                </span>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              className: 'whitespace-nowrap',
              render: (r) => <Badge variant={STATUS_BADGE[r.status]}>{r.status.replace('_', ' ')}</Badge>,
            },
            {
              key: 'registrationCount',
              label: 'Progress',
              className: 'whitespace-nowrap',
              render: (r) => (
                <div className="text-xs text-gray-600">
                  <span className="font-medium text-navy">{r.registrationCount}</span> reg · {r.scheduleCount} sched · {r.hallTicketsIssued} HT
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* Upcoming Published Examination Schedules */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-base font-semibold text-navy">Scheduled Examinations</h3>
            <p className="text-xs text-gray-500">Existing scheduled examinations from MongoDB matching current filters.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/exams/timetable')}
            className="text-xs font-medium text-primary-600 hover:underline"
          >
            Manage examination timetable →
          </button>
        </div>
        <DataTable
          loading={isLoading}
          data={data?.upcomingSchedules || []}
          rowKey={(r) => r._id}
          emptyMessage="No published examination schedules match the current filters."
          columns={[
            {
              key: 'course',
              label: 'Course',
              render: (r) => r.courseId ? <span className="font-medium text-navy">{r.courseId.code} — {r.courseId.name}</span> : '—',
            },
            {
              key: 'semester',
              label: 'Semester',
              render: (r) => r.semesterId ? `Sem ${r.semesterId.number} (${r.semesterId.year})` : '—',
            },
            {
              key: 'examType',
              label: 'Type',
              render: (r) => <Badge variant="info"><span className="capitalize">{r.examType}</span></Badge>,
            },
            {
              key: 'date',
              label: 'Date & Time',
              render: (r) => (
                <span className="text-xs text-gray-700">
                  {new Date(r.date).toLocaleDateString('en-IN')} · {r.startTime}–{r.endTime}
                </span>
              ),
            },
            {
              key: 'venue',
              label: 'Venue',
              render: (r) => r.venue || '—',
            },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <Badge variant="success">{r.status}</Badge>,
            },
          ]}
        />
      </div>
    </div>
  );
}
