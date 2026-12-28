import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiRequest } from './api';
import { useConnectivity, useMediaQuery, useNow } from './hooks';
import { formatClock, formatCountdown, newKey, readJson, writeJson } from './storage';
import type { ActiveHold, ActiveVisit, AuditEntry, BoardResponse, Conflict, OutboxItem, Station, User, WaitlistItem, Zone } from './types';

const SESSION_KEY = 'yanan.staff.session';
const OUTBOX_KEY = 'yanan.outbox';
const SEARCH_DRAFT_KEY = 'yanan.draft.staffSearch';
const boardKey = (user: User | null) => 'yanan.staff.board.' + (user ? user.username : 'anon');

function roleText(role: string): string {
  return role === 'dispatcher' ? '调度员' : '值班员';
}

interface SessionData { token: string; user: User | null }

export default function StaffApp() {
  const initialSession = readJson<SessionData>(SESSION_KEY, { token: '', user: null });
  const [token, setToken] = useState<string>(initialSession.token || '');
  const [user, setUser] = useState<User | null>(initialSession.user || null);
  const [checking, setChecking] = useState<boolean>(!!initialSession.token);
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [loginError, setLoginError] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [board, setBoard] = useState<BoardResponse | null>(() => (initialSession.user ? readJson<BoardResponse | null>(boardKey(initialSession.user), null) : null));
  const [updatedAt, setUpdatedAt] = useState<string | null>(board ? board.serverTime : null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => readJson<OutboxItem[]>(OUTBOX_KEY, []));
  const [search, setSearch] = useState<string>(() => readJson<string>(SEARCH_DRAFT_KEY, ''));
  const [district, setDistrict] = useState<string>('');
  const [openStatus, setOpenStatus] = useState<string>('');
  const [walkinZone, setWalkinZone] = useState<string>('');
  const [walkinName, setWalkinName] = useState<string>('');
  const [walkinQty, setWalkinQty] = useState<number>(1);
  const [busy, setBusy] = useState<boolean>(false);
  const [skew, setSkew] = useState<number>(0);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const now = useNow(500);
  const outboxRef = useRef(outbox); outboxRef.current = outbox;
  const syncingRef = useRef(false);
  const userRef = useRef<User | null>(user); userRef.current = user;
  const tokenRef = useRef<string>(token); tokenRef.current = token;
  const skewRef = useRef(0); skewRef.current = skew;
  const onlineRef = useRef(true);

  useEffect(() => { writeJson(SEARCH_DRAFT_KEY, search); }, [search]);

  const saveOutbox = useCallback((next: OutboxItem[]) => {
    outboxRef.current = next;
    writeJson(OUTBOX_KEY, next);
    setOutbox(next);
  }, []);

  const clearSession = useCallback(() => {
    setToken(''); setUser(null); setBoard(null); setAudit([]);
    try { window.localStorage.removeItem(SESSION_KEY); } catch (err) { /* ignore */ }
  }, []);

  const refreshBoard = useCallback(async () => {
    const currentUser = userRef.current;
    const currentToken = tokenRef.current;
    if (!currentUser || !currentToken) return;
    try {
      const data = await apiRequest<BoardResponse>('/api/board', { token: currentToken });
      setBoard(data);
      setUpdatedAt(data.serverTime);
      const serverMs = new Date(data.serverTime).getTime();
      if (!Number.isNaN(serverMs)) setSkew(serverMs - Date.now());
      writeJson(boardKey(currentUser), data);
      if (isDesktop) {
        try {
          const a = await apiRequest<{ entries: AuditEntry[] }>('/api/audit?limit=100', { token: currentToken });
          setAudit(a.entries);
        } catch (err) { /* audit refresh is best effort */ }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) clearSession();
    }
  }, [isDesktop, clearSession]);

  useEffect(() => {
    if (!token) { setChecking(false); return; }
    apiRequest<{ user: User }>('/api/auth/me', { token })
      .then((data) => { setUser(data.user); writeJson(SESSION_KEY, { token, user: data.user }); })
      .catch((err) => { if (err instanceof ApiError && err.status === 401) clearSession(); })
      .finally(() => setChecking(false));
  }, []);

  const syncOutbox = useCallback(async () => {
    if (syncingRef.current) return;
    const currentUser = userRef.current; const currentToken = tokenRef.current;
    if (!currentUser || !currentToken) return;
    const items = outboxRef.current.slice();
    if (items.length === 0) return;
    syncingRef.current = true;
    try {
      const remaining: OutboxItem[] = [];
      let done = 0;
      for (const item of items) {
        if (item.kind !== 'checkin') { remaining.push(item); continue; }
        if (item.actor && item.actor !== currentUser.username) { remaining.push(item); continue; }
        try {
          await apiRequest('/api/checkins', { method: 'POST', body: item.body, token: currentToken, idempotencyKey: item.idempotencyKey });
          setMessage('已核验入场：' + item.label);
          done += 1;
        } catch (err) {
          if (err instanceof ApiError && err.status === 0) { remaining.push(item); continue; }
          if (err instanceof ApiError && err.status === 409 && (err.code === 'HOLD_CANCELLED' || err.code === 'HOLD_EXPIRED')) {
            setMessage('冲突：' + item.label + (err.code === 'HOLD_CANCELLED' ? ' 的预约已取消，需人工复核' : ' 的预约已到期，需人工复核'));
            done += 1;
            continue;
          }
          if (err instanceof ApiError && err.status === 409 && err.code === 'HOLD_ALREADY_CHECKED_IN') { setMessage('该预约已核验入场：' + item.label); done += 1; continue; }
          if (err instanceof ApiError && err.status === 401) { remaining.push(item); continue; }
          setMessage('同步失败：' + (err as Error).message);
          remaining.push(item);
        }
      }
      saveOutbox(remaining);
      if (done > 0) await refreshBoard();
    } finally { syncingRef.current = false; }
  }, [refreshBoard, saveOutbox]);

  const online = useConnectivity(syncOutbox);
  onlineRef.current = online;

  useEffect(() => {
    if (!user || !token) return;
    refreshBoard();
    const timer = window.setInterval(() => { if (onlineRef.current) refreshBoard(); }, 2000);
    return () => window.clearInterval(timer);
  }, [user, token, refreshBoard]);

  useEffect(() => {
    if (online && outboxRef.current.length > 0) syncOutbox();
  }, [online, syncOutbox]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError('');
    try {
      const data = await apiRequest<{ user: User; sessionToken: string }>('/api/auth/login', { method: 'POST', body: { username, password } });
      setToken(data.sessionToken);
      setUser(data.user);
      writeJson(SESSION_KEY, { token: data.sessionToken, user: data.user });
      const cached = readJson<BoardResponse | null>(boardKey(data.user), null);
      if (cached) { setBoard(cached); setUpdatedAt(cached.serverTime); }
      setPassword('');
      setMessage('');
    } catch (err) {
      setLoginError('登录失败：' + (err as Error).message);
    }
  };

  const handleLogout = async () => {
    try { await apiRequest('/api/auth/logout', { method: 'POST', token }); } catch (err) { /* local logout still proceeds */ }
    clearSession();
    setMessage('');
  };

  const handleCheckin = async (hold: ActiveHold) => {
    if (!user) return;
    if (!online) {
      const item: OutboxItem = { id: newKey('out'), kind: 'checkin', body: { holdId: hold.holdId }, idempotencyKey: newKey('checkin'), createdAt: Date.now(), label: hold.visitorName, status: 'pending', actor: user.username };
      saveOutbox(outboxRef.current.concat([item]));
      setMessage('待同步：' + hold.visitorName + ' 的核验请求尚未提交');
      return;
    }
    try {
      await apiRequest('/api/checkins', { method: 'POST', body: { holdId: hold.holdId }, token, idempotencyKey: newKey('checkin') });
      setMessage('已核验入场：' + hold.visitorName);
      refreshBoard();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && (err.code === 'HOLD_CANCELLED' || err.code === 'HOLD_EXPIRED')) {
        setMessage('冲突：' + hold.visitorName + (err.code === 'HOLD_CANCELLED' ? ' 的预约已取消，需人工复核' : ' 的预约已到期，需人工复核'));
        refreshBoard();
      } else { setMessage('核验失败：' + (err as Error).message); }
    }
  };

  const handleWalkin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const name = walkinName.trim();
    if (!walkinZone) { setMessage('请选择驿站分区'); return; }
    if (!name) { setMessage('请填写访客称呼'); return; }
    const qty = Number(walkinQty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 6) { setMessage('人数须为 1–6 的整数'); return; }
    setBusy(true);
    try {
      await apiRequest('/api/visits', { method: 'POST', body: { zoneId: walkinZone, quantity: qty, visitorName: name }, token, idempotencyKey: newKey('walkin') });
      setMessage('已现场登记：' + name + '（' + qty + ' 人）');
      setWalkinName(''); setWalkinQty(1);
      refreshBoard();
    } catch (err) { setMessage('现场登记失败：' + (err as Error).message); }
    finally { setBusy(false); }
  };

  const handleCancelVisit = async (visit: ActiveVisit) => {
    try {
      await apiRequest('/api/visits/' + encodeURIComponent(visit.visitId) + '/cancel', { method: 'POST', body: {}, token, idempotencyKey: newKey('cancelvisit') });
      setMessage('已撤销现场登记：' + visit.visitorName);
      refreshBoard();
    } catch (err) { setMessage('撤销失败：' + (err as Error).message); }
  };

  const stations = board ? board.stations : [];
  const districts = useMemo(() => Array.from(new Set(stations.map((s) => s.district))), [stations]);
  const filteredStations = useMemo(() => {
    return stations.map((s) => {
      const zones = s.zones.filter((z) => !openStatus || z.status === openStatus);
      return Object.assign({}, s, { zones });
    }).filter((s) => (!district || s.district === district) && s.zones.length > 0);
  }, [stations, district, openStatus]);
  const openZones = useMemo(() => {
    const list: Array<{ zone: Zone; stationName: string }> = [];
    for (const st of stations) for (const z of st.zones) if (z.status === 'open') list.push({ zone: z, stationName: st.name });
    return list;
  }, [stations]);
  const zoneLabel = useCallback((id: string): string => {
    for (const st of stations) for (const z of st.zones) if (z.id === id) return st.name + ' · ' + z.name;
    return id;
  }, [stations]);
  const activeHolds = board ? board.activeHolds : [];
  const waitlist = board ? board.waitlist : [];
  const conflicts = board ? board.conflicts : [];
  const walkins = board ? board.activeVisits.filter((v) => v.kind === 'walkin') : [];
  const pendingCheckinIds = useMemo(() => new Set(outbox.filter((i) => i.kind === 'checkin' && (!i.actor || (user && i.actor === user.username))).map((i) => String(i.body.holdId || ''))), [outbox, user]);
  const visibleHolds = useMemo(() => {
    const q = search.trim();
    if (!q) return activeHolds;
    return activeHolds.filter((h) => h.visitorName.includes(q) || zoneLabel(h.zoneId).includes(q) || h.holdId.includes(q));
  }, [activeHolds, search, zoneLabel]);

  if (checking) {
    return <main className="app staff"><p role="status">正在恢复登录状态…</p></main>;
  }

  if (!user) {
    return (
      <main className="app staff login-shell">
        <header className="topbar"><div><h1>檐安云枢 · 员工入口</h1><p className="subtitle">指挥桌面 / 值守平板同源登录</p></div></header>
        <section className="card login-card">
          <h2>员工登录</h2>
          <form onSubmit={handleLogin} className="form-stack">
            <div className="field"><label htmlFor="staff-username">账号</label><input id="staff-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></div>
            <div className="field"><label htmlFor="staff-password">密码</label><input id="staff-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></div>
            <button type="submit" className="btn primary">登录</button>
          </form>
          <p role="status" aria-live="polite" className="status-box">{loginError}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="app staff" data-ready={board ? 'true' : 'false'}>
      <header className="topbar">
        <div>
          <h1>{isDesktop ? '檐安云枢 · 指挥台账' : '檐安云枢 · 值守核验'}</h1>
          <p className="subtitle">{user.displayName}（{roleText(user.role)}）</p>
        </div>
        <div className="topbar-actions">
          <span className={online ? 'chip chip-online' : 'chip chip-offline'}>{online ? '在线' : '离线'}</span>
          <button type="button" className="btn" onClick={handleLogout}>退出登录</button>
        </div>
      </header>
      {online
        ? <p className="banner banner-online">在线 · 快照更新于 {formatClock(updatedAt)}</p>
        : <p className="banner banner-offline" role="note">离线 · 显示缓存快照 · 更新于 {formatClock(updatedAt)}</p>}
      <div role="status" aria-live="polite" className="status-box">{message}</div>
      {isDesktop ? (
        <>
          <section className="card" aria-labelledby="filter-title">
            <h2 id="filter-title">筛选</h2>
            <div className="form-grid">
              <div className="field"><label htmlFor="district-filter">片区</label><select id="district-filter" value={district} onChange={(e) => setDistrict(e.target.value)}><option value="">全部片区</option>{districts.map((d) => <option key={d} value={d}>{d}</option>)}</select></div>
              <div className="field"><label htmlFor="status-filter">开放状态</label><select id="status-filter" value={openStatus} onChange={(e) => setOpenStatus(e.target.value)}><option value="">全部状态</option><option value="open">开放</option><option value="closed">关闭</option></select></div>
            </div>
          </section>
          <section className="card" aria-labelledby="ledger-title">
            <h2 id="ledger-title">驿站分区台账</h2>
            <div className="table-wrap">
              <table>
                <caption>驿站分区台账（实时余量）</caption>
                <thead><tr><th scope="col">驿站</th><th scope="col">片区</th><th scope="col">分区</th><th scope="col">状态</th><th scope="col">余量</th><th scope="col">无障碍</th></tr></thead>
                <tbody>
                  {filteredStations.flatMap((st) => st.zones.map((z) => (
                    <tr key={z.id}>
                      <td>{st.name}</td><td>{st.district}</td><td>{z.name}</td>
                      <td><span className={z.status === 'open' ? 'chip chip-open' : 'chip chip-closed'}>{z.status === 'open' ? '开放' : '关闭'}</span></td>
                      <td>{z.remaining}/{z.capacity}</td>
                      <td>{z.accessible ? '无障碍' : '—'}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card" aria-labelledby="walkin-title">
            <h2 id="walkin-title">现场登记</h2>
            <form className="form-grid" onSubmit={handleWalkin}>
              <div className="field"><label htmlFor="walkin-zone">驿站分区</label><select id="walkin-zone" value={walkinZone} onChange={(e) => setWalkinZone(e.target.value)}><option value="">请选择驿站分区</option>{openZones.map(({ zone, stationName }) => <option key={zone.id} value={zone.id}>{stationName + ' · ' + zone.name + '（余量 ' + zone.remaining + '/' + zone.capacity + '）'}</option>)}</select></div>
              <div className="field"><label htmlFor="walkin-name">访客称呼</label><input id="walkin-name" value={walkinName} onChange={(e) => setWalkinName(e.target.value)} autoComplete="off" /></div>
              <div className="field field-qty"><label htmlFor="walkin-qty">人数</label><input id="walkin-qty" type="number" min={1} max={6} step={1} value={walkinQty} onChange={(e) => setWalkinQty(Number(e.target.value))} /></div>
              <button type="submit" className="btn primary" disabled={busy}>现场登记</button>
            </form>
          </section>
          <section className="card" aria-labelledby="visits-title">
            <h2 id="visits-title">现场台账</h2>
            {walkins.length === 0 ? <p className="muted">暂无现场登记。</p> : (
              <ul className="plain-list">
                {walkins.map((v) => (
                  <li key={v.visitId}><span>{v.visitorName} · {zoneLabel(v.zoneId)} · {v.quantity} 人</span><button type="button" className="btn" onClick={() => handleCancelVisit(v)} aria-label={'撤销 ' + v.visitorName}>撤销</button></li>
                ))}
              </ul>
            )}
          </section>
          <section className="card" aria-labelledby="audit-title">
            <h2 id="audit-title">审计记录</h2>
            {audit.length === 0 ? <p className="muted">暂无审计条目。</p> : (
              <ul className="audit-list">
                {audit.map((entry) => (<li key={entry.seq}><span className="muted">{entry.seq}</span> · {entry.type} · {formatClock(entry.at)}</li>))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="card" aria-labelledby="holds-title">
            <h2 id="holds-title">待到店预约</h2>
            <div className="field"><label htmlFor="staff-search">查找预约</label><input id="staff-search" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" /></div>
            {visibleHolds.length === 0 && <p className="muted">当前没有待到店预约。</p>}
            <div className="record-grid">
              {visibleHolds.map((h) => {
                const pending = pendingCheckinIds.has(h.holdId);
                const left = new Date(h.expiresAt).getTime() - (now + skewRef.current);
                return (
                  <article className="card record-card" key={h.holdId}>
                    <div><strong>{h.visitorName}</strong> · {zoneLabel(h.zoneId)} · {h.quantity} 人</div>
                    <div className="muted">预约凭据：{h.holdId}</div>
                    <div>保留到期倒计时：{formatCountdown(left)}</div>
                    {pending
                      ? <span className="chip chip-pending">待同步</span>
                      : <button type="button" className="btn primary big" onClick={() => handleCheckin(h)} aria-label={'核验入场 ' + h.visitorName}>核验入场</button>}
                  </article>
                );
              })}
            </div>
          </section>
          <section className="card" aria-labelledby="waitlist-title">
            <h2 id="waitlist-title">候补队列</h2>
            {waitlist.length === 0 ? <p className="muted">暂无候补。</p> : (
              <ul className="plain-list">
                {waitlist.map((w) => (<li key={w.waitlistId}><span>{w.visitorName} · {zoneLabel(w.zoneId)} · {w.quantity} 人 · {w.status === 'promoted' ? '已递补' : '候补中'}</span></li>))}
              </ul>
            )}
          </section>
          <section className="card" aria-labelledby="manual-title">
            <h2 id="manual-title">人工复核</h2>
            {conflicts.length === 0 ? <p className="muted">暂无冲突记录。</p> : (
              <ul className="plain-list">
                {conflicts.map((c: Conflict) => (<li key={c.conflictId}><span>{c.visitorName} · {zoneLabel(c.zoneId)} · {c.reason === 'HOLD_CANCELLED' ? '预约已取消' : '预约已到期'} · {formatClock(c.attemptedAt)} · {c.staffUsername}</span></li>))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
