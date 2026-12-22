import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Stack,
  Strong,
  Text,
  Textfield,
  UserPicker,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { groupBlockers } from '../core/lastday.js';

const stateLabel = {
  'no-check': ['Not checked yet', 'default'],
  'stale-check': ['Check is out of date', 'moved'],
  blocked: ['Cannot close yet', 'removed'],
  override: ['Override recorded', 'inprogress'],
  'demo-complete': ['Simulation complete', 'default'],
  'demo-override': ['Simulated override', 'default'],
  clear: ['Clear to close', 'success'],
};

function blockerText(item) {
  switch (item.type) {
    case 'issue': return `${item.label} (${item.status})`;
    case 'page': return item.spaceKey ? `${item.label} (${item.spaceKey})` : item.label;
    case 'group-summary': return item.names.join(', ');
    case 'check-incomplete': return item.reason;
    default: return item.label;
  }
}

function statusText(verdict, override) {
  switch (verdict.state) {
    case 'no-check':
      return 'Select an employee to check equipment, access, Jira tasks and Confluence pages.';
    case 'blocked':
      return verdict.blockers.length === 1 ? '1 item needs attention.' : `${verdict.blockers.length} items need attention.`;
    case 'override':
      return `${override.byName} approved closing until ${new Date(override.expiresAt).toLocaleString()}. “${override.reason}”`;
    default:
      return verdict.message;
  }
}

function Panel() {
  const issueKey = useProductContext()?.extension?.issue?.key;
  if (!issueKey) return <Text>Open this panel from an offboarding issue.</Text>;
  return <IssuePanel key={issueKey} issueKey={issueKey} />;
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const pageSize = 4;

function OffboardingTimeline({ entries }) {
  const [limit, setLimit] = useState(pageSize);
  if (entries === null) return <Text>Timeline unavailable. Reopen the panel to retry.</Text>;
  if (!entries?.length) return null;

  return (
    <Stack space="space.150">
      <Heading size="xsmall">Offboarding timeline</Heading>
      {entries.slice(0, limit).map(({ at, title, by, detail }, i) => (
        <Stack key={`${at}-${i}`} space="space.075">
          {(i === 0 || day.format(at) !== day.format(entries[i - 1].at)) && (
            <Text color="color.text.subtle">{day.format(at)}</Text>
          )}
          <Inline space="space.150" alignBlock="start">
            <Text color="color.text.subtle">{time.format(at)}</Text>
            <Stack space="space.025">
              <Text><Strong>{title}</Strong>{by ? ` · ${by}` : ''}</Text>
              {detail && <Text color="color.text.subtle">{detail}</Text>}
            </Stack>
          </Inline>
        </Stack>
      ))}
      {entries.length > pageSize && (
        <Inline space="space.100">
          {limit < entries.length && (
            <Button appearance="subtle" onClick={() => setLimit(n => n + pageSize)}>Show older activity</Button>
          )}
          {limit > pageSize && (
            <Button appearance="subtle" onClick={() => setLimit(pageSize)}>Show less</Button>
          )}
        </Inline>
      )}
    </Stack>
  );
}

function IssuePanel({ issueKey }) {
  const [state, setState] = useState(null);
  const [accountId, setAccountId] = useState('');
  const [changingEmployee, setChangingEmployee] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const apply = useCallback((result) => {
    if (result?.error) {
      setError(result.error);
    } else {
      setError('');
      setState(result);
      setReason('');
      setAccountId('');
      setChangingEmployee(false);
    }
    setBusy('');
  }, []);

  useEffect(() => {
    invoke('getState', { issueKey }).then(apply).catch((e) => setError(String(e)));
  }, [issueKey, apply]);

  const call = (name, payload) => {
    setBusy(name);
    setError('');
    invoke(name, { issueKey, ...payload }).then(apply).catch((e) => {
      setError(String(e));
      setBusy('');
    });
  };

  if (!state) return <Text>{error || 'Loading offboarding check…'}</Text>;
  const { verdict, snapshot, override, progress } = state;
  const taskResults = state.results ?? [];
  const allCreated = taskResults.length > 0 && taskResults.every(result => result.ok);
  const [label, appearance] = stateLabel[verdict.state] ?? stateLabel['no-check'];

  const details = (
    <Stack space="space.200">
      <Heading size="small">Offboarding check</Heading>
      <Lozenge appearance={appearance}>{label}</Lozenge>
      {snapshot && <Text><Strong>{snapshot.employee.displayName}</Strong></Text>}
      {snapshot && <Text>Last checked {new Date(snapshot.checkedAt).toLocaleString()}</Text>}
      {snapshot?.demo && (
        <SectionMessage appearance="warning" title="Fictional demo data">
          <Text>Simulation cannot authorize closing. Creating sub-tasks still writes to Jira.</Text>
        </SectionMessage>
      )}
      <Text>{statusText(verdict, override)}</Text>
      {progress && (
        <Stack space="space.050">
          <Heading size="xsmall">{`Handover progress · ${progress.percent}%`}</Heading>
          <ProgressBar ariaLabel="Handover progress" value={progress.percent / 100} />
          <Text>{`${progress.resolved} resolved · ${progress.remaining} remaining (including ${progress.added} new)`}</Text>
          <Text>Compared with the first complete check. Group memberships count individually.</Text>
        </Stack>
      )}
      {verdict.blockers.length > 0 && !state.outOfDate && (
        <Text>{`Ask Last Day in Rovo: What should we prioritize for ${issueKey}?`}</Text>
      )}
      {groupBlockers(verdict.blockers).map(({ label, items }) => (
        <Stack key={label} space="space.050">
          <Heading size="xsmall">{`${label} (${items.length})`}</Heading>
          {items.map(item => (
            <Text key={`${item.type}-${item.id}`}>• {blockerText(item)}</Text>
          ))}
        </Stack>
      ))}
      {error && (
        <SectionMessage appearance="error" title="Could not complete the action">
          <Text>{error}</Text>
        </SectionMessage>
      )}
    </Stack>
  );

  if (!state.canEdit) {
    return (
      <Stack space="space.200">
        {details}
        <Text>You can view this check. Changes require permission to edit the issue.</Text>
        <OffboardingTimeline entries={state.timeline} />
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      {details}
      {!snapshot || changingEmployee ? (
        <Stack space="space.100">
          <UserPicker
            name="employee"
            label="Departing employee"
            placeholder="Search by name"
            onChange={user => setAccountId(user?.id ?? '')}
          />
          <Button
            appearance="primary"
            isDisabled={busy !== '' || !accountId}
            onClick={() => call('runCheck', { accountId })}
          >
            {busy === 'runCheck' ? 'Checking…' : 'Check what they still hold'}
          </Button>
          {changingEmployee ? (
            <Button isDisabled={busy !== ''} onClick={() => { setChangingEmployee(false); setAccountId(''); }}>
              Cancel
            </Button>
          ) : (
            <Button isDisabled={busy !== ''} onClick={() => call('loadDemo', {})}>
              Load fictional demo
            </Button>
          )}
        </Stack>
      ) : (
        <Stack space="space.100">
          {!snapshot.demo && (
            <Button
              appearance="primary"
              isDisabled={busy !== ''}
              onClick={() => call('runCheck', { accountId: snapshot.employee.accountId })}
            >
              {busy === 'runCheck' ? 'Checking…' : 'Recheck'}
            </Button>
          )}
          {snapshot.demo && verdict.state === 'blocked' && progress?.resolved === 0 && (
            <Button isDisabled={busy !== ''} onClick={() => call('partialDemo', { snapshotId: snapshot.id })}>
              Simulate handing over 6 items
            </Button>
          )}
          {snapshot.demo && verdict.state === 'blocked' && (
            <Button appearance="primary" isDisabled={busy !== ''} onClick={() => call('clearDemo', {})}>
              Simulate everything handed over
            </Button>
          )}
          <Button isDisabled={busy !== ''} onClick={() => setChangingEmployee(true)}>
            {snapshot.demo ? 'Start a real check' : 'Change employee'}
          </Button>
        </Stack>
      )}

      {!changingEmployee && state.plan?.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Follow-up tasks</Heading>
          <Text>Sub-tasks track the handover. Recheck once the work is done.</Text>
          {!allCreated && (
            <Button isDisabled={busy !== ''} onClick={() => call('createTasks', { snapshotId: snapshot.id })}>
              {busy === 'createTasks' ? 'Creating…' : 'Create missing sub-tasks'}
            </Button>
          )}
          {taskResults.map((result, i) => (
            <Text key={result.key ?? i}>
              {result.ok
                ? `${result.alreadyCreated ? 'Existing' : 'Created'} ${result.key} — ${result.summary}`
                : `Failed to create ${result.summary} — ${result.error}`}
            </Text>
          ))}
        </Stack>
      )}

      {!changingEmployee && verdict.state === 'blocked' && (
        <Stack space="space.100">
          <Heading size="xsmall">{snapshot.demo ? 'Simulate an override' : 'Override this check'}</Heading>
          <Text>
            {snapshot.demo
              ? 'This records a demo decision in the audit log. The ticket stays blocked.'
              : 'Your approval expires after seven days or on the next check. Jira records your name and reason.'}
          </Text>
          <Textfield value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (at least 10 characters)" />
          <Button
            appearance="warning"
            isDisabled={busy !== '' || reason.trim().length < 10}
            onClick={() => call('recordOverride', { reason, snapshotId: snapshot.id })}
          >
            {busy === 'recordOverride' ? 'Recording…' : snapshot.demo ? 'Simulate override' : 'Record override'}
          </Button>
        </Stack>
      )}
      <OffboardingTimeline entries={state.timeline} />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
