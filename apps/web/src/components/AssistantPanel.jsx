import AskBox from './AskBox.jsx';
import Panel from './Panel.jsx';
import QaHistory from './QaHistory.jsx';

/**
 * The Assistant tab (P6-T13, P6-T14): the question box on top, the history below.
 * @param {{ connection: string, latestQaId: number | undefined }} props
 */
export default function AssistantPanel({ connection, latestQaId }) {
  return (
    <Panel title="Assistant">
      <AskBox online={connection === 'connected'} />
      <QaHistory connection={connection} latestQaId={latestQaId} />
    </Panel>
  );
}
