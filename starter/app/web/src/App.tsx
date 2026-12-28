import { useEffect, useMemo, useState } from 'react';

type Zone = { id: string; code: string; name: string; kind: string; accessible: boolean; capacity: number; remaining: number; status: string };
type Station = { id: string; code: string; name: string; district: string; zones: Zone[] };
type User = { username: string; displayName: string; role: string; stationIds: string[] };
type AuditEntry = { seq: number; type: string; at: string; stationId: string; zoneId: string | null };
type Visit = { visitId: string; zoneId: string; visitorName: string; quantity: number; remaining: number };

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, Object.assign({ headers: { 'content-type': 'application/json' } }, init || {}));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data && data.error && data.error.message) || '请求失败');
  return data;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [stations, setStations] = useState<Station[]>([]);
  const [district, setDistrict] = useState('');
  const [openStatus, setOpenStatus] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [visitorName, setVisitorName] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [message, setMessage] = useState('');

  const load = async (nextDistrict: string, nextStatus: string) => {
    const params = new URLSearchParams();
    if (nextDistrict) params.set('district', nextDistrict);
    if (nextStatus) params.set('status', nextStatus);
    const data = await api('/api/stations?' + params.toString());
    setStations(data.stations);
    if (user) {
      const auditData = await api('/api/audit?limit=50');
      setAudit(auditData.entries);
    }
  };

  useEffect(() => {
    api('/api/auth/me').then((d) => setUser(d.user)).catch(() => setUser(null));
  }, []);

  useEffect(() => {
    if (user) { load(district, openStatus).catch(() => setStations([])); }
  }, [user, district, openStatus]);

  const districts = useMemo(() => Array.from(new Set(stations.map((s) => s.district))), [stations]);
  const zoneOptions = useMemo(() => stations.flatMap((s) => s.zones.filter((z) => z.status === 'open').map((z) => ({ id: z.id, label: s.name + ' · ' + z.name + '（余量 ' + z.remaining + '/' + z.capacity + '）' }))), [stations]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setUser(data.user);
    } catch (err) {
      setLoginError('登录失败：' + (err as Error).message);
    }
  };

  const register = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    try {
      const data = await api('/api/visits', { method: 'POST', body: JSON.stringify({ zoneId, visitorName, quantity: Number(quantity) }) });
      setVisits((prev) => [{ visitId: data.visitId, zoneId: data.zoneId, visitorName: data.visitorName, quantity: data.quantity, remaining: data.remaining }, ...prev]);
      setMessage('已登记：' + data.visitorName + '（' + data.quantity + ' 人），余量 ' + data.remaining);
      await load(district, openStatus);
    } catch (err) {
      setMessage('登记失败：' + (err as Error).message);
    }
  };

  const cancel = async (visit: Visit) => {
    try {
      const data = await api('/api/visits/' + encodeURIComponent(visit.visitId) + '/cancel', { method: 'POST', body: '{}' });
      setVisits((prev) => prev.map((v) => v.visitId === visit.visitId ? Object.assign({}, v, { remaining: data.remaining }) : v));
      setMessage('已撤销：' + visit.visitorName);
      await load(district, openStatus);
    } catch (err) {
      setMessage('撤销失败：' + (err as Error).message);
    }
  };

  if (!user) {
    return (
      <main className="legacy-shell">
        <h1>檐安云枢 · 指挥台账</h1>
        <form className="legacy-login" onSubmit={login}>
          <label htmlFor="username">账号</label>
          <input id="username" value={username} onChange={(e) => setUsername(e.target.value)} />
          <label htmlFor="password">密码</label>
          <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="submit">登录</button>
        </form>
        <p role="status">{loginError}</p>
      </main>
    );
  }

  return (
    <main className="legacy-shell">
      <h1>檐安云枢 · 指挥台账</h1>
      <p>当前用户：{user.displayName}（{user.role === 'dispatcher' ? '调度员' : '值班员'}） <button onClick={() => { setUser(null); api('/api/auth/logout', { method: 'POST' }).catch(() => undefined); }}>退出登录</button></p>
      <section className="legacy-filters">
        <label htmlFor="district">片区</label>
        <select id="district" value={district} onChange={(e) => setDistrict(e.target.value)}>
          <option value="">全部片区</option>
          {districts.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <label htmlFor="open-status">开放状态</label>
        <select id="open-status" value={openStatus} onChange={(e) => setOpenStatus(e.target.value)}>
          <option value="">全部状态</option>
          <option value="open">开放</option>
          <option value="closed">关闭</option>
        </select>
      </section>
      <section>
        <table className="ledger-table">
          <thead><tr><th>驿站</th><th>片区</th><th>分区</th><th>状态</th><th>余量</th></tr></thead>
          <tbody>
            {stations.flatMap((s) => s.zones.map((z) => (
              <tr key={z.id}>
                <td>{s.name}</td>
                <td>{s.district}</td>
                <td>{z.name}{z.accessible ? '（无障碍）' : ''}</td>
                <td><span className={z.status === 'open' ? 'dot dot-green' : 'dot dot-red'} aria-hidden="true" />{z.status === 'open' ? ' ' : ' '}</td>
                <td>{z.remaining} / {z.capacity}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>现场登记</h2>
        <form className="legacy-form" onSubmit={register}>
          <label htmlFor="zone">驿站分区</label>
          <select id="zone" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">请选择</option>
            {zoneOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <label htmlFor="visitor">访客称呼</label>
          <input id="visitor" value={visitorName} onChange={(e) => setVisitorName(e.target.value)} />
          <label htmlFor="qty">人数</label>
          <input id="qty" type="number" min={1} max={6} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
          <button type="submit" className="tiny-btn">现场登记</button>
        </form>
        <p role="status">{message}</p>
        <ul>
          {visits.map((v) => (
            <li key={v.visitId}>{v.visitorName} · {v.quantity} 人 <button className="tiny-btn" onClick={() => cancel(v)}>撤销</button></li>
          ))}
        </ul>
      </section>
      <section>
        <h2>审计记录</h2>
        <ul>
          {audit.map((a) => <li key={a.seq}>{a.seq} · {a.type} · {a.at}</li>)}
        </ul>
      </section>
    </main>
  );
}
