'use client';

import { useEffect, useState } from 'react';
import { Banknote, Calendar, Check, CreditCard, TrendingUp } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate, formatMoney } from '@/lib/utils';
import PageHeader from '@/components/common/PageHeader';
import KPICard from '@/components/common/KPICard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type Plan = {
  id: string;
  name: string;
  /** Monthly price in Naira. Leave null until the real price is confirmed. */
  monthlyPriceNgn: number | null;
  users: number | null;
  features: string[];
};

const PLANS: Plan[] = [
  { id: 'starter', name: 'Starter', monthlyPriceNgn: 25000, users: 10, features: ['Core HR', 'Basic Finance', 'Email Support'] },
  { id: 'professional', name: 'Professional', monthlyPriceNgn: 75000, users: 50, features: ['All Starter features', 'Full ERP Suite', 'Priority Support', 'API Access'] },
  { id: 'enterprise', name: 'Enterprise', monthlyPriceNgn: 200000, users: null, features: ['All Professional features', 'Custom Integrations', 'Dedicated Account Manager', 'SLA Guarantee'] },
];

// PLACEHOLDER prices (NGN per month) - replace with the real plan prices.
const priceLabel = (plan: Plan | undefined) =>
  plan && plan.monthlyPriceNgn != null ? formatMoney(plan.monthlyPriceNgn, 'NGN') : 'To be confirmed';

export default function BillingSettingsPage() {
  const { company } = useAuth();
  const [userCount, setUserCount] = useState<number | null>(null);

  useEffect(() => {
    if (!company?.id) return;
    supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', company.id)
      .eq('is_active', true)
      .then(({ count }) => setUserCount(count ?? 0));
  }, [company?.id]);

  const currentPlanId = (company?.subscription_plan || 'starter').toLowerCase();
  const currentPlan = PLANS.find(plan => plan.id === currentPlanId);
  const status = company?.subscription_status || 'trial';
  const maxUsers = company?.max_users ?? currentPlan?.users ?? null;
  const trialEnds = company?.trial_ends_at ? formatDate(company.trial_ends_at) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing"
        description="Your subscription plan and usage"
        breadcrumbs={[{ label: 'Settings' }, { label: 'Billing' }]}
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <KPICard
          title="Current Plan"
          value={currentPlan?.name ?? company?.subscription_plan ?? '—'}
          icon={<CreditCard className="h-4 w-4 text-blue-600" />}
          iconBg="bg-blue-50 dark:bg-blue-950/50"
          loading={!company}
        />
        <KPICard
          title="Monthly Cost"
          value={priceLabel(currentPlan)}
          icon={<Banknote className="h-4 w-4 text-green-600" />}
          iconBg="bg-green-50 dark:bg-green-950/50"
          loading={!company}
        />
        <KPICard
          title="Users"
          value={`${userCount ?? '…'}/${maxUsers ?? 'Unlimited'}`}
          icon={<TrendingUp className="h-4 w-4 text-violet-600" />}
          iconBg="bg-violet-50 dark:bg-violet-950/50"
          loading={!company}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Subscription Status</CardTitle>
          <CardDescription>Your current subscription details</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Plan</span>
              <Badge variant="outline">{currentPlan?.name ?? company?.subscription_plan ?? '—'}</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Status</span>
              <Badge className="bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300 capitalize">{status}</Badge>
            </div>
            {status === 'trial' && (
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Trial ends</span>
                <span className="text-sm text-gray-600 dark:text-gray-400 flex items-center gap-2">
                  <Calendar className="h-4 w-4" />
                  {trialEnds ?? '—'}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">User Usage</span>
              <span className="text-sm text-gray-600 dark:text-gray-400">
                {userCount ?? '…'} of {maxUsers ?? 'Unlimited'} users
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Available Plans</CardTitle>
          <CardDescription>Plan changes are handled by your account manager</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {PLANS.map(plan => {
              const isCurrent = plan.id === currentPlanId;
              return (
                <Card key={plan.id} className={isCurrent ? 'border-blue-500 border-2' : ''}>
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between">
                      {plan.name}
                      {isCurrent && <Badge className="bg-blue-600">Current</Badge>}
                    </CardTitle>
                    <CardDescription>
                      <span className="text-2xl font-bold">{priceLabel(plan)}</span>
                      {plan.monthlyPriceNgn != null && <span className="text-sm text-gray-500">/month</span>}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-gray-500 mb-3">{plan.users ? `Up to ${plan.users} users` : 'Unlimited users'}</p>
                    <ul className="space-y-2">
                      {plan.features.map(feature => (
                        <li key={feature} className="flex items-center gap-2 text-sm">
                          <Check className="h-4 w-4 text-green-600" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                    <Button className="w-full mt-4" variant="outline" disabled>
                      {isCurrent ? 'Current Plan' : 'Contact your account manager'}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoices</CardTitle>
          <CardDescription>Your past invoices</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-gray-500">No invoices yet.</p>
        </CardContent>
      </Card>
    </div>
  );
}
