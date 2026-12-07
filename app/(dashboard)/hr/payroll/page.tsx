'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Banknote, CheckCircle2, Download, FileText, Pencil, Plus, Trash2, Users, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { logAuditEvent } from '@/lib/audit';
import { exportExcel } from '@/lib/excel-export';
import { formatCurrency, formatDate } from '@/lib/utils';
import PageHeader from '@/components/common/PageHeader';
import KPICard from '@/components/common/KPICard';
import StatusBadge from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type PayrollRun = {
  id: string;
  period_start: string;
  period_end: string;
  pay_date: string | null;
  status: 'draft' | 'approved' | 'paid';
  total_gross: number | null;
  total_deductions: number | null;
  total_net: number | null;
  notes: string | null;
  created_by: string | null;
  approved_at: string | null;
  paid_at: string | null;
};

type PayrollItem = {
  id: string;
  employee_id: string;
  basic_salary: number | null;
  allowances: number | null;
  bonuses: number | null;
  deductions: number | null;
  tax: number | null;
  gross_salary: number | null;
  net_salary: number | null;
  status: string | null;
  notes: string | null;
  employees: {
    first_name: string;
    last_name: string;
    job_title: string | null;
    employee_number: string | null;
    departments: { name: string } | null;
  } | null;
};

const naira = (value: number | null | undefined) => formatCurrency(Number(value ?? 0), 'NGN', 'en-NG');
const amount = (value: string) => Math.max(0, Number(value) || 0);

function isoDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function currentMonthRange() {
  const now = new Date();
  return {
    start: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    end: isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
}

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] as string
  ));
}

function runLabel(run: PayrollRun) {
  return `${formatDate(run.period_start)} – ${formatDate(run.period_end)} · ${run.status}`;
}

export default function PayrollPage() {
  const { company, user, can } = useAuth();
  const canManage = can('hr.payroll', 'manage');
  const canApprove = can('hr.payroll', 'approve');

  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [items, setItems] = useState<PayrollItem[]>([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [newRunOpen, setNewRunOpen] = useState(false);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [payDate, setPayDate] = useState('');
  const [runNotes, setRunNotes] = useState('');

  const [editing, setEditing] = useState<PayrollItem | null>(null);
  const [form, setForm] = useState({ allowances: '', bonuses: '', deductions: '', tax: '', notes: '' });

  const selectedRun = useMemo(() => runs.find(run => run.id === selectedRunId) ?? null, [runs, selectedRunId]);
  const isDraft = selectedRun?.status === 'draft';

  const loadRuns = useCallback(async (keepSelection?: string) => {
    if (!company?.id) return;
    const { data, error } = await supabase
      .from('payroll_runs')
      .select('*')
      .eq('company_id', company.id)
      .order('period_end', { ascending: false })
      .limit(36);
    if (error) {
      toast.error('Unable to load payroll runs');
      setLoading(false);
      return;
    }
    const list = (data ?? []) as PayrollRun[];
    setRuns(list);
    setSelectedRunId(current => {
      const wanted = keepSelection ?? current;
      return list.some(run => run.id === wanted) ? wanted : list[0]?.id ?? '';
    });
    setLoading(false);
  }, [company?.id]);

  const loadItems = useCallback(async (runId: string) => {
    if (!company?.id || !runId) {
      setItems([]);
      return;
    }
    const { data, error } = await supabase
      .from('payroll_items')
      .select('*, employees(first_name, last_name, job_title, employee_number, departments(name))')
      .eq('company_id', company.id)
      .eq('payroll_run_id', runId)
      .order('created_at', { ascending: true });
    if (error) {
      toast.error('Unable to load payroll items');
      return;
    }
    setItems(((data ?? []) as unknown[]).map((row: any) => ({
      ...row,
      employees: Array.isArray(row.employees) ? row.employees[0] ?? null : row.employees,
    })) as PayrollItem[]);
  }, [company?.id]);

  useEffect(() => { void loadRuns(); }, [loadRuns]);
  useEffect(() => { void loadItems(selectedRunId); }, [loadItems, selectedRunId]);

  const audit = (action: string, entityId: string, values?: Record<string, unknown>) => {
    if (company?.id && user?.id) {
      void logAuditEvent(company.id, user.id, {
        action, module: 'payroll', entity_type: 'payroll_runs', entity_id: entityId, new_value: values,
      });
    }
  };

  const openNewRun = () => {
    const range = currentMonthRange();
    setPeriodStart(range.start);
    setPeriodEnd(range.end);
    setPayDate('');
    setRunNotes('');
    setNewRunOpen(true);
  };

  const createRun = async () => {
    if (!company?.id || !user?.id) return;
    if (!periodStart || !periodEnd || periodEnd < periodStart) {
      toast.error('Choose a valid pay period');
      return;
    }
    const overlap = runs.find(run => run.period_start <= periodEnd && run.period_end >= periodStart);
    if (overlap && !window.confirm(`A payroll run already exists for ${formatDate(overlap.period_start)} – ${formatDate(overlap.period_end)}. Create another one for this period?`)) {
      return;
    }

    setBusy(true);
    const { data: employees, error: employeeError } = await supabase
      .from('employees')
      .select('id, salary')
      .eq('company_id', company.id)
      .eq('employment_status', 'active');
    if (employeeError) {
      toast.error('Unable to load employees');
      setBusy(false);
      return;
    }
    const payable = (employees ?? []).filter(employee => Number(employee.salary) > 0);
    const skipped = (employees ?? []).length - payable.length;
    if (payable.length === 0) {
      toast.error('No active employees have a salary on record. Add salaries under HR > Employees first.');
      setBusy(false);
      return;
    }

    const { data: run, error: runError } = await supabase
      .from('payroll_runs')
      .insert({
        company_id: company.id,
        period_start: periodStart,
        period_end: periodEnd,
        pay_date: payDate || null,
        notes: runNotes.trim() || null,
      })
      .select('id')
      .single();
    if (runError || !run) {
      toast.error(runError?.message || 'Unable to create the payroll run');
      setBusy(false);
      return;
    }

    const { error: itemsError } = await supabase.from('payroll_items').insert(
      payable.map(employee => ({
        company_id: company.id,
        payroll_run_id: run.id,
        employee_id: employee.id,
        basic_salary: Number(employee.salary),
      })),
    );
    if (itemsError) {
      await supabase.from('payroll_runs').delete().eq('id', run.id);
      toast.error(itemsError.message || 'Unable to add employees to the run');
      setBusy(false);
      return;
    }

    audit('created', run.id, { period_start: periodStart, period_end: periodEnd, employees: payable.length });
    toast.success(`Payroll run created for ${payable.length} employee${payable.length === 1 ? '' : 's'}`);
    if (skipped > 0) toast.info(`${skipped} active employee${skipped === 1 ? ' was' : 's were'} left out because no salary is on record`);
    setNewRunOpen(false);
    setBusy(false);
    await loadRuns(run.id);
  };

  const openEdit = (item: PayrollItem) => {
    setEditing(item);
    setForm({
      allowances: String(item.allowances ?? 0),
      bonuses: String(item.bonuses ?? 0),
      deductions: String(item.deductions ?? 0),
      tax: String(item.tax ?? 0),
      notes: item.notes ?? '',
    });
  };

  const previewNet = editing
    ? Number(editing.basic_salary ?? 0) + amount(form.allowances) + amount(form.bonuses) - amount(form.deductions) - amount(form.tax)
    : 0;

  const saveItem = async () => {
    if (!editing || !selectedRun) return;
    if (previewNet < 0) {
      toast.error('Deductions and tax cannot be more than gross pay');
      return;
    }
    setBusy(true);
    const { error } = await supabase.from('payroll_items').update({
      allowances: amount(form.allowances),
      bonuses: amount(form.bonuses),
      deductions: amount(form.deductions),
      tax: amount(form.tax),
      notes: form.notes.trim() || null,
    }).eq('id', editing.id);
    setBusy(false);
    if (error) {
      toast.error(error.message || 'Unable to save changes');
      return;
    }
    audit('item_updated', selectedRun.id, { employee_id: editing.employee_id });
    toast.success('Pay details saved');
    setEditing(null);
    await Promise.all([loadItems(selectedRun.id), loadRuns(selectedRun.id)]);
  };

  const removeItem = async (item: PayrollItem) => {
    if (!selectedRun) return;
    const name = item.employees ? `${item.employees.first_name} ${item.employees.last_name}` : 'this employee';
    if (!window.confirm(`Remove ${name} from this payroll run?`)) return;
    const { error } = await supabase.from('payroll_items').delete().eq('id', item.id);
    if (error) {
      toast.error(error.message || 'Unable to remove employee');
      return;
    }
    audit('item_removed', selectedRun.id, { employee_id: item.employee_id });
    await Promise.all([loadItems(selectedRun.id), loadRuns(selectedRun.id)]);
  };

  const changeStatus = async (status: 'approved' | 'paid') => {
    if (!selectedRun) return;
    const message = status === 'approved'
      ? 'Approve this payroll run? Pay details can no longer be edited after approval.'
      : 'Mark this payroll run as paid?';
    if (!window.confirm(message)) return;
    setBusy(true);
    const { error } = await supabase.from('payroll_runs').update({ status }).eq('id', selectedRun.id);
    setBusy(false);
    if (error) {
      toast.error(error.message || 'Unable to update the payroll run');
      return;
    }
    audit(status, selectedRun.id, { status });
    toast.success(status === 'approved' ? 'Payroll approved' : 'Payroll marked as paid');
    await Promise.all([loadItems(selectedRun.id), loadRuns(selectedRun.id)]);
  };

  const deleteRun = async () => {
    if (!selectedRun) return;
    if (!window.confirm('Delete this draft payroll run? This cannot be undone.')) return;
    const { error } = await supabase.from('payroll_runs').delete().eq('id', selectedRun.id);
    if (error) {
      toast.error(error.message || 'Unable to delete the payroll run');
      return;
    }
    audit('deleted', selectedRun.id);
    toast.success('Draft payroll run deleted');
    setSelectedRunId('');
    await loadRuns('');
  };

  const exportRun = () => {
    if (!selectedRun) return;
    exportExcel(`payroll-${selectedRun.period_start}-to-${selectedRun.period_end}`, [{
      name: 'Payroll',
      rows: items.map(item => ({
        'Employee No.': item.employees?.employee_number ?? '',
        Employee: item.employees ? `${item.employees.first_name} ${item.employees.last_name}` : '',
        Department: item.employees?.departments?.name ?? '',
        'Basic Salary': Number(item.basic_salary ?? 0),
        Allowances: Number(item.allowances ?? 0),
        Bonuses: Number(item.bonuses ?? 0),
        'Gross Pay': Number(item.gross_salary ?? 0),
        Deductions: Number(item.deductions ?? 0),
        Tax: Number(item.tax ?? 0),
        'Net Pay': Number(item.net_salary ?? 0),
        Status: item.status ?? '',
      })),
    }]);
  };

  const openPayslip = (item: PayrollItem) => {
    if (!selectedRun) return;
    const name = item.employees ? `${item.employees.first_name} ${item.employees.last_name}` : 'Employee';
    const row = (label: string, value: number, strong = false) =>
      `<tr${strong ? ' class="strong"' : ''}><td>${escapeHtml(label)}</td><td class="num">${escapeHtml(naira(value))}</td></tr>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Payslip - ${escapeHtml(name)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#111;max-width:640px;margin:32px auto;padding:0 16px}
  h1{font-size:20px;margin:0}h2{font-size:14px;margin:24px 0 8px;color:#444}
  .muted{color:#666;font-size:13px}.head{border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:16px}
  table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 0;border-bottom:1px solid #e5e5e5}
  .num{text-align:right}.strong td{font-weight:bold;border-top:2px solid #111;border-bottom:none;padding-top:10px}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;font-size:14px}
  @media print{button{display:none}}
</style></head><body>
<div class="head"><h1>${escapeHtml(company?.name ?? 'Company')}</h1><div class="muted">Payslip &middot; ${escapeHtml(formatDate(selectedRun.period_start))} – ${escapeHtml(formatDate(selectedRun.period_end))}</div></div>
<div class="grid">
  <div><span class="muted">Employee</span><br>${escapeHtml(name)}</div>
  <div><span class="muted">Employee No.</span><br>${escapeHtml(item.employees?.employee_number || '—')}</div>
  <div><span class="muted">Job title</span><br>${escapeHtml(item.employees?.job_title || '—')}</div>
  <div><span class="muted">Department</span><br>${escapeHtml(item.employees?.departments?.name || '—')}</div>
  <div><span class="muted">Pay date</span><br>${escapeHtml(selectedRun.pay_date ? formatDate(selectedRun.pay_date) : '—')}</div>
  <div><span class="muted">Status</span><br>${escapeHtml((item.status ?? '').toUpperCase())}</div>
</div>
<h2>Earnings</h2><table>${row('Basic salary', Number(item.basic_salary ?? 0))}${row('Allowances', Number(item.allowances ?? 0))}${row('Bonuses', Number(item.bonuses ?? 0))}${row('Gross pay', Number(item.gross_salary ?? 0), true)}</table>
<h2>Deductions</h2><table>${row('Deductions', Number(item.deductions ?? 0))}${row('Tax', Number(item.tax ?? 0))}${row('Net pay', Number(item.net_salary ?? 0), true)}</table>
${item.notes ? `<h2>Notes</h2><p class="muted">${escapeHtml(item.notes)}</p>` : ''}
<p style="margin-top:32px"><button onclick="window.print()">Print / Save as PDF</button></p>
</body></html>`;
    const popup = window.open('', '_blank');
    if (!popup) {
      toast.error('Allow pop-ups for this site to view the payslip');
      return;
    }
    popup.document.write(html);
    popup.document.close();
  };

  const headcount = items.length;
  const finalised = selectedRun?.status === 'approved' || selectedRun?.status === 'paid';

  return (
    <div className="space-y-6">
      <PageHeader title="Payroll" description="Create a monthly payroll run, review pay, approve it and issue payslips" breadcrumbs={[{ label: 'HR' }, { label: 'Payroll' }]}>
        {canManage && (
          <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={openNewRun}>
            <Plus className="h-4 w-4 mr-2" />New Payroll Run
          </Button>
        )}
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard title="Gross Pay" value={naira(selectedRun?.total_gross)} icon={<Banknote className="h-4 w-4 text-blue-600" />} iconBg="bg-blue-50 dark:bg-blue-950/50" loading={loading} />
        <KPICard title="Deductions & Tax" value={naira(selectedRun?.total_deductions)} icon={<Wallet className="h-4 w-4 text-amber-600" />} iconBg="bg-amber-50 dark:bg-amber-950/50" loading={loading} />
        <KPICard title="Net Pay" value={naira(selectedRun?.total_net)} icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />} iconBg="bg-emerald-50 dark:bg-emerald-950/50" loading={loading} />
        <KPICard title="Employees" value={headcount} icon={<Users className="h-4 w-4 text-violet-600" />} iconBg="bg-violet-50 dark:bg-violet-950/50" loading={loading} />
      </div>

      {runs.length === 0 && !loading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-gray-500">
            No payroll runs yet.{canManage ? ' Click “New Payroll Run” to create the first one.' : ''}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between space-y-0">
            <div className="flex items-center gap-3">
              <CardTitle className="text-base">Payroll Run</CardTitle>
              <Select value={selectedRunId} onValueChange={setSelectedRunId}>
                <SelectTrigger className="w-[320px] max-w-full"><SelectValue placeholder="Select a run" /></SelectTrigger>
                <SelectContent>
                  {runs.map(run => <SelectItem key={run.id} value={run.id}>{runLabel(run)}</SelectItem>)}
                </SelectContent>
              </Select>
              {selectedRun && <StatusBadge status={selectedRun.status} />}
            </div>
            {selectedRun && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={exportRun} disabled={items.length === 0}>
                  <Download className="h-4 w-4 mr-2" />Export
                </Button>
                {isDraft && canManage && (
                  <Button size="sm" variant="outline" onClick={deleteRun}>
                    <Trash2 className="h-4 w-4 mr-2" />Delete Draft
                  </Button>
                )}
                {isDraft && canApprove && (
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy || items.length === 0} onClick={() => changeStatus('approved')}>
                    <CheckCircle2 className="h-4 w-4 mr-2" />Approve
                  </Button>
                )}
                {selectedRun.status === 'approved' && canApprove && (
                  <Button size="sm" className="bg-blue-600 hover:bg-blue-700" disabled={busy} onClick={() => changeStatus('paid')}>
                    <Banknote className="h-4 w-4 mr-2" />Mark as Paid
                  </Button>
                )}
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {selectedRun && isDraft && !canApprove && (
              <p className="px-4 py-3 text-xs text-gray-500 border-t">
                This run is a draft. Review the figures, then ask the person who approves payroll to approve it. The person who created a run cannot approve it.
              </p>
            )}
            {selectedRun && (
              <p className="px-4 py-2 text-xs text-gray-500 border-t">
                Basic salary is taken from each employee&apos;s salary record and treated as one month&apos;s pay in Naira. Gross = basic + allowances + bonuses. Net = gross − deductions − tax.
              </p>
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y bg-gray-50 dark:bg-gray-800/50">
                  <th className="text-left px-4 py-3">Employee</th>
                  <th className="text-left px-4 py-3">Department</th>
                  <th className="text-right px-4 py-3">Basic</th>
                  <th className="text-right px-4 py-3">Allowances</th>
                  <th className="text-right px-4 py-3">Bonuses</th>
                  <th className="text-right px-4 py-3">Deductions</th>
                  <th className="text-right px-4 py-3">Tax</th>
                  <th className="text-right px-4 py-3">Net</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map(item => (
                  <tr key={item.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{item.employees ? `${item.employees.first_name} ${item.employees.last_name}` : '—'}</div>
                      <div className="text-xs text-gray-500">{item.employees?.job_title ?? ''}</div>
                    </td>
                    <td className="px-4 py-3">{item.employees?.departments?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-right">{naira(item.basic_salary)}</td>
                    <td className="px-4 py-3 text-right">{naira(item.allowances)}</td>
                    <td className="px-4 py-3 text-right">{naira(item.bonuses)}</td>
                    <td className="px-4 py-3 text-right">{naira(item.deductions)}</td>
                    <td className="px-4 py-3 text-right">{naira(item.tax)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{naira(item.net_salary)}</td>
                    <td className="px-4 py-3"><StatusBadge status={item.status ?? 'pending'} /></td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {isDraft && canManage && (
                          <>
                            <Button size="icon" variant="ghost" title="Edit pay details" onClick={() => openEdit(item)}><Pencil className="h-4 w-4" /></Button>
                            <Button size="icon" variant="ghost" title="Remove from run" onClick={() => removeItem(item)}><Trash2 className="h-4 w-4" /></Button>
                          </>
                        )}
                        {finalised && (
                          <Button size="icon" variant="ghost" title="Payslip" onClick={() => openPayslip(item)}><FileText className="h-4 w-4" /></Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {items.length === 0 && !loading && (
                  <tr><td colSpan={10} className="p-8 text-center text-gray-500">No employees in this payroll run.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={newRunOpen} onOpenChange={setNewRunOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New Payroll Run</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Period start</Label><Input type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} /></div>
              <div className="space-y-2"><Label>Period end</Label><Input type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} /></div>
            </div>
            <div className="space-y-2"><Label>Pay date (optional)</Label><Input type="date" value={payDate} onChange={e => setPayDate(e.target.value)} /></div>
            <div className="space-y-2"><Label>Notes (optional)</Label><Textarea value={runNotes} onChange={e => setRunNotes(e.target.value)} placeholder="e.g. December 2026 salaries" /></div>
            <p className="text-xs text-gray-500">Every active employee with a salary on record is added automatically. You can then adjust allowances, bonuses, deductions and tax for each person.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewRunOpen(false)}>Cancel</Button>
            <Button className="bg-blue-600 hover:bg-blue-700" disabled={busy} onClick={createRun}>{busy ? 'Creating...' : 'Create Run'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={open => { if (!open) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing?.employees ? `${editing.employees.first_name} ${editing.employees.last_name}` : 'Pay details'}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4">
              <p className="text-sm text-gray-600">Basic salary: <span className="font-semibold">{naira(editing.basic_salary)}</span></p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label>Allowances (₦)</Label><Input type="number" min="0" step="0.01" value={form.allowances} onChange={e => setForm(f => ({ ...f, allowances: e.target.value }))} /></div>
                <div className="space-y-2"><Label>Bonuses (₦)</Label><Input type="number" min="0" step="0.01" value={form.bonuses} onChange={e => setForm(f => ({ ...f, bonuses: e.target.value }))} /></div>
                <div className="space-y-2"><Label>Deductions (₦)</Label><Input type="number" min="0" step="0.01" value={form.deductions} onChange={e => setForm(f => ({ ...f, deductions: e.target.value }))} /></div>
                <div className="space-y-2"><Label>Tax (₦)</Label><Input type="number" min="0" step="0.01" value={form.tax} onChange={e => setForm(f => ({ ...f, tax: e.target.value }))} /></div>
              </div>
              <div className="space-y-2"><Label>Notes (optional)</Label><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
              <p className={`text-sm font-semibold ${previewNet < 0 ? 'text-red-600' : ''}`}>Net pay: {naira(previewNet)}</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button className="bg-blue-600 hover:bg-blue-700" disabled={busy || previewNet < 0} onClick={saveItem}>{busy ? 'Saving...' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
