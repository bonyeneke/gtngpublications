import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BookOpen, FileText, UsersRound, Layers, LayoutTemplate, ChartNoAxesCombined, ShieldCheck, Settings2, ScrollText, RefreshCw, KeyRound, LogOut } from 'lucide-react';
import { api, getSession, type Session } from './api';
import { Publications } from './publications';
import { Audit, Contacts, Groups, Reports, Settings, Templates, Users } from './admin';
import { Button, Field, Panel, str, submit, type Run } from './ui';
import './style.css';

const admin = ['ADMIN'];
const editors = ['ADMIN', 'EDITOR'];
const contacts = ['ADMIN', 'EDITOR', 'DISTRIBUTOR'];
const reporting = ['ADMIN', 'DISTRIBUTOR', 'AUDITOR'];
const navigation = [
  { key: 'publications', label: 'Publications', icon: FileText },
  { key: 'contacts', label: 'Contacts', icon: UsersRound, roles: contacts },
  { key: 'groups', label: 'Distribution groups', icon: Layers, roles: contacts },
  { key: 'templates', label: 'Email templates', icon: LayoutTemplate, roles: editors },
  { key: 'reports', label: 'Delivery reports', icon: ChartNoAxesCombined, roles: reporting },
  { key: 'audit', label: 'Audit log', icon: ScrollText, roles: reporting },
  { key: 'users', label: 'Users', icon: ShieldCheck, roles: admin },
  { key: 'settings', label: 'Settings', icon: Settings2, roles: admin },
];

function App() {
  const [session, setSession] = useState<Session>();
  const [page, setPage] = useState('publications');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { getSession().then(setSession).catch(err => setError(err.message)); }, []);
  const run: Run = async (action, success) => {
    setError('');
    setNotice('');
    setBusy(true);
    try { await action(); setNotice(success ?? ''); setVersion(value => value + 1); }
    catch (error) { setError(error instanceof Error ? error.message : 'Request failed'); }
    finally { setBusy(false); }
  };
  const user = session?.user;
  if (!user) return <main className="signin">
    <Panel>
      <div className="brand"><BookOpen size={22} /> Publications 2.0</div>
      <h1>Sign in</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <form className="form" onSubmit={event => {
        const data = submit(event);
        void run(async () => { await api('/auth/login', 'POST', { email: str(data, 'email'), password: str(data, 'password') }); setSession(await getSession()); setPage('publications'); });
      }}>
        <Field label="Email address"><input name="email" type="email" autoComplete="username" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button disabled={!session || busy}>Sign in</Button>
      </form>
    </Panel>
  </main>;
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-icon"><BookOpen size={20} /></div> Publications 2.0</div>
      <nav aria-label="Main navigation">{navigation.filter(item => !item.roles || item.roles.includes(user.role)).map(item => <button key={item.key} aria-current={page === item.key ? 'page' : undefined} onClick={() => {
        setPage(item.key); setError(''); setNotice('');
      }}><item.icon size={17} /> {item.label}</button>)}</nav>
      <div className="sidebar-foot">
        <button onClick={() => setPage('account')}><KeyRound size={16} /> Change password</button>
        <button onClick={() => void run(async () => { await api('/auth/logout', 'POST'); setSession(await getSession()); })}><LogOut size={16} /> Sign out</button>
      </div>
    </aside>
    <div className="content">
      <div className="topbar"><div className="top-user"><strong>{user.name}</strong><span>{session.mode === 'simulate' ? 'Simulated delivery' : 'Live delivery'}</span></div>
        <Button variant="outline" onClick={() => setVersion(value => value + 1)}><RefreshCw size={15} /> Refresh</Button></div>
      <main className="workspace" aria-busy={busy}>
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {page === 'publications' && <Publications user={user} version={version} run={run} />}
        {page === 'contacts' && <Contacts user={user} version={version} run={run} />}
        {page === 'groups' && <Groups version={version} run={run} />}
        {page === 'templates' && <Templates version={version} run={run} />}
        {page === 'reports' && <Reports version={version} />}
        {page === 'audit' && <Audit version={version} />}
        {page === 'users' && <Users version={version} run={run} />}
        {page === 'settings' && <Settings version={version} run={run} />}
        {page === 'account' && <><header className="heading"><h1>Change password</h1></header><Panel>
          <form className="form" onSubmit={event => {
            const values = submit(event);
            void run(async () => {
              await api('/auth/password', 'POST', { current: str(values, 'current'), password: str(values, 'password') });
              setSession(await getSession());
            });
          }}><Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field>
            <Field label="New password"><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></Field>
            <div><Button>Change password</Button></div>
          </form></Panel></>}
      </main>
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
