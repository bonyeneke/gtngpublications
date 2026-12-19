import { useEffect, useState } from 'react';
import { api, type User } from './api';
import type { Contact, Group, Template } from './publications';
import { Button, Field, formatDate, Panel, Result, type Run, Status, str, submit, useList } from './ui';

type PageProps = { version: number; run: Run };
export function Contacts({ version, run, user }: PageProps & { user: User }) {
  const [kind, setKind] = useState('internal');
  const [importSummary, setImportSummary] = useState('');
  const [selected, select] = useState('');
  const path = '/contacts/' + kind;
  const rows = useList<Contact>(path, version);
  const record = rows.data.find(item => item.id === selected && item.kind.toLowerCase() === kind);
  return <>
    <header className="heading"><div><h1>Contacts</h1><p>Manage recipients and subscription preferences.</p></div>
      <Button variant="outline" asChild><a href={'/api' + path + '/export'}>Export CSV</a></Button></header>
    <div className="actions">{['internal', 'external'].map(value => <Button key={value} aria-pressed={kind === value} variant={kind === value ? 'default' : 'outline'} onClick={() => { setKind(value); select(''); }}>
      {value === 'internal' ? 'Internal' : 'External'}
    </Button>)}</div>
    <Panel><Result {...rows} /><div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Organisation</th><th>Status</th></tr></thead><tbody>
      {rows.data.filter(row => row.kind.toLowerCase() === kind).map(row => <tr key={row.id}><td><button className="text-link" onClick={() => select(row.id)}>{row.name}</button></td>
        <td>{row.email}</td><td>{row.organisation || '—'}</td><td><Status value={!row.active ? 'INACTIVE' : row.unsubscribedAt ? 'SUPPRESSED' : kind === 'external' && !row.consent ? 'NO_CONSENT' : 'ACTIVE'} /></td></tr>)}
    </tbody></table></div></Panel>
    <div className="columns">
      <Panel title={record ? 'Edit contact' : 'Add contact'}>
        <form className="form" key={kind + ':' + selected} onSubmit={event => {
          const form = event.currentTarget;
          const values = submit(event);
          void run(async () => {
            await api(record ? path + '/' + record.id : path, record ? 'PATCH' : 'POST', {
              name: str(values, 'name'), organisation: str(values, 'organisation'), active: values.has('active'),
              email: record ? undefined : str(values, 'email'), consent: record ? undefined : values.has('consent'),
            });
            if (!record) form.reset();
          }, 'Contact saved');
        }}>
          <Field label="Full name"><input name="name" required defaultValue={record?.name} /></Field>
          <Field label="Email address"><input name="email" type="email" required readOnly={!!record} defaultValue={record?.email} /></Field>
          <Field label="Organisation"><input name="organisation" defaultValue={record?.organisation} /></Field>
          <label className="check"><input type="checkbox" name="active" defaultChecked={record?.active ?? true} /> Active recipient</label>
          {kind === 'external' && !record && <label className="check"><input type="checkbox" name="consent" /> Consent documented</label>}
          <div className="actions"><Button>Save contact</Button>{record && <Button type="button" variant="outline" onClick={() => select('')}>Add another</Button>}</div>
        </form>
      </Panel>
      <Panel title="Import contacts">
        <form className="form" onSubmit={event => {
          const form = event.currentTarget;
          const values = submit(event);
          const file = values.get('source') as File;
          void run(async () => {
            const result = await api<{ added: number; skipped: number }>(path + '/import', 'POST', { source: await file.text() });
            setImportSummary(result.added + ' added, ' + result.skipped + ' existing or duplicate');
            form.reset();
          });
        }}>
          <p className="muted">Required CSV headers are email and name. Optional headers are organisation, active and consent.</p>
          <Field label="Contacts CSV"><input name="source" type="file" accept=".csv,text/csv" required /></Field>
          <div><Button>Import CSV</Button></div>
          {importSummary && <p role="status">{importSummary}</p>}
        </form>
      </Panel>
    </div>
    {record && kind === 'external' && user.role === 'ADMIN' && <Panel title="Subscription">
      <form className="form" key={record.id} onSubmit={event => {
        const values = submit(event);
        void run(() => api('/subscriptions/' + record.id, 'PATCH', { consent: str(values, 'consent') === 'true', reason: str(values, 'reason') }), 'Subscription updated');
      }}><Field label="Subscription action"><select name="consent"><option value="false">Suppress</option><option value="true">Record renewed consent</option></select></Field>
        <Field label="Reason or consent evidence"><input name="reason" required minLength={5} maxLength={160} /></Field><div><Button>Save subscription</Button></div></form>
    </Panel>}
  </>;
}

export function Groups({ version, run }: PageProps) {
  const groups = useList<Group>('/groups', version);
  const internal = useList<Contact>('/contacts/internal', version);
  const external = useList<Contact>('/contacts/external', version);
  const [selected, select] = useState('');
  const group = groups.data.find(row => row.id === selected);
  return <>
    <header className="heading"><div><h1>Distribution groups</h1><p>Reuse recipient lists across publications.</p></div></header>
    <div className="columns"><Panel title="Groups"><Result {...groups} /><ul className="record-list">{groups.data.map(row => <li key={row.id}><button className="text-link" onClick={() => select(row.id)}>{row.name}</button><span>{row.members.length} contacts</span></li>)}</ul></Panel>
      <Panel title={group ? 'Edit group' : 'New group'}>
        <form className="form" key={selected} onSubmit={event => {
          const values = submit(event);
          void run(async () => {
            await api(group ? '/groups/' + group.id : '/groups', group ? 'PUT' : 'POST', { name: str(values, 'name'), contactIds: values.getAll('contacts') });
            select('');
            event.target instanceof HTMLFormElement && event.target.reset();
          }, 'Group saved');
        }}><Field label="Group name"><input name="name" required defaultValue={group?.name} /></Field>
          <Field label="Group contacts"><select name="contacts" multiple size={7} defaultValue={group?.members.map(row => row.contactId)}>
            {[...internal.data, ...external.data].map(row => <option key={row.id} value={row.id}>{row.name} ({row.email})</option>)}
          </select></Field>
          <div className="actions"><Button>Save group</Button>
            {group && <><Button type="button" variant="outline" onClick={() => select('')}>New group</Button><Button type="button" variant="destructive" onClick={() => {
              if (window.confirm('Delete this group?')) void run(async () => { await api('/groups/' + group.id, 'DELETE'); select(''); }, 'Group deleted');
            }}>Delete</Button></>}</div>
        </form>
      </Panel></div>
  </>;
}

export function Templates({ version, run }: PageProps) {
  const rows = useList<Template>('/templates', version);
  const [selected, select] = useState('');
  const template = rows.data.find(row => row.id === selected);
  return <>
    <header className="heading"><div><h1>Email templates</h1><p>Save reusable email subjects and copy.</p></div></header>
    <div className="columns"><Panel title="Templates"><Result {...rows} /><ul className="record-list">{rows.data.map(row => <li key={row.id}><button className="text-link" onClick={() => select(row.id)}>{row.name}</button></li>)}</ul></Panel>
      <Panel title={template ? 'Edit template' : 'New template'}>
        <form className="form" key={selected} onSubmit={event => {
          const form = event.currentTarget;
          const values = submit(event);
          void run(async () => {
            await api(template ? '/templates/' + template.id : '/templates', template ? 'PUT' : 'POST', { name: str(values, 'name'), subject: str(values, 'subject'), body: str(values, 'body') });
            select('');
            form.reset();
          }, 'Template saved');
        }}><Field label="Template name"><input name="name" required defaultValue={template?.name} /></Field>
          <Field label="Email subject"><input name="subject" required defaultValue={template?.subject} /></Field>
          <Field label="Email body"><textarea name="body" rows={7} required defaultValue={template?.body} /></Field>
          <div className="actions"><Button>Save template</Button>
            {template && <><Button type="button" variant="outline" onClick={() => select('')}>New template</Button><Button type="button" variant="destructive" onClick={() => {
              if (window.confirm('Delete this template?')) void run(async () => { await api('/templates/' + template.id, 'DELETE'); select(''); }, 'Template deleted');
            }}>Delete</Button></>}</div>
        </form>
      </Panel></div>
  </>;
}
const roles = { ADMIN: 'Administrator', EDITOR: 'Publisher', APPROVER: 'Approver', DISTRIBUTOR: 'Distributor', AUDITOR: 'Viewer' };
interface Account extends User { email: string; active: boolean }
export function Users({ version, run }: PageProps) {
  const rows = useList<Account>('/users', version);
  const [selected, select] = useState('');
  const account = rows.data.find(row => row.id === selected);
  return <>
    <header className="heading"><div><h1>User management</h1><p>Manage local accounts and roles.</p></div></header>
    <div className="columns"><Panel title="Users"><Result {...rows} /><ul className="record-list">{rows.data.map(row => <li key={row.id}><button className="text-link" onClick={() => select(row.id)}>{row.name}</button><span>{roles[row.role]}{!row.active && ' · Inactive'}</span></li>)}</ul></Panel>
      <Panel title={account ? 'Edit user' : 'New user'}>
        <form className="form" key={selected} onSubmit={event => {
          const form = event.currentTarget;
          const values = submit(event);
          void run(async () => {
            await api(account ? '/users/' + account.id : '/users', account ? 'PATCH' : 'POST', {
              name: str(values, 'name'), email: account ? undefined : str(values, 'email'), role: str(values, 'role'),
              password: str(values, 'password') || undefined, active: account ? values.has('active') : undefined,
            });
            select('');
            form.reset();
          }, 'User saved');
        }}><Field label="Full name"><input name="name" required defaultValue={account?.name} /></Field>
          <Field label="Email address"><input name="email" type="email" required readOnly={!!account} defaultValue={account?.email} /></Field>
          <Field label="Role"><select name="role" defaultValue={account?.role ?? 'AUDITOR'}>{Object.entries(roles).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></Field>
          <Field label={account ? 'New password (optional)' : 'Initial password'}><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required={!account} /></Field>
          {account && <label className="check"><input type="checkbox" name="active" defaultChecked={account.active} /> Active account</label>}
          <div className="actions"><Button>Save user</Button>{account && <Button type="button" variant="outline" onClick={() => select('')}>New user</Button>}</div>
        </form>
      </Panel></div>
  </>;
}
const limits = { perMinute: 'Per minute', intervalMinutes: 'Batch interval in minutes', perInterval: 'Per batch interval', perHour: 'Per hour', perDay: 'Per day', maxAttempts: 'Maximum attempts' };
type SettingsRecord = Record<keyof typeof limits, number> & { provider: string; paused: boolean; mode: string };
export function Settings({ version, run }: PageProps) {
  const [row, setRow] = useState<SettingsRecord>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<SettingsRecord>('/settings').then(value => { if (current) setRow(value); }).catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [version]);
  return <><header className="heading"><div><h1>System settings</h1><p>Configure delivery provider and queue limits.</p></div>{row && <Status value={row.mode} />}</header>
    <Panel title="Email delivery"><Result error={error} loading={!row} />
      {row && <form className="form" key={version} onSubmit={event => {
        const values = submit(event);
        void run(() => api('/settings', 'PATCH', {
          provider: str(values, 'provider'), paused: values.has('paused'),
          ...Object.fromEntries(Object.keys(limits).map(key => [key, Number(values.get(key))])),
        }), 'Settings saved');
      }}><Field label="Provider for new distributions"><select name="provider" defaultValue={row.provider}>
        <option value="smtp">Standard SMTP</option><option value="godaddy">GoDaddy gateway</option><option value="ses">Amazon SES SMTP</option><option value="brevo">Brevo SMTP</option><option value="sendgrid">SendGrid SMTP</option></select></Field>
        <div className="fields">{Object.entries(limits).map(([key, title]) => <Field key={key} label={title}><input name={key} type="number" min={1} max={key === 'maxAttempts' ? 10 : key === 'intervalMinutes' ? 60 : 100000} required defaultValue={row[key as keyof typeof limits]} /></Field>)}</div>
        <label className="check"><input name="paused" type="checkbox" defaultChecked={row.paused} /> Pause all new submissions</label>
        <div><Button>Save settings</Button></div>
      </form>}</Panel></>;
}
export function Reports({ version }: { version: number }) {
  const rows = useList<{ status: string; count: number }>('/reports', version);
  return <><header className="heading"><div><h1>Delivery reports</h1><p>Track recipient outcomes across all distributions.</p></div></header>
    <Panel title="Queue outcomes"><Result {...rows} /><ul className="record-list">{rows.data.map(row => <li key={row.status}><Status value={row.status} /><strong>{row.count}</strong></li>)}</ul>
      {!rows.loading && !rows.data.length && <p className="muted">No recipient jobs yet.</p>}
      <p className="muted">Open a scheduled publication to view its recipient report or export CSV.</p></Panel></>;
}
export function Audit({ version }: { version: number }) {
  const [before, setBefore] = useState('');
  const rows = useList<{ id: string; actorId?: string; action: string; targetId: string; createdAt: string; detail?: unknown }>('/audit' + (before ? '?before=' + encodeURIComponent(before) : ''), version);
  return <><header className="heading"><div><h1>Audit log</h1><p>Review account, publication and delivery activity.</p></div></header>
    <Panel><Result {...rows} /><div className="table-wrap"><table><thead><tr><th>When</th><th>Event</th><th>Actor</th><th>Target</th><th>Details</th></tr></thead>
      <tbody>{rows.data.map(row => <tr key={row.id}><td>{formatDate(row.createdAt)}</td><td>{row.action}</td><td>{row.actorId ?? 'System / recipient'}</td><td>{row.targetId}</td><td>{row.detail == null ? '—' : JSON.stringify(row.detail)}</td></tr>)}</tbody></table></div>
      <div className="actions">{before && <Button variant="outline" onClick={() => setBefore('')}>Latest entries</Button>}
        {rows.data.length === 200 && <Button variant="outline" onClick={() => setBefore(rows.data[199].createdAt)}>Older entries</Button>}</div></Panel></>;
}
