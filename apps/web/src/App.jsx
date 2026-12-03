import { useState } from 'react';
import { useLiveEvents } from './api/useLiveEvents.js';
import { useSearch } from './api/useSearch.js';
import AlertsPanel from './components/AlertsPanel.jsx';
import AssistantPanel from './components/AssistantPanel.jsx';
import LiveVideo from './components/LiveVideo.jsx';
import Panel from './components/Panel.jsx';
import SearchPanel from './components/SearchPanel.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';
import StatusBadge from './components/StatusBadge.jsx';
import StatusPanel from './components/StatusPanel.jsx';
import TabBar from './components/TabBar.jsx';
import Timeline from './components/Timeline.jsx';

const TABS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'search', label: 'Search' },
  { id: 'assistant', label: 'Assistant' },
  { id: 'settings', label: 'Settings' },
];

// The dashboard's frame (D-054). The left column is always on the page, so the video will keep its
// connection while the tabs change. The right side shows the one selected tab.
export default function App() {
  const [activeTab, setActiveTab] = useState('timeline');
  const { connection, streamStatus, recentFrames, fps, latestQaId, latestAlertAt } =
    useLiveEvents();
  const search = useSearch(); // here so the form and its results survive a tab change (D-058)
  // Goes up when this page deletes frames. Deletes send no event, so the status panel needs this.
  const [dataVersion, setDataVersion] = useState(0);
  const dataChanged = () => setDataVersion((version) => version + 1);

  // While the socket is down the last state may be out of date, so the page does not repeat it.
  const streamState = connection === 'connected' && streamStatus ? streamStatus.state : 'unknown';

  return (
    <div className="app">
      <header className="app-header">
        <h1>BlindAssist dashboard</h1>
        <div className="badges" aria-live="polite">
          <StatusBadge label="Socket" value={connection} />
          <StatusBadge label="Stream" value={streamState} />
        </div>
      </header>

      <main className="layout">
        <div className="column">
          <Panel title="Live video">
            <LiveVideo streamState={streamState} />
          </Panel>
          <StatusPanel
            connection={connection}
            streamState={streamState}
            streamStatus={streamStatus}
            recentFrames={recentFrames}
            fps={fps}
            dataVersion={dataVersion}
          />
          <AlertsPanel connection={connection} latestAlertAt={latestAlertAt} />
        </div>

        <div className="column">
          <TabBar tabs={TABS} activeId={activeTab} onSelect={setActiveTab} />
          {activeTab === 'timeline' && (
            <Timeline connection={connection} latestFrameId={recentFrames[0]?.frame_id} />
          )}
          {activeTab === 'search' && (
            <SearchPanel
              search={search}
              connection={connection}
              latestFrameId={recentFrames[0]?.frame_id}
            />
          )}
          {activeTab === 'assistant' && (
            <AssistantPanel connection={connection} latestQaId={latestQaId} />
          )}
          {activeTab === 'settings' && (
            <SettingsPanel
              connection={connection}
              streamState={streamState}
              streamStatus={streamStatus}
              onRetentionChanged={dataChanged}
              onAllDeleted={() => {
                dataChanged();
                search.clear(); // its rows are a snapshot of frames that no longer exist (D-059)
              }}
            />
          )}
        </div>
      </main>

      {/* AGPL-3.0, section 13: people who use the app over a network can get its source (D-096). */}
      <footer className="app-footer">
        <a href="https://github.com/Adham-Kiwan/BlindAssistApp">Source code (AGPL-3.0)</a>
      </footer>
    </div>
  );
}
