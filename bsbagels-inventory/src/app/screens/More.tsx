// "More" tab on phones: everything that doesn't fit in the tab bar.

import type { ReactNode } from 'react';
import { SyncPill } from '../App';
import { Badge, Group, PageTitle, Row, TopBar } from '../components/ui';
import { getAuth } from '../lib/api';
import { useData } from '../lib/data';

interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
  badge?: number;
}

const SUB: Record<string, string> = {
  '/review': 'Check flagged counts and invoices before closing',
  '/history': 'Food cost and inventory trends, month by month',
  '/reports': 'Owner summary, spreadsheets, invoice photos',
  '/catalog': 'Items, units, costs and storage areas',
  '/vendors': 'Vendors, delivery days, missing invoices',
  '/settings': 'Staff, storage areas, backup, your PIN',
};

export function MoreScreen({ nav }: { nav: NavItem[] }) {
  const data = useData();
  const me = getAuth().staff;
  return (
    <>
      <TopBar title="More" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={`${me?.name ?? ''} · ${data.location.name}`}>More</PageTitle>
        <Group>
          {nav.map((n) => (
            <Row key={n.path} icon={n.icon} title={n.label} sub={SUB[n.path]} href={n.path} right={n.badge ? <Badge tone="red">{n.badge}</Badge> : undefined} />
          ))}
        </Group>
      </div>
    </>
  );
}
