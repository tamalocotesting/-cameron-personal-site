// Count mode — the main screen at month-end. Areas in walking order, items in
// shelf order, a big keypad, mixed units, saved the instant you tap Save.

import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, ChevronRight, GripVertical, Lock, MapPin, Search as SearchIcon, StickyNote, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SyncPill } from '../App';
import { Keypad, typeKey } from '../components/Keypad';
import { ask, Banner, Empty, Group, PageTitle, Progress, Ring, Search, Segmented, Sheet, TopBar } from '../components/ui';
import { valuedLines } from '../../shared/compute';
import { addMonths, fmtMonth, type MonthKey } from '../../shared/dates';
import { fmtMoney } from '../../shared/money';
import { ids, type Area, type CountEntry, type CountLine, type Item } from '../../shared/types';
import { cleanQty, describeBase, describeEntries, extendedValueCents, fmtQty, plural, toBaseQty, unitCostCents, unitOptions } from '../../shared/units';
import { getAuth } from '../lib/api';
import { useData, type AppData } from '../lib/data';
import { areaProgress, closedMonthMessage, countLinesByArea, isClosed, monthRecord, pluralize } from '../lib/logic';
import { go } from '../lib/router';
import { save, toast } from '../lib/store';

function useCountMonth(data: AppData, requested: string | null): MonthKey {
  return requested && /^\d{4}-\d{2}$/.test(requested) ? requested : data.workingMonth;
}

function ago(iso: string | undefined) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} hr ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function CountHomeScreen({ monthKey }: { monthKey: string | null }) {
  const data = useData();
  const mk = useCountMonth(data, monthKey);
  const progress = useMemo(() => areaProgress(data, mk), [data, mk]);
  const closed = isClosed(data, mk);
  const prev = addMonths(data.currentMonth, -1);
  const prevOpen = data.months.get(prev)?.status === 'open';
  const counted = progress.reduce((t, a) => t + a.counted, 0);
  const total = progress.reduce((t, a) => t + a.total, 0);
  const me = getAuth().staff?.id;

  return (
    <>
      <TopBar title="Count" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={`${fmtMonth(mk)} ending inventory · ${counted.toLocaleString()} of ${total.toLocaleString()} counted`}>Count</PageTitle>
        {prevOpen || mk !== data.currentMonth ? (
          <Segmented
            label="Month"
            value={mk}
            onChange={(v) => go(v === data.workingMonth ? '/count' : `/count?month=${v}`, { replace: true })}
            options={[...new Set([prevOpen ? prev : null, data.currentMonth, mk].filter(Boolean) as string[])].sort().map((m) => ({ value: m, label: fmtMonth(m) }))}
          />
        ) : null}
        {closed ? (
          <Banner tone="orange" icon={<Lock size={20} />}>
            {closedMonthMessage(mk)}
          </Banner>
        ) : null}
        {!data.items.length ? (
          <Empty title="No items yet" icon={<MapPin size={40} />}>
            <p>A manager needs to add items to the catalog first (More → Items).</p>
          </Empty>
        ) : null}
        <Group>
          {progress.map((p) => {
            const last = [...p.lines.values()].sort((a, b) => (a.countedAt < b.countedAt ? 1 : -1))[0];
            const someoneElse = last && last.countedBy !== me && Date.now() - new Date(last.countedAt).getTime() < 30 * 60_000;
            return (
              <a key={p.area.id} className="row" href={`#/count/${encodeURIComponent(p.area.id)}${mk !== data.workingMonth ? `?month=${mk}` : ''}`} style={{ minHeight: 72 }}>
                <Ring value={p.total ? p.counted / p.total : 0} size={44} />
                <span className="row-main">
                  <span className="row-title strong" style={{ display: 'block' }}>
                    {p.area.name}
                    {p.done ? (
                      <span className="badge green" style={{ marginLeft: 8 }}>
                        Done
                      </span>
                    ) : null}
                  </span>
                  <span className="row-sub" style={{ display: 'block' }}>
                    {p.total ? `${p.counted} of ${p.total} counted` : 'No items assigned'}
                    {someoneElse ? (
                      <>
                        {' · '}
                        <Users size={13} style={{ verticalAlign: -2 }} /> {data.staffName(last.countedBy)} {ago(last.countedAt)}
                      </>
                    ) : null}
                  </span>
                </span>
                <ChevronRight size={18} className="chev" />
              </a>
            );
          })}
        </Group>
        <p className="small muted" style={{ padding: '0 8px' }}>
          Several people can count at once — each on their own phone, in different areas. Everything saves on the phone first and syncs when there’s signal.
        </p>
      </div>
    </>
  );
}

type Filter = 'all' | 'todo' | 'done';

export function CountAreaScreen({ areaId, monthKey }: { areaId: string; monthKey: string | null }) {
  const data = useData();
  const mk = useCountMonth(data, monthKey);
  const area = data.areas.find((a) => a.id === areaId);
  const progress = useMemo(() => areaProgress(data, mk).find((p) => p.area.id === areaId), [data, mk, areaId]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const closed = isClosed(data, mk);
  const role = getAuth().staff?.role;
  const readOnly = closed || role === 'owner';

  const prevLines = useMemo(() => {
    const m = new Map<string, { baseQty: number; text: string }>();
    for (const l of valuedLines(data.ds, addMonths(mk, -1))) if (l.areaId === areaId) m.set(l.itemId, { baseQty: l.baseQty, text: l.entries ? describeEntries(l.entries) : '' });
    return m;
  }, [data, mk, areaId]);

  if (!area || !progress)
    return (
      <>
        <TopBar backTo="/count" backLabel="Areas" />
        <div className="page">
          <Empty title="Area not found" />
        </div>
      </>
    );

  const q = query.trim().toLowerCase();
  const visible = progress.items.filter((i) => {
    const has = progress.lines.has(i.id);
    if (filter === 'todo' && has) return false;
    if (filter === 'done' && !has) return false;
    return !q || i.name.toLowerCase().includes(q);
  });
  const left = progress.total - progress.counted;

  const markDone = async (done: boolean) => {
    const rec = monthRecord(data, mk);
    if (done && left > 0) {
      const r = await ask({
        title: `${pluralize(left, 'item')} not counted`,
        message: 'If they’re really not on the shelf, count them as zero. Otherwise they’ll show up as “skipped” in Review.',
        choices: [
          { value: 'zero', label: `Count the ${left} as zero and finish` },
          { value: 'leave', label: 'Finish and leave them skipped' },
        ],
      });
      if (!r.ok) return;
      if (r.choice === 'zero') {
        const me = getAuth().staff!.id;
        const now = new Date().toISOString();
        const lines: CountLine[] = progress.items
          .filter((i) => !progress.lines.has(i.id))
          .map((i) => ({ id: ids.count(data.locationId, mk, area.id, i.id), type: 'count', locationId: data.locationId, monthKey: mk, areaId: area.id, itemId: i.id, entries: [{ unit: i.countUnit, qty: 0, factor: 1 }], countedBy: me, countedAt: now }));
        await save(lines, `Counted ${lines.length} items as zero in ${area.name}`);
      }
    }
    const areasDone = done ? [...new Set([...rec.areasDone, area.id])] : rec.areasDone.filter((a) => a !== area.id);
    await save({ ...rec, areasDone }, `${done ? 'Finished' : 'Reopened'} ${area.name} (${fmtMonth(mk)})`);
    if (done) {
      toast(`${area.name} marked done`);
      go(mk === data.workingMonth ? '/count' : `/count?month=${mk}`);
    }
  };

  const openNext = (fromId: string) => {
    const list = progress.items;
    const idx = list.findIndex((i) => i.id === fromId);
    const lines = countLinesByArea(data, mk).get(area.id) ?? new Map();
    for (let k = idx + 1; k < list.length; k++) {
      if (!lines.has(list[k].id)) return setOpenItem(list[k].id);
    }
    // Nothing left after this one: go to the next item regardless, or finish
    if (idx + 1 < list.length) setOpenItem(list[idx + 1].id);
    else setOpenItem(null);
  };

  return (
    <>
      <TopBar
        title={area.name}
        backTo={mk === data.workingMonth ? '/count' : `/count?month=${mk}`}
        backLabel="Areas"
        right={
          <>
            {!reorder ? (
              <button className="icon-btn" aria-label="Search this area" onClick={() => setSearching((s) => !s)}>
                <SearchIcon size={21} />
              </button>
            ) : null}
            {role !== 'owner' ? (
              <button className="btn plain" onClick={() => setReorder((r) => !r)}>
                {reorder ? 'Done' : 'Reorder'}
              </button>
            ) : null}
          </>
        }
      />
      <div className="page">
        <PageTitle
          sub={
            <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span>
                {fmtMonth(mk)} · {progress.counted} of {progress.total} counted
              </span>
              {/* Counters need to see “Offline · 3 to sync” right where they count */}
              <SyncPill />
            </span>
          }
        >
          {area.name}
        </PageTitle>
        <div style={{ margin: '-4px 0 14px' }}>
          <Progress value={progress.total ? progress.counted / progress.total : 0} />
        </div>
        {closed ? (
          <Banner tone="orange" icon={<Lock size={20} />}>
            {closedMonthMessage(mk)}
          </Banner>
        ) : null}
        {reorder ? (
          <Banner tone="blue">Drag the handles so the list matches the shelves, in the order you walk past them. Everyone’s phone gets the new order.</Banner>
        ) : (
          <>
            {searching ? <Search value={query} onChange={setQuery} placeholder={`Search ${area.name}`} /> : null}
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `All ${progress.total}` },
                { value: 'todo', label: `To count ${left}` },
                { value: 'done', label: `Counted ${progress.counted}` },
              ]}
            />
          </>
        )}
        {reorder ? (
          <ReorderList area={area} items={progress.items} />
        ) : visible.length ? (
          <div className="card">
            {visible.map((item) => {
              const line = progress.lines.get(item.id);
              const prev = prevLines.get(item.id);
              return (
                <button key={item.id} className={`count-item ${line ? 'done' : ''}`} onClick={() => setOpenItem(item.id)} aria-label={`${item.name}${line ? `, counted ${describeEntries(line.entries)}` : ', not counted'}`}>
                  <span className="check">{line ? <Check size={17} strokeWidth={3} /> : null}</span>
                  <span className="row-main">
                    <span className="name" style={{ display: 'block' }}>
                      {item.name}
                      {line?.conflict ? (
                        <span className="badge orange" style={{ marginLeft: 6 }}>
                          Counted twice
                        </span>
                      ) : null}
                      {line?.note ? <StickyNote size={14} style={{ marginLeft: 6, verticalAlign: -1 }} className="muted" /> : null}
                    </span>
                    <span className="row-sub" style={{ display: 'block' }}>
                      {prev ? `Last month ${prev.text || describeBase(prev.baseQty, item)}` : `Count in ${unitOptions(item).map((u) => u.name).join(' / ')}`}
                    </span>
                  </span>
                  <span className="qty">{line ? describeEntries(line.entries) : <span className="muted">—</span>}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <Empty title={filter === 'todo' ? 'All counted' : 'Nothing here'} icon={filter === 'todo' ? <Check size={40} /> : undefined}>
            {filter === 'todo' ? <p>Every item in {area.name} has a count.</p> : null}
          </Empty>
        )}
        {!reorder && !readOnly ? (
          <div style={{ marginTop: 18 }}>
            {progress.done ? (
              <button className="btn block big" onClick={() => void markDone(false)}>
                Reopen {area.name}
              </button>
            ) : (
              <button className="btn green block big" onClick={() => void markDone(true)} disabled={!progress.total}>
                <Check size={22} /> Mark {area.name} done
              </button>
            )}
          </div>
        ) : null}
      </div>
      {openItem ? (
        <CountSheet
          key={openItem}
          data={data}
          mk={mk}
          area={area}
          item={data.ds.items.get(openItem)!}
          line={progress.lines.get(openItem)}
          prev={prevLines.get(openItem)}
          readOnly={readOnly}
          position={`${progress.items.findIndex((i) => i.id === openItem) + 1} of ${progress.items.length}`}
          onClose={() => setOpenItem(null)}
          onNext={() => openNext(openItem)}
        />
      ) : null}
    </>
  );
}

function SortableRow({ item }: { item: Item }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <div ref={setNodeRef} className={`count-item ${isDragging ? 'dragging' : ''}`} style={{ transform: CSS.Transform.toString(transform), transition, cursor: 'default' }}>
      <span className="drag-handle" {...attributes} {...listeners} aria-label={`Drag ${item.name}`}>
        <GripVertical size={24} />
      </span>
      <span className="row-main">
        <span className="name">{item.name}</span>
      </span>
    </div>
  );
}

function ReorderList({ area, items }: { area: Area; items: Item[] }) {
  const [order, setOrder] = useState(items.map((i) => i.id));
  useEffect(() => setOrder(items.map((i) => i.id)), [items]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const onEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const next = arrayMove(order, order.indexOf(String(e.active.id)), order.indexOf(String(e.over.id)));
    setOrder(next);
    // Keep the order of items that live here but are inactive/hidden
    const rest = area.itemOrder.filter((id) => !next.includes(id));
    void save({ ...area, itemOrder: [...next, ...rest] }, `Reordered shelves in ${area.name}`);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onEnd}>
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <div className="card">{order.map((id) => (byId.get(id) ? <SortableRow key={id} item={byId.get(id)!} /> : null))}</div>
      </SortableContext>
    </DndContext>
  );
}

function CountSheet({
  data,
  mk,
  area,
  item,
  line,
  prev,
  readOnly,
  position,
  onClose,
  onNext,
}: {
  data: AppData;
  mk: MonthKey;
  area: Area;
  item: Item;
  line: CountLine | undefined;
  prev: { baseQty: number; text: string } | undefined;
  readOnly: boolean;
  position: string;
  onClose: () => void;
  onNext: () => void;
}) {
  const units = unitOptions(item);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const e of line?.entries ?? []) {
      const u = units.find((o) => o.name.toLowerCase() === e.unit.toLowerCase());
      if (u) v[u.name] = e.qty ? String(cleanQty(e.qty)) : v[u.name] ?? (e.qty === 0 ? '0' : '');
    }
    return v;
  });
  const [active, setActive] = useState(() => {
    const used = (line?.entries ?? []).find((e) => e.qty);
    return units.find((u) => u.name === used?.unit)?.name ?? units[units.length - 1]?.name ?? item.countUnit;
  });
  const [note, setNote] = useState(line?.note ?? '');
  const [showNote, setShowNote] = useState(!!line?.note);
  const [fresh, setFresh] = useState(true); // first key press replaces the old number

  const entries: CountEntry[] = units.filter((u) => values[u.name] !== undefined && values[u.name] !== '').map((u) => ({ unit: u.name, qty: Number(values[u.name]) || 0, factor: u.factor }));
  const base = toBaseQty(entries, item);
  const value = extendedValueCents(base, unitCostCents(item));
  const hasInput = entries.length > 0;

  const onKey = useCallback(
    (k: string) => {
      if (readOnly) return;
      setValues((v) => ({ ...v, [active]: typeKey(fresh && k !== 'back' ? '' : v[active] ?? '', k) }));
      setFresh(false);
    },
    [active, fresh, readOnly],
  );

  const doSave = async (next: boolean) => {
    if (readOnly) return onClose();
    if (!hasInput) {
      if (line) {
        const r = await ask({ title: 'Clear this count?', message: `${item.name} will go back to “not counted”.`, confirm: 'Clear count', danger: true });
        if (!r.ok) return;
        await save({ ...line, deleted: true }, `Cleared count: ${item.name} (${area.name})`);
      }
      return next ? onNext() : onClose();
    }
    const me = getAuth().staff!.id;
    const rec: CountLine = {
      ...(line ?? {}),
      id: ids.count(data.locationId, mk, area.id, item.id),
      type: 'count',
      locationId: data.locationId,
      monthKey: mk,
      areaId: area.id,
      itemId: item.id,
      entries: entries.length ? entries : [{ unit: item.countUnit, qty: 0, factor: 1 }],
      countedBy: me,
      countedAt: new Date().toISOString(),
      note: note.trim() || undefined,
      deleted: false,
    };
    await save(rec, `Counted ${item.name}: ${describeEntries(rec.entries) || '0'} (${area.name})`);
    if (next) onNext();
    else onClose();
  };

  const resolveConflict = async (useTheirs: boolean) => {
    if (!line?.conflict) return;
    const entriesNext = useTheirs ? line.conflict.otherEntries : line.entries;
    await save({ ...line, entries: entriesNext, conflict: null, countedBy: useTheirs ? line.conflict.otherBy : line.countedBy }, `Resolved double count: ${item.name}`);
    onClose();
  };

  return (
    <Sheet
      open
      title={position}
      onClose={onClose}
      left={
        <button className="btn plain" onClick={onClose}>
          Cancel
        </button>
      }
      right={
        !readOnly ? (
          <button className="btn plain" onClick={() => void doSave(false)} style={{ fontWeight: 700 }}>
            Save
          </button>
        ) : undefined
      }
    >
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{item.name}</div>
        <div className="small muted">
          {prev ? `Last month: ${prev.text || describeBase(prev.baseQty, item)}` : 'Not counted here last month'}
          {item.par ? ` · Par ${fmtQty(item.par)} ${plural(item.countUnit, item.par)}` : ''}
        </div>
      </div>
      {line?.conflict ? (
        <Banner tone="orange">
          <b>Counted twice.</b> {data.staffName(line.conflict.otherBy)} saved <b>{describeEntries(line.conflict.otherEntries)}</b>; {data.staffName(line.countedBy)} saved <b>{describeEntries(line.entries)}</b>. Which is right?
          <div className="btn-row" style={{ marginTop: 8 }}>
            <button className="btn small" onClick={() => void resolveConflict(false)}>
              {describeEntries(line.entries)}
            </button>
            <button className="btn small" onClick={() => void resolveConflict(true)}>
              {describeEntries(line.conflict.otherEntries)}
            </button>
          </div>
        </Banner>
      ) : null}
      {units.map((u) => (
        <div key={u.name} className={`entry-line ${active === u.name ? 'active' : ''}`} onClick={() => { setActive(u.name); setFresh(true); }} role="button" aria-pressed={active === u.name} aria-label={`${plural(u.name, 2)}: ${values[u.name] || 'empty'}`}>
          <span className="qty">
            {values[u.name] || (active === u.name ? '' : <span className="muted">0</span>)}
            {active === u.name && !readOnly ? <span className="caret" /> : null}
          </span>
          <span className="unit">
            {plural(u.name, Number(values[u.name]) === 1 ? 1 : 2)}
            {u.factor !== 1 ? (
              <span className="small" style={{ display: 'block' }}>
                1 {u.name} = {fmtQty(u.factor)} {plural(item.countUnit, u.factor)}
              </span>
            ) : null}
          </span>
        </div>
      ))}
      <div className="count-total" aria-live="polite">
        {hasInput ? (
          <>
            = <b>{describeBase(base, item)}</b> · {fmtMoney(value)}
          </>
        ) : (
          'Type a number — mix units if you like'
        )}
      </div>
      {showNote ? (
        <input className="input" style={{ marginBottom: 10 }} placeholder="Note (e.g. 2 cases damaged)" value={note} onChange={(e) => setNote(e.target.value)} />
      ) : null}
      {!readOnly ? (
        <>
          <Keypad onKey={onKey} goLabel="Save & next" onGo={() => void doSave(true)} />
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn small plain" onClick={() => setShowNote((s) => !s)}>
              <StickyNote size={16} /> {showNote ? 'Hide note' : 'Add note'}
            </button>
            <button className="btn small plain" onClick={() => { setValues({ [units[units.length - 1].name]: '0' }); setActive(units[units.length - 1].name); setFresh(false); }}>
              None on shelf (0)
            </button>
            {hasInput ? (
              <button className="btn small plain" style={{ color: 'var(--red)' }} onClick={() => { setValues({}); setFresh(true); }}>
                Clear
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </Sheet>
  );
}
