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
} from '@forge/react';
import { invoke } from '@forge/bridge';

function GlobalPage() {
  const [assets, setAssets] = useState([]);
  const [audit, setAudit] = useState([]);
  const [label, setLabel] = useState('');
  const [holderAccountId, setHolderAccountId] = useState('');
  const [holderName, setHolderName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((result) => {
    if (result?.error) setError(result.error);
    else {
      setError('');
      setAssets(result.assets ?? []);
      setAudit(result.audit ?? []);
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    invoke('getRegistry').then(apply).catch((e) => setError(String(e)));
  }, [apply]);

  const call = (name, payload) => {
    setBusy(true);
    invoke(name, payload).then(apply).catch((e) => {
      setError(String(e));
      setBusy(false);
    });
  };

  return (
    <Stack space="space.300">
      <Heading size="medium">Last Day</Heading>
      <Text>
        An offboarding ticket cannot close while the departing employee still holds equipment,
        access groups, open issues, or Confluence pages — unless a named person records an
        override with a reason. Open any offboarding issue and use the Last Day panel to run the check.
      </Text>

      <Stack space="space.100">
        <Heading size="small">Setup checklist for admins</Heading>
        <Text>1. Install Last Day on this site (Jira, and Confluence if you want page checks).</Text>
        <Text>2. In the offboarding workflow, add the validator “Last Day: offboarding is clear” to the close transition. Company-managed projects only.</Text>
        <Text>3. Register company equipment below, so the check knows who holds what.</Text>
        <Text>4. Try it: open an issue, load the fictional demo in the panel, then try to close the issue. Jira refuses, with the reasons listed.</Text>
      </Stack>

      {error && (
        <SectionMessage appearance="error" title="That did not work">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="small">Equipment registry</Heading>
        <Text>
          Last Day keeps its own simple list instead of guessing at your asset system.
          Register each laptop, badge, or key against the person holding it.
        </Text>
        <Text>Item label</Text>
        <Textfield value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Laptop LT-1042" />
        <Text>Holder&apos;s Atlassian account ID</Text>
        <Textfield value={holderAccountId} onChange={(e) => setHolderAccountId(e.target.value)} placeholder="e.g. 712020:abcd-1234" />
        <Text>Holder&apos;s name</Text>
        <Textfield value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="e.g. Maya Chen" />
        <Button
          appearance="primary"
          isDisabled={busy}
          onClick={() => call('addAsset', { label, holderAccountId, holderName })}
        >
          Register item
        </Button>
        {assets.length === 0 && <Text>No equipment registered yet.</Text>}
        {assets.map((a) => (
          <Stack key={a.id} space="space.050">
            <Text>
              <Strong>{a.label}</Strong> — held by {a.holderName}{' '}
              <Lozenge appearance={a.status === 'returned' ? 'success' : 'removed'}>
                {a.status === 'returned' ? 'Returned' : 'Still out'}
              </Lozenge>
            </Text>
            {a.status !== 'returned' && (
              <Button isDisabled={busy} onClick={() => call('markAssetReturned', { assetId: a.id })}>
                Mark returned
              </Button>
            )}
          </Stack>
        ))}
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Audit log</Heading>
        <Text>Checks, task creation, returns, and overrides. Overrides name the person who decided.</Text>
        {audit.length === 0 && <Text>Nothing recorded yet.</Text>}
        {audit.map((entry, i) => (
          <Text key={i}>
            {new Date(entry.at).toLocaleString()} — {entry.action}
            {entry.issueKey ? ` on ${entry.issueKey}` : ''} by {entry.by}: {entry.detail}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <GlobalPage />
  </React.StrictMode>,
);
