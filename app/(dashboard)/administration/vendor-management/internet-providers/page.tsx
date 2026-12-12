'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { logAuditEvent } from '@/lib/audit';
import { Can } from '@/components/rbac/PermissionGuard';
import PageHeader from '@/components/common/PageHeader';
import KPICard from '@/components/common/KPICard';
import DataTable, { Column } from '@/components/common/DataTable';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Globe, Plus, Edit, Trash2, Phone, Mail, MapPin, DollarSign, Zap } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import StatusBadge from '@/components/common/StatusBadge';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useRealtimeTable } from '@/lib/use-realtime-table';
import { formatMoney } from '@/lib/utils';

const providerSchema = z.object({
  name: z.string().min(1, 'Required'),
  contact_person: z.string().optional(),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
  phone: z.string().optional(),
  address: z.string().optional(),
  plan_type: z.string().optional(),
  bandwidth: z.string().optional(),
  contract_start: z.string().optional(),
  contract_end: z.string().optional(),
  monthly_cost: z.string().optional(),
  branch_id: z.string().optional(),
  notes: z.string().optional(),
});
type ProviderForm = z.infer<typeof providerSchema>;

export default function InternetProvidersPage() {
  const { company, user: currentUser } = useAuth();
  const [providers, setProviders] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editProvider, setEditProvider] = useState<any>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { register, handleSubmit, reset, control, formState: { errors, isSubmitting } } = useForm<ProviderForm>({
    resolver: zodResolver(providerSchema),
  });

  const load = async () => {
    if (!company?.id) return;
    setLoading(true);

    const [provRes, branchRes] = await Promise.all([
      supabase
        .from('internet_providers')
        .select('*, branches(name)')
        .eq('company_id', company.id)
        .order('name'),
      supabase.from('branches').select('*').eq('company_id', company.id),
    ]);

    setProviders(provRes.data ?? []);
    setBranches(branchRes.data ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); }, [company?.id]);
  useRealtimeTable('internet_providers', company?.id, load);

  const openEdit = (provider: any) => {
    setEditProvider(provider);
    reset({
      name: provider.name,
      contact_person: provider.contact_person ?? '',
      email: provider.email ?? '',
      phone: provider.phone ?? '',
      address: provider.address ?? '',
      plan_type: provider.plan_type ?? '',
      bandwidth: provider.bandwidth ?? '',
      contract_start: provider.contract_start ?? '',
      contract_end: provider.contract_end ?? '',
      monthly_cost: provider.monthly_cost?.toString() ?? '',
      branch_id: provider.branch_id ?? undefined,
      notes: provider.notes ?? '',
    });
    setDialogOpen(true);
  };

  const onSubmit = async (data: ProviderForm) => {
    if (!company?.id) return;

    const payload = {
      name: data.name,
      contact_person: data.contact_person,
      email: data.email || null,
      phone: data.phone,
      address: data.address,
      plan_type: data.plan_type,
      bandwidth: data.bandwidth,
      contract_start: data.contract_start || null,
      contract_end: data.contract_end || null,
      monthly_cost: data.monthly_cost ? parseFloat(data.monthly_cost) : null,
      branch_id: data.branch_id,
      notes: data.notes,
    };

    if (editProvider) {
      const { error } = await supabase
        .from('internet_providers')
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq('id', editProvider.id);

      if (error) {
        toast.error('Failed to update provider');
        return;
      }

      await logAuditEvent(company.id, currentUser?.id || '', {
        action: 'internet_provider_updated',
        module: 'vendor_management',
        record_id: editProvider.id,
        new_values: { name: data.name },
      });

      toast.success('Provider updated');
    } else {
      const { error } = await supabase.from('internet_providers').insert({
        company_id: company.id,
        ...payload,
        status: 'active',
      });

      if (error) {
        toast.error('Failed to create provider');
        return;
      }

      await logAuditEvent(company.id, currentUser?.id || '', {
        action: 'internet_provider_created',
        module: 'vendor_management',
        new_values: { name: data.name },
      });

      toast.success('Provider created');
    }

    reset();
    setEditProvider(null);
    setDialogOpen(false);
    load();
  };

  const handleDelete = async () => {
    if (!deleteId || !company?.id) return;
    setDeleting(true);

    const { error } = await supabase.from('internet_providers').delete().eq('id', deleteId);

    if (error) {
      toast.error('Failed to delete provider');
    } else {
      await logAuditEvent(company.id, currentUser?.id || '', {
        action: 'internet_provider_deleted',
        module: 'vendor_management',
        record_id: deleteId,
      });
      toast.success('Provider deleted');
      load();
    }

    setDeleteId(null);
    setDeleting(false);
  };

  const handleStatusUpdate = async (id: string, status: string) => {
    if (!company?.id) return;

    const { error } = await supabase
      .from('internet_providers')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) {
      toast.error('Failed to update status');
    } else {
      await logAuditEvent(company.id, currentUser?.id || '', {
        action: 'internet_provider_status_updated',
        module: 'vendor_management',
        record_id: id,
        new_values: { status },
      });
      toast.success('Status updated');
      load();
    }
  };

  const exportCSV = () => {
    const headers = ['Name', 'Contact Person', 'Email', 'Phone', 'Plan Type', 'Bandwidth', 'Contract Start', 'Contract End', 'Monthly Cost', 'Status', 'Branch'];
    const rows = providers.map(p => [
      p.name,
      p.contact_person || '',
      p.email || '',
      p.phone || '',
      p.plan_type || '',
      p.bandwidth || '',
      p.contract_start || '',
      p.contract_end || '',
      p.monthly_cost || '',
      p.status,
      p.branches?.name || '',
    ]);
    
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'internet_providers.csv';
    a.click();
  };

  const columns: Column<any>[] = [
    {
      key: 'name',
      header: 'Provider',
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/30">
            <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <p className="font-medium text-gray-900 dark:text-white text-sm">{row.name}</p>
            {row.contact_person && <p className="text-xs text-gray-400">{row.contact_person}</p>}
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      cell: (row) => (
        <div className="flex flex-col gap-1 text-sm text-gray-600 dark:text-gray-400">
          {row.email && (
            <div className="flex items-center gap-1">
              <Mail className="h-3 w-3" />
              <span className="truncate max-w-[150px]">{row.email}</span>
            </div>
          )}
          {row.phone && (
            <div className="flex items-center gap-1">
              <Phone className="h-3 w-3" />
              <span>{row.phone}</span>
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'plan_type',
      header: 'Plan',
      cell: (row) => (
        <div>
          <span className="text-sm text-gray-600 dark:text-gray-400">{row.plan_type || '—'}</span>
          {row.bandwidth && <p className="text-xs text-gray-400">{row.bandwidth}</p>}
        </div>
      ),
    },
    {
      key: 'contract_end',
      header: 'Contract End',
      sortable: true,
      cell: (row) => <span className="text-sm text-gray-600 dark:text-gray-400">{row.contract_end || '—'}</span>,
    },
    {
      key: 'monthly_cost',
      header: 'Monthly Cost',
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
          <DollarSign className="h-3 w-3" />
          <span>{row.monthly_cost ? row.monthly_cost.toFixed(2) : '—'}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'branch',
      header: 'Branch',
      cell: (row) => (
        <div className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
          <MapPin className="h-3 w-3" />
          <span>{row.branches?.name || '—'}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      headerClassName: 'w-10',
      cell: (row) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8">
              <Edit className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openEdit(row)}>
              <Edit className="h-4 w-4 mr-2" />Edit
            </DropdownMenuItem>
            {row.status === 'active' && (
              <DropdownMenuItem onClick={() => handleStatusUpdate(row.id, 'inactive')}>
                <Globe className="h-4 w-4 mr-2" />Deactivate
              </DropdownMenuItem>
            )}
            {row.status === 'inactive' && (
              <DropdownMenuItem onClick={() => handleStatusUpdate(row.id, 'active')}>
                <Globe className="h-4 w-4 mr-2" />Activate
              </DropdownMenuItem>
            )}
            <Can resource="vendors.internet" action="delete">
              <DropdownMenuItem className="text-red-600" onClick={() => setDeleteId(row.id)}>
                <Trash2 className="h-4 w-4 mr-2" />Delete
              </DropdownMenuItem>
            </Can>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const active = providers.filter(p => p.status === 'active').length;
  const totalMonthlyCost = providers.reduce((sum, p) => sum + (p.monthly_cost || 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Internet Providers"
        description="Manage internet service providers"
        breadcrumbs={[{ label: 'Administration' }, { label: 'Vendor Management' }, { label: 'Internet Providers' }]}
      >
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={exportCSV}>
            Export CSV
          </Button>
          <Can resource="vendors.internet" action="create">
            <Dialog open={dialogOpen} onOpenChange={open => { if (!open) { setEditProvider(null); reset(); } setDialogOpen(open); }}>
              <DialogTrigger asChild>
                <Button size="sm" className="bg-blue-600 hover:bg-blue-700">
                  <Plus className="h-4 w-4 mr-2" />Add Provider
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{editProvider ? 'Edit Provider' : 'Add Internet Provider'}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 pt-2">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="col-span-2">
                      <Label>Company Name *</Label>
                      <Input className="mt-1" {...register('name')} />
                      {errors.name && <p className="text-xs text-red-500 mt-1">{errors.name.message}</p>}
                    </div>
                    <div>
                      <Label>Contact Person</Label>
                      <Input className="mt-1" {...register('contact_person')} />
                    </div>
                    <div>
                      <Label>Email</Label>
                      <Input className="mt-1" type="email" {...register('email')} />
                      {errors.email && <p className="text-xs text-red-500 mt-1">{errors.email.message}</p>}
                    </div>
                    <div>
                      <Label>Phone</Label>
                      <Input className="mt-1" {...register('phone')} />
                    </div>
                    <div>
                      <Label>Plan Type</Label>
                      <Input className="mt-1" {...register('plan_type')} placeholder="e.g., Fiber, DSL" />
                    </div>
                    <div>
                      <Label>Bandwidth</Label>
                      <Input className="mt-1" {...register('bandwidth')} placeholder="e.g., 100 Mbps" />
                    </div>
                    <div>
                      <Label>Contract Start</Label>
                      <Input className="mt-1" type="date" {...register('contract_start')} />
                    </div>
                    <div>
                      <Label>Contract End</Label>
                      <Input className="mt-1" type="date" {...register('contract_end')} />
                    </div>
                    <div>
                      <Label>Monthly Cost</Label>
                      <Input className="mt-1" type="number" step="0.01" {...register('monthly_cost')} />
                    </div>
                    <div>
                      <Label>Branch</Label>
                      <Controller name="branch_id" control={control} render={({ field }) => (
                        <Select onValueChange={field.onChange} value={field.value ?? ''}>
                          <SelectTrigger className="mt-1"><SelectValue placeholder="Select branch" /></SelectTrigger>
                          <SelectContent>{branches.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                        </Select>
                      )} />
                    </div>
                    <div className="col-span-2">
                      <Label>Notes</Label>
                      <Textarea className="mt-1" rows={2} {...register('notes')} />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={() => { setDialogOpen(false); setEditProvider(null); reset(); }}>
                      Cancel
                    </Button>
                    <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={isSubmitting}>
                      {isSubmitting ? 'Saving...' : editProvider ? 'Update' : 'Add'}
                    </Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          </Can>
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard title="Total Providers" value={providers.length} icon={<Globe className="h-4 w-4 text-blue-600" />} iconBg="bg-blue-50 dark:bg-blue-950/50" loading={loading} />
        <KPICard title="Active" value={active} icon={<Zap className="h-4 w-4 text-emerald-600" />} iconBg="bg-emerald-50 dark:bg-emerald-950/50" loading={loading} />
        <KPICard title="Monthly Cost" value={formatMoney(totalMonthlyCost, company?.currency)} icon={<DollarSign className="h-4 w-4 text-blue-600" />} iconBg="bg-blue-50 dark:bg-blue-950/50" loading={loading} />
      </div>

      <DataTable
        data={providers}
        columns={columns}
        loading={loading}
        searchPlaceholder="Search providers..."
        searchKeys={['name', 'contact_person', 'email', 'phone']}
        pageSize={15}
        emptyTitle="No providers"
        emptyDescription="Add internet providers to get started"
      />

      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete Provider?"
        description="This will permanently delete the provider."
        confirmLabel="Delete"
      />
    </div>
  );
}
