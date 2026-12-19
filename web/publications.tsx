import { useEffect, useState } from 'react';
import { Plus, ChevronLeft } from 'lucide-react';
import { api, type User } from './api';
import { Button, Field, formatDate, Panel, Result, type Run, Status, str, submit, useList } from './ui';

interface Summary {
  id: string; title: string; category: string; status: string; audience: string;
  scheduledAt?: string; paused: boolean; cancelled: boolean; createdAt: string;
}
interface Publication extends Summary {
  subject: string; body: string; authorId: string; revision: number; reviewNote?: string;
  assets: { id: string; filename: string; placement?: string; dataUrl?: string }[];
}
export interface Contact { id: string; email: string; name: string; kind: string; organisation: string; active: boolean; consent: boolean; unsubscribedAt: string | null }
export interface Group { id: string; name: string; members: { contactId: string }[] }
export interface Template { id: string; name: string; subject: string; body: string }
const audienceLabel = (value: string) => value === 'INTERNAL_ONLY' ? 'Internal Only' : 'Internal and External';

function Composer({ publication, run, onSave, version }: { publication?: Publication; run: Run; onSave: (id: string) => void; version: number }) {
  const templates = useList<Template>('/templates', version);
  const [subject, setSubject] = useState(publication?.subject ?? '');
  const [body, setBody] = useState(publication?.body ?? '');
  return <form className="form" onSubmit={event => {
    const data = submit(event);
    void run(async () => {
      const saved = await api<Publication>(publication ? '/publications/' + publication.id : '/publications', publication ? 'PATCH' : 'POST', {
        title: str(data, 'title'), category: str(data, 'category'), subject, body, audience: str(data, 'audience'), revision: publication?.revision,
      });
      onSave(saved.id);
    }, 'Draft saved');
  }}>
    {templates.data.length > 0 && <Field label="Apply template"><select defaultValue="" onChange={event => {
      const template = templates.data.find(item => item.id === event.target.value);
      if (template) { setSubject(template.subject); setBody(template.body); }
    }}><option value="">Choose a template</option>{templates.data.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}
    <Field label="Publication title"><input name="title" required maxLength={160} defaultValue={publication?.title} /></Field>
    <div className="fields">
      <Field label="Category"><input name="category" required maxLength={160} defaultValue={publication?.category ?? 'General'} /></Field>
      <Field label="Audience"><select name="audience" defaultValue={publication?.audience ?? 'INTERNAL_ONLY'}><option value="INTERNAL_ONLY">Internal Only</option><option value="INTERNAL_AND_EXTERNAL">Internal and External</option></select></Field>
    </div>
    <Field label="Email subject"><input name="subject" required maxLength={160} value={subject} onChange={event => setSubject(event.target.value)} /></Field>
    <Field label="Email body"><textarea name="body" required maxLength={30000} rows={8} value={body} onChange={event => setBody(event.target.value)} /></Field>
    <div><Button>Save draft</Button></div>
  </form>;
}

function Distribution({ publication, version, run }: { publication: Publication; version: number; run: Run }) {
  const groups = useList<Group>('/groups', version);
  const internal = useList<Contact>('/contacts/internal', version);
  const external = useList<Contact>('/contacts/external', version);
  const [all, setAll] = useState(true);
  const [summary, setSummary] = useState('');
  const contacts = publication.audience === 'INTERNAL_ONLY' ? internal.data : [...internal.data, ...external.data];
  return <form className="form" onSubmit={event => {
    const values = submit(event);
    void run(async () => {
      const date = str(values, 'date');
      const response = await api<{ queued: number; excluded: number }>('/publications/' + publication.id + '/distribute', 'POST', {
        all, groupIds: values.getAll('groupIds'), contactIds: values.getAll('contactIds'),
        scheduledAt: date ? new Date(date).toISOString() : undefined,
      });
      setSummary(response.queued + ' queued, ' + response.excluded + ' excluded');
    }, 'Distribution queued');
  }}>
    <p className="muted">{audienceLabel(publication.audience)}. Recipients are checked again at send time.</p>
    <label className="check"><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} /> All eligible contacts</label>
    {!all && <div className="fields">
      <Field label="Distribution groups"><select name="groupIds" multiple size={4}>{groups.data.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></Field>
      <Field label="Individual contacts"><select name="contactIds" multiple size={4}>{contacts.map(contact => <option key={contact.id} value={contact.id}>{contact.name} ({contact.email})</option>)}</select></Field>
    </div>}
    <Field label="Schedule for local date and time (optional)"><input type="datetime-local" name="date" /></Field>
    <div><Button>Queue distribution</Button></div>
    {summary && <p role="status">{summary}</p>}
  </form>;
}

interface Job { id: string; email: string; status: string; attempts: number; lastCode?: string; updatedAt: string }
export function DeliveryReport({ id, version, run, admin }: { id: string; version: number; run: Run; admin: boolean }) {
  const path = '/reports/publication/' + id;
  const jobs = useList<Job>(path, version);
  const [filter, setFilter] = useState(false);
  const [reconcile, setReconcile] = useState('');
  const rows = jobs.data.filter(job => !filter || ['FAILED', 'UNCERTAIN', 'SKIPPED'].includes(job.status));
  return <Panel title="Recipient outcomes">
    <div className="actions"><Button variant="outline" asChild><a href={'/api' + path + '/export'}>Export CSV</a></Button>
      <label className="check"><input type="checkbox" checked={filter} onChange={event => setFilter(event.target.checked)} /> Exceptions only</label></div>
    <Result {...jobs} />
    <div className="table-wrap"><table><thead><tr><th>Recipient</th><th>Outcome</th><th>Attempts</th><th>Reason</th><th>Updated</th>{admin && <th>Action</th>}</tr></thead>
      <tbody>{rows.map(job => <tr key={job.id}><td>{job.email}</td><td><Status value={job.status} /></td><td>{job.attempts}</td><td>{job.lastCode ?? '—'}</td><td>{formatDate(job.updatedAt)}</td>
        {admin && <td>{job.status === 'UNCERTAIN' && <Button variant="outline" onClick={() => setReconcile(job.id)}>Reconcile</Button>}</td>}</tr>)}</tbody></table></div>
    {!jobs.loading && !rows.length && <p className="muted">No matching deliveries.</p>}
    {reconcile && <form className="form" onSubmit={event => {
      const data = submit(event);
      void run(async () => {
        await api('/reports/jobs/' + reconcile + '/resolve', 'POST', { status: str(data, 'status'), reason: str(data, 'reason') });
        setReconcile('');
      }, 'Outcome reconciled');
    }}><Field label="Provider-confirmed outcome"><select name="status"><option value="ACCEPTED">Accepted</option><option value="FAILED">Failed</option></select></Field>
      <Field label="Evidence or provider reference"><input name="reason" required minLength={8} maxLength={160} /></Field><div><Button>Record outcome</Button></div></form>}
  </Panel>;
}

export function Publications({ user, version, run }: { user: User; version: number; run: Run }) {
  const list = useList<Summary>('/publications', version);
  const [selected, select] = useState('');
  const [detail, setDetail] = useState<Publication>();
  const [error, setError] = useState('');
  const [report, showReport] = useState(false);
  useEffect(() => {
    let current = true;
    setError('');
    if (selected && selected !== 'new') {
      api<Publication>('/publications/' + selected).then(value => { if (current) setDetail(value); })
        .catch(error => { if (current) setError(error.message); });
    }
    return () => { current = false; };
  }, [selected, version]);
  const canEdit = ['ADMIN', 'EDITOR'].includes(user.role);
  const canDistribute = ['ADMIN', 'DISTRIBUTOR'].includes(user.role);
  const row = detail?.id === selected ? detail : undefined;
  const ownDraft = row && row.authorId === user.id && ['DRAFT', 'REJECTED'].includes(row.status) && canEdit;
  const path = '/publications/' + selected;

  if (!selected) return <>
    <header className="heading"><div><h1>Publications</h1><p>Manage drafts, reviews and distributions.</p></div>
      {canEdit && <Button onClick={() => select('new')}><Plus size={16} /> New publication</Button>}</header>
    <Panel><Result {...list} /><div className="table-wrap"><table><thead><tr><th>Publication</th><th>Audience</th><th>Status</th><th>Created</th></tr></thead>
      <tbody>{list.data.map(item => <tr key={item.id}>
        <td><button className="text-link" onClick={() => { select(item.id); showReport(false); }}>{item.title}</button><div className="muted">{item.category}</div></td>
        <td>{audienceLabel(item.audience)}</td><td><Status value={item.cancelled ? 'CANCELLED' : item.paused ? 'PAUSED' : item.status} /></td><td>{formatDate(item.createdAt)}</td>
      </tr>)}</tbody></table></div>
      {!list.loading && !list.data.length && <p className="muted">No publications yet.</p>}</Panel>
  </>;
  return <>
    <button className="back" onClick={() => select('')}><ChevronLeft size={17} /> Publications</button>
    <header className="heading"><div><h1>{selected === 'new' ? 'New publication' : row?.title ?? 'Publication'}</h1>
      {row && <p>{audienceLabel(row.audience)} · {row.category}</p>}</div>{row && <Status value={row.cancelled ? 'CANCELLED' : row.paused ? 'PAUSED' : row.status} />}</header>
    {selected === 'new' && <Panel><Composer run={run} onSave={select} version={version} /></Panel>}
    {selected !== 'new' && <Result loading={!row && !error} error={error} />}
    {row && <>
      <Panel title={ownDraft ? 'Publication details' : row.subject}>
        {row.reviewNote && <p className="notice">Review note — {row.reviewNote}</p>}
        {ownDraft ? <Composer key={row.id + ':' + row.revision} publication={row} run={run} onSave={select} version={version} /> : <p className="message">{row.body}</p>}
      </Panel>
      <Panel title="Publication files">
        {row.assets.length === 0 && <p className="muted">No files added.</p>}
        {row.assets.map(asset => {
          const url = asset.dataUrl ?? '/api' + path + '/assets/' + asset.id;
          const inline = asset.placement === 'INLINE' || asset.placement === 'BOTH';
          return <div key={asset.id}>
            <div className="actions">
              {asset.placement !== 'INLINE' ? <a className="text-link" href={url} download={asset.filename}>{asset.filename}</a> : <span>{asset.filename}</span>}
              <span className="muted">{asset.placement === 'BOTH' ? 'Inline and attachment' : inline ? 'Inline' : 'Attachment'}</span>
              {ownDraft && <Button variant="outline" onClick={() => void run(() => api(path + '/assets/' + asset.id, 'DELETE'), 'File removed')}>Remove</Button>}
            </div>
            {inline && <img className="max-w-full max-h-72 rounded-md object-contain" src={url} alt={asset.filename} />}
          </div>;
        })}
        {ownDraft && <form className="actions" onSubmit={event => {
          const form = event.currentTarget;
          const data = submit(event);
          void run(async () => { await api(path + '/assets', 'POST', data); form.reset(); }, 'File added');
        }}>
          <Field label="Publication file"><input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg" /></Field>
          <Field label="Show file as"><select name="placement">
            <option value="ATTACHMENT">Attachment</option><option value="INLINE">Inline image</option><option value="BOTH">Inline image and attachment</option>
          </select></Field>
          <Button variant="outline">Add file</Button>
        </form>}
      </Panel>
      {ownDraft && <Panel title="Approval"><Button onClick={() => void run(() => api(path + '/submit', 'POST'), 'Submitted for review')}>Submit for review</Button></Panel>}
      {row.status === 'REVIEW' && row.authorId !== user.id && ['ADMIN', 'APPROVER'].includes(user.role) && <Panel title="Review">
        <form className="form" onSubmit={event => {
          const native = event.nativeEvent as SubmitEvent;
          const decision = (native.submitter as HTMLButtonElement).value;
          const data = submit(event);
          void run(() => api(path + '/review', 'POST', { decision, revision: row.revision, note: str(data, 'note') }), 'Review recorded');
        }}><Field label="Review note"><input name="note" maxLength={160} /></Field><div className="actions"><Button value="APPROVED">Approve</Button><Button variant="outline" value="REJECTED">Reject</Button></div></form>
      </Panel>}
      {row.status === 'APPROVED' && canDistribute && <Panel title="Distribution"><Distribution publication={row} version={version} run={run} /></Panel>}
      {row.status === 'SCHEDULED' && <Panel title="Distribution"><p>Scheduled for {formatDate(row.scheduledAt)}</p>
        <div className="actions">
          {canDistribute && !row.cancelled && <>
            <Button variant="outline" onClick={() => void run(() => api(path + '/control', 'POST', { action: row.paused ? 'resume' : 'pause' }), 'Queue updated')}>{row.paused ? 'Resume' : 'Pause'}</Button>
            <Button variant="destructive" onClick={() => {
              if (window.confirm('Cancel all deliveries that have not entered submission?')) void run(() => api(path + '/control', 'POST', { action: 'cancel' }), 'Distribution cancelled');
            }}>Cancel distribution</Button>
          </>}
          {['ADMIN', 'DISTRIBUTOR', 'AUDITOR'].includes(user.role) && <Button variant="outline" onClick={() => showReport(!report)}>{report ? 'Hide report' : 'View delivery report'}</Button>}
        </div>
      </Panel>}
      {report && <DeliveryReport id={row.id} version={version} run={run} admin={user.role === 'ADMIN'} />}
    </>}
  </>;
}
