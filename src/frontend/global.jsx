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
} from '@forge/react';
import { invoke } from '@forge/bridge';

function Setup() {
  return (
    <Stack space="space.100">
      <Heading size="small">Set up the close rule</Heading>
      <Text>Use a company-managed workflow dedicated to offboarding. The rule applies to every ticket using that transition.</Text>
      <Text>1. In Jira, open Settings → Work items → Workflows. Edit the offboarding workflow.</Text>
      <Text>2. Select the transition into Done or Closed. Under Rules, select Add → Validate details → Last Day: offboarding is clear.</Text>
      <Text>3. Repeat for every closing transition, then publish the workflow.</Text>
      <Heading size="small">Test the rule</Heading>
      <Text>On a fresh test ticket, open Last Day and select <Strong>Load fictional demo</Strong>. Try closing it. Jira should refuse and list nine items.</Text>
      <Text>Select <Strong>Simulate everything handed over</Strong>. Progress reaches 100%, but Jira still requires a real employee check.</Text>
      <Text>For real checks, install Last Day in both Jira and Confluence. A failed page check blocks closure.</Text>
    </Stack>
  );
}

function GlobalPage() {
  return (
    <Stack space="space.300">
      <Heading size="medium">Last Day</Heading>
      <Setup />
      <Registry />
    </Stack>
  );
}

function Registry() {
  const [assets, setAssets] = useState(null);
  const [audit, setAudit] = useState([]);
  const [label, setLabel] = useState('');
  const [holderAccountId, setHolderAccountId] = useState('');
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
    invoke(name, payload).then(result => {
      if (!result.error && name === 'addAsset') setLabel('');
      apply(result);
    }).catch((e) => {
      setError(String(e));
      setBusy(false);
    });
  };

  if (!assets) return <Text>{error || 'Loading equipment registry…'}</Text>;

  return (
    <Stack space="space.300">
      {error && (
        <SectionMessage appearance="error" title="Could not update equipment">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="small">Equipment registry</Heading>
        <Text>Register items here. After marking an item returned, run Recheck on the ticket.</Text>
        <Text>Item label</Text>
        <Textfield value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Laptop LT-1042" />
        <UserPicker
          name="holder"
          label="Equipment holder"
          placeholder="Search by name"
          onChange={user => setHolderAccountId(user?.id ?? '')}
        />
        <Button
          appearance="primary"
          isDisabled={busy || !label.trim() || !holderAccountId}
          onClick={() => call('addAsset', { label, holderAccountId })}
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
