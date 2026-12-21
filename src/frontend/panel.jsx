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
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [state, setState] = useState(null);
  const [accountId, setAccountId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [taskResults, setTaskResults] = useState([]);
  const [people, setPeople] = useState([]);

  const apply = useCallback((result) => {
    if (result?.error) {
      setError(result.error);
    } else {
      setError('');
      setState(result);
      if (result?.results) setTaskResults(result.results);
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

  if (!issueKey) return <Text>Open this panel from an offboarding issue.</Text>;
  const verdict = state?.verdict;
  const [label, appearance] = stateLabel[verdict?.state] ?? stateLabel['no-check'];

  return (
    <Stack space="space.200">
      <Heading size="small">Last Day — can this offboarding close?</Heading>
      <Lozenge appearance={appearance}>{label}</Lozenge>
      {state?.snapshot && <Strong>{state.snapshot.employee.displayName}</Strong>}
      {state?.override && verdict?.state === 'override' && <Text>Override by {state.override.byName}, expires {new Date(state.override.expiresAt).toLocaleString()}.</Text>}
      {state?.snapshot?.demo && (
        <SectionMessage appearance="warning" title="Fictional demo data">
          <Text>This check uses invented people and equipment so you can see how Last Day works. Run a real check below to replace it.</Text>
        </SectionMessage>
      )}
      {verdict?.state === 'blocked' ? (
        <Text>
          {verdict.blockers.length} item(s) are still attached to the departing employee. Clear them,
          or record a named override with a reason below.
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

      <Heading size="xsmall">Run the check</Heading>
      <Text>Find the departing employee by name</Text>
      <Textfield
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        placeholder="Start typing a name, e.g. Maya Chen"
      />
      <Button
        isDisabled={busy !== '' || displayName.trim().length < 2}
        onClick={() => {
          setBusy('searchUsers');
          setError('');
          invoke('searchUsers', { query: displayName.trim() })
            .then((r) => {
              if (r?.error) setError(r.error);
              setPeople(r?.users ?? []);
              setBusy('');
            })
            .catch((e) => {
              setError(String(e));
              setBusy('');
            });
        }}
      >
        {busy === 'searchUsers' ? 'Searching…' : 'Search people'}
      </Button>
      {people.map((person) => (
        <Button
          key={person.accountId}
          appearance="subtle"
          onClick={() => {
            setAccountId(person.accountId);
            setDisplayName(person.displayName);
            setPeople([]);
          }}
        >
          {person.displayName}
        </Button>
      ))}
      <Text>Departing employee&apos;s Atlassian account ID</Text>
      <Textfield value={accountId} onChange={(e) => setAccountId(e.target.value)} placeholder="e.g. 712020:abcd-1234" />
      <Button appearance="primary" isDisabled={busy !== ''} onClick={() => call('runCheck', { accountId, displayName })}>
        {busy === 'runCheck' ? 'Checking…' : 'Check what they still hold'}
      </Button>
      <Button isDisabled={busy !== ''} onClick={() => call('loadDemo', {})}>
        Load fictional demo instead
      </Button>
      {state?.snapshot && !state.snapshot.demo && (
        <Button isDisabled={busy !== ''} onClick={() => call('runCheck', { accountId: state.snapshot.employee.accountId, displayName: state.snapshot.employee.displayName })}>
          {busy === 'runCheck' ? 'Checking…' : 'Recheck'}
        </Button>
      )}
      {state?.snapshot?.demo && verdict?.state === 'blocked' && (
        <Button isDisabled={busy !== ''} onClick={() => call('clearDemo', {})}>
          Simulate everything handed over
        </Button>
      )}

      {state?.plan?.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Clear the list</Heading>
          <Text>One sub-task per item: collect equipment, remove access, hand work over. Last Day never revokes access itself.</Text>
          <Button isDisabled={busy !== ''} onClick={() => call('createTasks', { demo: state?.snapshot?.demo })}>
            {busy === 'createTasks' ? 'Creating…' : `Create ${state.plan.length} follow-up task(s)`}
          </Button>
          {taskResults.map((r) => (
            <Text key={r.summary}>
              {r.ok ? `✓ ${r.key} — ${r.summary}` : `✗ ${r.summary}: ${r.error}`}
            </Text>
          ))}
        </Stack>
      )}

      {verdict?.state === 'blocked' && (
        <Stack space="space.100">
          <Heading size="xsmall">Override, with your name on it</Heading>
          <Text>
            Closing anyway is a human decision. It is recorded under your name, with your reason,
            on this issue and in the audit log. The blockers stay visible and the override expires in 7 days.
          </Text>
          <Textfield value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it safe to close anyway?" />
          <Button appearance="warning" isDisabled={busy !== ''} onClick={() => call('recordOverride', { reason, demo: state?.snapshot?.demo })}>
            {busy === 'recordOverride' ? 'Recording…' : 'Record override under my name'}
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
