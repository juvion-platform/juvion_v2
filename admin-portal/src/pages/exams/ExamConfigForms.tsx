import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus, Trash2, AlertTriangle, Lock, Info, ArrowDownWideNarrow } from 'lucide-react';
import EntityPicker from '../../components/ui/EntityPicker';
import { listCourses, listProgrammes, listRegulations } from '../../services/academics';
import { listFaculty } from '../../services/people';
import { listExamRooms } from '../../services/exam-config';

const inp = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none disabled:bg-gray-100 disabled:text-gray-600';
const lbl = 'block text-xs font-medium text-gray-700 mb-1';
const EXAM_TYPE_OPTIONS = ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'];

interface FormProps {
  initial: any | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (payload: Record<string, unknown>) => void;
}

function FormActions({ saving, onCancel, disabled, submitLabel = 'Save' }: { saving: boolean; onCancel: () => void; disabled?: boolean; submitLabel?: string }) {
  return (
    <div className="flex justify-end gap-2 pt-3 border-t">
      <button type="button" onClick={onCancel} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
      <button type="submit" disabled={saving || disabled} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
        {saving ? 'Saving…' : submitLabel}
      </button>
    </div>
  );
}

// ─── 1. Exam Room Form ─────────────────────────────────────────────────────

export function ExamRoomForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [code, setCode] = useState(initial?.code || '');
  const [name, setName] = useState(initial?.name || '');
  const [building, setBuilding] = useState(initial?.building || '');
  const [floor, setFloor] = useState<string>(initial?.floor !== undefined ? String(initial.floor) : '');
  const [capacity, setCapacity] = useState<number>(initial?.capacity ?? 60);
  const [useGrid, setUseGrid] = useState<boolean>(Boolean(initial?.layout?.rows && initial?.layout?.cols));
  const [rows, setRows] = useState<number>(initial?.layout?.rows ?? 6);
  const [cols, setCols] = useState<number>(initial?.layout?.cols ?? 10);
  const [approvedFor, setApprovedFor] = useState<string[]>(initial?.approvedFor ?? ['regular']);
  const [status, setStatus] = useState<string>(initial?.status || 'active');

  const gridCapacityErr = useGrid && rows * cols < capacity
    ? `Grid seats (${rows} × ${cols} = ${rows * cols}) must cover capacity (${capacity}).`
    : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (gridCapacityErr) return;
        onSubmit({
          code: code.trim(),
          name: name.trim(),
          ...(building.trim() ? { building: building.trim() } : {}),
          ...(floor !== '' ? { floor: Number(floor) } : {}),
          capacity: Number(capacity),
          ...(useGrid ? { layout: { rows: Number(rows), cols: Number(cols) } } : {}),
          approvedFor,
          status,
        });
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Room Code *</label>
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. EX-MB101" className={inp} />
        </div>
        <div className="md:col-span-2">
          <label className={lbl}>Room Name *</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main Block Hall 101" className={inp} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label className={lbl}>Building</label>
          <input value={building} onChange={(e) => setBuilding(e.target.value)} placeholder="Block A" className={inp} />
        </div>
        <div>
          <label className={lbl}>Floor</label>
          <input type="number" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="1" className={inp} />
        </div>
        <div>
          <label className={lbl}>Capacity *</label>
          <input required type="number" min={1} max={2000} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="maintenance">Maintenance</option>
          </select>
        </div>
      </div>

      <div className="border rounded-lg p-3 bg-gray-50 space-y-2">
        <label className="flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
          <input type="checkbox" checked={useGrid} onChange={(e) => setUseGrid(e.target.checked)} />
          Define seating grid layout (for automated seating plans)
        </label>
        {useGrid && (
          <div className="grid grid-cols-3 gap-3 items-end">
            <div>
              <label className={lbl}>Rows</label>
              <input type="number" min={1} max={200} value={rows} onChange={(e) => setRows(Number(e.target.value))} className={inp} />
            </div>
            <div>
              <label className={lbl}>Columns (Seats / Row)</label>
              <input type="number" min={1} max={200} value={cols} onChange={(e) => setCols(Number(e.target.value))} className={inp} />
            </div>
            <div className="text-xs text-gray-600 pb-2">
              Grid seats: <strong>{rows * cols}</strong>
            </div>
          </div>
        )}
        {gridCapacityErr && <div className="text-xs text-red-600">{gridCapacityErr}</div>}
      </div>

      <div>
        <label className={lbl}>Approved For Exam Types</label>
        <div className="flex flex-wrap gap-3 text-xs">
          {EXAM_TYPE_OPTIONS.map((t) => (
            <label key={t} className="flex items-center gap-1.5 capitalize cursor-pointer">
              <input
                type="checkbox"
                checked={approvedFor.includes(t)}
                onChange={() => setApprovedFor(approvedFor.includes(t) ? approvedFor.filter((x) => x !== t) : [...approvedFor, t])}
              />
              {t}
            </label>
          ))}
        </div>
      </div>

      <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(gridCapacityErr)} />
    </form>
  );
}

// ─── 2. Evaluator Form ─────────────────────────────────────────────────────

export function EvaluatorForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [kind, setKind] = useState<'internal' | 'external' | 'cross_college'>(initial?.kind || 'internal');
  const [personId, setPersonId] = useState<string>(initial?.personId || '');
  const [name, setName] = useState<string>(initial?.name || '');
  const [email, setEmail] = useState<string>(initial?.email || '');
  const [phone, setPhone] = useState<string>(initial?.phone || '');
  const [designation, setDesignation] = useState<string>(initial?.designation || '');
  const [externalInstitution, setExternalInstitution] = useState<string>(initial?.externalInstitution || '');
  const [subjectsText, setSubjectsText] = useState<string>((initial?.subjectsApproved || []).join(', '));
  const [honorarium, setHonorarium] = useState<string>(initial?.honorariumPerScript !== undefined ? String(initial.honorariumPerScript) : '50');
  const [status, setStatus] = useState<string>(initial?.status || 'active');
  const [facultyItems, setFacultyItems] = useState<any[]>([]);

  const extMissing = (kind === 'external' || kind === 'cross_college') && !externalInstitution.trim()
    ? 'Institution name is required for external / cross-college evaluators.'
    : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (extMissing) return;
        const subjectsApproved = subjectsText.split(',').map((s) => s.trim()).filter(Boolean);
        onSubmit({
          kind,
          ...(kind === 'internal' && personId ? { personId } : {}),
          name: name.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(designation.trim() ? { designation: designation.trim() } : {}),
          ...(externalInstitution.trim() ? { externalInstitution: externalInstitution.trim() } : {}),
          subjectsApproved,
          ...(honorarium !== '' ? { honorariumPerScript: Number(honorarium) } : {}),
          status,
        });
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Evaluator Kind *</label>
          <select value={kind} onChange={(e) => setKind(e.target.value as any)} className={inp}>
            <option value="internal">Internal Faculty</option>
            <option value="external">External Evaluator</option>
            <option value="cross_college">Cross-College Evaluator</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
      </div>

      {kind === 'internal' && (
        <div>
          <label className={lbl}>Link Existing Faculty Record (prevents duplicate faculty master entries)</label>
          <EntityPicker
            queryKey={['faculty-evaluator-picker']}
            fetcher={async (s) => {
              const res = await listFaculty(1, 25, 'active', s);
              setFacultyItems(res.items || []);
              return res;
            }}
            value={personId}
            onChange={(pid) => {
              setPersonId(pid);
              const match = facultyItems.find((f: any) => (f.personId?._id || f.personId) === pid);
              if (match?.person) {
                setName(match.person.name || '');
                if (match.person.email) setEmail(match.person.email);
                if (match.person.phone) setPhone(match.person.phone);
                if (match.designation) setDesignation(match.designation);
              }
            }}
            getId={(f: any) => f.personId?._id || f.personId}
            getLabel={(f: any) => f.person?.name || f.employeeId}
            getHint={(f: any) => `${f.department?.code || ''} · ${f.designation || 'Faculty'}`}
            fallbackLabel={name || personId}
            placeholder="Search JIT Faculty…"
          />
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Full Name *</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Designation</label>
          <input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. Associate Professor" className={inp} />
        </div>
        <div>
          <label className={lbl}>Email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Phone</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inp} />
        </div>
      </div>

      {kind !== 'internal' && (
        <div>
          <label className={lbl}>External Institution *</label>
          <input required value={externalInstitution} onChange={(e) => setExternalInstitution(e.target.value)} placeholder="e.g. NIT Warangal" className={inp} />
        </div>
      )}
      {extMissing && <div className="text-xs text-red-600">{extMissing}</div>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="md:col-span-2">
          <label className={lbl}>Approved Subject Codes (comma separated, empty = all)</label>
          <input value={subjectsText} onChange={(e) => setSubjectsText(e.target.value)} placeholder="e.g. CS101, CS201" className={inp} />
        </div>
        <div>
          <label className={lbl}>Honorarium / Script (₹)</label>
          <input type="number" min={0} value={honorarium} onChange={(e) => setHonorarium(e.target.value)} className={inp} />
        </div>
      </div>

      <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(extMissing)} />
    </form>
  );
}

// ─── 3. Grade Template Form ────────────────────────────────────────────────

export function GradeTemplateForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const locked = Boolean(initial?.isLockedByPolicy);
  const [name, setName] = useState(initial?.name || '');
  const [scheme, setScheme] = useState<'absolute' | 'relative'>(initial?.scheme || 'absolute');
  const [basis, setBasis] = useState<'marks' | 'percentage'>(initial?.basis || 'percentage');
  const [maxMarks, setMaxMarks] = useState<number>(initial?.maxMarks ?? 100);
  const [programmeId, setProgrammeId] = useState(initial?.programmeId || '');
  const [regulationId, setRegulationId] = useState(initial?.regulationId || '');
  const [status, setStatus] = useState(initial?.status || 'active');
  const [description, setDescription] = useState(initial?.description || '');
  const [bands, setBands] = useState<Array<{ letter: string; minValue: number; gradePoint?: number; remark?: string }>>(() => {
    const src = initial?.bands?.length
      ? initial.bands
      : [
          { letter: 'O', minValue: 90, gradePoint: 10, remark: 'Outstanding' },
          { letter: 'A+', minValue: 80, gradePoint: 9, remark: 'Excellent' },
          { letter: 'A', minValue: 70, gradePoint: 8, remark: 'Good' },
          { letter: 'F', minValue: 0, gradePoint: 0, remark: 'Fail' },
        ];
    return [...src].sort((a, b) => Number(b.minValue) - Number(a.minValue));
  });

  const sortBandsDescending = () =>
    setBands((prev) => [...prev].sort((a, b) => Number(b.minValue) - Number(a.minValue)));

  const { data: progsData } = useQuery({ queryKey: ['academics', 'programmes', 'cfg'], queryFn: () => listProgrammes(1, 50) });
  const { data: regsData } = useQuery({ queryKey: ['academics', 'regulations', 'cfg'], queryFn: () => listRegulations(1, 50) });

  const validationError = useMemo(() => {
    if (basis === 'marks' && (!maxMarks || maxMarks <= 0)) return 'Maximum marks must be positive when grading by marks.';
    if (bands.length === 0) return 'At least one grade band is required.';
    const FAIL_RE = /^(F|FAIL|U|AB|ABSENT|W)$/i;
    const letters = new Set<string>();
    const mins = new Set<number>();
    for (const b of bands) {
      if (!b.letter.trim()) return 'Every band must have a grade letter.';
      const lk = b.letter.trim().toUpperCase();
      if (letters.has(lk)) return `Duplicate grade letter "${b.letter}".`;
      letters.add(lk);
      if (mins.has(b.minValue)) return `Duplicate cutoff minValue (${b.minValue}).`;
      mins.add(b.minValue);
      if (b.minValue < 0) return 'Minimum cutoff cannot be negative.';
      if (basis === 'percentage' && b.minValue > 100) return 'Percentage cutoff cannot exceed 100.';
      if (basis === 'marks' && b.minValue > maxMarks) return `Cutoff cannot exceed maxMarks (${maxMarks}).`;
      if (FAIL_RE.test(b.letter.trim()) && b.gradePoint !== undefined && b.gradePoint > 0) {
        return `Fail grade "${b.letter}" must have 0 grade points.`;
      }
    }
    if (bands.length > 1) {
      const sorted = bands
        .map((b) => ({ ...b, isFail: FAIL_RE.test(b.letter.trim()) }))
        .sort((a, b) => b.minValue - a.minValue);
      const nonFail = sorted.filter((b) => !b.isFail);
      const minPass = nonFail.length > 0 ? nonFail[nonFail.length - 1]!.minValue : Infinity;
      for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i]!;
        if (cur.isFail && cur.minValue >= minPass) {
          return `Fail grade "${cur.letter}" cutoff must be strictly lower than all passing grades.`;
        }
        if (i > 0) {
          const prev = sorted[i - 1]!;
          if (prev.gradePoint !== undefined && cur.gradePoint !== undefined && cur.gradePoint > prev.gradePoint) {
            return `Band "${cur.letter}" (${cur.minValue}) cannot have higher grade points than "${prev.letter}" (${prev.gradePoint}).`;
          }
        }
      }
    }
    return null;
  }, [bands, basis, maxMarks]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (locked || validationError) return;
        onSubmit({
          name: name.trim(),
          scheme,
          basis,
          ...(basis === 'marks' || maxMarks ? { maxMarks: Number(maxMarks) } : {}),
          bands: [...bands]
            .sort((a, b) => Number(b.minValue) - Number(a.minValue))
            .map((b) => ({
              letter: b.letter.trim(),
              minValue: Number(b.minValue),
              ...(b.gradePoint !== undefined ? { gradePoint: Number(b.gradePoint) } : {}),
              ...(b.remark?.trim() ? { remark: b.remark.trim() } : {}),
            })),
          ...(programmeId ? { programmeId } : {}),
          ...(regulationId ? { regulationId } : {}),
          status,
          ...(description.trim() ? { description: description.trim() } : {}),
        });
      }}
      className="space-y-4"
    >
      {locked && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
          <Lock size={14} className="shrink-0" />
          <span>This Grade Template is referenced by an immutable published examination policy and cannot be edited in place. Create a new template instead.</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Template Name *</label>
          <input required disabled={locked} value={name} onChange={(e) => setName(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select disabled={locked} value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div>
          <label className={lbl}>Scheme</label>
          <select disabled={locked} value={scheme} onChange={(e) => setScheme(e.target.value as any)} className={inp}>
            <option value="absolute">Absolute</option>
            <option value="relative">Relative</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Basis</label>
          <select disabled={locked} value={basis} onChange={(e) => setBasis(e.target.value as any)} className={inp}>
            <option value="percentage">Percentage</option>
            <option value="marks">Raw Marks</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Max Marks</label>
          <input type="number" min={1} disabled={locked} value={maxMarks} onChange={(e) => setMaxMarks(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Regulation</label>
          <select disabled={locked} value={regulationId} onChange={(e) => setRegulationId(e.target.value)} className={inp}>
            <option value="">College-wide</option>
            {(regsData?.items || []).map((r: any) => <option key={r._id} value={r._id}>{r.code}</option>)}
          </select>
        </div>
      </div>

      <div>
        <label className={lbl}>Programme (optional)</label>
        <select disabled={locked} value={programmeId} onChange={(e) => setProgrammeId(e.target.value)} className={inp}>
          <option value="">All Programmes</option>
          {(progsData?.items || []).map((p: any) => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
        </select>
      </div>

      {/* Grade Bands Editor */}
      <div className="border rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-xs font-semibold text-navy">Grade Bands</span>
            <span className="text-[11px] text-gray-500">Ordered highest → lowest minimum marks</span>
          </div>
          {!locked && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={sortBandsDescending}
                className="inline-flex items-center gap-1 text-xs text-gray-600 font-medium hover:text-navy"
                title="Sort grade bands in descending order of minimum marks"
              >
                <ArrowDownWideNarrow size={13} /> Sort Descending
              </button>
              <button
                type="button"
                onClick={() => setBands([...bands, { letter: '', minValue: 0, gradePoint: 0, remark: '' }])}
                className="inline-flex items-center gap-1 text-xs text-primary-600 font-medium hover:underline"
              >
                <Plus size={13} /> Add Band
              </button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-12 gap-2 px-1 text-[11px] font-medium text-gray-500">
          <span className="col-span-2">Grade</span>
          <span className="col-span-3">{basis === 'percentage' ? 'Minimum Marks (%)' : 'Minimum Marks'}</span>
          <span className="col-span-2">Grade Points</span>
          <span className="col-span-4">Description</span>
          <span className="col-span-1" />
        </div>
        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {bands.map((b, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              <input aria-label={`Grade letter row ${i + 1}`} disabled={locked} placeholder="Grade" value={b.letter} onChange={(e) => setBands(bands.map((row, idx) => idx === i ? { ...row, letter: e.target.value } : row))} className={`${inp} col-span-2`} />
              <input aria-label={`Minimum marks row ${i + 1}`} disabled={locked} type="number" step="0.01" placeholder="Min" value={b.minValue} onChange={(e) => setBands(bands.map((row, idx) => idx === i ? { ...row, minValue: Number(e.target.value) } : row))} className={`${inp} col-span-3`} />
              <input aria-label={`Grade points row ${i + 1}`} disabled={locked} type="number" step="0.1" min={0} max={10} placeholder="GP" value={b.gradePoint ?? ''} onChange={(e) => setBands(bands.map((row, idx) => idx === i ? { ...row, gradePoint: Number(e.target.value) } : row))} className={`${inp} col-span-2`} />
              <input aria-label={`Description row ${i + 1}`} disabled={locked} placeholder="Description" value={b.remark || ''} onChange={(e) => setBands(bands.map((row, idx) => idx === i ? { ...row, remark: e.target.value } : row))} className={`${inp} col-span-4`} />
              {!locked && bands.length > 1 && (
                <button type="button" onClick={() => setBands(bands.filter((_, idx) => idx !== i))} className="col-span-1 p-1 text-red-500 hover:bg-red-50 rounded">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
        {validationError && <div className="text-xs text-red-600 pt-1">{validationError}</div>}
      </div>

      <div>
        <label className={lbl}>Description</label>
        <input disabled={locked} value={description} onChange={(e) => setDescription(e.target.value)} className={inp} />
      </div>

      {locked ? (
        <div className="flex justify-end pt-3 border-t">
          <button type="button" onClick={onCancel} className="px-4 py-2 border rounded-lg text-sm">Close</button>
        </div>
      ) : (
        <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(validationError)} />
      )}
    </form>
  );
}

// ─── 4. Exam Centre Template Form ──────────────────────────────────────────

export function CentreTemplateForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [code, setCode] = useState(initial?.code || '');
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [defaultDurationMinutes, setDefaultDurationMinutes] = useState<number>(initial?.defaultDurationMinutes ?? 180);
  const [applicableExamTypes, setApplicableExamTypes] = useState<string[]>(initial?.applicableExamTypes ?? ['regular']);
  const [status, setStatus] = useState<string>(initial?.status || 'active');
  const [rooms, setRooms] = useState<Array<{ examRoomId: string; invigilatorCount: number; capacityOverride?: number }>>(
    initial?.rooms || [],
  );

  const { data: roomsData } = useQuery({ queryKey: ['exam-config', 'rooms', 'all'], queryFn: () => listExamRooms(1, 100) });

  const dupRoom = useMemo(() => {
    const ids = rooms.map((r) => r.examRoomId).filter(Boolean);
    return new Set(ids).size !== ids.length ? 'Each room may only be allocated once per template.' : null;
  }, [rooms]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (dupRoom) return;
        onSubmit({
          code: code.trim(),
          name: name.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          defaultDurationMinutes: Number(defaultDurationMinutes),
          applicableExamTypes,
          rooms: rooms.filter((r) => r.examRoomId).map((r) => ({
            examRoomId: r.examRoomId,
            invigilatorCount: Number(r.invigilatorCount),
            ...(r.capacityOverride ? { capacityOverride: Number(r.capacityOverride) } : {}),
          })),
          status,
        });
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Code *</label>
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="CTR-ENDSEM" className={inp} />
        </div>
        <div className="md:col-span-2">
          <label className={lbl}>Centre Template Name *</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} className={inp} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Default Duration (min)</label>
          <input type="number" min={15} max={480} value={defaultDurationMinutes} onChange={(e) => setDefaultDurationMinutes(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Description</label>
          <input value={description} onChange={(e) => setDescription(e.target.value)} className={inp} />
        </div>
      </div>

      <div>
        <label className={lbl}>Applicable Exam Types</label>
        <div className="flex flex-wrap gap-3 text-xs">
          {EXAM_TYPE_OPTIONS.map((t) => (
            <label key={t} className="flex items-center gap-1.5 capitalize">
              <input type="checkbox" checked={applicableExamTypes.includes(t)} onChange={() => setApplicableExamTypes(applicableExamTypes.includes(t) ? applicableExamTypes.filter((x) => x !== t) : [...applicableExamTypes, t])} />
              {t}
            </label>
          ))}
        </div>
      </div>

      <div className="border rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-navy">Room & Invigilator Allocations</span>
          <button
            type="button"
            onClick={() => setRooms([...rooms, { examRoomId: '', invigilatorCount: 2 }])}
            className="inline-flex items-center gap-1 text-xs text-primary-600 font-medium hover:underline"
          >
            <Plus size={13} /> Add Room
          </button>
        </div>
        {rooms.length > 0 && (
          <div className="hidden md:grid md:grid-cols-12 gap-2 px-1 text-[11px] font-medium text-gray-500">
            <span className="col-span-6">Examination Room</span>
            <span className="col-span-2">Invigilator Count</span>
            <span className="col-span-3">Capacity Override</span>
            <span className="col-span-1 text-right">Actions</span>
          </div>
        )}
        {rooms.map((r, i) => (
          <div key={i} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center border md:border-0 rounded p-2 md:p-0">
            <div className="md:col-span-6">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Examination Room</span>
              <select
                aria-label={`Examination Room row ${i + 1}`}
                value={r.examRoomId}
                onChange={(e) => setRooms(rooms.map((row, idx) => idx === i ? { ...row, examRoomId: e.target.value } : row))}
                className={inp}
              >
                <option value="">Select Exam Room…</option>
                {(roomsData?.items || []).map((rm: any) => (
                  <option key={rm._id} value={rm._id}>{rm.code} — {rm.name} (Cap {rm.capacity})</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Invigilator Count</span>
              <input aria-label={`Invigilator Count row ${i + 1}`} type="number" min={0} placeholder="Invigilators" value={r.invigilatorCount} onChange={(e) => setRooms(rooms.map((row, idx) => idx === i ? { ...row, invigilatorCount: Number(e.target.value) } : row))} className={inp} title="Invigilator Count" />
            </div>
            <div className="md:col-span-3">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Capacity Override</span>
              <input aria-label={`Capacity Override row ${i + 1}`} type="number" min={1} placeholder="Optional override" value={r.capacityOverride ?? ''} onChange={(e) => setRooms(rooms.map((row, idx) => idx === i ? { ...row, capacityOverride: e.target.value ? Number(e.target.value) : undefined } : row))} className={inp} title="Capacity Override" />
            </div>
            <div className="md:col-span-1 flex justify-end">
              <button type="button" onClick={() => setRooms(rooms.filter((_, idx) => idx !== i))} className="p-1.5 text-red-500 hover:bg-red-50 rounded" aria-label={`Remove room row ${i + 1}`} title="Remove room">
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {dupRoom && <div className="text-xs text-red-600">{dupRoom}</div>}
      </div>

      <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(dupRoom)} />
    </form>
  );
}

// ─── 5. Question Paper Schema Form ─────────────────────────────────────────

export function QuestionPaperSchemaForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [name, setName] = useState(initial?.name || '');
  const [examType, setExamType] = useState(initial?.examType || 'regular');
  const [programmeId, setProgrammeId] = useState(initial?.programmeId || '');
  const [regulationId, setRegulationId] = useState(initial?.regulationId || '');
  const [courseId, setCourseId] = useState(initial?.courseId || '');
  const [durationMinutes, setDurationMinutes] = useState<number>(initial?.durationMinutes ?? 180);
  const [totalMarks, setTotalMarks] = useState<number>(initial?.totalMarks ?? 70);
  const [generalInstructions, setGeneralInstructions] = useState(initial?.generalInstructions || '');
  const [status, setStatus] = useState(initial?.status || 'draft');
  const [sections, setSections] = useState<Array<{ name: string; questionCount: number; marksPerQuestion: number; internalChoice: boolean; rubricTag?: string }>>(
    initial?.sections?.length
      ? initial.sections
      : [
          { name: 'Part A', questionCount: 5, marksPerQuestion: 2, internalChoice: false, rubricTag: 'Understand' },
          { name: 'Part B', questionCount: 5, marksPerQuestion: 12, internalChoice: true, rubricTag: 'Analyze' },
        ],
  );

  const { data: progsData } = useQuery({ queryKey: ['academics', 'programmes', 'qp'], queryFn: () => listProgrammes(1, 50) });
  const { data: regsData } = useQuery({ queryKey: ['academics', 'regulations', 'qp'], queryFn: () => listRegulations(1, 50) });

  const sectionSum = sections.reduce((acc, s) => acc + s.questionCount * s.marksPerQuestion, 0);
  const marksMismatch = Math.abs(sectionSum - totalMarks) > 0.001
    ? `Section total (${sectionSum}) must equal Total Marks (${totalMarks}).`
    : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (marksMismatch) return;
        onSubmit({
          name: name.trim(),
          examType: examType.trim(),
          ...(programmeId ? { programmeId } : {}),
          ...(regulationId ? { regulationId } : {}),
          ...(courseId ? { courseId } : {}),
          sections: sections.map((s) => ({
            name: s.name.trim(),
            questionCount: Number(s.questionCount),
            marksPerQuestion: Number(s.marksPerQuestion),
            internalChoice: Boolean(s.internalChoice),
            ...(s.rubricTag?.trim() ? { rubricTag: s.rubricTag.trim() } : {}),
          })),
          totalMarks: Number(totalMarks),
          durationMinutes: Number(durationMinutes),
          ...(generalInstructions.trim() ? { generalInstructions: generalInstructions.trim() } : {}),
          status,
        });
      }}
      className="space-y-4"
    >
      <div className="flex items-start justify-between gap-3 bg-sky-50 border border-sky-200 rounded-lg p-2.5 text-xs text-sky-800">
        <div className="flex items-start gap-2">
          <Info size={14} className="shrink-0 mt-0.5" />
          <span>This configures structural question-paper blueprints (sections, question counts, and marks). Encrypted question paper uploads, setter assignments, scrutiny, moderation, and controlled release are managed in Question Papers.</span>
        </div>
        <Link to="/exams/question-papers" className="shrink-0 font-semibold text-primary-700 hover:underline whitespace-nowrap">
          Open Question Papers →
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="md:col-span-2">
          <label className={lbl}>Blueprint Name *</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="draft">Draft</option>
            <option value="approved">Approved</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Exam Type *</label>
          <select value={examType} onChange={(e) => setExamType(e.target.value)} className={inp}>
            {EXAM_TYPE_OPTIONS.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Programme</label>
          <select value={programmeId} onChange={(e) => setProgrammeId(e.target.value)} className={inp}>
            <option value="">All Programmes</option>
            {(progsData?.items || []).map((p: any) => <option key={p._id} value={p._id}>{p.code}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Regulation</label>
          <select value={regulationId} onChange={(e) => setRegulationId(e.target.value)} className={inp}>
            <option value="">All Regulations</option>
            {(regsData?.items || []).map((r: any) => <option key={r._id} value={r._id}>{r.code}</option>)}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Course (optional)</label>
          <EntityPicker
            queryKey={['qp-course-picker']}
            fetcher={(s) => listCourses(1, 25, regulationId || undefined, s)}
            value={courseId}
            onChange={setCourseId}
            getId={(c: any) => c._id}
            getLabel={(c: any) => `${c.code} — ${c.name}`}
            placeholder="All courses"
          />
        </div>
        <div>
          <label className={lbl}>Duration (min) *</label>
          <input required type="number" min={15} max={480} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Total Marks *</label>
          <input required type="number" min={1} max={1000} value={totalMarks} onChange={(e) => setTotalMarks(Number(e.target.value))} className={inp} />
        </div>
      </div>

      <div className="border rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-navy">Paper Sections (Computed Sum: {sectionSum}M)</span>
          <button type="button" onClick={() => setSections([...sections, { name: `Part ${String.fromCharCode(65 + sections.length)}`, questionCount: 5, marksPerQuestion: 2, internalChoice: false }])} className="inline-flex items-center gap-1 text-xs text-primary-600 font-medium hover:underline">
            <Plus size={13} /> Add Section
          </button>
        </div>
        {sections.length > 0 && (
          <div className="hidden md:grid md:grid-cols-12 gap-2 px-1 text-[11px] font-medium text-gray-500">
            <span className="col-span-3">Section Name</span>
            <span className="col-span-2">Number of Questions</span>
            <span className="col-span-2">Marks per Question</span>
            <span className="col-span-2">Rubric / Cognitive Level</span>
            <span className="col-span-2">Internal Choice</span>
            <span className="col-span-1 text-right">Actions</span>
          </div>
        )}
        {sections.map((s, i) => (
          <div key={i} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs border md:border-0 rounded p-2 md:p-0">
            <div className="md:col-span-3">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Section Name</span>
              <input required aria-label={`Section Name row ${i + 1}`} placeholder="Section Name" value={s.name} onChange={(e) => setSections(sections.map((r, idx) => idx === i ? { ...r, name: e.target.value } : r))} className={inp} />
            </div>
            <div className="md:col-span-2">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Number of Questions</span>
              <input required aria-label={`Number of Questions row ${i + 1}`} type="number" min={1} placeholder="Qs" value={s.questionCount} onChange={(e) => setSections(sections.map((r, idx) => idx === i ? { ...r, questionCount: Number(e.target.value) } : r))} className={inp} title="Number of Questions" />
            </div>
            <div className="md:col-span-2">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Marks per Question</span>
              <input required aria-label={`Marks per Question row ${i + 1}`} type="number" min={0} placeholder="Marks/Q" value={s.marksPerQuestion} onChange={(e) => setSections(sections.map((r, idx) => idx === i ? { ...r, marksPerQuestion: Number(e.target.value) } : r))} className={inp} title="Marks per Question" />
            </div>
            <div className="md:col-span-2">
              <span className="block md:hidden text-[11px] font-medium text-gray-500 mb-0.5">Rubric / Cognitive Level</span>
              <input aria-label={`Rubric / Cognitive Level row ${i + 1}`} placeholder="Rubric / Level" value={s.rubricTag || ''} onChange={(e) => setSections(sections.map((r, idx) => idx === i ? { ...r, rubricTag: e.target.value } : r))} className={inp} />
            </div>
            <label className="md:col-span-2 flex items-center gap-1.5">
              <input type="checkbox" aria-label={`Internal Choice row ${i + 1}`} checked={s.internalChoice} onChange={(e) => setSections(sections.map((r, idx) => idx === i ? { ...r, internalChoice: e.target.checked } : r))} />
              <span className="md:hidden">Internal Choice</span>
              <span className="hidden md:inline">Choice</span>
            </label>
            <div className="md:col-span-1 flex justify-end">
              {sections.length > 1 && (
                <button type="button" onClick={() => setSections(sections.filter((_, idx) => idx !== i))} className="p-1.5 text-red-500 hover:bg-red-50 rounded" aria-label={`Remove section row ${i + 1}`} title="Remove section"><Trash2 size={14} /></button>
              )}
            </div>
          </div>
        ))}
        {marksMismatch && <div className="text-xs text-red-600">{marksMismatch}</div>}
      </div>

      <div>
        <label className={lbl}>General Instructions</label>
        <textarea rows={2} value={generalInstructions} onChange={(e) => setGeneralInstructions(e.target.value)} className={inp} />
      </div>

      <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(marksMismatch)} />
    </form>
  );
}

// ─── 6. Signature Versions Form ────────────────────────────────────────────

export function SignatureVersionsForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [role, setRole] = useState(initial?.role || '');
  const [label, setLabel] = useState(initial?.label || '');
  const [versions, setVersions] = useState<any[]>(
    initial?.versions?.length
      ? initial.versions.map((v: any) => ({
          ...v,
          validFrom: v.validFrom ? String(v.validFrom).slice(0, 10) : '',
          validUntil: v.validUntil ? String(v.validUntil).slice(0, 10) : '',
        }))
      : [
          {
            versionNumber: 1,
            holderName: '',
            holderDesignation: '',
            imageUrl: 'metadata://unconnected-storage/signatures/placeholder-v1.png',
            validFrom: new Date().toISOString().slice(0, 10),
            validUntil: '',
            status: 'active',
          },
        ],
  );

  const dupVersion = useMemo(() => {
    const nums = versions.map((v) => Number(v.versionNumber));
    return new Set(nums).size !== nums.length ? 'Version numbers must be unique.' : null;
  }, [versions]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (dupVersion) return;
        onSubmit({
          role: role.trim(),
          label: label.trim(),
          versions: versions.map((v) => ({
            versionNumber: Number(v.versionNumber),
            holderName: v.holderName.trim(),
            holderDesignation: v.holderDesignation.trim(),
            imageUrl: v.imageUrl.trim(),
            validFrom: v.validFrom,
            ...(v.validUntil ? { validUntil: v.validUntil } : {}),
            status: v.status,
          })),
        });
      }}
      className="space-y-4"
    >
      <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
        <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
        <span>
          <strong>Metadata Only:</strong> Binary signature image uploads require Phase 7 document storage integration. Store authorized signatory metadata and reference keys here; confidential signature image files are not exposed.
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Signatory Role Key *</label>
          <input required value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. controller_of_examinations" className={inp} />
        </div>
        <div>
          <label className={lbl}>Display Label *</label>
          <input required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Controller of Examinations" className={inp} />
        </div>
      </div>

      <div className="border rounded-lg p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-navy">Signatory Versions</span>
          <button
            type="button"
            onClick={() => {
              const nextNum = Math.max(0, ...versions.map((v) => Number(v.versionNumber))) + 1;
              setVersions([
                ...versions,
                {
                  versionNumber: nextNum,
                  holderName: '',
                  holderDesignation: '',
                  imageUrl: `metadata://unconnected-storage/signatures/${role || 'sig'}-v${nextNum}.png`,
                  validFrom: new Date().toISOString().slice(0, 10),
                  validUntil: '',
                  status: 'active',
                },
              ]);
            }}
            className="inline-flex items-center gap-1 text-xs text-primary-600 font-medium hover:underline"
          >
            <Plus size={13} /> Add Version
          </button>
        </div>

        <div className="space-y-2 max-h-64 overflow-y-auto">
          {versions.map((v, i) => (
            <div key={i} className="border rounded-lg p-2.5 bg-gray-50 space-y-2">
              <div className="grid grid-cols-12 gap-2 items-center">
                <input required type="number" min={1} value={v.versionNumber} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, versionNumber: Number(e.target.value) } : r))} className={`${inp} col-span-2`} title="Version #" />
                <input required placeholder="Holder Name *" value={v.holderName} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, holderName: e.target.value } : r))} className={`${inp} col-span-4`} />
                <input required placeholder="Designation *" value={v.holderDesignation} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, holderDesignation: e.target.value } : r))} className={`${inp} col-span-4`} />
                <select value={v.status} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, status: e.target.value } : r))} className={`${inp} col-span-2`}>
                  <option value="active">Active</option>
                  <option value="retired">Retired</option>
                </select>
              </div>
              <div className="grid grid-cols-12 gap-2 items-center text-xs">
                <input required placeholder="Metadata Asset Ref *" value={v.imageUrl} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, imageUrl: e.target.value } : r))} className={`${inp} col-span-6`} />
                <input required type="date" value={v.validFrom} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, validFrom: e.target.value } : r))} className={`${inp} col-span-3`} title="Valid From" />
                <input type="date" value={v.validUntil || ''} onChange={(e) => setVersions(versions.map((r, idx) => idx === i ? { ...r, validUntil: e.target.value } : r))} className={`${inp} col-span-3`} title="Valid Until" />
              </div>
            </div>
          ))}
        </div>
        {dupVersion && <div className="text-xs text-red-600">{dupVersion}</div>}
      </div>

      <FormActions saving={saving} onCancel={onCancel} disabled={Boolean(dupVersion)} />
    </form>
  );
}

// ─── 7. MOOC Subject Form ──────────────────────────────────────────────────

export function MoocSubjectForm({ initial, saving, onCancel, onSubmit }: FormProps) {
  const [code, setCode] = useState(initial?.code || '');
  const [title, setTitle] = useState(initial?.title || '');
  const [provider, setProvider] = useState(initial?.provider || 'NPTEL');
  const [providerCourseCode, setProviderCourseCode] = useState(initial?.providerCourseCode || '');
  const [providerUrl, setProviderUrl] = useState(initial?.providerUrl || '');
  const [credits, setCredits] = useState<number>(initial?.credits ?? 3);
  const [durationWeeks, setDurationWeeks] = useState<number>(initial?.durationWeeks ?? 12);
  const [equivalentCourseId, setEquivalentCourseId] = useState(initial?.equivalentCourseId || '');
  const [mentorPersonId, setMentorPersonId] = useState(initial?.mentorPersonId || '');
  const [ugcApprovalRef, setUgcApprovalRef] = useState(initial?.ugcApprovalRef || '');
  const [status, setStatus] = useState(initial?.status || 'active');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          code: code.trim(),
          title: title.trim(),
          provider,
          ...(providerCourseCode.trim() ? { providerCourseCode: providerCourseCode.trim() } : {}),
          ...(providerUrl.trim() ? { providerUrl: providerUrl.trim() } : {}),
          credits: Number(credits),
          ...(durationWeeks ? { durationWeeks: Number(durationWeeks) } : {}),
          ...(equivalentCourseId ? { equivalentCourseId } : {}),
          ...(mentorPersonId ? { mentorPersonId } : {}),
          ...(ugcApprovalRef.trim() ? { ugcApprovalRef: ugcApprovalRef.trim() } : {}),
          status,
        });
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={lbl}>Code *</label>
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="NPTEL-CS-OS" className={inp} />
        </div>
        <div className="md:col-span-2">
          <label className={lbl}>Course Title *</label>
          <input required value={title} onChange={(e) => setTitle(e.target.value)} className={inp} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label className={lbl}>Provider *</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value)} className={inp}>
            {['NPTEL', 'SWAYAM', 'Coursera', 'edX', 'Udemy', 'other'].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Credits *</label>
          <input required type="number" min={0} max={30} value={credits} onChange={(e) => setCredits(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Duration (Weeks)</label>
          <input type="number" min={1} max={104} value={durationWeeks} onChange={(e) => setDurationWeeks(Number(e.target.value))} className={inp} />
        </div>
        <div>
          <label className={lbl}>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inp}>
            <option value="active">Active</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Provider Course Code</label>
          <input value={providerCourseCode} onChange={(e) => setProviderCourseCode(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Provider URL</label>
          <input type="url" value={providerUrl} onChange={(e) => setProviderUrl(e.target.value)} placeholder="https://..." className={inp} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={lbl}>Equivalent Internal Course</label>
          <EntityPicker
            queryKey={['mooc-course-picker']}
            fetcher={(s) => listCourses(1, 25, undefined, s)}
            value={equivalentCourseId}
            onChange={setEquivalentCourseId}
            getId={(c: any) => c._id}
            getLabel={(c: any) => `${c.code} — ${c.name}`}
            placeholder="Select internal equivalent course…"
          />
        </div>
        <div>
          <label className={lbl}>Faculty Mentor</label>
          <EntityPicker
            queryKey={['mooc-mentor-picker']}
            fetcher={(s) => listFaculty(1, 25, 'active', s)}
            value={mentorPersonId}
            onChange={setMentorPersonId}
            getId={(f: any) => f.personId?._id || f.personId}
            getLabel={(f: any) => f.person?.name || f.employeeId}
            placeholder="Select faculty mentor…"
          />
        </div>
      </div>

      <div>
        <label className={lbl}>UGC Approval Reference</label>
        <input value={ugcApprovalRef} onChange={(e) => setUgcApprovalRef(e.target.value)} placeholder="e.g. UGC-SWAYAM-2026-01" className={inp} />
      </div>

      <FormActions saving={saving} onCancel={onCancel} />
    </form>
  );
}
