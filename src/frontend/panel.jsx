import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Lozenge,
  SectionMessage,
  Stack,
  Strong,
  Text,
  Textfield,
  UserPicker,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const stateLabel = {
  'no-check': ['Not checked yet', 'default'],
  'stale-check': ['Check is out of date', 'moved'],
  blocked: ['Cannot close yet', 'removed'],
  override: ['Override recorded', 'inprogress'],
  clear: ['Clear to close', 'success'],
};

function Panel() {
  const issueKey = useProductContext()?.extension?.issue?.key;
  if (!issueKey) return <Text>Open this panel from an offboarding issue.</Text>;
  return <IssuePanel key={issueKey} issueKey={issueKey} />;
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
    if (issueKey) invoke('getState', { issueKey }).then(apply).catch((e) => setError(String(e)));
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
  const verdict = state?.verdict;
  const taskResults = state?.results ?? [];
  const allCreated = taskResults.length > 0 && taskResults.every(result => result.ok);
  const [label, appearance] = stateLabel[verdict?.state] ?? stateLabel['no-check'];

  const details = (
    <Stack space="space.200">
      <Heading size="small">Offboarding check</Heading>
      <Lozenge appearance={appearance}>{label}</Lozenge>
      {state?.snapshot && <Strong>{state.snapshot.employee.displayName}</Strong>}
      {state?.override && verdict?.state === 'override' && <Text>Override by {state.override.byName}, expires {new Date(state.override.expiresAt).toLocaleString()}.</Text>}
      {state?.snapshot?.demo && (
        <SectionMessage appearance="warning" title="Fictional demo data">
          <Text>The employee and equipment are fictional. Sub-tasks and comments are saved in Jira.</Text>
        </SectionMessage>
      )}
      {verdict?.state === 'blocked' ? (
        <Text>
          {verdict.blockers.length === 1 ? '1 item needs attention.' : `${verdict.blockers.length} items need attention.`}
        </Text>
      ) : (
        verdict && <Text>{verdict.message}</Text>
      )}
      {state?.snapshot && <Text>Last checked: {new Date(state.snapshot.checkedAt).toLocaleString()}</Text>}
      {state?.summary?.length > 0 && (
        <Stack space="space.050">
          {state.summary.map((row) => <Text key={row.label}>{row.label}: {row.count} outstanding</Text>)}
        </Stack>
      )}
      {verdict?.blockers?.length > 0 && (
        <Stack space="space.100">
          <Strong>Still attached:</Strong>
          {verdict.blockers.map((b) => (
            <Text key={`${b.type}-${b.id}`}>• {b.reason}</Text>
          ))}
        </Stack>
      )}
      {error && (
        <SectionMessage appearance="error" title="That did not work">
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
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      {details}
      {!state.snapshot || changingEmployee ? (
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
          {!state.snapshot.demo && (
            <Button
              appearance="primary"
              isDisabled={busy !== ''}
              onClick={() => call('runCheck', { accountId: state.snapshot.employee.accountId })}
            >
              {busy === 'runCheck' ? 'Checking…' : 'Recheck'}
            </Button>
          )}
          <Button isDisabled={busy !== ''} onClick={() => setChangingEmployee(true)}>
            {state.snapshot.demo ? 'Start a real check' : 'Change employee'}
          </Button>
        </Stack>
      )}
      {!changingEmployee && state.snapshot?.demo && verdict?.state === 'blocked' && (
        <Button isDisabled={busy !== ''} onClick={() => call('clearDemo', {})}>
          Simulate everything handed over
        </Button>
      )}

      {!changingEmployee && state.plan?.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Follow-up tasks</Heading>
          <Text>Sub-tasks track the handover. Recheck once the work is done.</Text>
          {!allCreated && (
            <Button isDisabled={busy !== ''} onClick={() => call('createTasks', { demo: state.snapshot.demo })}>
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

      {!changingEmployee && verdict?.state === 'blocked' && (
        <Stack space="space.100">
          <Heading size="xsmall">Override this check</Heading>
          <Text>
            Jira records your name and reason. The override expires after seven days or on the next check.
          </Text>
          <Textfield value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it safe to close anyway?" />
          <Button appearance="warning" isDisabled={busy !== ''} onClick={() => call('recordOverride', { reason, snapshotId: state.snapshot.id })}>
            {busy === 'recordOverride' ? 'Recording…' : 'Record override'}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
