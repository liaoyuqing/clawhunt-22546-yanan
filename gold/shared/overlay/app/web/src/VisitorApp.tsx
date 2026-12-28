import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from './api';
import { useConnectivity, useNow } from './hooks';
import { formatClock, formatCountdown, newKey, readJson, writeJson } from './storage';
import type { OutboxItem, StationsResponse, VisitorRecord, Zone } from './types';

interface Draft { visitorName: string; zoneId: string; quantity: number }
const DRAFT_KEY = 'yanan.draft.visitor';
const RECORDS_KEY = 'yanan.visitor.records';
const OUTBOX_KEY = 'yanan.outbox';
const SNAPSHOT_KEY = 'yanan.snapshot.stations';

function statusText(status?: string): string {
  if (status === 'active') return '生效中';
  if (status === 'cancelled') return '已取消';
  if (status === 'expired') return '已到期';
  if (status === 'checked_in') return '已核验';
  return status || '未知';
}
function waitlistText(status?: string): string {
  if (status === 'waiting') return '候补中';
  if (status === 'promoted') return '已递补';
  if (status === 'fulfilled') return '已核验';
  if (status === 'expired') return '候补已结束';
  return status || '未知';
}

export default function VisitorApp() {
  const initialDraft = readJson<Draft>(DRAFT_KEY, { visitorName: '', zoneId: '', quantity: 1 });
  const initialSnapshot = readJson<{ serverTime: string; stations: StationsResponse['stations'] } | null>(SNAPSHOT_KEY, null);
  const [stations, setStations] = useState<StationsResponse['stations']>(initialSnapshot ? initialSnapshot.stations : []);
  const [updatedAt, setUpdatedAt] = useState<string | null>(initialSnapshot ? initialSnapshot.serverTime : null);
  const [skew, setSkew] = useState<number>(0);
  const [visitorName, setVisitorName] = useState<string>(initialDraft.visitorName || '');
  const [zoneId, setZoneId] = useState<string>(initialDraft.zoneId || '');
  const [quantity, setQuantity] = useState<number>(initialDraft.quantity || 1);
  const [message, setMessage] = useState<string>('');
  const [records, setRecords] = useState<VisitorRecord[]>(() => readJson<VisitorRecord[]>(RECORDS_KEY, []));
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => readJson<OutboxItem[]>(OUTBOX_KEY, []));
  const [ready, setReady] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const recordsRef = useRef(records); recordsRef.current = records;
  const outboxRef = useRef(outbox); outboxRef.current = outbox;
  const syncingRef = useRef<boolean>(false);
  const skewRef = useRef<number>(0); skewRef.current = skew;
  const now = useNow(500);

  useEffect(() => { writeJson(DRAFT_KEY, { visitorName, zoneId, quantity }); }, [visitorName, zoneId, quantity]);
  useEffect(() => { writeJson(RECORDS_KEY, records); }, [records]);

  const saveOutbox = useCallback((next: OutboxItem[]) => {
    outboxRef.current = next;
    writeJson(OUTBOX_KEY, next);
    setOutbox(next);
  }, []);

  const refreshStations = useCallback(async () => {
    try {
      const data = await apiRequest<StationsResponse>('/api/stations');
      setStations(data.stations);
      setUpdatedAt(data.serverTime);
      const serverMs = new Date(data.serverTime).getTime();
      if (!Number.isNaN(serverMs)) setSkew(serverMs - Date.now());
      writeJson(SNAPSHOT_KEY, { serverTime: data.serverTime, stations: data.stations });
    } catch (err) { /* keep cached snapshot while offline */ }
    finally { setReady(true); }
  }, []);

  const refreshRecords = useCallback(async () => {
    const current = recordsRef.current;
    if (current.length === 0) return;
    const updated: VisitorRecord[] = [];
    for (const rec of current) {
      try {
        if (rec.kind === 'hold') {
          const data: any = await apiRequest('/api/holds/' + encodeURIComponent(rec.id) + '?token=' + encodeURIComponent(rec.token));
          updated.push(Object.assign({}, rec, { status: data.status, expiresAt: data.expiresAt, visitorName: data.visitorName, quantity: data.quantity }));
        } else {
          const data: any = await apiRequest('/api/waitlist/' + encodeURIComponent(rec.id) + '?token=' + encodeURIComponent(rec.token));
          updated.push(Object.assign({}, rec, { status: data.status, position: data.position, hold: data.hold }));
        }
      } catch (err) { updated.push(rec); }
    }
    const latest = recordsRef.current;
    if (updated.length === latest.length) {
      setRecords((prev) => prev.map((rec, idx) => updated[idx] && prev[idx] && prev[idx].id === rec.id ? updated[idx] : rec));
    }
  }, []);

  const applyHoldResult = useCallback((data: any) => {
    const id = data.kind === 'hold' ? data.holdId : data.waitlistId;
    setRecords((prev) => {
      if (prev.some((r) => r.id === id)) return prev;
      const rec: VisitorRecord = data.kind === 'hold'
        ? { kind: 'hold', id: data.holdId, token: data.token, zoneId: data.zoneId, visitorName: data.visitorName, quantity: data.quantity, createdAt: data.createdAt, status: data.status, expiresAt: data.expiresAt }
        : { kind: 'waitlist', id: data.waitlistId, token: data.token, zoneId: data.zoneId, visitorName: data.visitorName, quantity: data.quantity, createdAt: data.createdAt, status: data.status, position: data.position, hold: null };
      const next = [rec].concat(prev);
      recordsRef.current = next;
      return next;
    });
  }, []);

  const syncOutbox = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      const items = outboxRef.current.slice();
      if (items.length === 0) return;
      const remaining: OutboxItem[] = [];
      let completed = 0;
      for (const item of items) {
        if (item.kind !== 'hold') { remaining.push(item); continue; }
        try {
          const data: any = await apiRequest('/api/holds', { method: 'POST', body: item.body, idempotencyKey: item.idempotencyKey });
          applyHoldResult(data);
          completed += 1;
          setMessage(data.kind === 'hold' ? '待同步已确认预留：' + data.visitorName : '候补已登记：' + data.visitorName + '，当前排位 ' + data.position);
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) { remaining.push(item); continue; }
          if (err instanceof ApiError && err.code === 'IDEMPOTENCY_CONFLICT') { setMessage('同步失败：幂等键冲突'); continue; }
          setMessage('同步失败：' + (err as Error).message);
        }
      }
      saveOutbox(remaining);
      if (remaining.length === 0 && completed > 0) {
        setVisitorName(''); setZoneId(''); setQuantity(1);
      }
      if (completed > 0) refreshStations();
    } finally { syncingRef.current = false; }
  }, [applyHoldResult, refreshStations, saveOutbox]);

  const online = useConnectivity(syncOutbox);
  const onlineRef = useRef(online); onlineRef.current = online;

  useEffect(() => {
    refreshStations();
    refreshRecords();
    const timer = window.setInterval(() => {
      if (onlineRef.current) { refreshStations(); refreshRecords(); }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [refreshStations, refreshRecords]);

  useEffect(() => {
    if (online && outboxRef.current.length > 0) syncOutbox();
  }, [online, syncOutbox]);

  const openZones = useMemo(() => {
    const list: Array<{ zone: Zone; stationName: string }> = [];
    for (const s of stations) for (const z of s.zones) if (z.status === 'open') list.push({ zone: z, stationName: s.name });
    return list;
  }, [stations]);

  const zoneLabel = useCallback((id: string): string => {
    for (const s of stations) for (const z of s.zones) if (z.id === id) return s.name + ' · ' + z.name;
    return id;
  }, [stations]);

  const enqueueHold = useCallback((body: Record<string, unknown>, key: string, label: string) => {
    const next = outboxRef.current.concat([{ id: newKey('out'), kind: 'hold' as const, body, idempotencyKey: key, createdAt: Date.now(), label, status: 'pending' as const }]);
    saveOutbox(next);
    setMessage('待同步：尚未提交，网络恢复后将自动确认');
  }, [saveOutbox]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const name = visitorName.trim();
    if (!name) { setMessage('请填写访客称呼'); return; }
    if (!zoneId) { setMessage('请选择驿站分区'); return; }
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 6) { setMessage('人数须为 1–6 的整数'); return; }
    const body = { zoneId, quantity: qty, visitorName: name };
    const key = newKey('hold');
    if (!online) { enqueueHold(body, key, name + ' × ' + qty); return; }
    setBusy(true);
    try {
      const data: any = await apiRequest('/api/holds', { method: 'POST', body, idempotencyKey: key });
      applyHoldResult(data);
      if (data.kind === 'hold') setMessage('已确认预留：' + data.visitorName + '（' + data.quantity + ' 人），余量 ' + data.remaining);
      else setMessage('候补已登记：' + data.visitorName + '，当前排位 ' + data.position);
      setVisitorName(''); setZoneId(''); setQuantity(1);
      refreshStations();
      refreshRecords();
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) { enqueueHold(body, key, name + ' × ' + qty); }
      else setMessage('提交失败：' + (err as Error).message);
    } finally { setBusy(false); }
  };

  const handleCancel = async (rec: VisitorRecord) => {
    if (!online) { setMessage('离线状态不可取消预留，联网后再试'); return; }
    try {
      const data: any = await apiRequest('/api/holds/' + encodeURIComponent(rec.id) + '/cancel', { method: 'POST', body: { token: rec.token }, idempotencyKey: newKey('cancel') });
      setRecords((prev) => prev.map((r) => r.id === rec.id ? Object.assign({}, r, { status: 'cancelled', expiresAt: r.expiresAt }) : r));
      setMessage('已取消预留，余量 ' + data.remaining);
      refreshStations(); refreshRecords();
    } catch (err) { setMessage('取消失败：' + (err as Error).message); }
  };

  const pendingHolds = outbox.filter((item) => item.kind === 'hold');

  return (
    <main className="app visitor" data-ready={ready ? 'true' : 'false'}>
      <header className="topbar">
        <div>
          <h1>檐安云枢 · 访客预约</h1>
          <p className="subtitle">应急驿站多端预约与离线核验</p>
        </div>
        <span className={online ? 'chip chip-online' : 'chip chip-offline'}>{online ? '在线' : '离线'}</span>
      </header>
      {online
        ? <p className="banner banner-online">在线 · 快照更新于 {formatClock(updatedAt)}</p>
        : <p className="banner banner-offline" role="note">离线 · 显示缓存快照 · 更新于 {formatClock(updatedAt)}</p>}
      <div role="status" aria-live="polite" className="status-box">{message}</div>
      <section aria-labelledby="stations-title">
        <h2 id="stations-title">驿站与实时余量</h2>
        {stations.length === 0 && <p className="muted">暂无可显示的驿站数据。</p>}
        <div className="station-grid">
          {stations.map((s) => (
            <article className="card station-card" key={s.id}>
              <h3>{s.name} <span className="muted">{s.district}</span></h3>
              <ul className="zone-list">
                {s.zones.map((z) => (
                  <li key={z.id}>
                    <div className="zone-line">
                      <strong>{z.name}</strong>
                      <span className={z.status === 'open' ? 'chip chip-open' : 'chip chip-closed'}>{z.status === 'open' ? '开放' : '关闭'}</span>
                      {z.accessible && <span className="chip chip-accessible">无障碍</span>}
                    </div>
                    <div className="zone-meta">余量 {z.remaining}/{z.capacity}</div>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
      <section className="card form-section" aria-labelledby="hold-title">
        <h2 id="hold-title">预留名额或加入候补</h2>
        <form onSubmit={handleSubmit} className="form-grid">
          <div className="field">
            <label htmlFor="visitor-name">访客称呼</label>
            <input id="visitor-name" value={visitorName} onChange={(e) => setVisitorName(e.target.value)} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="visitor-zone">驿站分区</label>
            <select id="visitor-zone" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
              <option value="">请选择驿站分区</option>
              {openZones.map(({ zone, stationName }) => (
                <option key={zone.id} value={zone.id}>{stationName + ' · ' + zone.name + '（余量 ' + zone.remaining + '/' + zone.capacity + '）'}</option>
              ))}
            </select>
          </div>
          <div className="field field-qty">
            <label htmlFor="visitor-qty">人数</label>
            <input id="visitor-qty" type="number" min={1} max={6} step={1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
          </div>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? '正在提交…' : '提交预留或候补'}</button>
        </form>
      </section>
      {pendingHolds.length > 0 && (
        <section className="card" aria-labelledby="pending-title">
          <h2 id="pending-title">待同步项</h2>
          <ul className="plain-list">
            {pendingHolds.map((item) => (
              <li key={item.id}>{item.label} · 待同步（尚未提交）</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="records-title">
        <h2 id="records-title">我的记录</h2>
        {records.length === 0 && <p className="muted">本设备暂无记录。</p>}
        <div className="record-grid">
          {records.map((rec) => {
            const active = rec.kind === 'hold' && rec.status === 'active';
            const expiresMs = rec.expiresAt ? new Date(rec.expiresAt).getTime() : 0;
            const left = expiresMs ? expiresMs - (now + skewRef.current) : 0;
            const holdExpiresMs = rec.hold ? new Date(rec.hold.expiresAt).getTime() : 0;
            return (
              <article className="card record-card" key={rec.kind + '-' + rec.id}>
                <div><strong>{rec.visitorName}</strong> · {rec.kind === 'hold' ? '预留' : '候补'} · {zoneLabel(rec.zoneId)} · {rec.quantity} 人</div>
                {rec.kind === 'hold' && (
                  <div>状态：{statusText(rec.status)}{rec.status === 'active' && <> · 剩余保留时间 {formatCountdown(left)}</>}</div>
                )}
                {rec.kind === 'waitlist' && (
                  <div>状态：{waitlistText(rec.status)}{rec.position ? ' · 当前排位 ' + rec.position : ''}{rec.hold && rec.hold.status === 'active' ? ' · 已生成预留，剩余 ' + formatCountdown(holdExpiresMs - (now + skewRef.current)) : ''}</div>
                )}
                {active && (
                  <button type="button" className="btn" onClick={() => handleCancel(rec)} disabled={!online}>{online ? '取消预留' : '取消预留（离线不可用）'}</button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
