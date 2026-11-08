import DeleteAllSetting from './DeleteAllSetting.jsx';
import EcoSetting from './EcoSetting.jsx';
import Panel from './Panel.jsx';
import RetentionSetting from './RetentionSetting.jsx';

/**
 * The Settings tab (P5-T07, D-059): how long frames are kept, eco mode and delete all. While the
 * socket is down the API may be gone too, so the controls are off and show no value (D-054).
 * @param {{
 *   connection: string,
 *   streamState: string,
 *   streamStatus: import('@blindassist/shared').StreamStatus | null,
 *   onRetentionChanged: () => void,
 *   onAllDeleted: () => void,
 * }} props
 */
export default function SettingsPanel({
  connection,
  streamState,
  streamStatus,
  onRetentionChanged,
  onAllDeleted,
}) {
  const online = connection === 'connected';
  return (
    <Panel title="Settings">
      <RetentionSetting online={online} onChanged={onRetentionChanged} />
      <EcoSetting online={online} eco={streamStatus ? streamStatus.eco : null} />
      <DeleteAllSetting
        online={online}
        streamLive={streamState === 'live'}
        onDeleted={onAllDeleted}
      />
    </Panel>
  );
}
